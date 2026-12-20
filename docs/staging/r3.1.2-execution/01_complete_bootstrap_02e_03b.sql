-- ============================================================================
-- HADARNI — STAGING EXECUTION PACKET 01
-- Complete Missing Clean-Rebuild Bootstrap Items (02e + 03b)
-- ============================================================================
-- TARGET STAGING PROJECT : cgkykcofefumexvulbjn (hadarni-staging-r312)
-- FORBIDDEN TARGET       : wbyowihgqhxgyhjkuiwk (Production — NEVER execute here)
-- OPERATOR REQUIREMENT   : Verify Supabase Dashboard URL / Project Switcher shows
--                          `cgkykcofefumexvulbjn` (`hadarni-staging-r312`) BEFORE running.
-- SOURCE AUTHORITIES     :
--   - supabase/schema/02_functions_triggers.sql (L306-L346)
--   - supabase/schema/03_rls_grants.sql (L45, L53, L61, L103-105, L121-123, L152-154, L219-220)
-- WHY THIS PACKET EXISTS :
--   Staging already has 00_extensions, 01_tables, 02a-02d, and 03a_rls_and_revokes.
--   Because 03a already created the SELECT/INSERT/UPDATE grants & policies, this
--   packet applies ONLY the unapplied DELETE-related bootstrap objects without
--   replaying existing policies. (Transient pre-R2.3 sessions/attendance direct-write
--   policies from 03_rls_grants.sql are intentionally omitted because Packet 02 drops them.)
-- DESTRUCTIVE / ACL SUMMARY :
--   - Function definition: `delete_instructor_student_safe(UUID)` contains `DELETE FROM`
--     statements inside its PL/pgSQL body; NO rows are deleted during migration.
--     At runtime, deletes only one instructor-owned student without attendance history.
--   - Grants: `GRANT DELETE` on `courses`, `students`, `course_enrollments` to `authenticated`.
--   - Policies: `courses_delete_own`, `students_delete_own`, `enrollments_delete_own`.
--   - Function ACLs: `REVOKE ALL ... FROM PUBLIC, anon` + `GRANT EXECUTE ... TO authenticated`.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- [STEP A] PREFLIGHT VERIFICATION (Run alone first & inspect results)
-- Expected:
--   1. Applied bootstrap migrations include `03a_rls_and_revokes` (7 rows).
--   2. `delete_instructor_student_safe` is absent (0 rows).
--   3. Existing policies count on `public` = 13 and zero DELETE policies (0 rows).
-- ----------------------------------------------------------------------------
SELECT version, name
FROM supabase_migrations.schema_migrations
ORDER BY version;

SELECT p.proname
FROM pg_catalog.pg_proc p
JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname = 'delete_instructor_student_safe';

SELECT tablename, policyname, cmd
FROM pg_catalog.pg_policies
WHERE schemaname = 'public'
ORDER BY tablename, policyname;

-- ----------------------------------------------------------------------------
-- [STEP B] MIGRATION TRANSACTION (Run ONLY after Step A passes)
-- ----------------------------------------------------------------------------
BEGIN;

-- 8. Safe Student Deletion (protects historical attendance; removes unrecorded student cleanly)
CREATE OR REPLACE FUNCTION public.delete_instructor_student_safe(
  p_student_id UUID
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid UUID := auth.uid();
BEGIN
  IF v_uid IS NULL OR NOT public.is_active_instructor() THEN
    RAISE EXCEPTION 'UNAUTHORIZED_INSTRUCTOR';
  END IF;

  IF p_student_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.students s
    WHERE s.id = p_student_id
      AND s.instructor_id = v_uid
  ) THEN
    RAISE EXCEPTION 'STUDENT_NOT_OWNED';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.attendance a
    WHERE a.student_id = p_student_id
      AND a.instructor_id = v_uid
  ) THEN
    RAISE EXCEPTION 'STUDENT_HAS_ATTENDANCE_HISTORY';
  END IF;

  DELETE FROM public.attendance_challenges
  WHERE student_id = p_student_id AND instructor_id = v_uid;

  DELETE FROM public.course_enrollments
  WHERE student_id = p_student_id AND instructor_id = v_uid;

  DELETE FROM public.students
  WHERE id = p_student_id AND instructor_id = v_uid;
END;
$$;

GRANT DELETE ON public.courses TO authenticated;
GRANT DELETE ON public.students TO authenticated;
GRANT DELETE ON public.course_enrollments TO authenticated;

CREATE POLICY courses_delete_own ON public.courses
  FOR DELETE TO authenticated
  USING (public.is_active_instructor() AND auth.uid() = instructor_id);

CREATE POLICY students_delete_own ON public.students
  FOR DELETE TO authenticated
  USING (public.is_active_instructor() AND auth.uid() = instructor_id);

CREATE POLICY enrollments_delete_own ON public.course_enrollments
  FOR DELETE TO authenticated
  USING (public.is_active_instructor() AND auth.uid() = instructor_id);

REVOKE ALL ON FUNCTION public.delete_instructor_student_safe(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_instructor_student_safe(UUID) TO authenticated;

COMMIT;

-- ----------------------------------------------------------------------------
-- [STEP C] POSTFLIGHT VERIFICATION (Run after COMMIT; must pass before Packet 02)
-- Expected:
--   1. `delete_instructor_student_safe(p_student_id uuid)` exists with
--      `anon_exec = false`, `auth_exec = true`.
--   2. 3 DELETE policies exist (`courses_delete_own`, `students_delete_own`,
--      `enrollments_delete_own`).
--   3. `authenticated` holds `DELETE` privilege on `courses`, `students`,
--      and `course_enrollments`.
-- ----------------------------------------------------------------------------
SELECT
  p.proname,
  pg_catalog.pg_get_function_identity_arguments(p.oid) AS args,
  pg_catalog.has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_exec,
  pg_catalog.has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth_exec,
  p.proacl
FROM pg_catalog.pg_proc p
JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname = 'delete_instructor_student_safe';

SELECT tablename, policyname, cmd
FROM pg_catalog.pg_policies
WHERE schemaname = 'public'
  AND cmd = 'DELETE'
ORDER BY tablename, policyname;

SELECT table_name, grantee, privilege_type
FROM information_schema.table_privileges
WHERE table_schema = 'public'
  AND grantee = 'authenticated'
  AND privilege_type = 'DELETE'
ORDER BY table_name;

-- ----------------------------------------------------------------------------
-- RECOVERY INSTRUCTION IF STEP B FAILS:
--   1. Run `ROLLBACK;` in SQL Editor if the transaction remained open/aborted.
--   2. Inspect the exact PostgreSQL error (do NOT proceed to Packet 02).
--   3. Retry this packet cleanly once fixed (if a policy already exists, verify
--      with Step A whether part of 03b was previously applied outside `03a`).
-- ----------------------------------------------------------------------------
