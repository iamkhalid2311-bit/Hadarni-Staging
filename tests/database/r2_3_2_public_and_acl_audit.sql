-- ============================================================================
-- HADARNI — R2.3.2 EXHAUSTIVE PUBLIC PSEUDO-ROLE, ACL & ROLE ENFORCEMENT AUDIT
-- Target: Post-migration (supabase/migrations/20261212_r2_3_2_final_security_corrections.sql)
-- Non-destructive: wrapped in BEGIN ... ROLLBACK; ZERO `WHEN OTHERS THEN NULL`.
-- Uses true `pg_catalog.aclexplode` (`grantee = 0::oid` for PUBLIC) +
-- `information_schema` + `has_table_privilege` / `has_column_privilege` /
-- `has_function_privilege` across `anon`, `authenticated`, `service_role` +
-- live SQL role execution checks (`SET LOCAL ROLE`).
-- Status: NOT RUN in sandbox (no local PostgreSQL / psql available).
-- ============================================================================

BEGIN;

-- ============================================================================
-- [R2.3.2-1] True `PUBLIC` Pseudo-Role (OID 0) & `anon` / `authenticated` / `service_role` ACL Audit
-- ============================================================================
DO $$
DECLARE
  v_tbl TEXT;
  v_col TEXT;
  v_priv TEXT;
  v_fn REGPROCEDURE;
  v_core_tables TEXT[] := ARRAY[
    'platform_admins', 'platform_audit_logs', 'instructors', 'courses',
    'students', 'course_enrollments', 'sessions', 'session_secrets',
    'attendance', 'attendance_audit_logs', 'attendance_challenges',
    'attendance_attempts', 'rate_limits'
  ];
  v_auth_rpcs REGPROCEDURE[] := ARRAY[
    'public.instructor_reset_student_fingerprint(uuid)'::regprocedure,
    'public.enroll_course_students_model_a(uuid,jsonb,jsonb)'::regprocedure,
    'public.delete_instructor_student_safe(uuid)'::regprocedure,
    'public.start_session_atomic(uuid)'::regprocedure,
    'public.close_session_atomic(uuid)'::regprocedure,
    'public.instructor_record_manual_attendance(uuid,uuid,text,text,text)'::regprocedure
  ];
  v_srv_rpcs REGPROCEDURE[] := ARRAY[
    'public.platform_set_instructor_status(uuid,uuid,text,text)'::regprocedure,
    'public.check_and_increment_rate_limit(text,integer,integer)'::regprocedure,
    'public.create_attendance_challenge_atomic(uuid,uuid,uuid,bigint,bigint,text,timestamp with time zone)'::regprocedure,
    'public.consume_attendance_challenge(uuid,uuid,uuid)'::regprocedure,
    'public.record_attendance_attempt_failure(uuid,text,integer,integer,integer,integer)'::regprocedure,
    'public.finalize_student_attendance_atomic(uuid,uuid,uuid,uuid,text,integer)'::regprocedure
  ];
