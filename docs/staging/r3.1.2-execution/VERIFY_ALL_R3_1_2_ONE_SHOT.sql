-- ============================================================================
-- HADARNI — CONSOLIDATED READ-ONLY VERIFICATION (R3.1.2 ONE-SHOT)
-- ============================================================================
-- TARGET STAGING PROJECT : cgkykcofefumexvulbjn — hadarni-staging-r312
-- FORBIDDEN TARGET       : wbyowihgqhxgyhjkuiwk (Production — NEVER execute here)
--
-- READ-ONLY GUARANTEE:
--   Running this file DOES NOT modify the database in any way.
--   It executes ONLY a single read-only `WITH ... SELECT` catalog query.
--   Zero INSERT, UPDATE, DELETE, DROP, ALTER, CREATE, GRANT, REVOKE,
--   TRUNCATE, or transaction/role mutations exist anywhere in this script.
--
-- OPERATOR USAGE (Supabase Dashboard SQL Editor):
--   1. Confirm the active project is `cgkykcofefumexvulbjn` (`hadarni-staging-r312`).
--   2. Paste and run this entire script once.
--   3. Review every row in the output table:
--      - `PASS`    : Expected object, ACL, or invariant is verified present/valid.
--      - `MISSING` : Expected object is not yet applied (safe; query will not fail).
--      - `FAIL`    : Security, privilege, signature, or invariant violation detected.
--      - `INFO`    : Informational environment visibility (e.g., `supabase_admin` ACL).
--
-- SCOPE NOTE:
--   This READ-ONLY query verifies complete live PostgreSQL catalog, schema,
--   constraints, indexes, function definitions/signatures, RLS policies, ACLs,
--   Model A ownership isolation structure, and R3.1 soft-removal objects.
--   Transactional synthetic-row RLS tests (`BEGIN ... ROLLBACK`) remain in
--   `verify_04_r3_1_enrollment_and_isolation_tests.sql` and `C1-C3` in `tests/concurrency-race.md`.
-- ============================================================================

WITH
-- ----------------------------------------------------------------------------
-- Expected Tables (13 core tables + RLS enabled)
-- ----------------------------------------------------------------------------
expected_tables(seq, table_name) AS (
  VALUES
    (1, 'platform_admins'),
    (2, 'platform_audit_logs'),
    (3, 'instructors'),
    (4, 'courses'),
    (5, 'students'),
    (6, 'course_enrollments'),
    (7, 'sessions'),
    (8, 'session_secrets'),
    (9, 'attendance'),
    (10, 'attendance_audit_logs'),
    (11, 'attendance_challenges'),
    (12, 'attendance_attempts'),
    (13, 'rate_limits')
),
table_checks AS (
  SELECT
    100 + et.seq AS sort_order,
    'Schema and Tables'::TEXT AS section,
    'table:' || et.table_name AS item_name,
    CASE
      WHEN c.oid IS NULL THEN 'MISSING'
      WHEN c.relrowsecurity IS TRUE THEN 'PASS'
      ELSE 'FAIL'
    END AS status,
    CASE
      WHEN c.oid IS NULL THEN 'Table does not exist in schema public'
      WHEN c.relrowsecurity IS TRUE THEN 'Table exists with RLS enabled'
      ELSE 'Table exists WITHOUT RLS enabled'
    END AS details
  FROM expected_tables et
  LEFT JOIN pg_catalog.pg_namespace n ON n.nspname = 'public'
  LEFT JOIN pg_catalog.pg_class c ON c.relnamespace = n.oid AND c.relname = et.table_name AND c.relkind = 'r'
),
extension_and_pub_checks AS (
  SELECT
    120 AS sort_order,
    'Schema and Tables'::TEXT AS section,
    'extension:pgcrypto'::TEXT AS item_name,
    CASE
      WHEN EXISTS (
        SELECT 1
        FROM pg_catalog.pg_extension e
        JOIN pg_catalog.pg_namespace n ON n.oid = e.extnamespace
        WHERE e.extname = 'pgcrypto' AND n.nspname = 'extensions'
      ) THEN 'PASS'
      WHEN EXISTS (SELECT 1 FROM pg_catalog.pg_extension WHERE extname = 'pgcrypto') THEN 'FAIL'
      ELSE 'MISSING'
    END AS status,
    COALESCE(
      (
        SELECT 'Installed in schema ' || n.nspname::TEXT
        FROM pg_catalog.pg_extension e
        JOIN pg_catalog.pg_namespace n ON n.oid = e.extnamespace
        WHERE e.extname = 'pgcrypto'
        LIMIT 1
      ),
      'pgcrypto extension missing'
    ) AS details
  UNION ALL
  SELECT
    121,
    'Schema and Tables',
    'publication:supabase_realtime(public.attendance)',
    CASE
      WHEN EXISTS (
        SELECT 1 FROM pg_catalog.pg_publication_tables
        WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'attendance'
      ) THEN 'PASS'
      ELSE 'MISSING'
    END,
    'Checks selective Realtime publication on public.attendance'
),
expected_triggers(seq, schema_name, table_name, trigger_name, function_name) AS (
  VALUES
    (1, 'auth', 'users', 'on_auth_user_created_instructor', 'handle_new_instructor_user'),
    (2, 'public', 'instructors', 'trg_instructors_updated_at', 'set_updated_at'),
    (3, 'public', 'students', 'trg_students_updated_at', 'set_updated_at'),
    (4, 'public', 'attendance', 'trg_attendance_sync_course_instructor', 'sync_attendance_course_and_instructor')
),
trigger_checks AS (
  SELECT
    130 + trg_exp.seq AS sort_order,
    'Schema and Tables'::TEXT AS section,
    'trigger:' || trg_exp.schema_name || '.' || trg_exp.table_name || '.' || trg_exp.trigger_name AS item_name,
    CASE
      WHEN t.oid IS NULL THEN 'MISSING'
      WHEN p.proname = trg_exp.function_name THEN 'PASS'
      ELSE 'FAIL'
    END AS status,
    CASE
      WHEN t.oid IS NULL THEN 'Trigger missing'
      ELSE 'Calls ' || COALESCE(p.proname::TEXT, '<unknown>')
    END AS details
  FROM expected_triggers trg_exp
  LEFT JOIN pg_catalog.pg_namespace n ON n.nspname = trg_exp.schema_name
  LEFT JOIN pg_catalog.pg_class c ON c.relnamespace = n.oid AND c.relname = trg_exp.table_name
  LEFT JOIN pg_catalog.pg_trigger t ON t.tgrelid = c.oid AND t.tgname = trg_exp.trigger_name AND NOT t.tgisinternal
  LEFT JOIN pg_catalog.pg_proc p ON p.oid = t.tgfoid
),

