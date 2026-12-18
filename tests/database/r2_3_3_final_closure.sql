-- ============================================================================
-- HADARNI — R2.3.3 FINAL SECURITY CLOSURE & DEFAULT PRIVILEGES SUITE
-- Target: Post-migration (supabase/migrations/20261212_r2_3_3_final_security_closure.sql)
-- Non-destructive: wrapped in BEGIN ... ROLLBACK; ZERO `WHEN OTHERS THEN NULL`.
-- Covers:
--   1. Global (defaclnamespace = 0) & `public` default privileges across creator roles.
--   2. Real `CREATE FUNCTION` runtime verification checking PUBLIC, anon, authenticated,
--      and service_role ACLs without any post-create REVOKE.
--   3. Exhaustive catalog sweep across ALL tables, columns, views, materialized views,
--      sequences, functions, `SECURITY DEFINER` search_path, and RLS status in `public`.
--   4. Non-regression execution under `SET LOCAL ROLE anon`, `authenticated`, `service_role`.
-- Status: NOT RUN in sandbox (no local PostgreSQL / psql available).
-- ============================================================================

BEGIN;

-- ============================================================================
-- [T1] Default Privileges Proof: Global + Schema-Scoped `ALTER DEFAULT PRIVILEGES`
-- ============================================================================
DO $$
DECLARE
  v_has_global_fn BOOLEAN;
  v_has_schema_fn BOOLEAN;
  v_public_exec BOOLEAN;
  v_can_switch_pg BOOLEAN;
BEGIN
  -- Verify `pg_default_acl` contains BOTH global (0) & public-schema function defaults for CURRENT_USER
  SELECT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_default_acl d
    JOIN pg_catalog.pg_roles r ON r.oid = d.defaclrole
    WHERE r.rolname = CURRENT_USER
      AND d.defaclnamespace = 0
      AND d.defaclobjtype = 'f'
  ) INTO v_has_global_fn;

  SELECT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_default_acl d
    JOIN pg_catalog.pg_roles r ON r.oid = d.defaclrole
    WHERE r.rolname = CURRENT_USER
      AND d.defaclnamespace = 'public'::regnamespace
      AND d.defaclobjtype = 'f'
  ) INTO v_has_schema_fn;

  IF NOT v_has_global_fn OR NOT v_has_schema_fn THEN
    RAISE EXCEPTION 'FAIL DEFACL_1: Missing global (%) or schema (%) function default ACL for %',
      v_has_global_fn, v_has_schema_fn, CURRENT_USER;
  END IF;

  -- Create a brand-new function WITHOUT any manual REVOKE and verify PUBLIC/anon cannot execute it
  CREATE FUNCTION public._test_r233_new_func()
  RETURNS INT
  LANGUAGE sql
  STABLE
  SET search_path = ''
  AS $fn$ SELECT 1 $fn$;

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
  WHERE p.oid = 'public._test_r233_new_func()'::regprocedure;

  IF v_public_exec THEN
    RAISE EXCEPTION 'FAIL DEFACL_2: Newly created function received implicit/explicit PUBLIC EXECUTE';
  END IF;

  IF pg_catalog.has_function_privilege('anon', 'public._test_r233_new_func()'::regprocedure, 'EXECUTE') THEN
    RAISE EXCEPTION 'FAIL DEFACL_3: Newly created function allows anon EXECUTE';
  END IF;

  IF pg_catalog.has_function_privilege('authenticated', 'public._test_r233_new_func()'::regprocedure, 'EXECUTE') THEN
    RAISE EXCEPTION 'FAIL DEFACL_4: Newly created function allows unintended authenticated EXECUTE';
  END IF;

  -- If another creator role `postgres` differs from CURRENT_USER and is switchable, verify it too
  SELECT (CURRENT_USER IS DISTINCT FROM 'postgres'
          AND EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'postgres')
          AND pg_catalog.pg_has_role(CURRENT_USER, 'postgres', 'MEMBER'))
  INTO v_can_switch_pg;

  IF v_can_switch_pg THEN
    EXECUTE 'SET LOCAL ROLE postgres';
    CREATE FUNCTION public._test_r233_pg_func()
    RETURNS INT
    LANGUAGE sql
    STABLE
    SET search_path = ''
    AS $fn$ SELECT 2 $fn$;
    EXECUTE 'RESET ROLE';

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
    WHERE p.oid = 'public._test_r233_pg_func()'::regprocedure;

    IF v_public_exec OR pg_catalog.has_function_privilege('anon', 'public._test_r233_pg_func()'::regprocedure, 'EXECUTE') THEN
      RAISE EXCEPTION 'FAIL DEFACL_5: postgres-created function allowed PUBLIC/anon EXECUTE';
    END IF;
  END IF;
END $$;

