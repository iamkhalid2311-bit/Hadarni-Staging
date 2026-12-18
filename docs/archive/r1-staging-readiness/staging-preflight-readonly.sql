-- ============================================================================
-- HADARNI — STAGING READINESS (R1): READ-ONLY PRE-FLIGHT INSPECTION SUITE
-- Target: Supabase PostgreSQL (STAGING ONLY — DO NOT RUN MUTATIONS)
-- Rules:
--   * 100% Read-Only SELECT statements only.
--   * ZERO DDL, DML, GRANT, REVOKE, SET, or CREATE TEMP TABLE.
--   * Handles missing optional tables/columns safely via to_regclass() +
--     information_schema + pg_catalog.query_to_xml() without hiding gaps.
--   * NEVER outputs actual secrets (secret_key, passwords, tokens, hashes).
-- ============================================================================

-- ----------------------------------------------------------------------------
-- SECTION A: DATABASE INVENTORY
-- ----------------------------------------------------------------------------

-- A1. PostgreSQL engine version, database, role, and search_path
SELECT
  pg_catalog.version() AS postgres_version,
  pg_catalog.current_database() AS database_name,
  current_user AS current_role,
  session_user AS session_role,
  pg_catalog.current_setting('search_path', true) AS active_search_path,
  pg_catalog.now() AS inspected_at_utc;

-- A2. Schemas and tables in `public` and `auth` (with estimated row counts & size)
SELECT
  t.table_schema,
  t.table_name,
  t.table_type,
  c.reltuples::bigint AS estimated_rows,
  pg_catalog.pg_size_pretty(pg_catalog.pg_total_relation_size(c.oid)) AS total_size
FROM information_schema.tables t
LEFT JOIN pg_namespace n ON n.nspname = t.table_schema
LEFT JOIN pg_class c ON c.relnamespace = n.oid AND c.relname = t.table_name
WHERE t.table_schema IN ('public', 'auth')
  AND (t.table_schema = 'public' OR t.table_name IN ('users', 'identities', 'sessions'))
ORDER BY t.table_schema, t.table_name;

-- A3. Columns, data types, nullability, and defaults for `public.*` and `auth.users`
SELECT
  c.table_schema,
  c.table_name,
  c.ordinal_position,
  c.column_name,
  c.data_type,
  c.udt_name,
  c.is_nullable,
  c.column_default,
  c.is_generated
FROM information_schema.columns c
WHERE (c.table_schema = 'public')
   OR (c.table_schema = 'auth' AND c.table_name = 'users')
ORDER BY c.table_schema, c.table_name, c.ordinal_position;

-- A4. All constraints in `public` (Primary Keys, Foreign Keys, Unique, Check, Exclusion)
SELECT
  con.conrelid::regclass::text AS table_name,
  con.conname AS constraint_name,
  CASE con.contype
    WHEN 'p' THEN 'PRIMARY KEY'
    WHEN 'f' THEN 'FOREIGN KEY'
    WHEN 'u' THEN 'UNIQUE'
    WHEN 'c' THEN 'CHECK'
    WHEN 'x' THEN 'EXCLUSION'
    ELSE con.contype::text
  END AS constraint_type,
  con.convalidated AS is_validated,
  con.confrelid::regclass::text AS referenced_table,
  pg_catalog.pg_get_constraintdef(con.oid, true) AS constraint_definition
FROM pg_constraint con
WHERE con.connamespace = 'public'::regnamespace
ORDER BY table_name, constraint_type, constraint_name;

-- A5. All indexes in `public` (including uniqueness & expression definitions)
SELECT
  n.nspname AS schema_name,
  t.relname AS table_name,
  idx_cls.relname AS index_name,
  i.indisprimary AS is_primary,
  i.indisunique AS is_unique,
  i.indisvalid AS is_valid,
  pg_catalog.pg_get_indexdef(i.indexrelid) AS index_definition
