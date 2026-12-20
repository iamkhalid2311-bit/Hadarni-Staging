-- ============================================================================
-- HADARNI — STAGING EXECUTION PACKET 02
-- Apply R2.3 Security Hardening Migration
-- ============================================================================
-- TARGET STAGING PROJECT : cgkykcofefumexvulbjn (hadarni-staging-r312)
-- FORBIDDEN TARGET       : wbyowihgqhxgyhjkuiwk (Production — NEVER execute here)
-- OPERATOR REQUIREMENT   : Verify Supabase Dashboard shows `cgkykcofefumexvulbjn`
--                          (`hadarni-staging-r312`) BEFORE running.
-- SOURCE AUTHORITY       : supabase/migrations/20261212_r2_3_security_hardening.sql (verbatim)
-- PREREQUISITE           : Packet 01 completed and verified.
-- DESTRUCTIVE / ACL SUMMARY :
--   - `ALTER TABLE`: adds `attendance.attendance_source`, `recorded_by`, `manual_reason`,
--     `attendance_source_provenance_chk`, and `students.has_device_bound`.
--   - `CREATE TABLE`: creates `public.attendance_audit_logs` (`ON DELETE RESTRICT` FKs).
--   - `DROP POLICY IF EXISTS`: drops `attendance_insert_own`, `attendance_update_own`,
--     `attendance_audit_select_own`, `sessions_insert_own`, `sessions_update_own`
--     (safe on staging; prevents direct client writes to attendance & sessions).
--   - `REVOKE ALL` + least-privilege `GRANT`: removes `students.device_fingerprint`
--     `SELECT` from `authenticated`, revokes direct writes on `attendance`/`sessions`.
--   - `CREATE OR REPLACE FUNCTION`: hardens 8 existing RPCs and adds
--     `close_session_atomic` and `instructor_record_manual_attendance`.
--   - `DELETE FROM` appears ONLY inside `delete_instructor_student_safe` function body
--     (0 rows deleted at migration time).
-- ============================================================================

-- ----------------------------------------------------------------------------
-- [STEP A] PREFLIGHT VERIFICATION (Run alone first & inspect results)
-- Expected:
--   1. `delete_instructor_student_safe` exists (from Packet 01).
--   2. `public.attendance_audit_logs` does NOT exist yet (`NULL`).
--   3. `sessions` has 0 duplicate active sessions per instructor (0 rows), and
--      `attendance` has 0 manual/absent rows lacking provenance (0 rows).
-- ----------------------------------------------------------------------------
SELECT p.proname
FROM pg_catalog.pg_proc p
JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname = 'delete_instructor_student_safe';

SELECT pg_catalog.to_regclass('public.attendance_audit_logs') AS audit_table_oid;

SELECT instructor_id, COUNT(*) AS active_sessions
FROM public.sessions
WHERE is_active = TRUE
GROUP BY instructor_id
HAVING COUNT(*) > 1;

SELECT id, status
FROM public.attendance
WHERE status IN ('manual', 'absent');

-- ----------------------------------------------------------------------------
-- [STEP B] MIGRATION TRANSACTION (Exact repository SQL; run after Step A)
-- ----------------------------------------------------------------------------
BEGIN;

