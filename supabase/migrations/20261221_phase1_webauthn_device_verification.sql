-- ============================================================================
-- HADARNI — PHASE 1 WEBAUTHN DEVICE CREDENTIAL VERIFICATION
-- Target: Staging `cgkykcofefumexvulbjn` ONLY (additive forward migration)
-- Applied strictly AFTER `20261220_r3_1_course_enrollment_soft_removal.sql`.
-- Preserves all existing tables, Model A isolation, QR/TOTP rules, and data.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Additive Read-Only Indicator on `public.students`
--    (Zero direct client writes; kept synchronized exclusively by SECURITY DEFINER RPCs)
-- ----------------------------------------------------------------------------
ALTER TABLE public.students
  ADD COLUMN IF NOT EXISTS has_webauthn_credential BOOLEAN NOT NULL DEFAULT FALSE;

COMMENT ON COLUMN public.students.has_webauthn_credential IS
  'TRUE when the student currently has an active non-revoked WebAuthn device credential.';

REVOKE ALL (has_webauthn_credential)
  ON public.students FROM PUBLIC, anon, authenticated;

GRANT SELECT (has_webauthn_credential)
  ON public.students TO authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE
  ON public.students TO service_role;

-- ----------------------------------------------------------------------------
-- 2. Server-Only WebAuthn Tables (RLS enabled, zero client policies)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.student_webauthn_credentials (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id UUID NOT NULL,
  instructor_id UUID NOT NULL,
  credential_id TEXT NOT NULL
    CHECK (pg_catalog.char_length(credential_id) BETWEEN 16 AND 1024),
  public_key_spki TEXT NOT NULL
    CHECK (pg_catalog.char_length(public_key_spki) BETWEEN 64 AND 4096),
  algorithm INT NOT NULL CHECK (algorithm IN (-7, -257)),
  sign_count BIGINT NOT NULL DEFAULT 0 CHECK (sign_count >= 0),
  transports TEXT[] NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_used_at TIMESTAMPTZ NULL,
  revoked_at TIMESTAMPTZ NULL,
  revoked_by UUID NULL,
  CONSTRAINT webauthn_creds_student_instructor_fk
    FOREIGN KEY (student_id, instructor_id)
    REFERENCES public.students(id, instructor_id) ON DELETE CASCADE
);

-- Globally unique active credential ID + max 1 active credential per student in Phase 1
CREATE UNIQUE INDEX IF NOT EXISTS student_webauthn_active_cred_uidx
  ON public.student_webauthn_credentials (credential_id)
  WHERE revoked_at IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS student_webauthn_active_student_uidx
  ON public.student_webauthn_credentials (student_id)
  WHERE revoked_at IS NULL;

CREATE INDEX IF NOT EXISTS student_webauthn_student_lookup_idx
  ON public.student_webauthn_credentials (student_id, instructor_id)
  WHERE revoked_at IS NULL;