FROM pg_index i
JOIN pg_class idx_cls ON idx_cls.oid = i.indexrelid
JOIN pg_class t ON t.oid = i.indrelid
JOIN pg_namespace n ON n.oid = t.relnamespace
WHERE n.nspname = 'public'
ORDER BY t.relname, idx_cls.relname;

-- A6. Sequences in `public` and installed PostgreSQL extensions
SELECT
  schemaname,
  sequencename,
  data_type,
  start_value,
  last_value
FROM pg_sequences
WHERE schemaname = 'public'
ORDER BY sequencename;

SELECT
  extname AS extension_name,
  extnamespace::regnamespace::text AS extension_schema,
  extversion AS extension_version
FROM pg_extension
ORDER BY extname;

-- A7. Supabase Realtime publication tables
SELECT
  pubname AS publication_name,
  schemaname,
  tablename
FROM pg_publication_tables
WHERE schemaname = 'public'
ORDER BY pubname, tablename;

-- ----------------------------------------------------------------------------
-- SECTION B: RLS & PERMISSIONS AUDIT
-- ----------------------------------------------------------------------------

-- B1. RLS and FORCE ROW LEVEL SECURITY status across all `public` tables
SELECT
  n.nspname AS schema_name,
  c.relname AS table_name,
  c.relrowsecurity AS rls_enabled,
  c.relforcerowsecurity AS force_rls_enabled,
  pg_catalog.pg_get_userbyid(c.relowner) AS owner_role
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relkind IN ('r', 'p')
ORDER BY c.relname;

-- B2. ALL existing RLS policies in `public` (do not filter to expected names only)
SELECT
  schemaname,
  tablename,
  policyname,
  permissive,
  roles,
  cmd,
  qual AS using_expression,
  with_check AS with_check_expression
FROM pg_policies
WHERE schemaname = 'public'
ORDER BY tablename, policyname;

-- B3. Table-level privileges for PUBLIC, anon, authenticated, and service_role
SELECT
  tp.table_schema,
  tp.table_name,
  tp.grantee,
  pg_catalog.string_agg(tp.privilege_type, ', ' ORDER BY tp.privilege_type) AS privileges,
  pg_catalog.bool_or(tp.is_grantable = 'YES') AS any_grant_option
FROM information_schema.table_privileges tp
WHERE tp.table_schema = 'public'
  AND tp.grantee IN ('PUBLIC', 'anon', 'authenticated', 'service_role')
GROUP BY tp.table_schema, tp.table_name, tp.grantee
ORDER BY tp.table_name, tp.grantee;

-- B4. Column-level privileges AND raw `pg_attribute.attacl` entries
SELECT
  cp.table_schema,
  cp.table_name,
  cp.column_name,
  cp.grantee,
  pg_catalog.string_agg(cp.privilege_type, ', ' ORDER BY cp.privilege_type) AS column_privileges
FROM information_schema.column_privileges cp
WHERE cp.table_schema = 'public'
  AND cp.grantee IN ('PUBLIC', 'anon', 'authenticated', 'service_role')
GROUP BY cp.table_schema, cp.table_name, cp.column_name, cp.grantee
ORDER BY cp.table_name, cp.column_name, cp.grantee;

SELECT
  c.relname AS table_name,
  a.attname AS column_name,
  a.attacl::text AS raw_column_acl
FROM pg_attribute a
JOIN pg_class c ON c.oid = a.attrelid
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND a.attnum > 0
  AND NOT a.attisdropped
  AND a.attacl IS NOT NULL
ORDER BY c.relname, a.attname;

-- B5. Views, Materialized Views, and any `pg_depend` links on `student_code`
SELECT
  table_schema,
  table_name,
  is_updatable,
  is_insertable_into
FROM information_schema.views
WHERE table_schema = 'public'
ORDER BY table_name;

SELECT
  schemaname,
  matviewname,
  matviewowner,
  ispopulated
FROM pg_matviews
WHERE schemaname = 'public'
ORDER BY matviewname;

