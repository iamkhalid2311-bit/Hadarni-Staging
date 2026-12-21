-- ============================================================================
-- HADARNI — UNIFIED QR/TOTP LIFECYCLE, FIRST ENROLLMENT GOVERNANCE & AUDIT
-- Target: Staging `cgkykcofefumexvulbjn` ONLY (additive forward migration)
-- Preserves Model A isolation, existing active credentials, and all historical records.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Extend Attestation Classification & Security Event Types
-- ----------------------------------------------------------------------------
ALTER TABLE public.student_webauthn_credentials
  DROP CONSTRAINT IF EXISTS webauthn_creds_attestation_status_chk;

ALTER TABLE public.student_webauthn_credentials
  ADD CONSTRAINT webauthn_creds_attestation_status_chk
  CHECK (
    attestation_status IN (
      'unavailable',
      'not_requested',
      'unsupported_format',
      'validated',
      'unverified',
      'self_attested_x5c',
      'hardware_backed',
      'unknown'
    )
  );

ALTER TABLE public.security_events
  DROP CONSTRAINT IF EXISTS security_events_event_type_check;

ALTER TABLE public.security_events
  ADD CONSTRAINT security_events_event_type_check
  CHECK (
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
      'ATTESTATION_VALIDATION_FAILED',
      'QR_ADMISSION_GRANTED',
      'QR_ADMISSION_DENIED',
      'CONTINUATION_ISSUED',
      'CONTINUATION_DENIED',
      'CONTINUATION_REVOKED',
      'CHALLENGE_CREATED',
      'CHALLENGE_CONSUMED',
      'CHALLENGE_EXPIRED',
      'CHALLENGE_CONFLICT',
      'ENROLLMENT_REQUESTED',
      'ENROLLMENT_APPROVED',
      'ENROLLMENT_REJECTED',
      'ENROLLMENT_EXPIRED',
      'ENROLLMENT_DENIED'
    )
  );

-- ----------------------------------------------------------------------------
-- 2. BEFORE TRUNCATE Protection on Append-Only Audit Tables
--    Note: Superuser/table owner actions via ALTER TABLE ... DISABLE TRIGGER
--    remain outside trigger scope by PostgreSQL architecture.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.prevent_security_audit_truncate()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  RAISE EXCEPTION 'APPEND_ONLY_SECURITY_AUDIT_LOG: Audit log tables cannot be truncated.';
END;
$$;

REVOKE ALL ON FUNCTION public.prevent_security_audit_truncate()
  FROM PUBLIC, anon, authenticated, service_role;

REVOKE TRUNCATE ON public.security_events, public.security_event_reviews,
  public.attendance_audit_logs, public.platform_audit_logs
  FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS security_events_no_truncate_trg ON public.security_events;
CREATE TRIGGER security_events_no_truncate_trg
  BEFORE TRUNCATE ON public.security_events
  FOR EACH STATEMENT
  EXECUTE FUNCTION public.prevent_security_audit_truncate();

DROP TRIGGER IF EXISTS security_event_reviews_no_truncate_trg ON public.security_event_reviews;
CREATE TRIGGER security_event_reviews_no_truncate_trg
  BEFORE TRUNCATE ON public.security_event_reviews
  FOR EACH STATEMENT
  EXECUTE FUNCTION public.prevent_security_audit_truncate();

DROP TRIGGER IF EXISTS attendance_audit_logs_no_truncate_trg ON public.attendance_audit_logs;
CREATE TRIGGER attendance_audit_logs_no_truncate_trg
  BEFORE TRUNCATE ON public.attendance_audit_logs
  FOR EACH STATEMENT
  EXECUTE FUNCTION public.prevent_security_audit_truncate();

DROP TRIGGER IF EXISTS platform_audit_logs_no_truncate_trg ON public.platform_audit_logs;
CREATE TRIGGER platform_audit_logs_no_truncate_trg
  BEFORE TRUNCATE ON public.platform_audit_logs
  FOR EACH STATEMENT
  EXECUTE FUNCTION public.prevent_security_audit_truncate();

