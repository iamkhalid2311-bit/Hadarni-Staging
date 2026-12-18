-- ============================================================================
-- REVISION 6.1 — PROPOSAL ONLY (DO NOT EXECUTE ON PRODUCTION)
-- File: supabase/migrations/phase-1-database-security-proposal.sql
-- Target: Multi-Tenant SaaS Isolation (Model A: Per-Instructor Ownership)
--
-- Targeted Corrections in Revision 6.1:
--   1. Eliminates `COALESCE(ac.student_id, s.id)` masking in `Step 0h` and
--      `Step 4e` for `public.attendance_challenges`: when both `student_code`
--      and `student_id` exist, strictly verifies `ac.student_id` points to a
--      student whose `students.student_code = ac.student_code`, matching session
--      instructor & course enrollment, blocking immediately with MIGRATION_BLOCKED
--      on any conflict (zero overwriting, zero deletion, zero fallback).
--   2. Assigns missing `student_id` (when `ac.student_id IS NULL`) ONLY after
--      verifying an exact 1-to-1 match, and enforces a final pre-NOT-NULL &
--      pre-DROP check validating `ac.student_id = students.id` and `student_code`.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 0. PRE-FLIGHT CATALOG INVENTORY & INTEGRITY CHECKS (Zero silent data deletion)
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_orphan_courses INT;
  v_orphan_students INT;
  v_shared_students INT;
  v_bad_enrollments INT;
  v_null_session_courses INT;
  v_bad_sessions INT;
  v_bad_attendance INT;
  v_bad_attendance_status INT;
  v_dup_attendance INT;
  v_secret_conflicts INT;
  v_bad_challenges INT;
  v_bad_attempts INT;
  v_unknown_fk RECORD;
  v_dep RECORD;
  v_existing_con RECORD;
  v_existing_pol RECORD;
  v_existing_idx RECORD;
  v_existing_fn RECORD;
