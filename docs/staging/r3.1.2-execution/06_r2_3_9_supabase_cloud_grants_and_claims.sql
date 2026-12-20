-- ============================================================================
-- HADARNI — STAGING EXECUTION PACKET 06
-- Apply R2.3.9 Supabase Cloud Grants & Modern PostgREST JWT Claims Migration
-- ============================================================================
-- TARGET STAGING PROJECT : cgkykcofefumexvulbjn (hadarni-staging-r312)
-- FORBIDDEN TARGET       : wbyowihgqhxgyhjkuiwk (Production — NEVER execute here)
-- OPERATOR REQUIREMENT   : Verify Supabase Dashboard shows `cgkykcofefumexvulbjn`
--                          (`hadarni-staging-r312`) BEFORE running.
-- SOURCE AUTHORITY       : supabase/migrations/20261218_r2_3_9_supabase_cloud_grants_and_claims.sql (verbatim)
-- PREREQUISITE           : Packet 05 (R2.3.3) completed and verified.
-- DESTRUCTIVE / ACL SUMMARY :
--   - `GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE ... TO service_role` across
--     all 13 `public` tables (zero change to `PUBLIC`, `anon`, `authenticated`).
--   - `CREATE OR REPLACE FUNCTION` for all 10 role-checked RPCs to support
--     `COALESCE(request.jwt.claim.role, request.jwt.claims::jsonb ->> 'role')`.
--   - `DELETE FROM` / `UPDATE` appear ONLY inside `delete_instructor_student_safe`
--     and `platform_set_instructor_status` function definitions (0 rows touched
--     at migration time).
-- ============================================================================

-- ----------------------------------------------------------------------------
-- [STEP A] PREFLIGHT VERIFICATION (Run alone first & inspect results)
-- Expected:
--   All 13 tables exist (`core_table_count = 13`) and all 10 RPCs exist.
-- ----------------------------------------------------------------------------
SELECT COUNT(*) AS core_table_count
FROM information_schema.tables
WHERE table_schema = 'public'
  AND table_name IN (
    'platform_admins', 'platform_audit_logs', 'instructors', 'courses', 'students',
    'course_enrollments', 'sessions', 'session_secrets', 'attendance',
    'attendance_audit_logs', 'attendance_challenges', 'attendance_attempts', 'rate_limits'
  );

-- ----------------------------------------------------------------------------
-- [STEP B] MIGRATION TRANSACTION (Exact repository SQL; run after Step A)
-- ----------------------------------------------------------------------------
BEGIN;

-- ============================================================================
-- HADARNI — R2.3.9 SUPABASE CLOUD GRANTS & MODERN POSTGREST JWT CLAIMS FIX
-- Target: Applied strictly AFTER 20261212_r2_3_3_final_security_closure.sql
-- Root Causes Resolved on Live Supabase Cloud (`sb_secret_*` / PostgREST v12+):
--   1. Explicit `GRANT SELECT, INSERT, UPDATE, DELETE` to `service_role` across
--      all 13 public tables (newer Supabase Cloud instances do not always
--      apply legacy `ALTER DEFAULT PRIVILEGES ... TO service_role` for tables
--      created in SQL Editor, causing `42501 permission denied` for admin
--      server actions). `PUBLIC`, `anon`, and `authenticated` ACLs remain
--      strictly unchanged / least-privilege.
--   2. Fallback from `request.jwt.claim.role` to `request.jwt.claims::jsonb ->> 'role'`
--      in all 10 role-checked SECURITY DEFINER RPCs so PostgREST v12+ and
--      Supabase opaque keys (`sb_secret_*`, `sb_publishable_*`) resolve
--      `'service_role'` and `'authenticated'` accurately while still rejecting
--      NULL / empty / mismatched claims.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Explicit `service_role` Grants Across All 13 Core Tables
--    (Zero impact on PUBLIC, anon, or authenticated ACLs)
-- ----------------------------------------------------------------------------
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  public.platform_admins,
  public.platform_audit_logs,
  public.instructors,
  public.courses,
  public.students,
  public.course_enrollments,
  public.sessions,
  public.session_secrets,
  public.attendance,
  public.attendance_audit_logs,
  public.attendance_challenges,
  public.attendance_attempts,
  public.rate_limits