SELECT
  d.refobjid::regclass::text AS referenced_table,
  a.attname AS referenced_column,
  d.classid::regclass::text AS dependent_catalog,
  COALESCE(v.relname, obj_c.relname, con.conname, d.objid::text) AS dependent_object
FROM pg_depend d
JOIN pg_attribute a ON a.attrelid = d.refobjid AND a.attnum = d.refobjsubid
LEFT JOIN pg_rewrite rw ON d.classid = 'pg_rewrite'::regclass AND rw.oid = d.objid
LEFT JOIN pg_class v ON v.oid = rw.ev_class
LEFT JOIN pg_class obj_c ON d.classid = 'pg_class'::regclass AND obj_c.oid = d.objid
LEFT JOIN pg_constraint con ON d.classid = 'pg_constraint'::regclass AND con.oid = d.objid
WHERE d.refobjid IN (
  SELECT oid FROM pg_class WHERE relnamespace = 'public'::regnamespace
)
  AND a.attname = 'student_code'
ORDER BY referenced_table, dependent_object;

-- ----------------------------------------------------------------------------
-- SECTION C: FUNCTIONS & TRIGGERS AUDIT
-- ----------------------------------------------------------------------------

-- C1. All functions in `public` (type, security, search_path, grants, source)
SELECT
  n.nspname AS schema_name,
  p.proname AS function_name,
  pg_catalog.pg_get_function_identity_arguments(p.oid) AS arguments,
  l.lanname AS language,
  pg_catalog.pg_get_userbyid(p.proowner) AS owner_role,
  CASE WHEN p.prosecdef THEN 'SECURITY DEFINER' ELSE 'SECURITY INVOKER' END AS security_mode,
  p.proconfig AS function_config,
  pg_catalog.has_function_privilege('public', p.oid, 'EXECUTE') AS exec_public,
  pg_catalog.has_function_privilege('anon', p.oid, 'EXECUTE') AS exec_anon,
  pg_catalog.has_function_privilege('authenticated', p.oid, 'EXECUTE') AS exec_authenticated,
  pg_catalog.has_function_privilege('service_role', p.oid, 'EXECUTE') AS exec_service_role,
  pg_catalog.pg_get_functiondef(p.oid) AS function_definition
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
JOIN pg_language l ON l.oid = p.prolang
WHERE n.nspname = 'public'
ORDER BY p.proname, arguments;

-- C2. All non-internal triggers on `public.*` and `auth.users`
SELECT
  n.nspname AS table_schema,
  c.relname AS table_name,
  tg.tgname AS trigger_name,
  CASE tg.tgenabled
    WHEN 'O' THEN 'ENABLED'
    WHEN 'D' THEN 'DISABLED'
    WHEN 'R' THEN 'REPLICA'
    WHEN 'A' THEN 'ALWAYS'
    ELSE tg.tgenabled::text
  END AS trigger_status,
  fn_n.nspname || '.' || fn.proname AS trigger_function,
  tg.tgattr::text AS column_attnums,
  pg_catalog.pg_get_triggerdef(tg.oid, true) AS trigger_definition
FROM pg_trigger tg
JOIN pg_class c ON c.oid = tg.tgrelid
JOIN pg_namespace n ON n.oid = c.relnamespace
JOIN pg_proc fn ON fn.oid = tg.tgfoid
JOIN pg_namespace fn_n ON fn_n.oid = fn.pronamespace
WHERE NOT tg.tgisinternal
  AND (n.nspname = 'public' OR (n.nspname = 'auth' AND c.relname = 'users'))
ORDER BY n.nspname, c.relname, tg.tgname;

-- ----------------------------------------------------------------------------
-- SECTION D: DATA INTEGRITY AUDIT (Safe across all schema states; ZERO secrets)
-- ----------------------------------------------------------------------------

