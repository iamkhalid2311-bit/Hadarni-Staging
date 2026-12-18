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
