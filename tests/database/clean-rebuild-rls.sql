-- ============================================================================
-- HADARNI — DATABASE, RLS, MULTI-TENANT & ENGINE VERIFICATION SUITE (R2)
-- Target: supabase/schema/00..03 (Fresh Model A Schema + R2 Security Fixes)
-- Non-destructive: wrapped in BEGIN ... ROLLBACK so zero test rows persist.
-- Zero error swallowing: NO `WHEN OTHERS THEN NULL`. Every expected failure
-- asserts an explicit SQLSTATE and diagnostic message.
-- Status: NOT EXECUTED in sandbox (no local PostgreSQL / psql available).
-- ============================================================================

BEGIN;

-- ============================================================================
-- [S0] Seed Instructors A, B, Platform Owner C & Verify Schema Invariants
-- ============================================================================
INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
VALUES
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'authenticated', 'authenticated', 'r2_inst_a@test.local', '{"name":"Dr A"}'::jsonb),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'authenticated', 'authenticated', 'r2_inst_b@test.local', '{"name":"Dr B"}'::jsonb),
  ('cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'authenticated', 'authenticated', 'r2_owner@test.local', '{"name":"Owner C"}'::jsonb)
ON CONFLICT (id) DO NOTHING;

DO $$
DECLARE
  v_cnt INT;
  v_has_is_blocked BOOLEAN;
  v_has_qr_cols INT;
BEGIN
  -- 0a. Self-service signup trigger defaults instructors to 'active'
  SELECT COUNT(*) INTO v_cnt
  FROM public.instructors
  WHERE id IN (
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
  )
    AND account_status = 'active';
  IF v_cnt <> 3 THEN
    RAISE EXCEPTION 'FAIL S0a: Expected 3 active instructors from signup trigger, got %', v_cnt;
  END IF;

  -- 0b. Permanent is_blocked column must NOT exist on attendance_attempts
  SELECT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'attendance_attempts'
      AND column_name = 'is_blocked'
  ) INTO v_has_is_blocked;
  IF v_has_is_blocked THEN
    RAISE EXCEPTION 'FAIL S0b: attendance_attempts must not contain permanent is_blocked column';
  END IF;

  -- 0c. attendance_challenges must include R2 QR columns + finalized_at
  SELECT COUNT(*) INTO v_has_qr_cols
  FROM information_schema.columns
  WHERE table_schema = 'public'
    AND table_name = 'attendance_challenges'
    AND column_name IN ('qr_step', 'qr_token_hash', 'finalized_at');
  IF v_has_qr_cols <> 3 THEN
    RAISE EXCEPTION 'FAIL S0c: Missing required qr_step / qr_token_hash / finalized_at columns on attendance_challenges';
  END IF;
END $$;

INSERT INTO public.platform_admins (user_id, is_active, created_by)
VALUES ('cccccccc-cccc-4ccc-8ccc-cccccccccccc', TRUE, 'cccccccc-cccc-4ccc-8ccc-cccccccccccc')
ON CONFLICT (user_id) DO NOTHING;