-- ----------------------------------------------------------------------------
-- Columns and Constraints
-- ----------------------------------------------------------------------------
expected_columns(seq, table_name, column_name, expected_nullable, expected_generated) AS (
  VALUES
    (1, 'attendance', 'attendance_source', 'NO', 'NEVER'),
    (2, 'attendance', 'recorded_by', 'YES', 'NEVER'),
    (3, 'attendance', 'manual_reason', 'YES', 'NEVER'),
    (4, 'students', 'device_fingerprint', 'YES', 'NEVER'),
    (5, 'students', 'has_device_bound', 'YES', 'ALWAYS'),
    (6, 'course_enrollments', 'removed_at', 'YES', 'NEVER'),
    (7, 'attendance_challenges', 'time_step', 'NO', 'NEVER'),
    (8, 'attendance_challenges', 'qr_step', 'NO', 'NEVER'),
    (9, 'attendance_challenges', 'qr_token_hash', 'NO', 'NEVER'),
    (10, 'attendance_challenges', 'expires_at', 'NO', 'NEVER'),
    (11, 'attendance_challenges', 'used_at', 'YES', 'NEVER'),
    (12, 'attendance_challenges', 'finalized_at', 'YES', 'NEVER'),
    (13, 'attendance_attempts', 'fail_count', 'NO', 'NEVER'),
    (14, 'attendance_attempts', 'locked_started_at', 'YES', 'NEVER'),
    (15, 'attendance_attempts', 'locked_until', 'YES', 'NEVER'),
    (16, 'attendance_attempts', 'updated_at', 'NO', 'NEVER')
),
column_checks AS (
  SELECT
    200 + ec.seq AS sort_order,
    'Columns and Constraints'::TEXT AS section,
    'column:' || ec.table_name || '.' || ec.column_name AS item_name,
    CASE
      WHEN col.column_name IS NULL THEN 'MISSING'
      WHEN col.is_nullable = ec.expected_nullable AND col.is_generated = ec.expected_generated THEN 'PASS'
      ELSE 'FAIL'
    END AS status,
    CASE
      WHEN col.column_name IS NULL THEN 'Column missing'
      ELSE 'type=' || col.data_type || ', nullable=' || col.is_nullable || ', generated=' || col.is_generated
    END AS details
  FROM expected_columns ec
  LEFT JOIN information_schema.columns col
    ON col.table_schema = 'public'
   AND col.table_name = ec.table_name
   AND col.column_name = ec.column_name
),
expected_constraints(seq, table_name, constraint_name, expected_type, expected_deltype) AS (
  VALUES
    (1, 'students', 'students_instructor_code_uk', 'u', NULL),
    (2, 'students', 'students_id_instructor_uk', 'u', NULL),
    (3, 'courses', 'courses_id_instructor_uk', 'u', NULL),
    (4, 'course_enrollments', 'enrollments_course_instructor_fk', 'f', 'r'),
    (5, 'course_enrollments', 'enrollments_student_instructor_fk', 'f', 'r'),
    (6, 'attendance', 'attendance_enrollment_fk', 'f', 'r'),
    (7, 'attendance', 'attendance_session_course_instructor_fk', 'f', 'r'),
    (8, 'attendance', 'attendance_student_instructor_fk', 'f', 'r'),
    (9, 'attendance', 'attendance_source_provenance_chk', 'c', NULL)
),
constraint_checks AS (
  SELECT
    230 + ecn.seq AS sort_order,
    'Columns and Constraints'::TEXT AS section,
    'constraint:' || ecn.table_name || '.' || ecn.constraint_name AS item_name,
    CASE
      WHEN con.oid IS NULL THEN 'MISSING'
      WHEN con.contype = ecn.expected_type
       AND (ecn.expected_deltype IS NULL OR con.confdeltype = ecn.expected_deltype) THEN 'PASS'
      ELSE 'FAIL'
    END AS status,
    CASE
      WHEN con.oid IS NULL THEN 'Constraint missing'
      ELSE pg_catalog.pg_get_constraintdef(con.oid)
    END AS details
  FROM expected_constraints ecn
  LEFT JOIN pg_catalog.pg_namespace n ON n.nspname = 'public'
  LEFT JOIN pg_catalog.pg_class c ON c.relnamespace = n.oid AND c.relname = ecn.table_name
  LEFT JOIN pg_catalog.pg_constraint con ON con.conrelid = c.oid AND con.conname = ecn.constraint_name
),

