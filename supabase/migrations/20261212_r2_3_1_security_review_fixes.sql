-- ============================================================================
-- HADARNI — R2.3.1 SECURITY REVIEW FIXES MIGRATION
-- Target: Incremental forward migration applied AFTER 20261212_r2_3_security_hardening.sql
-- Guarantees:
--   1. Explicit column-level REVOKE of SELECT/INSERT/UPDATE/REFERENCES on
--      `public.students(device_fingerprint)` from PUBLIC, anon, authenticated.
--   2. Explicit column-level REVOKE of INSERT/UPDATE/REFERENCES on ALL columns
--      of `public.attendance` and `public.sessions` from PUBLIC, anon, authenticated
--      (without relying solely on table-level REVOKE ALL).
--   3. Preserves exact least-privilege SELECT grants needed for UI & Realtime.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. `public.students` — Explicit Column Privilege Revocation & Re-Grant
-- ----------------------------------------------------------------------------
REVOKE SELECT (device_fingerprint),
       INSERT (device_fingerprint),
       UPDATE (device_fingerprint),
       REFERENCES (device_fingerprint)
  ON public.students FROM PUBLIC, anon, authenticated;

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

-- ----------------------------------------------------------------------------
-- 2. `public.attendance` — Explicit Column-Level Write Revocation + SELECT Keep
-- ----------------------------------------------------------------------------
REVOKE INSERT (
  id, session_id, course_id, student_id, instructor_id,
  status, attendance_source, recorded_by, manual_reason, notes, recorded_at
) ON public.attendance FROM PUBLIC, anon, authenticated;

REVOKE UPDATE (
  id, session_id, course_id, student_id, instructor_id,
  status, attendance_source, recorded_by, manual_reason, notes, recorded_at
) ON public.attendance FROM PUBLIC, anon, authenticated;

REVOKE REFERENCES (
  id, session_id, course_id, student_id, instructor_id,
  status, attendance_source, recorded_by, manual_reason, notes, recorded_at
) ON public.attendance FROM PUBLIC, anon, authenticated;

REVOKE SELECT (
  id, session_id, course_id, student_id, instructor_id,
  status, attendance_source, recorded_by, manual_reason, notes, recorded_at
) ON public.attendance FROM PUBLIC, anon, authenticated;

REVOKE ALL ON public.attendance FROM PUBLIC, anon, authenticated;

GRANT SELECT (
  id, session_id, course_id, student_id, instructor_id,
  status, attendance_source, recorded_by, manual_reason, notes, recorded_at
) ON public.attendance TO authenticated;

-- ----------------------------------------------------------------------------
-- 3. `public.attendance_audit_logs` — Explicit Column-Level Write Revocation
-- ----------------------------------------------------------------------------
REVOKE INSERT (
  id, attendance_id, session_id, course_id, student_id,
  instructor_id, performed_by, action, reason, created_at
) ON public.attendance_audit_logs FROM PUBLIC, anon, authenticated;

REVOKE UPDATE (
  id, attendance_id, session_id, course_id, student_id,
  instructor_id, performed_by, action, reason, created_at
) ON public.attendance_audit_logs FROM PUBLIC, anon, authenticated;

REVOKE REFERENCES (
  id, attendance_id, session_id, course_id, student_id,
  instructor_id, performed_by, action, reason, created_at
) ON public.attendance_audit_logs FROM PUBLIC, anon, authenticated;

REVOKE SELECT (
  id, attendance_id, session_id, course_id, student_id,
  instructor_id, performed_by, action, reason, created_at
) ON public.attendance_audit_logs FROM PUBLIC, anon, authenticated;

REVOKE ALL ON public.attendance_audit_logs FROM PUBLIC, anon, authenticated;

GRANT SELECT (
  id, attendance_id, session_id, course_id, student_id,
  instructor_id, performed_by, action, reason, created_at
) ON public.attendance_audit_logs TO authenticated;

-- ----------------------------------------------------------------------------
-- 4. `public.sessions` — Explicit Column-Level Write Revocation + SELECT Keep
-- ----------------------------------------------------------------------------
REVOKE INSERT (id, course_id, instructor_id, is_active, opened_at, closed_at)
  ON public.sessions FROM PUBLIC, anon, authenticated;

REVOKE UPDATE (id, course_id, instructor_id, is_active, opened_at, closed_at)
  ON public.sessions FROM PUBLIC, anon, authenticated;

REVOKE REFERENCES (id, course_id, instructor_id, is_active, opened_at, closed_at)
  ON public.sessions FROM PUBLIC, anon, authenticated;

REVOKE SELECT (id, course_id, instructor_id, is_active, opened_at, closed_at)
  ON public.sessions FROM PUBLIC, anon, authenticated;

REVOKE ALL ON public.sessions FROM PUBLIC, anon, authenticated;

GRANT SELECT (id, course_id, instructor_id, is_active, opened_at, closed_at)
  ON public.sessions TO authenticated;
