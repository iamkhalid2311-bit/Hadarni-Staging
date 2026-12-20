-- ============================================================================
-- HADARNI — R2.3.9 SUPABASE CLOUD GRANTS & MODERN POSTGREST JWT CLAIMS TEST
-- Target: Post-migration (20261218_r2_3_9_supabase_cloud_grants_and_claims.sql)
-- Non-destructive: wrapped in BEGIN ... ROLLBACK; ZERO `WHEN OTHERS THEN NULL`.
-- Verifies:
--   1. Explicit `service_role` table privileges across all 13 public tables
--      without relaxing `PUBLIC (0::oid)`, `anon`, or `authenticated` ACLs.
--   2. Modern PostgREST v12+ / `sb_publishable_*` / `sb_secret_*` JWT claim
--      resolution where `request.jwt.claim.role` is empty (`''`) and ONLY
--      `request.jwt.claims` JSON carries `"role"`.
--   3. End-to-end `start_session_atomic`, duplicate active session rejection,
--      cross-instructor rejection, `close_session_atomic`, and electronic
--      attendance flow under modern JWT claims.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- [R2.3.9-1] Verify `service_role` Table Grants & Preserved Client Lockdown
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_tbl TEXT;
  v_priv TEXT;
  v_tables TEXT[] := ARRAY[
    'platform_admins', 'platform_audit_logs', 'instructors', 'courses',
    'students', 'course_enrollments', 'sessions', 'session_secrets',
    'attendance', 'attendance_audit_logs', 'attendance_challenges',
    'attendance_attempts', 'rate_limits'
  ];