-- ----------------------------------------------------------------------------
-- Indexes
-- ----------------------------------------------------------------------------
expected_indexes(seq, table_name, index_name) AS (
  VALUES
    (1, 'sessions', 'sessions_one_active_per_instructor_uidx'),
    (2, 'course_enrollments', 'enrollments_active_course_idx'),
    (3, 'attendance_audit_logs', 'attendance_audit_instructor_created_idx'),
    (4, 'attendance_audit_logs', 'attendance_audit_session_idx'),
    (5, 'attendance_challenges', 'challenges_active_lookup_idx'),
    (6, 'attendance_challenges', 'challenges_qr_replay_idx'),
    (7, 'students', 'students_instructor_code_uk')
),
index_checks AS (
  SELECT
    300 + ei.seq AS sort_order,
    'Indexes'::TEXT AS section,
    'index:' || ei.table_name || '.' || ei.index_name AS item_name,
    CASE WHEN idx.indexname IS NULL THEN 'MISSING' ELSE 'PASS' END AS status,
    COALESCE(idx.indexdef, 'Index missing') AS details
  FROM expected_indexes ei
  LEFT JOIN pg_catalog.pg_indexes idx
    ON idx.schemaname = 'public'
   AND idx.tablename = ei.table_name
   AND idx.indexname = ei.index_name
),

-- ----------------------------------------------------------------------------
-- Functions and Signatures (18 expected functions)
-- ----------------------------------------------------------------------------
expected_functions(seq, proname, expected_args, expected_secdef, req_auth_exec, req_svc_exec) AS (
  VALUES
    (1,  'is_active_instructor', '', TRUE, TRUE, NULL::BOOLEAN),
    (2,  'set_updated_at', '', FALSE, FALSE, NULL::BOOLEAN),
    (3,  'handle_new_instructor_user', '', TRUE, FALSE, NULL::BOOLEAN),
    (4,  'sync_attendance_course_and_instructor', '', FALSE, FALSE, NULL::BOOLEAN),
    (5,  'platform_set_instructor_status', 'p_admin_user_id uuid, p_instructor_id uuid, p_status text, p_reason text', TRUE, FALSE, TRUE),
    (6,  'instructor_reset_student_fingerprint', 'p_student_id uuid', TRUE, TRUE, FALSE),
    (7,  'enroll_course_students_model_a', 'p_course_id uuid, p_students jsonb, p_enrollments jsonb', TRUE, TRUE, FALSE),
    (8,  'delete_instructor_student_safe', 'p_student_id uuid', TRUE, TRUE, FALSE),
    (9,  'start_session_atomic', 'p_course_id uuid', TRUE, TRUE, FALSE),
    (10, 'close_session_atomic', 'p_session_id uuid', TRUE, TRUE, FALSE),
    (11, 'instructor_record_manual_attendance', 'p_session_id uuid, p_student_id uuid, p_reason text, p_status text, p_notes text', TRUE, TRUE, FALSE),
    (12, 'instructor_remove_course_enrollment', 'p_course_id uuid, p_student_id uuid', TRUE, TRUE, FALSE),
    (13, 'instructor_reactivate_course_enrollment', 'p_course_id uuid, p_student_id uuid', TRUE, TRUE, FALSE),
    (14, 'check_and_increment_rate_limit', 'p_bucket_key text, p_max_requests integer, p_window_seconds integer', TRUE, FALSE, TRUE),
    (15, 'create_attendance_challenge_atomic', 'p_session_id uuid, p_student_id uuid, p_instructor_id uuid, p_time_step bigint, p_qr_step bigint, p_qr_token_hash text, p_expires_at timestamp with time zone', TRUE, FALSE, TRUE),
    (16, 'consume_attendance_challenge', 'p_challenge_id uuid, p_session_id uuid, p_student_id uuid', TRUE, FALSE, TRUE),
    (17, 'record_attendance_attempt_failure', 'p_session_id uuid, p_actor_key text, p_cooldown_seconds integer, p_extended_after integer, p_extended_seconds integer, p_decay_seconds integer', TRUE, FALSE, TRUE),
    (18, 'finalize_student_attendance_atomic', 'p_session_id uuid, p_student_id uuid, p_instructor_id uuid, p_challenge_id uuid, p_device_hash text, p_max_session_age_hours integer', TRUE, FALSE, TRUE)
),
function_checks AS (
  SELECT
    400 + ef.seq AS sort_order,
    'Functions and Signatures'::TEXT AS section,
    'fn:' || ef.proname || '(' || ef.expected_args || ')' AS item_name,
    CASE
      WHEN p.oid IS NULL THEN 'MISSING'
      WHEN pg_catalog.pg_get_function_identity_arguments(p.oid) IS DISTINCT FROM ef.expected_args THEN 'FAIL'
      WHEN p.prosecdef IS DISTINCT FROM ef.expected_secdef THEN 'FAIL'
      WHEN NOT EXISTS (
        SELECT 1 FROM unnest(COALESCE(p.proconfig, ARRAY[]::text[])) cfg
        WHERE cfg IN ('search_path=""', 'search_path=')
      ) THEN 'FAIL'
      WHEN p.proacl IS NULL THEN 'FAIL'
      WHEN EXISTS (
        SELECT 1
        FROM pg_catalog.aclexplode(
          CASE WHEN pg_catalog.array_ndims(p.proacl) = 1 THEN p.proacl ELSE NULL::aclitem[] END
        ) a
        WHERE (a.grantee = 0::oid OR a.grantee = (SELECT oid FROM pg_catalog.pg_roles WHERE rolname = 'anon'))
          AND a.privilege_type = 'EXECUTE'
      ) THEN 'FAIL'
      WHEN pg_catalog.has_function_privilege('authenticated', p.oid, 'EXECUTE') IS DISTINCT FROM ef.req_auth_exec THEN 'FAIL'
      WHEN ef.req_svc_exec IS NOT NULL
       AND pg_catalog.has_function_privilege('service_role', p.oid, 'EXECUTE') IS DISTINCT FROM ef.req_svc_exec THEN 'FAIL'
      ELSE 'PASS'
    END AS status,
    CASE
      WHEN p.oid IS NULL THEN 'Function missing in public'
      ELSE
        'secdef=' || p.prosecdef::text
        || ', config=' || COALESCE(array_to_string(p.proconfig, ','), 'NONE')
        || ', auth_exec=' || pg_catalog.has_function_privilege('authenticated', p.oid, 'EXECUTE')::text
        || ', svc_exec=' || pg_catalog.has_function_privilege('service_role', p.oid, 'EXECUTE')::text
        || ', anon_exec=' || pg_catalog.has_function_privilege('anon', p.oid, 'EXECUTE')::text
    END AS details
  FROM expected_functions ef
  LEFT JOIN pg_catalog.pg_namespace n ON n.nspname = 'public'
  LEFT JOIN pg_catalog.pg_proc p
    ON p.pronamespace = n.oid
   AND p.proname = ef.proname
),
unexpected_fn_public_acl AS (
  SELECT
    499 AS sort_order,
    'Functions and Signatures'::TEXT AS section,
    'all_public_non_ext_functions_no_public_or_anon_exec'::TEXT AS item_name,
    CASE
      WHEN EXISTS (
        SELECT 1
        FROM pg_catalog.pg_proc p
        JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public'
          AND NOT EXISTS (
            SELECT 1 FROM pg_catalog.pg_depend d
            WHERE d.classid = 'pg_catalog.pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e'
          )
          AND (
            p.proacl IS NULL
            OR EXISTS (
              SELECT 1
              FROM pg_catalog.aclexplode(
                CASE WHEN pg_catalog.array_ndims(p.proacl) = 1 THEN p.proacl ELSE NULL::aclitem[] END
              ) a
              WHERE a.grantee = 0::oid OR a.grantee = (SELECT oid FROM pg_catalog.pg_roles WHERE rolname = 'anon')
            )
          )
      ) THEN 'FAIL'
      ELSE 'PASS'
    END AS status,
    COALESCE(
      (
        SELECT 'Exposed: ' || string_agg(p.proname::TEXT, ', ' ORDER BY p.proname)
        FROM pg_catalog.pg_proc p
        JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public'
          AND NOT EXISTS (
            SELECT 1 FROM pg_catalog.pg_depend d
            WHERE d.classid = 'pg_catalog.pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e'
          )
          AND (
            p.proacl IS NULL
            OR EXISTS (
              SELECT 1
              FROM pg_catalog.aclexplode(
                CASE WHEN pg_catalog.array_ndims(p.proacl) = 1 THEN p.proacl ELSE NULL::aclitem[] END
              ) a
              WHERE a.grantee = 0::oid OR a.grantee = (SELECT oid FROM pg_catalog.pg_roles WHERE rolname = 'anon')
            )
          )
      ),
      'Zero non-extension functions allow PUBLIC or anon EXECUTE'
    ) AS details
),

