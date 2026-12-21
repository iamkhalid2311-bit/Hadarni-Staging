-- ============================================================================
-- HADARNI — ANTI-TAMPERING & SECURITY INTELLIGENCE (ADDITIVE MIGRATION)
-- Target: Staging `cgkykcofefumexvulbjn` ONLY
-- Preserves all Phase 1 WebAuthn tables, Model A isolation, and existing data.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Extend `public.student_webauthn_credentials` With Trust History & Attestation
-- ----------------------------------------------------------------------------
ALTER TABLE public.student_webauthn_credentials
  ADD COLUMN IF NOT EXISTS aaguid TEXT NULL,
  ADD COLUMN IF NOT EXISTS authenticator_attachment TEXT NULL,
  ADD COLUMN IF NOT EXISTS attestation_format TEXT NOT NULL DEFAULT 'none',
  ADD COLUMN IF NOT EXISTS attestation_status TEXT NOT NULL DEFAULT 'unavailable',
  ADD COLUMN IF NOT EXISTS attestation_metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS backup_eligible BOOLEAN NULL,
  ADD COLUMN IF NOT EXISTS backup_state BOOLEAN NULL,
  ADD COLUMN IF NOT EXISTS user_verified BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS last_failed_at TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS revocation_reason TEXT NULL,
  ADD COLUMN IF NOT EXISTS replaces_credential_row_id UUID NULL
    REFERENCES public.student_webauthn_credentials(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS recovery_request_id UUID NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'webauthn_creds_attachment_chk'
      AND conrelid = 'public.student_webauthn_credentials'::regclass
  ) THEN
    ALTER TABLE public.student_webauthn_credentials
      ADD CONSTRAINT webauthn_creds_attachment_chk
      CHECK (
        authenticator_attachment IS NULL
        OR authenticator_attachment IN ('platform', 'cross-platform')
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'webauthn_creds_attestation_status_chk'
      AND conrelid = 'public.student_webauthn_credentials'::regclass
  ) THEN
    ALTER TABLE public.student_webauthn_credentials
      ADD CONSTRAINT webauthn_creds_attestation_status_chk
      CHECK (
        attestation_status IN (
          'unavailable',
          'not_requested',
          'unsupported_format',
          'validated',
          'hardware_backed',
          'unknown'
        )
      );
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 2. Controlled Passkey Recovery & Rebinding Requests
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.passkey_recovery_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  instructor_id UUID NOT NULL REFERENCES public.instructors(id) ON DELETE CASCADE,
  student_id UUID NOT NULL,
  session_id UUID NULL,
  course_id UUID NULL,
  previous_credential_row_id UUID NULL
    REFERENCES public.student_webauthn_credentials(id) ON DELETE SET NULL,
  recovery_category TEXT NOT NULL CHECK (
    recovery_category IN (
      'browser_data_cleared',
      'passkey_deleted',
      'phone_changed',
      'synced_account_lost',
      'other'
    )
  ),
  student_reason TEXT NOT NULL CHECK (
    pg_catalog.char_length(pg_catalog.btrim(student_reason)) BETWEEN 5 AND 500
  ),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (
    status IN ('pending', 'approved', 'rejected', 'completed', 'cancelled')
  ),
  verification_note TEXT NULL CHECK (
    verification_note IS NULL
    OR pg_catalog.char_length(pg_catalog.btrim(verification_note)) <= 500
  ),
  reviewed_by UUID NULL REFERENCES public.instructors(id) ON DELETE RESTRICT,
  reviewed_at TIMESTAMPTZ NULL,
  completed_credential_row_id UUID NULL
    REFERENCES public.student_webauthn_credentials(id) ON DELETE SET NULL,
  completed_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now(),
  CONSTRAINT recovery_requests_student_inst_fk
    FOREIGN KEY (student_id, instructor_id)
    REFERENCES public.students(id, instructor_id) ON DELETE CASCADE
);

