-- ============================================================================
-- HADARNI — STAGING VERIFICATION 03
-- RLS Policies, PUBLIC ACLs, Authenticated vs service_role, Default Privileges
-- & Device Fingerprint / removed_at Column Protection
-- ============================================================================
-- TARGET STAGING PROJECT : cgkykcofefumexvulbjn (hadarni-staging-r312)
-- FORBIDDEN TARGET       : wbyowihgqhxgyhjkuiwk (Production — NEVER execute here)
-- RUN MODE               : Strictly Read-Only (`SELECT` queries only).
-- PREREQUISITE           : Packets 01 through 07 committed successfully.
-- ============================================================================

-- 1. RLS Policies Inventory
-- Expected:
--   - `attendance`: SELECT only (`attendance_select_own`)
--   - `attendance_audit_logs`: SELECT only (`attendance_audit_select_own`)
--   - `sessions`: SELECT only (`sessions_select_own`)
--   - `courses`, `students`, `course_enrollments`: SELECT, INSERT, UPDATE, DELETE
--   - `instructors`: SELECT, UPDATE
--   - 6 server-only tables (`platform_admins`, `platform_audit_logs`, `session_secrets`,
--     `attendance_challenges`, `attendance_attempts`, `rate_limits`): 0 policies (default-deny)
SELECT schemaname, tablename, policyname, cmd, roles
FROM pg_catalog.pg_policies
WHERE schemaname = 'public'
ORDER BY tablename, cmd, policyname;

-- 2. PUBLIC ACL Audit via `aclexplode` (`grantee = 0::oid`) across ALL `public` relations & columns
-- Expected: 0 rows.
SELECT 'relation' AS object_kind, c.relname AS object_name, NULL::text AS column_name, a.privilege_type
FROM pg_catalog.pg_class c
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
CROSS JOIN LATERAL pg_catalog.aclexplode(COALESCE(c.relacl, ARRAY[]::aclitem[])) a
WHERE n.nspname = 'public'
  AND (a.grantee = 0::oid OR a.grantee = (SELECT oid FROM pg_catalog.pg_roles WHERE rolname = 'anon'))
UNION ALL
SELECT 'column' AS object_kind, c.relname AS object_name, att.attname AS column_name, a.privilege_type
FROM pg_catalog.pg_attribute att
JOIN pg_catalog.pg_class c ON c.oid = att.attrelid
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
CROSS JOIN LATERAL pg_catalog.aclexplode(COALESCE(att.attacl, ARRAY[]::aclitem[])) a
WHERE n.nspname = 'public'
  AND (a.grantee = 0::oid OR a.grantee = (SELECT oid FROM pg_catalog.pg_roles WHERE rolname = 'anon'))
ORDER BY object_kind, object_name, column_name;

-- 3. Sensitive Column Access Verification (`students.device_fingerprint`, `has_device_bound`, `course_enrollments.removed_at`)
-- Expected:
--   - `anon` & `authenticated` have FALSE on ALL privileges for `students.device_fingerprint`.
--   - `authenticated` has TRUE on `students.has_device_bound` (`SELECT`).
--   - `authenticated` has TRUE on `course_enrollments.removed_at` (`SELECT`) and FALSE on `INSERT`/`UPDATE`/`REFERENCES`.
SELECT
  pg_catalog.has_column_privilege('anon', 'public.students', 'device_fingerprint', 'SELECT') AS anon_sel_fp,
  pg_catalog.has_column_privilege('authenticated', 'public.students', 'device_fingerprint', 'SELECT') AS auth_sel_fp,
  pg_catalog.has_column_privilege('authenticated', 'public.students', 'device_fingerprint', 'INSERT') AS auth_ins_fp,
  pg_catalog.has_column_privilege('authenticated', 'public.students', 'device_fingerprint', 'UPDATE') AS auth_upd_fp,
  pg_catalog.has_column_privilege('authenticated', 'public.students', 'has_device_bound', 'SELECT') AS auth_sel_has_bound,
  pg_catalog.has_column_privilege('authenticated', 'public.course_enrollments', 'removed_at', 'SELECT') AS auth_sel_removed_at,
  pg_catalog.has_column_privilege('authenticated', 'public.course_enrollments', 'removed_at', 'INSERT') AS auth_ins_removed_at,
  pg_catalog.has_column_privilege('authenticated', 'public.course_enrollments', 'removed_at', 'UPDATE') AS auth_upd_removed_at;

-- 4. Summary of `authenticated` vs `service_role` Table-Level Privileges
SELECT table_name, grantee, string_agg(privilege_type, ', ' ORDER BY privilege_type) AS privileges
FROM information_schema.table_privileges
WHERE table_schema = 'public'
  AND grantee IN ('PUBLIC', 'anon', 'authenticated', 'service_role')
GROUP BY table_name, grantee
ORDER BY table_name, grantee;

-- 5. Default Privileges Check (`pg_default_acl` per DATABASE-SETUP.md)
-- Expected: `postgres` creator defaults revoke PUBLIC/anon; inspect any `supabase_admin` rows separately.
SELECT
  pg_catalog.pg_get_userbyid(d.defaclrole) AS creator_role,
  CASE d.defaclnamespace WHEN 0 THEN '<GLOBAL>' ELSE n.nspname::TEXT END AS schema_scope,
  d.defaclobjtype AS object_type,
  d.defaclacl AS default_acl
FROM pg_catalog.pg_default_acl d
LEFT JOIN pg_catalog.pg_namespace n ON n.oid = d.defaclnamespace
WHERE d.defaclnamespace = 0 OR n.nspname = 'public'
ORDER BY creator_role, schema_scope, object_type;