-- D1. Row counts baseline across core and optional tables
SELECT tbl, row_count_or_status
FROM (
  VALUES
    ('public.instructors', CASE WHEN to_regclass('public.instructors') IS NULL THEN 'MISSING' ELSE (pg_catalog.xpath('/row/cnt/text()', pg_catalog.query_to_xml('SELECT COUNT(*) AS cnt FROM public.instructors', false, true, '')))[1]::text END),
    ('public.courses', CASE WHEN to_regclass('public.courses') IS NULL THEN 'MISSING' ELSE (pg_catalog.xpath('/row/cnt/text()', pg_catalog.query_to_xml('SELECT COUNT(*) AS cnt FROM public.courses', false, true, '')))[1]::text END),
    ('public.students', CASE WHEN to_regclass('public.students') IS NULL THEN 'MISSING' ELSE (pg_catalog.xpath('/row/cnt/text()', pg_catalog.query_to_xml('SELECT COUNT(*) AS cnt FROM public.students', false, true, '')))[1]::text END),
    ('public.course_enrollments', CASE WHEN to_regclass('public.course_enrollments') IS NULL THEN 'MISSING' ELSE (pg_catalog.xpath('/row/cnt/text()', pg_catalog.query_to_xml('SELECT COUNT(*) AS cnt FROM public.course_enrollments', false, true, '')))[1]::text END),
    ('public.sessions', CASE WHEN to_regclass('public.sessions') IS NULL THEN 'MISSING' ELSE (pg_catalog.xpath('/row/cnt/text()', pg_catalog.query_to_xml('SELECT COUNT(*) AS cnt FROM public.sessions', false, true, '')))[1]::text END),
    ('public.session_secrets', CASE WHEN to_regclass('public.session_secrets') IS NULL THEN 'TABLE_NOT_PRESENT' ELSE (pg_catalog.xpath('/row/cnt/text()', pg_catalog.query_to_xml('SELECT COUNT(*) AS cnt FROM public.session_secrets', false, true, '')))[1]::text END),
    ('public.attendance', CASE WHEN to_regclass('public.attendance') IS NULL THEN 'MISSING' ELSE (pg_catalog.xpath('/row/cnt/text()', pg_catalog.query_to_xml('SELECT COUNT(*) AS cnt FROM public.attendance', false, true, '')))[1]::text END),
    ('public.attendance_challenges', CASE WHEN to_regclass('public.attendance_challenges') IS NULL THEN 'TABLE_NOT_PRESENT' ELSE (pg_catalog.xpath('/row/cnt/text()', pg_catalog.query_to_xml('SELECT COUNT(*) AS cnt FROM public.attendance_challenges', false, true, '')))[1]::text END),
    ('public.attendance_attempts', CASE WHEN to_regclass('public.attendance_attempts') IS NULL THEN 'TABLE_NOT_PRESENT' ELSE (pg_catalog.xpath('/row/cnt/text()', pg_catalog.query_to_xml('SELECT COUNT(*) AS cnt FROM public.attendance_attempts', false, true, '')))[1]::text END),
    ('public.rate_limits', CASE WHEN to_regclass('public.rate_limits') IS NULL THEN 'TABLE_NOT_PRESENT' ELSE (pg_catalog.xpath('/row/cnt/text()', pg_catalog.query_to_xml('SELECT COUNT(*) AS cnt FROM public.rate_limits', false, true, '')))[1]::text END),
    ('public.posts', CASE WHEN to_regclass('public.posts') IS NULL THEN 'TABLE_NOT_PRESENT' ELSE (pg_catalog.xpath('/row/cnt/text()', pg_catalog.query_to_xml('SELECT COUNT(*) AS cnt FROM public.posts', false, true, '')))[1]::text END)
) AS counts(tbl, row_count_or_status);

-- D2. Orphan courses (NULL or invalid instructor_id) and auth.users without instructor rows
SELECT
  'D2a_orphan_courses' AS check_id,
  CASE
    WHEN to_regclass('public.courses') IS NULL OR to_regclass('public.instructors') IS NULL THEN 'MISSING_TABLES'
    ELSE (pg_catalog.xpath('/row/cnt/text()', pg_catalog.query_to_xml($q$
      SELECT COUNT(*) AS cnt
      FROM public.courses c
      WHERE c.instructor_id IS NULL
         OR NOT EXISTS (SELECT 1 FROM public.instructors i WHERE i.id = c.instructor_id)
    $q$, false, true, '')))[1]::text
  END AS result_value