-- ----------------------------------------------------------------------------
-- RLS Policies
-- ----------------------------------------------------------------------------
expected_policies(seq, tablename, policyname, expected_cmd) AS (
  VALUES
    (1,  'instructors', 'instructors_select_own', 'SELECT'),
    (2,  'instructors', 'instructors_update_own', 'UPDATE'),
    (3,  'courses', 'courses_select_own', 'SELECT'),
    (4,  'courses', 'courses_insert_own', 'INSERT'),
    (5,  'courses', 'courses_update_own', 'UPDATE'),
    (6,  'courses', 'courses_delete_own', 'DELETE'),
    (7,  'students', 'students_select_own', 'SELECT'),
    (8,  'students', 'students_insert_own', 'INSERT'),
    (9,  'students', 'students_update_own', 'UPDATE'),
    (10, 'students', 'students_delete_own', 'DELETE'),
    (11, 'course_enrollments', 'enrollments_select_own', 'SELECT'),
    (12, 'course_enrollments', 'enrollments_insert_own', 'INSERT'),
    (13, 'course_enrollments', 'enrollments_update_own', 'UPDATE'),
    (14, 'course_enrollments', 'enrollments_delete_own', 'DELETE'),
    (15, 'sessions', 'sessions_select_own', 'SELECT'),
    (16, 'attendance', 'attendance_select_own', 'SELECT'),
    (17, 'attendance_audit_logs', 'attendance_audit_select_own', 'SELECT')
),
policy_checks AS (
  SELECT
    500 + ep.seq AS sort_order,
    'RLS Policies'::TEXT AS section,
    'policy:' || ep.tablename || '.' || ep.policyname AS item_name,
    CASE
      WHEN pol.policyname IS NULL THEN 'MISSING'
      WHEN pol.cmd = ep.expected_cmd AND 'authenticated' = ANY(pol.roles) THEN 'PASS'
      ELSE 'FAIL'
    END AS status,
    CASE
      WHEN pol.policyname IS NULL THEN 'Policy missing'
      ELSE 'cmd=' || pol.cmd || ', roles=' || array_to_string(pol.roles, ',')
    END AS details
  FROM expected_policies ep
  LEFT JOIN pg_catalog.pg_policies pol
    ON pol.schemaname = 'public'
   AND pol.tablename = ep.tablename
   AND pol.policyname = ep.policyname
),
policy_negative_checks AS (
  SELECT
    530 AS sort_order,
    'RLS Policies'::TEXT AS section,
    'no_client_write_policies_on_sessions_attendance_audit'::TEXT AS item_name,
    CASE
      WHEN EXISTS (
        SELECT 1 FROM pg_catalog.pg_policies
        WHERE schemaname = 'public'
          AND tablename IN ('sessions', 'attendance', 'attendance_audit_logs')
          AND cmd IN ('INSERT', 'UPDATE', 'DELETE', 'ALL')
      ) THEN 'FAIL'
      ELSE 'PASS'
    END AS status,
    COALESCE(
      (
        SELECT 'Unexpected policies: ' || string_agg(tablename::TEXT || '.' || policyname::TEXT || '(' || cmd || ')', ', ')
        FROM pg_catalog.pg_policies
        WHERE schemaname = 'public'
          AND tablename IN ('sessions', 'attendance', 'attendance_audit_logs')
          AND cmd IN ('INSERT', 'UPDATE', 'DELETE', 'ALL')
      ),
      'sessions, attendance, and attendance_audit_logs allow SELECT policies only'
    ) AS details
  UNION ALL
  SELECT
    531,
    'RLS Policies',
    'server_only_tables_default_deny_zero_policies',
    CASE
      WHEN EXISTS (
        SELECT 1 FROM pg_catalog.pg_policies
        WHERE schemaname = 'public'
          AND tablename IN ('platform_admins', 'platform_audit_logs', 'session_secrets', 'attendance_challenges', 'attendance_attempts', 'rate_limits')
      ) THEN 'FAIL'
      ELSE 'PASS'
    END,
    '6 server-only tables must have zero client RLS policies'
),