BEGIN
  -- Verify baseline required tables exist before migrating
  IF to_regclass('public.instructors') IS NULL
     OR to_regclass('public.courses') IS NULL
     OR to_regclass('public.students') IS NULL
     OR to_regclass('public.course_enrollments') IS NULL
     OR to_regclass('public.sessions') IS NULL
     OR to_regclass('public.attendance') IS NULL THEN
    RAISE EXCEPTION 'MIGRATION_BLOCKED: Missing one or more baseline Hadarni tables in schema public.';
  END IF;

  -- 0a. Courses with missing or invalid instructor_id
  SELECT COUNT(*) INTO v_orphan_courses
  FROM public.courses c
  WHERE c.instructor_id IS NULL
     OR NOT EXISTS (SELECT 1 FROM public.instructors i WHERE i.id = c.instructor_id);

  IF v_orphan_courses > 0 THEN
    RAISE EXCEPTION
      'MIGRATION_BLOCKED: % course row(s) have NULL or invalid instructor_id.',
      v_orphan_courses;
  END IF;

  -- 0b. Students with zero enrollments cannot have a deterministic instructor_id
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'course_enrollments' AND column_name = 'student_code'
  ) THEN
    SELECT COUNT(*) INTO v_orphan_students
    FROM public.students s
    WHERE NOT EXISTS (
      SELECT 1 FROM public.course_enrollments ce
      WHERE ce.student_code = s.student_code
    );

    IF v_orphan_students > 0 THEN
      RAISE EXCEPTION
        'MIGRATION_BLOCKED: % orphan student row(s) have 0 enrollments and no deterministic instructor_id.',
        v_orphan_students;
    END IF;

    -- 0c. Students enrolled across multiple instructors cannot be merged/assigned automatically
    SELECT COUNT(*) INTO v_shared_students
    FROM (
      SELECT ce.student_code
      FROM public.course_enrollments ce
      JOIN public.courses c ON c.id = ce.course_id
      GROUP BY ce.student_code
      HAVING COUNT(DISTINCT c.instructor_id) > 1
    ) shared;

    IF v_shared_students > 0 THEN
      RAISE EXCEPTION
        'MIGRATION_BLOCKED: % student_code(s) are enrolled under >1 instructor. Split per-instructor records manually before migrating.',
        v_shared_students;
    END IF;

    -- 0d. Enrollments missing valid course or student
    SELECT COUNT(*) INTO v_bad_enrollments
    FROM public.course_enrollments ce
    WHERE ce.course_id IS NULL
       OR ce.student_code IS NULL
       OR NOT EXISTS (SELECT 1 FROM public.courses c WHERE c.id = ce.course_id)
       OR NOT EXISTS (SELECT 1 FROM public.students s WHERE s.student_code = ce.student_code);

    IF v_bad_enrollments > 0 THEN
      RAISE EXCEPTION
        'MIGRATION_BLOCKED: % course_enrollments row(s) reference missing course or student.',
        v_bad_enrollments;
    END IF;
  END IF;

  -- 0e. Sessions with NULL or invalid course_id
  SELECT COUNT(*) INTO v_null_session_courses
  FROM public.sessions WHERE course_id IS NULL;

  SELECT COUNT(*) INTO v_bad_sessions
  FROM public.sessions s
  WHERE NOT EXISTS (SELECT 1 FROM public.courses c WHERE c.id = s.course_id);

  IF v_null_session_courses > 0 OR v_bad_sessions > 0 THEN
    RAISE EXCEPTION
      'MIGRATION_BLOCKED: % session(s) have NULL course_id and % reference missing courses.',
      v_null_session_courses, v_bad_sessions;
  END IF;

  -- 0f. Attendance integrity check (must match an enrollment in the session's EXACT course)
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'attendance' AND column_name = 'student_code'
  ) THEN
    SELECT COUNT(*) INTO v_bad_attendance
    FROM public.attendance a
    LEFT JOIN public.sessions sess ON sess.id = a.session_id
    LEFT JOIN public.courses c ON c.id = sess.course_id
    LEFT JOIN public.students s ON s.student_code = a.student_code
    WHERE a.session_id IS NULL
       OR a.student_code IS NULL
       OR sess.id IS NULL
       OR c.id IS NULL
       OR s.student_code IS NULL
       OR NOT EXISTS (
         SELECT 1
         FROM public.course_enrollments ce
         JOIN public.courses c2 ON c2.id = ce.course_id
         WHERE ce.course_id = sess.course_id
           AND ce.student_code = a.student_code
           AND c2.instructor_id = c.instructor_id
       );

    IF v_bad_attendance > 0 THEN
      RAISE EXCEPTION
        'MIGRATION_BLOCKED: % attendance row(s) do not match a valid session, student, and course_enrollment for that session course.',
        v_bad_attendance;
    END IF;

    SELECT COUNT(*) INTO v_dup_attendance
    FROM (
      SELECT session_id, student_code
      FROM public.attendance
      GROUP BY session_id, student_code
      HAVING COUNT(*) > 1
    ) dups;

    IF v_dup_attendance > 0 THEN
      RAISE EXCEPTION
        'MIGRATION_BLOCKED: % duplicate (session_id, student_code) attendance pair(s) exist.',
        v_dup_attendance;
    END IF;
  END IF;

  -- 0f-2. Attendance status values MUST comply before adding & validating CHECK constraint
  SELECT COUNT(*) INTO v_bad_attendance_status
  FROM public.attendance a
  WHERE a.status IS NULL
     OR a.status NOT IN ('present', 'manual', 'absent');

  IF v_bad_attendance_status > 0 THEN
    RAISE EXCEPTION
      'MIGRATION_BLOCKED: % attendance row(s) have NULL or invalid status (allowed: present, manual, absent). Normalize before migrating.',
      v_bad_attendance_status;
  END IF;

  -- 0g. Verify pre-existing session_secrets match sessions.secret_key
  IF to_regclass('public.session_secrets') IS NOT NULL
     AND EXISTS (
       SELECT 1 FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'sessions' AND column_name = 'secret_key'
     ) THEN
    SELECT COUNT(*) INTO v_secret_conflicts
    FROM public.sessions s
    JOIN public.session_secrets ss ON ss.session_id = s.id
    WHERE s.secret_key IS NOT NULL
      AND ss.secret_key IS DISTINCT FROM s.secret_key;

    IF v_secret_conflicts > 0 THEN
      RAISE EXCEPTION
        'MIGRATION_BLOCKED: % session(s) have mismatched secret_key between sessions and session_secrets.',
        v_secret_conflicts;
    END IF;
  END IF;

  -- 0h. Check attendance_challenges attribution across ALL possible schema states
  --     (uses dynamic SQL so missing/dropped columns never cause parse errors;
  --      enforces strict student_id <-> student_code consistency if both exist;
  --      never deletes rows, overwrites mismatched student_id, or guesses)
  IF to_regclass('public.attendance_challenges') IS NOT NULL THEN
    DECLARE
      v_ac_has_code BOOLEAN;
      v_ac_has_student_id BOOLEAN;
      v_ac_has_instructor_id BOOLEAN;
      v_stu_has_id BOOLEAN;
      v_stu_has_instructor_id BOOLEAN;
      v_ce_has_code BOOLEAN;
    BEGIN
      SELECT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'attendance_challenges' AND column_name = 'student_code'
      ) INTO v_ac_has_code;

      SELECT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'attendance_challenges' AND column_name = 'student_id'
      ) INTO v_ac_has_student_id;

      SELECT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'attendance_challenges' AND column_name = 'instructor_id'
      ) INTO v_ac_has_instructor_id;

      SELECT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'students' AND column_name = 'id'
      ) INTO v_stu_has_id;

      SELECT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'students' AND column_name = 'instructor_id'
      ) INTO v_stu_has_instructor_id;

      SELECT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'course_enrollments' AND column_name = 'student_code'
      ) INTO v_ce_has_code;

      IF NOT v_ac_has_code AND (NOT v_ac_has_student_id OR NOT v_ac_has_instructor_id) THEN
        RAISE EXCEPTION
          'MIGRATION_BLOCKED: public.attendance_challenges has unsupported schema (missing both student_code and student_id/instructor_id).';
      ELSIF v_ac_has_code AND v_ac_has_student_id THEN
        -- Both student_code AND student_id columns exist:
        -- 1) Any existing non-null student_id MUST match students.id, students.student_code = ac.student_code, instructor, and enrollment.
        -- 2) Any row with student_id IS NULL MUST have an exact 1-to-1 match via student_code within instructor & course enrollment.
        IF NOT v_stu_has_id THEN
          EXECUTE $sql$
            SELECT COUNT(*)
            FROM public.attendance_challenges ac
            WHERE ac.student_id IS NOT NULL
          $sql$ INTO v_bad_challenges;

          IF v_bad_challenges > 0 THEN
            RAISE EXCEPTION
              'MIGRATION_BLOCKED: % attendance_challenges row(s) have pre-existing student_id before students.id exists.',
              v_bad_challenges;
          END IF;
        END IF;

        IF v_stu_has_id AND v_stu_has_instructor_id AND NOT v_ce_has_code THEN
          EXECUTE $sql$
            SELECT COUNT(*)
            FROM public.attendance_challenges ac
            LEFT JOIN public.sessions sess ON sess.id = ac.session_id
            LEFT JOIN public.courses c ON c.id = sess.course_id
            LEFT JOIN public.students st_by_id ON st_by_id.id = ac.student_id
            WHERE ac.session_id IS NULL
               OR ac.student_code IS NULL
               OR sess.id IS NULL
               OR c.id IS NULL
               OR c.instructor_id IS NULL
               OR (
                 ac.student_id IS NOT NULL AND (
                   st_by_id.id IS NULL
                   OR st_by_id.student_code IS DISTINCT FROM ac.student_code
                   OR st_by_id.instructor_id IS DISTINCT FROM c.instructor_id
                   OR NOT EXISTS (
                     SELECT 1
                     FROM public.course_enrollments ce
                     WHERE ce.course_id = sess.course_id
                       AND ce.student_id = st_by_id.id
                   )
                 )
               )
               OR (
                 ac.student_id IS NULL AND (
                   SELECT COUNT(*)
                   FROM public.students s
                   JOIN public.course_enrollments ce
                     ON ce.course_id = sess.course_id
                    AND ce.student_id = s.id
                   WHERE s.student_code = ac.student_code
                     AND s.instructor_id = c.instructor_id
                 ) <> 1
               )
          $sql$ INTO v_bad_challenges;
        ELSIF v_stu_has_id AND v_stu_has_instructor_id AND v_ce_has_code THEN
          EXECUTE $sql$
            SELECT COUNT(*)
            FROM public.attendance_challenges ac
            LEFT JOIN public.sessions sess ON sess.id = ac.session_id
            LEFT JOIN public.courses c ON c.id = sess.course_id
            LEFT JOIN public.students st_by_id ON st_by_id.id = ac.student_id
            WHERE ac.session_id IS NULL
               OR ac.student_code IS NULL
               OR sess.id IS NULL
               OR c.id IS NULL
               OR c.instructor_id IS NULL
               OR (
                 ac.student_id IS NOT NULL AND (
                   st_by_id.id IS NULL
                   OR st_by_id.student_code IS DISTINCT FROM ac.student_code
                   OR st_by_id.instructor_id IS DISTINCT FROM c.instructor_id
                   OR NOT EXISTS (
                     SELECT 1
                     FROM public.course_enrollments ce
                     WHERE ce.course_id = sess.course_id
                       AND ce.student_code = st_by_id.student_code
                   )
                 )
               )
               OR (
                 ac.student_id IS NULL AND (
                   SELECT COUNT(*)
                   FROM public.students s
                   JOIN public.course_enrollments ce
                     ON ce.course_id = sess.course_id
                    AND ce.student_code = s.student_code
                   WHERE s.student_code = ac.student_code
                     AND s.instructor_id = c.instructor_id
                 ) <> 1
               )
          $sql$ INTO v_bad_challenges;
        ELSIF v_stu_has_id THEN
          -- students.id exists without students.instructor_id yet, plus course_enrollments(student_code)
          EXECUTE $sql$
            SELECT COUNT(*)
            FROM public.attendance_challenges ac
            LEFT JOIN public.sessions sess ON sess.id = ac.session_id
            LEFT JOIN public.courses c ON c.id = sess.course_id
            LEFT JOIN public.students st_by_id ON st_by_id.id = ac.student_id
            WHERE ac.session_id IS NULL
               OR ac.student_code IS NULL
               OR sess.id IS NULL
               OR c.id IS NULL
               OR c.instructor_id IS NULL
               OR (
                 ac.student_id IS NOT NULL AND (
                   st_by_id.id IS NULL
                   OR st_by_id.student_code IS DISTINCT FROM ac.student_code
                   OR NOT EXISTS (
                     SELECT 1
                     FROM public.course_enrollments ce
                     WHERE ce.course_id = sess.course_id
                       AND ce.student_code = st_by_id.student_code
                   )
                 )
               )
               OR (
                 ac.student_id IS NULL AND (
                   SELECT COUNT(*)
                   FROM public.students s
                   JOIN public.course_enrollments ce
                     ON ce.course_id = sess.course_id
                    AND ce.student_code = s.student_code
                   WHERE s.student_code = ac.student_code
                 ) <> 1
               )
          $sql$ INTO v_bad_challenges;
        ELSE
          -- Baseline students (no id yet) -> all ac rows must have ac.student_id NULL and 1-to-1 student_code match
          EXECUTE $sql$
            SELECT COUNT(*)
            FROM public.attendance_challenges ac
            LEFT JOIN public.sessions sess ON sess.id = ac.session_id
            LEFT JOIN public.courses c ON c.id = sess.course_id
            WHERE ac.session_id IS NULL
               OR ac.student_code IS NULL
               OR ac.student_id IS NOT NULL
               OR sess.id IS NULL
               OR c.id IS NULL
               OR c.instructor_id IS NULL
               OR NOT EXISTS (
                 SELECT 1
                 FROM public.students s
                 JOIN public.course_enrollments ce
                   ON ce.course_id = sess.course_id
                  AND ce.student_code = s.student_code
                 WHERE s.student_code = ac.student_code
               )
          $sql$ INTO v_bad_challenges;
        END IF;

        IF v_ac_has_instructor_id AND v_bad_challenges = 0 THEN
          EXECUTE $sql$
            SELECT COUNT(*)
            FROM public.attendance_challenges ac
            JOIN public.sessions sess ON sess.id = ac.session_id
            JOIN public.courses c ON c.id = sess.course_id
            WHERE ac.instructor_id IS NOT NULL
              AND ac.instructor_id IS DISTINCT FROM c.instructor_id
          $sql$ INTO v_bad_challenges;
        END IF;

        IF v_bad_challenges > 0 THEN
          RAISE EXCEPTION
            'MIGRATION_BLOCKED: % attendance_challenges row(s) have conflicting student_id/student_code or unattributable references.',
            v_bad_challenges;
        END IF;
      ELSIF v_ac_has_code THEN
        -- Legacy schema (student_code only, no student_id yet): attribute strictly via session -> course instructor -> enrollment
        IF v_stu_has_instructor_id AND NOT v_ce_has_code THEN
          EXECUTE $sql$
            SELECT COUNT(*)
            FROM public.attendance_challenges ac
            LEFT JOIN public.sessions sess ON sess.id = ac.session_id
            LEFT JOIN public.courses c ON c.id = sess.course_id
            WHERE ac.session_id IS NULL
               OR ac.student_code IS NULL
               OR sess.id IS NULL
               OR c.id IS NULL
               OR c.instructor_id IS NULL
               OR (
                 SELECT COUNT(*)
                 FROM public.students s
                 JOIN public.course_enrollments ce
                   ON ce.course_id = sess.course_id
                  AND ce.student_id = s.id
                 WHERE s.student_code = ac.student_code
                   AND s.instructor_id = c.instructor_id
               ) <> 1
          $sql$ INTO v_bad_challenges;
        ELSIF v_stu_has_instructor_id AND v_ce_has_code THEN
          EXECUTE $sql$
            SELECT COUNT(*)
            FROM public.attendance_challenges ac
            LEFT JOIN public.sessions sess ON sess.id = ac.session_id
            LEFT JOIN public.courses c ON c.id = sess.course_id
            WHERE ac.session_id IS NULL
               OR ac.student_code IS NULL
               OR sess.id IS NULL
               OR c.id IS NULL
               OR c.instructor_id IS NULL
               OR (
                 SELECT COUNT(*)
                 FROM public.students s
                 JOIN public.course_enrollments ce
                   ON ce.course_id = sess.course_id
                  AND ce.student_code = s.student_code
                 WHERE s.student_code = ac.student_code
                   AND s.instructor_id = c.instructor_id
               ) <> 1
          $sql$ INTO v_bad_challenges;
        ELSE
          -- Baseline students (no instructor_id yet) + course_enrollments(student_code);
          -- Step 0c already guarantees no student_code is shared across >1 instructor.
          EXECUTE $sql$
            SELECT COUNT(*)
            FROM public.attendance_challenges ac
            LEFT JOIN public.sessions sess ON sess.id = ac.session_id
            LEFT JOIN public.courses c ON c.id = sess.course_id
            WHERE ac.session_id IS NULL
               OR ac.student_code IS NULL
               OR sess.id IS NULL
               OR c.id IS NULL
               OR c.instructor_id IS NULL
               OR NOT EXISTS (
                 SELECT 1
                 FROM public.students s
                 JOIN public.course_enrollments ce
                   ON ce.course_id = sess.course_id
                  AND ce.student_code = s.student_code
                 WHERE s.student_code = ac.student_code
               )
          $sql$ INTO v_bad_challenges;
        END IF;

        IF v_ac_has_instructor_id AND v_bad_challenges = 0 THEN
          EXECUTE $sql$
            SELECT COUNT(*)
            FROM public.attendance_challenges ac
            JOIN public.sessions sess ON sess.id = ac.session_id
            JOIN public.courses c ON c.id = sess.course_id
            WHERE ac.instructor_id IS NOT NULL
              AND ac.instructor_id IS DISTINCT FROM c.instructor_id
          $sql$ INTO v_bad_challenges;
        END IF;

        IF v_bad_challenges > 0 THEN
          RAISE EXCEPTION
            'MIGRATION_BLOCKED: % attendance_challenges row(s) with student_code are unattributable or ambiguous. Export/archive before retrying.',
            v_bad_challenges;
        END IF;
      ELSE
        -- Post-student_code schema (e.g. re-run): validate existing student_id/instructor_id rows
        EXECUTE $sql$
          SELECT COUNT(*)
          FROM public.attendance_challenges ac
          LEFT JOIN public.sessions sess ON sess.id = ac.session_id
          LEFT JOIN public.courses c ON c.id = sess.course_id
          LEFT JOIN public.students st ON st.id = ac.student_id
          WHERE ac.session_id IS NULL
             OR ac.student_id IS NULL
             OR sess.id IS NULL
             OR c.id IS NULL
             OR st.id IS NULL
             OR st.instructor_id <> c.instructor_id
             OR (ac.instructor_id IS NOT NULL AND ac.instructor_id <> c.instructor_id)
             OR NOT EXISTS (
               SELECT 1
               FROM public.course_enrollments ce
               WHERE ce.course_id = sess.course_id
                 AND ce.student_id = ac.student_id
             )
        $sql$ INTO v_bad_challenges;

        IF v_bad_challenges > 0 THEN
          RAISE EXCEPTION
            'MIGRATION_BLOCKED: % attendance_challenges row(s) fail session/student/enrollment integrity checks.',
            v_bad_challenges;
        END IF;
      END IF;
    END;
  END IF;

  -- 0i. Check attendance_attempts session references
  IF to_regclass('public.attendance_attempts') IS NOT NULL THEN
    SELECT COUNT(*) INTO v_bad_attempts
    FROM public.attendance_attempts aa
    WHERE aa.session_id IS NULL
       OR NOT EXISTS (SELECT 1 FROM public.sessions s WHERE s.id = aa.session_id);

    IF v_bad_attempts > 0 THEN
      RAISE EXCEPTION
        'MIGRATION_BLOCKED: % attendance_attempts row(s) reference missing sessions.',
        v_bad_attempts;
    END IF;
  END IF;

  -- 0j. Comprehensive dependency & FK checks before altering PKs, FKs, or dropping columns
  -- Inbound FKs from ANY schema/table targeting altered tables must belong to known Hadarni tables
  FOR v_unknown_fk IN
    SELECT
      con.conname,
      con.conrelid::regclass::text AS table_name,
      con.confrelid::regclass::text AS target_table
    FROM pg_constraint con
    WHERE con.contype = 'f'
      AND con.confrelid = ANY (pg_catalog.array_remove(ARRAY[
        'public.instructors'::regclass,
        'public.courses'::regclass,
        'public.students'::regclass,
        'public.course_enrollments'::regclass,
        'public.sessions'::regclass,
        'public.attendance'::regclass,
        to_regclass('public.session_secrets'),
        to_regclass('public.attendance_challenges'),
        to_regclass('public.attendance_attempts')
      ], NULL))
      AND con.conrelid::regclass::text NOT IN (
        'public.courses',
        'public.students',
        'public.course_enrollments',
        'public.sessions',
        'public.session_secrets',
        'public.attendance',
        'public.attendance_challenges',
        'public.attendance_attempts',
        'public.platform_audit_logs'
      )
  LOOP
    RAISE EXCEPTION
      'MIGRATION_BLOCKED: Unhandled inbound FK "%" on "%" references altered table "%".',
      v_unknown_fk.conname, v_unknown_fk.table_name, v_unknown_fk.target_table;
  END LOOP;

  -- Block any unexpected FK referencing public.attendance directly (only sessions/students/enrollments expected outbound)
  FOR v_unknown_fk IN
    SELECT con.conname, con.conrelid::regclass::text AS table_name
    FROM pg_constraint con
    WHERE con.contype = 'f'
      AND con.confrelid = 'public.attendance'::regclass
  LOOP
    RAISE EXCEPTION
      'MIGRATION_BLOCKED: Unexpected inbound FK "%" on "%" references public.attendance.',
      v_unknown_fk.conname, v_unknown_fk.table_name;
  END LOOP;

  -- Outbound FKs on all altered tables (including pre-existing ephemeral tables)
  FOR v_unknown_fk IN
    SELECT
      con.conname,
      con.conrelid::regclass::text AS table_name,
      con.confrelid::regclass::text AS ref_table
    FROM pg_constraint con
    WHERE con.contype = 'f'
      AND con.conrelid = ANY (pg_catalog.array_remove(ARRAY[
        'public.courses'::regclass,
        'public.students'::regclass,
        'public.course_enrollments'::regclass,
        'public.sessions'::regclass,
        'public.attendance'::regclass,
        to_regclass('public.session_secrets'),
        to_regclass('public.attendance_challenges'),
        to_regclass('public.attendance_attempts')
      ], NULL))
      AND con.confrelid::regclass::text NOT IN (
        'public.instructors',
        'public.courses',
        'public.students',
        'public.course_enrollments',
        'public.sessions'
      )
  LOOP
    RAISE EXCEPTION
      'MIGRATION_BLOCKED: Unexpected outbound FK "%" on "%" references "%".',
      v_unknown_fk.conname, v_unknown_fk.table_name, v_unknown_fk.ref_table;
  END LOOP;

  -- Views, materialized views, rules, or generated columns depending on dropped child student_code columns
  FOR v_dep IN
    SELECT
      d.refobjid::regclass::text AS table_name,
      a.attname AS column_name,
      COALESCE(v.relname, c_obj.relname, con.conname, 'dependent_object') AS dep_name,
      d.classid::regclass::text AS dep_kind
    FROM pg_depend d
    JOIN pg_attribute a ON a.attrelid = d.refobjid AND a.attnum = d.refobjsubid
    LEFT JOIN pg_rewrite rw ON d.classid = 'pg_rewrite'::regclass AND rw.oid = d.objid
    LEFT JOIN pg_class v ON v.oid = rw.ev_class AND v.relkind IN ('v', 'm')
    LEFT JOIN pg_class c_obj ON d.classid = 'pg_class'::regclass AND c_obj.oid = d.objid
    LEFT JOIN pg_constraint con ON d.classid = 'pg_constraint'::regclass AND con.oid = d.objid AND con.contype NOT IN ('p', 'f', 'u')
    WHERE d.refobjid = ANY (pg_catalog.array_remove(ARRAY[
      'public.course_enrollments'::regclass,
      'public.attendance'::regclass,
      to_regclass('public.attendance_challenges')
    ], NULL))
      AND a.attname = 'student_code'
      AND (
        v.oid IS NOT NULL
        OR c_obj.oid IS NOT NULL
        OR con.oid IS NOT NULL
      )
  LOOP
    RAISE EXCEPTION
      'MIGRATION_BLOCKED: Object "%" (%) depends on dropped column "%.%". Resolve without blind CASCADE.',
      v_dep.dep_name, v_dep.dep_kind, v_dep.table_name, v_dep.column_name;
  END LOOP;

  -- Custom non-internal triggers bound specifically to columns/tables undergoing PK or column removal
  FOR v_dep IN
    SELECT tg.tgrelid::regclass::text AS table_name, tg.tgname
    FROM pg_trigger tg
    WHERE NOT tg.tgisinternal
      AND tg.tgrelid = ANY (pg_catalog.array_remove(ARRAY[
        'public.students'::regclass,
        'public.course_enrollments'::regclass,
        'public.attendance'::regclass,
        to_regclass('public.attendance_challenges')
      ], NULL))
      AND tg.tgname NOT IN ('trg_students_updated_at', 'trg_attendance_sync_course_instructor')
      AND (
        tg.tgattr = ''::int2vector
        OR EXISTS (
          SELECT 1
          FROM pg_attribute a
          WHERE a.attrelid = tg.tgrelid
            AND a.attnum = ANY (tg.tgattr)
            AND a.attname = 'student_code'
        )
      )
  LOOP
    RAISE EXCEPTION
      'MIGRATION_BLOCKED: Unexpected trigger "%" on "%" may conflict with PK/student_code changes.',
      v_dep.tgname, v_dep.table_name;
  END LOOP;

  -- 0k. Catalog inventory logs (constraints, policies, indexes, functions)
  FOR v_existing_con IN
    SELECT conrelid::regclass::text AS tbl, conname, contype, pg_get_constraintdef(oid) AS def
    FROM pg_constraint
    WHERE connamespace = 'public'::regnamespace
    ORDER BY tbl, contype, conname
  LOOP
    RAISE NOTICE 'INVENTORY_CONSTRAINT: % | % (%) -> %', v_existing_con.tbl, v_existing_con.conname, v_existing_con.contype, v_existing_con.def;
  END LOOP;
  FOR v_existing_pol IN
    SELECT tablename, policyname, cmd
    FROM pg_policies
    WHERE schemaname = 'public'
    ORDER BY tablename, policyname
  LOOP
    RAISE NOTICE 'INVENTORY_POLICY: %.% (%)', v_existing_pol.tablename, v_existing_pol.policyname, v_existing_pol.cmd;
  END LOOP;

  FOR v_existing_idx IN
    SELECT tablename, indexname
    FROM pg_indexes
    WHERE schemaname = 'public'
    ORDER BY tablename, indexname
  LOOP
    RAISE NOTICE 'INVENTORY_INDEX: %.%', v_existing_idx.tablename, v_existing_idx.indexname;
  END LOOP;

  FOR v_existing_fn IN
    SELECT p.proname, pg_get_function_identity_arguments(p.oid) AS args, p.prosecdef
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
    ORDER BY p.proname
  LOOP
    RAISE NOTICE 'INVENTORY_FUNCTION: public.%(%) secdef=%', v_existing_fn.proname, v_existing_fn.args, v_existing_fn.prosecdef;
  END LOOP;