UNION ALL
SELECT
  'D2b_instructors_missing_in_auth_users',
  CASE
    WHEN to_regclass('public.instructors') IS NULL THEN 'MISSING_TABLE'
    ELSE (pg_catalog.xpath('/row/cnt/text()', pg_catalog.query_to_xml($q$
      SELECT COUNT(*) AS cnt
      FROM public.instructors i
      WHERE NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = i.id)
    $q$, false, true, '')))[1]::text
  END
UNION ALL
SELECT
  'D2c_auth_users_missing_instructor_row',
  CASE
    WHEN to_regclass('public.instructors') IS NULL THEN 'MISSING_TABLE'
    ELSE (pg_catalog.xpath('/row/cnt/text()', pg_catalog.query_to_xml($q$
      SELECT COUNT(*) AS cnt
      FROM auth.users u
      WHERE NOT EXISTS (SELECT 1 FROM public.instructors i WHERE i.id = u.id)
    $q$, false, true, '')))[1]::text
  END;

-- D3. Student uniqueness, orphan students, and cross-instructor shared student_codes
SELECT
  'D3a_global_duplicate_student_codes_in_students' AS check_id,
  CASE
    WHEN to_regclass('public.students') IS NULL THEN 'MISSING_TABLE'
    ELSE (pg_catalog.xpath('/row/cnt/text()', pg_catalog.query_to_xml($q$
      SELECT COUNT(*) AS cnt FROM (
        SELECT student_code FROM public.students GROUP BY student_code HAVING COUNT(*) > 1
      ) dup
    $q$, false, true, '')))[1]::text
  END AS result_value
UNION ALL
SELECT
  'D3b_duplicate_student_code_within_same_instructor',
  CASE
    WHEN NOT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'students' AND column_name = 'instructor_id'
    ) THEN 'COLUMN_NOT_YET_PRESENT (students.instructor_id)'
    ELSE (pg_catalog.xpath('/row/cnt/text()', pg_catalog.query_to_xml($q$
      SELECT COUNT(*) AS cnt FROM (
        SELECT instructor_id, student_code FROM public.students GROUP BY instructor_id, student_code HAVING COUNT(*) > 1
      ) dup
    $q$, false, true, '')))[1]::text
  END
UNION ALL
SELECT
  'D3c_students_with_zero_enrollments_no_owner',
  CASE
    WHEN EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'students' AND column_name = 'instructor_id'
    ) THEN (pg_catalog.xpath('/row/cnt/text()', pg_catalog.query_to_xml($q$
      SELECT COUNT(*) AS cnt FROM public.students s WHERE s.instructor_id IS NULL
    $q$, false, true, '')))[1]::text
    WHEN EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'course_enrollments' AND column_name = 'student_code'
    ) THEN (pg_catalog.xpath('/row/cnt/text()', pg_catalog.query_to_xml($q$
      SELECT COUNT(*) AS cnt
      FROM public.students s
      WHERE NOT EXISTS (
        SELECT 1 FROM public.course_enrollments ce WHERE ce.student_code = s.student_code
      )
    $q$, false, true, '')))[1]::text
    ELSE 'MANUAL_CHECK_NEEDED'
  END
UNION ALL
SELECT
  'D3d_student_codes_shared_across_multiple_instructors',
  CASE
    WHEN EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'course_enrollments' AND column_name = 'student_code'
    ) THEN (pg_catalog.xpath('/row/cnt/text()', pg_catalog.query_to_xml($q$
      SELECT COUNT(*) AS cnt FROM (
        SELECT ce.student_code
        FROM public.course_enrollments ce
        JOIN public.courses c ON c.id = ce.course_id
        GROUP BY ce.student_code
        HAVING COUNT(DISTINCT c.instructor_id) > 1
      ) shared
    $q$, false, true, '')))[1]::text
    ELSE 'LEGACY_COLUMN_NOT_PRESENT (ce.student_code)'
  END;

