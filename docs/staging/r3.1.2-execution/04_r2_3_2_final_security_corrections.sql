-- ============================================================================
-- HADARNI — STAGING EXECUTION PACKET 04
-- Apply R2.3.2 Final Security Corrections Migration
-- ============================================================================
-- TARGET STAGING PROJECT : cgkykcofefumexvulbjn (hadarni-staging-r312)
-- FORBIDDEN TARGET       : wbyowihgqhxgyhjkuiwk (Production — NEVER execute here)
-- OPERATOR REQUIREMENT   : Verify Supabase Dashboard shows `cgkykcofefumexvulbjn`
--                          (`hadarni-staging-r312`) BEFORE running.
-- SOURCE AUTHORITY       : supabase/migrations/20261212_r2_3_2_final_security_corrections.sql (verbatim)
-- PREREQUISITE           : Packet 03 (R2.3.1) completed and verified.
-- DESTRUCTIVE / ACL SUMMARY :
--   - Exhaustive `REVOKE ALL` from `PUBLIC, anon` on all 13 `public` tables and
--     from `authenticated` on the 6 server-only tables.
--   - Re-asserts explicit column-level ACLs on `students`, `attendance`,
--     `attendance_audit_logs`, `sessions`.
--   - Locks explicit `EXECUTE` ACLs on all 16 `public` functions (eliminating NULL `proacl`).
--   - Sets schema-level `ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ...`.
--   - Zero DROP, zero row DELETE, zero TRUNCATE, zero UPDATE.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- [STEP A] PREFLIGHT VERIFICATION (Run alone first & inspect results)
-- Expected:
--   1. All 13 tables exist (`attendance_audit_logs` included).
--   2. All 16 functions exist (`close_session_atomic`, `instructor_record_manual_attendance`,
--      `delete_instructor_student_safe` included).
-- ----------------------------------------------------------------------------
SELECT COUNT(*) AS core_table_count
FROM information_schema.tables
WHERE table_schema = 'public'
  AND table_name IN (
    'platform_admins', 'platform_audit_logs', 'instructors', 'courses', 'students',
    'course_enrollments', 'sessions', 'session_secrets', 'attendance',
    'attendance_audit_logs', 'attendance_challenges', 'attendance_attempts', 'rate_limits'
  );

SELECT COUNT(*) AS function_count
FROM pg_catalog.pg_proc p
JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public';

-- ----------------------------------------------------------------------------
-- [STEP B] MIGRATION TRANSACTION (Exact repository SQL; run after Step A)
-- ----------------------------------------------------------------------------
BEGIN;

-- ============================================================================
-- HADARNI — R2.3.2 FINAL SECURITY CORRECTIONS MIGRATION
-- Target: Applied strictly AFTER 20261212_r2_3_1_security_review_fixes.sql
-- Guarantees:
--   1. Explicitly revokes ALL privileges from the `PUBLIC` pseudo-role and `anon`
--      across ALL 13 tables in `public`.
--   2. Re-asserts explicit column-level ACL hardening on `students`, `attendance`,
--      `attendance_audit_logs`, and `sessions` (`device_fingerprint` hidden;
--      zero client INSERT/UPDATE/REFERENCES on `attendance`, `attendance_audit_logs`,
--      `sessions`).
--   3. Explicitly locks down `EXECUTE` ACLs (`pg_proc.proacl`) on EVERY function in
--      `public` schema so zero function retains default/implicit `PUBLIC` EXECUTE.
--   4. Hardens schema default privileges against future accidental PUBLIC/anon grants.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Exhaustive Table-Level REVOKE From PUBLIC & anon Across ALL 13 Core Tables
-- ----------------------------------------------------------------------------
REVOKE ALL ON TABLE
  public.platform_admins,
  public.platform_audit_logs,
  public.instructors,
  public.courses,
  public.students,
  public.course_enrollments,
  public.sessions,
  public.session_secrets,
  public.attendance,
  public.attendance_audit_logs,
  public.attendance_challenges,
  public.attendance_attempts,
  public.rate_limits
FROM PUBLIC, anon;

-- Server-only tables remain fully revoked from authenticated as well
REVOKE ALL ON TABLE
  public.platform_admins,
  public.platform_audit_logs,
  public.session_secrets,
  public.attendance_challenges,
  public.attendance_attempts,
  public.rate_limits
FROM authenticated;

-- ----------------------------------------------------------------------------
-- 2. Re-Assert Exact Column-Level ACLs on Sensitive & Core Tables
-- ----------------------------------------------------------------------------
REVOKE ALL (
  id, instructor_id, student_code, name, academic_year,
  device_fingerprint, has_device_bound, is_active, created_at, updated_at
) ON public.students FROM PUBLIC, anon, authenticated;