-- ----------------------------------------------------------------------------
-- Grants and ACLs
-- ----------------------------------------------------------------------------
grant_acl_checks AS (
  SELECT
    601 AS sort_order,
    'Grants and ACLs'::TEXT AS section,
    'zero_public_or_anon_table_column_acls'::TEXT AS item_name,
    CASE
      WHEN EXISTS (
        SELECT 1
        FROM pg_catalog.pg_class c
        JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
        CROSS JOIN LATERAL pg_catalog.aclexplode(
          CASE WHEN pg_catalog.array_ndims(c.relacl) = 1 THEN c.relacl ELSE NULL::aclitem[] END
        ) a
        WHERE n.nspname = 'public'
          AND (a.grantee = 0::oid OR a.grantee = (SELECT oid FROM pg_catalog.pg_roles WHERE rolname = 'anon'))
      ) OR EXISTS (
        SELECT 1
        FROM pg_catalog.pg_attribute att
        JOIN pg_catalog.pg_class c ON c.oid = att.attrelid
        JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
        CROSS JOIN LATERAL pg_catalog.aclexplode(
          CASE WHEN pg_catalog.array_ndims(att.attacl) = 1 THEN att.attacl ELSE NULL::aclitem[] END
        ) a
        WHERE n.nspname = 'public'
          AND (a.grantee = 0::oid OR a.grantee = (SELECT oid FROM pg_catalog.pg_roles WHERE rolname = 'anon'))
      ) THEN 'FAIL'
      ELSE 'PASS'
    END AS status,
    'Checked via pg_catalog.aclexplode on relacl and attacl' AS details
  UNION ALL
  SELECT
    602,
    'Grants and ACLs',
    'students.device_fingerprint_hidden_from_clients',
    CASE
      WHEN NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'students' AND column_name = 'device_fingerprint'
      ) THEN 'MISSING'
      WHEN EXISTS (
        SELECT 1 FROM information_schema.column_privileges
        WHERE table_schema = 'public' AND table_name = 'students' AND column_name = 'device_fingerprint'
          AND grantee IN ('PUBLIC', 'anon', 'authenticated')
      ) THEN 'FAIL'
      ELSE 'PASS'
    END,
    COALESCE(
      (
        SELECT 'Exposed to: ' || string_agg(grantee::TEXT || ':' || privilege_type::TEXT, ', ')
        FROM information_schema.column_privileges
        WHERE table_schema = 'public' AND table_name = 'students' AND column_name = 'device_fingerprint'
          AND grantee IN ('PUBLIC', 'anon', 'authenticated')
      ),
      'Zero client privileges on students.device_fingerprint'
    )
  UNION ALL
  SELECT
    603,
    'Grants and ACLs',
    'students.has_device_bound_select_authenticated',
    CASE
      WHEN NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'students' AND column_name = 'has_device_bound'
      ) THEN 'MISSING'
      WHEN EXISTS (
        SELECT 1 FROM information_schema.column_privileges
        WHERE table_schema = 'public' AND table_name = 'students' AND column_name = 'has_device_bound'
          AND grantee = 'authenticated' AND privilege_type = 'SELECT'
      ) THEN 'PASS'
      ELSE 'FAIL'
    END,
    'Boolean bound flag readable by authenticated without exposing device_fingerprint'
  UNION ALL
  SELECT
    604,
    'Grants and ACLs',
    'bootstrap_zero_client_privs_on_restricted_and_write_tables',
    CASE
      WHEN EXISTS (
        SELECT 1 FROM information_schema.column_privileges
        WHERE table_schema = 'public'
          AND grantee IN ('PUBLIC', 'anon', 'authenticated')
          AND (
            table_name IN ('platform_admins', 'platform_audit_logs', 'session_secrets', 'attendance_challenges', 'attendance_attempts', 'rate_limits')
            OR (table_name IN ('attendance', 'attendance_audit_logs', 'sessions') AND privilege_type IN ('INSERT', 'UPDATE', 'DELETE'))
          )
      ) THEN 'FAIL'
      ELSE 'PASS'
    END,
    'Verifies 04_verify_bootstrap least-privilege rules across server-only and read-only tables'
  UNION ALL
  SELECT
    605,
    'Grants and ACLs',
    'service_role_full_dml_on_all_13_tables',
    CASE
      WHEN (
        SELECT COUNT(*)
        FROM expected_tables et
        WHERE (
          SELECT COUNT(DISTINCT tp.privilege_type)
          FROM information_schema.table_privileges tp
          WHERE tp.table_schema = 'public'
            AND tp.table_name = et.table_name
            AND tp.grantee = 'service_role'
            AND tp.privilege_type IN ('SELECT', 'INSERT', 'UPDATE', 'DELETE')
        ) = 4
      ) = 13 THEN 'PASS'
      ELSE 'FAIL'
    END,
    'Tables with all 4 DML privileges for service_role: ' || (
      SELECT COUNT(*)::text
      FROM expected_tables et
      WHERE (
        SELECT COUNT(DISTINCT tp.privilege_type)
        FROM information_schema.table_privileges tp
        WHERE tp.table_schema = 'public'
          AND tp.table_name = et.table_name
          AND tp.grantee = 'service_role'
          AND tp.privilege_type IN ('SELECT', 'INSERT', 'UPDATE', 'DELETE')
      ) = 4
    ) || '/13'
  UNION ALL
  SELECT
    606,
    'Grants and ACLs',
    'pg_default_acl_postgres_no_public_or_anon',
    CASE
      WHEN EXISTS (
        SELECT 1
        FROM pg_catalog.pg_default_acl d
        LEFT JOIN pg_catalog.pg_namespace n ON n.oid = d.defaclnamespace
        CROSS JOIN LATERAL pg_catalog.aclexplode(
          CASE WHEN pg_catalog.array_ndims(d.defaclacl) = 1 THEN d.defaclacl ELSE NULL::aclitem[] END
        ) a
        WHERE pg_catalog.pg_get_userbyid(d.defaclrole) = 'postgres'
          AND (d.defaclnamespace = 0 OR n.nspname = 'public')
          AND (a.grantee = 0::oid OR a.grantee = (SELECT oid FROM pg_catalog.pg_roles WHERE rolname = 'anon'))
      ) THEN 'FAIL'
      WHEN EXISTS (
        SELECT 1
        FROM pg_catalog.pg_default_acl d
        LEFT JOIN pg_catalog.pg_namespace n ON n.oid = d.defaclnamespace
        WHERE pg_catalog.pg_get_userbyid(d.defaclrole) = 'postgres'
          AND (d.defaclnamespace = 0 OR n.nspname = 'public')
      ) THEN 'PASS'
      ELSE 'MISSING'
    END,
    'postgres creator default ACLs (<GLOBAL> and public) exclude PUBLIC/anon'
  UNION ALL
  SELECT
    607,
    'Grants and ACLs',
    'pg_default_acl_supabase_admin_visibility',
    'INFO',
    COALESCE(
      (
        SELECT string_agg(
          CASE d.defaclnamespace WHEN 0 THEN '<GLOBAL>' ELSE n.nspname::TEXT END
          || ':' || d.defaclobjtype::TEXT || '=' || COALESCE(d.defaclacl::TEXT, 'NULL'),
          ' | '
        )
        FROM pg_catalog.pg_default_acl d
        LEFT JOIN pg_catalog.pg_namespace n ON n.oid = d.defaclnamespace
        WHERE pg_catalog.pg_get_userbyid(d.defaclrole) = 'supabase_admin'
          AND (d.defaclnamespace = 0 OR n.nspname = 'public')
      ),
      'No supabase_admin pg_default_acl entries'
    )
),