END $$;

-- ----------------------------------------------------------------------------
-- 1. PLATFORM ADMINS, AUDIT LOG & INSTRUCTOR ACCOUNT STATUS
-- ----------------------------------------------------------------------------

-- Isolated platform owner table (bootstrapped only by DB owner / SQL Editor)
CREATE TABLE IF NOT EXISTS public.platform_admins (
  user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE RESTRICT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by UUID REFERENCES auth.users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  revoked_at TIMESTAMPTZ
);

ALTER TABLE public.platform_admins ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.platform_admins FROM PUBLIC, anon, authenticated;

CREATE TABLE IF NOT EXISTS public.platform_audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_user_id UUID NOT NULL REFERENCES public.platform_admins(user_id) ON DELETE RESTRICT,
  target_instructor_id UUID REFERENCES public.instructors(id) ON DELETE RESTRICT,
  action TEXT NOT NULL,
  reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.platform_audit_logs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.platform_audit_logs FROM PUBLIC, anon, authenticated;

-- Instructor account lifecycle (self-service active default + suspension + soft archive)
ALTER TABLE public.instructors
  ADD COLUMN IF NOT EXISTS account_status TEXT NOT NULL DEFAULT 'active',
  ADD COLUMN IF NOT EXISTS suspended_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS suspended_reason TEXT;

