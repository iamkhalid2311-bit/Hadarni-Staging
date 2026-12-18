-- ============================================================================
-- HADARNI — R2.3 SECURITY HARDENING VERIFICATION SUITE
-- Target: Post-migration (supabase/migrations/20261212_r2_3_security_hardening.sql)
-- Non-destructive: wrapped in BEGIN ... ROLLBACK; ZERO `WHEN OTHERS THEN NULL`.
-- Status: NOT RUN in sandbox (no local psql / PostgreSQL available).
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- [R2.3-0] Seed Instructors A, B, Students, Courses, Enrollments & Verify Schema
-- ----------------------------------------------------------------------------
INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
VALUES
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'authenticated', 'authenticated', 'r23_a@test.local', '{"name":"Dr A"}'::jsonb),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'authenticated', 'authenticated', 'r23_b@test.local', '{"name":"Dr B"}'::jsonb),
  ('cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'authenticated', 'authenticated', 'r23_o@test.local', '{"name":"Owner C"}'::jsonb)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.platform_admins (user_id, is_active, created_by)
VALUES ('cccccccc-cccc-4ccc-8ccc-cccccccccccc', TRUE, 'cccccccc-cccc-4ccc-8ccc-cccccccccccc')
ON CONFLICT (user_id) DO NOTHING;

INSERT INTO public.courses (id, instructor_id, title) VALUES
  ('10000000-0000-4000-8000-000000000001', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Course A1'),
  ('10000000-0000-4000-8000-000000000003', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Course A2'),
  ('10000000-0000-4000-8000-000000000002', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'Course B1');

INSERT INTO public.students (id, instructor_id, student_code, name, device_fingerprint) VALUES
  ('20000000-0000-4000-8000-000000000001', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'S001', 'Student A Enrolled', 'secret_fp_hash_123'),
  ('20000000-0000-4000-8000-000000000002', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'S002', 'Student A Electronic', NULL),
  ('20000000-0000-4000-8000-000000000003', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'S003', 'Student A Unenrolled', NULL),
  ('20000000-0000-4000-8000-000000000004', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'S001', 'Student B', NULL);

INSERT INTO public.course_enrollments (course_id, student_id, instructor_id) VALUES
  ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),
  ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000002', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),
  ('10000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000004', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');

-- Verify privilege matrix immediately
DO $$
BEGIN
  IF pg_catalog.has_column_privilege('authenticated', 'public.students', 'device_fingerprint', 'SELECT') THEN
    RAISE EXCEPTION 'FAIL P1: authenticated must not have SELECT on students.device_fingerprint';
  END IF;
  IF NOT pg_catalog.has_column_privilege('authenticated', 'public.students', 'has_device_bound', 'SELECT') THEN
    RAISE EXCEPTION 'FAIL P2: authenticated must have SELECT on students.has_device_bound';
  END IF;
  IF pg_catalog.has_table_privilege('authenticated', 'public.attendance', 'INSERT')
     OR pg_catalog.has_table_privilege('authenticated', 'public.attendance', 'UPDATE')
     OR pg_catalog.has_table_privilege('authenticated', 'public.attendance', 'DELETE') THEN
    RAISE EXCEPTION 'FAIL P3: authenticated must have zero INSERT/UPDATE/DELETE privileges on public.attendance';
  END IF;
  IF pg_catalog.has_table_privilege('authenticated', 'public.sessions', 'INSERT')
     OR pg_catalog.has_table_privilege('authenticated', 'public.sessions', 'UPDATE') THEN
    RAISE EXCEPTION 'FAIL P4: authenticated must have zero INSERT/UPDATE privileges on public.sessions';
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- [R2.3-1] NULL / Unset JWT Claim Role Rejected by service_role RPCs
-- ----------------------------------------------------------------------------
SELECT set_config('request.jwt.claim.sub', '', true),
       set_config('request.jwt.claim.role', '', true),
       set_config('request.jwt.claims', '', true);
DO $$
DECLARE v_msg TEXT;
BEGIN
  BEGIN
    PERFORM public.check_and_increment_rate_limit('null_role_test', 10, 60);
    RAISE EXCEPTION 'FAIL NULL_ROLE_RATE';
  EXCEPTION WHEN raise_exception THEN
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
    IF v_msg NOT LIKE '%UNAUTHORIZED_CALLER_ROLE%' THEN RAISE; END IF;
  END;

  BEGIN
    PERFORM public.platform_set_instructor_status(
      'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
      'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      'suspended',
      'null claim bypass check'
    );
    RAISE EXCEPTION 'FAIL NULL_ROLE_PLATFORM';
  EXCEPTION WHEN raise_exception THEN
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
    IF v_msg NOT LIKE '%UNAUTHORIZED_CALLER_ROLE%' THEN RAISE; END IF;
  END;

  BEGIN
    PERFORM public.finalize_student_attendance_atomic(
      gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), 'fp', 12
    );
    RAISE EXCEPTION 'FAIL NULL_ROLE_FINALIZE';
  EXCEPTION WHEN raise_exception THEN
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
    IF v_msg NOT LIKE '%UNAUTHORIZED_CALLER_ROLE%' THEN RAISE; END IF;
  END;
END $$;

-- ----------------------------------------------------------------------------
-- [R2.3-2] Authenticated Instructor A Flow: Session Start, Single-Active Rule,
--          Direct Write Prevention, Raw Fingerprint Hidden, Safe Manual Attendance
-- ----------------------------------------------------------------------------
SELECT set_config('request.jwt.claim.sub', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true),
       set_config('request.jwt.claim.role', 'authenticated', true),
       set_config('request.jwt.claims', '{"sub":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
DO $$
DECLARE
  v_sess RECORD;
  v_man RECORD;
  v_bound BOOLEAN;
  v_sqlstate TEXT;
  v_msg TEXT;
BEGIN
  -- 2a. Start first session cleanly via start_session_atomic
  SELECT * INTO v_sess
  FROM public.start_session_atomic('10000000-0000-4000-8000-000000000001');
  IF v_sess.id IS NULL OR NOT v_sess.is_active THEN
    RAISE EXCEPTION 'FAIL S1_start';
  END IF;

  -- 2b. Attempting second concurrent/active session while first is open MUST fail
  BEGIN
    PERFORM * FROM public.start_session_atomic('10000000-0000-4000-8000-000000000003');
    RAISE EXCEPTION 'FAIL SINGLE_ACTIVE_SESSION';
  EXCEPTION WHEN raise_exception THEN
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
    IF v_msg NOT LIKE '%ACTIVE_SESSION_ALREADY_EXISTS%' THEN
      RAISE EXCEPTION 'FAIL SINGLE_ACTIVE_WRONG_ERR: %', v_msg;
    END IF;
  END;

  -- 2c. Direct SELECT of students.device_fingerprint denied; has_device_bound works
  BEGIN
    PERFORM device_fingerprint FROM public.students LIMIT 1;
    RAISE EXCEPTION 'FAIL RAW_FP_EXPOSED';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;

  SELECT has_device_bound INTO v_bound
  FROM public.students WHERE id = '20000000-0000-4000-8000-000000000001';
  IF v_bound IS NOT TRUE THEN RAISE EXCEPTION 'FAIL HAS_DEVICE_BOUND'; END IF;

  -- 2d. Direct INSERT / UPDATE into public.sessions or public.attendance MUST fail (42501)
  BEGIN
    INSERT INTO public.sessions (course_id, instructor_id)
    VALUES ('10000000-0000-4000-8000-000000000003', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
    RAISE EXCEPTION 'FAIL DIRECT_SESSION_INSERT';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;

  BEGIN
    UPDATE public.sessions SET is_active = FALSE WHERE id = v_sess.id;
    RAISE EXCEPTION 'FAIL DIRECT_SESSION_UPDATE';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;

  BEGIN
    INSERT INTO public.attendance (session_id, course_id, student_id, instructor_id, status)
    VALUES (v_sess.id, '10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'present');
    RAISE EXCEPTION 'FAIL DIRECT_ATTENDANCE_INSERT';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;

  -- 2e. Manual attendance fails for non-enrolled student (S003) & cross-tenant student (S001 of B)
  BEGIN
    PERFORM * FROM public.instructor_record_manual_attendance(
      v_sess.id, '20000000-0000-4000-8000-000000000003', 'test unenrolled', 'manual', NULL
    );
    RAISE EXCEPTION 'FAIL MANUAL_UNENROLLED';
  EXCEPTION WHEN raise_exception THEN
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
    IF v_msg NOT LIKE '%STUDENT_NOT_ENROLLED%' THEN RAISE; END IF;
  END;

  BEGIN
    PERFORM * FROM public.instructor_record_manual_attendance(
      v_sess.id, '20000000-0000-4000-8000-000000000004', 'test cross tenant', 'manual', NULL
    );
    RAISE EXCEPTION 'FAIL MANUAL_CROSS_TENANT';
  EXCEPTION WHEN raise_exception THEN
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
    IF v_msg NOT LIKE '%STUDENT_NOT_OWNED%' THEN RAISE; END IF;
  END;

  -- 2f. Manual attendance succeeds cleanly with provenance + audit log
  SELECT * INTO v_man
  FROM public.instructor_record_manual_attendance(
    v_sess.id, '20000000-0000-4000-8000-000000000001', 'تغيير جهاز الطالب أثناء المحاضرة', 'manual', NULL
  );
  IF v_man.attendance_id IS NULL OR v_man.attendance_source <> 'manual' THEN
    RAISE EXCEPTION 'FAIL MANUAL_SUCCESS';
  END IF;

  -- 2g. Duplicate manual attendance for same student/session rejected cleanly
  BEGIN
    PERFORM * FROM public.instructor_record_manual_attendance(
      v_sess.id, '20000000-0000-4000-8000-000000000001', 'محاولة تكرار يدوية', 'manual', NULL
    );
    RAISE EXCEPTION 'FAIL MANUAL_DUPLICATE';
  EXCEPTION WHEN raise_exception THEN
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
    IF v_msg NOT LIKE '%ALREADY_ATTENDED%' THEN RAISE; END IF;
  END;

  -- 2h. Student with attendance cannot be deleted via hardened delete_instructor_student_safe
  BEGIN
    PERFORM public.delete_instructor_student_safe('20000000-0000-4000-8000-000000000001');
    RAISE EXCEPTION 'FAIL DELETE_ATTENDED_STUDENT';
  EXCEPTION WHEN raise_exception THEN
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
    IF v_msg NOT LIKE '%STUDENT_HAS_ATTENDANCE_HISTORY%' THEN RAISE; END IF;
  END;

  -- 2i. Close session via close_session_atomic, then verify closed session rejects manual attendance
  --     and cannot be closed again or reopened
  PERFORM * FROM public.close_session_atomic(v_sess.id);

  BEGIN
    PERFORM * FROM public.instructor_record_manual_attendance(
      v_sess.id, '20000000-0000-4000-8000-000000000002', 'بعد الإغلاق', 'manual', NULL
    );
    RAISE EXCEPTION 'FAIL MANUAL_ON_CLOSED_SESSION';
  EXCEPTION WHEN raise_exception THEN
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
    IF v_msg NOT LIKE '%SESSION_CLOSED%' THEN RAISE; END IF;
  END;

  -- 2j. After closing session 1, starting a fresh session succeeds cleanly
  SELECT * INTO v_sess
  FROM public.start_session_atomic('10000000-0000-4000-8000-000000000003');
  IF v_sess.id IS NULL THEN RAISE EXCEPTION 'FAIL SECOND_SESSION_AFTER_CLOSE'; END IF;

  -- Persist Instructor A's active session UUID inside transaction state for [R2.3-3] cross-tenant rejection checks
  PERFORM set_config('hadarni.test_session_a', v_sess.id::TEXT, true);
END $$;
RESET ROLE;

-- ----------------------------------------------------------------------------
-- [R2.3-3] Cross-Instructor Manual Attendance & Session Close Rejection (Instructor B)
-- ----------------------------------------------------------------------------
SELECT set_config('request.jwt.claim.sub', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', true),
       set_config('request.jwt.claim.role', 'authenticated', true),
       set_config('request.jwt.claims', '{"sub":"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
DO $$
DECLARE
  v_session_a UUID;
  v_sess_b RECORD;
  v_cnt INT;
  v_msg TEXT;
BEGIN
  -- Cannot read A's audit logs or sessions via RLS
  SELECT COUNT(*) INTO v_cnt FROM public.attendance_audit_logs;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'FAIL AUDIT_LOG_CROSS_TENANT_READ'; END IF;

  -- Retrieve A's live active session UUID without granting B table read access
  v_session_a := NULLIF(pg_catalog.current_setting('hadarni.test_session_a', true), '')::UUID;
  IF v_session_a IS NULL THEN
    RAISE EXCEPTION 'FAIL MISSING_TEST_SESSION_A';
  END IF;

  -- Even with exact active session UUID of Instructor A, B cannot record manual attendance (A student)
  BEGIN
    PERFORM * FROM public.instructor_record_manual_attendance(
      v_session_a,
      '20000000-0000-4000-8000-000000000002',
      'Cross-tenant session hijack attempt',
      'manual',
      NULL
    );
    RAISE EXCEPTION 'FAIL CROSS_TENANT_MANUAL_A_STUDENT';
  EXCEPTION WHEN raise_exception THEN
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
    IF v_msg NOT LIKE '%SESSION_NOT_OWNED%' THEN RAISE; END IF;
  END;

  -- Nor can B record manual attendance into A's session using B's own student
  BEGIN
    PERFORM * FROM public.instructor_record_manual_attendance(
      v_session_a,
      '20000000-0000-4000-8000-000000000004',
      'Cross-tenant session + own student attempt',
      'manual',
      NULL
    );
    RAISE EXCEPTION 'FAIL CROSS_TENANT_MANUAL_B_STUDENT';
  EXCEPTION WHEN raise_exception THEN
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
    IF v_msg NOT LIKE '%SESSION_NOT_OWNED%' THEN RAISE; END IF;
  END;

  -- Nor can B close A's active session via close_session_atomic
  BEGIN
    PERFORM * FROM public.close_session_atomic(v_session_a);
    RAISE EXCEPTION 'FAIL CROSS_TENANT_CLOSE_SESSION';
  EXCEPTION WHEN raise_exception THEN
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
    IF v_msg NOT LIKE '%SESSION_NOT_OWNED%' THEN RAISE; END IF;
  END;

  -- Inside B's own active session, B cannot manually record Instructor A's student
  SELECT * INTO v_sess_b
  FROM public.start_session_atomic('10000000-0000-4000-8000-000000000002');
  BEGIN
    PERFORM * FROM public.instructor_record_manual_attendance(
      v_sess_b.id,
      '20000000-0000-4000-8000-000000000001',
      'Cross-tenant student probe',
      'manual',
      NULL
    );
    RAISE EXCEPTION 'FAIL CROSS_TENANT_STUDENT_IN_OWN_SESSION';
  EXCEPTION WHEN raise_exception THEN
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
    IF v_msg NOT LIKE '%STUDENT_NOT_OWNED%' THEN RAISE; END IF;
  END;
  PERFORM * FROM public.close_session_atomic(v_sess_b.id);
END $$;
RESET ROLE;

-- ----------------------------------------------------------------------------
-- [R2.3-4] Verify Electronic Attendance Still Works via Hardened finalize RPC +
--          Direct Write Forbidden for `anon`
-- ----------------------------------------------------------------------------
SELECT set_config('request.jwt.claim.sub', '', true),
       set_config('request.jwt.claim.role', 'anon', true),
       set_config('request.jwt.claims', '{"role":"anon"}', true);
SET LOCAL ROLE anon;
DO $$
BEGIN
  BEGIN
    INSERT INTO public.attendance (session_id, course_id, student_id, instructor_id, status)
    VALUES (gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), 'present');
    RAISE EXCEPTION 'FAIL ANON_INSERT_ATT';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;

  BEGIN
    PERFORM * FROM public.instructor_record_manual_attendance(
      gen_random_uuid(), gen_random_uuid(), 'student self forgery', 'manual', NULL
    );
    RAISE EXCEPTION 'FAIL ANON_MANUAL_RPC';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;

SELECT set_config('request.jwt.claim.sub', '', true),
       set_config('request.jwt.claim.role', 'service_role', true),
       set_config('request.jwt.claims', '{"role":"service_role"}', true);
SET LOCAL ROLE service_role;
DO $$
DECLARE
  v_sess_a_id UUID;
  v_ch_id UUID;
  v_outcome TEXT;
  v_audit_cnt INT;
  v_src TEXT;
BEGIN
  SELECT id INTO v_sess_a_id
  FROM public.sessions
  WHERE instructor_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
    AND is_active = TRUE
  LIMIT 1;

  -- Enroll S002 in Course A2 so electronic flow runs cleanly on active session
  INSERT INTO public.course_enrollments (course_id, student_id, instructor_id)
  VALUES ('10000000-0000-4000-8000-000000000003', '20000000-0000-4000-8000-000000000002', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')
  ON CONFLICT DO NOTHING;

  SELECT public.create_attendance_challenge_atomic(
    v_sess_a_id,
    '20000000-0000-4000-8000-000000000002',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    3000,
    2000,
    'r23_qr_hash_electronic',
    NOW() + INTERVAL '40 seconds'
  ) INTO v_ch_id;

  PERFORM * FROM public.consume_attendance_challenge(
    v_ch_id,
    v_sess_a_id,
    '20000000-0000-4000-8000-000000000002'
  );

  SELECT public.finalize_student_attendance_atomic(
    v_sess_a_id,
    '20000000-0000-4000-8000-000000000002',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    v_ch_id,
    'electronic_fp_2',
    12
  ) INTO v_outcome;

  IF v_outcome <> 'RECORDED' THEN
    RAISE EXCEPTION 'FAIL ELECTRONIC_FINALIZE: got %', v_outcome;
  END IF;

  SELECT attendance_source INTO v_src
  FROM public.attendance
  WHERE session_id = v_sess_a_id
    AND student_id = '20000000-0000-4000-8000-000000000002';
  IF v_src <> 'electronic' THEN
    RAISE EXCEPTION 'FAIL ELECTRONIC_SOURCE: got %', v_src;
  END IF;

  SELECT COUNT(*) INTO v_audit_cnt
  FROM public.attendance_audit_logs
  WHERE instructor_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  IF v_audit_cnt <> 1 THEN
    RAISE EXCEPTION 'FAIL AUDIT_COUNT: expected 1 manual log, got %', v_audit_cnt;
  END IF;
END $$;
RESET ROLE;

ROLLBACK;