BEGIN
  -- 1A. PUBLIC (`0::oid`) must have ZERO table ACLs across all 13 tables in `pg_class.relacl` & `information_schema`
  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    CROSS JOIN LATERAL pg_catalog.aclexplode(COALESCE(c.relacl, ARRAY[]::aclitem[])) a
    WHERE n.nspname = 'public'
      AND c.relname = ANY(v_core_tables)
      AND a.grantee = 0::oid
  ) THEN
    RAISE EXCEPTION 'FAIL ACL_1A: PUBLIC (oid 0) holds table ACL in pg_class.relacl';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM information_schema.table_privileges
    WHERE table_schema = 'public'
      AND table_name = ANY(v_core_tables)
      AND grantee = 'PUBLIC'
  ) THEN
    RAISE EXCEPTION 'FAIL ACL_1B: PUBLIC listed in information_schema.table_privileges';
  END IF;

  -- 1B. PUBLIC (`0::oid`) must have ZERO column ACLs in `pg_attribute.attacl` & `information_schema`
  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_attribute att
    JOIN pg_catalog.pg_class c ON c.oid = att.attrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    CROSS JOIN LATERAL pg_catalog.aclexplode(COALESCE(att.attacl, ARRAY[]::aclitem[])) a
    WHERE n.nspname = 'public'
      AND c.relname = ANY(v_core_tables)
      AND att.attnum > 0
      AND NOT att.attisdropped
      AND a.grantee = 0::oid
  ) OR EXISTS (
    SELECT 1
    FROM information_schema.column_privileges
    WHERE table_schema = 'public'
      AND table_name = ANY(v_core_tables)
      AND grantee = 'PUBLIC'
  ) THEN
    RAISE EXCEPTION 'FAIL ACL_1C: PUBLIC (oid 0) retains column ACL';
  END IF;

  -- 1C. Every function in `public` MUST have non-NULL `proacl` and ZERO `PUBLIC` (`0::oid`) EXECUTE grants
  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_proc p
    JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND (
        p.proacl IS NULL
        OR EXISTS (
          SELECT 1
          FROM pg_catalog.aclexplode(p.proacl) a
          WHERE a.grantee = 0::oid
        )
      )
  ) OR EXISTS (
    SELECT 1
    FROM information_schema.routine_privileges
    WHERE specific_schema = 'public'
      AND grantee = 'PUBLIC'
  ) THEN
    RAISE EXCEPTION 'FAIL ACL_1D: A function in public schema allows implicit/explicit PUBLIC execution';
  END IF;

  -- 1D. `anon` must have ZERO table privileges on all 13 tables
  FOREACH v_tbl IN ARRAY v_core_tables LOOP
    FOREACH v_priv IN ARRAY ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'] LOOP
      IF pg_catalog.has_table_privilege('anon', pg_catalog.format('public.%I', v_tbl), v_priv) THEN
        RAISE EXCEPTION 'FAIL ACL_2A: anon holds % on public.%', v_priv, v_tbl;
      END IF;
    END LOOP;
  END LOOP;

  -- 1E. `authenticated` must have ZERO privileges on server-only tables
  FOREACH v_tbl IN ARRAY ARRAY['platform_admins', 'platform_audit_logs', 'session_secrets', 'attendance_challenges', 'attendance_attempts', 'rate_limits'] LOOP
    FOREACH v_priv IN ARRAY ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'] LOOP
      IF pg_catalog.has_table_privilege('authenticated', pg_catalog.format('public.%I', v_tbl), v_priv) THEN
        RAISE EXCEPTION 'FAIL ACL_2B: authenticated holds % on server-only public.%', v_priv, v_tbl;
      END IF;
    END LOOP;
  END LOOP;

  -- 1F. `authenticated` must NEVER read/write `students.device_fingerprint` or write `attendance`/`attendance_audit_logs`/`sessions`
  FOREACH v_priv IN ARRAY ARRAY['SELECT', 'INSERT', 'UPDATE', 'REFERENCES'] LOOP
    IF pg_catalog.has_column_privilege('authenticated', 'public.students', 'device_fingerprint', v_priv) THEN
      RAISE EXCEPTION 'FAIL ACL_2C: authenticated retains % on students.device_fingerprint', v_priv;
    END IF;
  END LOOP;
  IF NOT pg_catalog.has_column_privilege('authenticated', 'public.students', 'has_device_bound', 'SELECT') THEN
    RAISE EXCEPTION 'FAIL ACL_2D: authenticated missing SELECT on students.has_device_bound';
  END IF;

  FOREACH v_tbl IN ARRAY ARRAY['attendance', 'attendance_audit_logs', 'sessions'] LOOP
    FOR v_col IN
      SELECT column_name::TEXT
      FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = v_tbl
    LOOP
      FOREACH v_priv IN ARRAY ARRAY['INSERT', 'UPDATE', 'REFERENCES'] LOOP
        IF pg_catalog.has_column_privilege('authenticated', pg_catalog.format('public.%I', v_tbl), v_col, v_priv) THEN
          RAISE EXCEPTION 'FAIL ACL_2E: authenticated retains % on %.%', v_priv, v_tbl, v_col;
        END IF;
      END LOOP;
      IF NOT pg_catalog.has_column_privilege('authenticated', pg_catalog.format('public.%I', v_tbl), v_col, 'SELECT') THEN
        RAISE EXCEPTION 'FAIL ACL_2F: authenticated missing SELECT on %.%', v_tbl, v_col;
      END IF;
    END LOOP;
  END LOOP;

  -- 1G. Function role segregation (`anon` blocked everywhere; `authenticated` vs `service_role` strictly isolated)
  FOREACH v_fn IN ARRAY v_auth_rpcs LOOP
    IF pg_catalog.has_function_privilege('anon', v_fn, 'EXECUTE') THEN
      RAISE EXCEPTION 'FAIL ACL_3A: anon retains EXECUTE on %', v_fn;
    END IF;
    IF NOT pg_catalog.has_function_privilege('authenticated', v_fn, 'EXECUTE') THEN
      RAISE EXCEPTION 'FAIL ACL_3B: authenticated missing EXECUTE on %', v_fn;
    END IF;
  END LOOP;

  FOREACH v_fn IN ARRAY v_srv_rpcs LOOP
    IF pg_catalog.has_function_privilege('anon', v_fn, 'EXECUTE')
       OR pg_catalog.has_function_privilege('authenticated', v_fn, 'EXECUTE') THEN
      RAISE EXCEPTION 'FAIL ACL_3C: client role retains EXECUTE on service_role RPC %', v_fn;
    END IF;
    IF NOT pg_catalog.has_function_privilege('service_role', v_fn, 'EXECUTE') THEN
      RAISE EXCEPTION 'FAIL ACL_3D: service_role missing EXECUTE on %', v_fn;
    END IF;
  END LOOP;

  -- 1H. Verify `service_role` holds full execution authority on service tables (via table/role privilege)
  IF NOT pg_catalog.has_table_privilege('service_role', 'public.attendance', 'INSERT')
     OR NOT pg_catalog.has_table_privilege('service_role', 'public.session_secrets', 'SELECT') THEN
    RAISE EXCEPTION 'FAIL ACL_3E: service_role missing expected service table privilege';
  END IF;
