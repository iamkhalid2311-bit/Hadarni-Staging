-- ============================================================================
-- HADARNI — STAGING EXECUTION PACKET 07
-- Apply R3.1.2 Course-Specific Enrollment Soft Removal Migration
-- ============================================================================
-- TARGET STAGING PROJECT : cgkykcofefumexvulbjn (hadarni-staging-r312)
-- FORBIDDEN TARGET       : wbyowihgqhxgyhjkuiwk (Production — NEVER execute here)
-- OPERATOR REQUIREMENT   : Verify Supabase Dashboard shows `cgkykcofefumexvulbjn`
--                          (`hadarni-staging-r312`) BEFORE running.
-- SOURCE AUTHORITY       : supabase/migrations/20261220_r3_1_course_enrollment_soft_removal.sql (verbatim)
-- PREREQUISITE           : Packet 06 (R2.3.9) completed and verified.
-- DESTRUCTIVE / ACL SUMMARY :
--   - `ALTER TABLE public.course_enrollments ADD COLUMN IF NOT EXISTS removed_at TIMESTAMPTZ NULL`.
--   - Partial index `enrollments_active_course_idx` (`WHERE removed_at IS NULL`).
--   - `REVOKE ALL (removed_at) FROM PUBLIC, anon, authenticated` + `GRANT SELECT (removed_at) TO authenticated`.
--   - `CREATE OR REPLACE FUNCTION`: adds `instructor_remove_course_enrollment`,
--     `instructor_reactivate_course_enrollment`; hardens `enroll_course_students_model_a`,
--     `create_attendance_challenge_atomic`, `finalize_student_attendance_atomic`, and
--     `instructor_record_manual_attendance` in canonical lock order.
--   - `DELETE FROM public.course_enrollments` appears ONLY inside
--     `instructor_remove_course_enrollment` function body (deletes 0 rows during
--     migration; at runtime physically deletes only an enrollment without
--     historical attendance while preserving all rows with attendance).
-- ============================================================================

-- ----------------------------------------------------------------------------
-- [STEP A] PREFLIGHT VERIFICATION (Run alone first & inspect results)
-- Expected:
--   1. `removed_at` column does NOT exist yet (0 rows).
--   2. `instructor_remove_course_enrollment` and
--      `instructor_reactivate_course_enrollment` do NOT exist yet (0 rows).
--   3. `service_role` holds privileges on `course_enrollments` (4 rows from R2.3.9).
-- ----------------------------------------------------------------------------
SELECT column_name
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name = 'course_enrollments'
  AND column_name = 'removed_at';

SELECT p.proname
FROM pg_catalog.pg_proc p
JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname IN ('instructor_remove_course_enrollment', 'instructor_reactivate_course_enrollment');

SELECT privilege_type
FROM information_schema.table_privileges
WHERE table_schema = 'public'
  AND table_name = 'course_enrollments'
  AND grantee = 'service_role'
ORDER BY privilege_type;

-- ----------------------------------------------------------------------------
-- [STEP B] MIGRATION TRANSACTION (Exact repository SQL; run after Step A)
-- ----------------------------------------------------------------------------
BEGIN;

-- ============================================================================
-- HADARNI — R3.1.2 COURSE-SPECIFIC ENROLLMENT SOFT REMOVAL & ATOMIC RPCs
-- Target: Additive forward migration applied AFTER 20261218_r2_3_9_supabase_cloud_grants_and_claims.sql
-- Canonical Lock Order Across All RPCs:
--   (L1) instructors -> (L2) courses -> (L3a) sessions -> (L3b) attendance_challenges
--   -> (L4a) students -> (L4b) course_enrollments -> (L5) attendance
-- Guarantees:
--   1. Adds nullable `removed_at TIMESTAMPTZ` to `public.course_enrollments`
--      (`NULL` = active enrollment; non-NULL = removed from course roster).
--   2. Preserves all existing `course_enrollments`, `attendance_enrollment_fk`
--      (`ON DELETE RESTRICT`), and historical `public.attendance` records.
--   3. Revokes ALL privileges on `removed_at` from `PUBLIC`, `anon`, and
--      `authenticated` writes, granting ONLY `SELECT (removed_at)` to
--      `authenticated` (plus `service_role` table access).
--   4. Adds atomic SECURITY DEFINER RPCs `instructor_remove_course_enrollment`
--      and `instructor_reactivate_course_enrollment` in canonical lock order.
--   5. Hardens `enroll_course_students_model_a` with explicit JWT role claim
--      validation (`authenticated`), deterministic ordering, and reactivation.
--   6. Enforces `ce.removed_at IS NULL` with `FOR SHARE` row locking in
--      `create_attendance_challenge_atomic`, `finalize_student_attendance_atomic`,
--      and `instructor_record_manual_attendance`, plus course ownership and
--      `FOR SHARE` non-archived enforcement in `instructor_record_manual_attendance`.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Additive Column & Partial Active-Enrollment Index
-- ----------------------------------------------------------------------------
ALTER TABLE public.course_enrollments
  ADD COLUMN IF NOT EXISTS removed_at TIMESTAMPTZ NULL;