-- ============================================================================
-- HADARNI — R2.3 SECURITY HARDENING MIGRATION
-- Target: Incremental migration over supabase/schema/00..03 (non-destructive)
-- Guarantees:
--   1. Revoke all direct client INSERT/UPDATE/DELETE on `attendance` & `sessions`.
--   2. Add attendance provenance (`attendance_source`, `recorded_by`, `manual_reason`)
--      plus immutable `attendance_audit_logs` table.
--   3. Add hardened `instructor_record_manual_attendance` RPC (`authenticated` only).
--   4. Add hardened `close_session_atomic` RPC + single-active-session partial
--      unique index + `start_session_atomic` single-active-session enforcement.
--   5. Harden `delete_instructor_student_safe` against deletion/attendance race
--      along canonical lock order `1 -> 3 -> 4 -> 5`.
--   6. Remove raw `students.device_fingerprint` `SELECT` privilege from client roles
--      and expose safe generated boolean `has_device_bound` instead.
--   7. Require explicit `request.jwt.claim.role = 'service_role'` (rejecting NULL)
--      on all `service_role`-only RPCs.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 0. Preflight Safety Checks (Non-Destructive)
-- ----------------------------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM public.sessions
    WHERE is_active = TRUE
    GROUP BY instructor_id
    HAVING COUNT(*) > 1
  ) THEN
    RAISE EXCEPTION 'PREFLIGHT_BLOCKED: Multiple active sessions exist for at least one instructor. Close duplicate active sessions before applying sessions_one_active_per_instructor_uidx.';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.attendance
    WHERE status IN ('manual', 'absent')
  ) THEN
    RAISE EXCEPTION 'PREFLIGHT_BLOCKED: Existing manual/absent rows in public.attendance lack provenance metadata. Backfill recorded_by and manual_reason before applying attendance_source_provenance_chk.';
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 1. Attendance Provenance Columns + Immutable Audit Table
-- ----------------------------------------------------------------------------
ALTER TABLE public.attendance
  ADD COLUMN IF NOT EXISTS attendance_source TEXT NOT NULL DEFAULT 'electronic'
    CHECK (attendance_source IN ('electronic', 'manual')),
  ADD COLUMN IF NOT EXISTS recorded_by UUID REFERENCES public.instructors(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS manual_reason TEXT
    CHECK (manual_reason IS NULL OR char_length(btrim(manual_reason)) BETWEEN 3 AND 300);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'attendance_source_provenance_chk'
      AND conrelid = 'public.attendance'::regclass
  ) THEN
    ALTER TABLE public.attendance
      ADD CONSTRAINT attendance_source_provenance_chk CHECK (
        (attendance_source = 'electronic' AND status = 'present' AND recorded_by IS NULL AND manual_reason IS NULL)
        OR
        (attendance_source = 'manual' AND status IN ('manual', 'absent') AND recorded_by IS NOT NULL AND manual_reason IS NOT NULL)
      );
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.attendance_audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  attendance_id UUID NOT NULL REFERENCES public.attendance(id) ON DELETE RESTRICT,
  session_id UUID NOT NULL,
  course_id UUID NOT NULL,
  student_id UUID NOT NULL,
  instructor_id UUID NOT NULL REFERENCES public.instructors(id) ON DELETE RESTRICT,
  performed_by UUID NOT NULL REFERENCES public.instructors(id) ON DELETE RESTRICT,
  action TEXT NOT NULL CHECK (action IN ('MANUAL_MARK_PRESENT', 'MANUAL_MARK_ABSENT')),
  reason TEXT NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 3 AND 300),
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now()
);

CREATE INDEX IF NOT EXISTS attendance_audit_instructor_created_idx
  ON public.attendance_audit_logs (instructor_id, created_at DESC);
CREATE INDEX IF NOT EXISTS attendance_audit_session_idx
  ON public.attendance_audit_logs (session_id, student_id);

-- ----------------------------------------------------------------------------
-- 2. Hide Raw `device_fingerprint` From Client `SELECT`, Expose Boolean Safe Flag
-- ----------------------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'students'
      AND column_name = 'has_device_bound'
  ) THEN
    ALTER TABLE public.students
      ADD COLUMN has_device_bound BOOLEAN
        GENERATED ALWAYS AS (device_fingerprint IS NOT NULL) STORED;
  END IF;
END $$;

REVOKE ALL ON public.students FROM PUBLIC, anon, authenticated;
GRANT SELECT (id, instructor_id, student_code, name, academic_year, has_device_bound, is_active, created_at, updated_at)
  ON public.students TO authenticated;
GRANT INSERT (id, instructor_id, student_code, name, academic_year, is_active)
  ON public.students TO authenticated;