END $$;

-- ============================================================================
-- [R2.3.2-2] Runtime Enforcement Probes Under Real Roles (`anon`, `authenticated`, `service_role`)
-- ============================================================================
INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
VALUES
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'authenticated', 'authenticated', 'r232_a@test.local', '{"name":"Dr A"}'::jsonb)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.courses (id, instructor_id, title) VALUES
  ('10000000-0000-4000-8000-000000000001', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Course R232');

INSERT INTO public.students (id, instructor_id, student_code, name, device_fingerprint) VALUES
  ('20000000-0000-4000-8000-000000000001', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Z001', 'Student Z1', 'raw_fp_secret');

INSERT INTO public.course_enrollments (course_id, student_id, instructor_id) VALUES
  ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');

-- 2A. Runtime checks as `anon`
SELECT set_config('request.jwt.claim.sub', '', true),
       set_config('request.jwt.claim.role', 'anon', true);
SET LOCAL ROLE anon;
DO $$
BEGIN
  BEGIN PERFORM * FROM public.students LIMIT 1; RAISE EXCEPTION 'FAIL RT_ANON_1'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM * FROM public.attendance LIMIT 1; RAISE EXCEPTION 'FAIL RT_ANON_2'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM * FROM public.sessions LIMIT 1; RAISE EXCEPTION 'FAIL RT_ANON_3'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM * FROM public.attendance_audit_logs LIMIT 1; RAISE EXCEPTION 'FAIL RT_ANON_4'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM * FROM public.start_session_atomic('10000000-0000-4000-8000-000000000001'); RAISE EXCEPTION 'FAIL RT_ANON_5'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;

-- 2B. Runtime checks as `authenticated` (Instructor A)
SELECT set_config('request.jwt.claim.sub', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true),
       set_config('request.jwt.claim.role', 'authenticated', true),
       set_config('request.jwt.claims', '{"sub":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
DO $$
DECLARE
  v_sess RECORD;
  v_man RECORD;
  v_msg TEXT;
BEGIN
  -- Raw device_fingerprint unreadable; has_device_bound readable
  BEGIN
    PERFORM device_fingerprint FROM public.students LIMIT 1;
    RAISE EXCEPTION 'FAIL RT_AUTH_FP';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;

  -- Direct attendance & session bypass blocked
  BEGIN
    INSERT INTO public.attendance (session_id, course_id, student_id, instructor_id, status)
    VALUES (gen_random_uuid(), '10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'present');
    RAISE EXCEPTION 'FAIL RT_AUTH_ATT_INS';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;

  -- Approved session start + manual attendance + close work seamlessly
  SELECT * INTO v_sess FROM public.start_session_atomic('10000000-0000-4000-8000-000000000001');
  SELECT * INTO v_man FROM public.instructor_record_manual_attendance(
    v_sess.id, '20000000-0000-4000-8000-000000000001', 'R2.3.2 runtime verification', 'manual', NULL
  );
  IF v_man.attendance_source <> 'manual' THEN RAISE EXCEPTION 'FAIL RT_AUTH_MANUAL'; END IF;

  PERFORM * FROM public.close_session_atomic(v_sess.id);

  -- Cannot re-close closed session (no reopening possible via direct UPDATE either)
  BEGIN
    PERFORM * FROM public.close_session_atomic(v_sess.id);
    RAISE EXCEPTION 'FAIL RT_AUTH_RECLOSE';
  EXCEPTION WHEN raise_exception THEN
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
    IF v_msg NOT LIKE '%SESSION_ALREADY_CLOSED%' THEN RAISE; END IF;
  END;
END $$;
RESET ROLE;

ROLLBACK;