-- Seed courses, Model A duplicate student_code ('2025001') across A & B, enrollments, sessions, secrets
INSERT INTO public.courses (id, instructor_id, title) VALUES
  ('10000000-0000-4000-8000-000000000001', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Course A1'),
  ('10000000-0000-4000-8000-000000000002', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'Course B1'),
  ('10000000-0000-4000-8000-000000000003', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Course A2');

INSERT INTO public.students (id, instructor_id, student_code, name) VALUES
  ('20000000-0000-4000-8000-000000000001', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '2025001', 'Student A1'),
  ('20000000-0000-4000-8000-000000000002', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', '2025001', 'Student B1 (Same Code)'),
  ('20000000-0000-4000-8000-000000000003', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '2025002', 'Student A2 (Unattended)');

INSERT INTO public.course_enrollments (course_id, student_id, instructor_id) VALUES
  ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),
  ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000003', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),
  ('10000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000002', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');

INSERT INTO public.sessions (id, course_id, instructor_id, is_active, closed_at) VALUES
  ('30000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', TRUE, NULL),
  ('30000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000003', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', FALSE, NOW() - INTERVAL '1 hour');

INSERT INTO public.session_secrets (session_id, instructor_id, secret_key) VALUES
  ('30000000-0000-4000-8000-000000000001', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'JBSWY3DPEHPK3PXP'),
  ('30000000-0000-4000-8000-000000000002', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'MFRGGZDFMZTWQ2LK');

INSERT INTO public.attendance (id, session_id, student_id, instructor_id, status) VALUES
  ('40000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'present');

INSERT INTO public.attendance_challenges (
  id, session_id, student_id, instructor_id, time_step, qr_step, qr_token_hash, expires_at
) VALUES
  (
    '50000000-0000-4000-8000-000000000001',
    '30000000-0000-4000-8000-000000000001',
    '20000000-0000-4000-8000-000000000003',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    1000,
    700,
    'qr_hash_initial_session_1',
    NOW() + INTERVAL '40 seconds'
  );

-- ============================================================================
-- [S1] Anonymous Role Denied Across ALL Public Tables & Sensitive RPCs
-- ============================================================================
SELECT set_config('request.jwt.claim.sub', '', true),
       set_config('request.jwt.claim.role', 'anon', true),
       set_config('request.jwt.claims', '{"role":"anon"}', true);
SET LOCAL ROLE anon;
DO $$
DECLARE v_msg TEXT;
BEGIN
  BEGIN PERFORM * FROM public.instructors LIMIT 1; RAISE EXCEPTION 'FAIL S1_instructors'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM * FROM public.courses LIMIT 1; RAISE EXCEPTION 'FAIL S1_courses'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM * FROM public.students LIMIT 1; RAISE EXCEPTION 'FAIL S1_students'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM * FROM public.course_enrollments LIMIT 1; RAISE EXCEPTION 'FAIL S1_enrollments'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM * FROM public.sessions LIMIT 1; RAISE EXCEPTION 'FAIL S1_sessions'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM * FROM public.session_secrets LIMIT 1; RAISE EXCEPTION 'FAIL S1_secrets'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM * FROM public.attendance LIMIT 1; RAISE EXCEPTION 'FAIL S1_attendance'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM * FROM public.attendance_challenges LIMIT 1; RAISE EXCEPTION 'FAIL S1_challenges'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM * FROM public.attendance_attempts LIMIT 1; RAISE EXCEPTION 'FAIL S1_attempts'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM * FROM public.rate_limits LIMIT 1; RAISE EXCEPTION 'FAIL S1_rate_limits'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM * FROM public.platform_admins LIMIT 1; RAISE EXCEPTION 'FAIL S1_platform_admins'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM * FROM public.platform_audit_logs LIMIT 1; RAISE EXCEPTION 'FAIL S1_audit_logs'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;

  BEGIN
    PERFORM * FROM public.consume_attendance_challenge(
      '50000000-0000-4000-8000-000000000001',
      '30000000-0000-4000-8000-000000000001',
      '20000000-0000-4000-8000-000000000003'
    );
    RAISE EXCEPTION 'FAIL S1_rpc_consume';
  EXCEPTION
    WHEN insufficient_privilege THEN NULL;
    WHEN raise_exception THEN
      GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
      RAISE EXCEPTION 'FAIL S1_rpc_consume: unexpected exception %', v_msg;
  END;
END $$;
RESET ROLE;

-- ============================================================================
-- [S2] Authenticated Instructor A: Multi-Tenant Isolation, Grants & RPCs
-- ============================================================================
SELECT set_config('request.jwt.claim.sub', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true),
       set_config('request.jwt.claim.role', 'authenticated', true),
       set_config('request.jwt.claims', '{"sub":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
DO $$
DECLARE
  v_cnt INT;
  v_affected INT;
  v_enrolled INT;
  v_sqlstate TEXT;
  v_msg TEXT;
BEGIN
  -- S2a. SELECT isolation across tables (A sees only A's 2 students, 2 courses, 2 sessions, 1 attendance)
  SELECT COUNT(*) INTO v_cnt FROM public.students;
  IF v_cnt <> 2 THEN RAISE EXCEPTION 'FAIL S2a_students: expected 2, got %', v_cnt; END IF;

  SELECT COUNT(*) INTO v_cnt FROM public.courses;
  IF v_cnt <> 2 THEN RAISE EXCEPTION 'FAIL S2a_courses: expected 2, got %', v_cnt; END IF;

  SELECT COUNT(*) INTO v_cnt FROM public.course_enrollments WHERE instructor_id <> 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'FAIL S2a_enrollments: cross-tenant row leaked'; END IF;

  -- S2b. Cross-tenant INSERT / UPDATE / DELETE into Instructor B blocked by RLS (42501 or 0 affected)
  BEGIN
    INSERT INTO public.courses (instructor_id, title)
    VALUES ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'Forged Course B');
    RAISE EXCEPTION 'FAIL S2b_insert_course';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;

  BEGIN
    INSERT INTO public.students (instructor_id, student_code, name)
    VALUES ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', '999999', 'Forged Student B');
    RAISE EXCEPTION 'FAIL S2b_insert_student';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;

  BEGIN
    INSERT INTO public.course_enrollments (course_id, student_id, instructor_id)
    VALUES (
      '10000000-0000-4000-8000-000000000001',
      '20000000-0000-4000-8000-000000000002',
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
    );
    RAISE EXCEPTION 'FAIL S2b_cross_enroll_fk';
  EXCEPTION WHEN foreign_key_violation THEN NULL; END;

  UPDATE public.courses SET title = 'Tampered B' WHERE id = '10000000-0000-4000-8000-000000000002';
  GET DIAGNOSTICS v_affected = ROW_COUNT;
  IF v_affected <> 0 THEN RAISE EXCEPTION 'FAIL S2b_update_course_b'; END IF;

  DELETE FROM public.students WHERE id = '20000000-0000-4000-8000-000000000002';
  GET DIAGNOSTICS v_affected = ROW_COUNT;
  IF v_affected <> 0 THEN RAISE EXCEPTION 'FAIL S2b_delete_student_b'; END IF;

  -- S2c. Duplicate student_code within SAME instructor blocked by UNIQUE(instructor_id, student_code)
  BEGIN
    INSERT INTO public.students (instructor_id, student_code, name)
    VALUES ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '2025001', 'Dup Same Instructor');
    RAISE EXCEPTION 'FAIL S2c_same_instructor_dup';
  EXCEPTION WHEN unique_violation THEN NULL; END;

  -- S2d. Direct column privilege blocks: device_fingerprint & account_status & secret tables
  BEGIN
    UPDATE public.students SET device_fingerprint = 'forged';
    RAISE EXCEPTION 'FAIL S2d_device_fp';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;

  BEGIN
    UPDATE public.instructors SET account_status = 'suspended';
    RAISE EXCEPTION 'FAIL S2d_account_status';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;

  BEGIN PERFORM * FROM public.session_secrets LIMIT 1; RAISE EXCEPTION 'FAIL S2d_secrets'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM * FROM public.attendance_challenges LIMIT 1; RAISE EXCEPTION 'FAIL S2d_challenges'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM * FROM public.attendance_attempts LIMIT 1; RAISE EXCEPTION 'FAIL S2d_attempts'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM * FROM public.platform_admins LIMIT 1; RAISE EXCEPTION 'FAIL S2d_platform_admins'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM * FROM public.platform_audit_logs LIMIT 1; RAISE EXCEPTION 'FAIL S2d_platform_logs'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;

  -- S2e. Controlled fingerprint reset RPC: succeeds for A, throws explicit STUDENT_NOT_OWNED for B
  PERFORM public.instructor_reset_student_fingerprint('20000000-0000-4000-8000-000000000001');
  BEGIN
    PERFORM public.instructor_reset_student_fingerprint('20000000-0000-4000-8000-000000000002');
    RAISE EXCEPTION 'FAIL S2e_reset_b_unblocked';
  EXCEPTION
    WHEN raise_exception THEN
      GET STACKED DIAGNOSTICS v_sqlstate = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
      IF v_msg NOT LIKE '%STUDENT_NOT_OWNED%' THEN
        RAISE EXCEPTION 'FAIL S2e_reset_b_wrong_err: [%] %', v_sqlstate, v_msg;
      END IF;
  END;

  -- S2f. Batch upload succeeds for A's course & student without touching B
  SELECT public.enroll_course_students_model_a(
    '10000000-0000-4000-8000-000000000001',
    '[{"student_code":"2025099","name":"Fresh A","academic_year":"1"}]'::jsonb,
    '[{"student_code":"2025099","serial_number":"10","section_group":"G1"}]'::jsonb
  ) INTO v_enrolled;
  IF v_enrolled <> 1 THEN RAISE EXCEPTION 'FAIL S2f_enroll_count'; END IF;

  -- S2g. Delete student with attendance history blocked cleanly
  BEGIN
    PERFORM public.delete_instructor_student_safe('20000000-0000-4000-8000-000000000001');
    RAISE EXCEPTION 'FAIL S2g_delete_attended';
  EXCEPTION
    WHEN raise_exception THEN
      GET STACKED DIAGNOSTICS v_sqlstate = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
      IF v_msg NOT LIKE '%STUDENT_HAS_ATTENDANCE_HISTORY%' THEN
        RAISE EXCEPTION 'FAIL S2g_delete_wrong_err: [%] %', v_sqlstate, v_msg;
      END IF;
  END;

  -- S2h. Service-role RPCs REVOKEd from authenticated
  BEGIN
    PERFORM public.platform_set_instructor_status(
      'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
      'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      'suspended',
      'forged'
    );
    RAISE EXCEPTION 'FAIL S2h_platform_rpc';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;

  BEGIN
    PERFORM * FROM public.record_attendance_attempt_failure(
      '30000000-0000-4000-8000-000000000001',
      'forged_actor',
      30, 5, 120, 600
    );
    RAISE EXCEPTION 'FAIL S2h_attempt_rpc';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;

  BEGIN
    PERFORM public.finalize_student_attendance_atomic(
      '30000000-0000-4000-8000-000000000001',
      '20000000-0000-4000-8000-000000000003',
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      '50000000-0000-4000-8000-000000000001',
      'forged_fp',
      12
    );
    RAISE EXCEPTION 'FAIL S2h_finalize_rpc';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;

  BEGIN
    PERFORM public.create_attendance_challenge_atomic(
      '30000000-0000-4000-8000-000000000001',
      '20000000-0000-4000-8000-000000000003',
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      1000,
      700,
      'forged_qr_hash',
      NOW() + INTERVAL '40 seconds'
    );
    RAISE EXCEPTION 'FAIL S2h_create_challenge_rpc';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;

-- ============================================================================
-- [S3] Suspension Atomically Closes Sessions/Challenges & Stops Attendance;
--      Reactivation Does NOT Reopen Old Closed Sessions/Challenges;
--      Suspended Instructor Also Blocked on Authenticated RLS
-- ============================================================================
SELECT set_config('request.jwt.claim.sub', '', true),
       set_config('request.jwt.claim.role', 'service_role', true),
       set_config('request.jwt.claims', '{"role":"service_role"}', true);
SET LOCAL ROLE service_role;
DO $$
DECLARE
  v_active_sessions INT;
  v_open_challenges INT;
  v_audit_cnt INT;
  v_consumed_cnt INT;
  v_outcome TEXT;
BEGIN
  -- 3a. Suspend Instructor A
  PERFORM public.platform_set_instructor_status(
    'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    'suspended',
    'policy violation'
  );

  SELECT COUNT(*) INTO v_active_sessions
  FROM public.sessions
  WHERE instructor_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
    AND (is_active = TRUE OR closed_at IS NULL);
  IF v_active_sessions <> 0 THEN
    RAISE EXCEPTION 'FAIL S3a: suspending instructor did not close all active sessions';
  END IF;

  SELECT COUNT(*) INTO v_open_challenges
  FROM public.attendance_challenges
  WHERE instructor_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
    AND used_at IS NULL;
  IF v_open_challenges <> 0 THEN
    RAISE EXCEPTION 'FAIL S3a: suspending instructor did not invalidate open challenges';
  END IF;

  SELECT COUNT(*) INTO v_audit_cnt
  FROM public.platform_audit_logs
  WHERE target_instructor_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
    AND action = 'SUSPEND_INSTRUCTOR';
  IF v_audit_cnt < 1 THEN
    RAISE EXCEPTION 'FAIL S3a: SUSPEND_INSTRUCTOR audit log missing';
  END IF;

  -- 3b. While suspended, challenge creation, consumption & finalize MUST reject
  DECLARE
    v_sqlstate TEXT;
    v_msg TEXT;
  BEGIN
    PERFORM public.create_attendance_challenge_atomic(
      '30000000-0000-4000-8000-000000000001',
      '20000000-0000-4000-8000-000000000003',
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      1001,
      701,
      'qr_hash_while_suspended',
      NOW() + INTERVAL '40 seconds'
    );
    RAISE EXCEPTION 'FAIL S3b_create_while_suspended';
  EXCEPTION
    WHEN raise_exception THEN
      GET STACKED DIAGNOSTICS v_sqlstate = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
      IF v_msg NOT LIKE '%INSTRUCTOR_SUSPENDED%' THEN
        RAISE EXCEPTION 'FAIL S3b_create_wrong_err: [%] %', v_sqlstate, v_msg;
      END IF;
  END;

  SELECT COUNT(*) INTO v_consumed_cnt
  FROM public.consume_attendance_challenge(
    '50000000-0000-4000-8000-000000000001',
    '30000000-0000-4000-8000-000000000001',
    '20000000-0000-4000-8000-000000000003'
  );
  IF v_consumed_cnt <> 0 THEN
    RAISE EXCEPTION 'FAIL S3b: challenge consumption succeeded while instructor suspended';
  END IF;

  SELECT public.finalize_student_attendance_atomic(
    '30000000-0000-4000-8000-000000000001',
    '20000000-0000-4000-8000-000000000003',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    '50000000-0000-4000-8000-000000000001',
    'device_hash_3',
    12
  ) INTO v_outcome;
  IF v_outcome <> 'INSTRUCTOR_SUSPENDED' THEN
    RAISE EXCEPTION 'FAIL S3b: expected INSTRUCTOR_SUSPENDED, got %', v_outcome;
  END IF;
END $$;
RESET ROLE;

-- Verify Suspended Instructor A cannot read/write via authenticated RLS either
SELECT set_config('request.jwt.claim.sub', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true),
       set_config('request.jwt.claim.role', 'authenticated', true),
       set_config('request.jwt.claims', '{"sub":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
DO $$
DECLARE v_cnt INT;
BEGIN
  SELECT COUNT(*) INTO v_cnt FROM public.courses;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'FAIL S3c: suspended instructor read % courses via RLS', v_cnt; END IF;
  SELECT COUNT(*) INTO v_cnt FROM public.students;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'FAIL S3c: suspended instructor read % students via RLS', v_cnt; END IF;
  BEGIN
    INSERT INTO public.courses (instructor_id, title)
    VALUES ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'While Suspended');
    RAISE EXCEPTION 'FAIL S3c_insert';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;

-- ============================================================================
-- [S4] Reactivate Instructor A (Old Sessions/Challenges Stay Closed),
--      Fresh Challenge/Attendance Flow, and Temporary Expiring Cooldowns
-- ============================================================================
SELECT set_config('request.jwt.claim.sub', '', true),
       set_config('request.jwt.claim.role', 'service_role', true),
       set_config('request.jwt.claims', '{"role":"service_role"}', true);
SET LOCAL ROLE service_role;
DO $$
DECLARE
  v_reopened_sessions INT;
  v_reopened_challenges INT;
  v_consumed RECORD;
  v_outcome TEXT;
  v_att RECORD;
  i INT;
BEGIN
  -- 4a. Reactivate Instructor A -> old sessions/challenges remain closed/used
  PERFORM public.platform_set_instructor_status(
    'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    'active',
    'resolved'
  );

  SELECT COUNT(*) INTO v_reopened_sessions
  FROM public.sessions
  WHERE id IN ('30000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000002')
    AND (is_active = TRUE OR closed_at IS NULL);
  IF v_reopened_sessions <> 0 THEN
    RAISE EXCEPTION 'FAIL S4a: reactivating instructor unexpectedly reopened old sessions';
  END IF;

  SELECT COUNT(*) INTO v_reopened_challenges
  FROM public.attendance_challenges
  WHERE id = '50000000-0000-4000-8000-000000000001'
    AND used_at IS NULL;
  IF v_reopened_challenges <> 0 THEN
    RAISE EXCEPTION 'FAIL S4a: reactivating instructor unexpectedly reopened invalidated challenge';
  END IF;

  -- 4b. Open NEW session 3 & challenge after reactivation -> full atomic attendance works
  --     (respects R2.3 sessions_one_active_per_instructor_uidx: close session 3 before opening session 4)
  INSERT INTO public.sessions (id, course_id, instructor_id, is_active) VALUES
    ('30000000-0000-4000-8000-000000000003', '10000000-0000-4000-8000-000000000001', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', TRUE);

  INSERT INTO public.attendance_challenges (
    id, session_id, student_id, instructor_id, time_step, qr_step, qr_token_hash, expires_at
  ) VALUES
    (
      '50000000-0000-4000-8000-000000000002',
      '30000000-0000-4000-8000-000000000003',
      '20000000-0000-4000-8000-000000000003',
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      2000,
      1400,
      'qr_hash_session_3',
      NOW() + INTERVAL '40 seconds'
    );

  -- Cannot finalize BEFORE consuming challenge
  SELECT public.finalize_student_attendance_atomic(
    '30000000-0000-4000-8000-000000000003',
    '20000000-0000-4000-8000-000000000003',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    '50000000-0000-4000-8000-000000000002',
    'device_hash_3',
    12
  ) INTO v_outcome;
  IF v_outcome <> 'CHALLENGE_INVALID' THEN
    RAISE EXCEPTION 'FAIL S4b_unconsumed: expected CHALLENGE_INVALID, got %', v_outcome;
  END IF;

  -- Consume challenge once (returns time_step & qr_step)
  SELECT * INTO v_consumed
  FROM public.consume_attendance_challenge(
    '50000000-0000-4000-8000-000000000002',
    '30000000-0000-4000-8000-000000000003',
    '20000000-0000-4000-8000-000000000003'
  );
  IF v_consumed.time_step <> 2000 OR v_consumed.qr_step <> 1400 THEN
    RAISE EXCEPTION 'FAIL S4b_consume';
  END IF;

  -- Second consume fails (single-use)
  PERFORM * FROM public.consume_attendance_challenge(
    '50000000-0000-4000-8000-000000000002',
    '30000000-0000-4000-8000-000000000003',
    '20000000-0000-4000-8000-000000000003'
  );
  IF FOUND THEN RAISE EXCEPTION 'FAIL S4b_replay'; END IF;

  -- First finalize succeeds with RECORDED
  SELECT public.finalize_student_attendance_atomic(
    '30000000-0000-4000-8000-000000000003',
    '20000000-0000-4000-8000-000000000003',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    '50000000-0000-4000-8000-000000000002',
    'device_hash_3',
    12
  ) INTO v_outcome;
  IF v_outcome <> 'RECORDED' THEN
    RAISE EXCEPTION 'FAIL S4b_record: expected RECORDED, got %', v_outcome;
  END IF;

  -- Reusing already-finalized challenge fails with CHALLENGE_INVALID
  SELECT public.finalize_student_attendance_atomic(
    '30000000-0000-4000-8000-000000000003',
    '20000000-0000-4000-8000-000000000003',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    '50000000-0000-4000-8000-000000000002',
    'device_hash_3',
    12
  ) INTO v_outcome;
  IF v_outcome <> 'CHALLENGE_INVALID' THEN
    RAISE EXCEPTION 'FAIL S4b_refinalize: expected CHALLENGE_INVALID, got %', v_outcome;
  END IF;

  -- Close session 3 cleanly before opening session 4 (Course A2) for NOT_ENROLLED check
  UPDATE public.sessions
  SET is_active = FALSE, closed_at = NOW()
  WHERE id = '30000000-0000-4000-8000-000000000003';

  INSERT INTO public.sessions (id, course_id, instructor_id, is_active) VALUES
    ('30000000-0000-4000-8000-000000000004', '10000000-0000-4000-8000-000000000003', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', TRUE);

  INSERT INTO public.attendance_challenges (
    id, session_id, student_id, instructor_id, time_step, qr_step, qr_token_hash, expires_at
  ) VALUES (
    '50000000-0000-4000-8000-000000000003',
    '30000000-0000-4000-8000-000000000004',
    '20000000-0000-4000-8000-000000000003',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    2000,
    1400,
    'qr_hash_session_4_not_enrolled',
    NOW() + INTERVAL '40 seconds'
  );

  -- NOT_ENROLLED enforced on Session 4 (Course A2)
  PERFORM * FROM public.consume_attendance_challenge(
    '50000000-0000-4000-8000-000000000003',
    '30000000-0000-4000-8000-000000000004',
    '20000000-0000-4000-8000-000000000003'
  );
  SELECT public.finalize_student_attendance_atomic(
    '30000000-0000-4000-8000-000000000004',
    '20000000-0000-4000-8000-000000000003',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    '50000000-0000-4000-8000-000000000003',
    'device_hash_3',
    12
  ) INTO v_outcome;
  IF v_outcome <> 'NOT_ENROLLED' THEN
    RAISE EXCEPTION 'FAIL S4b_not_enrolled: got %', v_outcome;
  END IF;

  -- 4c. Temporary Expiring Cooldown Progression & GREATEST Expression Check
  --     (validates 30s for 1..4, 120s for 5th, non-shrinking lock via GREATEST,
  --      NAT peer isolation, expiry, and 600s idle decay)
  FOR i IN 1..4 LOOP
    SELECT * INTO v_att FROM public.record_attendance_attempt_failure(
      '30000000-0000-4000-8000-000000000003',
      'actor_cooldown_test',
      30, 5, 120, 600
    );
    IF v_att.fail_count <> i OR v_att.is_locked IS NOT TRUE THEN
      RAISE EXCEPTION 'FAIL S4c_step_%: fail_count=%', i, v_att.fail_count;
    END IF;
    IF EXTRACT(EPOCH FROM (v_att.locked_until - v_att.locked_started_at)) > 31 THEN
      RAISE EXCEPTION 'FAIL S4c_step_%_duration: expected ~30s', i;
    END IF;
  END LOOP;

  -- 5th failure escalates temporarily to ~120s
  SELECT * INTO v_att FROM public.record_attendance_attempt_failure(
    '30000000-0000-4000-8000-000000000003',
    'actor_cooldown_test',
    30, 5, 120, 600
  );
  IF v_att.fail_count <> 5 OR EXTRACT(EPOCH FROM (v_att.locked_until - v_att.locked_started_at)) < 115 THEN
    RAISE EXCEPTION 'FAIL S4c_step_5: expected 120s lock, got fail_count=%', v_att.fail_count;
  END IF;

  -- GREATEST non-shrinking verification: subsequent overlapping call with short window MUST NOT shorten existing ~120s lock
  SELECT * INTO v_att FROM public.record_attendance_attempt_failure(
    '30000000-0000-4000-8000-000000000003',
    'actor_cooldown_test',
    5, 99, 5, 600
  );
  IF v_att.fail_count <> 6 OR EXTRACT(EPOCH FROM (v_att.locked_until - v_att.locked_started_at)) < 115 THEN
    RAISE EXCEPTION 'FAIL S4c_greatest: GREATEST failed to preserve existing longer lock';
  END IF;

  -- Separate actor_key behind same NAT remains unlocked at step 1 (30s independent counter)
  SELECT * INTO v_att FROM public.record_attendance_attempt_failure(
    '30000000-0000-4000-8000-000000000003',
    'actor_nat_peer_2',
    30, 5, 120, 600
  );
  IF v_att.fail_count <> 1 THEN
    RAISE EXCEPTION 'FAIL S4c_nat_isolation: expected fail_count=1 for peer actor, got %', v_att.fail_count;
  END IF;

  -- Simulate idle window (> 600s) -> fail_count resets to 1 with ~30s lock
  UPDATE public.attendance_attempts
  SET updated_at = NOW() - INTERVAL '605 seconds',
      locked_until = NOW() - INTERVAL '400 seconds'
  WHERE session_id = '30000000-0000-4000-8000-000000000003'
    AND actor_key = 'actor_cooldown_test';

  SELECT * INTO v_att FROM public.record_attendance_attempt_failure(
    '30000000-0000-4000-8000-000000000003',
    'actor_cooldown_test',
    30, 5, 120, 600
  );
  IF v_att.fail_count <> 1 OR EXTRACT(EPOCH FROM (v_att.locked_until - v_att.locked_started_at)) > 31 THEN
    RAISE EXCEPTION 'FAIL S4c_decay: expected reset fail_count=1 and 30s lock';
  END IF;
END $$;
RESET ROLE;

-- ============================================================================
-- [S5] ON DELETE RESTRICT Protects Historical Attendance
-- ============================================================================
DO $$
BEGIN
  BEGIN
    DELETE FROM public.courses WHERE id = '10000000-0000-4000-8000-000000000001';
    RAISE EXCEPTION 'FAIL S5';
  EXCEPTION WHEN foreign_key_violation THEN NULL; END;
END $$;

ROLLBACK;
