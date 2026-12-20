-- ============================================================================
-- HADARNI — STAGING VERIFICATION 01
-- Complete Bootstrap Schema, Constraints, Indexes, Triggers & 04_verify_bootstrap
-- ============================================================================
-- TARGET STAGING PROJECT : cgkykcofefumexvulbjn (hadarni-staging-r312)
-- FORBIDDEN TARGET       : wbyowihgqhxgyhjkuiwk (Production — NEVER execute here)
-- RUN MODE               : Strictly Read-Only (`SELECT` queries only).
-- PREREQUISITE           : Packets 01 through 07 committed successfully.
-- ============================================================================

-- 1. Verify all 13 core tables exist with RLS enabled (`rls_enabled = true` on every row)
SELECT
  c.relname AS table_name,
  c.relrowsecurity AS rls_enabled
FROM pg_catalog.pg_class c
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relkind = 'r'
ORDER BY c.relname;

-- 2. Official 04_verify_bootstrap Check: zero client privileges on server-only tables,
--    raw device_fingerprint, or direct writes to attendance/attendance_audit_logs/sessions
--    Expected: 0 rows.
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

-- 3. Verify R2, R2.3, and R3.1.2 columns
SELECT
  table_name,
  column_name,
  data_type,
  is_nullable,
  is_generated
FROM information_schema.columns
WHERE table_schema = 'public'
  AND (
    table_name IN ('attendance_challenges', 'attendance_attempts')
    OR (table_name = 'attendance' AND column_name IN ('attendance_source', 'recorded_by', 'manual_reason'))
    OR (table_name = 'students' AND column_name IN ('device_fingerprint', 'has_device_bound'))
    OR (table_name = 'course_enrollments' AND column_name = 'removed_at')
  )
ORDER BY table_name, ordinal_position;

-- 4. Verify critical Model A, historical protection, and provenance constraints
SELECT
  c.relname AS table_name,
  con.conname AS constraint_name,
  pg_catalog.pg_get_constraintdef(con.oid) AS definition
FROM pg_catalog.pg_constraint con
JOIN pg_catalog.pg_class c ON c.oid = con.conrelid
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND con.conname IN (
    'students_instructor_code_uk',
    'attendance_enrollment_fk',
    'attendance_source_provenance_chk',
    'enrollments_course_instructor_fk',
    'enrollments_student_instructor_fk'
  )
ORDER BY c.relname, con.conname;

-- 5. Verify key partial unique & active-enrollment indexes
SELECT tablename, indexname, indexdef
FROM pg_catalog.pg_indexes
WHERE schemaname = 'public'
  AND indexname IN (
    'sessions_one_active_per_instructor_uidx',
    'enrollments_active_course_idx',
    'attendance_audit_instructor_created_idx',
    'attendance_audit_session_idx'
  )
ORDER BY indexname;

-- 6. Verify all 4 expected triggers (`auth.users` + `public` tables)
SELECT
  n.nspname AS schema_name,
  c.relname AS table_name,
  t.tgname AS trigger_name,
  p.proname AS function_name
FROM pg_catalog.pg_trigger t
JOIN pg_catalog.pg_class c ON c.oid = t.tgrelid
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
JOIN pg_catalog.pg_proc p ON p.oid = t.tgfoid
WHERE NOT t.tgisinternal
  AND n.nspname IN ('public', 'auth')
ORDER BY schema_name, table_name, trigger_name;