GRANT UPDATE (student_code, name, academic_year, is_active)
  ON public.students TO authenticated;
GRANT DELETE ON public.students TO authenticated;

-- ----------------------------------------------------------------------------
-- 3. Lock Down Direct Writes on `public.attendance` & `public.sessions`
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS attendance_insert_own ON public.attendance;
DROP POLICY IF EXISTS attendance_update_own ON public.attendance;
REVOKE ALL ON public.attendance FROM PUBLIC, anon, authenticated;
GRANT SELECT (id, session_id, course_id, student_id, instructor_id, status, attendance_source, recorded_by, manual_reason, notes, recorded_at)
  ON public.attendance TO authenticated;

ALTER TABLE public.attendance_audit_logs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.attendance_audit_logs FROM PUBLIC, anon, authenticated;
GRANT SELECT (id, attendance_id, session_id, course_id, student_id, instructor_id, performed_by, action, reason, created_at)
  ON public.attendance_audit_logs TO authenticated;

DROP POLICY IF EXISTS attendance_audit_select_own ON public.attendance_audit_logs;
CREATE POLICY attendance_audit_select_own ON public.attendance_audit_logs
  FOR SELECT TO authenticated
  USING (public.is_active_instructor() AND auth.uid() = instructor_id);

DROP POLICY IF EXISTS sessions_insert_own ON public.sessions;
DROP POLICY IF EXISTS sessions_update_own ON public.sessions;
REVOKE ALL ON public.sessions FROM PUBLIC, anon, authenticated;
GRANT SELECT (id, course_id, instructor_id, is_active, opened_at, closed_at)
  ON public.sessions TO authenticated;

-- Enforce at most ONE active attendance session per instructor at a time
CREATE UNIQUE INDEX IF NOT EXISTS sessions_one_active_per_instructor_uidx
  ON public.sessions (instructor_id)
  WHERE is_active = TRUE;

-- ----------------------------------------------------------------------------
-- 4. Update `start_session_atomic` to Enforce Single Active Session Per Instructor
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
  v_claim_role TEXT := NULLIF(pg_catalog.current_setting('request.jwt.claim.role', true), '');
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

-- ----------------------------------------------------------------------------
-- 5. Hardened `close_session_atomic` RPC (no reopening closed sessions)
-- ----------------------------------------------------------------------------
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
  v_claim_role TEXT := NULLIF(pg_catalog.current_setting('request.jwt.claim.role', true), '');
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

  -- Invalidate open challenges cleanly on session close
  UPDATE public.attendance_challenges ac
  SET used_at = v_now
  WHERE ac.session_id = p_session_id
    AND ac.instructor_id = v_uid
    AND ac.used_at IS NULL;

  RETURN QUERY SELECT p_session_id, v_now;
END;
$$;

REVOKE ALL ON FUNCTION public.close_session_atomic(UUID) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.close_session_atomic(UUID) TO authenticated;

-- ----------------------------------------------------------------------------
-- 6. Hardened Manual Attendance Fallback RPC (`instructor_record_manual_attendance`)
-- ----------------------------------------------------------------------------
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
  v_claim_role TEXT := NULLIF(pg_catalog.current_setting('request.jwt.claim.role', true), '');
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

  -- Lock student row FOR UPDATE to serialize against concurrent delete_instructor_student_safe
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

REVOKE ALL ON FUNCTION public.instructor_record_manual_attendance(UUID, UUID, TEXT, TEXT, TEXT)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.instructor_record_manual_attendance(UUID, UUID, TEXT, TEXT, TEXT)
  TO authenticated;