ALTER TABLE public.instructors DROP CONSTRAINT IF EXISTS instructors_account_status_check;
ALTER TABLE public.instructors
  ADD CONSTRAINT instructors_account_status_check
  CHECK (account_status IN ('active', 'suspended'));

-- Active-instructor check used by RLS policies
CREATE OR REPLACE FUNCTION public.is_active_instructor()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.instructors i
    WHERE i.id = auth.uid()
      AND i.account_status = 'active'
  );
$$;

REVOKE ALL ON FUNCTION public.is_active_instructor() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_active_instructor() TO authenticated;

-- Trigger on auth.users: auto-create active instructor record on self-service signup
CREATE OR REPLACE FUNCTION public.handle_new_instructor_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_name TEXT;
BEGIN
  v_name := pg_catalog.left(
    COALESCE(NULLIF(pg_catalog.btrim(NEW.raw_user_meta_data ->> 'name'), ''), 'محاضر جديد'),
    100
  );

  INSERT INTO public.instructors (id, name, account_status)
  VALUES (NEW.id, v_name, 'active')
  ON CONFLICT (id) DO NOTHING;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.handle_new_instructor_user() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS on_auth_user_created_instructor ON auth.users;
CREATE TRIGGER on_auth_user_created_instructor
  AFTER INSERT ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_new_instructor_user();

-- Platform-owner-only status update RPC:
-- Trust boundary: Executed exclusively by trusted Backend / Edge Function via `service_role`.
-- PostgreSQL verifies that `p_admin_user_id` is an active, unrevoked row in `public.platform_admins`
-- and writes an immutable audit log entry; however, authentic caller JWT identity verification
-- (`supabase.auth.getUser()`) MUST occur in the trusted server layer before invoking this RPC.
CREATE OR REPLACE FUNCTION public.platform_set_instructor_status(
  p_admin_user_id UUID,
  p_instructor_id UUID,
  p_status TEXT,
  p_reason TEXT DEFAULT NULL
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_claim_role TEXT := pg_catalog.current_setting('request.jwt.claim.role', true);
BEGIN
  IF v_claim_role IN ('anon', 'authenticated') THEN
    RAISE EXCEPTION 'UNAUTHORIZED_CALLER_ROLE';
  END IF;

  IF p_admin_user_id IS NULL OR NOT EXISTS (
    SELECT 1
    FROM public.platform_admins pa
    WHERE pa.user_id = p_admin_user_id
      AND pa.is_active = TRUE
      AND pa.revoked_at IS NULL
  ) THEN
    RAISE EXCEPTION 'UNAUTHORIZED_PLATFORM_ADMIN';
  END IF;

  IF p_status NOT IN ('active', 'suspended') THEN
    RAISE EXCEPTION 'INVALID_ACCOUNT_STATUS';
  END IF;

  UPDATE public.instructors
  SET
    account_status = p_status,
    suspended_at = CASE WHEN p_status = 'suspended' THEN pg_catalog.now() ELSE NULL END,
    suspended_reason = CASE
      WHEN p_status = 'suspended' THEN NULLIF(pg_catalog.btrim(p_reason), '')
      ELSE NULL
    END
  WHERE id = p_instructor_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'INSTRUCTOR_NOT_FOUND';
  END IF;

  INSERT INTO public.platform_audit_logs (admin_user_id, target_instructor_id, action, reason)
  VALUES (
    p_admin_user_id,
    p_instructor_id,
    CASE WHEN p_status = 'suspended' THEN 'SUSPEND_INSTRUCTOR' ELSE 'REACTIVATE_INSTRUCTOR' END,
    NULLIF(pg_catalog.btrim(p_reason), '')
  );
END;
$$;

REVOKE ALL ON FUNCTION public.platform_set_instructor_status(UUID, UUID, TEXT, TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.platform_set_instructor_status(UUID, UUID, TEXT, TEXT)
  TO service_role;

-- ----------------------------------------------------------------------------
-- 2. COURSES: Composite uniqueness + soft archive support
-- ----------------------------------------------------------------------------
ALTER TABLE public.courses
  ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ,
  ALTER COLUMN instructor_id SET NOT NULL;

DO $$
DECLARE
  v_con RECORD;
BEGIN
  FOR v_con IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.courses'::regclass
      AND (
        (contype = 'f' AND confrelid = 'public.instructors'::regclass)
        OR conname = 'courses_id_instructor_uk'
      )
  LOOP
    EXECUTE format('ALTER TABLE public.courses DROP CONSTRAINT %I;', v_con.conname);
  END LOOP;
END $$;

ALTER TABLE public.courses
  ADD CONSTRAINT courses_instructor_fk
  FOREIGN KEY (instructor_id) REFERENCES public.instructors(id) ON DELETE RESTRICT;

ALTER TABLE public.courses
  ADD CONSTRAINT courses_id_instructor_uk UNIQUE (id, instructor_id);

-- ----------------------------------------------------------------------------
-- 3. STUDENTS: Per-instructor isolated records (Model A)
-- ----------------------------------------------------------------------------
-- NOTE: Do NOT force-add legacy `notes` on `public.students`; canonical notes live on `course_enrollments.notes`.
ALTER TABLE public.students
  ADD COLUMN IF NOT EXISTS id UUID DEFAULT gen_random_uuid(),
  ADD COLUMN IF NOT EXISTS instructor_id UUID;

UPDATE public.students
SET id = gen_random_uuid()
WHERE id IS NULL;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'course_enrollments' AND column_name = 'student_code'
  ) THEN
    UPDATE public.students s
    SET instructor_id = src.instructor_id
    FROM (
      SELECT DISTINCT ce.student_code, c.instructor_id
      FROM public.course_enrollments ce
      JOIN public.courses c ON c.id = ce.course_id
    ) src
    WHERE s.student_code = src.student_code
      AND s.instructor_id IS NULL;
  END IF;
END $$;

ALTER TABLE public.students
  ALTER COLUMN id SET NOT NULL,
  ALTER COLUMN instructor_id SET NOT NULL;

-- ----------------------------------------------------------------------------
-- 4. BACKFILL CHILD TABLES & ISOLATE SECRETS
-- ----------------------------------------------------------------------------

-- 4a. course_enrollments
ALTER TABLE public.course_enrollments
  ADD COLUMN IF NOT EXISTS student_id UUID,
  ADD COLUMN IF NOT EXISTS instructor_id UUID,
  ADD COLUMN IF NOT EXISTS notes TEXT;

DO $$
DECLARE
  v_has_ce_code BOOLEAN;
  v_has_student_notes BOOLEAN;
BEGIN
  SELECT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'course_enrollments' AND column_name = 'student_code'
  ) INTO v_has_ce_code;

  SELECT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'students' AND column_name = 'notes'
  ) INTO v_has_student_notes;

  IF v_has_ce_code AND v_has_student_notes THEN
    EXECUTE $sql$
      UPDATE public.course_enrollments ce
      SET
        instructor_id = c.instructor_id,
        student_id = s.id,
        notes = COALESCE(ce.notes, NULLIF(pg_catalog.btrim(s.notes), ''))
      FROM public.courses c, public.students s
      WHERE ce.course_id = c.id
        AND ce.student_code = s.student_code
        AND s.instructor_id = c.instructor_id
    $sql$;
  ELSIF v_has_ce_code THEN
    UPDATE public.course_enrollments ce
    SET
      instructor_id = c.instructor_id,
      student_id = s.id
    FROM public.courses c, public.students s
    WHERE ce.course_id = c.id
      AND ce.student_code = s.student_code
      AND s.instructor_id = c.instructor_id;
  END IF;
END $$;

ALTER TABLE public.course_enrollments
  ALTER COLUMN course_id SET NOT NULL,
  ALTER COLUMN student_id SET NOT NULL,
  ALTER COLUMN instructor_id SET NOT NULL;

-- 4b. sessions
ALTER TABLE public.sessions
  ADD COLUMN IF NOT EXISTS instructor_id UUID;

UPDATE public.sessions sess
SET instructor_id = c.instructor_id
FROM public.courses c
WHERE sess.course_id = c.id
  AND sess.instructor_id IS NULL;

ALTER TABLE public.sessions
  ALTER COLUMN course_id SET NOT NULL,
  ALTER COLUMN instructor_id SET NOT NULL,
  ALTER COLUMN secret_key DROP NOT NULL;

ALTER TABLE public.sessions
  DROP CONSTRAINT IF EXISTS sessions_id_instructor_uk,
  DROP CONSTRAINT IF EXISTS sessions_id_course_instructor_uk;
ALTER TABLE public.sessions
  ADD CONSTRAINT sessions_id_instructor_uk UNIQUE (id, instructor_id),
  ADD CONSTRAINT sessions_id_course_instructor_uk UNIQUE (id, course_id, instructor_id);

