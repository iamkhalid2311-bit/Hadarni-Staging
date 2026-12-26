-- ============================================================================
-- HADARNI — TWO-HOUR SESSION LIFECYCLE, AUTOMATIC CLOSURE & EXTENSION AUDIT
-- Staging Target Only | Preserves Model A, RLS, Canonical Lock Ordering & Zero Data Loss
-- ============================================================================

-- 1. Extend public.sessions with authoritative expiration deadline & closure reason
ALTER TABLE public.sessions
  ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS close_reason TEXT;

UPDATE public.sessions
SET
  expires_at = COALESCE(expires_at, opened_at + INTERVAL '120 minutes'),
  close_reason = CASE
    WHEN close_reason IS NOT NULL THEN close_reason
    WHEN closed_at IS NOT NULL OR is_active = FALSE THEN 'manual'
    ELSE NULL
  END
WHERE expires_at IS NULL
   OR (close_reason IS NULL AND (closed_at IS NOT NULL OR is_active = FALSE));

ALTER TABLE public.sessions
  ALTER COLUMN expires_at SET DEFAULT (pg_catalog.now() + INTERVAL '120 minutes'),
  ALTER COLUMN expires_at SET NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.sessions'::regclass
      AND conname = 'sessions_expires_after_opened_ck'
  ) THEN
    ALTER TABLE public.sessions
      ADD CONSTRAINT sessions_expires_after_opened_ck
      CHECK (expires_at > opened_at);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.sessions'::regclass
      AND conname = 'sessions_close_reason_ck'
  ) THEN
    ALTER TABLE public.sessions
      ADD CONSTRAINT sessions_close_reason_ck
      CHECK (close_reason IS NULL OR close_reason IN ('manual', 'expired', 'instructor_suspended'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS sessions_active_expires_at_idx
  ON public.sessions (expires_at)
  WHERE is_active = TRUE AND closed_at IS NULL;

-- Least-privilege column grant: authenticated instructors may read expires_at & close_reason only.
REVOKE INSERT, UPDATE, DELETE ON public.sessions FROM PUBLIC, anon, authenticated;
GRANT SELECT (expires_at, close_reason) ON public.sessions TO authenticated;

-- 2. Append-only auditable session extension ledger
CREATE TABLE IF NOT EXISTS public.session_extensions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id UUID NOT NULL,
  instructor_id UUID NOT NULL REFERENCES public.instructors(id) ON DELETE RESTRICT,
  previous_expires_at TIMESTAMPTZ NOT NULL,
  new_expires_at TIMESTAMPTZ NOT NULL,
  extension_minutes INT NOT NULL CHECK (extension_minutes IN (15, 30)),
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now(),
  CONSTRAINT session_extensions_session_instructor_fk
    FOREIGN KEY (session_id, instructor_id)
    REFERENCES public.sessions (id, instructor_id)
    ON DELETE RESTRICT,
  CONSTRAINT session_extensions_deadline_advance_ck
    CHECK (new_expires_at > previous_expires_at)
);

CREATE INDEX IF NOT EXISTS session_extensions_session_created_idx
  ON public.session_extensions (session_id, created_at DESC);

CREATE INDEX IF NOT EXISTS session_extensions_instructor_created_idx
  ON public.session_extensions (instructor_id, created_at DESC);

ALTER TABLE public.session_extensions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.session_extensions FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.session_extensions TO authenticated;
GRANT ALL ON public.session_extensions TO service_role;

DROP POLICY IF EXISTS session_extensions_select_own ON public.session_extensions;
CREATE POLICY session_extensions_select_own ON public.session_extensions
  FOR SELECT TO authenticated
  USING (public.is_active_instructor() AND auth.uid() = instructor_id);

CREATE OR REPLACE FUNCTION public.prevent_session_extension_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  RAISE EXCEPTION 'SESSION_EXTENSIONS_APPEND_ONLY';
END;
$$;

REVOKE ALL ON FUNCTION public.prevent_session_extension_mutation() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_session_extensions_no_update_delete ON public.session_extensions;
CREATE TRIGGER trg_session_extensions_no_update_delete
  BEFORE UPDATE OR DELETE ON public.session_extensions
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_session_extension_mutation();

-- 3. Update start_session_atomic to set 120-minute authoritative deadline & retire stale expired sessions
DROP FUNCTION IF EXISTS public.start_session_atomic(UUID);
CREATE FUNCTION public.start_session_atomic(p_course_id UUID)
RETURNS TABLE(
  id UUID,
  course_id UUID,
  is_active BOOLEAN,
  opened_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ
)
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
  v_rand_bytes BYTEA;
  v_chunk BIGINT;
  v_idx INT;
  v_secret TEXT := '';
  v_alphabet CONSTANT TEXT := 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  v_session_id UUID;
  v_is_active BOOLEAN;
  v_opened_at TIMESTAMPTZ;
  v_expires_at TIMESTAMPTZ;
  g INT;
  k INT;
BEGIN
  IF v_uid IS NULL OR v_claim_role IS DISTINCT FROM 'authenticated' THEN
    RAISE EXCEPTION 'UNAUTHORIZED_INSTRUCTOR';
  END IF;

  -- Canonical lock order: (L1) instructors FOR SHARE -> (L2) courses -> (L3) sessions
  SELECT i.account_status INTO v_inst_status
  FROM public.instructors i
  WHERE i.id = v_uid
  FOR SHARE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'UNAUTHORIZED_INSTRUCTOR';
  END IF;

  IF v_inst_status IS DISTINCT FROM 'active' THEN
    RAISE EXCEPTION 'INSTRUCTOR_SUSPENDED';
  END IF;

  IF p_course_id IS NULL OR NOT EXISTS (
    SELECT 1
    FROM public.courses c
    WHERE c.id = p_course_id
      AND c.instructor_id = v_uid
      AND c.archived_at IS NULL
  ) THEN
    RAISE EXCEPTION 'UNAUTHORIZED_COURSE';
  END IF;

  -- Lazily close any already-expired session belonging to this instructor before enforcing 1-active-session
  WITH expired_owned AS (
    UPDATE public.sessions s
    SET
      is_active = FALSE,
      closed_at = COALESCE(s.closed_at, v_now),
      close_reason = COALESCE(s.close_reason, 'expired')
    WHERE s.instructor_id = v_uid
      AND s.is_active = TRUE
      AND (s.closed_at IS NOT NULL OR s.expires_at <= v_now)
    RETURNING s.id
  )
  UPDATE public.attendance_challenges ac
  SET used_at = v_now
  FROM expired_owned eo
  WHERE ac.session_id = eo.id
    AND ac.instructor_id = v_uid
    AND ac.used_at IS NULL;

  IF EXISTS (
    SELECT 1
    FROM public.sessions s
    WHERE s.instructor_id = v_uid
      AND s.is_active = TRUE
      AND s.closed_at IS NULL
      AND s.expires_at > v_now
  ) THEN
    RAISE EXCEPTION 'ACTIVE_SESSION_ALREADY_EXISTS';
  END IF;

  v_rand_bytes := extensions.gen_random_bytes(20);
  FOR g IN 0..3 LOOP
    v_chunk := (pg_catalog.get_byte(v_rand_bytes, g * 5)::BIGINT << 32)
            | (pg_catalog.get_byte(v_rand_bytes, g * 5 + 1)::BIGINT << 24)
            | (pg_catalog.get_byte(v_rand_bytes, g * 5 + 2)::BIGINT << 16)
            | (pg_catalog.get_byte(v_rand_bytes, g * 5 + 3)::BIGINT << 8)
            | pg_catalog.get_byte(v_rand_bytes, g * 5 + 4)::BIGINT;
    FOR k IN 0..7 LOOP
      v_idx := ((v_chunk >> ((7 - k) * 5)) & 31)::INT;
      v_secret := v_secret || pg_catalog.substr(v_alphabet, v_idx + 1, 1);
    END LOOP;
  END LOOP;

  v_opened_at := v_now;
  v_expires_at := v_now + INTERVAL '120 minutes';

  BEGIN
    INSERT INTO public.sessions (course_id, instructor_id, is_active, opened_at, expires_at)
    VALUES (p_course_id, v_uid, TRUE, v_opened_at, v_expires_at)
    RETURNING public.sessions.id, public.sessions.is_active, public.sessions.opened_at, public.sessions.expires_at
    INTO v_session_id, v_is_active, v_opened_at, v_expires_at;
  EXCEPTION
    WHEN unique_violation THEN
      RAISE EXCEPTION 'ACTIVE_SESSION_ALREADY_EXISTS';
  END;

  INSERT INTO public.session_secrets (session_id, instructor_id, secret_key)
  VALUES (v_session_id, v_uid, v_secret);

  RETURN QUERY SELECT v_session_id, p_course_id, v_is_active, v_opened_at, v_expires_at;
END;
$$;

REVOKE ALL ON FUNCTION public.start_session_atomic(UUID) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.start_session_atomic(UUID) TO authenticated;

-- 4. Update close_session_atomic to record close_reason = 'manual'
CREATE OR REPLACE FUNCTION public.close_session_atomic(p_session_id UUID)
RETURNS TABLE(id UUID, closed_at TIMESTAMPTZ)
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
  v_sess_instructor UUID;
  v_is_active BOOLEAN;
  v_closed_at TIMESTAMPTZ;
BEGIN
  IF v_uid IS NULL OR v_claim_role IS DISTINCT FROM 'authenticated' THEN
    RAISE EXCEPTION 'UNAUTHORIZED_INSTRUCTOR';
  END IF;

  IF p_session_id IS NULL THEN
    RAISE EXCEPTION 'INVALID_SESSION_ID';
  END IF;

  SELECT i.account_status INTO v_inst_status
  FROM public.instructors i
  WHERE i.id = v_uid
  FOR SHARE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'UNAUTHORIZED_INSTRUCTOR';
  END IF;

  IF v_inst_status IS DISTINCT FROM 'active' THEN
    RAISE EXCEPTION 'INSTRUCTOR_SUSPENDED';
  END IF;

  SELECT s.instructor_id, s.is_active, s.closed_at
  INTO v_sess_instructor, v_is_active, v_closed_at
  FROM public.sessions s
  WHERE s.id = p_session_id
  FOR UPDATE;

  IF NOT FOUND OR v_sess_instructor IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'SESSION_NOT_OWNED';
  END IF;

  IF NOT v_is_active OR v_closed_at IS NOT NULL THEN
    RAISE EXCEPTION 'SESSION_ALREADY_CLOSED';
  END IF;

  UPDATE public.sessions s
  SET
    is_active = FALSE,
    closed_at = v_now,
    close_reason = COALESCE(s.close_reason, 'manual')
  WHERE s.id = p_session_id
    AND s.instructor_id = v_uid
    AND s.is_active = TRUE;

  UPDATE public.attendance_challenges ac
  SET used_at = v_now
  WHERE ac.session_id = p_session_id
    AND ac.instructor_id = v_uid
    AND ac.used_at IS NULL;

  RETURN QUERY SELECT p_session_id, v_now;
END;
$$;

REVOKE ALL ON FUNCTION public.close_session_atomic(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.close_session_atomic(UUID) TO authenticated;

-- 5. Update platform_set_instructor_status so suspensions set close_reason = 'instructor_suspended'
CREATE OR REPLACE FUNCTION public.platform_set_instructor_status(
  p_admin_user_id UUID,
  p_instructor_id UUID,
  p_status TEXT,
  p_reason TEXT DEFAULT NULL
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
  v_now TIMESTAMPTZ := pg_catalog.now();
BEGIN
  IF v_claim_role IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'UNAUTHORIZED_CALLER_ROLE';
  END IF;

  IF p_admin_user_id IS NULL OR NOT EXISTS (
    SELECT 1
    FROM public.platform_admins pa
    WHERE pa.user_id = p_admin_user_id
      AND pa.is_active = TRUE
      AND pa.revoked_at IS NULL
  ) THEN
    RAISE EXCEPTION 'UNAUTHORIZED_PLATFORM_ADMIN';
  END IF;

  IF p_status NOT IN ('active', 'suspended') THEN
    RAISE EXCEPTION 'INVALID_ACCOUNT_STATUS';
  END IF;

  UPDATE public.instructors
  SET
    account_status = p_status,
    suspended_at = CASE WHEN p_status = 'suspended' THEN v_now ELSE NULL END,
    suspended_reason = CASE
      WHEN p_status = 'suspended' THEN NULLIF(pg_catalog.btrim(p_reason), '')
      ELSE NULL
    END
  WHERE id = p_instructor_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'INSTRUCTOR_NOT_FOUND';
  END IF;

  IF p_status = 'suspended' THEN
    UPDATE public.sessions
    SET
      is_active = FALSE,
      closed_at = COALESCE(closed_at, v_now),
      close_reason = COALESCE(close_reason, 'instructor_suspended')
    WHERE instructor_id = p_instructor_id
      AND is_active = TRUE;

    UPDATE public.attendance_challenges
    SET used_at = v_now
    WHERE instructor_id = p_instructor_id
      AND used_at IS NULL;
  END IF;

  INSERT INTO public.platform_audit_logs (admin_user_id, target_instructor_id, action, reason)
  VALUES (
    p_admin_user_id,
    p_instructor_id,
    CASE WHEN p_status = 'suspended' THEN 'SUSPEND_INSTRUCTOR' ELSE 'REACTIVATE_INSTRUCTOR' END,
    NULLIF(pg_catalog.btrim(p_reason), '')
  );
END;
$$;

REVOKE ALL ON FUNCTION public.platform_set_instructor_status(UUID, UUID, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.platform_set_instructor_status(UUID, UUID, TEXT, TEXT) TO service_role;

-- 6. Atomic, serialized, auditable 15/30-minute session extension RPC
CREATE OR REPLACE FUNCTION public.instructor_extend_session_atomic(
  p_session_id UUID,
  p_extension_minutes INT
)
RETURNS TABLE(
  session_id UUID,
  previous_expires_at TIMESTAMPTZ,
  new_expires_at TIMESTAMPTZ,
  extension_minutes INT,
  extended_at TIMESTAMPTZ
)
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
  v_course_id UUID;
  v_sess_instructor UUID;
  v_course_archived_at TIMESTAMPTZ;
  v_is_active BOOLEAN;
  v_closed_at TIMESTAMPTZ;
  v_prev_expires_at TIMESTAMPTZ;
  v_new_expires_at TIMESTAMPTZ;
BEGIN
  IF v_uid IS NULL OR v_claim_role IS DISTINCT FROM 'authenticated' THEN
    RAISE EXCEPTION 'UNAUTHORIZED_INSTRUCTOR';
  END IF;

  IF p_session_id IS NULL THEN
    RAISE EXCEPTION 'INVALID_SESSION_ID';
  END IF;

  IF p_extension_minutes IS NULL OR p_extension_minutes NOT IN (15, 30) THEN
    RAISE EXCEPTION 'INVALID_EXTENSION_DURATION';
  END IF;

  -- (L1) Instructor FOR SHARE
  SELECT i.account_status INTO v_inst_status
  FROM public.instructors i
  WHERE i.id = v_uid
  FOR SHARE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'UNAUTHORIZED_INSTRUCTOR';
  END IF;

  IF v_inst_status IS DISTINCT FROM 'active' THEN
    RAISE EXCEPTION 'INSTRUCTOR_SUSPENDED';
  END IF;

  SELECT s.course_id, s.instructor_id
  INTO v_course_id, v_sess_instructor
  FROM public.sessions s
  WHERE s.id = p_session_id;

  IF NOT FOUND OR v_sess_instructor IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'SESSION_NOT_OWNED';
  END IF;

  -- (L2) Course FOR SHARE
  SELECT c.archived_at INTO v_course_archived_at
  FROM public.courses c
  WHERE c.id = v_course_id
    AND c.instructor_id = v_uid
  FOR SHARE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'UNAUTHORIZED_COURSE';
  END IF;

  IF v_course_archived_at IS NOT NULL THEN
    RAISE EXCEPTION 'COURSE_ARCHIVED';
  END IF;

  -- (L3a) Session FOR UPDATE (serializes concurrent extensions & races with auto-close)
  SELECT s.is_active, s.closed_at, s.expires_at
  INTO v_is_active, v_closed_at, v_prev_expires_at
  FROM public.sessions s
  WHERE s.id = p_session_id
    AND s.course_id = v_course_id
    AND s.instructor_id = v_uid
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'SESSION_NOT_OWNED';
  END IF;

  IF NOT v_is_active OR v_closed_at IS NOT NULL THEN
    RAISE EXCEPTION 'SESSION_CLOSED';
  END IF;

  IF v_prev_expires_at IS NULL OR v_prev_expires_at <= v_now THEN
    RAISE EXCEPTION 'SESSION_EXPIRED';
  END IF;

  v_new_expires_at := v_prev_expires_at + pg_catalog.make_interval(mins => p_extension_minutes);

  UPDATE public.sessions s
  SET expires_at = v_new_expires_at
  WHERE s.id = p_session_id
    AND s.instructor_id = v_uid
    AND s.is_active = TRUE
    AND s.closed_at IS NULL;

  INSERT INTO public.session_extensions (
    session_id,
    instructor_id,
    previous_expires_at,
    new_expires_at,
    extension_minutes,
    created_at
  )
  VALUES (
    p_session_id,
    v_uid,
    v_prev_expires_at,
    v_new_expires_at,
    p_extension_minutes,
    v_now
  );

  RETURN QUERY
  SELECT
    p_session_id,
    v_prev_expires_at,
    v_new_expires_at,
    p_extension_minutes,
    v_now;
END;
$$;

REVOKE ALL ON FUNCTION public.instructor_extend_session_atomic(UUID, INT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.instructor_extend_session_atomic(UUID, INT) TO authenticated;

-- 7. Enforce authoritative s.expires_at > pg_catalog.now() across ALL attendance,
--    challenge, continuation, manual attendance, and WebAuthn RPCs.

CREATE OR REPLACE FUNCTION public.finalize_student_attendance_atomic(
  p_session_id UUID,
  p_student_id UUID,
  p_instructor_id UUID,
  p_challenge_id UUID,
  p_device_hash TEXT,
  p_max_session_age_hours INTEGER DEFAULT 12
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
  v_inst_status TEXT;
  v_course_id UUID;
  v_sess_instructor_id UUID;
  v_is_active BOOLEAN;
  v_opened_at TIMESTAMPTZ;
  v_closed_at TIMESTAMPTZ;
  v_expires_at TIMESTAMPTZ;
  v_ch_used_at TIMESTAMPTZ;
  v_ch_expires_at TIMESTAMPTZ;
  v_ch_finalized_at TIMESTAMPTZ;
  v_stu_active BOOLEAN;
  v_stu_fp TEXT;
  v_inserted_id UUID;
BEGIN
  IF v_claim_role IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'UNAUTHORIZED_CALLER_ROLE';
  END IF;

  SELECT i.account_status INTO v_inst_status
  FROM public.instructors i
  WHERE i.id = p_instructor_id
  FOR SHARE;

  IF v_inst_status IS DISTINCT FROM 'active' THEN
    RETURN 'INSTRUCTOR_SUSPENDED';
  END IF;

  SELECT s.course_id, s.instructor_id, s.is_active, s.opened_at, s.closed_at, s.expires_at
  INTO v_course_id, v_sess_instructor_id, v_is_active, v_opened_at, v_closed_at, v_expires_at
  FROM public.sessions s
  WHERE s.id = p_session_id
  FOR SHARE;

  IF v_course_id IS NULL
     OR v_sess_instructor_id IS DISTINCT FROM p_instructor_id
     OR NOT v_is_active
     OR v_closed_at IS NOT NULL
     OR v_opened_at > v_now
     OR v_expires_at IS NULL
     OR v_expires_at <= v_now THEN
    RETURN 'SESSION_CLOSED';
  END IF;

  SELECT ac.used_at, ac.expires_at, ac.finalized_at
  INTO v_ch_used_at, v_ch_expires_at, v_ch_finalized_at
  FROM public.attendance_challenges ac
  WHERE ac.id = p_challenge_id
    AND ac.session_id = p_session_id
    AND ac.student_id = p_student_id
    AND ac.instructor_id = p_instructor_id
  FOR UPDATE;

  IF NOT FOUND
     OR v_ch_used_at IS NULL
     OR v_ch_finalized_at IS NOT NULL
     OR v_ch_expires_at + INTERVAL '5 seconds' < v_now THEN
    RETURN 'CHALLENGE_INVALID';
  END IF;

  SELECT st.is_active, st.device_fingerprint
  INTO v_stu_active, v_stu_fp
  FROM public.students st
  WHERE st.id = p_student_id
    AND st.instructor_id = p_instructor_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN 'STUDENT_NOT_FOUND';
  END IF;

  IF NOT v_stu_active THEN
    RETURN 'STUDENT_INACTIVE';
  END IF;

  PERFORM 1
  FROM public.course_enrollments ce
  WHERE ce.course_id = v_course_id
    AND ce.student_id = p_student_id
    AND ce.instructor_id = p_instructor_id
    AND ce.removed_at IS NULL
  FOR SHARE;

  IF NOT FOUND THEN
    RETURN 'NOT_ENROLLED';
  END IF;

  IF v_stu_fp IS NOT NULL AND v_stu_fp IS DISTINCT FROM p_device_hash THEN
    RETURN 'DEVICE_MISMATCH';
  END IF;

  IF v_stu_fp IS NULL THEN
    UPDATE public.students
    SET device_fingerprint = p_device_hash
    WHERE id = p_student_id
      AND instructor_id = p_instructor_id
      AND device_fingerprint IS NULL;
  END IF;

  UPDATE public.attendance_challenges
  SET finalized_at = v_now
  WHERE id = p_challenge_id
    AND finalized_at IS NULL;

  INSERT INTO public.attendance (
    session_id,
    course_id,
    student_id,
    instructor_id,
    status,
    attendance_source,
    recorded_by,
    manual_reason
  )
  VALUES (
    p_session_id,
    v_course_id,
    p_student_id,
    p_instructor_id,
    'present',
    'electronic',
    NULL,
    NULL
  )
  ON CONFLICT (session_id, student_id) DO NOTHING
  RETURNING id INTO v_inserted_id;

  IF v_inserted_id IS NULL THEN
    RETURN 'ALREADY_ATTENDED';
  END IF;

  RETURN 'RECORDED';
END;
$$;

REVOKE ALL ON FUNCTION public.finalize_student_attendance_atomic(UUID, UUID, UUID, UUID, TEXT, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.finalize_student_attendance_atomic(UUID, UUID, UUID, UUID, TEXT, INTEGER) TO service_role;

CREATE OR REPLACE FUNCTION public.instructor_record_manual_attendance(
  p_session_id UUID,
  p_student_id UUID,
  p_reason TEXT,
  p_status TEXT DEFAULT 'manual',
  p_notes TEXT DEFAULT NULL
)
RETURNS TABLE(
  attendance_id UUID,
  session_id UUID,
  student_id UUID,
  status TEXT,
  attendance_source TEXT,
  recorded_at TIMESTAMPTZ
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
  v_uid UUID := auth.uid();
  v_claim_role TEXT := COALESCE(
    NULLIF(pg_catalog.current_setting('request.jwt.claim.role', true), ''),
    NULLIF(pg_catalog.current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'
  );
  v_now TIMESTAMPTZ := pg_catalog.now();
  v_reason TEXT := NULLIF(pg_catalog.btrim(p_reason), '');
  v_notes TEXT := NULLIF(pg_catalog.btrim(p_notes), '');
  v_inst_status TEXT;
  v_course_id UUID;
  v_sess_instructor UUID;
  v_course_archived_at TIMESTAMPTZ;
  v_is_active BOOLEAN;
  v_opened_at TIMESTAMPTZ;
  v_closed_at TIMESTAMPTZ;
  v_expires_at TIMESTAMPTZ;
  v_stu_instructor UUID;
  v_stu_active BOOLEAN;
  v_att_id UUID;
  v_recorded_at TIMESTAMPTZ;
BEGIN
  IF v_uid IS NULL OR v_claim_role IS DISTINCT FROM 'authenticated' THEN
    RAISE EXCEPTION 'UNAUTHORIZED_INSTRUCTOR';
  END IF;

  IF p_session_id IS NULL OR p_student_id IS NULL THEN
    RAISE EXCEPTION 'INVALID_MANUAL_INPUT';
  END IF;

  IF p_status NOT IN ('manual', 'absent') THEN
    RAISE EXCEPTION 'INVALID_MANUAL_STATUS';
  END IF;

  IF v_reason IS NULL OR pg_catalog.char_length(v_reason) < 3 OR pg_catalog.char_length(v_reason) > 300 THEN
    RAISE EXCEPTION 'INVALID_MANUAL_REASON';
  END IF;

  IF v_notes IS NOT NULL AND pg_catalog.char_length(v_notes) > 500 THEN
    RAISE EXCEPTION 'INVALID_MANUAL_NOTES';
  END IF;

  -- (L1) Instructor FOR SHARE
  SELECT i.account_status INTO v_inst_status
  FROM public.instructors i
  WHERE i.id = v_uid
  FOR SHARE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'UNAUTHORIZED_INSTRUCTOR';
  END IF;

  IF v_inst_status IS DISTINCT FROM 'active' THEN
    RAISE EXCEPTION 'INSTRUCTOR_SUSPENDED';
  END IF;

  SELECT s.course_id, s.instructor_id
  INTO v_course_id, v_sess_instructor
  FROM public.sessions s
  WHERE s.id = p_session_id;

  IF NOT FOUND OR v_sess_instructor IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'SESSION_NOT_OWNED';
  END IF;

  -- (L2) Course FOR SHARE
  SELECT c.archived_at INTO v_course_archived_at
  FROM public.courses c
  WHERE c.id = v_course_id
    AND c.instructor_id = v_uid
  FOR SHARE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'UNAUTHORIZED_COURSE';
  END IF;

  IF v_course_archived_at IS NOT NULL THEN
    RAISE EXCEPTION 'COURSE_ARCHIVED';
  END IF;

  -- (L3a) Session FOR SHARE & verify open + unexpired deadline
  SELECT s.is_active, s.opened_at, s.closed_at, s.expires_at
  INTO v_is_active, v_opened_at, v_closed_at, v_expires_at
  FROM public.sessions s
  WHERE s.id = p_session_id
    AND s.course_id = v_course_id
    AND s.instructor_id = v_uid
  FOR SHARE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'SESSION_NOT_OWNED';
  END IF;

  IF NOT v_is_active OR v_closed_at IS NOT NULL THEN
    RAISE EXCEPTION 'SESSION_CLOSED';
  END IF;

  IF v_opened_at > v_now OR v_expires_at IS NULL OR v_expires_at <= v_now THEN
    RAISE EXCEPTION 'SESSION_EXPIRED';
  END IF;

  -- (L4a) Student FOR UPDATE
  SELECT st.instructor_id, st.is_active
  INTO v_stu_instructor, v_stu_active
  FROM public.students st
  WHERE st.id = p_student_id
  FOR UPDATE;

  IF NOT FOUND OR v_stu_instructor IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'STUDENT_NOT_OWNED';
  END IF;

  IF NOT v_stu_active THEN
    RAISE EXCEPTION 'STUDENT_INACTIVE';
  END IF;

  -- (L4b) Active enrollment FOR SHARE
  PERFORM 1
  FROM public.course_enrollments ce
  WHERE ce.course_id = v_course_id
    AND ce.student_id = p_student_id
    AND ce.instructor_id = v_uid
    AND ce.removed_at IS NULL
  FOR SHARE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'STUDENT_NOT_ENROLLED';
  END IF;

  INSERT INTO public.attendance (
    session_id,
    course_id,
    student_id,
    instructor_id,
    status,
    attendance_source,
    recorded_by,
    manual_reason,
    notes,
    recorded_at
  )
  VALUES (
    p_session_id,
    v_course_id,
    p_student_id,
    v_uid,
    p_status,
    'manual',
    v_uid,
    v_reason,
    v_notes,
    v_now
  )
  ON CONFLICT (session_id, student_id) DO NOTHING
  RETURNING public.attendance.id, public.attendance.recorded_at
  INTO v_att_id, v_recorded_at;

  IF v_att_id IS NULL THEN
    RAISE EXCEPTION 'ALREADY_ATTENDED';
  END IF;

  INSERT INTO public.attendance_audit_logs (
    attendance_id,
    session_id,
    course_id,
    student_id,
    instructor_id,
    performed_by,
    action,
    reason,
    created_at
  )
  VALUES (
    v_att_id,
    p_session_id,
    v_course_id,
    p_student_id,
    v_uid,
    v_uid,
    CASE WHEN p_status = 'absent' THEN 'MANUAL_MARK_ABSENT' ELSE 'MANUAL_MARK_PRESENT' END,
    v_reason,
    v_now
  );

  RETURN QUERY
  SELECT
    v_att_id,
    p_session_id,
    p_student_id,
    p_status,
    'manual'::TEXT,
    v_recorded_at;
END;
$$;

REVOKE ALL ON FUNCTION public.instructor_record_manual_attendance(UUID, UUID, TEXT, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.instructor_record_manual_attendance(UUID, UUID, TEXT, TEXT, TEXT) TO authenticated;

CREATE OR REPLACE FUNCTION public.get_or_create_attendance_challenge_atomic(
  p_session_id UUID,
  p_student_id UUID,
  p_instructor_id UUID,
  p_time_step BIGINT,
  p_qr_step BIGINT,
  p_qr_token_hash TEXT,
  p_expires_at TIMESTAMPTZ,
  p_force_new BOOLEAN DEFAULT FALSE
)
RETURNS TABLE(challenge_id UUID, time_step BIGINT, expires_at TIMESTAMPTZ, reused BOOLEAN, conflict BOOLEAN)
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
  v_sess_instructor_id UUID;
  v_is_active BOOLEAN;
  v_closed_at TIMESTAMPTZ;
  v_sess_expires_at TIMESTAMPTZ;
  v_stu_active BOOLEAN;
  v_existing RECORD;
  v_new_id UUID;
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

  SELECT s.course_id, s.instructor_id, s.is_active, s.closed_at, s.expires_at
  INTO v_course_id, v_sess_instructor_id, v_is_active, v_closed_at, v_sess_expires_at
  FROM public.sessions s
  WHERE s.id = p_session_id
  FOR SHARE;

  IF v_course_id IS NULL
     OR v_sess_instructor_id IS DISTINCT FROM p_instructor_id
     OR NOT v_is_active
     OR v_closed_at IS NOT NULL
     OR v_sess_expires_at IS NULL
     OR v_sess_expires_at <= v_now THEN
    RAISE EXCEPTION 'SESSION_CLOSED';
  END IF;

  SELECT ac.* INTO v_existing
  FROM public.attendance_challenges ac
  WHERE ac.session_id = p_session_id
    AND ac.student_id = p_student_id
    AND ac.used_at IS NULL
    AND ac.finalized_at IS NULL
  ORDER BY ac.created_at DESC
  LIMIT 1
  FOR UPDATE;

  SELECT st.is_active INTO v_stu_active
  FROM public.students st
  WHERE st.id = p_student_id
    AND st.instructor_id = p_instructor_id
  FOR SHARE;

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

  IF EXISTS (
    SELECT 1
    FROM public.attendance a
    WHERE a.session_id = p_session_id
      AND a.student_id = p_student_id
  ) THEN
    RAISE EXCEPTION 'ALREADY_ATTENDED';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.attendance_challenges ac
    WHERE ac.session_id = p_session_id
      AND ac.student_id = p_student_id
      AND ac.qr_token_hash = p_qr_token_hash
      AND ac.finalized_at IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'QR_TOKEN_REPLAYED';
  END IF;

  IF v_existing.id IS NOT NULL
     AND v_existing.in_flight_at IS NOT NULL
     AND v_existing.in_flight_at > v_now - INTERVAL '30 seconds'
     AND v_existing.expires_at > v_now THEN
    RETURN QUERY SELECT v_existing.id, v_existing.time_step, v_existing.expires_at, TRUE, TRUE;
    RETURN;
  END IF;

  IF v_existing.id IS NOT NULL
     AND NOT p_force_new
     AND v_existing.time_step = p_time_step
     AND v_existing.expires_at > v_now + INTERVAL '5 seconds' THEN
    RETURN QUERY SELECT v_existing.id, v_existing.time_step, v_existing.expires_at, TRUE, FALSE;
    RETURN;
  END IF;

  UPDATE public.attendance_challenges AS ac
  SET used_at = v_now
  WHERE ac.session_id = p_session_id
    AND ac.student_id = p_student_id
    AND ac.used_at IS NULL
    AND (
      ac.in_flight_at IS NULL
      OR ac.in_flight_at <= v_now - INTERVAL '30 seconds'
      OR ac.expires_at <= v_now
    );

  INSERT INTO public.attendance_challenges (
    session_id,
    student_id,
    instructor_id,
    time_step,
    qr_step,
    qr_token_hash,
    expires_at
  )
  VALUES (
    p_session_id,
    p_student_id,
    p_instructor_id,
    p_time_step,
    p_qr_step,
    p_qr_token_hash,
    p_expires_at
  )
  RETURNING id INTO v_new_id;

  RETURN QUERY SELECT v_new_id, p_time_step, p_expires_at, FALSE, FALSE;
END;
$$;

REVOKE ALL ON FUNCTION public.get_or_create_attendance_challenge_atomic(UUID, UUID, UUID, BIGINT, BIGINT, TEXT, TIMESTAMPTZ, BOOLEAN) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_or_create_attendance_challenge_atomic(UUID, UUID, UUID, BIGINT, BIGINT, TEXT, TIMESTAMPTZ, BOOLEAN) TO service_role;

CREATE OR REPLACE FUNCTION public.consume_attendance_challenge(
  p_challenge_id UUID,
  p_session_id UUID,
  p_student_id UUID
)
RETURNS TABLE(time_step BIGINT, qr_step BIGINT, expires_at TIMESTAMPTZ)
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
  v_expires_at TIMESTAMPTZ;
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

  SELECT s.is_active, s.closed_at, s.expires_at
  INTO v_is_active, v_closed_at, v_expires_at
  FROM public.sessions s
  WHERE s.id = p_session_id
    AND s.instructor_id = v_instructor_id
  FOR SHARE;

  IF NOT FOUND
     OR NOT v_is_active
     OR v_closed_at IS NOT NULL
     OR v_expires_at IS NULL
     OR v_expires_at <= v_now THEN
    RETURN;
  END IF;

  RETURN QUERY
  UPDATE public.attendance_challenges ac
  SET used_at = v_now
  WHERE ac.id = p_challenge_id
    AND ac.session_id = p_session_id
    AND ac.student_id = p_student_id
    AND ac.instructor_id = v_instructor_id
    AND ac.used_at IS NULL
    AND ac.finalized_at IS NULL
    AND ac.expires_at > v_now
  RETURNING ac.time_step, ac.qr_step, ac.expires_at;
END;
$$;

REVOKE ALL ON FUNCTION public.consume_attendance_challenge(UUID, UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consume_attendance_challenge(UUID, UUID, UUID) TO service_role;

CREATE OR REPLACE FUNCTION public.issue_student_session_authorization_atomic(
  p_session_id UUID,
  p_student_id UUID,
  p_instructor_id UUID,
  p_token_hash TEXT,
  p_qr_step BIGINT,
  p_qr_token_hash TEXT,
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
  v_sess_expires_at TIMESTAMPTZ;
  v_stu_active BOOLEAN;
  v_auth_id UUID;
BEGIN
  IF v_claim_role IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'UNAUTHORIZED_CALLER_ROLE';
  END IF;

  IF p_token_hash IS NULL OR pg_catalog.char_length(p_token_hash) < 32
     OR p_qr_token_hash IS NULL OR pg_catalog.char_length(p_qr_token_hash) < 32 THEN
    RAISE EXCEPTION 'INVALID_CONTINUATION_INPUT';
  END IF;

  SELECT i.account_status INTO v_inst_status
  FROM public.instructors i
  WHERE i.id = p_instructor_id
  FOR SHARE;

  IF NOT FOUND OR v_inst_status IS DISTINCT FROM 'active' THEN
    RAISE EXCEPTION 'INSTRUCTOR_SUSPENDED';
  END IF;

  SELECT s.course_id, s.instructor_id INTO v_course_id, v_sess_instructor_id
  FROM public.sessions s
  WHERE s.id = p_session_id;

  IF NOT FOUND OR v_sess_instructor_id IS DISTINCT FROM p_instructor_id THEN
    RAISE EXCEPTION 'SESSION_CLOSED';
  END IF;

  SELECT c.archived_at INTO v_course_archived_at
  FROM public.courses c
  WHERE c.id = v_course_id
    AND c.instructor_id = p_instructor_id
  FOR SHARE;

  IF NOT FOUND OR v_course_archived_at IS NOT NULL THEN
    RAISE EXCEPTION 'SESSION_CLOSED';
  END IF;

  SELECT s.is_active, s.opened_at, s.closed_at, s.expires_at
  INTO v_is_active, v_opened_at, v_closed_at, v_sess_expires_at
  FROM public.sessions s
  WHERE s.id = p_session_id
    AND s.course_id = v_course_id
    AND s.instructor_id = p_instructor_id
  FOR SHARE;

  IF NOT FOUND
     OR NOT v_is_active
     OR v_closed_at IS NOT NULL
     OR v_opened_at > v_now
     OR v_sess_expires_at IS NULL
     OR v_sess_expires_at <= v_now THEN
    RAISE EXCEPTION 'SESSION_CLOSED';
  END IF;

  PERFORM 1
  FROM public.student_session_authorizations sa
  WHERE sa.session_id = p_session_id
    AND sa.student_id = p_student_id
    AND sa.revoked_at IS NULL
  FOR UPDATE;

  SELECT st.is_active INTO v_stu_active
  FROM public.students st
  WHERE st.id = p_student_id
    AND st.instructor_id = p_instructor_id
  FOR SHARE;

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

  IF EXISTS (
    SELECT 1
    FROM public.attendance a
    WHERE a.session_id = p_session_id
      AND a.student_id = p_student_id
  ) THEN
    RAISE EXCEPTION 'ALREADY_ATTENDED';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.attendance_challenges ac
    WHERE ac.session_id = p_session_id
      AND ac.student_id = p_student_id
      AND ac.qr_token_hash = p_qr_token_hash
      AND ac.finalized_at IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'QR_TOKEN_REPLAYED';
  END IF;

  UPDATE public.student_session_authorizations
  SET
    revoked_at = v_now,
    revocation_reason = 'superseded'
  WHERE session_id = p_session_id
    AND student_id = p_student_id
    AND revoked_at IS NULL;

  INSERT INTO public.student_session_authorizations (
    session_id,
    student_id,
    instructor_id,
    token_hash,
    initial_qr_step,
    initial_qr_token_hash,
    expires_at,
    last_used_at
  )
  VALUES (
    p_session_id,
    p_student_id,
    p_instructor_id,
    p_token_hash,
    p_qr_step,
    p_qr_token_hash,
    LEAST(p_expires_at, v_sess_expires_at),
    v_now
  )
  RETURNING id INTO v_auth_id;

  RETURN v_auth_id;
END;
$$;

REVOKE ALL ON FUNCTION public.issue_student_session_authorization_atomic(UUID, UUID, UUID, TEXT, BIGINT, TEXT, TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.issue_student_session_authorization_atomic(UUID, UUID, UUID, TEXT, BIGINT, TEXT, TIMESTAMPTZ) TO service_role;

CREATE OR REPLACE FUNCTION public.verify_student_session_authorization_atomic(
  p_session_id UUID,
  p_student_id UUID,
  p_instructor_id UUID,
  p_token_hash TEXT
)
RETURNS TABLE(auth_id UUID, status TEXT, initial_qr_step BIGINT, initial_qr_token_hash TEXT, expires_at TIMESTAMPTZ)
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
  v_row RECORD;
  v_inst_status TEXT;
  v_course_id UUID;
  v_course_archived_at TIMESTAMPTZ;
  v_sess_instructor_id UUID;
  v_is_active BOOLEAN;
  v_opened_at TIMESTAMPTZ;
  v_closed_at TIMESTAMPTZ;
  v_sess_expires_at TIMESTAMPTZ;
  v_stu_active BOOLEAN;
BEGIN
  IF v_claim_role IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'UNAUTHORIZED_CALLER_ROLE';
  END IF;

  IF p_token_hash IS NULL OR pg_catalog.char_length(p_token_hash) < 32 THEN
    RETURN QUERY SELECT NULL::UUID, 'NOT_FOUND'::TEXT, NULL::BIGINT, NULL::TEXT, NULL::TIMESTAMPTZ;
    RETURN;
  END IF;

  SELECT sa.* INTO v_row
  FROM public.student_session_authorizations sa
  WHERE sa.token_hash = p_token_hash
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN QUERY SELECT NULL::UUID, 'NOT_FOUND'::TEXT, NULL::BIGINT, NULL::TEXT, NULL::TIMESTAMPTZ;
    RETURN;
  END IF;

  IF v_row.student_id IS DISTINCT FROM p_student_id OR v_row.instructor_id IS DISTINCT FROM p_instructor_id THEN
    RETURN QUERY SELECT v_row.id, 'IDENTITY_MISMATCH'::TEXT, v_row.initial_qr_step, v_row.initial_qr_token_hash, v_row.expires_at;
    RETURN;
  END IF;

  IF v_row.session_id IS DISTINCT FROM p_session_id THEN
    RETURN QUERY SELECT v_row.id, 'SESSION_MISMATCH'::TEXT, v_row.initial_qr_step, v_row.initial_qr_token_hash, v_row.expires_at;
    RETURN;
  END IF;

  IF v_row.revoked_at IS NOT NULL THEN
    RETURN QUERY SELECT v_row.id, 'REVOKED'::TEXT, v_row.initial_qr_step, v_row.initial_qr_token_hash, v_row.expires_at;
    RETURN;
  END IF;

  IF v_row.expires_at <= v_now THEN
    UPDATE public.student_session_authorizations
    SET
      revoked_at = v_now,
      revocation_reason = 'expired'
    WHERE id = v_row.id
      AND revoked_at IS NULL;

    RETURN QUERY SELECT v_row.id, 'EXPIRED'::TEXT, v_row.initial_qr_step, v_row.initial_qr_token_hash, v_row.expires_at;
    RETURN;
  END IF;

  SELECT i.account_status INTO v_inst_status
  FROM public.instructors i
  WHERE i.id = p_instructor_id
  FOR SHARE;

  IF NOT FOUND OR v_inst_status IS DISTINCT FROM 'active' THEN
    RETURN QUERY SELECT v_row.id, 'SESSION_CLOSED'::TEXT, v_row.initial_qr_step, v_row.initial_qr_token_hash, v_row.expires_at;
    RETURN;
  END IF;

  SELECT s.course_id, s.instructor_id, s.is_active, s.opened_at, s.closed_at, s.expires_at
  INTO v_course_id, v_sess_instructor_id, v_is_active, v_opened_at, v_closed_at, v_sess_expires_at
  FROM public.sessions s
  WHERE s.id = p_session_id
  FOR SHARE;

  IF NOT FOUND
     OR v_sess_instructor_id IS DISTINCT FROM p_instructor_id
     OR NOT v_is_active
     OR v_closed_at IS NOT NULL
     OR v_sess_expires_at IS NULL
     OR v_sess_expires_at <= v_now THEN
    UPDATE public.student_session_authorizations
    SET revoked_at = v_now, revocation_reason = 'session_closed'
    WHERE id = v_row.id AND revoked_at IS NULL;
    RETURN QUERY SELECT v_row.id, 'SESSION_CLOSED'::TEXT, v_row.initial_qr_step, v_row.initial_qr_token_hash, v_row.expires_at;
    RETURN;
  END IF;

  SELECT c.archived_at INTO v_course_archived_at
  FROM public.courses c
  WHERE c.id = v_course_id
    AND c.instructor_id = p_instructor_id
  FOR SHARE;

  IF NOT FOUND OR v_course_archived_at IS NOT NULL THEN
    RETURN QUERY SELECT v_row.id, 'SESSION_CLOSED'::TEXT, v_row.initial_qr_step, v_row.initial_qr_token_hash, v_row.expires_at;
    RETURN;
  END IF;

  SELECT st.is_active INTO v_stu_active
  FROM public.students st
  WHERE st.id = p_student_id
    AND st.instructor_id = p_instructor_id
  FOR SHARE;

  IF NOT FOUND OR NOT v_stu_active THEN
    RETURN QUERY SELECT v_row.id, 'STUDENT_INACTIVE'::TEXT, v_row.initial_qr_step, v_row.initial_qr_token_hash, v_row.expires_at;
    RETURN;
  END IF;

  PERFORM 1
  FROM public.course_enrollments ce
  WHERE ce.course_id = v_course_id
    AND ce.student_id = p_student_id
    AND ce.instructor_id = p_instructor_id
    AND ce.removed_at IS NULL
  FOR SHARE;

  IF NOT FOUND THEN
    RETURN QUERY SELECT v_row.id, 'NOT_ENROLLED'::TEXT, v_row.initial_qr_step, v_row.initial_qr_token_hash, v_row.expires_at;
    RETURN;
  END IF;

  UPDATE public.student_session_authorizations
  SET last_used_at = v_now
  WHERE id = v_row.id;

  RETURN QUERY SELECT v_row.id, 'VALID'::TEXT, v_row.initial_qr_step, v_row.initial_qr_token_hash, v_row.expires_at;
END;
$$;

REVOKE ALL ON FUNCTION public.verify_student_session_authorization_atomic(UUID, UUID, UUID, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.verify_student_session_authorization_atomic(UUID, UUID, UUID, TEXT) TO service_role;

CREATE OR REPLACE FUNCTION public.request_first_enrollment_approval_atomic(
  p_session_id UUID,
  p_student_id UUID,
  p_instructor_id UUID
)
RETURNS TABLE(request_id UUID, outcome TEXT, expires_at TIMESTAMPTZ)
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
  v_sess_expires_at TIMESTAMPTZ;
  v_open_req RECORD;
  v_stu_active BOOLEAN;
  v_has_active_cred BOOLEAN;
  v_has_prior_cred BOOLEAN;
  v_has_approved_rec BOOLEAN;
  v_new_id UUID;
  v_pending_exp TIMESTAMPTZ;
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

  SELECT s.course_id, s.instructor_id INTO v_course_id, v_sess_instructor_id
  FROM public.sessions s
  WHERE s.id = p_session_id;

  IF NOT FOUND OR v_sess_instructor_id IS DISTINCT FROM p_instructor_id THEN
    RAISE EXCEPTION 'SESSION_CLOSED';
  END IF;

  SELECT c.archived_at INTO v_course_archived_at
  FROM public.courses c
  WHERE c.id = v_course_id
    AND c.instructor_id = p_instructor_id
  FOR SHARE;

  IF NOT FOUND OR v_course_archived_at IS NOT NULL THEN
    RAISE EXCEPTION 'SESSION_CLOSED';
  END IF;

  SELECT s.is_active, s.opened_at, s.closed_at, s.expires_at
  INTO v_is_active, v_opened_at, v_closed_at, v_sess_expires_at
  FROM public.sessions s
  WHERE s.id = p_session_id
    AND s.course_id = v_course_id
    AND s.instructor_id = p_instructor_id
  FOR SHARE;

  IF NOT FOUND
     OR NOT v_is_active
     OR v_closed_at IS NOT NULL
     OR v_opened_at > v_now
     OR v_sess_expires_at IS NULL
     OR v_sess_expires_at <= v_now THEN
    RAISE EXCEPTION 'SESSION_CLOSED';
  END IF;

  v_pending_exp := LEAST(v_now + INTERVAL '10 minutes', v_sess_expires_at);

  UPDATE public.webauthn_enrollment_requests er
  SET status = 'expired', updated_at = v_now
  WHERE er.session_id = p_session_id
    AND er.student_id = p_student_id
    AND er.status IN ('pending', 'approved')
    AND er.expires_at IS NOT NULL
    AND er.expires_at <= v_now;

  SELECT er.id, er.status, er.expires_at INTO v_open_req
  FROM public.webauthn_enrollment_requests er
  WHERE er.session_id = p_session_id
    AND er.student_id = p_student_id
    AND er.status IN ('pending', 'approved')
  FOR UPDATE;

  SELECT st.is_active INTO v_stu_active
  FROM public.students st
  WHERE st.id = p_student_id
    AND st.instructor_id = p_instructor_id
  FOR SHARE;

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

  SELECT
    EXISTS (
      SELECT 1 FROM public.student_webauthn_credentials sc
      WHERE sc.student_id = p_student_id AND sc.revoked_at IS NULL
    ),
    EXISTS (
      SELECT 1 FROM public.student_webauthn_credentials sc
      WHERE sc.student_id = p_student_id
    ),
    EXISTS (
      SELECT 1 FROM public.passkey_recovery_requests rr
      WHERE rr.student_id = p_student_id AND rr.instructor_id = p_instructor_id AND rr.status = 'approved'
    )
  INTO v_has_active_cred, v_has_prior_cred, v_has_approved_rec;

  IF v_has_active_cred THEN
    RAISE EXCEPTION 'CREDENTIAL_ALREADY_BOUND';
  END IF;

  IF v_has_prior_cred AND NOT v_has_approved_rec THEN
    RAISE EXCEPTION 'RECOVERY_REQUIRED';
  END IF;

  IF v_has_approved_rec THEN
    RAISE EXCEPTION 'RECOVERY_ALREADY_APPROVED';
  END IF;

  IF v_open_req.id IS NOT NULL THEN
    IF v_open_req.status = 'approved' THEN
      RETURN QUERY SELECT v_open_req.id, 'ALREADY_APPROVED'::TEXT, v_open_req.expires_at;
    ELSE
      RETURN QUERY SELECT v_open_req.id, 'ALREADY_PENDING'::TEXT, v_open_req.expires_at;
    END IF;
    RETURN;
  END IF;

  INSERT INTO public.webauthn_enrollment_requests (
    instructor_id,
    student_id,
    session_id,
    course_id,
    status,
    expires_at,
    created_at,
    updated_at
  )
  VALUES (
    p_instructor_id,
    p_student_id,
    p_session_id,
    v_course_id,
    'pending',
    v_pending_exp,
    v_now,
    v_now
  )
  RETURNING id INTO v_new_id;

  RETURN QUERY SELECT v_new_id, 'CREATED'::TEXT, v_pending_exp;
END;
$$;

REVOKE ALL ON FUNCTION public.request_first_enrollment_approval_atomic(UUID, UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.request_first_enrollment_approval_atomic(UUID, UUID, UUID) TO service_role;

CREATE OR REPLACE FUNCTION public.instructor_decide_enrollment_request(
  p_request_id UUID,
  p_decision TEXT,
  p_note TEXT DEFAULT NULL,
  p_ttl_seconds INTEGER DEFAULT 180
)
RETURNS TABLE(outcome TEXT, student_id UUID, session_id UUID, course_id UUID, expires_at TIMESTAMPTZ)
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
  v_req_meta RECORD;
  v_course_archived_at TIMESTAMPTZ;
  v_is_active BOOLEAN;
  v_closed_at TIMESTAMPTZ;
  v_sess_expires_at TIMESTAMPTZ;
  v_req RECORD;
  v_stu_active BOOLEAN;
  v_clean_note TEXT := NULLIF(pg_catalog.btrim(COALESCE(p_note, '')), '');
  v_ttl INT := LEAST(300, GREATEST(60, COALESCE(p_ttl_seconds, 180)));
  v_exp TIMESTAMPTZ;
BEGIN
  IF v_uid IS NULL OR v_claim_role IS DISTINCT FROM 'authenticated' THEN
    RAISE EXCEPTION 'UNAUTHORIZED_INSTRUCTOR';
  END IF;

  IF p_decision NOT IN ('approved', 'rejected') THEN
    RAISE EXCEPTION 'INVALID_ENROLLMENT_DECISION';
  END IF;

  SELECT i.account_status INTO v_inst_status
  FROM public.instructors i
  WHERE i.id = v_uid
  FOR SHARE;

  IF NOT FOUND OR v_inst_status IS DISTINCT FROM 'active' THEN
    RAISE EXCEPTION 'UNAUTHORIZED_INSTRUCTOR';
  END IF;

  SELECT er.id, er.instructor_id, er.course_id, er.session_id
  INTO v_req_meta
  FROM public.webauthn_enrollment_requests er
  WHERE er.id = p_request_id
    AND er.instructor_id = v_uid;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ENROLLMENT_REQUEST_NOT_FOUND';
  END IF;

  SELECT c.archived_at INTO v_course_archived_at
  FROM public.courses c
  WHERE c.id = v_req_meta.course_id
    AND c.instructor_id = v_uid
  FOR SHARE;

  IF NOT FOUND OR v_course_archived_at IS NOT NULL THEN
    RAISE EXCEPTION 'SESSION_CLOSED';
  END IF;

  SELECT s.is_active, s.closed_at, s.expires_at
  INTO v_is_active, v_closed_at, v_sess_expires_at
  FROM public.sessions s
  WHERE s.id = v_req_meta.session_id
    AND s.instructor_id = v_uid
  FOR SHARE;

  IF NOT FOUND
     OR NOT v_is_active
     OR v_closed_at IS NOT NULL
     OR v_sess_expires_at IS NULL
     OR v_sess_expires_at <= v_now THEN
    RAISE EXCEPTION 'SESSION_CLOSED';
  END IF;

  SELECT er.* INTO v_req
  FROM public.webauthn_enrollment_requests er
  WHERE er.id = p_request_id
    AND er.instructor_id = v_uid
  FOR UPDATE;

  IF v_req.status = 'pending' AND v_req.expires_at IS NOT NULL AND v_req.expires_at <= v_now THEN
    UPDATE public.webauthn_enrollment_requests
    SET status = 'expired', updated_at = v_now
    WHERE id = v_req.id;

    INSERT INTO public.security_events (
      instructor_id, student_id, session_id, course_id, event_type, risk_level, summary, context
    )
    VALUES (
      v_uid, v_req.student_id, v_req.session_id, v_req.course_id,
      'ENROLLMENT_EXPIRED', 'LOW',
      'انتهت صلاحية طلب ربط الجهاز الأول قبل مراجعته.',
      pg_catalog.jsonb_build_object('enrollmentRequestId', v_req.id)
    );

    RETURN QUERY SELECT 'EXPIRED'::TEXT, v_req.student_id, v_req.session_id, v_req.course_id, v_req.expires_at;
    RETURN;
  END IF;

  IF v_req.status IS DISTINCT FROM 'pending' THEN
    RAISE EXCEPTION 'ENROLLMENT_ALREADY_DECIDED';
  END IF;

  SELECT st.is_active INTO v_stu_active
  FROM public.students st
  WHERE st.id = v_req.student_id
    AND st.instructor_id = v_uid
  FOR SHARE;

  IF NOT FOUND OR NOT v_stu_active THEN
    RAISE EXCEPTION 'STUDENT_INACTIVE';
  END IF;

  PERFORM 1
  FROM public.course_enrollments ce
  WHERE ce.course_id = v_req.course_id
    AND ce.student_id = v_req.student_id
    AND ce.instructor_id = v_uid
    AND ce.removed_at IS NULL
  FOR SHARE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_ENROLLED';
  END IF;

  IF p_decision = 'approved' THEN
    IF EXISTS (
      SELECT 1 FROM public.student_webauthn_credentials sc
      WHERE sc.student_id = v_req.student_id AND sc.revoked_at IS NULL
    ) THEN
      RAISE EXCEPTION 'CREDENTIAL_ALREADY_BOUND';
    END IF;

    IF EXISTS (
      SELECT 1 FROM public.student_webauthn_credentials sc
      WHERE sc.student_id = v_req.student_id AND sc.revoked_at IS NOT NULL
    ) AND NOT EXISTS (
      SELECT 1 FROM public.passkey_recovery_requests rr
      WHERE rr.student_id = v_req.student_id AND rr.instructor_id = v_uid AND rr.status = 'approved'
    ) THEN
      RAISE EXCEPTION 'RECOVERY_REQUIRED';
    END IF;

    v_exp := LEAST(v_now + pg_catalog.make_interval(secs => v_ttl), v_sess_expires_at);
    UPDATE public.webauthn_enrollment_requests
    SET
      status = 'approved',
      reviewed_by = v_uid,
      reviewed_at = v_now,
      review_note = CASE WHEN v_clean_note IS NULL THEN NULL ELSE pg_catalog.left(v_clean_note, 500) END,
      expires_at = v_exp,
      updated_at = v_now
    WHERE id = v_req.id;

    INSERT INTO public.security_events (
      instructor_id, student_id, session_id, course_id,
      event_type, risk_level, summary, recommended_action, context
    )
    VALUES (
      v_uid, v_req.student_id, v_req.session_id, v_req.course_id,
      'ENROLLMENT_APPROVED', 'LOW',
      'وافق المحاضر على طلب التسجيل الأول لمفتاح WebAuthn للطالب في هذه الجلسة.',
      'سيتاح للطالب إتمام ربط جهازه لمرة واحدة قبل انتهاء المهلة المحددة.',
      pg_catalog.jsonb_build_object('enrollmentRequestId', v_req.id, 'ttlSeconds', v_ttl)
    );

    RETURN QUERY SELECT 'APPROVED'::TEXT, v_req.student_id, v_req.session_id, v_req.course_id, v_exp;
  ELSE
    UPDATE public.webauthn_enrollment_requests
    SET
      status = 'rejected',
      reviewed_by = v_uid,
      reviewed_at = v_now,
      review_note = CASE WHEN v_clean_note IS NULL THEN NULL ELSE pg_catalog.left(v_clean_note, 500) END,
      updated_at = v_now
    WHERE id = v_req.id;

    INSERT INTO public.security_events (
      instructor_id, student_id, session_id, course_id,
      event_type, risk_level, summary, recommended_action, context
    )
    VALUES (
      v_uid, v_req.student_id, v_req.session_id, v_req.course_id,
      'ENROLLMENT_REJECTED', 'MEDIUM',
      'رفض المحاضر طلب التسجيل الأول لمفتاح WebAuthn في هذه الجلسة.',
      'التحقق من حضور الطالب الفعلي قبل إعادة المحاولة.',
      pg_catalog.jsonb_build_object('enrollmentRequestId', v_req.id)
    );

    RETURN QUERY SELECT 'REJECTED'::TEXT, v_req.student_id, v_req.session_id, v_req.course_id, v_req.expires_at;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.instructor_decide_enrollment_request(UUID, TEXT, TEXT, INTEGER) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.instructor_decide_enrollment_request(UUID, TEXT, TEXT, INTEGER) TO authenticated;

CREATE OR REPLACE FUNCTION public.get_or_create_webauthn_challenge_atomic(
  p_session_id UUID,
  p_student_id UUID,
  p_instructor_id UUID,
  p_flow TEXT,
  p_challenge TEXT,
  p_expires_at TIMESTAMPTZ,
  p_force_new BOOLEAN DEFAULT FALSE
)
RETURNS TABLE(challenge_id UUID, challenge TEXT, expires_at TIMESTAMPTZ, reused BOOLEAN, enrollment_request_id UUID)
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
  v_sess_expires_at TIMESTAMPTZ;
  v_existing RECORD;
  v_enroll_req RECORD;
  v_stu_active BOOLEAN;
  v_has_active_cred BOOLEAN;
  v_has_prior_cred BOOLEAN;
  v_has_approved_rec BOOLEAN;
  v_challenge_id UUID;
  v_bounded_expires TIMESTAMPTZ;
BEGIN
  IF v_claim_role IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'UNAUTHORIZED_CALLER_ROLE';
  END IF;

  IF p_flow NOT IN ('registration', 'authentication') OR p_challenge IS NULL OR pg_catalog.char_length(p_challenge) < 32 THEN
    RAISE EXCEPTION 'INVALID_WEBAUTHN_CHALLENGE_INPUT';
  END IF;

  SELECT i.account_status INTO v_inst_status
  FROM public.instructors i
  WHERE i.id = p_instructor_id
  FOR SHARE;

  IF NOT FOUND OR v_inst_status IS DISTINCT FROM 'active' THEN
    RAISE EXCEPTION 'INSTRUCTOR_SUSPENDED';
  END IF;

  SELECT s.course_id, s.instructor_id INTO v_course_id, v_sess_instructor_id
  FROM public.sessions s
  WHERE s.id = p_session_id;

  IF NOT FOUND OR v_sess_instructor_id IS DISTINCT FROM p_instructor_id THEN
    RAISE EXCEPTION 'SESSION_CLOSED';
  END IF;

  SELECT c.archived_at INTO v_course_archived_at
  FROM public.courses c
  WHERE c.id = v_course_id
    AND c.instructor_id = p_instructor_id
  FOR SHARE;

  IF NOT FOUND OR v_course_archived_at IS NOT NULL THEN
    RAISE EXCEPTION 'SESSION_CLOSED';
  END IF;

  SELECT s.is_active, s.opened_at, s.closed_at, s.expires_at
  INTO v_is_active, v_opened_at, v_closed_at, v_sess_expires_at
  FROM public.sessions s
  WHERE s.id = p_session_id
    AND s.course_id = v_course_id
    AND s.instructor_id = p_instructor_id
  FOR SHARE;

  IF NOT FOUND
     OR NOT v_is_active
     OR v_closed_at IS NOT NULL
     OR v_opened_at > v_now
     OR v_sess_expires_at IS NULL
     OR v_sess_expires_at <= v_now THEN
    RAISE EXCEPTION 'SESSION_CLOSED';
  END IF;

  v_bounded_expires := LEAST(p_expires_at, v_sess_expires_at);

  SELECT wc.* INTO v_existing
  FROM public.webauthn_challenges wc
  WHERE wc.session_id = p_session_id
    AND wc.student_id = p_student_id
    AND wc.flow = p_flow
    AND wc.used_at IS NULL
  ORDER BY wc.created_at DESC
  LIMIT 1
  FOR UPDATE;

  IF p_flow = 'registration' THEN
    SELECT er.* INTO v_enroll_req
    FROM public.webauthn_enrollment_requests er
    WHERE er.session_id = p_session_id
      AND er.student_id = p_student_id
      AND er.instructor_id = p_instructor_id
      AND er.status = 'approved'
    ORDER BY er.reviewed_at DESC NULLS LAST, er.created_at DESC
    LIMIT 1
    FOR UPDATE;
  END IF;

  SELECT st.is_active INTO v_stu_active
  FROM public.students st
  WHERE st.id = p_student_id
    AND st.instructor_id = p_instructor_id
  FOR SHARE;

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

  SELECT
    EXISTS (
      SELECT 1 FROM public.student_webauthn_credentials sc
      WHERE sc.student_id = p_student_id AND sc.instructor_id = p_instructor_id AND sc.revoked_at IS NULL
    ),
    EXISTS (
      SELECT 1 FROM public.student_webauthn_credentials sc
      WHERE sc.student_id = p_student_id AND sc.instructor_id = p_instructor_id
    ),
    EXISTS (
      SELECT 1 FROM public.passkey_recovery_requests rr
      WHERE rr.student_id = p_student_id AND rr.instructor_id = p_instructor_id AND rr.status = 'approved'
    )
  INTO v_has_active_cred, v_has_prior_cred, v_has_approved_rec;

  IF p_flow = 'registration' THEN
    IF v_has_active_cred THEN
      RAISE EXCEPTION 'CREDENTIAL_ALREADY_BOUND';
    END IF;

    IF v_has_prior_cred AND NOT v_has_approved_rec THEN
      RAISE EXCEPTION 'RECOVERY_REQUIRED';
    END IF;

    IF NOT v_has_approved_rec THEN
      IF v_enroll_req.id IS NULL THEN
        RAISE EXCEPTION 'ENROLLMENT_APPROVAL_REQUIRED';
      END IF;

      IF v_enroll_req.consumed_at IS NOT NULL THEN
        RAISE EXCEPTION 'ENROLLMENT_APPROVAL_ALREADY_USED';
      END IF;

      IF v_enroll_req.expires_at IS NOT NULL AND v_enroll_req.expires_at <= v_now THEN
        UPDATE public.webauthn_enrollment_requests
        SET status = 'expired', updated_at = v_now
        WHERE id = v_enroll_req.id;
        RAISE EXCEPTION 'ENROLLMENT_APPROVAL_EXPIRED';
      END IF;

      IF v_enroll_req.bound_challenge_id IS NOT NULL THEN
        DECLARE
          v_bound_ch RECORD;
        BEGIN
          SELECT wc.id, wc.challenge, wc.expires_at, wc.used_at INTO v_bound_ch
          FROM public.webauthn_challenges wc
          WHERE wc.id = v_enroll_req.bound_challenge_id
          FOR UPDATE;

          IF FOUND AND v_bound_ch.used_at IS NULL AND v_bound_ch.expires_at > v_now + INTERVAL '15 seconds' AND NOT p_force_new THEN
            RETURN QUERY SELECT v_bound_ch.id, v_bound_ch.challenge, v_bound_ch.expires_at, TRUE, v_enroll_req.id;
            RETURN;
          END IF;

          IF FOUND AND v_bound_ch.used_at IS NOT NULL THEN
            RAISE EXCEPTION 'ENROLLMENT_APPROVAL_ALREADY_USED';
          END IF;
        END;
      END IF;
    END IF;

    IF v_has_approved_rec AND v_existing.id IS NOT NULL AND v_existing.expires_at > v_now + INTERVAL '15 seconds' AND NOT p_force_new THEN
      RETURN QUERY SELECT v_existing.id, v_existing.challenge, v_existing.expires_at, TRUE, NULL::UUID;
      RETURN;
    END IF;

    UPDATE public.webauthn_challenges
    SET used_at = v_now
    WHERE session_id = p_session_id
      AND student_id = p_student_id
      AND flow = 'registration'
      AND used_at IS NULL;

    INSERT INTO public.webauthn_challenges (
      session_id,
      student_id,
      instructor_id,
      flow,
      challenge,
      expires_at,
      enrollment_request_id
    )
    VALUES (
      p_session_id,
      p_student_id,
      p_instructor_id,
      'registration',
      p_challenge,
      CASE
        WHEN v_enroll_req.id IS NOT NULL AND v_enroll_req.expires_at IS NOT NULL
          THEN LEAST(v_bounded_expires, v_enroll_req.expires_at)
        ELSE v_bounded_expires
      END,
      CASE WHEN v_has_approved_rec THEN NULL ELSE v_enroll_req.id END
    )
    RETURNING id INTO v_challenge_id;

    IF NOT v_has_approved_rec AND v_enroll_req.id IS NOT NULL THEN
      UPDATE public.webauthn_enrollment_requests
      SET bound_challenge_id = v_challenge_id, updated_at = v_now
      WHERE id = v_enroll_req.id;
    END IF;

    RETURN QUERY SELECT
      v_challenge_id,
      p_challenge,
      CASE
        WHEN v_enroll_req.id IS NOT NULL AND v_enroll_req.expires_at IS NOT NULL
          THEN LEAST(v_bounded_expires, v_enroll_req.expires_at)
        ELSE v_bounded_expires
      END,
      FALSE,
      CASE WHEN v_has_approved_rec THEN NULL ELSE v_enroll_req.id END;
    RETURN;
  END IF;

  IF NOT v_has_active_cred THEN
    RAISE EXCEPTION 'CREDENTIAL_NOT_FOUND';
  END IF;

  IF v_existing.id IS NOT NULL
     AND NOT p_force_new
     AND v_existing.expires_at > v_now + INTERVAL '20 seconds' THEN
    RETURN QUERY SELECT v_existing.id, v_existing.challenge, v_existing.expires_at, TRUE, NULL::UUID;
    RETURN;
  END IF;

  UPDATE public.webauthn_challenges
  SET used_at = v_now
  WHERE session_id = p_session_id
    AND student_id = p_student_id
    AND flow = 'authentication'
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
    'authentication',
    p_challenge,
    v_bounded_expires
  )
  RETURNING id INTO v_challenge_id;

  RETURN QUERY SELECT v_challenge_id, p_challenge, v_bounded_expires, FALSE, NULL::UUID;
END;
$$;

REVOKE ALL ON FUNCTION public.get_or_create_webauthn_challenge_atomic(UUID, UUID, UUID, TEXT, TEXT, TIMESTAMPTZ, BOOLEAN) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_or_create_webauthn_challenge_atomic(UUID, UUID, UUID, TEXT, TEXT, TIMESTAMPTZ, BOOLEAN) TO service_role;

CREATE OR REPLACE FUNCTION public.consume_webauthn_challenge(
  p_challenge_id UUID,
  p_session_id UUID,
  p_student_id UUID,
  p_flow TEXT
)
RETURNS TABLE(challenge TEXT, expires_at TIMESTAMPTZ, enrollment_request_id UUID)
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
  v_sess_expires_at TIMESTAMPTZ;
  v_ch RECORD;
  v_req RECORD;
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

  SELECT s.is_active, s.closed_at, s.expires_at
  INTO v_is_active, v_closed_at, v_sess_expires_at
  FROM public.sessions s
  WHERE s.id = p_session_id
    AND s.instructor_id = v_instructor_id
  FOR SHARE;

  IF NOT FOUND
     OR NOT v_is_active
     OR v_closed_at IS NOT NULL
     OR v_sess_expires_at IS NULL
     OR v_sess_expires_at <= v_now THEN
    RETURN;
  END IF;

  SELECT wc.* INTO v_ch
  FROM public.webauthn_challenges wc
  WHERE wc.id = p_challenge_id
    AND wc.session_id = p_session_id
    AND wc.student_id = p_student_id
    AND wc.instructor_id = v_instructor_id
    AND wc.flow = p_flow
    AND wc.used_at IS NULL
    AND wc.expires_at > v_now
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  IF p_flow = 'registration' AND v_ch.enrollment_request_id IS NOT NULL THEN
    SELECT er.* INTO v_req
    FROM public.webauthn_enrollment_requests er
    WHERE er.id = v_ch.enrollment_request_id
    FOR SHARE;

    IF NOT FOUND
       OR v_req.instructor_id IS DISTINCT FROM v_instructor_id
       OR v_req.session_id IS DISTINCT FROM p_session_id
       OR v_req.student_id IS DISTINCT FROM p_student_id
       OR v_req.bound_challenge_id IS DISTINCT FROM p_challenge_id
       OR v_req.status IS DISTINCT FROM 'approved'
       OR v_req.consumed_at IS NOT NULL
       OR (v_req.expires_at IS NOT NULL AND v_req.expires_at <= v_now) THEN
      RETURN;
    END IF;
  END IF;

  UPDATE public.webauthn_challenges wc
  SET used_at = v_now
  WHERE wc.id = v_ch.id;

  RETURN QUERY SELECT v_ch.challenge, v_ch.expires_at, v_ch.enrollment_request_id;
END;
$$;

REVOKE ALL ON FUNCTION public.consume_webauthn_challenge(UUID, UUID, UUID, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consume_webauthn_challenge(UUID, UUID, UUID, TEXT) TO service_role;

CREATE OR REPLACE FUNCTION public.register_student_webauthn_credential_atomic(
  p_session_id UUID,
  p_student_id UUID,
  p_instructor_id UUID,
  p_credential_id TEXT,
  p_public_key_spki TEXT,
  p_algorithm INTEGER,
  p_sign_count BIGINT,
  p_transports TEXT[] DEFAULT NULL,
  p_aaguid TEXT DEFAULT NULL,
  p_authenticator_attachment TEXT DEFAULT NULL,
  p_attestation_format TEXT DEFAULT 'none',
  p_attestation_status TEXT DEFAULT 'unavailable',
  p_attestation_metadata JSONB DEFAULT '{}'::jsonb,
  p_backup_eligible BOOLEAN DEFAULT NULL,
  p_backup_state BOOLEAN DEFAULT NULL,
  p_user_verified BOOLEAN DEFAULT FALSE,
  p_webauthn_challenge_id UUID DEFAULT NULL,
  p_enrollment_request_id UUID DEFAULT NULL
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
  v_sess_expires_at TIMESTAMPTZ;
  v_enroll_req RECORD;
  v_stu_active BOOLEAN;
  v_existing_session_student UUID;
  v_approved_recovery_id UUID;
  v_prev_cred_row_id UUID;
  v_has_prior_cred BOOLEAN;
  v_cred_row_id UUID;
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

  SELECT s.course_id, s.instructor_id INTO v_course_id, v_sess_instructor_id
  FROM public.sessions s
  WHERE s.id = p_session_id;

  IF NOT FOUND OR v_sess_instructor_id IS DISTINCT FROM p_instructor_id THEN
    RAISE EXCEPTION 'SESSION_CLOSED';
  END IF;

  SELECT c.archived_at INTO v_course_archived_at
  FROM public.courses c
  WHERE c.id = v_course_id
    AND c.instructor_id = p_instructor_id
  FOR SHARE;

  IF NOT FOUND OR v_course_archived_at IS NOT NULL THEN
    RAISE EXCEPTION 'SESSION_CLOSED';
  END IF;

  SELECT s.is_active, s.opened_at, s.closed_at, s.expires_at
  INTO v_is_active, v_opened_at, v_closed_at, v_sess_expires_at
  FROM public.sessions s
  WHERE s.id = p_session_id
    AND s.course_id = v_course_id
    AND s.instructor_id = p_instructor_id
  FOR SHARE;

  IF NOT FOUND
     OR NOT v_is_active
     OR v_closed_at IS NOT NULL
     OR v_opened_at > v_now
     OR v_sess_expires_at IS NULL
     OR v_sess_expires_at <= v_now THEN
    RAISE EXCEPTION 'SESSION_CLOSED';
  END IF;

  IF p_enrollment_request_id IS NOT NULL THEN
    SELECT er.* INTO v_enroll_req
    FROM public.webauthn_enrollment_requests er
    WHERE er.id = p_enrollment_request_id
      AND er.instructor_id = p_instructor_id
    FOR UPDATE;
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

  SELECT wsu.student_id INTO v_existing_session_student
  FROM public.webauthn_session_uses wsu
  WHERE wsu.session_id = p_session_id
    AND wsu.credential_id = p_credential_id
  FOR UPDATE;

  IF v_existing_session_student IS NOT NULL AND v_existing_session_student IS DISTINCT FROM p_student_id THEN
    RAISE EXCEPTION 'CREDENTIAL_SESSION_CONFLICT';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.student_webauthn_credentials sc
    WHERE sc.student_id = p_student_id AND sc.revoked_at IS NULL
  ) THEN
    RAISE EXCEPTION 'CREDENTIAL_ALREADY_BOUND';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.student_webauthn_credentials sc
    WHERE sc.credential_id = p_credential_id AND sc.revoked_at IS NULL
  ) THEN
    RAISE EXCEPTION 'CREDENTIAL_ID_CONFLICT';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.student_webauthn_credentials sc
    WHERE sc.student_id = p_student_id AND sc.instructor_id = p_instructor_id
  ) INTO v_has_prior_cred;

  SELECT rr.id, rr.previous_credential_row_id
  INTO v_approved_recovery_id, v_prev_cred_row_id
  FROM public.passkey_recovery_requests rr
  WHERE rr.student_id = p_student_id
    AND rr.instructor_id = p_instructor_id
    AND rr.status = 'approved'
  ORDER BY rr.reviewed_at DESC NULLS LAST, rr.created_at DESC
  LIMIT 1
  FOR UPDATE;

  IF v_approved_recovery_id IS NULL THEN
    IF v_has_prior_cred THEN
      RAISE EXCEPTION 'RECOVERY_REQUIRED';
    END IF;

    IF p_enrollment_request_id IS NULL OR p_webauthn_challenge_id IS NULL OR v_enroll_req.id IS NULL THEN
      RAISE EXCEPTION 'ENROLLMENT_APPROVAL_REQUIRED';
    END IF;

    IF v_enroll_req.session_id IS DISTINCT FROM p_session_id
       OR v_enroll_req.student_id IS DISTINCT FROM p_student_id
       OR v_enroll_req.instructor_id IS DISTINCT FROM p_instructor_id
       OR v_enroll_req.bound_challenge_id IS DISTINCT FROM p_webauthn_challenge_id THEN
      RAISE EXCEPTION 'ENROLLMENT_APPROVAL_MISMATCH';
    END IF;

    IF v_enroll_req.consumed_at IS NOT NULL OR v_enroll_req.status = 'consumed' THEN
      RAISE EXCEPTION 'ENROLLMENT_APPROVAL_ALREADY_USED';
    END IF;

    IF v_enroll_req.status IS DISTINCT FROM 'approved' THEN
      RAISE EXCEPTION 'ENROLLMENT_APPROVAL_REQUIRED';
    END IF;

    IF v_enroll_req.expires_at IS NOT NULL AND v_enroll_req.expires_at <= v_now THEN
      UPDATE public.webauthn_enrollment_requests
      SET status = 'expired', updated_at = v_now
      WHERE id = v_enroll_req.id;
      RAISE EXCEPTION 'ENROLLMENT_APPROVAL_EXPIRED';
    END IF;
  END IF;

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
    recovery_request_id,
    enrollment_request_id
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
    v_approved_recovery_id,
    CASE WHEN v_approved_recovery_id IS NULL THEN p_enrollment_request_id ELSE NULL END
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
  ELSIF v_enroll_req.id IS NOT NULL THEN
    UPDATE public.webauthn_enrollment_requests
    SET
      status = 'consumed',
      consumed_at = v_now,
      completed_credential_row_id = v_cred_row_id,
      updated_at = v_now
    WHERE id = v_enroll_req.id
      AND status = 'approved'
      AND consumed_at IS NULL;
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

REVOKE ALL ON FUNCTION public.register_student_webauthn_credential_atomic(UUID, UUID, UUID, TEXT, TEXT, INTEGER, BIGINT, TEXT[], TEXT, TEXT, TEXT, TEXT, JSONB, BOOLEAN, BOOLEAN, BOOLEAN, UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.register_student_webauthn_credential_atomic(UUID, UUID, UUID, TEXT, TEXT, INTEGER, BIGINT, TEXT[], TEXT, TEXT, TEXT, TEXT, JSONB, BOOLEAN, BOOLEAN, BOOLEAN, UUID, UUID) TO service_role;

-- 8. Scheduled idempotent automatic session closure function (safe under concurrency)
CREATE OR REPLACE FUNCTION public.close_expired_attendance_sessions()
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_claim_role TEXT := NULLIF(
    COALESCE(
      NULLIF(pg_catalog.current_setting('request.jwt.claim.role', true), ''),
      NULLIF(pg_catalog.current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'
    ),
    ''
  );
  v_now TIMESTAMPTZ := pg_catalog.now();
  v_closed_count INTEGER := 0;
BEGIN
  IF v_claim_role IS NOT NULL AND v_claim_role IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'UNAUTHORIZED_CALLER_ROLE';
  END IF;

  IF v_claim_role IS NULL AND CURRENT_USER NOT IN ('postgres', 'supabase_admin') THEN
    RAISE EXCEPTION 'UNAUTHORIZED_CALLER_ROLE';
  END IF;

  WITH expired_targets AS (
    SELECT s.id
    FROM public.sessions s
    WHERE s.is_active = TRUE
      AND s.closed_at IS NULL
      AND s.expires_at <= v_now
    ORDER BY s.expires_at ASC
    LIMIT 500
    FOR UPDATE OF s SKIP LOCKED
  ),
  closed_rows AS (
    UPDATE public.sessions s
    SET
      is_active = FALSE,
      closed_at = v_now,
      close_reason = 'expired'
    FROM expired_targets et
    WHERE s.id = et.id
      AND s.is_active = TRUE
      AND s.closed_at IS NULL
    RETURNING s.id, s.instructor_id
  ),
  closed_challenges AS (
    UPDATE public.attendance_challenges ac
    SET used_at = v_now
    FROM closed_rows cr
    WHERE ac.session_id = cr.id
      AND ac.instructor_id = cr.instructor_id
      AND ac.used_at IS NULL
    RETURNING ac.id
  )
  SELECT COUNT(*)::INTEGER INTO v_closed_count FROM closed_rows;

  RETURN COALESCE(v_closed_count, 0);
END;
$$;

REVOKE ALL ON FUNCTION public.close_expired_attendance_sessions() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.close_expired_attendance_sessions() TO service_role;

-- 9. Enable pg_cron (if available) and schedule 1-minute idempotent closure job on Staging
CREATE EXTENSION IF NOT EXISTS pg_cron;

DO $$
DECLARE
  v_job_id BIGINT;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'cron') THEN
    FOR v_job_id IN
      SELECT jobid FROM cron.job WHERE jobname = 'hadarni-close-expired-sessions'
    LOOP
      PERFORM cron.unschedule(v_job_id);
    END LOOP;

    PERFORM cron.schedule(
      'hadarni-close-expired-sessions',
      '* * * * *',
      $cron$SELECT public.close_expired_attendance_sessions();$cron$
    );
  END IF;
END $$;