-- ----------------------------------------------------------------------------
-- 7. Fix Race Between `delete_instructor_student_safe` & Attendance Recording
--    Canonical lock order: (1) instructors -> (3) attendance_challenges -> (4) students -> (5) attendance
-- ----------------------------------------------------------------------------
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
  v_claim_role TEXT := NULLIF(pg_catalog.current_setting('request.jwt.claim.role', true), '');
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

  -- Level 3: Lock pending challenges for this student before Level 4 student lock (prevents lock inversion)
  PERFORM 1
  FROM public.attendance_challenges ac
  WHERE ac.student_id = p_student_id
    AND ac.instructor_id = v_uid
  FOR UPDATE;

  -- Level 4: Exclusively lock student row before checking historical attendance or deleting enrollments
  PERFORM 1
  FROM public.students s
  WHERE s.id = p_student_id
    AND s.instructor_id = v_uid
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'STUDENT_NOT_OWNED';
  END IF;

  -- Level 5: Protected inside Level 4 student lock against concurrent finalize / manual attendance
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
-- 8. Harden ALL `service_role`-Only Functions Against NULL/Empty JWT Claim Role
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
  v_claim_role TEXT := NULLIF(pg_catalog.current_setting('request.jwt.claim.role', true), '');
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
  v_claim_role TEXT := NULLIF(pg_catalog.current_setting('request.jwt.claim.role', true), '');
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
  v_claim_role TEXT := NULLIF(pg_catalog.current_setting('request.jwt.claim.role', true), '');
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
  v_claim_role TEXT := NULLIF(pg_catalog.current_setting('request.jwt.claim.role', true), '');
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
  v_claim_role TEXT := NULLIF(pg_catalog.current_setting('request.jwt.claim.role', true), '');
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
  v_claim_role TEXT := NULLIF(pg_catalog.current_setting('request.jwt.claim.role', true), '');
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

COMMIT;

-- ----------------------------------------------------------------------------
-- [STEP C] POSTFLIGHT VERIFICATION (Run after COMMIT; must pass before Packet 03)
-- Expected:
--   1. `attendance_audit_logs` exists with `relrowsecurity = true`.
--   2. `students.has_device_bound` exists; `attendance_source`, `recorded_by`,
--      `manual_reason` exist; `attendance_source_provenance_chk` exists.
--   3. `sessions_one_active_per_instructor_uidx` exists.
--   4. `close_session_atomic` and `instructor_record_manual_attendance` exist
--      (`auth_exec = true`, `anon_exec = false`).
--   5. Zero INSERT/UPDATE/DELETE policies on `sessions`, `attendance`, `attendance_audit_logs`.
-- ----------------------------------------------------------------------------
SELECT c.relname, c.relrowsecurity
FROM pg_catalog.pg_class c
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relname = 'attendance_audit_logs';

SELECT table_name, column_name, data_type, is_generated
FROM information_schema.columns
WHERE table_schema = 'public'
  AND (
    (table_name = 'students' AND column_name = 'has_device_bound')
    OR (table_name = 'attendance' AND column_name IN ('attendance_source', 'recorded_by', 'manual_reason'))
  )
ORDER BY table_name, column_name;

SELECT indexname, indexdef
FROM pg_catalog.pg_indexes
WHERE schemaname = 'public'
  AND indexname IN ('sessions_one_active_per_instructor_uidx', 'attendance_audit_instructor_created_idx', 'attendance_audit_session_idx')
ORDER BY indexname;

SELECT
  p.proname,
  pg_catalog.has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_exec,
  pg_catalog.has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth_exec
FROM pg_catalog.pg_proc p
JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname IN ('close_session_atomic', 'instructor_record_manual_attendance')
ORDER BY p.proname;

SELECT tablename, policyname, cmd
FROM pg_catalog.pg_policies
WHERE schemaname = 'public'
  AND tablename IN ('sessions', 'attendance', 'attendance_audit_logs')
ORDER BY tablename, policyname;

-- ----------------------------------------------------------------------------
-- RECOVERY INSTRUCTION IF STEP B FAILS:
--   1. Run `ROLLBACK;` to undo the entire R2.3 transaction atomically.
--   2. Do NOT continue to Packet 03.
--   3. Diagnose why preflight or DDL failed (all R2.3 statements are wrapped
--      inside one transaction so partial state cannot persist on error).
-- ----------------------------------------------------------------------------