-- 4c. session_secrets + verified equality transfer
CREATE TABLE IF NOT EXISTS public.session_secrets (
  session_id UUID PRIMARY KEY,
  instructor_id UUID NOT NULL,
  secret_key TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.session_secrets
  ADD COLUMN IF NOT EXISTS instructor_id UUID;

UPDATE public.session_secrets ss
SET instructor_id = s.instructor_id
FROM public.sessions s
WHERE ss.session_id = s.id
  AND ss.instructor_id IS NULL;

INSERT INTO public.session_secrets (session_id, instructor_id, secret_key)
SELECT s.id, s.instructor_id, s.secret_key
FROM public.sessions s
WHERE s.secret_key IS NOT NULL
ON CONFLICT (session_id) DO NOTHING;

DO $$
DECLARE
  v_unverified INT;
BEGIN
  SELECT COUNT(*) INTO v_unverified
  FROM public.sessions s
  LEFT JOIN public.session_secrets ss ON ss.session_id = s.id
  WHERE s.secret_key IS NOT NULL
    AND (
      ss.session_id IS NULL
      OR ss.secret_key IS DISTINCT FROM s.secret_key
      OR ss.instructor_id IS DISTINCT FROM s.instructor_id
    );

  IF v_unverified > 0 THEN
    RAISE EXCEPTION
      'MIGRATION_BLOCKED: % session secret(s) failed equality verification in session_secrets.',
      v_unverified;
  END IF;
END $$;

UPDATE public.sessions s
SET secret_key = NULL
FROM public.session_secrets ss
WHERE ss.session_id = s.id
  AND s.secret_key IS NOT NULL
  AND ss.secret_key = s.secret_key
  AND ss.instructor_id = s.instructor_id;

ALTER TABLE public.session_secrets
  ALTER COLUMN instructor_id SET NOT NULL;

-- 4d. attendance
ALTER TABLE public.attendance
  ADD COLUMN IF NOT EXISTS course_id UUID,
  ADD COLUMN IF NOT EXISTS student_id UUID,
  ADD COLUMN IF NOT EXISTS instructor_id UUID;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'attendance' AND column_name = 'student_code'
  ) THEN
    UPDATE public.attendance a
    SET
      course_id = sess.course_id,
      instructor_id = sess.instructor_id,
      student_id = s.id
    FROM public.sessions sess, public.students s
    WHERE a.session_id = sess.id
      AND a.student_code = s.student_code
      AND s.instructor_id = sess.instructor_id;
  END IF;

  -- Idempotent fill when re-running after legacy student_code was already dropped
  UPDATE public.attendance a
  SET
    course_id = COALESCE(a.course_id, sess.course_id),
    instructor_id = COALESCE(a.instructor_id, sess.instructor_id)
  FROM public.sessions sess
  WHERE a.session_id = sess.id
    AND (a.course_id IS NULL OR a.instructor_id IS NULL);
END $$;

ALTER TABLE public.attendance
  ALTER COLUMN session_id SET NOT NULL,
  ALTER COLUMN course_id SET NOT NULL,
  ALTER COLUMN student_id SET NOT NULL,
  ALTER COLUMN instructor_id SET NOT NULL;

-- 4e. attendance_challenges (handles missing, empty, legacy student_code, and re-run states safely)
CREATE TABLE IF NOT EXISTS public.attendance_challenges (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id UUID NOT NULL,
  student_id UUID NOT NULL,
  instructor_id UUID NOT NULL,
  time_step BIGINT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.attendance_challenges
  ADD COLUMN IF NOT EXISTS student_id UUID,
  ADD COLUMN IF NOT EXISTS instructor_id UUID;

DO $$
DECLARE
  v_has_ac_code BOOLEAN;
  v_conflict_challenges INT;
  v_ambiguous_challenges INT;
  v_unresolved_challenges INT;
BEGIN
  SELECT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'attendance_challenges' AND column_name = 'student_code'
  ) INTO v_has_ac_code;

  IF v_has_ac_code THEN
    -- 1. Reject ANY pre-existing student_id/instructor_id that conflicts with student_code, instructor, or enrollment (NEVER overwrite via COALESCE)
    EXECUTE $sql$
      SELECT COUNT(*)
      FROM public.attendance_challenges ac
      LEFT JOIN public.sessions sess ON sess.id = ac.session_id
      LEFT JOIN public.students st ON st.id = ac.student_id
      WHERE (
        ac.student_id IS NOT NULL AND (
          sess.id IS NULL
          OR st.id IS NULL
          OR ac.student_code IS NULL
          OR st.student_code IS DISTINCT FROM ac.student_code
          OR st.instructor_id IS DISTINCT FROM sess.instructor_id
          OR NOT EXISTS (
            SELECT 1
            FROM public.course_enrollments ce
            WHERE ce.course_id = sess.course_id
              AND ce.student_id = st.id
              AND ce.instructor_id = sess.instructor_id
          )
        )
      )
      OR (
        ac.instructor_id IS NOT NULL AND (
          sess.id IS NULL
          OR ac.instructor_id IS DISTINCT FROM sess.instructor_id
        )
      )
    $sql$ INTO v_conflict_challenges;

    IF v_conflict_challenges > 0 THEN
      RAISE EXCEPTION
        'MIGRATION_BLOCKED: % attendance_challenges row(s) have conflicting student_id vs student_code or instructor/enrollment mismatch.',
        v_conflict_challenges;
    END IF;

    -- 2. Verify every row with student_id IS NULL resolves to EXACTLY 1 student within session instructor & course enrollment
    EXECUTE $sql$
      SELECT COUNT(*)
      FROM public.attendance_challenges ac
      LEFT JOIN public.sessions sess ON sess.id = ac.session_id
      WHERE ac.student_id IS NULL
        AND (
          sess.id IS NULL
          OR ac.student_code IS NULL
          OR (
            SELECT COUNT(*)
            FROM public.students s
            JOIN public.course_enrollments ce
              ON ce.course_id = sess.course_id
             AND ce.student_id = s.id
             AND ce.instructor_id = sess.instructor_id
            WHERE s.student_code = ac.student_code
              AND s.instructor_id = sess.instructor_id
          ) <> 1
        )
    $sql$ INTO v_ambiguous_challenges;

    IF v_ambiguous_challenges > 0 THEN
      RAISE EXCEPTION
        'MIGRATION_BLOCKED: % attendance_challenges row(s) with NULL student_id do not map to an exact deterministic student.',
        v_ambiguous_challenges;
    END IF;

    -- 3. Populate ONLY missing student_id / instructor_id (never replacing existing non-null student_id)
    EXECUTE $sql$
      UPDATE public.attendance_challenges ac
      SET
        student_id = s.id,
        instructor_id = sess.instructor_id
      FROM public.sessions sess, public.students s
      WHERE ac.student_id IS NULL
        AND ac.session_id = sess.id
        AND ac.student_code = s.student_code
        AND s.instructor_id = sess.instructor_id
    $sql$;

    EXECUTE $sql$
      UPDATE public.attendance_challenges ac
      SET instructor_id = sess.instructor_id
      FROM public.sessions sess
      WHERE ac.instructor_id IS NULL
        AND ac.session_id = sess.id
    $sql$;

    -- 4. Final consistency check BEFORE NOT NULL and BEFORE Step 5 drops student_code:
    --    ensures ac.student_id matches students.id AND students.student_code = ac.student_code
    EXECUTE $sql$
      SELECT COUNT(*)
      FROM public.attendance_challenges ac
      LEFT JOIN public.sessions sess ON sess.id = ac.session_id
      LEFT JOIN public.students st ON st.id = ac.student_id
      WHERE ac.session_id IS NULL
         OR ac.student_id IS NULL
         OR ac.instructor_id IS NULL
         OR ac.student_code IS NULL
         OR sess.id IS NULL
         OR st.id IS NULL
         OR st.student_code IS DISTINCT FROM ac.student_code
         OR sess.instructor_id IS DISTINCT FROM ac.instructor_id
         OR st.instructor_id IS DISTINCT FROM ac.instructor_id
         OR NOT EXISTS (
           SELECT 1
           FROM public.course_enrollments ce
           WHERE ce.course_id = sess.course_id
             AND ce.student_id = ac.student_id
             AND ce.instructor_id = ac.instructor_id
         )
    $sql$ INTO v_unresolved_challenges;
  ELSE
    UPDATE public.attendance_challenges ac
    SET instructor_id = sess.instructor_id
    FROM public.sessions sess
    WHERE ac.session_id = sess.id
      AND ac.instructor_id IS NULL;

    -- Final completeness & ownership check when legacy student_code is not present
    SELECT COUNT(*) INTO v_unresolved_challenges
    FROM public.attendance_challenges ac
    LEFT JOIN public.sessions sess ON sess.id = ac.session_id
    LEFT JOIN public.students st ON st.id = ac.student_id
    WHERE ac.session_id IS NULL
       OR ac.student_id IS NULL
       OR ac.instructor_id IS NULL
       OR sess.id IS NULL
       OR st.id IS NULL
       OR sess.instructor_id IS DISTINCT FROM ac.instructor_id
       OR st.instructor_id IS DISTINCT FROM ac.instructor_id
       OR NOT EXISTS (
         SELECT 1
         FROM public.course_enrollments ce
         WHERE ce.course_id = sess.course_id
           AND ce.student_id = ac.student_id
           AND ce.instructor_id = ac.instructor_id
       );
  END IF;

  IF v_unresolved_challenges > 0 THEN
    RAISE EXCEPTION
      'MIGRATION_BLOCKED: % attendance_challenges row(s) failed final student_id/student_code/ownership verification before NOT NULL.',
      v_unresolved_challenges;
  END IF;
END $$;

ALTER TABLE public.attendance_challenges
  ALTER COLUMN session_id SET NOT NULL,
  ALTER COLUMN student_id SET NOT NULL,
  ALTER COLUMN instructor_id SET NOT NULL;

-- 4f. attendance_attempts
CREATE TABLE IF NOT EXISTS public.attendance_attempts (
  session_id UUID NOT NULL,
  instructor_id UUID NOT NULL,
  actor_key TEXT NOT NULL,
  fail_count INT NOT NULL DEFAULT 0,
  locked_until TIMESTAMPTZ,
  is_blocked BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (session_id, actor_key)
);

ALTER TABLE public.attendance_attempts
  ADD COLUMN IF NOT EXISTS instructor_id UUID;

UPDATE public.attendance_attempts aa
SET instructor_id = s.instructor_id
FROM public.sessions s
WHERE aa.session_id = s.id
  AND aa.instructor_id IS NULL;

ALTER TABLE public.attendance_attempts
  ALTER COLUMN instructor_id SET NOT NULL;