COMMENT ON COLUMN public.course_enrollments.removed_at IS
  'NULL when the student enrollment is active in this course; non-NULL timestamp when soft-removed while preserving historical attendance.';

CREATE INDEX IF NOT EXISTS enrollments_active_course_idx
  ON public.course_enrollments (course_id, student_id, instructor_id)
  WHERE removed_at IS NULL;

-- Revoke all direct writes on `removed_at`; keep read-only SELECT for authenticated UI
REVOKE ALL (removed_at)
  ON public.course_enrollments FROM PUBLIC, anon, authenticated;

GRANT SELECT (removed_at)
  ON public.course_enrollments TO authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE
  ON public.course_enrollments TO service_role;

-- ----------------------------------------------------------------------------
-- 2. Atomic Course-Specific Enrollment Removal & Reactivation RPCs
--    Canonical Lock Order:
--      (1) instructors FOR SHARE
--      (2) courses FOR SHARE (guards against concurrent archival)
--      (4) students FOR SHARE
--      (4b) course_enrollments FOR UPDATE
--      (5) attendance check / mutation
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.instructor_remove_course_enrollment(
  p_course_id UUID,
  p_student_id UUID
)
RETURNS BOOLEAN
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
  v_course_archived_at TIMESTAMPTZ;
  v_removed_at TIMESTAMPTZ;
BEGIN
  IF v_uid IS NULL OR v_claim_role IS DISTINCT FROM 'authenticated' THEN
    RAISE EXCEPTION 'UNAUTHORIZED_INSTRUCTOR';
  END IF;

  IF p_course_id IS NULL OR p_student_id IS NULL THEN
    RAISE EXCEPTION 'INVALID_ENROLLMENT_INPUT';
  END IF;

  -- (1) Lock instructor row FOR SHARE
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

  -- (2) Lock course row FOR SHARE to serialize against concurrent archival
  SELECT c.archived_at INTO v_course_archived_at
  FROM public.courses c
  WHERE c.id = p_course_id
    AND c.instructor_id = v_uid
  FOR SHARE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'UNAUTHORIZED_COURSE';
  END IF;

  IF v_course_archived_at IS NOT NULL THEN
    RAISE EXCEPTION 'COURSE_ARCHIVED';
  END IF;

  -- (4) Lock student row FOR SHARE to match attendance RPC lock ordering
  PERFORM 1
  FROM public.students st
  WHERE st.id = p_student_id
    AND st.instructor_id = v_uid
  FOR SHARE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'STUDENT_NOT_OWNED';
  END IF;

  -- (4b) Exclusively lock target enrollment row before inspecting attendance
  SELECT ce.removed_at INTO v_removed_at
  FROM public.course_enrollments ce
  WHERE ce.course_id = p_course_id
    AND ce.student_id = p_student_id
    AND ce.instructor_id = v_uid
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ENROLLMENT_NOT_FOUND';
  END IF;

  IF v_removed_at IS NOT NULL THEN
    RAISE EXCEPTION 'ENROLLMENT_ALREADY_REMOVED';
  END IF;

  -- (5) Preserve row & history via soft-removal if historical attendance exists;
  --     otherwise physically delete clean enrollment.
  IF EXISTS (
    SELECT 1
    FROM public.attendance a
    WHERE a.course_id = p_course_id
      AND a.student_id = p_student_id
      AND a.instructor_id = v_uid
  ) THEN
    UPDATE public.course_enrollments
    SET removed_at = pg_catalog.now()
    WHERE course_id = p_course_id
      AND student_id = p_student_id
      AND instructor_id = v_uid
      AND removed_at IS NULL;

    RETURN TRUE;
  END IF;

  DELETE FROM public.course_enrollments
  WHERE course_id = p_course_id
    AND student_id = p_student_id
    AND instructor_id = v_uid;

  RETURN FALSE;