-- ----------------------------------------------------------------------------
-- Instructor Data Isolation (Static Catalog, Ownership & Policy Structure)
-- ----------------------------------------------------------------------------
isolation_checks AS (
  SELECT
    701 AS sort_order,
    'Instructor Data Isolation'::TEXT AS section,
    'model_a_no_global_student_code_uniqueness'::TEXT AS item_name,
    CASE
      WHEN NOT EXISTS (
        SELECT 1 FROM pg_catalog.pg_constraint con
        JOIN pg_catalog.pg_class c ON c.oid = con.conrelid
        JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relname = 'students' AND con.conname = 'students_instructor_code_uk'
      ) THEN 'MISSING'
      WHEN EXISTS (
        SELECT 1
        FROM pg_catalog.pg_indexes idx
        WHERE idx.schemaname = 'public'
          AND idx.tablename = 'students'
          AND idx.indexdef LIKE 'CREATE UNIQUE INDEX%'
          AND idx.indexdef ~ '\(student_code\)'
      ) THEN 'FAIL'
      ELSE 'PASS'
    END AS status,
    'Enforces UNIQUE(instructor_id, student_code) with zero global student_code uniqueness' AS details
  UNION ALL
  SELECT
    702,
    'Instructor Data Isolation',
    'is_active_instructor_enforces_active_status_and_uid',
    CASE
      WHEN p.oid IS NULL THEN 'MISSING'
      WHEN pg_catalog.pg_get_functiondef(p.oid) LIKE '%auth.uid()%'
       AND pg_catalog.pg_get_functiondef(p.oid) LIKE '%account_status%'
       AND pg_catalog.pg_get_functiondef(p.oid) LIKE '%active%' THEN 'PASS'
      ELSE 'FAIL'
    END,
    'Verifies active-account + auth.uid() enforcement inside RLS helper'
  FROM (SELECT 1) _
  LEFT JOIN pg_catalog.pg_namespace n ON n.nspname = 'public'
  LEFT JOIN pg_catalog.pg_proc p ON p.pronamespace = n.oid AND p.proname = 'is_active_instructor'
  UNION ALL
  SELECT
    703,
    'Instructor Data Isolation',
    'tenant_policies_bind_auth_uid',
    CASE
      WHEN NOT EXISTS (
        SELECT 1 FROM pg_catalog.pg_policies
        WHERE schemaname = 'public'
          AND tablename IN ('instructors', 'courses', 'students', 'course_enrollments', 'sessions', 'attendance', 'attendance_audit_logs')
      ) THEN 'MISSING'
      WHEN EXISTS (
        SELECT 1 FROM pg_catalog.pg_policies
        WHERE schemaname = 'public'
          AND tablename IN ('instructors', 'courses', 'students', 'course_enrollments', 'sessions', 'attendance', 'attendance_audit_logs')
          AND COALESCE(qual, '') || ' ' || COALESCE(with_check, '') NOT LIKE '%auth.uid()%'
      ) THEN 'FAIL'
      ELSE 'PASS'
    END,
    'Every client RLS policy on tenant tables binds auth.uid()'
  UNION ALL
  SELECT
    704,
    'Instructor Data Isolation',
    'r2_3_9_jwt_claims_fallback_in_role_checked_rpcs',
    CASE
      WHEN COUNT(p.oid) < 12 THEN 'MISSING'
      WHEN COUNT(*) FILTER (
        WHERE pg_catalog.pg_get_functiondef(p.oid) LIKE '%request.jwt.claims%'
      ) = COUNT(p.oid) THEN 'PASS'
      ELSE 'FAIL'
    END,
    'RPCs supporting request.jwt.claims JSON fallback: '
      || COUNT(*) FILTER (WHERE pg_catalog.pg_get_functiondef(p.oid) LIKE '%request.jwt.claims%')::text
      || '/' || COUNT(p.oid)::text
  FROM pg_catalog.pg_proc p
  JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname IN (
      'start_session_atomic',
      'close_session_atomic',
      'instructor_record_manual_attendance',
      'delete_instructor_student_safe',
      'platform_set_instructor_status',
      'check_and_increment_rate_limit',
      'create_attendance_challenge_atomic',
      'consume_attendance_challenge',
      'record_attendance_attempt_failure',
      'finalize_student_attendance_atomic',
      'instructor_remove_course_enrollment',
      'instructor_reactivate_course_enrollment'
    )
),