-- 4g. rate_limits
CREATE TABLE IF NOT EXISTS public.rate_limits (
  bucket_key TEXT PRIMARY KEY,
  request_count INT NOT NULL DEFAULT 1,
  window_start TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ----------------------------------------------------------------------------
-- 5. REWIRE CONSTRAINTS WITH DATA-RETENTION PROTECTION (Catalog-driven)
--    ON DELETE RESTRICT on official historical records; CASCADE only on ephemeral
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_con RECORD;
  v_idx RECORD;
BEGIN
  -- 5a. Drop existing FKs across target tables dynamically (verified safe in Step 0j)
  FOR v_con IN
    SELECT con.conname, con.conrelid::regclass AS table_ref
    FROM pg_constraint con
    WHERE con.contype = 'f'
      AND con.conrelid IN (
        'public.attendance_challenges'::regclass,
        'public.attendance_attempts'::regclass,
        'public.attendance'::regclass,
        'public.session_secrets'::regclass,
        'public.sessions'::regclass,
        'public.course_enrollments'::regclass,
        'public.students'::regclass
      )
  LOOP
    RAISE NOTICE 'DROPPING_LEGACY_FK: % on %', v_con.conname, v_con.table_ref;
    EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I;', v_con.table_ref, v_con.conname);
  END LOOP;

  -- 5b. Drop existing Primary Keys on students and course_enrollments dynamically
  FOR v_con IN
    SELECT con.conname, con.conrelid::regclass AS table_ref
    FROM pg_constraint con
    WHERE con.contype = 'p'
      AND con.conrelid IN (
        'public.students'::regclass,
        'public.course_enrollments'::regclass
      )
  LOOP
    EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I;', v_con.table_ref, v_con.conname);
  END LOOP;

  -- 5b-2. Drop ANY global UNIQUE constraints on public.students.student_code (without instructor_id)
  FOR v_con IN
    SELECT DISTINCT con.conname
    FROM pg_constraint con
    WHERE con.contype = 'u'
      AND con.conrelid = 'public.students'::regclass
      AND EXISTS (
        SELECT 1 FROM pg_attribute a
        WHERE a.attrelid = con.conrelid
          AND a.attnum = ANY (con.conkey)
          AND a.attname = 'student_code'
      )
      AND NOT EXISTS (
        SELECT 1 FROM pg_attribute a
        WHERE a.attrelid = con.conrelid
          AND a.attnum = ANY (con.conkey)
          AND a.attname = 'instructor_id'
      )
  LOOP
    RAISE NOTICE 'DROPPING_GLOBAL_STUDENT_CODE_UNIQUE_CONSTRAINT: %', v_con.conname;
    EXECUTE format('ALTER TABLE public.students DROP CONSTRAINT %I;', v_con.conname);
  END LOOP;

  -- 5b-3. Drop ANY standalone UNIQUE indexes on public.students.student_code (including expression indexes)
  FOR v_idx IN
    SELECT DISTINCT i.indexrelid::regclass AS index_ref
    FROM pg_index i
    WHERE i.indrelid = 'public.students'::regclass
      AND i.indisunique
      AND NOT i.indisprimary
      AND NOT EXISTS (SELECT 1 FROM pg_constraint c WHERE c.conindid = i.indexrelid)
      AND (
        EXISTS (
          SELECT 1 FROM pg_attribute a
          WHERE a.attrelid = i.indrelid
            AND a.attnum = ANY (i.indkey)
            AND a.attname = 'student_code'
        )
        OR pg_catalog.pg_get_indexdef(i.indexrelid) ILIKE '%student_code%'
      )
      AND NOT EXISTS (
        SELECT 1 FROM pg_attribute a
        WHERE a.attrelid = i.indrelid
          AND a.attnum = ANY (i.indkey)
          AND a.attname = 'instructor_id'
      )
      AND pg_catalog.pg_get_indexdef(i.indexrelid) NOT ILIKE '%instructor_id%'
  LOOP
    RAISE NOTICE 'DROPPING_GLOBAL_STUDENT_CODE_UNIQUE_INDEX: %', v_idx.index_ref;
    EXECUTE format('DROP INDEX IF EXISTS %s;', v_idx.index_ref);
  END LOOP;

  -- 5c. Drop any UNIQUE constraints referencing legacy student_code on child tables
  FOR v_con IN
    SELECT DISTINCT con.conname, con.conrelid::regclass AS table_ref
    FROM pg_constraint con
    JOIN pg_attribute a ON a.attrelid = con.conrelid AND a.attnum = ANY(con.conkey)
    WHERE con.contype = 'u'
      AND con.conrelid IN (
        'public.course_enrollments'::regclass,
        'public.attendance'::regclass,
        'public.attendance_challenges'::regclass
      )
      AND a.attname = 'student_code'
  LOOP
    EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I;', v_con.table_ref, v_con.conname);
  END LOOP;

  -- 5d. Drop any standalone indexes referencing legacy student_code on child tables
  FOR v_idx IN
    SELECT DISTINCT i.indexrelid::regclass AS index_ref
    FROM pg_index i
    JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY(i.indkey)
    WHERE i.indrelid IN (
        'public.course_enrollments'::regclass,
        'public.attendance'::regclass,
        'public.attendance_challenges'::regclass
      )
      AND NOT i.indisprimary
      AND NOT EXISTS (SELECT 1 FROM pg_constraint c WHERE c.conindid = i.indexrelid)
      AND a.attname = 'student_code'
  LOOP
    EXECUTE format('DROP INDEX IF EXISTS %s;', v_idx.index_ref);
  END LOOP;

  -- 5e. Drop prior CHECK constraints on attendance.status regardless of name
  FOR v_con IN
    SELECT con.conname
    FROM pg_constraint con
    JOIN pg_attribute a ON a.attrelid = con.conrelid AND a.attnum = ANY(con.conkey)
    WHERE con.contype = 'c'
      AND con.conrelid = 'public.attendance'::regclass
      AND a.attname = 'status'
  LOOP
    EXECUTE format('ALTER TABLE public.attendance DROP CONSTRAINT %I;', v_con.conname);
  END LOOP;
END $$;

ALTER TABLE public.students
  ADD CONSTRAINT students_pkey PRIMARY KEY (id);

ALTER TABLE public.students
  DROP CONSTRAINT IF EXISTS students_instructor_code_uk,
  DROP CONSTRAINT IF EXISTS students_id_instructor_uk;

ALTER TABLE public.students
  ADD CONSTRAINT students_instructor_fk
  FOREIGN KEY (instructor_id) REFERENCES public.instructors(id) ON DELETE RESTRICT;

ALTER TABLE public.students
  ADD CONSTRAINT students_instructor_code_uk UNIQUE (instructor_id, student_code);

ALTER TABLE public.students
  ADD CONSTRAINT students_id_instructor_uk UNIQUE (id, instructor_id);

-- Drop redundant `student_code` columns in child tables after verified student_id backfill
ALTER TABLE public.course_enrollments
  DROP COLUMN IF EXISTS student_code;
ALTER TABLE public.attendance
  DROP COLUMN IF EXISTS student_code;
ALTER TABLE public.attendance_challenges
  DROP COLUMN IF EXISTS student_code;

-- course_enrollments: composite ownership FKs & triplet uniqueness for attendance FK
ALTER TABLE public.course_enrollments
  DROP CONSTRAINT IF EXISTS enrollments_course_student_instructor_uk;

ALTER TABLE public.course_enrollments
  ADD CONSTRAINT course_enrollments_pkey PRIMARY KEY (course_id, student_id);

ALTER TABLE public.course_enrollments
  ADD CONSTRAINT enrollments_course_student_instructor_uk
  UNIQUE (course_id, student_id, instructor_id);

ALTER TABLE public.course_enrollments
  ADD CONSTRAINT course_enrollments_course_instructor_fk
  FOREIGN KEY (course_id, instructor_id)
  REFERENCES public.courses(id, instructor_id) ON DELETE RESTRICT;

ALTER TABLE public.course_enrollments
  ADD CONSTRAINT course_enrollments_student_instructor_fk
  FOREIGN KEY (student_id, instructor_id)
  REFERENCES public.students(id, instructor_id) ON DELETE RESTRICT;

-- sessions: composite ownership FK (RESTRICT protects sessions with attendance)
ALTER TABLE public.sessions
  ADD CONSTRAINT sessions_course_instructor_fk
  FOREIGN KEY (course_id, instructor_id)
  REFERENCES public.courses(id, instructor_id) ON DELETE RESTRICT;

-- session_secrets: ephemeral secret tied to session lifecycle
ALTER TABLE public.session_secrets
  ADD CONSTRAINT session_secrets_session_instructor_fk
  FOREIGN KEY (session_id, instructor_id)
  REFERENCES public.sessions(id, instructor_id) ON DELETE CASCADE;

-- attendance: OFFICIAL HISTORICAL RECORD — ON DELETE RESTRICT & enforced course enrollment FK
ALTER TABLE public.attendance
  DROP CONSTRAINT IF EXISTS attendance_session_student_uk;

ALTER TABLE public.attendance
  ADD CONSTRAINT attendance_session_course_instructor_fk
  FOREIGN KEY (session_id, course_id, instructor_id)
  REFERENCES public.sessions(id, course_id, instructor_id) ON DELETE RESTRICT;

ALTER TABLE public.attendance
  ADD CONSTRAINT attendance_enrollment_fk
  FOREIGN KEY (course_id, student_id, instructor_id)
  REFERENCES public.course_enrollments(course_id, student_id, instructor_id) ON DELETE RESTRICT;

ALTER TABLE public.attendance
  ADD CONSTRAINT attendance_student_instructor_fk
  FOREIGN KEY (student_id, instructor_id)
  REFERENCES public.students(id, instructor_id) ON DELETE RESTRICT;

ALTER TABLE public.attendance
  ADD CONSTRAINT attendance_session_student_uk UNIQUE (session_id, student_id);

ALTER TABLE public.attendance
  ALTER COLUMN status SET NOT NULL;

ALTER TABLE public.attendance
  ADD CONSTRAINT attendance_status_check
  CHECK (status IS NOT NULL AND status IN ('present', 'manual', 'absent')) NOT VALID;

ALTER TABLE public.attendance
  VALIDATE CONSTRAINT attendance_status_check;

-- attendance_challenges & attendance_attempts: ephemeral operational anti-cheat tables
ALTER TABLE public.attendance_challenges
  ADD CONSTRAINT attendance_challenges_session_instructor_fk
  FOREIGN KEY (session_id, instructor_id)
  REFERENCES public.sessions(id, instructor_id) ON DELETE CASCADE;

ALTER TABLE public.attendance_challenges
  ADD CONSTRAINT attendance_challenges_student_instructor_fk
  FOREIGN KEY (student_id, instructor_id)
  REFERENCES public.students(id, instructor_id) ON DELETE CASCADE;

ALTER TABLE public.attendance_attempts
  ADD CONSTRAINT attendance_attempts_session_instructor_fk
  FOREIGN KEY (session_id, instructor_id)
  REFERENCES public.sessions(id, instructor_id) ON DELETE CASCADE;

-- ----------------------------------------------------------------------------
-- 6. DROP ALL POLICIES ON HADARNI TABLES DYNAMICALLY (Audited in Step 0k)
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_pol RECORD;
BEGIN
  FOR v_pol IN
    SELECT schemaname, tablename, policyname
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename IN (
        'platform_admins',
        'platform_audit_logs',
        'instructors',
        'courses',
        'students',
        'course_enrollments',
        'sessions',
        'session_secrets',
        'attendance',
        'attendance_challenges',
        'attendance_attempts',
        'rate_limits',
        'posts'
      )
  LOOP
    EXECUTE format(
      'DROP POLICY IF EXISTS %I ON %I.%I;',
      v_pol.policyname,
      v_pol.schemaname,
      v_pol.tablename
    );
  END LOOP;
END $$;

-- ----------------------------------------------------------------------------
-- 7. ENABLE RLS & LOCK DOWN TABLE / COLUMN PRIVILEGES (Including column ACLs)
-- ----------------------------------------------------------------------------
ALTER TABLE public.platform_admins ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.instructors ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.courses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.students ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.course_enrollments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.session_secrets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.attendance ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.attendance_challenges ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.attendance_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rate_limits ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.platform_admins FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.platform_audit_logs FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.instructors FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.courses FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.students FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.course_enrollments FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.sessions FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.session_secrets FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.attendance FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.attendance_challenges FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.attendance_attempts FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.rate_limits FROM PUBLIC, anon, authenticated;

-- Non-destructive lockdown of unused legacy `public.posts` (if present)
DO $$
BEGIN
  IF to_regclass('public.posts') IS NOT NULL THEN
    ALTER TABLE public.posts ENABLE ROW LEVEL SECURITY;
    REVOKE ALL ON public.posts FROM PUBLIC, anon, authenticated;
  END IF;
END $$;

-- Explicitly revoke ANY independent column-level ACLs (`pg_attribute.attacl`)
-- before issuing least-privilege column grants
DO $$
DECLARE
  v_col RECORD;
BEGIN
  FOR v_col IN
    SELECT c.oid::regclass AS table_ref, a.attname
    FROM pg_attribute a
    JOIN pg_class c ON c.oid = a.attrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relname IN (
        'platform_admins', 'platform_audit_logs', 'instructors', 'courses',
        'students', 'course_enrollments', 'sessions', 'session_secrets',
        'attendance', 'attendance_challenges', 'attendance_attempts',
        'rate_limits', 'posts'
      )
      AND a.attnum > 0
      AND NOT a.attisdropped
      AND a.attacl IS NOT NULL
  LOOP
    EXECUTE format(
      'REVOKE ALL (%I) ON TABLE %s FROM PUBLIC, anon, authenticated;',
      v_col.attname,
      v_col.table_ref
    );
  END LOOP;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'students' AND column_name = 'device_fingerprint'
  ) THEN
    EXECUTE 'REVOKE ALL (device_fingerprint) ON public.students FROM PUBLIC, anon, authenticated;';
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'sessions' AND column_name = 'secret_key'
  ) THEN
    EXECUTE 'REVOKE ALL (secret_key) ON public.sessions FROM PUBLIC, anon, authenticated;';
  END IF;