-- ----------------------------------------------------------------------------
-- 3. Server-Side QR Continuation Authorizations (Decoupled From Rotating QR Expiry)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.student_session_authorizations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id UUID NOT NULL,
  student_id UUID NOT NULL,
  instructor_id UUID NOT NULL,
  token_hash TEXT NOT NULL UNIQUE
    CHECK (pg_catalog.char_length(token_hash) BETWEEN 32 AND 128),
  initial_qr_step BIGINT NOT NULL,
  initial_qr_token_hash TEXT NOT NULL
    CHECK (pg_catalog.char_length(initial_qr_token_hash) BETWEEN 32 AND 128),
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ NULL,
  revocation_reason TEXT NULL,
  last_used_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now(),
  CONSTRAINT student_sess_auth_session_fk
    FOREIGN KEY (session_id, instructor_id)
    REFERENCES public.sessions(id, instructor_id) ON DELETE CASCADE,
  CONSTRAINT student_sess_auth_student_fk
    FOREIGN KEY (student_id, instructor_id)
    REFERENCES public.students(id, instructor_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS student_sess_auth_lookup_idx
  ON public.student_session_authorizations (session_id, student_id, instructor_id)
  WHERE revoked_at IS NULL;

ALTER TABLE public.student_session_authorizations ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.student_session_authorizations FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.student_session_authorizations TO service_role;

-- ----------------------------------------------------------------------------
-- 4. Instructor-Controlled First WebAuthn Enrollment Requests
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.webauthn_enrollment_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  instructor_id UUID NOT NULL REFERENCES public.instructors(id) ON DELETE CASCADE,
  student_id UUID NOT NULL,
  session_id UUID NOT NULL,
  course_id UUID NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (
    status IN ('pending', 'approved', 'rejected', 'expired', 'consumed', 'revoked')
  ),
  bound_challenge_id UUID NULL
    REFERENCES public.webauthn_challenges(id) ON DELETE SET NULL,
  reviewed_by UUID NULL REFERENCES public.instructors(id) ON DELETE RESTRICT,
  reviewed_at TIMESTAMPTZ NULL,
  review_note TEXT NULL CHECK (
    review_note IS NULL OR pg_catalog.char_length(pg_catalog.btrim(review_note)) <= 500
  ),
  expires_at TIMESTAMPTZ NULL,
  consumed_at TIMESTAMPTZ NULL,
  completed_credential_row_id UUID NULL
    REFERENCES public.student_webauthn_credentials(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now(),
  CONSTRAINT enrollment_req_session_inst_fk
    FOREIGN KEY (session_id, instructor_id)
    REFERENCES public.sessions(id, instructor_id) ON DELETE CASCADE,
  CONSTRAINT enrollment_req_student_inst_fk
    FOREIGN KEY (student_id, instructor_id)
    REFERENCES public.students(id, instructor_id) ON DELETE CASCADE,
  CONSTRAINT enrollment_req_course_inst_fk
    FOREIGN KEY (course_id, instructor_id)
    REFERENCES public.courses(id, instructor_id) ON DELETE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS webauthn_enrollment_one_open_uidx
  ON public.webauthn_enrollment_requests (session_id, student_id)
  WHERE status IN ('pending', 'approved');

CREATE INDEX IF NOT EXISTS webauthn_enrollment_inst_session_idx
  ON public.webauthn_enrollment_requests (instructor_id, session_id, status, created_at DESC);

ALTER TABLE public.webauthn_enrollment_requests ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.webauthn_enrollment_requests FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.webauthn_enrollment_requests TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.webauthn_enrollment_requests TO service_role;

DROP POLICY IF EXISTS webauthn_enrollment_select_own ON public.webauthn_enrollment_requests;
CREATE POLICY webauthn_enrollment_select_own
  ON public.webauthn_enrollment_requests
  FOR SELECT
  TO authenticated
  USING (
    instructor_id = auth.uid()
    AND public.is_active_instructor()
  );

-- Link challenges & credentials cleanly
ALTER TABLE public.attendance_challenges
  ADD COLUMN IF NOT EXISTS in_flight_at TIMESTAMPTZ NULL;

ALTER TABLE public.webauthn_challenges
  ADD COLUMN IF NOT EXISTS in_flight_at TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS enrollment_request_id UUID NULL
    REFERENCES public.webauthn_enrollment_requests(id) ON DELETE SET NULL;

ALTER TABLE public.student_webauthn_credentials
  ADD COLUMN IF NOT EXISTS enrollment_request_id UUID NULL
    REFERENCES public.webauthn_enrollment_requests(id) ON DELETE SET NULL;

-- ----------------------------------------------------------------------------
-- 5. Auto-Revoke Continuation & Enrollment Approvals When a Session Closes
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.cleanup_on_session_close()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_now TIMESTAMPTZ := pg_catalog.now();
BEGIN
  IF (NOT NEW.is_active OR NEW.closed_at IS NOT NULL)
     AND (OLD.is_active AND OLD.closed_at IS NULL) THEN
    UPDATE public.student_session_authorizations
    SET
      revoked_at = v_now,
      revocation_reason = COALESCE(revocation_reason, 'session_closed')
    WHERE session_id = NEW.id
      AND instructor_id = NEW.instructor_id
      AND revoked_at IS NULL;

    UPDATE public.webauthn_enrollment_requests
    SET
      status = 'revoked',
      updated_at = v_now
    WHERE session_id = NEW.id
      AND instructor_id = NEW.instructor_id
      AND status IN ('pending', 'approved');

    UPDATE public.webauthn_challenges
    SET used_at = v_now
    WHERE session_id = NEW.id
      AND instructor_id = NEW.instructor_id
      AND used_at IS NULL;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.cleanup_on_session_close()
  FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS trg_sessions_close_cleanup ON public.sessions;
CREATE TRIGGER trg_sessions_close_cleanup
  AFTER UPDATE OF is_active, closed_at ON public.sessions
  FOR EACH ROW
  EXECUTE FUNCTION public.cleanup_on_session_close();

-- ----------------------------------------------------------------------------
-- 6. Continuation Authorization RPCs (service_role ONLY)
-- ----------------------------------------------------------------------------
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

  -- (L1) Instructor FOR SHARE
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

  -- (L2) Course FOR SHARE
  SELECT c.archived_at INTO v_course_archived_at
  FROM public.courses c
  WHERE c.id = v_course_id
    AND c.instructor_id = p_instructor_id
  FOR SHARE;

  IF NOT FOUND OR v_course_archived_at IS NOT NULL THEN
    RAISE EXCEPTION 'SESSION_CLOSED';
  END IF;

  -- (L3a) Session FOR SHARE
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

  -- (L3b) Lock existing active authorizations for this student/session
  PERFORM 1
  FROM public.student_session_authorizations sa
  WHERE sa.session_id = p_session_id
    AND sa.student_id = p_student_id
    AND sa.revoked_at IS NULL
  FOR UPDATE;

  -- (L4a) Student FOR SHARE
  SELECT st.is_active INTO v_stu_active
  FROM public.students st
  WHERE st.id = p_student_id
    AND st.instructor_id = p_instructor_id
  FOR SHARE;

  IF NOT FOUND OR NOT v_stu_active THEN
    RAISE EXCEPTION 'STUDENT_INACTIVE';
  END IF;

  -- (L4b) Active enrollment FOR SHARE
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
    p_expires_at,
    v_now
  )
  RETURNING id INTO v_auth_id;

  RETURN v_auth_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.verify_student_session_authorization_atomic(
  p_session_id UUID,
  p_student_id UUID,
  p_instructor_id UUID,
  p_token_hash TEXT
)
RETURNS TABLE(
  auth_id UUID,
  status TEXT,
  initial_qr_step BIGINT,
  initial_qr_token_hash TEXT,
  expires_at TIMESTAMPTZ
)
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

  SELECT s.course_id, s.instructor_id, s.is_active, s.opened_at, s.closed_at
  INTO v_course_id, v_sess_instructor_id, v_is_active, v_opened_at, v_closed_at
  FROM public.sessions s
  WHERE s.id = p_session_id
  FOR SHARE;

  IF NOT FOUND OR v_sess_instructor_id IS DISTINCT FROM p_instructor_id OR NOT v_is_active OR v_closed_at IS NOT NULL THEN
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

CREATE OR REPLACE FUNCTION public.revoke_student_session_authorization_atomic(
  p_session_id UUID,
  p_student_id UUID,
  p_reason TEXT DEFAULT 'completed'
)
RETURNS INT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_claim_role TEXT := COALESCE(
    NULLIF(pg_catalog.current_setting('request.jwt.claim.role', true), ''),
    NULLIF(pg_catalog.current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'
  );
  v_count INT := 0;
BEGIN
  IF v_claim_role IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'UNAUTHORIZED_CALLER_ROLE';
  END IF;

  UPDATE public.student_session_authorizations
  SET
    revoked_at = pg_catalog.now(),
    revocation_reason = COALESCE(NULLIF(pg_catalog.btrim(p_reason), ''), 'revoked')
  WHERE session_id = p_session_id
    AND student_id = p_student_id
    AND revoked_at IS NULL;

  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

-- ----------------------------------------------------------------------------
-- 7. First WebAuthn Enrollment Request & Instructor Decision RPCs
-- ----------------------------------------------------------------------------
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
  v_open_req RECORD;
  v_stu_active BOOLEAN;
  v_has_active_cred BOOLEAN;
  v_has_prior_cred BOOLEAN;
  v_has_approved_rec BOOLEAN;
  v_new_id UUID;
  v_pending_exp TIMESTAMPTZ := v_now + INTERVAL '10 minutes';
BEGIN
  IF v_claim_role IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'UNAUTHORIZED_CALLER_ROLE';
  END IF;

  -- (L1) Instructor FOR SHARE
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

  -- (L2) Course FOR SHARE
  SELECT c.archived_at INTO v_course_archived_at
  FROM public.courses c
  WHERE c.id = v_course_id
    AND c.instructor_id = p_instructor_id
  FOR SHARE;

  IF NOT FOUND OR v_course_archived_at IS NOT NULL THEN
    RAISE EXCEPTION 'SESSION_CLOSED';
  END IF;

  -- (L3a) Session FOR SHARE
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

  -- (L3b) Expire stale enrollment requests & check open requests for this student/session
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

  -- (L4a) Student FOR SHARE
  SELECT st.is_active INTO v_stu_active
  FROM public.students st
  WHERE st.id = p_student_id
    AND st.instructor_id = p_instructor_id
  FOR SHARE;

  IF NOT FOUND OR NOT v_stu_active THEN
    RAISE EXCEPTION 'STUDENT_INACTIVE';
  END IF;

  -- (L4b) Enrollment FOR SHARE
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

  -- (L5) Existing credentials & recovery check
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

CREATE OR REPLACE FUNCTION public.instructor_decide_enrollment_request(
  p_request_id UUID,
  p_decision TEXT,
  p_note TEXT DEFAULT NULL,
  p_ttl_seconds INT DEFAULT 180
)
RETURNS TABLE(
  outcome TEXT,
  student_id UUID,
  session_id UUID,
  course_id UUID,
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
  v_req_meta RECORD;
  v_course_archived_at TIMESTAMPTZ;
  v_is_active BOOLEAN;
  v_closed_at TIMESTAMPTZ;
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

  -- (L1) Instructor FOR SHARE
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

  -- (L2) Course FOR SHARE
  SELECT c.archived_at INTO v_course_archived_at
  FROM public.courses c
  WHERE c.id = v_req_meta.course_id
    AND c.instructor_id = v_uid
  FOR SHARE;

  IF NOT FOUND OR v_course_archived_at IS NOT NULL THEN
    RAISE EXCEPTION 'SESSION_CLOSED';
  END IF;

  -- (L3a) Session FOR SHARE
  SELECT s.is_active, s.closed_at
  INTO v_is_active, v_closed_at
  FROM public.sessions s
  WHERE s.id = v_req_meta.session_id
    AND s.instructor_id = v_uid
  FOR SHARE;

  IF NOT FOUND OR NOT v_is_active OR v_closed_at IS NOT NULL THEN
    RAISE EXCEPTION 'SESSION_CLOSED';
  END IF;

  -- (L3b) Lock enrollment request FOR UPDATE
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

  -- (L4a) Student FOR SHARE
  SELECT st.is_active INTO v_stu_active
  FROM public.students st
  WHERE st.id = v_req.student_id
    AND st.instructor_id = v_uid
  FOR SHARE;

  IF NOT FOUND OR NOT v_stu_active THEN
    RAISE EXCEPTION 'STUDENT_INACTIVE';
  END IF;

  -- (L4b) Active enrollment FOR SHARE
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

    v_exp := v_now + pg_catalog.make_interval(secs => v_ttl);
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

-- ----------------------------------------------------------------------------
-- 8. Race-Safe Attendance & WebAuthn Challenge RPCs
-- ----------------------------------------------------------------------------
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
RETURNS TABLE(
  challenge_id UUID,
  time_step BIGINT,
  expires_at TIMESTAMPTZ,
  reused BOOLEAN,
  conflict BOOLEAN
)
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
  v_stu_active BOOLEAN;
  v_existing RECORD;
  v_new_id UUID;
BEGIN
  IF v_claim_role IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'UNAUTHORIZED_CALLER_ROLE';
  END IF;

  -- (L1) Instructor FOR SHARE
  SELECT i.account_status INTO v_inst_status
  FROM public.instructors i
  WHERE i.id = p_instructor_id
  FOR SHARE;

  IF NOT FOUND OR v_inst_status IS DISTINCT FROM 'active' THEN
    RAISE EXCEPTION 'INSTRUCTOR_SUSPENDED';
  END IF;

  -- (L3a) Session FOR SHARE
  SELECT s.course_id, s.instructor_id, s.is_active, s.closed_at
  INTO v_course_id, v_sess_instructor_id, v_is_active, v_closed_at
  FROM public.sessions s
  WHERE s.id = p_session_id
  FOR SHARE;

  IF v_course_id IS NULL
     OR v_sess_instructor_id IS DISTINCT FROM p_instructor_id
     OR NOT v_is_active
     OR v_closed_at IS NOT NULL THEN
    RAISE EXCEPTION 'SESSION_CLOSED';
  END IF;

  -- (L3b) Lock relevant session/student challenges BEFORE (L4a)/(L4b)
  SELECT ac.* INTO v_existing
  FROM public.attendance_challenges ac
  WHERE ac.session_id = p_session_id
    AND ac.student_id = p_student_id
    AND ac.used_at IS NULL
    AND ac.finalized_at IS NULL
  ORDER BY ac.created_at DESC
  LIMIT 1
  FOR UPDATE;

  -- (L4a) Student FOR SHARE
  SELECT st.is_active INTO v_stu_active
  FROM public.students st
  WHERE st.id = p_student_id
    AND st.instructor_id = p_instructor_id
  FOR SHARE;

  IF NOT FOUND OR NOT v_stu_active THEN
    RAISE EXCEPTION 'STUDENT_INACTIVE';
  END IF;

  -- (L4b) Active enrollment FOR SHARE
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

  -- Never clobber an in-flight challenge (actively undergoing submission/biometric verification)
  IF v_existing.id IS NOT NULL
     AND v_existing.in_flight_at IS NOT NULL
     AND v_existing.in_flight_at > v_now - INTERVAL '30 seconds'
     AND v_existing.expires_at > v_now THEN
    RETURN QUERY SELECT v_existing.id, v_existing.time_step, v_existing.expires_at, TRUE, TRUE;
    RETURN;
  END IF;

  -- Reuse active same-step challenge during routine polling/renders
  IF v_existing.id IS NOT NULL
     AND NOT p_force_new
     AND v_existing.time_step = p_time_step
     AND v_existing.expires_at > v_now + INTERVAL '5 seconds' THEN
    RETURN QUERY SELECT v_existing.id, v_existing.time_step, v_existing.expires_at, TRUE, FALSE;
    RETURN;
  END IF;

  UPDATE public.attendance_challenges
  SET used_at = v_now
  WHERE session_id = p_session_id
    AND student_id = p_student_id
    AND used_at IS NULL
    AND (in_flight_at IS NULL OR in_flight_at <= v_now - INTERVAL '30 seconds' OR expires_at <= v_now);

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

-- Preserve 7-arg create_attendance_challenge_atomic compatibility delegating to race-safe logic
CREATE OR REPLACE FUNCTION public.create_attendance_challenge_atomic(
  p_session_id UUID,
  p_student_id UUID,
  p_instructor_id UUID,
  p_time_step BIGINT,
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
  v_res RECORD;
BEGIN
  SELECT * INTO v_res
  FROM public.get_or_create_attendance_challenge_atomic(
    p_session_id,
    p_student_id,
    p_instructor_id,
    p_time_step,
    p_qr_step,
    p_qr_token_hash,
    p_expires_at,
    TRUE
  );
  RETURN v_res.challenge_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.mark_attendance_challenge_in_flight(
  p_challenge_id UUID,
  p_session_id UUID,
  p_student_id UUID,
  p_in_flight BOOLEAN DEFAULT TRUE
)
RETURNS BOOLEAN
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
  v_updated INT := 0;
BEGIN
  IF v_claim_role IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'UNAUTHORIZED_CALLER_ROLE';
  END IF;

  IF p_in_flight THEN
    UPDATE public.attendance_challenges
    SET in_flight_at = v_now
    WHERE id = p_challenge_id
      AND session_id = p_session_id
      AND student_id = p_student_id
      AND used_at IS NULL
      AND finalized_at IS NULL
      AND expires_at > v_now;
  ELSE
    UPDATE public.attendance_challenges
    SET in_flight_at = NULL
    WHERE id = p_challenge_id
      AND session_id = p_session_id
      AND student_id = p_student_id
      AND used_at IS NULL;
  END IF;

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  RETURN v_updated > 0;
END;
$$;

-- Replace unguarded WebAuthn challenge functions cleanly so registration MUST have
-- either an approved enrollment request OR an approved recovery request.
DROP FUNCTION IF EXISTS public.create_webauthn_challenge_atomic(UUID, UUID, UUID, TEXT, TEXT, TIMESTAMPTZ);
DROP FUNCTION IF EXISTS public.consume_webauthn_challenge(UUID, UUID, UUID, TEXT);
DROP FUNCTION IF EXISTS public.register_student_webauthn_credential_atomic(
  UUID, UUID, UUID, TEXT, TEXT, INT, BIGINT, TEXT[], TEXT, TEXT, TEXT, TEXT, JSONB, BOOLEAN, BOOLEAN, BOOLEAN
);

CREATE OR REPLACE FUNCTION public.get_or_create_webauthn_challenge_atomic(
  p_session_id UUID,
  p_student_id UUID,
  p_instructor_id UUID,
  p_flow TEXT,
  p_challenge TEXT,
  p_expires_at TIMESTAMPTZ,
  p_force_new BOOLEAN DEFAULT FALSE
)
RETURNS TABLE(
  challenge_id UUID,
  challenge TEXT,
  expires_at TIMESTAMPTZ,
  reused BOOLEAN,
  enrollment_request_id UUID
)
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
  v_existing RECORD;
  v_enroll_req RECORD;
  v_stu_active BOOLEAN;
  v_has_active_cred BOOLEAN;
  v_has_prior_cred BOOLEAN;
  v_has_approved_rec BOOLEAN;
  v_challenge_id UUID;
BEGIN
  IF v_claim_role IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'UNAUTHORIZED_CALLER_ROLE';
  END IF;

  IF p_flow NOT IN ('registration', 'authentication') OR p_challenge IS NULL OR pg_catalog.char_length(p_challenge) < 32 THEN
    RAISE EXCEPTION 'INVALID_WEBAUTHN_CHALLENGE_INPUT';
  END IF;

  -- (L1) Instructor FOR SHARE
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

  -- (L2) Course FOR SHARE
  SELECT c.archived_at INTO v_course_archived_at
  FROM public.courses c
  WHERE c.id = v_course_id
    AND c.instructor_id = p_instructor_id
  FOR SHARE;

  IF NOT FOUND OR v_course_archived_at IS NOT NULL THEN
    RAISE EXCEPTION 'SESSION_CLOSED';
  END IF;

  -- (L3a) Session FOR SHARE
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

  -- (L3b) Lock open WebAuthn challenges & approved enrollment request BEFORE student/enrollment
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

  -- (L4a) Student FOR SHARE
  SELECT st.is_active INTO v_stu_active
  FROM public.students st
  WHERE st.id = p_student_id
    AND st.instructor_id = p_instructor_id
  FOR SHARE;

  IF NOT FOUND OR NOT v_stu_active THEN
    RAISE EXCEPTION 'STUDENT_INACTIVE';
  END IF;

  -- (L4b) Enrollment FOR SHARE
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

  -- (L5) Credential & recovery status checks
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
          THEN LEAST(p_expires_at, v_enroll_req.expires_at)
        ELSE p_expires_at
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
          THEN LEAST(p_expires_at, v_enroll_req.expires_at)
        ELSE p_expires_at
      END,
      FALSE,
      CASE WHEN v_has_approved_rec THEN NULL ELSE v_enroll_req.id END;
    RETURN;
  END IF;

  -- p_flow = 'authentication'
  IF NOT v_has_active_cred THEN
    RAISE EXCEPTION 'CREDENTIAL_NOT_FOUND';
  END IF;

  -- Reuse active authentication challenge across routine TOTP polling so biometric prompts never race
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
    p_expires_at
  )
  RETURNING id INTO v_challenge_id;

  RETURN QUERY SELECT v_challenge_id, p_challenge, p_expires_at, FALSE, NULL::UUID;
END;
$$;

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

  SELECT s.is_active, s.closed_at
  INTO v_is_active, v_closed_at
  FROM public.sessions s
  WHERE s.id = p_session_id
    AND s.instructor_id = v_instructor_id
  FOR SHARE;

  IF NOT FOUND OR NOT v_is_active OR v_closed_at IS NOT NULL THEN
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

  -- (L1) Instructor FOR SHARE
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

  -- (L2) Course FOR SHARE
  SELECT c.archived_at INTO v_course_archived_at
  FROM public.courses c
  WHERE c.id = v_course_id
    AND c.instructor_id = p_instructor_id
  FOR SHARE;

  IF NOT FOUND OR v_course_archived_at IS NOT NULL THEN
    RAISE EXCEPTION 'SESSION_CLOSED';
  END IF;

  -- (L3a) Session FOR SHARE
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

  -- (L3b) Lock enrollment approval request BEFORE student row
  IF p_enrollment_request_id IS NOT NULL THEN
    SELECT er.* INTO v_enroll_req
    FROM public.webauthn_enrollment_requests er
    WHERE er.id = p_enrollment_request_id
      AND er.instructor_id = p_instructor_id
    FOR UPDATE;
  END IF;

  -- (L4a) Student FOR UPDATE
  SELECT st.is_active INTO v_stu_active
  FROM public.students st
  WHERE st.id = p_student_id
    AND st.instructor_id = p_instructor_id
  FOR UPDATE;

  IF NOT FOUND OR NOT v_stu_active THEN
    RAISE EXCEPTION 'STUDENT_INACTIVE';
  END IF;

  -- (L4b) Enrollment FOR SHARE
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

  -- (L5) Credential locks & ownership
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
    -- Replacement of a prior/revoked credential MUST go through recovery workflow, never first-enrollment
    IF v_has_prior_cred THEN
      RAISE EXCEPTION 'RECOVERY_REQUIRED';
    END IF;

    -- First-time enrollment MUST present an exact approved, unexpired, unconsumed request bound to this challenge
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

-- ----------------------------------------------------------------------------
-- 9. Harden instructor_reset_student_fingerprint(UUID):
--    Revoke active enrollments/continuations and emit RECOVERY_APPROVED if a
--    pending recovery request was approved; never leave a silent bypass path.
-- ----------------------------------------------------------------------------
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
  v_approved_rec RECORD;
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

  -- Revoke any open session continuation authorizations and pending first-enrollment approvals
  UPDATE public.student_session_authorizations sa
  SET
    revoked_at = v_now,
    revocation_reason = 'device_reset'
  WHERE sa.student_id = p_student_id
    AND sa.instructor_id = v_uid
    AND sa.revoked_at IS NULL;

  UPDATE public.webauthn_enrollment_requests er
  SET
    status = 'revoked',
    updated_at = v_now
  WHERE er.student_id = p_student_id
    AND er.instructor_id = v_uid
    AND er.status IN ('pending', 'approved');

  -- If there is a pending recovery request, approve it & emit RECOVERY_APPROVED explicitly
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
    AND rr.status = 'pending'
  RETURNING rr.id, rr.session_id, rr.course_id, rr.recovery_category INTO v_approved_rec;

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
      'لن يُسمح بإعادة الربط إلا عبر طلب استعادة معتمد أو موافقة المحاضر الصريحة.',
      pg_catalog.jsonb_build_object(
        'reason', 'instructor_manual_reset',
        'hadWebAuthn', v_revoked_row_id IS NOT NULL OR v_prev_webauthn,
        'hadLegacyFingerprint', v_prev_fp
      )
    );
  END IF;

  IF v_approved_rec.id IS NOT NULL THEN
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
      p_student_id,
      v_revoked_row_id,
      v_approved_rec.session_id,
      v_approved_rec.course_id,
      v_approved_rec.id,
      'RECOVERY_APPROVED',
      'LOW',
      'اعتمد المحاضر طلب الاستعادة أثناء إعادة ضبط الجهاز يدوياً.',
      'يمكن للطالب الآن إتمام إعادة ربط المفتاح الجديد.',
      pg_catalog.jsonb_build_object(
        'reason', 'instructor_manual_reset_with_pending_recovery',
        'category', v_approved_rec.recovery_category
      )
    );
  END IF;
END;
$$;

-- ----------------------------------------------------------------------------
-- 10. Strict Function ACLs (Zero PUBLIC / anon EXECUTE)
-- ----------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.issue_student_session_authorization_atomic(UUID, UUID, UUID, TEXT, BIGINT, TEXT, TIMESTAMPTZ)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.issue_student_session_authorization_atomic(UUID, UUID, UUID, TEXT, BIGINT, TEXT, TIMESTAMPTZ)
  TO service_role;

REVOKE ALL ON FUNCTION public.verify_student_session_authorization_atomic(UUID, UUID, UUID, TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.verify_student_session_authorization_atomic(UUID, UUID, UUID, TEXT)
  TO service_role;

REVOKE ALL ON FUNCTION public.revoke_student_session_authorization_atomic(UUID, UUID, TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.revoke_student_session_authorization_atomic(UUID, UUID, TEXT)
  TO service_role;

REVOKE ALL ON FUNCTION public.request_first_enrollment_approval_atomic(UUID, UUID, UUID)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.request_first_enrollment_approval_atomic(UUID, UUID, UUID)
  TO service_role;

REVOKE ALL ON FUNCTION public.instructor_decide_enrollment_request(UUID, TEXT, TEXT, INT)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.instructor_decide_enrollment_request(UUID, TEXT, TEXT, INT)
  TO authenticated;

REVOKE ALL ON FUNCTION public.get_or_create_attendance_challenge_atomic(UUID, UUID, UUID, BIGINT, BIGINT, TEXT, TIMESTAMPTZ, BOOLEAN)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_or_create_attendance_challenge_atomic(UUID, UUID, UUID, BIGINT, BIGINT, TEXT, TIMESTAMPTZ, BOOLEAN)
  TO service_role;

REVOKE ALL ON FUNCTION public.create_attendance_challenge_atomic(UUID, UUID, UUID, BIGINT, BIGINT, TEXT, TIMESTAMPTZ)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_attendance_challenge_atomic(UUID, UUID, UUID, BIGINT, BIGINT, TEXT, TIMESTAMPTZ)
  TO service_role;

REVOKE ALL ON FUNCTION public.mark_attendance_challenge_in_flight(UUID, UUID, UUID, BOOLEAN)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mark_attendance_challenge_in_flight(UUID, UUID, UUID, BOOLEAN)
  TO service_role;

REVOKE ALL ON FUNCTION public.get_or_create_webauthn_challenge_atomic(UUID, UUID, UUID, TEXT, TEXT, TIMESTAMPTZ, BOOLEAN)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_or_create_webauthn_challenge_atomic(UUID, UUID, UUID, TEXT, TEXT, TIMESTAMPTZ, BOOLEAN)
  TO service_role;

REVOKE ALL ON FUNCTION public.consume_webauthn_challenge(UUID, UUID, UUID, TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consume_webauthn_challenge(UUID, UUID, UUID, TEXT)
  TO service_role;

REVOKE ALL ON FUNCTION public.register_student_webauthn_credential_atomic(
  UUID, UUID, UUID, TEXT, TEXT, INT, BIGINT, TEXT[], TEXT, TEXT, TEXT, TEXT, JSONB, BOOLEAN, BOOLEAN, BOOLEAN, UUID, UUID
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.register_student_webauthn_credential_atomic(
  UUID, UUID, UUID, TEXT, TEXT, INT, BIGINT, TEXT[], TEXT, TEXT, TEXT, TEXT, JSONB, BOOLEAN, BOOLEAN, BOOLEAN, UUID, UUID
) TO service_role;

REVOKE ALL ON FUNCTION public.instructor_reset_student_fingerprint(UUID)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.instructor_reset_student_fingerprint(UUID)
  TO authenticated;

COMMIT;