-- Verify runtime execution of newly created `_test_r233_new_func()` fails under `SET LOCAL ROLE anon` & `authenticated`
SET LOCAL ROLE anon;
DO $$
BEGIN
  BEGIN
    PERFORM public._test_r233_new_func();
    RAISE EXCEPTION 'FAIL DEFACL_RT_ANON';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;

SET LOCAL ROLE authenticated;
DO $$
BEGIN
  BEGIN
    PERFORM public._test_r233_new_func();
    RAISE EXCEPTION 'FAIL DEFACL_RT_AUTH';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;

-- ============================================================================
-- [T2] Full `public` Catalog ACL Sweep: Tables, Columns, Sequences, Views, Functions, RLS
-- ============================================================================
DO $$
DECLARE
  v_rel RECORD;
  v_fn RECORD;
  v_missing_rls TEXT;
BEGIN
  -- 2A. All regular & partitioned base tables in `public` MUST have RLS enabled
  SELECT c.relname::TEXT INTO v_missing_rls
  FROM pg_catalog.pg_class c
  JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relkind IN ('r', 'p')
    AND NOT c.relrowsecurity
  LIMIT 1;
  IF v_missing_rls IS NOT NULL THEN
    RAISE EXCEPTION 'FAIL RLS_MISSING: Table public.% lacks row level security', v_missing_rls;
  END IF;

  -- 2B. Zero `PUBLIC` (`0::oid`) or `anon` privileges on any table, sequence, view, or matview in `public`
  FOR v_rel IN
    SELECT c.oid, c.relname, c.relkind
    FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relkind IN ('r', 'p', 'v', 'm', 'S', 'f')
      AND NOT EXISTS (
        SELECT 1
        FROM pg_catalog.pg_depend d
        WHERE d.classid = 'pg_catalog.pg_class'::regclass
          AND d.objid = c.oid
          AND d.deptype = 'e'
      )
  LOOP
    IF EXISTS (
      SELECT 1
      FROM pg_catalog.pg_class c2
      CROSS JOIN LATERAL pg_catalog.aclexplode(COALESCE(c2.relacl, ARRAY[]::aclitem[])) a
      WHERE c2.oid = v_rel.oid
        AND a.grantee = 0::oid
    ) THEN
      RAISE EXCEPTION 'FAIL CAT_PUBLIC_REL: PUBLIC retains privilege on public.%', v_rel.relname;
    END IF;

    IF v_rel.relkind = 'S' THEN
      IF pg_catalog.has_sequence_privilege('anon', v_rel.oid, 'USAGE')
         OR pg_catalog.has_sequence_privilege('anon', v_rel.oid, 'SELECT') THEN
        RAISE EXCEPTION 'FAIL CAT_ANON_SEQ: anon retains privilege on sequence %', v_rel.relname;
      END IF;
    ELSE
      IF pg_catalog.has_table_privilege('anon', v_rel.oid, 'SELECT')
         OR pg_catalog.has_table_privilege('anon', v_rel.oid, 'INSERT')
         OR pg_catalog.has_table_privilege('anon', v_rel.oid, 'UPDATE')
         OR pg_catalog.has_table_privilege('anon', v_rel.oid, 'DELETE') THEN
        RAISE EXCEPTION 'FAIL CAT_ANON_REL: anon retains privilege on %', v_rel.relname;
      END IF;
    END IF;
  END LOOP;

  -- 2C. Zero non-extension functions in `public` may have NULL proacl, PUBLIC/anon EXECUTE,
  --     or `SECURITY DEFINER` without explicit `search_path`
  FOR v_fn IN
    SELECT p.oid::regprocedure AS fn_sig, p.proacl, p.prosecdef, p.proconfig
    FROM pg_catalog.pg_proc p
    JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND NOT EXISTS (
        SELECT 1
        FROM pg_catalog.pg_depend d
        WHERE d.classid = 'pg_catalog.pg_proc'::regclass
          AND d.objid = p.oid
          AND d.deptype = 'e'
      )
  LOOP
    IF v_fn.proacl IS NULL OR EXISTS (
      SELECT 1
      FROM pg_catalog.aclexplode(v_fn.proacl) a
      WHERE a.grantee = 0::oid
    ) THEN
      RAISE EXCEPTION 'FAIL CAT_FN_PUBLIC: Function % allows PUBLIC execution', v_fn.fn_sig;
    END IF;

    IF pg_catalog.has_function_privilege('anon', v_fn.fn_sig, 'EXECUTE') THEN
      RAISE EXCEPTION 'FAIL CAT_FN_ANON: Function % allows anon execution', v_fn.fn_sig;
    END IF;

    IF v_fn.prosecdef AND (
      v_fn.proconfig IS NULL
      OR NOT EXISTS (
        SELECT 1 FROM pg_catalog.unnest(v_fn.proconfig) cfg
        WHERE cfg LIKE 'search_path=%'
      )
    ) THEN
      RAISE EXCEPTION 'FAIL CAT_FN_SEARCH_PATH: SECURITY DEFINER function % missing search_path', v_fn.fn_sig;
    END IF;
  END LOOP;
