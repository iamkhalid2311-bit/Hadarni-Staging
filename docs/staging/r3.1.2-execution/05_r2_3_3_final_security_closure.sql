-- ============================================================================
-- HADARNI — STAGING EXECUTION PACKET 05
-- Apply R2.3.3 Final Security Closure Migration
-- ============================================================================
-- TARGET STAGING PROJECT : cgkykcofefumexvulbjn (hadarni-staging-r312)
-- FORBIDDEN TARGET       : wbyowihgqhxgyhjkuiwk (Production — NEVER execute here)
-- OPERATOR REQUIREMENT   : Verify Supabase Dashboard shows `cgkykcofefumexvulbjn`
--                          (`hadarni-staging-r312`) BEFORE running.
-- SOURCE AUTHORITY       : supabase/migrations/20261212_r2_3_3_final_security_closure.sql (verbatim)
-- PREREQUISITE           : Packet 04 (R2.3.2) completed and verified.
-- DESTRUCTIVE / ACL SUMMARY :
--   - Global + schema-scoped `ALTER DEFAULT PRIVILEGES FOR ROLE ... REVOKE ALL ...`
--     for non-system creator roles in `public` where `CURRENT_USER` has membership.
--   - Sweeps non-extension sequences/views/materialized views/functions in `public`
--     to revoke `PUBLIC` and `anon`.
--   - Re-asserts exact application function `EXECUTE` matrix.
--   - Zero DROP, zero row DELETE, zero TRUNCATE, zero UPDATE.
-- NOTE ON SUPABASE MANAGED ROLES :
--   SQL Editor runs as `postgres` (typically NOT a member of `supabase_admin`).
--   After COMMIT, check `pg_default_acl` in Step C per DATABASE-SETUP.md.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- [STEP A] PREFLIGHT VERIFICATION (Run alone first & inspect results)
-- Expected:
--   `current_user` = `postgres`, and all 16 functions exist.
-- ----------------------------------------------------------------------------
SELECT CURRENT_USER AS current_sql_role,
       pg_catalog.pg_has_role(CURRENT_USER, 'supabase_admin', 'MEMBER') AS is_supabase_admin_member;

SELECT COUNT(*) AS function_count
FROM pg_catalog.pg_proc p
JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public';

-- ----------------------------------------------------------------------------
-- [STEP B] MIGRATION TRANSACTION (Exact repository SQL; run after Step A)
-- ----------------------------------------------------------------------------
BEGIN;

-- ============================================================================
-- HADARNI — R2.3.3 FINAL SECURITY CLOSURE MIGRATION
-- Target: Applied strictly AFTER 20261212_r2_3_2_final_security_corrections.sql
-- Guarantees:
--   1. Eliminates implicit PostgreSQL `PUBLIC` EXECUTE & default grants BOTH
--      globally (defaclnamespace = 0) AND `IN SCHEMA public` across all
--      application/owner creator roles (CURRENT_USER, postgres, and all
--      non-extension `public` object owners), without impacting Supabase Auth,
--      Storage, Realtime, or PostgREST internal roles.
--   2. Locks down all non-extension views, materialized views, sequences, and
--      functions in `public` against implicit/accidental `PUBLIC` or `anon` ACLs.
--   3. Preserves exact least-privilege `authenticated` vs `service_role` matrix.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Global + Schema-Scoped `ALTER DEFAULT PRIVILEGES` Across Creator Roles
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_owner_role NAME;
BEGIN
  FOR v_owner_role IN
    SELECT DISTINCT r.rolname
    FROM (
      SELECT CURRENT_USER::NAME AS rolname
      UNION
      SELECT 'postgres'::NAME AS rolname
      UNION
      SELECT pg_catalog.pg_get_userbyid(p.proowner) AS rolname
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
      UNION
      SELECT pg_catalog.pg_get_userbyid(c.relowner) AS rolname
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
    ) candidates
    JOIN pg_catalog.pg_roles r ON r.rolname = candidates.rolname
    WHERE r.rolname NOT IN (
      'anon', 'authenticated', 'service_role', 'authenticator',
      'supabase_auth_admin', 'supabase_storage_admin', 'supabase_realtime_admin',
      'supabase_read_only_user', 'pgbouncer', 'cli_login_postgres'
    )
      AND pg_catalog.pg_has_role(CURRENT_USER, r.rolname, 'MEMBER')
  LOOP
    -- Global default privileges (defaclnamespace = 0) to strip PostgreSQL's built-in PUBLIC EXECUTE
    EXECUTE pg_catalog.format(
      'ALTER DEFAULT PRIVILEGES FOR ROLE %I REVOKE ALL ON FUNCTIONS FROM PUBLIC, anon',
      v_owner_role
    );
    EXECUTE pg_catalog.format(
      'ALTER DEFAULT PRIVILEGES FOR ROLE %I REVOKE ALL ON TABLES FROM PUBLIC, anon',
      v_owner_role
    );
    EXECUTE pg_catalog.format(
      'ALTER DEFAULT PRIVILEGES FOR ROLE %I REVOKE ALL ON SEQUENCES FROM PUBLIC, anon',
      v_owner_role
    );

    -- Schema-scoped default privileges for `public`
    EXECUTE pg_catalog.format(
      'ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM PUBLIC, anon',
      v_owner_role
    );
    EXECUTE pg_catalog.format(
      'ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA public REVOKE ALL ON TABLES FROM PUBLIC, anon',
      v_owner_role
    );
    EXECUTE pg_catalog.format(
      'ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA public REVOKE ALL ON SEQUENCES FROM PUBLIC, anon',
      v_owner_role
    );
  END LOOP;
