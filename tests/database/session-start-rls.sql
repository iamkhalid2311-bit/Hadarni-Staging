-- ============================================================================
-- HADARNI — R2.2 SESSION CREATION ATOMICITY & SECURITY SUITE (S1, S2, S3, S6)
-- Target: public.start_session_atomic(UUID)
-- Non-destructive: wrapped in BEGIN ... ROLLBACK; zero WHEN OTHERS THEN NULL.
-- Status: NOT RUN in sandbox (no local PostgreSQL / psql available).
-- ============================================================================

BEGIN;

-- Setup Instructor A (Active), Instructor B (Active), Instructor S (Suspended), Platform Owner O
INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
VALUES
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'authenticated', 'authenticated', 's_inst_a@test.local', '{"name":"Dr A"}'::jsonb),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'authenticated', 'authenticated', 's_inst_b@test.local', '{"name":"Dr B"}'::jsonb),
  ('dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'authenticated', 'authenticated', 's_inst_s@test.local', '{"name":"Dr Susp"}'::jsonb),
  ('cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'authenticated', 'authenticated', 's_owner@test.local', '{"name":"Owner O"}'::jsonb)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.platform_admins (user_id, is_active, created_by)
VALUES ('cccccccc-cccc-4ccc-8ccc-cccccccccccc', TRUE, 'cccccccc-cccc-4ccc-8ccc-cccccccccccc')
ON CONFLICT (user_id) DO NOTHING;

INSERT INTO public.courses (id, instructor_id, title) VALUES
  ('11111111-1111-4111-8111-111111111111', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Course A'),
  ('22222222-2222-4222-8222-222222222222', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'Course B'),
  ('33333333-3333-4333-8333-333333333333', 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'Course Susp');

-- Suspend Instructor S cleanly via platform_set_instructor_status
SELECT set_config('request.jwt.claim.sub', '', true),
       set_config('request.jwt.claim.role', 'service_role', true),
       set_config('request.jwt.claims', '{"role":"service_role"}', true);
SET LOCAL ROLE service_role;
SELECT public.platform_set_instructor_status(
  'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
  'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
  'suspended',
  'S2 pre-condition'
);
RESET ROLE;

-- ============================================================================
-- Verify Privilege Matrix on start_session_atomic(UUID)
-- ============================================================================
DO $$
DECLARE v_public_exec BOOLEAN;
BEGIN
  SELECT (
    p.proacl IS NULL
    OR EXISTS (
      SELECT 1
      FROM pg_catalog.aclexplode(p.proacl) a
      WHERE a.grantee = 0::oid
        AND a.privilege_type = 'EXECUTE'
    )
  ) INTO v_public_exec
  FROM pg_catalog.pg_proc p
  WHERE p.oid = 'public.start_session_atomic(uuid)'::regprocedure;

  IF v_public_exec THEN
    RAISE EXCEPTION 'FAIL P0a: PUBLIC must not retain EXECUTE on start_session_atomic';
  END IF;
  IF EXISTS (
    SELECT 1 FROM information_schema.routine_privileges
    WHERE specific_schema = 'public'
      AND routine_name = 'start_session_atomic'
      AND grantee = 'PUBLIC'
  ) THEN
    RAISE EXCEPTION 'FAIL P0a_infoschema: PUBLIC listed in routine_privileges for start_session_atomic';
  END IF;
  IF pg_catalog.has_function_privilege('anon', 'public.start_session_atomic(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'FAIL P0b: anon must not execute start_session_atomic';
  END IF;
  IF NOT pg_catalog.has_function_privilege('authenticated', 'public.start_session_atomic(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'FAIL P0c: authenticated must execute start_session_atomic';
  END IF;
END $$;

-- ============================================================================
-- [S1] Active Instructor Starts Owned Course Session Atomically
-- [S3] Cross-Instructor Course Attempt Rejected Atomically
-- ============================================================================
SELECT set_config('request.jwt.claim.sub', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true),
       set_config('request.jwt.claim.role', 'authenticated', true),
       set_config('request.jwt.claims', '{"sub":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
DO $$
DECLARE
  v_sess RECORD;
  v_sqlstate TEXT;
  v_msg TEXT;
BEGIN
  -- S1: Start session on owned course
  SELECT * INTO v_sess
  FROM public.start_session_atomic('11111111-1111-4111-8111-111111111111');

  IF v_sess.id IS NULL OR v_sess.is_active IS NOT TRUE THEN
    RAISE EXCEPTION 'FAIL S1: expected active session row';
  END IF;

  -- Direct read of session_secrets MUST still be blocked for authenticated
  BEGIN
    PERFORM * FROM public.session_secrets WHERE session_id = v_sess.id;
    RAISE EXCEPTION 'FAIL S1_secret_leak';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;

  -- S3: Attempting to start session for Instructor B's course MUST fail
  BEGIN
    PERFORM * FROM public.start_session_atomic('22222222-2222-4222-8222-222222222222');
    RAISE EXCEPTION 'FAIL S3_allowed';
  EXCEPTION
    WHEN raise_exception THEN
      GET STACKED DIAGNOSTICS v_sqlstate = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
      IF v_msg NOT LIKE '%UNAUTHORIZED_COURSE%' THEN
        RAISE EXCEPTION 'FAIL S3_wrong_err: [%] %', v_sqlstate, v_msg;
      END IF;
  END;
END $$;
RESET ROLE;

-- Verify S1 secret generated cleanly (32-char Base32 RFC 4648) & S3 created zero sessions
DO $$
DECLARE
  v_secret TEXT;
  v_b_sessions INT;
BEGIN
  SELECT ss.secret_key INTO v_secret
  FROM public.session_secrets ss
  JOIN public.sessions s ON s.id = ss.session_id
  WHERE s.course_id = '11111111-1111-4111-8111-111111111111';

  IF v_secret IS NULL OR v_secret !~ '^[A-Z2-7]{32}$' THEN
    RAISE EXCEPTION 'FAIL S1_invalid_secret_format: %', COALESCE(v_secret, 'NULL');
  END IF;

  SELECT COUNT(*) INTO v_b_sessions
  FROM public.sessions
  WHERE course_id = '22222222-2222-4222-8222-222222222222';
  IF v_b_sessions <> 0 THEN
    RAISE EXCEPTION 'FAIL S3_orphaned_session';
  END IF;
END $$;

-- ============================================================================
-- [S2] Suspended Instructor Attempt Rejected Before Any Insert
-- ============================================================================
SELECT set_config('request.jwt.claim.sub', 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', true),
       set_config('request.jwt.claim.role', 'authenticated', true),
       set_config('request.jwt.claims', '{"sub":"dddddddd-dddd-4ddd-8ddd-dddddddddddd","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
DO $$
DECLARE
  v_sqlstate TEXT;
  v_msg TEXT;
BEGIN
  BEGIN
    PERFORM * FROM public.start_session_atomic('33333333-3333-4333-8333-333333333333');
    RAISE EXCEPTION 'FAIL S2_allowed';
  EXCEPTION
    WHEN raise_exception THEN
      GET STACKED DIAGNOSTICS v_sqlstate = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
      IF v_msg NOT LIKE '%INSTRUCTOR_SUSPENDED%' THEN
        RAISE EXCEPTION 'FAIL S2_wrong_err: [%] %', v_sqlstate, v_msg;
      END IF;
  END;
END $$;
RESET ROLE;

DO $$
DECLARE v_cnt INT;
BEGIN
  SELECT COUNT(*) INTO v_cnt
  FROM public.sessions
  WHERE instructor_id = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
  IF v_cnt <> 0 THEN
    RAISE EXCEPTION 'FAIL S2_orphaned_session';
  END IF;
END $$;

-- ============================================================================
-- [S6] Atomic Failure Inside RPC (Simulated Secret Insert Failure Rolls Back Session)
-- ============================================================================
CREATE OR REPLACE FUNCTION public._test_fail_secret_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'SIMULATED_SECRET_WRITE_FAILURE';
END;
$$;

CREATE TRIGGER trg_test_fail_secret_insert
  BEFORE INSERT ON public.session_secrets
  FOR EACH ROW
  EXECUTE FUNCTION public._test_fail_secret_insert();

SELECT set_config('request.jwt.claim.sub', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true),
       set_config('request.jwt.claim.role', 'authenticated', true),
       set_config('request.jwt.claims', '{"sub":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
DO $$
DECLARE
  v_sqlstate TEXT;
  v_msg TEXT;
BEGIN
  BEGIN
    PERFORM * FROM public.start_session_atomic('11111111-1111-4111-8111-111111111111');
    RAISE EXCEPTION 'FAIL S6_no_error';
  EXCEPTION
    WHEN raise_exception THEN
      GET STACKED DIAGNOSTICS v_sqlstate = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
      IF v_msg NOT LIKE '%SIMULATED_SECRET_WRITE_FAILURE%' THEN
        RAISE EXCEPTION 'FAIL S6_wrong_err: [%] %', v_sqlstate, v_msg;
      END IF;
  END;
END $$;
RESET ROLE;

DROP TRIGGER trg_test_fail_secret_insert ON public.session_secrets;
DROP FUNCTION public._test_fail_secret_insert();

-- Confirm ONLY the 1 session from S1 exists and ZERO secret-less sessions exist
DO $$
DECLARE
  v_total INT;
  v_without_secret INT;
BEGIN
  SELECT COUNT(*) INTO v_total
  FROM public.sessions
  WHERE course_id = '11111111-1111-4111-8111-111111111111';

  SELECT COUNT(*) INTO v_without_secret
  FROM public.sessions s
  LEFT JOIN public.session_secrets ss ON ss.session_id = s.id
  WHERE s.course_id = '11111111-1111-4111-8111-111111111111'
    AND ss.session_id IS NULL;

  IF v_total <> 1 OR v_without_secret <> 0 THEN
    RAISE EXCEPTION 'FAIL S6_partial_commit: total=%, without_secret=%', v_total, v_without_secret;
  END IF;
END $$;

ROLLBACK;
