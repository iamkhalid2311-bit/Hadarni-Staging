-- ============================================================================
-- HADARNI — CLEAN REBUILD SCHEMA
-- Step 04: Read-Only Post-Creation Verification
-- ============================================================================

-- 1. Verify all 12 core tables exist with RLS enabled
SELECT
  c.relname AS table_name,
  c.relrowsecurity AS rls_enabled
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relkind = 'r'
ORDER BY c.relname;

-- 2. Verify zero client privileges on server-only tables, raw device_fingerprint,
--    or direct writes to attendance/sessions
SELECT
  table_name,
  column_name,
  grantee,
  privilege_type
FROM information_schema.column_privileges
WHERE table_schema = 'public'
  AND grantee IN ('PUBLIC', 'anon', 'authenticated')
  AND (
    table_name IN ('platform_admins', 'platform_audit_logs', 'session_secrets', 'attendance_challenges', 'attendance_attempts', 'rate_limits')
    OR (table_name = 'students' AND column_name = 'device_fingerprint')
    OR (table_name IN ('attendance', 'attendance_audit_logs', 'sessions') AND privilege_type IN ('INSERT', 'UPDATE', 'DELETE'))
  )
ORDER BY table_name, column_name;

-- 3. Verify all public functions lock down search_path and EXECUTE privileges
SELECT
  p.proname AS function_name,
  p.prosecdef AS security_definer,
  p.proconfig AS config,
  (
    p.proacl IS NULL
    OR EXISTS (
      SELECT 1
      FROM pg_catalog.aclexplode(p.proacl) a
      WHERE a.grantee = 0::oid
        AND a.privilege_type = 'EXECUTE'
    )
  ) AS exec_public,
  pg_catalog.has_function_privilege('anon', p.oid, 'EXECUTE') AS exec_anon,
  pg_catalog.has_function_privilege('authenticated', p.oid, 'EXECUTE') AS exec_authenticated,
  pg_catalog.has_function_privilege('service_role', p.oid, 'EXECUTE') AS exec_service_role
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
ORDER BY p.proname;

-- 4. Verify R2 columns on attendance_challenges & attendance_attempts
SELECT
  table_name,
  column_name,
  data_type,
  is_nullable
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name IN ('attendance_challenges', 'attendance_attempts')
ORDER BY table_name, ordinal_position;