TO service_role;

-- ----------------------------------------------------------------------------
-- 2. Modern PostgREST Claim-Role Resolution in Authenticated RPCs
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.start_session_atomic(
  p_course_id UUID
)
RETURNS TABLE(
  id UUID,
  course_id UUID,
  is_active BOOLEAN,
  opened_at TIMESTAMPTZ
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
  v_inst_status TEXT;
  v_rand_bytes BYTEA;
  v_chunk BIGINT;
  v_idx INT;
  v_secret TEXT := '';
  v_alphabet CONSTANT TEXT := 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  v_session_id UUID;
  v_is_active BOOLEAN;
  v_opened_at TIMESTAMPTZ;
  g INT;
  k INT;
BEGIN
  IF v_uid IS NULL OR v_claim_role IS DISTINCT FROM 'authenticated' THEN
    RAISE EXCEPTION 'UNAUTHORIZED_INSTRUCTOR';
  END IF;

  -- Canonical lock order: (1) instructors FOR SHARE -> (2) sessions INSERT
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

  -- Single active session invariant (also backed by sessions_one_active_per_instructor_uidx)
  IF EXISTS (
    SELECT 1
    FROM public.sessions s
    WHERE s.instructor_id = v_uid
      AND s.is_active = TRUE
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

  BEGIN
    INSERT INTO public.sessions (course_id, instructor_id, is_active)
    VALUES (p_course_id, v_uid, TRUE)
    RETURNING public.sessions.id, public.sessions.is_active, public.sessions.opened_at
    INTO v_session_id, v_is_active, v_opened_at;
  EXCEPTION
    WHEN unique_violation THEN
      RAISE EXCEPTION 'ACTIVE_SESSION_ALREADY_EXISTS';
  END;

  INSERT INTO public.session_secrets (session_id, instructor_id, secret_key)
  VALUES (v_session_id, v_uid, v_secret);

  RETURN QUERY SELECT v_session_id, p_course_id, v_is_active, v_opened_at;
END;
$$;

CREATE OR REPLACE FUNCTION public.close_session_atomic(
  p_session_id UUID
)
RETURNS TABLE(
  id UUID,
  closed_at TIMESTAMPTZ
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

  -- Canonical lock order: (1) instructors FOR SHARE -> (2) sessions FOR UPDATE -> (3) attendance_challenges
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
    closed_at = v_now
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
  v_is_active BOOLEAN;
  v_opened_at TIMESTAMPTZ;
  v_closed_at TIMESTAMPTZ;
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

  -- Canonical lock order: (1) instructors FOR SHARE -> (2) sessions FOR SHARE -> (4) students FOR UPDATE -> (5) attendance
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

  SELECT s.course_id, s.instructor_id, s.is_active, s.opened_at, s.closed_at
  INTO v_course_id, v_sess_instructor, v_is_active, v_opened_at, v_closed_at
  FROM public.sessions s
  WHERE s.id = p_session_id
  FOR SHARE;

  IF NOT FOUND OR v_sess_instructor IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'SESSION_NOT_OWNED';
  END IF;

  IF NOT v_is_active OR v_closed_at IS NOT NULL OR v_opened_at > v_now THEN
    RAISE EXCEPTION 'SESSION_CLOSED';
  END IF;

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

  IF NOT EXISTS (
    SELECT 1
    FROM public.course_enrollments ce
    WHERE ce.course_id = v_course_id
      AND ce.student_id = p_student_id
      AND ce.instructor_id = v_uid
  ) THEN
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

CREATE OR REPLACE FUNCTION public.delete_instructor_student_safe(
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
BEGIN
  IF v_uid IS NULL OR v_claim_role IS DISTINCT FROM 'authenticated' THEN
    RAISE EXCEPTION 'UNAUTHORIZED_INSTRUCTOR';
  END IF;

  IF p_student_id IS NULL THEN
    RAISE EXCEPTION 'STUDENT_NOT_OWNED';
  END IF;

  -- Level 1: Lock instructor FOR SHARE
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

  -- Level 3: Lock pending challenges before Level 4 student lock
  PERFORM 1
  FROM public.attendance_challenges ac
  WHERE ac.student_id = p_student_id
    AND ac.instructor_id = v_uid
  FOR UPDATE;

  -- Level 4: Exclusively lock student row before checking historical attendance
  PERFORM 1
  FROM public.students s
  WHERE s.id = p_student_id
    AND s.instructor_id = v_uid
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'STUDENT_NOT_OWNED';
  END IF;

  -- Level 5: Protected historical attendance check
  IF EXISTS (
    SELECT 1
    FROM public.attendance a
    WHERE a.student_id = p_student_id
      AND a.instructor_id = v_uid
  ) THEN
    RAISE EXCEPTION 'STUDENT_HAS_ATTENDANCE_HISTORY';
  END IF;

  DELETE FROM public.attendance_challenges
  WHERE student_id = p_student_id AND instructor_id = v_uid;

  DELETE FROM public.course_enrollments
  WHERE student_id = p_student_id AND instructor_id = v_uid;

  DELETE FROM public.students
  WHERE id = p_student_id AND instructor_id = v_uid;
END;
$$;

-- ----------------------------------------------------------------------------
-- 3. Modern PostgREST Claim-Role Resolution in `service_role`-Only RPCs
-- ----------------------------------------------------------------------------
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
      closed_at = COALESCE(closed_at, v_now)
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

CREATE OR REPLACE FUNCTION public.check_and_increment_rate_limit(
  p_bucket_key TEXT,
  p_max_requests INT,
  p_window_seconds INT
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
  v_count INT;
  v_now TIMESTAMPTZ := pg_catalog.now();
BEGIN
  IF v_claim_role IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'UNAUTHORIZED_CALLER_ROLE';
  END IF;

  IF p_bucket_key IS NULL OR p_max_requests <= 0 OR p_window_seconds <= 0 THEN
    RAISE EXCEPTION 'INVALID_RATE_LIMIT_ARGS';
  END IF;

  INSERT INTO public.rate_limits (bucket_key, request_count, window_start)
  VALUES (p_bucket_key, 1, v_now)
  ON CONFLICT (bucket_key) DO UPDATE
  SET
    request_count = CASE
      WHEN public.rate_limits.window_start + pg_catalog.make_interval(secs => p_window_seconds) <= v_now
        THEN 1
      ELSE public.rate_limits.request_count + 1
    END,
    window_start = CASE
      WHEN public.rate_limits.window_start + pg_catalog.make_interval(secs => p_window_seconds) <= v_now
        THEN v_now
      ELSE public.rate_limits.window_start
    END
  RETURNING request_count INTO v_count;

  RETURN v_count <= p_max_requests;
END;
$$;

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
  v_challenge_id UUID;
BEGIN
  IF v_claim_role IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'UNAUTHORIZED_CALLER_ROLE';
  END IF;

  SELECT i.account_status INTO v_inst_status
  FROM public.instructors i
  WHERE i.id = p_instructor_id
  FOR SHARE;

  IF v_inst_status IS DISTINCT FROM 'active' THEN
    RAISE EXCEPTION 'INSTRUCTOR_SUSPENDED';
  END IF;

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

  SELECT st.is_active INTO v_stu_active
  FROM public.students st
  WHERE st.id = p_student_id
    AND st.instructor_id = p_instructor_id;

  IF NOT FOUND OR NOT v_stu_active THEN
    RAISE EXCEPTION 'STUDENT_INACTIVE';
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

  UPDATE public.attendance_challenges
  SET used_at = v_now
  WHERE session_id = p_session_id
    AND student_id = p_student_id
    AND used_at IS NULL;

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
  RETURNING id INTO v_challenge_id;

  RETURN v_challenge_id;
END;
$$;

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

CREATE OR REPLACE FUNCTION public.record_attendance_attempt_failure(
  p_session_id UUID,
  p_actor_key TEXT,
  p_cooldown_seconds INT DEFAULT 30,
  p_extended_after INT DEFAULT 5,
  p_extended_seconds INT DEFAULT 120,
  p_decay_seconds INT DEFAULT 600
)
RETURNS TABLE(
  fail_count INT,
  locked_started_at TIMESTAMPTZ,
  locked_until TIMESTAMPTZ,
  is_locked BOOLEAN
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
  v_instructor_id UUID;
BEGIN
  IF v_claim_role IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'UNAUTHORIZED_CALLER_ROLE';
  END IF;

  IF p_cooldown_seconds <= 0 OR p_extended_after <= 1 OR p_extended_seconds < p_cooldown_seconds OR p_decay_seconds <= 0 THEN
    RAISE EXCEPTION 'INVALID_COOLDOWN_ARGS';
  END IF;

  SELECT s.instructor_id INTO v_instructor_id
  FROM public.sessions s
  WHERE s.id = p_session_id;

  IF v_instructor_id IS NULL THEN
    RAISE EXCEPTION 'SESSION_NOT_FOUND';
  END IF;

  RETURN QUERY
  INSERT INTO public.attendance_attempts (
    session_id, instructor_id, actor_key, fail_count, locked_started_at, locked_until, updated_at
  )
  VALUES (
    p_session_id,
    v_instructor_id,
    p_actor_key,
    1,
    v_now,
    v_now + pg_catalog.make_interval(secs => p_cooldown_seconds),
    v_now
  )
  ON CONFLICT (session_id, actor_key) DO UPDATE
  SET
    fail_count = CASE
      WHEN public.attendance_attempts.updated_at + pg_catalog.make_interval(secs => p_decay_seconds) <= v_now THEN 1
      ELSE public.attendance_attempts.fail_count + 1
    END,
    locked_started_at = v_now,
    locked_until = GREATEST(
      COALESCE(public.attendance_attempts.locked_until, v_now),
      v_now + pg_catalog.make_interval(
        secs => CASE
          WHEN (
            CASE
              WHEN public.attendance_attempts.updated_at + pg_catalog.make_interval(secs => p_decay_seconds) <= v_now THEN 1
              ELSE public.attendance_attempts.fail_count + 1
            END
          ) >= p_extended_after THEN p_extended_seconds
          ELSE p_cooldown_seconds
        END
      )
    ),
    updated_at = v_now
  RETURNING
    public.attendance_attempts.fail_count,
    public.attendance_attempts.locked_started_at,
    public.attendance_attempts.locked_until,
    (public.attendance_attempts.locked_until > v_now) AS is_locked;
END;
$$;

CREATE OR REPLACE FUNCTION public.finalize_student_attendance_atomic(
  p_session_id UUID,
  p_student_id UUID,
  p_instructor_id UUID,
  p_challenge_id UUID,
  p_device_hash TEXT,
  p_max_session_age_hours INT DEFAULT 12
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

  SELECT s.course_id, s.instructor_id, s.is_active, s.opened_at, s.closed_at
  INTO v_course_id, v_sess_instructor_id, v_is_active, v_opened_at, v_closed_at
  FROM public.sessions s
  WHERE s.id = p_session_id
  FOR SHARE;

  IF v_course_id IS NULL
     OR v_sess_instructor_id IS DISTINCT FROM p_instructor_id
     OR NOT v_is_active
     OR v_closed_at IS NOT NULL
     OR v_opened_at > v_now
     OR v_opened_at < v_now - pg_catalog.make_interval(hours => p_max_session_age_hours) THEN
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

  IF NOT EXISTS (
    SELECT 1
    FROM public.course_enrollments ce
    WHERE ce.course_id = v_course_id
      AND ce.student_id = p_student_id
      AND ce.instructor_id = p_instructor_id
  ) THEN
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

-- ----------------------------------------------------------------------------
-- 4. Re-Assert Exact Function Execution Matrix
-- ----------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.start_session_atomic(UUID) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.start_session_atomic(UUID) TO authenticated;

REVOKE ALL ON FUNCTION public.close_session_atomic(UUID) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.close_session_atomic(UUID) TO authenticated;

REVOKE ALL ON FUNCTION public.instructor_record_manual_attendance(UUID, UUID, TEXT, TEXT, TEXT)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.instructor_record_manual_attendance(UUID, UUID, TEXT, TEXT, TEXT)
  TO authenticated;

REVOKE ALL ON FUNCTION public.delete_instructor_student_safe(UUID) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.delete_instructor_student_safe(UUID) TO authenticated;

REVOKE ALL ON FUNCTION public.platform_set_instructor_status(UUID, UUID, TEXT, TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.platform_set_instructor_status(UUID, UUID, TEXT, TEXT)
  TO service_role;

REVOKE ALL ON FUNCTION public.check_and_increment_rate_limit(TEXT, INT, INT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_and_increment_rate_limit(TEXT, INT, INT)
  TO service_role;

REVOKE ALL ON FUNCTION public.create_attendance_challenge_atomic(UUID, UUID, UUID, BIGINT, BIGINT, TEXT, TIMESTAMPTZ)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_attendance_challenge_atomic(UUID, UUID, UUID, BIGINT, BIGINT, TEXT, TIMESTAMPTZ)
  TO service_role;

REVOKE ALL ON FUNCTION public.consume_attendance_challenge(UUID, UUID, UUID)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consume_attendance_challenge(UUID, UUID, UUID)
  TO service_role;

REVOKE ALL ON FUNCTION public.record_attendance_attempt_failure(UUID, TEXT, INT, INT, INT, INT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_attendance_attempt_failure(UUID, TEXT, INT, INT, INT, INT)
  TO service_role;

REVOKE ALL ON FUNCTION public.finalize_student_attendance_atomic(UUID, UUID, UUID, UUID, TEXT, INT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.finalize_student_attendance_atomic(UUID, UUID, UUID, UUID, TEXT, INT)
  TO service_role;

COMMIT;

-- ----------------------------------------------------------------------------
-- [STEP C] POSTFLIGHT VERIFICATION (Run after COMMIT; must pass before Packet 07)
-- Expected:
--   1. All 13 tables grant `SELECT`, `INSERT`, `UPDATE`, `DELETE` to `service_role`.
--   2. Zero `PUBLIC` or `anon` grants exist on any table.
-- ----------------------------------------------------------------------------
SELECT table_name, COUNT(*) AS svc_priv_count
FROM information_schema.table_privileges
WHERE table_schema = 'public'
  AND grantee = 'service_role'
  AND privilege_type IN ('SELECT', 'INSERT', 'UPDATE', 'DELETE')
GROUP BY table_name
ORDER BY table_name;

SELECT table_name, grantee, privilege_type
FROM information_schema.table_privileges
WHERE table_schema = 'public'
  AND grantee IN ('PUBLIC', 'anon')
ORDER BY table_name, grantee;

-- ----------------------------------------------------------------------------
-- RECOVERY INSTRUCTION IF STEP B FAILS:
--   1. Run `ROLLBACK;` to undo the R2.3.9 transaction atomically.
--   2. Inspect PostgreSQL error before retrying.
-- ----------------------------------------------------------------------------