END;
$$;

CREATE OR REPLACE FUNCTION public.instructor_reactivate_course_enrollment(
  p_course_id UUID,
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
  v_course_archived_at TIMESTAMPTZ;
  v_removed_at TIMESTAMPTZ;
BEGIN
  IF v_uid IS NULL OR v_claim_role IS DISTINCT FROM 'authenticated' THEN
    RAISE EXCEPTION 'UNAUTHORIZED_INSTRUCTOR';
  END IF;

  IF p_course_id IS NULL OR p_student_id IS NULL THEN
    RAISE EXCEPTION 'INVALID_ENROLLMENT_INPUT';
  END IF;

  -- (1) Lock instructor row FOR SHARE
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

  -- (2) Lock course row FOR SHARE to reject archived courses safely
  SELECT c.archived_at INTO v_course_archived_at
  FROM public.courses c
  WHERE c.id = p_course_id
    AND c.instructor_id = v_uid
  FOR SHARE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'UNAUTHORIZED_COURSE';
  END IF;

  IF v_course_archived_at IS NOT NULL THEN
    RAISE EXCEPTION 'COURSE_ARCHIVED';
  END IF;

  -- (4) Lock student row FOR SHARE
  PERFORM 1
  FROM public.students st
  WHERE st.id = p_student_id
    AND st.instructor_id = v_uid
  FOR SHARE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'STUDENT_NOT_OWNED';
  END IF;

  -- (4b) Exclusively lock soft-removed enrollment and clear removed_at in place
  SELECT ce.removed_at INTO v_removed_at
  FROM public.course_enrollments ce
  WHERE ce.course_id = p_course_id
    AND ce.student_id = p_student_id
    AND ce.instructor_id = v_uid
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ENROLLMENT_NOT_FOUND';
  END IF;

  IF v_removed_at IS NULL THEN
    RAISE EXCEPTION 'ENROLLMENT_ALREADY_ACTIVE';
  END IF;

  UPDATE public.course_enrollments
  SET removed_at = NULL
  WHERE course_id = p_course_id
    AND student_id = p_student_id
    AND instructor_id = v_uid
    AND removed_at IS NOT NULL;
END;
$$;

-- ----------------------------------------------------------------------------
-- 3. Re-Enrollment Reactivation & JWT Role Guard in `enroll_course_students_model_a`
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enroll_course_students_model_a(
  p_course_id UUID,
  p_students JSONB,
  p_enrollments JSONB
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
  v_course_archived_at TIMESTAMPTZ;
  v_student_count INT;
  v_enrollment_count INT;
  v_enrolled_rows INT;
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

  SELECT c.archived_at INTO v_course_archived_at
  FROM public.courses c
  WHERE c.id = p_course_id
    AND c.instructor_id = v_uid
  FOR SHARE;

  IF NOT FOUND OR v_course_archived_at IS NOT NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED_COURSE';
  END IF;

  IF pg_catalog.jsonb_typeof(p_students) IS DISTINCT FROM 'array'
     OR pg_catalog.jsonb_typeof(p_enrollments) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'INVALID_BATCH_FORMAT';
  END IF;

  v_student_count := pg_catalog.jsonb_array_length(p_students);
  v_enrollment_count := pg_catalog.jsonb_array_length(p_enrollments);

  IF v_student_count = 0 OR v_student_count > 5000 OR v_student_count <> v_enrollment_count THEN
    RAISE EXCEPTION 'INVALID_BATCH_SIZE';
  END IF;

  -- Upsert students strictly scoped to current instructor_id in deterministic order
  -- (preserves device_fingerprint & global is_active)
  INSERT INTO public.students (instructor_id, student_code, name, academic_year)
  SELECT
    v_uid,
    NULLIF(pg_catalog.btrim(s ->> 'student_code'), ''),
    NULLIF(pg_catalog.btrim(s ->> 'name'), ''),
    NULLIF(pg_catalog.btrim(s ->> 'academic_year'), '')
  FROM pg_catalog.jsonb_array_elements(p_students) AS s
  ORDER BY pg_catalog.btrim(s ->> 'student_code')
  ON CONFLICT (instructor_id, student_code) DO UPDATE
  SET
    name = EXCLUDED.name,
    academic_year = COALESCE(EXCLUDED.academic_year, public.students.academic_year),
    updated_at = pg_catalog.now();

  -- Upsert enrollments using resolved instructor-owned student_id in deterministic order;
  -- re-enrolling a previously soft-removed student clears `removed_at` while preserving notes & historical attendance.
  INSERT INTO public.course_enrollments (
    course_id, student_id, instructor_id, serial_number, section_group, removed_at
  )
  SELECT
    p_course_id,
    st.id,
    v_uid,
    NULLIF(pg_catalog.btrim(e ->> 'serial_number'), ''),
    NULLIF(pg_catalog.btrim(e ->> 'section_group'), ''),
    NULL
  FROM pg_catalog.jsonb_array_elements(p_enrollments) AS e
  JOIN public.students st
    ON st.instructor_id = v_uid
   AND st.student_code = NULLIF(pg_catalog.btrim(e ->> 'student_code'), '')
  ORDER BY st.id
  ON CONFLICT (course_id, student_id) DO UPDATE
  SET
    serial_number = COALESCE(EXCLUDED.serial_number, public.course_enrollments.serial_number),
    section_group = COALESCE(EXCLUDED.section_group, public.course_enrollments.section_group),
    removed_at = NULL;

  GET DIAGNOSTICS v_enrolled_rows = ROW_COUNT;
  IF v_enrolled_rows <> v_enrollment_count THEN
    RAISE EXCEPTION 'ENROLLMENT_MISMATCH';
  END IF;

  RETURN v_enrolled_rows;
END;
$$;

-- ----------------------------------------------------------------------------
-- 4. Reject Removed Enrollments in Attendance RPCs (with FOR SHARE Serialization)
-- ----------------------------------------------------------------------------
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

  -- (L1) Lock instructor row FOR SHARE
  SELECT i.account_status INTO v_inst_status
  FROM public.instructors i
  WHERE i.id = p_instructor_id
  FOR SHARE;

  IF v_inst_status IS DISTINCT FROM 'active' THEN
    RAISE EXCEPTION 'INSTRUCTOR_SUSPENDED';
  END IF;

  -- (L3a) Lock session row FOR SHARE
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

  -- (L3b) Lock relevant session/student challenges BEFORE (L4a)/(L4b) to keep canonical lock order
  PERFORM 1
  FROM public.attendance_challenges ac
  WHERE ac.session_id = p_session_id
    AND ac.student_id = p_student_id
    AND (ac.used_at IS NULL OR ac.finalized_at IS NOT NULL)
  FOR UPDATE;

  -- (L4a) Lock student row FOR SHARE before checking (L4b) course_enrollments
  SELECT st.is_active INTO v_stu_active
  FROM public.students st
  WHERE st.id = p_student_id
    AND st.instructor_id = p_instructor_id
  FOR SHARE;

  IF NOT FOUND OR NOT v_stu_active THEN
    RAISE EXCEPTION 'STUDENT_INACTIVE';
  END IF;

  -- (L4b) Lock active enrollment FOR SHARE to serialize against concurrent removal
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

  -- (L1) Lock instructor row FOR SHARE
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

  -- Resolve immutable session course_id prior to locking (L2) courses -> (L3a) sessions
  SELECT s.course_id, s.instructor_id
  INTO v_course_id, v_sess_instructor
  FROM public.sessions s
  WHERE s.id = p_session_id;

  IF NOT FOUND OR v_sess_instructor IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'SESSION_NOT_OWNED';
  END IF;

  -- (L2) Lock course row FOR SHARE to serialize against concurrent archival & verify ownership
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

  -- (L3a) Lock session row FOR SHARE & verify open status
  SELECT s.is_active, s.opened_at, s.closed_at
  INTO v_is_active, v_opened_at, v_closed_at
  FROM public.sessions s
  WHERE s.id = p_session_id
    AND s.course_id = v_course_id
    AND s.instructor_id = v_uid
  FOR SHARE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'SESSION_NOT_OWNED';
  END IF;

  IF NOT v_is_active OR v_closed_at IS NOT NULL OR v_opened_at > v_now THEN
    RAISE EXCEPTION 'SESSION_CLOSED';
  END IF;

  -- (L4a) Lock student row FOR UPDATE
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

  -- (L4b) Lock active enrollment FOR SHARE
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

-- ----------------------------------------------------------------------------
-- 5. Re-Assert Exact Function Execution Privileges
-- ----------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.instructor_remove_course_enrollment(UUID, UUID)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.instructor_remove_course_enrollment(UUID, UUID)
  TO authenticated;

REVOKE ALL ON FUNCTION public.instructor_reactivate_course_enrollment(UUID, UUID)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.instructor_reactivate_course_enrollment(UUID, UUID)
  TO authenticated;

REVOKE ALL ON FUNCTION public.enroll_course_students_model_a(UUID, JSONB, JSONB)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.enroll_course_students_model_a(UUID, JSONB, JSONB)
  TO authenticated;

REVOKE ALL ON FUNCTION public.instructor_record_manual_attendance(UUID, UUID, TEXT, TEXT, TEXT)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.instructor_record_manual_attendance(UUID, UUID, TEXT, TEXT, TEXT)
  TO authenticated;

REVOKE ALL ON FUNCTION public.create_attendance_challenge_atomic(UUID, UUID, UUID, BIGINT, BIGINT, TEXT, TIMESTAMPTZ)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_attendance_challenge_atomic(UUID, UUID, UUID, BIGINT, BIGINT, TEXT, TIMESTAMPTZ)
  TO service_role;

REVOKE ALL ON FUNCTION public.finalize_student_attendance_atomic(UUID, UUID, UUID, UUID, TEXT, INT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.finalize_student_attendance_atomic(UUID, UUID, UUID, UUID, TEXT, INT)
  TO service_role;

COMMIT;

-- ----------------------------------------------------------------------------
-- [STEP C] POSTFLIGHT VERIFICATION (Run after COMMIT; must pass before Verification Suite)
-- Expected:
--   1. `course_enrollments.removed_at` exists (`is_nullable = YES`).
--   2. `enrollments_active_course_idx` exists.
--   3. `instructor_remove_course_enrollment` & `instructor_reactivate_course_enrollment`
--      grant EXECUTE strictly to `authenticated`.
--   4. `authenticated` holds ONLY `SELECT` (no INSERT/UPDATE/REFERENCES) on `removed_at`.
-- ----------------------------------------------------------------------------
SELECT column_name, data_type, is_nullable
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name = 'course_enrollments'
  AND column_name = 'removed_at';

SELECT indexname, indexdef
FROM pg_catalog.pg_indexes
WHERE schemaname = 'public'
  AND indexname = 'enrollments_active_course_idx';

SELECT
  pg_catalog.has_column_privilege('authenticated', 'public.course_enrollments', 'removed_at', 'SELECT') AS auth_sel_removed_at,
  pg_catalog.has_column_privilege('authenticated', 'public.course_enrollments', 'removed_at', 'INSERT') AS auth_ins_removed_at,
  pg_catalog.has_column_privilege('authenticated', 'public.course_enrollments', 'removed_at', 'UPDATE') AS auth_upd_removed_at;

SELECT p.proname, p.proacl
FROM pg_catalog.pg_proc p
JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname IN ('instructor_remove_course_enrollment', 'instructor_reactivate_course_enrollment')
ORDER BY p.proname;

-- ----------------------------------------------------------------------------
-- RECOVERY INSTRUCTION IF STEP B FAILS:
--   1. Run `ROLLBACK;` to undo the R3.1.2 transaction atomically.
--   2. Inspect PostgreSQL error; do NOT execute Verification Suite until Packet 07 passes.
-- ----------------------------------------------------------------------------