-- ----------------------------------------------------------------------------
-- R3.1 Enrollment Soft Removal
-- ----------------------------------------------------------------------------
r3_1_checks AS (
  SELECT
    801 AS sort_order,
    'R3.1 Enrollment Soft Removal'::TEXT AS section,
    'column:course_enrollments.removed_at'::TEXT AS item_name,
    CASE
      WHEN col.column_name IS NULL THEN 'MISSING'
      WHEN col.is_nullable = 'YES' AND col.data_type = 'timestamp with time zone' THEN 'PASS'
      ELSE 'FAIL'
    END AS status,
    COALESCE('type=' || col.data_type || ', nullable=' || col.is_nullable, 'Column removed_at not yet applied (Packet 07)') AS details
  FROM (SELECT 1) _
  LEFT JOIN information_schema.columns col
    ON col.table_schema = 'public' AND col.table_name = 'course_enrollments' AND col.column_name = 'removed_at'
  UNION ALL
  SELECT
    802,
    'R3.1 Enrollment Soft Removal',
    'removed_at_select_only_for_authenticated_zero_client_writes',
    CASE
      WHEN NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'course_enrollments' AND column_name = 'removed_at'
      ) THEN 'MISSING'
      WHEN EXISTS (
        SELECT 1 FROM information_schema.column_privileges
        WHERE table_schema = 'public' AND table_name = 'course_enrollments' AND column_name = 'removed_at'
          AND grantee = 'authenticated' AND privilege_type = 'SELECT'
      ) AND NOT EXISTS (
        SELECT 1 FROM information_schema.column_privileges
        WHERE table_schema = 'public' AND table_name = 'course_enrollments' AND column_name = 'removed_at'
          AND grantee IN ('PUBLIC', 'anon', 'authenticated') AND privilege_type IN ('INSERT', 'UPDATE', 'REFERENCES')
      ) AND NOT EXISTS (
        SELECT 1
        FROM pg_catalog.pg_attribute att
        JOIN pg_catalog.pg_class c ON c.oid = att.attrelid
        JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
        CROSS JOIN LATERAL pg_catalog.aclexplode(
          CASE WHEN pg_catalog.array_ndims(att.attacl) = 1 THEN att.attacl ELSE NULL::aclitem[] END
        ) a
        WHERE n.nspname = 'public' AND c.relname = 'course_enrollments' AND att.attname = 'removed_at'
          AND (a.grantee = 0::oid OR a.grantee = (SELECT oid FROM pg_catalog.pg_roles WHERE rolname = 'anon'))
      ) THEN 'PASS'
      ELSE 'FAIL'
    END,
    'Verifies authenticated SELECT-only on removed_at and zero PUBLIC/anon access'
  UNION ALL
  SELECT
    803,
    'R3.1 Enrollment Soft Removal',
    'index:enrollments_active_course_idx',
    CASE
      WHEN EXISTS (
        SELECT 1 FROM pg_catalog.pg_indexes
        WHERE schemaname = 'public' AND tablename = 'course_enrollments' AND indexname = 'enrollments_active_course_idx'
          AND indexdef LIKE '%removed_at IS NULL%'
      ) THEN 'PASS'
      ELSE 'MISSING'
    END,
    'Partial index on active enrollments (WHERE removed_at IS NULL)'
  UNION ALL
  SELECT
    804,
    'R3.1 Enrollment Soft Removal',
    'rpc:instructor_remove_course_enrollment_hardened',
    CASE
      WHEN p.oid IS NULL THEN 'MISSING'
      WHEN pg_catalog.pg_get_functiondef(p.oid) LIKE '%COURSE_ARCHIVED%'
       AND pg_catalog.pg_get_functiondef(p.oid) LIKE '%FOR UPDATE%'
       AND pg_catalog.pg_get_functiondef(p.oid) LIKE '%public.attendance%' THEN 'PASS'
      ELSE 'FAIL'
    END,
    'Checks archived-course lock, row lock, and attendance-history preservation'
  FROM (SELECT 1) _
  LEFT JOIN pg_catalog.pg_namespace n ON n.nspname = 'public'
  LEFT JOIN pg_catalog.pg_proc p ON p.pronamespace = n.oid AND p.proname = 'instructor_remove_course_enrollment'
  UNION ALL
  SELECT
    805,
    'R3.1 Enrollment Soft Removal',
    'rpc:instructor_reactivate_course_enrollment_hardened',
    CASE
      WHEN p.oid IS NULL THEN 'MISSING'
      WHEN pg_catalog.pg_get_functiondef(p.oid) LIKE '%COURSE_ARCHIVED%'
       AND pg_catalog.pg_get_functiondef(p.oid) LIKE '%ENROLLMENT_ALREADY_ACTIVE%' THEN 'PASS'
      ELSE 'FAIL'
    END,
    'Checks archived-course guard and in-place removed_at reactivation'
  FROM (SELECT 1) _
  LEFT JOIN pg_catalog.pg_namespace n ON n.nspname = 'public'
  LEFT JOIN pg_catalog.pg_proc p ON p.pronamespace = n.oid AND p.proname = 'instructor_reactivate_course_enrollment'
  UNION ALL
  SELECT
    806,
    'R3.1 Enrollment Soft Removal',
    'attendance_and_import_rpcs_enforce_removed_at',
    CASE
      WHEN (
        SELECT COUNT(*) FROM pg_catalog.pg_proc p
        JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public'
          AND p.proname IN (
            'enroll_course_students_model_a',
            'create_attendance_challenge_atomic',
            'finalize_student_attendance_atomic',
            'instructor_record_manual_attendance'
          )
      ) < 4 THEN 'MISSING'
      WHEN (
        SELECT COUNT(*) FROM pg_catalog.pg_proc p
        JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public'
          AND p.proname IN (
            'enroll_course_students_model_a',
            'create_attendance_challenge_atomic',
            'finalize_student_attendance_atomic',
            'instructor_record_manual_attendance'
          )
          AND pg_catalog.pg_get_functiondef(p.oid) LIKE '%removed_at%'
      ) = 4 THEN 'PASS'
      ELSE 'FAIL'
    END,
    'All 4 attendance/enrollment RPCs reference removed_at (re-activate on import, reject on attendance)'
  UNION ALL
  SELECT
    807,
    'R3.1 Enrollment Soft Removal',
    'fk:attendance_enrollment_fk_on_delete_restrict',
    CASE
      WHEN con.oid IS NULL THEN 'MISSING'
      WHEN con.confdeltype = 'r' THEN 'PASS'
      ELSE 'FAIL'
    END,
    COALESCE(pg_catalog.pg_get_constraintdef(con.oid), 'attendance_enrollment_fk missing')
  FROM (SELECT 1) _
  LEFT JOIN pg_catalog.pg_namespace n ON n.nspname = 'public'
  LEFT JOIN pg_catalog.pg_class c ON c.relnamespace = n.oid AND c.relname = 'attendance'
  LEFT JOIN pg_catalog.pg_constraint con ON con.conrelid = c.oid AND con.conname = 'attendance_enrollment_fk'
),