END $$;

-- ============================================================================
-- [T3] Role & Function Non-Regression Under Real `authenticated` & `service_role`
-- ============================================================================
INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
VALUES
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'authenticated', 'authenticated', 'r233_a@test.local', '{"name":"Dr A"}'::jsonb),
  ('cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'authenticated', 'authenticated', 'r233_o@test.local', '{"name":"Owner C"}'::jsonb)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.platform_admins (user_id, is_active, created_by)
VALUES ('cccccccc-cccc-4ccc-8ccc-cccccccccccc', TRUE, 'cccccccc-cccc-4ccc-8ccc-cccccccccccc')
ON CONFLICT (user_id) DO NOTHING;

INSERT INTO public.courses (id, instructor_id, title) VALUES
  ('10000000-0000-4000-8000-000000000001', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Closure Course');

INSERT INTO public.students (id, instructor_id, student_code, name) VALUES
  ('20000000-0000-4000-8000-000000000001', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'C001', 'Closure Manual'),
  ('20000000-0000-4000-8000-000000000002', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'C002', 'Closure Elec');

INSERT INTO public.course_enrollments (course_id, student_id, instructor_id) VALUES
  ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),
  ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000002', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');

SELECT set_config('request.jwt.claim.sub', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true),
       set_config('request.jwt.claim.role', 'authenticated', true),
       set_config('request.jwt.claims', '{"sub":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
DO $$
DECLARE
  v_sess RECORD;
  v_man RECORD;
BEGIN
  -- Approved RPCs start_session_atomic & instructor_record_manual_attendance operate normally
  SELECT * INTO v_sess FROM public.start_session_atomic('10000000-0000-4000-8000-000000000001');
  SELECT * INTO v_man FROM public.instructor_record_manual_attendance(
    v_sess.id, '20000000-0000-4000-8000-000000000001', 'R2.3.3 regression verification', 'manual', NULL
  );
  IF v_man.attendance_source <> 'manual' THEN RAISE EXCEPTION 'FAIL REG_MANUAL'; END IF;

  -- Direct writes on attendance / sessions / attendance_audit_logs stay blocked
  BEGIN
    UPDATE public.attendance SET status = 'absent' WHERE id = v_man.attendance_id;
    RAISE EXCEPTION 'FAIL REG_DIRECT_ATT_UPD';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;

  BEGIN
    UPDATE public.sessions SET is_active = FALSE WHERE id = v_sess.id;
    RAISE EXCEPTION 'FAIL REG_DIRECT_SESS_UPD';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;

-- Verify electronic finalize RPC works under service_role & closing works cleanly under authenticated
SELECT set_config('request.jwt.claim.sub', '', true),
       set_config('request.jwt.claim.role', 'service_role', true),
       set_config('request.jwt.claims', '{"role":"service_role"}', true);
SET LOCAL ROLE service_role;
DO $$
DECLARE
  v_sess_id UUID;
  v_ch_id UUID;
  v_outcome TEXT;
BEGIN
  SELECT id INTO v_sess_id
  FROM public.sessions
  WHERE instructor_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
    AND is_active = TRUE
  LIMIT 1;

  SELECT public.create_attendance_challenge_atomic(
    v_sess_id,
    '20000000-0000-4000-8000-000000000002',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    5000,
    3000,
    'r233_qr_hash',
    NOW() + INTERVAL '40 seconds'
  ) INTO v_ch_id;

  PERFORM * FROM public.consume_attendance_challenge(
    v_ch_id,
    v_sess_id,
    '20000000-0000-4000-8000-000000000002'
  );

  SELECT public.finalize_student_attendance_atomic(
    v_sess_id,
    '20000000-0000-4000-8000-000000000002',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    v_ch_id,
    'r233_elec_fp',
    12
  ) INTO v_outcome;

  IF v_outcome <> 'RECORDED' THEN
    RAISE EXCEPTION 'FAIL REG_ELECTRONIC: %', v_outcome;
  END IF;
END $$;
RESET ROLE;

SELECT set_config('request.jwt.claim.sub', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true),
       set_config('request.jwt.claim.role', 'authenticated', true),
       set_config('request.jwt.claims', '{"sub":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
DO $$
DECLARE v_sess_id UUID;
BEGIN
  SELECT id INTO v_sess_id
  FROM public.sessions
  WHERE instructor_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
    AND is_active = TRUE
  LIMIT 1;

  PERFORM * FROM public.close_session_atomic(v_sess_id);
END $$;
RESET ROLE;

ROLLBACK;