-- At most one active pending recovery request per student at a time
CREATE UNIQUE INDEX IF NOT EXISTS passkey_recovery_one_pending_uidx
  ON public.passkey_recovery_requests (student_id)
  WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS passkey_recovery_instructor_status_idx
  ON public.passkey_recovery_requests (instructor_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS passkey_recovery_student_created_idx
  ON public.passkey_recovery_requests (student_id, instructor_id, created_at DESC);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'webauthn_creds_recovery_req_fk'
      AND conrelid = 'public.student_webauthn_credentials'::regclass
  ) THEN
    ALTER TABLE public.student_webauthn_credentials
      ADD CONSTRAINT webauthn_creds_recovery_req_fk
      FOREIGN KEY (recovery_request_id)
      REFERENCES public.passkey_recovery_requests(id) ON DELETE SET NULL;
  END IF;
END $$;

ALTER TABLE public.passkey_recovery_requests ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.passkey_recovery_requests FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.passkey_recovery_requests TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.passkey_recovery_requests TO service_role;

DROP POLICY IF EXISTS recovery_requests_select_own ON public.passkey_recovery_requests;
CREATE POLICY recovery_requests_select_own
  ON public.passkey_recovery_requests
  FOR SELECT
  TO authenticated
  USING (
    instructor_id = auth.uid()
    AND public.is_active_instructor()
  );