-- D4. Enrollment integrity (NULLs or missing course/student references)
SELECT
  'D4a_bad_course_enrollments_legacy_student_code' AS check_id,
  CASE
    WHEN EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'course_enrollments' AND column_name = 'student_code'
    ) THEN (pg_catalog.xpath('/row/cnt/text()', pg_catalog.query_to_xml($q$
      SELECT COUNT(*) AS cnt
      FROM public.course_enrollments ce
      WHERE ce.course_id IS NULL
         OR ce.student_code IS NULL
         OR NOT EXISTS (SELECT 1 FROM public.courses c WHERE c.id = ce.course_id)
         OR NOT EXISTS (SELECT 1 FROM public.students s WHERE s.student_code = ce.student_code)
    $q$, false, true, '')))[1]::text
    ELSE 'LEGACY_COLUMN_NOT_PRESENT (ce.student_code)'
  END AS result_value
UNION ALL
SELECT
  'D4b_students_notes_column_present_and_non_empty_count',
  CASE
    WHEN EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'students' AND column_name = 'notes'
    ) THEN (pg_catalog.xpath('/row/cnt/text()', pg_catalog.query_to_xml($q$
      SELECT COUNT(*) AS cnt FROM public.students WHERE NULLIF(pg_catalog.btrim(notes), '') IS NOT NULL
    $q$, false, true, '')))[1]::text
    ELSE 'COLUMN_NOT_PRESENT (students.notes)'
  END;

-- D5. Sessions & secret_key / session_secrets indicators (NEVER displays raw secrets)
SELECT
  'D5a_sessions_null_or_orphan_course_id' AS check_id,
  CASE
    WHEN to_regclass('public.sessions') IS NULL THEN 'MISSING_TABLE'
    ELSE (pg_catalog.xpath('/row/cnt/text()', pg_catalog.query_to_xml($q$
      SELECT COUNT(*) AS cnt
      FROM public.sessions s
      WHERE s.course_id IS NULL
         OR NOT EXISTS (SELECT 1 FROM public.courses c WHERE c.id = s.course_id)
    $q$, false, true, '')))[1]::text
  END AS result_value
UNION ALL
SELECT
  'D5b_sessions_with_non_null_secret_key_count',
  CASE
    WHEN EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'sessions' AND column_name = 'secret_key'
    ) THEN (pg_catalog.xpath('/row/cnt/text()', pg_catalog.query_to_xml($q$
      SELECT COUNT(*) AS cnt FROM public.sessions WHERE secret_key IS NOT NULL
    $q$, false, true, '')))[1]::text
    ELSE 'COLUMN_NOT_PRESENT (sessions.secret_key)'
  END
UNION ALL
SELECT
  'D5c_sessions_secret_conflicts_with_session_secrets',
  CASE
    WHEN to_regclass('public.session_secrets') IS NULL THEN 'TABLE_NOT_PRESENT (session_secrets)'
    WHEN NOT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'sessions' AND column_name = 'secret_key'
    ) THEN 'COLUMN_NOT_PRESENT (sessions.secret_key)'
    ELSE (pg_catalog.xpath('/row/cnt/text()', pg_catalog.query_to_xml($q$
      SELECT COUNT(*) AS cnt
      FROM public.sessions s
      JOIN public.session_secrets ss ON ss.session_id = s.id
      WHERE s.secret_key IS NOT NULL
        AND ss.secret_key IS DISTINCT FROM s.secret_key
    $q$, false, true, '')))[1]::text
  END
UNION ALL
SELECT
  'D5d_orphan_session_secrets_without_session',
  CASE
    WHEN to_regclass('public.session_secrets') IS NULL THEN 'TABLE_NOT_PRESENT (session_secrets)'
    ELSE (pg_catalog.xpath('/row/cnt/text()', pg_catalog.query_to_xml($q$
      SELECT COUNT(*) AS cnt
      FROM public.session_secrets ss
      WHERE NOT EXISTS (SELECT 1 FROM public.sessions s WHERE s.id = ss.session_id)
    $q$, false, true, '')))[1]::text
  END;