-- ----------------------------------------------------------------------------
-- Unified Output + Section Summary
-- ----------------------------------------------------------------------------
all_checks AS (
  SELECT * FROM table_checks
  UNION ALL SELECT * FROM extension_and_pub_checks
  UNION ALL SELECT * FROM trigger_checks
  UNION ALL SELECT * FROM column_checks
  UNION ALL SELECT * FROM constraint_checks
  UNION ALL SELECT * FROM index_checks
  UNION ALL SELECT * FROM function_checks
  UNION ALL SELECT * FROM unexpected_fn_public_acl
  UNION ALL SELECT * FROM policy_checks
  UNION ALL SELECT * FROM policy_negative_checks
  UNION ALL SELECT * FROM grant_acl_checks
  UNION ALL SELECT * FROM isolation_checks
  UNION ALL SELECT * FROM r3_1_checks
),
summary_row AS (
  SELECT
    0 AS sort_order,
    'SUMMARY'::TEXT AS section,
    'overall_r3_1_2_verification'::TEXT AS item_name,
    CASE
      WHEN COUNT(*) FILTER (WHERE status = 'FAIL') > 0 THEN 'FAIL'
      WHEN COUNT(*) FILTER (WHERE status = 'MISSING') > 0 THEN 'MISSING'
      ELSE 'PASS'
    END AS status,
    'PASS=' || COUNT(*) FILTER (WHERE status = 'PASS')::text
      || ', MISSING=' || COUNT(*) FILTER (WHERE status = 'MISSING')::text
      || ', FAIL=' || COUNT(*) FILTER (WHERE status = 'FAIL')::text
      || ', INFO=' || COUNT(*) FILTER (WHERE status = 'INFO')::text
      AS details
  FROM all_checks
)
SELECT section, item_name, status, details
FROM (
  SELECT * FROM summary_row
  UNION ALL
  SELECT * FROM all_checks
) report
ORDER BY sort_order, item_name;