END $$;

-- Least-privilege column grants for `authenticated`
GRANT SELECT (id, name, account_status, suspended_at, suspended_reason, created_at)
  ON public.instructors TO authenticated;
GRANT UPDATE (name) ON public.instructors TO authenticated;

GRANT SELECT (id, instructor_id, title, code, archived_at, created_at) ON public.courses TO authenticated;
GRANT INSERT (id, instructor_id, title, code) ON public.courses TO authenticated;
GRANT UPDATE (title, code, archived_at) ON public.courses TO authenticated;
GRANT DELETE ON public.courses TO authenticated; -- Blocked by RESTRICT if sessions exist

-- Note: device_fingerprint is NOT writable directly by clients (SELECT-only; reset via controlled RPC).
-- Canonical notes live on course_enrollments.notes; legacy students.notes (if present) gets SELECT-only.
GRANT SELECT (id, instructor_id, student_code, name, academic_year, device_fingerprint, is_active, created_at, updated_at)
  ON public.students TO authenticated;
GRANT INSERT (id, instructor_id, student_code, name, academic_year, is_active)
  ON public.students TO authenticated;
GRANT UPDATE (student_code, name, academic_year, is_active)
  ON public.students TO authenticated;
GRANT DELETE ON public.students TO authenticated; -- Blocked by RESTRICT if attendance/enrollments exist

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'students' AND column_name = 'notes'
  ) THEN
    EXECUTE 'GRANT SELECT (notes) ON public.students TO authenticated;';
  END IF;
END $$;

GRANT SELECT (course_id, student_id, instructor_id, serial_number, section_group, notes, enrolled_at)
  ON public.course_enrollments TO authenticated;
GRANT INSERT (course_id, student_id, instructor_id, serial_number, section_group, notes)
  ON public.course_enrollments TO authenticated;
GRANT UPDATE (serial_number, section_group, notes)
  ON public.course_enrollments TO authenticated;
GRANT DELETE ON public.course_enrollments TO authenticated;

GRANT SELECT (id, course_id, instructor_id, is_active, opened_at, closed_at)
  ON public.sessions TO authenticated;
GRANT INSERT (id, course_id, instructor_id, is_active, opened_at, closed_at)
  ON public.sessions TO authenticated;
GRANT UPDATE (is_active, closed_at)
  ON public.sessions TO authenticated;
-- Official session & attendance records cannot be deleted directly by clients
GRANT SELECT (id, session_id, course_id, student_id, instructor_id, status, notes, recorded_at)
  ON public.attendance TO authenticated;
GRANT INSERT (id, session_id, course_id, student_id, instructor_id, status, notes)
  ON public.attendance TO authenticated;
GRANT UPDATE (status, notes)
  ON public.attendance TO authenticated;

-- ----------------------------------------------------------------------------
-- 8. STRICT PER-OPERATION RLS POLICIES
-- ----------------------------------------------------------------------------

-- 8a. instructors
CREATE POLICY instructors_select_own ON public.instructors
  FOR SELECT TO authenticated
  USING (auth.uid() = id);

CREATE POLICY instructors_update_own ON public.instructors
  FOR UPDATE TO authenticated
  USING (auth.uid() = id AND account_status = 'active')
  WITH CHECK (auth.uid() = id AND account_status = 'active');

-- 8b. courses
CREATE POLICY courses_select_own ON public.courses
  FOR SELECT TO authenticated
  USING (public.is_active_instructor() AND auth.uid() = instructor_id);

CREATE POLICY courses_insert_own ON public.courses
  FOR INSERT TO authenticated
  WITH CHECK (public.is_active_instructor() AND auth.uid() = instructor_id);

CREATE POLICY courses_update_own ON public.courses
  FOR UPDATE TO authenticated
  USING (public.is_active_instructor() AND auth.uid() = instructor_id)
  WITH CHECK (public.is_active_instructor() AND auth.uid() = instructor_id);

CREATE POLICY courses_delete_own ON public.courses
  FOR DELETE TO authenticated
  USING (public.is_active_instructor() AND auth.uid() = instructor_id);

-- 8c. students
CREATE POLICY students_select_own ON public.students
  FOR SELECT TO authenticated
  USING (public.is_active_instructor() AND auth.uid() = instructor_id);

CREATE POLICY students_insert_own ON public.students
  FOR INSERT TO authenticated
  WITH CHECK (public.is_active_instructor() AND auth.uid() = instructor_id);

CREATE POLICY students_update_own ON public.students
  FOR UPDATE TO authenticated
  USING (public.is_active_instructor() AND auth.uid() = instructor_id)
  WITH CHECK (public.is_active_instructor() AND auth.uid() = instructor_id);

CREATE POLICY students_delete_own ON public.students
  FOR DELETE TO authenticated
  USING (public.is_active_instructor() AND auth.uid() = instructor_id);

-- 8d. course_enrollments
CREATE POLICY enrollments_select_own ON public.course_enrollments
  FOR SELECT TO authenticated
  USING (public.is_active_instructor() AND auth.uid() = instructor_id);

CREATE POLICY enrollments_insert_own ON public.course_enrollments
  FOR INSERT TO authenticated
  WITH CHECK (
    public.is_active_instructor()
    AND auth.uid() = instructor_id
    AND EXISTS (
      SELECT 1 FROM public.courses c
      WHERE c.id = course_enrollments.course_id
        AND c.instructor_id = auth.uid()
    )
    AND EXISTS (
      SELECT 1 FROM public.students s
      WHERE s.id = course_enrollments.student_id
        AND s.instructor_id = auth.uid()
    )
  );

CREATE POLICY enrollments_update_own ON public.course_enrollments
  FOR UPDATE TO authenticated
  USING (public.is_active_instructor() AND auth.uid() = instructor_id)
  WITH CHECK (public.is_active_instructor() AND auth.uid() = instructor_id);

CREATE POLICY enrollments_delete_own ON public.course_enrollments
  FOR DELETE TO authenticated
  USING (public.is_active_instructor() AND auth.uid() = instructor_id);

-- 8e. sessions
CREATE POLICY sessions_select_own ON public.sessions
  FOR SELECT TO authenticated
  USING (public.is_active_instructor() AND auth.uid() = instructor_id);

CREATE POLICY sessions_insert_own ON public.sessions
  FOR INSERT TO authenticated
  WITH CHECK (
    public.is_active_instructor()
    AND auth.uid() = instructor_id
    AND EXISTS (
      SELECT 1 FROM public.courses c
      WHERE c.id = sessions.course_id
        AND c.instructor_id = auth.uid()
    )
  );