BEGIN
  FOREACH v_tbl IN ARRAY v_tables LOOP
    FOREACH v_priv IN ARRAY ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE'] LOOP
      IF NOT pg_catalog.has_table_privilege('service_role', pg_catalog.format('public.%I', v_tbl), v_priv) THEN
        RAISE EXCEPTION 'FAIL R239_SRV_GRANT: service_role missing % on public.%', v_priv, v_tbl;
      END IF;
      IF pg_catalog.has_table_privilege('anon', pg_catalog.format('public.%I', v_tbl), v_priv) THEN
        RAISE EXCEPTION 'FAIL R239_ANON_LEAK: anon gained % on public.%', v_priv, v_tbl;
      END IF;
    END LOOP;
  END LOOP;

  IF pg_catalog.has_column_privilege('authenticated', 'public.students', 'device_fingerprint', 'SELECT') THEN
    RAISE EXCEPTION 'FAIL R239_FP_LEAK: authenticated gained SELECT on students.device_fingerprint';
  END IF;
  IF pg_catalog.has_table_privilege('authenticated', 'public.sessions', 'INSERT')
     OR pg_catalog.has_table_privilege('authenticated', 'public.attendance', 'INSERT') THEN
    RAISE EXCEPTION 'FAIL R239_DIRECT_WRITE: authenticated gained direct INSERT';
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- [R2.3.9-2] Empty Legacy `request.jwt.claim.role` + Valid `request.jwt.claims` JSON
-- ----------------------------------------------------------------------------
INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
VALUES
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'authenticated', 'authenticated', 'r239_a@test.local', '{"name":"Dr A"}'::jsonb),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'authenticated', 'authenticated', 'r239_b@test.local', '{"name":"Dr B"}'::jsonb)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.courses (id, instructor_id, title) VALUES
  ('10000000-0000-4000-8000-000000000001', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Course R239 A'),
  ('10000000-0000-4000-8000-000000000002', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'Course R239 B');

INSERT INTO public.students (id, instructor_id, student_code, name) VALUES
  ('20000000-0000-4000-8000-000000000001', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'R239-01', 'Student R239');

INSERT INTO public.course_enrollments (course_id, student_id, instructor_id) VALUES
  ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');

-- Empty legacy `request.jwt.claim.role` and empty `request.jwt.claims` MUST still reject
SELECT set_config('request.jwt.claim.sub', '', true),
       set_config('request.jwt.claim.role', '', true),
       set_config('request.jwt.claims', '', true);
DO $$
DECLARE v_msg TEXT;
BEGIN
  BEGIN
    PERFORM public.check_and_increment_rate_limit('r239_empty_claims', 10, 60);
    RAISE EXCEPTION 'FAIL R239_EMPTY_CLAIMS_RATE';
  EXCEPTION WHEN raise_exception THEN
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
    IF v_msg NOT LIKE '%UNAUTHORIZED_CALLER_ROLE%' THEN RAISE; END IF;
  END;
END $$;

-- Simulate modern PostgREST v12+ `authenticated` session: `request.jwt.claim.role = ''`, ONLY `request.jwt.claims` JSON populated
SELECT set_config('request.jwt.claim.sub', '', true),
       set_config('request.jwt.claim.role', '', true),
       set_config('request.jwt.claims', '{"sub":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
DO $$
DECLARE
  v_sess RECORD;
  v_msg TEXT;
BEGIN
  SELECT * INTO v_sess
  FROM public.start_session_atomic('10000000-0000-4000-8000-000000000001');
  IF v_sess.id IS NULL OR NOT v_sess.is_active THEN
    RAISE EXCEPTION 'FAIL R239_START_SESSION';
  END IF;

  PERFORM set_config('hadarni.r239_sess_id', v_sess.id::TEXT, true);

  -- Duplicate active session rejected
  BEGIN
    PERFORM * FROM public.start_session_atomic('10000000-0000-4000-8000-000000000001');
    RAISE EXCEPTION 'FAIL R239_DUP_SESSION';
  EXCEPTION WHEN raise_exception THEN
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
    IF v_msg NOT LIKE '%ACTIVE_SESSION_ALREADY_EXISTS%' THEN RAISE; END IF;
  END;
END $$;
RESET ROLE;

-- Instructor B under modern JSON claims cannot close A's session
SELECT set_config('request.jwt.claim.sub', '', true),
       set_config('request.jwt.claim.role', '', true),
       set_config('request.jwt.claims', '{"sub":"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
DO $$
DECLARE
  v_sess_a UUID := pg_catalog.current_setting('hadarni.r239_sess_id', true)::UUID;
  v_msg TEXT;
BEGIN
  BEGIN
    PERFORM * FROM public.close_session_atomic(v_sess_a);
    RAISE EXCEPTION 'FAIL R239_CROSS_CLOSE';
  EXCEPTION WHEN raise_exception THEN
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
    IF v_msg NOT LIKE '%SESSION_NOT_OWNED%' THEN RAISE; END IF;
  END;
END $$;
RESET ROLE;

-- Simulate modern PostgREST `service_role` call (`sb_secret_*`): `request.jwt.claim.role = ''`, ONLY `request.jwt.claims` JSON populated
SELECT set_config('request.jwt.claim.sub', '', true),
       set_config('request.jwt.claim.role', '', true),
       set_config('request.jwt.claims', '{"role":"service_role"}', true);
SET LOCAL ROLE service_role;
DO $$
DECLARE
  v_sess_a UUID := pg_catalog.current_setting('hadarni.r239_sess_id', true)::UUID;
  v_allowed BOOLEAN;
  v_ch_id UUID;
  v_outcome TEXT;
BEGIN
  SELECT public.check_and_increment_rate_limit('r239_srv_modern', 10, 60) INTO v_allowed;
  IF v_allowed IS NOT TRUE THEN RAISE EXCEPTION 'FAIL R239_RATE_LIMIT'; END IF;

  SELECT public.create_attendance_challenge_atomic(
    v_sess_a,
    '20000000-0000-4000-8000-000000000001',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    6000,
    4000,
    'r239_qr_hash',
    NOW() + INTERVAL '40 seconds'
  ) INTO v_ch_id;

  PERFORM * FROM public.consume_attendance_challenge(
    v_ch_id,
    v_sess_a,
    '20000000-0000-4000-8000-000000000001'
  );

  SELECT public.finalize_student_attendance_atomic(
    v_sess_a,
    '20000000-0000-4000-8000-000000000001',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    v_ch_id,
    'r239_device_fp',
    12
  ) INTO v_outcome;

  IF v_outcome <> 'RECORDED' THEN
    RAISE EXCEPTION 'FAIL R239_FINALIZE: %', v_outcome;
  END IF;
END $$;
RESET ROLE;

-- Instructor A closes session cleanly under modern JSON claims
SELECT set_config('request.jwt.claim.sub', '', true),
       set_config('request.jwt.claim.role', '', true),
       set_config('request.jwt.claims', '{"sub":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
DO $$
DECLARE v_sess_a UUID := pg_catalog.current_setting('hadarni.r239_sess_id', true)::UUID;
BEGIN
  PERFORM * FROM public.close_session_atomic(v_sess_a);
END $$;
RESET ROLE;

ROLLBACK;