-- D6. Attendance integrity: session, course enrollment match, duplicates, and status values
SELECT
  'D6a_attendance_missing_session_or_course_enrollment_legacy' AS check_id,
  CASE
    WHEN EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'attendance' AND column_name = 'student_code'
    ) AND EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'course_enrollments' AND column_name = 'student_code'
    ) THEN (pg_catalog.xpath('/row/cnt/text()', pg_catalog.query_to_xml($q$
      SELECT COUNT(*) AS cnt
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
         )
    $q$, false, true, '')))[1]::text
    ELSE 'CHECK_WITH_UUID_BRANCH (legacy student_code absent)'
  END AS result_value
UNION ALL
SELECT
  'D6b_attendance_duplicate_session_student_code',
  CASE
    WHEN EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'attendance' AND column_name = 'student_code'
    ) THEN (pg_catalog.xpath('/row/cnt/text()', pg_catalog.query_to_xml($q$
      SELECT COUNT(*) AS cnt FROM (
        SELECT session_id, student_code
        FROM public.attendance
        GROUP BY session_id, student_code
        HAVING COUNT(*) > 1
      ) dups
    $q$, false, true, '')))[1]::text
    ELSE 'LEGACY_COLUMN_NOT_PRESENT (attendance.student_code)'
  END
UNION ALL
SELECT
  'D6c_attendance_invalid_or_null_status_count',
  CASE
    WHEN to_regclass('public.attendance') IS NULL THEN 'MISSING_TABLE'
    ELSE (pg_catalog.xpath('/row/cnt/text()', pg_catalog.query_to_xml($q$
      SELECT COUNT(*) AS cnt
      FROM public.attendance a
      WHERE a.status IS NULL
         OR a.status NOT IN ('present', 'manual', 'absent')
    $q$, false, true, '')))[1]::text
  END
UNION ALL
SELECT
  'D6d_attendance_distinct_status_summary',
  CASE
    WHEN to_regclass('public.attendance') IS NULL THEN 'MISSING_TABLE'
    ELSE COALESCE((pg_catalog.xpath('/row/summary/text()', pg_catalog.query_to_xml($q$
      SELECT pg_catalog.string_agg(status_label || ':' || cnt::text, ', ' ORDER BY status_label) AS summary
      FROM (
        SELECT COALESCE(status, '[NULL]') AS status_label, COUNT(*) AS cnt
        FROM public.attendance
        GROUP BY 1
      ) s
    $q$, false, true, '')))[1]::text, '<EMPTY_TABLE>')
  END;

-- D7. attendance_challenges & attendance_attempts legacy checks (handles all schema states)
SELECT
  'D7a_attendance_challenges_schema_flags' AS check_id,
  CASE
    WHEN to_regclass('public.attendance_challenges') IS NULL THEN 'TABLE_NOT_PRESENT'
    ELSE (
      'has_student_code=' || EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'attendance_challenges' AND column_name = 'student_code'
      )::text
      || ', has_student_id=' || EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'attendance_challenges' AND column_name = 'student_id'
      )::text
      || ', has_instructor_id=' || EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'attendance_challenges' AND column_name = 'instructor_id'
      )::text
    )
  END AS result_value
UNION ALL
SELECT
  'D7b_attendance_challenges_student_code_unattributable',
  CASE
    WHEN to_regclass('public.attendance_challenges') IS NULL THEN 'TABLE_NOT_PRESENT'
    WHEN NOT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'attendance_challenges' AND column_name = 'student_code'
    ) THEN 'COLUMN_NOT_PRESENT (ac.student_code)'
    WHEN NOT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'course_enrollments' AND column_name = 'student_code'
    ) THEN 'RUN_MANUAL_UUID_MATCH_CHECK'
    ELSE (pg_catalog.xpath('/row/cnt/text()', pg_catalog.query_to_xml($q$
      SELECT COUNT(*) AS cnt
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
    $q$, false, true, '')))[1]::text
  END