REVOKE ALL ON public.students FROM PUBLIC, anon, authenticated;

GRANT SELECT (
  id, instructor_id, student_code, name, academic_year,
  has_device_bound, is_active, created_at, updated_at
) ON public.students TO authenticated;
GRANT INSERT (id, instructor_id, student_code, name, academic_year, is_active)
  ON public.students TO authenticated;
GRANT UPDATE (student_code, name, academic_year, is_active)
  ON public.students TO authenticated;
GRANT DELETE ON public.students TO authenticated;

REVOKE ALL (
  id, session_id, course_id, student_id, instructor_id,
  status, attendance_source, recorded_by, manual_reason, notes, recorded_at
) ON public.attendance FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.attendance FROM PUBLIC, anon, authenticated;
GRANT SELECT (
  id, session_id, course_id, student_id, instructor_id,
  status, attendance_source, recorded_by, manual_reason, notes, recorded_at
) ON public.attendance TO authenticated;

REVOKE ALL (
  id, attendance_id, session_id, course_id, student_id,
  instructor_id, performed_by, action, reason, created_at
) ON public.attendance_audit_logs FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.attendance_audit_logs FROM PUBLIC, anon, authenticated;
GRANT SELECT (
  id, attendance_id, session_id, course_id, student_id,
  instructor_id, performed_by, action, reason, created_at
) ON public.attendance_audit_logs TO authenticated;

REVOKE ALL (id, course_id, instructor_id, is_active, opened_at, closed_at)
  ON public.sessions FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.sessions FROM PUBLIC, anon, authenticated;
GRANT SELECT (id, course_id, instructor_id, is_active, opened_at, closed_at)
  ON public.sessions TO authenticated;

-- ----------------------------------------------------------------------------
-- 3. Explicit Function `EXECUTE` ACL Hardening (No Implicit/NULL `proacl`)
-- ----------------------------------------------------------------------------
-- Internal / trigger helpers: zero client execution
REVOKE ALL ON FUNCTION public.set_updated_at() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.handle_new_instructor_user() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.sync_attendance_course_and_instructor() FROM PUBLIC, anon, authenticated;

-- RLS helper used in authenticated policies
REVOKE ALL ON FUNCTION public.is_active_instructor() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_active_instructor() TO authenticated;

-- Instructor-owned SECURITY DEFINER RPCs (`authenticated` only; revoked from PUBLIC, anon, service_role)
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

-- Server-only SECURITY DEFINER RPCs (`service_role` only; revoked from PUBLIC, anon, authenticated)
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

-- ----------------------------------------------------------------------------
-- 4. Lock Default Privileges in `public` Against Accidental PUBLIC/anon Grants
-- ----------------------------------------------------------------------------
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  REVOKE ALL ON TABLES FROM PUBLIC, anon;

ALTER DEFAULT PRIVILEGES IN SCHEMA public
  REVOKE ALL ON FUNCTIONS FROM PUBLIC, anon;

ALTER DEFAULT PRIVILEGES IN SCHEMA public
  REVOKE ALL ON SEQUENCES FROM PUBLIC, anon;

COMMIT;

-- ----------------------------------------------------------------------------
-- [STEP C] POSTFLIGHT VERIFICATION (Run after COMMIT; must pass before Packet 05)
-- Expected:
--   1. `public_or_anon_exec_funcs` = 0 rows.
--   2. `public_rel_grants` = 0 rows.
-- ----------------------------------------------------------------------------
SELECT p.proname
FROM pg_catalog.pg_proc p
JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND (
    p.proacl IS NULL
    OR EXISTS (
      SELECT 1
      FROM pg_catalog.aclexplode(p.proacl) a
      WHERE a.grantee = 0::oid
         OR a.grantee = (SELECT oid FROM pg_catalog.pg_roles WHERE rolname = 'anon')
    )
  )
ORDER BY p.proname;

SELECT c.relname
FROM pg_catalog.pg_class c
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
CROSS JOIN LATERAL pg_catalog.aclexplode(COALESCE(c.relacl, ARRAY[]::aclitem[])) a
WHERE n.nspname = 'public'
  AND (
    a.grantee = 0::oid
    OR a.grantee = (SELECT oid FROM pg_catalog.pg_roles WHERE rolname = 'anon')
  );

-- ----------------------------------------------------------------------------
-- RECOVERY INSTRUCTION IF STEP B FAILS:
--   1. Run `ROLLBACK;` to undo the R2.3.2 transaction atomically.
--   2. Inspect missing functions/tables if Step A showed `< 13` tables or `< 16` functions.
-- ----------------------------------------------------------------------------