END $$;

-- ----------------------------------------------------------------------------
-- 2. Sweep All Existing Non-Extension Sequences, Views & Functions in `public`
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_rel RECORD;
  v_fn RECORD;
BEGIN
  -- Any non-extension views, materialized views, or sequences in `public` -> revoke from PUBLIC, anon
  FOR v_rel IN
    SELECT c.relname, c.relkind
    FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relkind IN ('S', 'v', 'm')
      AND NOT EXISTS (
        SELECT 1
        FROM pg_catalog.pg_depend d
        WHERE d.classid = 'pg_catalog.pg_class'::regclass
          AND d.objid = c.oid
          AND d.deptype = 'e'
      )
  LOOP
    IF v_rel.relkind = 'S' THEN
      EXECUTE pg_catalog.format('REVOKE ALL ON SEQUENCE public.%I FROM PUBLIC, anon, authenticated', v_rel.relname);
    ELSE
      EXECUTE pg_catalog.format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon, authenticated', v_rel.relname);
    END IF;
  END LOOP;

  -- Any non-extension function in `public` with NULL proacl or PUBLIC/anon EXECUTE -> revoke PUBLIC & anon
  FOR v_fn IN
    SELECT p.oid::regprocedure AS fn_sig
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
      AND (
        p.proacl IS NULL
        OR EXISTS (
          SELECT 1
          FROM pg_catalog.aclexplode(p.proacl) a
          WHERE a.grantee = 0::oid
             OR a.grantee = (SELECT oid FROM pg_catalog.pg_roles WHERE rolname = 'anon')
        )
      )
  LOOP
    EXECUTE pg_catalog.format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', v_fn.fn_sig);
  END LOOP;
END $$;

-- ----------------------------------------------------------------------------
-- 3. Re-Assert Exact Required Application Function Privileges
-- ----------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.is_active_instructor() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_active_instructor() TO authenticated;

REVOKE ALL ON FUNCTION public.instructor_reset_student_fingerprint(UUID) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.instructor_reset_student_fingerprint(UUID) TO authenticated;

REVOKE ALL ON FUNCTION public.enroll_course_students_model_a(UUID, JSONB, JSONB) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.enroll_course_students_model_a(UUID, JSONB, JSONB) TO authenticated;

REVOKE ALL ON FUNCTION public.delete_instructor_student_safe(UUID) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.delete_instructor_student_safe(UUID) TO authenticated;

REVOKE ALL ON FUNCTION public.start_session_atomic(UUID) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.start_session_atomic(UUID) TO authenticated;

REVOKE ALL ON FUNCTION public.close_session_atomic(UUID) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.close_session_atomic(UUID) TO authenticated;

REVOKE ALL ON FUNCTION public.instructor_record_manual_attendance(UUID, UUID, TEXT, TEXT, TEXT)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.instructor_record_manual_attendance(UUID, UUID, TEXT, TEXT, TEXT)
  TO authenticated;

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
-- [STEP C] POSTFLIGHT VERIFICATION (Run after COMMIT; must pass before Packet 06)
-- Expected:
--   `postgres` default ACLs (`<GLOBAL>` and `public`) show `anon` removed.
--   (Note: `supabase_admin` managed defaults remain untouched unless executed
--   as `supabase_admin`.)
-- ----------------------------------------------------------------------------
SELECT
  pg_catalog.pg_get_userbyid(d.defaclrole) AS creator_role,
  CASE d.defaclnamespace WHEN 0 THEN '<GLOBAL>' ELSE n.nspname::TEXT END AS schema_scope,
  d.defaclobjtype AS object_type,
  d.defaclacl AS default_acl
FROM pg_catalog.pg_default_acl d
LEFT JOIN pg_catalog.pg_namespace n ON n.oid = d.defaclnamespace
WHERE d.defaclnamespace = 0 OR n.nspname = 'public'
ORDER BY creator_role, schema_scope, object_type;

-- ----------------------------------------------------------------------------
-- RECOVERY INSTRUCTION IF STEP B FAILS:
--   1. Run `ROLLBACK;` to undo the R2.3.3 transaction atomically.
--   2. Safe to inspect & retry cleanly.
-- ----------------------------------------------------------------------------