UNION ALL
SELECT
  'D7c_attendance_challenges_student_id_vs_code_conflict',
  CASE
    WHEN to_regclass('public.attendance_challenges') IS NULL THEN 'TABLE_NOT_PRESENT'
    WHEN NOT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'attendance_challenges' AND column_name = 'student_id'
    ) OR NOT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'attendance_challenges' AND column_name = 'student_code'
    ) OR NOT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'students' AND column_name = 'id'
    ) THEN 'COEXISTENCE_COLUMNS_NOT_PRESENT (N/A)'
    ELSE (pg_catalog.xpath('/row/cnt/text()', pg_catalog.query_to_xml($q$
      SELECT COUNT(*) AS cnt
      FROM public.attendance_challenges ac
      LEFT JOIN public.students st ON st.id = ac.student_id
      WHERE ac.student_id IS NOT NULL
        AND (st.id IS NULL OR st.student_code IS DISTINCT FROM ac.student_code)
    $q$, false, true, '')))[1]::text
  END
UNION ALL
SELECT
  'D7d_attendance_attempts_orphan_sessions',
  CASE
    WHEN to_regclass('public.attendance_attempts') IS NULL THEN 'TABLE_NOT_PRESENT'
    ELSE (pg_catalog.xpath('/row/cnt/text()', pg_catalog.query_to_xml($q$
      SELECT COUNT(*) AS cnt
      FROM public.attendance_attempts aa
      WHERE aa.session_id IS NULL
         OR NOT EXISTS (SELECT 1 FROM public.sessions s WHERE s.id = aa.session_id)
    $q$, false, true, '')))[1]::text
  END;

-- ----------------------------------------------------------------------------
-- SECTION E: R6.1 MIGRATION COMPATIBILITY SUMMARY FLAGS
-- ----------------------------------------------------------------------------

SELECT
  item,
  present_in_db
FROM (
  VALUES
    ('public.instructors.is_approved (from V-01)', EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'instructors' AND column_name = 'is_approved')),
    ('public.instructors.account_status (R6.1)', EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'instructors' AND column_name = 'account_status')),
    ('public.platform_admins (R6.1)', to_regclass('public.platform_admins') IS NOT NULL),
    ('public.platform_audit_logs (R6.1)', to_regclass('public.platform_audit_logs') IS NOT NULL),
    ('public.students.id (R6.1)', EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'students' AND column_name = 'id')),
    ('public.students.instructor_id (R6.1)', EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'students' AND column_name = 'instructor_id')),
    ('public.students.notes (migrate_add_notes)', EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'students' AND column_name = 'notes')),
    ('public.course_enrollments.notes', EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'course_enrollments' AND column_name = 'notes')),
    ('public.sessions.secret_key (legacy)', EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'sessions' AND column_name = 'secret_key')),
    ('public.session_secrets', to_regclass('public.session_secrets') IS NOT NULL),
    ('public.attendance.course_id (R6.1)', EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'attendance' AND column_name = 'course_id')),
    ('public.posts (legacy unused)', to_regclass('public.posts') IS NOT NULL),
    ('public.is_approved_instructor() (V-01)', to_regprocedure('public.is_approved_instructor()') IS NOT NULL),
    ('public.enroll_course_students_atomic(...) (V-01)', to_regprocedure('public.enroll_course_students_atomic(uuid,jsonb,jsonb)') IS NOT NULL)
) AS compat(item, present_in_db);

-- ----------------------------------------------------------------------------
-- SECTION F: BACKUP & RECOVERY SIZING METADATA
-- ----------------------------------------------------------------------------

SELECT
  pg_catalog.current_database() AS database_name,
  pg_catalog.pg_size_pretty(pg_catalog.pg_database_size(pg_catalog.current_database())) AS database_size,
  (SELECT COUNT(*) FROM auth.users) AS auth_users_count;