CREATE TABLE IF NOT EXISTS public.webauthn_challenges (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id UUID NOT NULL,
  student_id UUID NOT NULL,
  instructor_id UUID NOT NULL,
  flow TEXT NOT NULL CHECK (flow IN ('registration', 'authentication')),
  challenge TEXT NOT NULL
    CHECK (pg_catalog.char_length(challenge) BETWEEN 32 AND 256),
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT webauthn_challenges_session_instructor_fk
    FOREIGN KEY (session_id, instructor_id)
    REFERENCES public.sessions(id, instructor_id) ON DELETE CASCADE,
  CONSTRAINT webauthn_challenges_student_instructor_fk
    FOREIGN KEY (student_id, instructor_id)
    REFERENCES public.students(id, instructor_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS webauthn_challenges_lookup_idx
  ON public.webauthn_challenges (id, session_id, student_id, flow)
  WHERE used_at IS NULL;

-- Prevents switching a WebAuthn credential between student identities within the same session
CREATE TABLE IF NOT EXISTS public.webauthn_session_uses (
  session_id UUID NOT NULL,
  credential_id TEXT NOT NULL,
  student_id UUID NOT NULL,
  instructor_id UUID NOT NULL,
  used_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (session_id, credential_id),
  CONSTRAINT webauthn_session_uses_session_fk
    FOREIGN KEY (session_id, instructor_id)
    REFERENCES public.sessions(id, instructor_id) ON DELETE CASCADE,
  CONSTRAINT webauthn_session_uses_student_fk
    FOREIGN KEY (student_id, instructor_id)
    REFERENCES public.students(id, instructor_id) ON DELETE CASCADE
);

ALTER TABLE public.student_webauthn_credentials ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.webauthn_challenges ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.webauthn_session_uses ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.student_webauthn_credentials FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.webauthn_challenges FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.webauthn_session_uses FROM PUBLIC, anon, authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.student_webauthn_credentials TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.webauthn_challenges TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.webauthn_session_uses TO service_role;

-- ----------------------------------------------------------------------------
-- 3. Atomic SECURITY DEFINER RPCs (Canonical Lock Order & Least Privilege)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.create_webauthn_challenge_atomic(
  p_session_id UUID,
  p_student_id UUID,
  p_instructor_id UUID,
  p_flow TEXT,
  p_challenge TEXT,
  p_expires_at TIMESTAMPTZ
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_claim_role TEXT := COALESCE(
    NULLIF(pg_catalog.current_setting('request.jwt.claim.role', true), ''),
    NULLIF(pg_catalog.current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'
  );
  v_now TIMESTAMPTZ := pg_catalog.now();
  v_inst_status TEXT;
  v_course_id UUID;
  v_course_archived_at TIMESTAMPTZ;
  v_sess_instructor_id UUID;
  v_is_active BOOLEAN;
  v_opened_at TIMESTAMPTZ;
  v_closed_at TIMESTAMPTZ;
  v_stu_active BOOLEAN;
  v_has_cred BOOLEAN;
  v_challenge_id UUID;
BEGIN
  IF v_claim_role IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'UNAUTHORIZED_CALLER_ROLE';
  END IF;

  IF p_flow NOT IN ('registration', 'authentication') OR p_challenge IS NULL OR pg_catalog.char_length(p_challenge) < 32 THEN
    RAISE EXCEPTION 'INVALID_WEBAUTHN_CHALLENGE_INPUT';
  END IF;

  -- (L1) Lock instructor FOR SHARE
  SELECT i.account_status INTO v_inst_status
  FROM public.instructors i
  WHERE i.id = p_instructor_id
  FOR SHARE;

  IF NOT FOUND OR v_inst_status IS DISTINCT FROM 'active' THEN
    RAISE EXCEPTION 'INSTRUCTOR_SUSPENDED';
  END IF;

  SELECT s.course_id, s.instructor_id
  INTO v_course_id, v_sess_instructor_id
  FROM public.sessions s
  WHERE s.id = p_session_id;

  IF NOT FOUND OR v_sess_instructor_id IS DISTINCT FROM p_instructor_id THEN
    RAISE EXCEPTION 'SESSION_CLOSED';
  END IF;

  -- (L2) Lock course FOR SHARE
  SELECT c.archived_at INTO v_course_archived_at
  FROM public.courses c
  WHERE c.id = v_course_id
    AND c.instructor_id = p_instructor_id
  FOR SHARE;

  IF NOT FOUND OR v_course_archived_at IS NOT NULL THEN
    RAISE EXCEPTION 'SESSION_CLOSED';
  END IF;

  -- (L3a) Lock session FOR SHARE
  SELECT s.is_active, s.opened_at, s.closed_at
  INTO v_is_active, v_opened_at, v_closed_at
  FROM public.sessions s
  WHERE s.id = p_session_id
    AND s.course_id = v_course_id
    AND s.instructor_id = p_instructor_id
  FOR SHARE;

  IF NOT FOUND OR NOT v_is_active OR v_closed_at IS NOT NULL OR v_opened_at > v_now THEN
    RAISE EXCEPTION 'SESSION_CLOSED';
  END IF;

  -- (L3b) Lock open WebAuthn challenges for same session/student/flow
  PERFORM 1
  FROM public.webauthn_challenges wc
  WHERE wc.session_id = p_session_id
    AND wc.student_id = p_student_id
    AND wc.flow = p_flow
    AND wc.used_at IS NULL
  FOR UPDATE;

  -- (L4a) Lock student FOR SHARE
  SELECT st.is_active INTO v_stu_active
  FROM public.students st
  WHERE st.id = p_student_id
    AND st.instructor_id = p_instructor_id
  FOR SHARE;

  IF NOT FOUND OR NOT v_stu_active THEN
    RAISE EXCEPTION 'STUDENT_INACTIVE';
  END IF;

  -- (L4b) Lock active enrollment FOR SHARE
  PERFORM 1
  FROM public.course_enrollments ce
  WHERE ce.course_id = v_course_id
    AND ce.student_id = p_student_id
    AND ce.instructor_id = p_instructor_id
    AND ce.removed_at IS NULL
  FOR SHARE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_ENROLLED';
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.student_webauthn_credentials sc
    WHERE sc.student_id = p_student_id
      AND sc.instructor_id = p_instructor_id
      AND sc.revoked_at IS NULL
  ) INTO v_has_cred;

  IF p_flow = 'registration' AND v_has_cred THEN
    RAISE EXCEPTION 'CREDENTIAL_ALREADY_BOUND';
  END IF;

  IF p_flow = 'authentication' AND NOT v_has_cred THEN
    RAISE EXCEPTION 'CREDENTIAL_NOT_FOUND';
  END IF;

  UPDATE public.webauthn_challenges
  SET used_at = v_now
  WHERE session_id = p_session_id
    AND student_id = p_student_id
    AND flow = p_flow
    AND used_at IS NULL;

  INSERT INTO public.webauthn_challenges (
    session_id,
    student_id,
    instructor_id,
    flow,
    challenge,
    expires_at
  )
  VALUES (
    p_session_id,
    p_student_id,
    p_instructor_id,
    p_flow,
    p_challenge,
    p_expires_at
  )
  RETURNING id INTO v_challenge_id;

  RETURN v_challenge_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.consume_webauthn_challenge(
  p_challenge_id UUID,
  p_session_id UUID,
  p_student_id UUID,
  p_flow TEXT
)
RETURNS TABLE(challenge TEXT, expires_at TIMESTAMPTZ)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_claim_role TEXT := COALESCE(
    NULLIF(pg_catalog.current_setting('request.jwt.claim.role', true), ''),
    NULLIF(pg_catalog.current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'
  );
  v_now TIMESTAMPTZ := pg_catalog.now();
  v_instructor_id UUID;
  v_inst_status TEXT;
  v_is_active BOOLEAN;
  v_closed_at TIMESTAMPTZ;
BEGIN
  IF v_claim_role IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'UNAUTHORIZED_CALLER_ROLE';
  END IF;

  SELECT s.instructor_id INTO v_instructor_id
  FROM public.sessions s
  WHERE s.id = p_session_id;

  IF v_instructor_id IS NULL THEN
    RETURN;
  END IF;

  SELECT i.account_status INTO v_inst_status
  FROM public.instructors i
  WHERE i.id = v_instructor_id
  FOR SHARE;

  IF v_inst_status IS DISTINCT FROM 'active' THEN
    RETURN;
  END IF;

  SELECT s.is_active, s.closed_at
  INTO v_is_active, v_closed_at
  FROM public.sessions s
  WHERE s.id = p_session_id
    AND s.instructor_id = v_instructor_id
  FOR SHARE;

  IF NOT FOUND OR NOT v_is_active OR v_closed_at IS NOT NULL THEN
    RETURN;
  END IF;

  RETURN QUERY
  UPDATE public.webauthn_challenges wc
  SET used_at = v_now
  WHERE wc.id = p_challenge_id
    AND wc.session_id = p_session_id
    AND wc.student_id = p_student_id
    AND wc.instructor_id = v_instructor_id
    AND wc.flow = p_flow
    AND wc.used_at IS NULL
    AND wc.expires_at > v_now
  RETURNING wc.challenge, wc.expires_at;
END;
$$;

CREATE OR REPLACE FUNCTION public.register_student_webauthn_credential_atomic(
  p_session_id UUID,
  p_student_id UUID,
  p_instructor_id UUID,
  p_credential_id TEXT,
  p_public_key_spki TEXT,
  p_algorithm INT,
  p_sign_count BIGINT,
  p_transports TEXT[] DEFAULT NULL
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_claim_role TEXT := COALESCE(
    NULLIF(pg_catalog.current_setting('request.jwt.claim.role', true), ''),
    NULLIF(pg_catalog.current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'
  );
  v_now TIMESTAMPTZ := pg_catalog.now();
  v_inst_status TEXT;
  v_course_id UUID;
  v_course_archived_at TIMESTAMPTZ;
  v_sess_instructor_id UUID;
  v_is_active BOOLEAN;
  v_opened_at TIMESTAMPTZ;
  v_closed_at TIMESTAMPTZ;
  v_stu_active BOOLEAN;
  v_existing_session_student UUID;
  v_cred_row_id UUID;
BEGIN
  IF v_claim_role IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'UNAUTHORIZED_CALLER_ROLE';
  END IF;

  -- (L1) Lock instructor FOR SHARE
  SELECT i.account_status INTO v_inst_status
  FROM public.instructors i
  WHERE i.id = p_instructor_id
  FOR SHARE;

  IF NOT FOUND OR v_inst_status IS DISTINCT FROM 'active' THEN
    RAISE EXCEPTION 'INSTRUCTOR_SUSPENDED';
  END IF;

  SELECT s.course_id, s.instructor_id
  INTO v_course_id, v_sess_instructor_id
  FROM public.sessions s
  WHERE s.id = p_session_id;

  IF NOT FOUND OR v_sess_instructor_id IS DISTINCT FROM p_instructor_id THEN
    RAISE EXCEPTION 'SESSION_CLOSED';
  END IF;

  -- (L2) Lock course FOR SHARE
  SELECT c.archived_at INTO v_course_archived_at
  FROM public.courses c
  WHERE c.id = v_course_id
    AND c.instructor_id = p_instructor_id
  FOR SHARE;

  IF NOT FOUND OR v_course_archived_at IS NOT NULL THEN
    RAISE EXCEPTION 'SESSION_CLOSED';
  END IF;

  -- (L3a) Lock session FOR SHARE
  SELECT s.is_active, s.opened_at, s.closed_at
  INTO v_is_active, v_opened_at, v_closed_at
  FROM public.sessions s
  WHERE s.id = p_session_id
    AND s.course_id = v_course_id
    AND s.instructor_id = p_instructor_id
  FOR SHARE;

  IF NOT FOUND OR NOT v_is_active OR v_closed_at IS NOT NULL OR v_opened_at > v_now THEN
    RAISE EXCEPTION 'SESSION_CLOSED';
  END IF;

  -- (L4a) Lock student FOR UPDATE
  SELECT st.is_active INTO v_stu_active
  FROM public.students st
  WHERE st.id = p_student_id
    AND st.instructor_id = p_instructor_id
  FOR UPDATE;

  IF NOT FOUND OR NOT v_stu_active THEN
    RAISE EXCEPTION 'STUDENT_INACTIVE';
  END IF;

  -- (L4b) Lock active enrollment FOR SHARE
  PERFORM 1
  FROM public.course_enrollments ce
  WHERE ce.course_id = v_course_id
    AND ce.student_id = p_student_id
    AND ce.instructor_id = p_instructor_id
    AND ce.removed_at IS NULL
  FOR SHARE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_ENROLLED';
  END IF;

  -- Check if credential_id was already used in this session by a different student
  SELECT wsu.student_id INTO v_existing_session_student
  FROM public.webauthn_session_uses wsu
  WHERE wsu.session_id = p_session_id
    AND wsu.credential_id = p_credential_id
  FOR UPDATE;

  IF v_existing_session_student IS NOT NULL AND v_existing_session_student IS DISTINCT FROM p_student_id THEN
    RAISE EXCEPTION 'CREDENTIAL_SESSION_CONFLICT';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.student_webauthn_credentials sc
    WHERE sc.student_id = p_student_id
      AND sc.revoked_at IS NULL
  ) THEN
    RAISE EXCEPTION 'CREDENTIAL_ALREADY_BOUND';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.student_webauthn_credentials sc
    WHERE sc.credential_id = p_credential_id
      AND sc.revoked_at IS NULL
  ) THEN
    RAISE EXCEPTION 'CREDENTIAL_ID_CONFLICT';
  END IF;

  INSERT INTO public.student_webauthn_credentials (
    student_id,
    instructor_id,
    credential_id,
    public_key_spki,
    algorithm,
    sign_count,
    transports
  )
  VALUES (
    p_student_id,
    p_instructor_id,
    p_credential_id,
    p_public_key_spki,
    p_algorithm,
    GREATEST(0, p_sign_count),
    p_transports
  )
  RETURNING id INTO v_cred_row_id;

  UPDATE public.students
  SET
    has_webauthn_credential = TRUE,
    updated_at = v_now
  WHERE id = p_student_id
    AND instructor_id = p_instructor_id;

  INSERT INTO public.webauthn_session_uses (
    session_id,
    credential_id,
    student_id,
    instructor_id,
    used_at
  )
  VALUES (
    p_session_id,
    p_credential_id,
    p_student_id,
    p_instructor_id,
    v_now
  )
  ON CONFLICT (session_id, credential_id) DO NOTHING;

  RETURN v_cred_row_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.verify_webauthn_sign_count_and_session_lock(
  p_session_id UUID,
  p_student_id UUID,
  p_instructor_id UUID,
  p_credential_id TEXT,
  p_new_sign_count BIGINT
)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_claim_role TEXT := COALESCE(
    NULLIF(pg_catalog.current_setting('request.jwt.claim.role', true), ''),
    NULLIF(pg_catalog.current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'
  );
  v_now TIMESTAMPTZ := pg_catalog.now();
  v_stored_sign_count BIGINT;
  v_existing_session_student UUID;
BEGIN
  IF v_claim_role IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'UNAUTHORIZED_CALLER_ROLE';
  END IF;

  -- (L4a) Lock student FOR UPDATE
  PERFORM 1
  FROM public.students st
  WHERE st.id = p_student_id
    AND st.instructor_id = p_instructor_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN 'STUDENT_NOT_FOUND';
  END IF;

  -- (L5) Lock active WebAuthn credential bound to this exact instructor-owned student
  SELECT sc.sign_count INTO v_stored_sign_count
  FROM public.student_webauthn_credentials sc
  WHERE sc.student_id = p_student_id
    AND sc.instructor_id = p_instructor_id
    AND sc.credential_id = p_credential_id
    AND sc.revoked_at IS NULL
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN 'CREDENTIAL_MISMATCH';
  END IF;

  -- Ensure credential has not been bound/used for another student in this same session
  SELECT wsu.student_id INTO v_existing_session_student
  FROM public.webauthn_session_uses wsu
  WHERE wsu.session_id = p_session_id
    AND wsu.credential_id = p_credential_id
  FOR UPDATE;

  IF v_existing_session_student IS NOT NULL AND v_existing_session_student IS DISTINCT FROM p_student_id THEN
    RETURN 'CREDENTIAL_SESSION_MISMATCH';
  END IF;

  -- WebAuthn §7.2 step 21 counter regression check (allow 0 -> 0 for synced passkeys without counters)
  IF (v_stored_sign_count > 0 OR p_new_sign_count > 0) AND p_new_sign_count <= v_stored_sign_count THEN
    RETURN 'CLONED_CREDENTIAL_SUSPECTED';
  END IF;

  UPDATE public.student_webauthn_credentials
  SET
    sign_count = GREATEST(sign_count, p_new_sign_count),
    last_used_at = v_now
  WHERE student_id = p_student_id
    AND instructor_id = p_instructor_id
    AND credential_id = p_credential_id
    AND revoked_at IS NULL;

  INSERT INTO public.webauthn_session_uses (
    session_id,
    credential_id,
    student_id,
    instructor_id,
    used_at
  )
  VALUES (
    p_session_id,
    p_credential_id,
    p_student_id,
    p_instructor_id,
    v_now
  )
  ON CONFLICT (session_id, credential_id) DO NOTHING;

  RETURN 'VERIFIED';
END;
$$;

-- Controlled instructor-authorized recovery: revokes active WebAuthn credential & clears cookie fingerprint
CREATE OR REPLACE FUNCTION public.instructor_reset_student_fingerprint(
  p_student_id UUID
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_claim_role TEXT := COALESCE(
    NULLIF(pg_catalog.current_setting('request.jwt.claim.role', true), ''),
    NULLIF(pg_catalog.current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'
  );
  v_inst_status TEXT;
  v_now TIMESTAMPTZ := pg_catalog.now();
BEGIN
  IF v_uid IS NULL OR v_claim_role IS DISTINCT FROM 'authenticated' THEN
    RAISE EXCEPTION 'UNAUTHORIZED_INSTRUCTOR';
  END IF;

  SELECT i.account_status INTO v_inst_status
  FROM public.instructors i
  WHERE i.id = v_uid
  FOR SHARE;

  IF NOT FOUND OR v_inst_status IS DISTINCT FROM 'active' THEN
    RAISE EXCEPTION 'UNAUTHORIZED_INSTRUCTOR';
  END IF;

  UPDATE public.students
  SET
    device_fingerprint = NULL,
    has_webauthn_credential = FALSE,
    updated_at = v_now
  WHERE id = p_student_id
    AND instructor_id = v_uid;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'STUDENT_NOT_OWNED';
  END IF;

  UPDATE public.student_webauthn_credentials
  SET
    revoked_at = v_now,
    revoked_by = v_uid
  WHERE student_id = p_student_id
    AND instructor_id = v_uid
    AND revoked_at IS NULL;
END;
$$;

-- ----------------------------------------------------------------------------
-- 4. Exact Least-Privilege Function ACLs (No PUBLIC/anon EXECUTE)
-- ----------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.create_webauthn_challenge_atomic(UUID, UUID, UUID, TEXT, TEXT, TIMESTAMPTZ)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_webauthn_challenge_atomic(UUID, UUID, UUID, TEXT, TEXT, TIMESTAMPTZ)
  TO service_role;

REVOKE ALL ON FUNCTION public.consume_webauthn_challenge(UUID, UUID, UUID, TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consume_webauthn_challenge(UUID, UUID, UUID, TEXT)
  TO service_role;

REVOKE ALL ON FUNCTION public.register_student_webauthn_credential_atomic(UUID, UUID, UUID, TEXT, TEXT, INT, BIGINT, TEXT[])
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.register_student_webauthn_credential_atomic(UUID, UUID, UUID, TEXT, TEXT, INT, BIGINT, TEXT[])
  TO service_role;

REVOKE ALL ON FUNCTION public.verify_webauthn_sign_count_and_session_lock(UUID, UUID, UUID, TEXT, BIGINT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.verify_webauthn_sign_count_and_session_lock(UUID, UUID, UUID, TEXT, BIGINT)
  TO service_role;

REVOKE ALL ON FUNCTION public.instructor_reset_student_fingerprint(UUID)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.instructor_reset_student_fingerprint(UUID)
  TO authenticated;

COMMIT;
