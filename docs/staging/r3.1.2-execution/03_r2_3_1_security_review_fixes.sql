-- ============================================================================
-- HADARNI — STAGING EXECUTION PACKET 03
-- Apply R2.3.1 Column-Level Privilege Hardening Migration
-- ============================================================================
-- TARGET STAGING PROJECT : cgkykcofefumexvulbjn (hadarni-staging-r312)
-- FORBIDDEN TARGET       : wbyowihgqhxgyhjkuiwk (Production — NEVER execute here)
-- OPERATOR REQUIREMENT   : Verify Supabase Dashboard shows `cgkykcofefumexvulbjn`
--                          (`hadarni-staging-r312`) BEFORE running.
-- SOURCE AUTHORITY       : supabase/migrations/20261212_r2_3_1_security_review_fixes.sql (verbatim)
-- PREREQUISITE           : Packet 02 (R2.3) completed and verified.
-- DESTRUCTIVE / ACL SUMMARY :
--   - Explicit column-level `REVOKE SELECT/INSERT/UPDATE/REFERENCES` + `REVOKE ALL` on
--     `students`, `attendance`, `attendance_audit_logs`, `sessions` from `PUBLIC, anon, authenticated`.
--   - Re-grants exact `SELECT` (plus allowed `students` `INSERT`/`UPDATE`/`DELETE`) to `authenticated`.
--   - Zero DROP, zero row DELETE, zero TRUNCATE, zero UPDATE.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- [STEP A] PREFLIGHT VERIFICATION (Run alone first & inspect results)
-- Expected:
--   1. `students.has_device_bound` and `public.attendance_audit_logs` exist (from R2.3).
--   2. `attendance.attendance_source`, `recorded_by`, `manual_reason` exist (from R2.3).
-- ----------------------------------------------------------------------------
SELECT pg_catalog.to_regclass('public.attendance_audit_logs') AS audit_table_oid;

SELECT table_name, column_name
FROM information_schema.columns
WHERE table_schema = 'public'
  AND (
    (table_name = 'students' AND column_name = 'has_device_bound')
    OR (table_name = 'attendance' AND column_name IN ('attendance_source', 'recorded_by', 'manual_reason'))
  )
ORDER BY table_name, column_name;

-- ----------------------------------------------------------------------------
-- [STEP B] MIGRATION TRANSACTION (Exact repository SQL; run after Step A)
-- ----------------------------------------------------------------------------
BEGIN;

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

COMMIT;

-- ----------------------------------------------------------------------------
-- [STEP C] POSTFLIGHT VERIFICATION (Run after COMMIT; must pass before Packet 04)
-- Expected:
--   `auth_sel_fp = false`, `auth_sel_bound = true`, `auth_ins_att = false`,
--   `auth_upd_att = false`, `auth_ins_sess = false`, `auth_upd_sess = false`.
-- ----------------------------------------------------------------------------
SELECT
  pg_catalog.has_column_privilege('authenticated', 'public.students', 'device_fingerprint', 'SELECT') AS auth_sel_fp,
  pg_catalog.has_column_privilege('authenticated', 'public.students', 'has_device_bound', 'SELECT') AS auth_sel_bound,
  pg_catalog.has_column_privilege('authenticated', 'public.attendance', 'status', 'INSERT') AS auth_ins_att,
  pg_catalog.has_column_privilege('authenticated', 'public.attendance', 'status', 'UPDATE') AS auth_upd_att,
  pg_catalog.has_column_privilege('authenticated', 'public.sessions', 'is_active', 'INSERT') AS auth_ins_sess,
  pg_catalog.has_column_privilege('authenticated', 'public.sessions', 'is_active', 'UPDATE') AS auth_upd_sess;

-- ----------------------------------------------------------------------------
-- RECOVERY INSTRUCTION IF STEP B FAILS:
--   1. Run `ROLLBACK;` to undo the R2.3.1 transaction atomically.
--   2. Safe to inspect & retry after ensuring Packet 02 (R2.3) committed.
-- ----------------------------------------------------------------------------