CREATE POLICY sessions_update_own ON public.sessions
  FOR UPDATE TO authenticated
  USING (public.is_active_instructor() AND auth.uid() = instructor_id)
  WITH CHECK (public.is_active_instructor() AND auth.uid() = instructor_id);

-- 8f. attendance (requires active enrollment in the session's exact course)
CREATE POLICY attendance_select_own ON public.attendance
  FOR SELECT TO authenticated
  USING (public.is_active_instructor() AND auth.uid() = instructor_id);

CREATE POLICY attendance_insert_own ON public.attendance
  FOR INSERT TO authenticated
  WITH CHECK (
    public.is_active_instructor()
    AND auth.uid() = instructor_id
    AND EXISTS (
      SELECT 1
      FROM public.sessions s
      JOIN public.course_enrollments ce
        ON ce.course_id = s.course_id
       AND ce.student_id = attendance.student_id
       AND ce.instructor_id = auth.uid()
      WHERE s.id = attendance.session_id
        AND s.instructor_id = auth.uid()
    )
  );

CREATE POLICY attendance_update_own ON public.attendance
  FOR UPDATE TO authenticated
  USING (public.is_active_instructor() AND auth.uid() = instructor_id)
  WITH CHECK (public.is_active_instructor() AND auth.uid() = instructor_id);

-- ----------------------------------------------------------------------------
-- 9. TRIGGERS, INDEXES & HARDENED FUNCTIONS
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_students_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.updated_at = pg_catalog.now();
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.set_students_updated_at() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_students_updated_at ON public.students;
CREATE TRIGGER trg_students_updated_at
  BEFORE UPDATE ON public.students
  FOR EACH ROW
  EXECUTE FUNCTION public.set_students_updated_at();

-- Keep attendance.course_id & attendance.instructor_id aligned with sessions (backwards compatible
-- when callers omit course_id, while enforcing attendance_enrollment_fk even for service_role writes)
CREATE OR REPLACE FUNCTION public.sync_attendance_course_and_instructor()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_course_id UUID;
  v_instructor_id UUID;
BEGIN
  SELECT s.course_id, s.instructor_id
  INTO v_course_id, v_instructor_id
  FROM public.sessions s
  WHERE s.id = NEW.session_id;

  IF v_course_id IS NULL THEN
    RAISE EXCEPTION 'SESSION_NOT_FOUND';
  END IF;

  IF NEW.course_id IS NULL THEN
    NEW.course_id := v_course_id;
  ELSIF NEW.course_id IS DISTINCT FROM v_course_id THEN
    RAISE EXCEPTION 'ATTENDANCE_COURSE_MISMATCH';
  END IF;

  IF NEW.instructor_id IS NULL THEN
    NEW.instructor_id := v_instructor_id;
  ELSIF NEW.instructor_id IS DISTINCT FROM v_instructor_id THEN
    RAISE EXCEPTION 'ATTENDANCE_INSTRUCTOR_MISMATCH';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.sync_attendance_course_and_instructor() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_attendance_sync_course_instructor ON public.attendance;
CREATE TRIGGER trg_attendance_sync_course_instructor
  BEFORE INSERT OR UPDATE OF session_id, course_id, instructor_id ON public.attendance
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_attendance_course_and_instructor();

CREATE INDEX IF NOT EXISTS courses_instructor_idx ON public.courses (instructor_id);
CREATE INDEX IF NOT EXISTS students_instructor_idx ON public.students (instructor_id);
CREATE INDEX IF NOT EXISTS enrollments_instructor_idx ON public.course_enrollments (instructor_id, course_id);
CREATE INDEX IF NOT EXISTS enrollments_student_idx ON public.course_enrollments (student_id);
CREATE INDEX IF NOT EXISTS sessions_instructor_active_idx ON public.sessions (instructor_id, course_id, is_active);
CREATE INDEX IF NOT EXISTS attendance_instructor_session_idx ON public.attendance (instructor_id, session_id);
CREATE INDEX IF NOT EXISTS attendance_student_idx ON public.attendance (student_id);
CREATE INDEX IF NOT EXISTS attendance_enrollment_idx ON public.attendance (course_id, student_id, instructor_id);
CREATE INDEX IF NOT EXISTS challenges_lookup_idx ON public.attendance_challenges (session_id, student_id, expires_at);
CREATE INDEX IF NOT EXISTS attempts_instructor_session_idx ON public.attendance_attempts (instructor_id, session_id);

-- Controlled fingerprint reset RPC for active instructor (only resets to NULL for own student)
CREATE OR REPLACE FUNCTION public.instructor_reset_student_fingerprint(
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

  UPDATE public.students
  SET device_fingerprint = NULL
  WHERE id = p_student_id
    AND instructor_id = v_uid;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'STUDENT_NOT_OWNED';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.instructor_reset_student_fingerprint(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.instructor_reset_student_fingerprint(UUID) TO authenticated;

-- Service-role-only rate limit RPC
CREATE OR REPLACE FUNCTION public.check_and_increment_rate_limit(
  p_bucket_key TEXT,
  p_max_requests INT,
  p_window_seconds INT
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_count INT;
  v_now TIMESTAMPTZ := pg_catalog.now();
BEGIN
  IF p_bucket_key IS NULL OR p_max_requests <= 0 OR p_window_seconds <= 0 THEN
    RAISE EXCEPTION 'INVALID_RATE_LIMIT_ARGS';
  END IF;

  INSERT INTO public.rate_limits (bucket_key, request_count, window_start)
  VALUES (p_bucket_key, 1, v_now)
  ON CONFLICT (bucket_key) DO UPDATE
  SET
    request_count = CASE
      WHEN public.rate_limits.window_start + pg_catalog.make_interval(secs => p_window_seconds) <= v_now
        THEN 1
      ELSE public.rate_limits.request_count + 1
    END,
    window_start = CASE
      WHEN public.rate_limits.window_start + pg_catalog.make_interval(secs => p_window_seconds) <= v_now
        THEN v_now
      ELSE public.rate_limits.window_start
    END
  RETURNING request_count INTO v_count;

  RETURN v_count <= p_max_requests;
END;
$$;

REVOKE ALL ON FUNCTION public.check_and_increment_rate_limit(TEXT, INT, INT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_and_increment_rate_limit(TEXT, INT, INT) TO service_role;

-- Service-role-only atomic challenge consumption
CREATE OR REPLACE FUNCTION public.consume_attendance_challenge(
  p_challenge_id UUID,
  p_session_id UUID,
  p_student_id UUID
)
RETURNS TABLE(time_step BIGINT, expires_at TIMESTAMPTZ)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  RETURN QUERY
  UPDATE public.attendance_challenges ac
  SET used_at = pg_catalog.now()
  WHERE ac.id = p_challenge_id
    AND ac.session_id = p_session_id
    AND ac.student_id = p_student_id
    AND ac.used_at IS NULL
    AND ac.expires_at > pg_catalog.now()
  RETURNING ac.time_step, ac.expires_at;
END;
$$;

REVOKE ALL ON FUNCTION public.consume_attendance_challenge(UUID, UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consume_attendance_challenge(UUID, UUID, UUID) TO service_role;

-- Service-role-only failure attempt tracker (updated for instructor_id composite FK)
CREATE OR REPLACE FUNCTION public.record_attendance_attempt_failure(
  p_session_id UUID,
  p_actor_key TEXT
)
RETURNS TABLE(fail_count INT, locked_until TIMESTAMPTZ, is_blocked BOOLEAN)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_now TIMESTAMPTZ := pg_catalog.now();
  v_instructor_id UUID;
BEGIN
  SELECT s.instructor_id INTO v_instructor_id
  FROM public.sessions s
  WHERE s.id = p_session_id;

  IF v_instructor_id IS NULL THEN
    RAISE EXCEPTION 'SESSION_NOT_FOUND';
  END IF;

  RETURN QUERY
  INSERT INTO public.attendance_attempts (
    session_id, instructor_id, actor_key, fail_count, locked_until, is_blocked, updated_at
  )
  VALUES (
    p_session_id, v_instructor_id, p_actor_key, 1, v_now + INTERVAL '30 seconds', FALSE, v_now
  )
  ON CONFLICT (session_id, actor_key) DO UPDATE
  SET
    fail_count = public.attendance_attempts.fail_count + 1,
    locked_until = CASE
      WHEN public.attendance_attempts.fail_count + 1 = 1 THEN v_now + INTERVAL '30 seconds'
      ELSE public.attendance_attempts.locked_until
    END,
    is_blocked = CASE
      WHEN public.attendance_attempts.fail_count + 1 >= 2 THEN TRUE
      ELSE public.attendance_attempts.is_blocked
    END,
    updated_at = v_now
  RETURNING
    public.attendance_attempts.fail_count,
    public.attendance_attempts.locked_until,
    public.attendance_attempts.is_blocked;
END;
$$;

REVOKE ALL ON FUNCTION public.record_attendance_attempt_failure(UUID, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_attendance_attempt_failure(UUID, TEXT) TO service_role;

-- Harden or clean up legacy unused functions if present from unapplied branch drafts
DO $$
BEGIN
  IF to_regprocedure('public.is_approved_instructor()') IS NOT NULL THEN
    REVOKE ALL ON FUNCTION public.is_approved_instructor() FROM PUBLIC, anon, authenticated;
  END IF;
  IF to_regprocedure('public.is_platform_admin()') IS NOT NULL THEN
    REVOKE ALL ON FUNCTION public.is_platform_admin() FROM PUBLIC, anon, authenticated;
  END IF;
  IF to_regprocedure('public.enroll_course_students_atomic(uuid,jsonb,jsonb)') IS NOT NULL THEN
    REVOKE ALL ON FUNCTION public.enroll_course_students_atomic(UUID, JSONB, JSONB) FROM PUBLIC, anon, authenticated;
  END IF;
  IF to_regprocedure('public.reset_student_fingerprint(text)') IS NOT NULL THEN
    REVOKE ALL ON FUNCTION public.reset_student_fingerprint(TEXT) FROM PUBLIC, anon, authenticated;
  END IF;
END $$;

COMMIT;