-- ----------------------------------------------------------------------------
-- 3. Protected Append-Only Security Audit Log & Separate Review Ledger
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.security_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  instructor_id UUID NOT NULL REFERENCES public.instructors(id) ON DELETE CASCADE,
  student_id UUID NULL,
  credential_row_id UUID NULL
    REFERENCES public.student_webauthn_credentials(id) ON DELETE SET NULL,
  credential_ref TEXT NULL CHECK (
    credential_ref IS NULL OR pg_catalog.char_length(credential_ref) BETWEEN 6 AND 128
  ),
  session_id UUID NULL,
  course_id UUID NULL,
  recovery_request_id UUID NULL
    REFERENCES public.passkey_recovery_requests(id) ON DELETE SET NULL,
  event_type TEXT NOT NULL CHECK (
    event_type IN (
      'CREDENTIAL_REGISTERED',
      'CREDENTIAL_AUTHENTICATED',
      'CREDENTIAL_AUTHENTICATION_FAILED',
      'CREDENTIAL_IDENTITY_MISMATCH',
      'MULTI_IDENTITY_ATTEMPT',
      'CHALLENGE_REPLAY_ATTEMPT',
      'SESSION_LOCK_VIOLATION',
      'CREDENTIAL_REVOKED',
      'RECOVERY_REQUESTED',
      'RECOVERY_APPROVED',
      'RECOVERY_REJECTED',
      'CREDENTIAL_REBOUND',
      'RATE_LIMIT_TRIGGERED',
      'SUSPICIOUS_ATTENDANCE_ACTIVITY',
      'ATTESTATION_UNAVAILABLE',
      'ATTESTATION_VALIDATION_FAILED'
    )
  ),
  risk_level TEXT NOT NULL CHECK (risk_level IN ('LOW', 'MEDIUM', 'HIGH')),
  dedupe_key TEXT NULL CHECK (
    dedupe_key IS NULL OR pg_catalog.char_length(dedupe_key) <= 200
  ),
  summary TEXT NOT NULL CHECK (
    pg_catalog.char_length(pg_catalog.btrim(summary)) BETWEEN 3 AND 400
  ),
  recommended_action TEXT NULL CHECK (
    recommended_action IS NULL OR pg_catalog.char_length(pg_catalog.btrim(recommended_action)) <= 400
  ),
  context JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now(),
  CONSTRAINT sec_events_student_inst_fk
    FOREIGN KEY (student_id, instructor_id)
    REFERENCES public.students(id, instructor_id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS security_events_inst_created_idx
  ON public.security_events (instructor_id, created_at DESC);

CREATE INDEX IF NOT EXISTS security_events_inst_risk_idx
  ON public.security_events (instructor_id, risk_level, created_at DESC);

CREATE INDEX IF NOT EXISTS security_events_inst_session_idx
  ON public.security_events (instructor_id, session_id, created_at DESC);

CREATE INDEX IF NOT EXISTS security_events_inst_student_idx
  ON public.security_events (instructor_id, student_id, created_at DESC);

CREATE INDEX IF NOT EXISTS security_events_inst_cred_idx
  ON public.security_events (instructor_id, credential_ref, created_at DESC);

CREATE TABLE IF NOT EXISTS public.security_event_reviews (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id UUID NOT NULL REFERENCES public.security_events(id) ON DELETE RESTRICT,
  instructor_id UUID NOT NULL REFERENCES public.instructors(id) ON DELETE CASCADE,
  reviewed_by UUID NOT NULL REFERENCES public.instructors(id) ON DELETE RESTRICT,
  review_note TEXT NULL CHECK (
    review_note IS NULL OR pg_catalog.char_length(pg_catalog.btrim(review_note)) <= 500
  ),
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now(),
  CONSTRAINT security_event_reviews_unique_event UNIQUE (event_id)
);

CREATE INDEX IF NOT EXISTS security_event_reviews_inst_idx
  ON public.security_event_reviews (instructor_id, created_at DESC);

ALTER TABLE public.security_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.security_event_reviews ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.security_events FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.security_event_reviews FROM PUBLIC, anon, authenticated;

GRANT SELECT ON public.security_events TO authenticated;
GRANT SELECT ON public.security_event_reviews TO authenticated;

-- Even service_role receives only SELECT and INSERT on audit tables (updates/deletes also blocked by trigger)
REVOKE UPDATE, DELETE, TRUNCATE ON public.security_events FROM PUBLIC, anon, authenticated, service_role;
REVOKE UPDATE, DELETE, TRUNCATE ON public.security_event_reviews FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT ON public.security_events TO service_role;
GRANT SELECT, INSERT ON public.security_event_reviews TO service_role;

DROP POLICY IF EXISTS security_events_select_own ON public.security_events;
CREATE POLICY security_events_select_own
  ON public.security_events
  FOR SELECT
  TO authenticated
  USING (
    instructor_id = auth.uid()
    AND public.is_active_instructor()
  );

DROP POLICY IF EXISTS security_event_reviews_select_own ON public.security_event_reviews;
CREATE POLICY security_event_reviews_select_own
  ON public.security_event_reviews
  FOR SELECT
  TO authenticated
  USING (
    instructor_id = auth.uid()
    AND public.is_active_instructor()
  );

-- Enforce append-only semantics at the database trigger layer
CREATE OR REPLACE FUNCTION public.prevent_security_audit_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  RAISE EXCEPTION 'APPEND_ONLY_SECURITY_AUDIT_LOG: Security audit records cannot be modified or deleted.';
END;
$$;

DROP TRIGGER IF EXISTS security_events_append_only_trg ON public.security_events;
CREATE TRIGGER security_events_append_only_trg
  BEFORE UPDATE OR DELETE ON public.security_events
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_security_audit_mutation();

DROP TRIGGER IF EXISTS security_event_reviews_append_only_trg ON public.security_event_reviews;
CREATE TRIGGER security_event_reviews_append_only_trg
  BEFORE UPDATE OR DELETE ON public.security_event_reviews
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_security_audit_mutation();

-- ----------------------------------------------------------------------------
-- 4. Atomic Server-Side Security Event & Recovery RPCs
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.log_security_event_internal(
  p_instructor_id UUID,
  p_event_type TEXT,
  p_risk_level TEXT,
  p_summary TEXT,
  p_student_id UUID DEFAULT NULL,
  p_credential_row_id UUID DEFAULT NULL,
  p_credential_ref TEXT DEFAULT NULL,
  p_session_id UUID DEFAULT NULL,
  p_course_id UUID DEFAULT NULL,
  p_recovery_request_id UUID DEFAULT NULL,
  p_dedupe_key TEXT DEFAULT NULL,
  p_recommended_action TEXT DEFAULT NULL,
  p_context JSONB DEFAULT '{}'::jsonb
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
  v_event_id UUID;
BEGIN
  IF v_claim_role IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'UNAUTHORIZED_CALLER_ROLE';
  END IF;

  INSERT INTO public.security_events (
    instructor_id,
    student_id,
    credential_row_id,
    credential_ref,
    session_id,
    course_id,
    recovery_request_id,
    event_type,
    risk_level,
    dedupe_key,
    summary,
    recommended_action,
    context
  )
  VALUES (
    p_instructor_id,
    p_student_id,
    p_credential_row_id,
    p_credential_ref,
    p_session_id,
    p_course_id,
    p_recovery_request_id,
    p_event_type,
    p_risk_level,
    p_dedupe_key,
    pg_catalog.left(pg_catalog.btrim(p_summary), 400),
    CASE
      WHEN p_recommended_action IS NULL THEN NULL
      ELSE pg_catalog.left(pg_catalog.btrim(p_recommended_action), 400)
    END,
    COALESCE(p_context, '{}'::jsonb)
  )
  RETURNING id INTO v_event_id;

  RETURN v_event_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.mark_webauthn_credential_auth_failed(
  p_student_id UUID,
  p_instructor_id UUID
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_claim_role TEXT := COALESCE(
    NULLIF(pg_catalog.current_setting('request.jwt.claim.role', true), ''),
    NULLIF(pg_catalog.current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'
  );
BEGIN
  IF v_claim_role IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'UNAUTHORIZED_CALLER_ROLE';
  END IF;

  UPDATE public.student_webauthn_credentials
  SET last_failed_at = pg_catalog.now()
  WHERE student_id = p_student_id
    AND instructor_id = p_instructor_id
    AND revoked_at IS NULL;
END;
$$;

-- Replaces 8-arg signature cleanly with extended metadata + recovery linkage
DROP FUNCTION IF EXISTS public.register_student_webauthn_credential_atomic(
  UUID, UUID, UUID, TEXT, TEXT, INT, BIGINT, TEXT[]
);

CREATE OR REPLACE FUNCTION public.register_student_webauthn_credential_atomic(
  p_session_id UUID,
  p_student_id UUID,
  p_instructor_id UUID,
  p_credential_id TEXT,
  p_public_key_spki TEXT,
  p_algorithm INT,
  p_sign_count BIGINT,
  p_transports TEXT[] DEFAULT NULL,
  p_aaguid TEXT DEFAULT NULL,
  p_authenticator_attachment TEXT DEFAULT NULL,
  p_attestation_format TEXT DEFAULT 'none',
  p_attestation_status TEXT DEFAULT 'unavailable',
  p_attestation_metadata JSONB DEFAULT '{}'::jsonb,
  p_backup_eligible BOOLEAN DEFAULT NULL,
  p_backup_state BOOLEAN DEFAULT NULL,
  p_user_verified BOOLEAN DEFAULT FALSE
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
  v_approved_recovery_id UUID;
  v_prev_cred_row_id UUID;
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

  -- Check session credential lock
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

  -- Link most recent approved (not yet completed) recovery request for rebinding history
  SELECT rr.id, rr.previous_credential_row_id
  INTO v_approved_recovery_id, v_prev_cred_row_id
  FROM public.passkey_recovery_requests rr
  WHERE rr.student_id = p_student_id
    AND rr.instructor_id = p_instructor_id
    AND rr.status = 'approved'
  ORDER BY rr.reviewed_at DESC NULLS LAST, rr.created_at DESC
  LIMIT 1
  FOR UPDATE;

  IF v_prev_cred_row_id IS NULL THEN
    SELECT sc.id INTO v_prev_cred_row_id
    FROM public.student_webauthn_credentials sc
    WHERE sc.student_id = p_student_id
      AND sc.instructor_id = p_instructor_id
      AND sc.revoked_at IS NOT NULL
    ORDER BY sc.revoked_at DESC
    LIMIT 1;
  END IF;

  INSERT INTO public.student_webauthn_credentials (
    student_id,
    instructor_id,
    credential_id,
    public_key_spki,
    algorithm,
    sign_count,
    transports,
    aaguid,
    authenticator_attachment,
    attestation_format,
    attestation_status,
    attestation_metadata,
    backup_eligible,
    backup_state,
    user_verified,
    replaces_credential_row_id,
    recovery_request_id
  )
  VALUES (
    p_student_id,
    p_instructor_id,
    p_credential_id,
    p_public_key_spki,
    p_algorithm,
    GREATEST(0, p_sign_count),
    p_transports,
    p_aaguid,
    p_authenticator_attachment,
    COALESCE(NULLIF(p_attestation_format, ''), 'none'),
    COALESCE(NULLIF(p_attestation_status, ''), 'unavailable'),
    COALESCE(p_attestation_metadata, '{}'::jsonb),
    p_backup_eligible,
    p_backup_state,
    COALESCE(p_user_verified, FALSE),
    v_prev_cred_row_id,
    v_approved_recovery_id
  )
  RETURNING id INTO v_cred_row_id;

  IF v_approved_recovery_id IS NOT NULL THEN
    UPDATE public.passkey_recovery_requests
    SET
      status = 'completed',
      completed_credential_row_id = v_cred_row_id,
      completed_at = v_now,
      updated_at = v_now
    WHERE id = v_approved_recovery_id;
  END IF;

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

CREATE OR REPLACE FUNCTION public.create_passkey_recovery_request_atomic(
  p_session_id UUID,
  p_student_id UUID,
  p_instructor_id UUID,
  p_category TEXT,
  p_reason TEXT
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
  v_stu_active BOOLEAN;
  v_existing_pending_id UUID;
  v_active_cred_id UUID;
  v_req_id UUID;
BEGIN
  IF v_claim_role IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'UNAUTHORIZED_CALLER_ROLE';
  END IF;

  SELECT i.account_status INTO v_inst_status
  FROM public.instructors i
  WHERE i.id = p_instructor_id
  FOR SHARE;

  IF NOT FOUND OR v_inst_status IS DISTINCT FROM 'active' THEN
    RAISE EXCEPTION 'INSTRUCTOR_SUSPENDED';
  END IF;

  SELECT s.course_id INTO v_course_id
  FROM public.sessions s
  WHERE s.id = p_session_id
    AND s.instructor_id = p_instructor_id
  FOR SHARE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'SESSION_NOT_FOUND';
  END IF;

  SELECT st.is_active INTO v_stu_active
  FROM public.students st
  WHERE st.id = p_student_id
    AND st.instructor_id = p_instructor_id
  FOR UPDATE;

  IF NOT FOUND OR NOT v_stu_active THEN
    RAISE EXCEPTION 'STUDENT_INACTIVE';
  END IF;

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

  SELECT rr.id INTO v_existing_pending_id
  FROM public.passkey_recovery_requests rr
  WHERE rr.student_id = p_student_id
    AND rr.instructor_id = p_instructor_id
    AND rr.status = 'pending'
  FOR UPDATE;

  IF v_existing_pending_id IS NOT NULL THEN
    RAISE EXCEPTION 'RECOVERY_REQUEST_ALREADY_PENDING';
  END IF;

  SELECT sc.id INTO v_active_cred_id
  FROM public.student_webauthn_credentials sc
  WHERE sc.student_id = p_student_id
    AND sc.instructor_id = p_instructor_id
    AND sc.revoked_at IS NULL
  LIMIT 1;

  INSERT INTO public.passkey_recovery_requests (
    instructor_id,
    student_id,
    session_id,
    course_id,
    previous_credential_row_id,
    recovery_category,
    student_reason,
    status,
    created_at,
    updated_at
  )
  VALUES (
    p_instructor_id,
    p_student_id,
    p_session_id,
    v_course_id,
    v_active_cred_id,
    p_category,
    pg_catalog.btrim(p_reason),
    'pending',
    v_now,
    v_now
  )
  RETURNING id INTO v_req_id;

  RETURN v_req_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.instructor_decide_recovery_request(
  p_request_id UUID,
  p_decision TEXT,
  p_verification_note TEXT DEFAULT NULL
)
RETURNS TEXT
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
  v_now TIMESTAMPTZ := pg_catalog.now();
  v_inst_status TEXT;
  v_req RECORD;
  v_revoked_row_id UUID;
  v_revoked_cred_id TEXT;
BEGIN
  IF v_uid IS NULL OR v_claim_role IS DISTINCT FROM 'authenticated' THEN
    RAISE EXCEPTION 'UNAUTHORIZED_INSTRUCTOR';
  END IF;

  IF p_decision NOT IN ('approved', 'rejected') THEN
    RAISE EXCEPTION 'INVALID_RECOVERY_DECISION';
  END IF;

  SELECT i.account_status INTO v_inst_status
  FROM public.instructors i
  WHERE i.id = v_uid
  FOR SHARE;

  IF NOT FOUND OR v_inst_status IS DISTINCT FROM 'active' THEN
    RAISE EXCEPTION 'UNAUTHORIZED_INSTRUCTOR';
  END IF;

  SELECT rr.* INTO v_req
  FROM public.passkey_recovery_requests rr
  WHERE rr.id = p_request_id
    AND rr.instructor_id = v_uid
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'RECOVERY_REQUEST_NOT_FOUND';
  END IF;

  IF v_req.status IS DISTINCT FROM 'pending' THEN
    RAISE EXCEPTION 'RECOVERY_ALREADY_DECIDED';
  END IF;

  IF p_decision = 'approved' THEN
    PERFORM 1
    FROM public.students st
    WHERE st.id = v_req.student_id
      AND st.instructor_id = v_uid
    FOR UPDATE;

    UPDATE public.student_webauthn_credentials sc
    SET
      revoked_at = v_now,
      revoked_by = v_uid,
      revocation_reason = 'recovery_approved'
    WHERE sc.student_id = v_req.student_id
      AND sc.instructor_id = v_uid
      AND sc.revoked_at IS NULL
    RETURNING sc.id, sc.credential_id INTO v_revoked_row_id, v_revoked_cred_id;

    UPDATE public.students
    SET
      device_fingerprint = NULL,
      has_webauthn_credential = FALSE,
      updated_at = v_now
    WHERE id = v_req.student_id
      AND instructor_id = v_uid;

    UPDATE public.passkey_recovery_requests
    SET
      status = 'approved',
      previous_credential_row_id = COALESCE(previous_credential_row_id, v_revoked_row_id),
      verification_note = NULLIF(pg_catalog.btrim(COALESCE(p_verification_note, '')), ''),
      reviewed_by = v_uid,
      reviewed_at = v_now,
      updated_at = v_now
    WHERE id = v_req.id;

    IF v_revoked_row_id IS NOT NULL THEN
      INSERT INTO public.security_events (
        instructor_id,
        student_id,
        credential_row_id,
        credential_ref,
        session_id,
        course_id,
        recovery_request_id,
        event_type,
        risk_level,
        summary,
        recommended_action,
        context
      )
      VALUES (
        v_uid,
        v_req.student_id,
        v_revoked_row_id,
        pg_catalog.left(v_revoked_cred_id, 18),
        v_req.session_id,
        v_req.course_id,
        v_req.id,
        'CREDENTIAL_REVOKED',
        'LOW',
        'تم إلغاء مفتاح الجهاز السابق بناءً على موافقة المحاضر على طلب الاستعادة.',
        'مراقبة ربط المفتاح الجديد للطالب.',
        pg_catalog.jsonb_build_object(
          'reason', 'recovery_approved',
          'category', v_req.recovery_category
        )
      );
    END IF;

    INSERT INTO public.security_events (
      instructor_id,
      student_id,
      credential_row_id,
      session_id,
      course_id,
      recovery_request_id,
      event_type,
      risk_level,
      summary,
      recommended_action,
      context
    )
    VALUES (
      v_uid,
      v_req.student_id,
      COALESCE(v_revoked_row_id, v_req.previous_credential_row_id),
      v_req.session_id,
      v_req.course_id,
      v_req.id,
      'RECOVERY_APPROVED',
      'LOW',
      'وافق المحاضر على طلب استعادة وإعادة ربط مفتاح الجهاز للطالب.',
      'يمكن للطالب الآن ربط جهاز جديد في الجلسة القادمة.',
      pg_catalog.jsonb_build_object(
        'category', v_req.recovery_category,
        'hasVerificationNote', NULLIF(pg_catalog.btrim(COALESCE(p_verification_note, '')), '') IS NOT NULL
      )
    );

    RETURN 'APPROVED';
  ELSE
    UPDATE public.passkey_recovery_requests
    SET
      status = 'rejected',
      verification_note = NULLIF(pg_catalog.btrim(COALESCE(p_verification_note, '')), ''),
      reviewed_by = v_uid,
      reviewed_at = v_now,
      updated_at = v_now
    WHERE id = v_req.id;

    INSERT INTO public.security_events (
      instructor_id,
      student_id,
      credential_row_id,
      session_id,
      course_id,
      recovery_request_id,
      event_type,
      risk_level,
      summary,
      recommended_action,
      context
    )
    VALUES (
      v_uid,
      v_req.student_id,
      v_req.previous_credential_row_id,
      v_req.session_id,
      v_req.course_id,
      v_req.id,
      'RECOVERY_REJECTED',
      'MEDIUM',
      'تم رفض طلب استعادة وإعادة ربط مفتاح الجهاز من قِبل المحاضر.',
      'مراجعة الطالب شخصياً عند استمرار الطلب.',
      pg_catalog.jsonb_build_object(
        'category', v_req.recovery_category,
        'hasVerificationNote', NULLIF(pg_catalog.btrim(COALESCE(p_verification_note, '')), '') IS NOT NULL
      )
    );

    RETURN 'REJECTED';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.instructor_review_security_event(
  p_event_id UUID,
  p_review_note TEXT DEFAULT NULL,
  p_mark_group BOOLEAN DEFAULT FALSE
)
RETURNS INT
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
  v_event RECORD;
  v_clean_note TEXT := NULLIF(pg_catalog.btrim(COALESCE(p_review_note, '')), '');
  v_count INT := 0;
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

  SELECT se.* INTO v_event
  FROM public.security_events se
  WHERE se.id = p_event_id
    AND se.instructor_id = v_uid;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'SECURITY_EVENT_NOT_FOUND';
  END IF;

  IF p_mark_group AND v_event.dedupe_key IS NOT NULL THEN
    WITH inserted AS (
      INSERT INTO public.security_event_reviews (
        event_id,
        instructor_id,
        reviewed_by,
        review_note
      )
      SELECT
        se.id,
        v_uid,
        v_uid,
        CASE WHEN v_clean_note IS NULL THEN NULL ELSE pg_catalog.left(v_clean_note, 500) END
      FROM public.security_events se
      WHERE se.instructor_id = v_uid
        AND se.dedupe_key = v_event.dedupe_key
      ON CONFLICT (event_id) DO NOTHING
      RETURNING 1
    )
    SELECT pg_catalog.count(*) INTO v_count FROM inserted;
  ELSE
    INSERT INTO public.security_event_reviews (
      event_id,
      instructor_id,
      reviewed_by,
      review_note
    )
    VALUES (
      v_event.id,
      v_uid,
      v_uid,
      CASE WHEN v_clean_note IS NULL THEN NULL ELSE pg_catalog.left(v_clean_note, 500) END
    )
    ON CONFLICT (event_id) DO NOTHING;

    GET DIAGNOSTICS v_count = ROW_COUNT;
  END IF;

  RETURN v_count;
END;
$$;

-- Preserve 1-arg signature of instructor_reset_student_fingerprint(UUID) while logging security audit event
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
  v_prev_fp BOOLEAN := FALSE;
  v_prev_webauthn BOOLEAN := FALSE;
  v_revoked_row_id UUID;
  v_revoked_cred_id TEXT;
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

  SELECT (st.device_fingerprint IS NOT NULL), st.has_webauthn_credential
  INTO v_prev_fp, v_prev_webauthn
  FROM public.students st
  WHERE st.id = p_student_id
    AND st.instructor_id = v_uid
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'STUDENT_NOT_OWNED';
  END IF;

  UPDATE public.students
  SET
    device_fingerprint = NULL,
    has_webauthn_credential = FALSE,
    updated_at = v_now
  WHERE id = p_student_id
    AND instructor_id = v_uid;

  UPDATE public.student_webauthn_credentials sc
  SET
    revoked_at = v_now,
    revoked_by = v_uid,
    revocation_reason = 'instructor_manual_reset'
  WHERE sc.student_id = p_student_id
    AND sc.instructor_id = v_uid
    AND sc.revoked_at IS NULL
  RETURNING sc.id, sc.credential_id INTO v_revoked_row_id, v_revoked_cred_id;

  UPDATE public.passkey_recovery_requests rr
  SET
    status = 'approved',
    previous_credential_row_id = COALESCE(rr.previous_credential_row_id, v_revoked_row_id),
    verification_note = COALESCE(rr.verification_note, 'تمت الموافقة عبر إعادة ضبط الجهاز بواسطة المحاضر'),
    reviewed_by = v_uid,
    reviewed_at = v_now,
    updated_at = v_now
  WHERE rr.student_id = p_student_id
    AND rr.instructor_id = v_uid
    AND rr.status = 'pending';

  IF v_revoked_row_id IS NOT NULL OR v_prev_fp OR v_prev_webauthn THEN
    INSERT INTO public.security_events (
      instructor_id,
      student_id,
      credential_row_id,
      credential_ref,
      event_type,
      risk_level,
      summary,
      recommended_action,
      context
    )
    VALUES (
      v_uid,
      p_student_id,
      v_revoked_row_id,
      CASE WHEN v_revoked_cred_id IS NULL THEN NULL ELSE pg_catalog.left(v_revoked_cred_id, 18) END,
      'CREDENTIAL_REVOKED',
      'LOW',
      'أعاد المحاضر ضبط ربط الجهاز ومفتاح WebAuthn للطالب يدوياً.',
      'سيُطلب من الطالب ربط جهاز جديد عند حضوره القادم.',
      pg_catalog.jsonb_build_object(
        'reason', 'instructor_manual_reset',
        'hadWebAuthn', v_revoked_row_id IS NOT NULL OR v_prev_webauthn,
        'hadLegacyFingerprint', v_prev_fp
      )
    );
  END IF;
END;
$$;

-- ----------------------------------------------------------------------------
-- 5. Strict Function ACLs (Zero PUBLIC / anon EXECUTE)
-- ----------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.prevent_security_audit_mutation()
  FROM PUBLIC, anon, authenticated, service_role;

REVOKE ALL ON FUNCTION public.log_security_event_internal(
  UUID, TEXT, TEXT, TEXT, UUID, UUID, TEXT, UUID, UUID, UUID, TEXT, TEXT, JSONB
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.log_security_event_internal(
  UUID, TEXT, TEXT, TEXT, UUID, UUID, TEXT, UUID, UUID, UUID, TEXT, TEXT, JSONB
) TO service_role;

REVOKE ALL ON FUNCTION public.mark_webauthn_credential_auth_failed(UUID, UUID)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mark_webauthn_credential_auth_failed(UUID, UUID)
  TO service_role;

REVOKE ALL ON FUNCTION public.register_student_webauthn_credential_atomic(
  UUID, UUID, UUID, TEXT, TEXT, INT, BIGINT, TEXT[], TEXT, TEXT, TEXT, TEXT, JSONB, BOOLEAN, BOOLEAN, BOOLEAN
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.register_student_webauthn_credential_atomic(
  UUID, UUID, UUID, TEXT, TEXT, INT, BIGINT, TEXT[], TEXT, TEXT, TEXT, TEXT, JSONB, BOOLEAN, BOOLEAN, BOOLEAN
) TO service_role;

REVOKE ALL ON FUNCTION public.create_passkey_recovery_request_atomic(UUID, UUID, UUID, TEXT, TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_passkey_recovery_request_atomic(UUID, UUID, UUID, TEXT, TEXT)
  TO service_role;

REVOKE ALL ON FUNCTION public.instructor_decide_recovery_request(UUID, TEXT, TEXT)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.instructor_decide_recovery_request(UUID, TEXT, TEXT)
  TO authenticated;

REVOKE ALL ON FUNCTION public.instructor_review_security_event(UUID, TEXT, BOOLEAN)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.instructor_review_security_event(UUID, TEXT, BOOLEAN)
  TO authenticated;

REVOKE ALL ON FUNCTION public.instructor_reset_student_fingerprint(UUID)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.instructor_reset_student_fingerprint(UUID)
  TO authenticated;

COMMIT;
