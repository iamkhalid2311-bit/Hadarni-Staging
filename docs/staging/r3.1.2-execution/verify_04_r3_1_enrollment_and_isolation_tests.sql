-- ============================================================================
-- HADARNI — STAGING VERIFICATION 04
-- R3.1.2 Enrollment Soft-Removal, FK Protection & Instructor Isolation Tests
-- ============================================================================
-- TARGET STAGING PROJECT : cgkykcofefumexvulbjn (hadarni-staging-r312)
-- FORBIDDEN TARGET       : wbyowihgqhxgyhjkuiwk (Production — NEVER execute here)
-- SOURCE AUTHORITY       : tests/database/r3_1_enrollment_soft_removal.sql (verbatim)
-- PREREQUISITE           : Packets 01 through 07 committed AND verify_01..03 passed.
-- TRANSACTION SAFETY     : Runs inside `BEGIN; ... ROLLBACK;` using synthetic
--                          test UUIDs only. All synthetic rows roll back cleanly.
--
-- HOW EACH TEST IDENTITY IS ESTABLISHED (AND WHAT EACH PROVES):
--   1. Owner / Fixture Setup (`postgres`, default role): creates 3 synthetic auth
--      users (`aaaaaaaa-...`, `bbbbbbbb-...`, `cccccccc-...`), triggering
--      `instructors` provisioning, and seeds synthetic courses/students/enrollments.
--      Owner/service queries DO NOT prove RLS isolation.
--   2. `anon` (`SET LOCAL ROLE anon` + `request.jwt.claims='{"role":"anon"}'`):
--      Proves `anon` hits `42501 insufficient_privilege` on `course_enrollments`
--      and on all 6 R3.1.2 RPCs.
--   3. Instructor A (`SET LOCAL ROLE authenticated` + sub `aaaaaaaa-...`):
--      Proves authenticated RLS + RPC behavior: direct `UPDATE(removed_at)` fails
--      (`42501`), direct `DELETE` with attendance fails (`23503` on
--      `attendance_enrollment_fk`), clean removal physically deletes (`FALSE`),
--      historical removal soft-deletes (`TRUE`), archived courses reject ops,
--      Course B stays active after Course A removal, reactivation & re-enrollment
--      keep 1 active row and preserve notes & attendance.
--   4. `service_role` (`SET LOCAL ROLE service_role` + `request.jwt.claims='{"role":"service_role"}'`):
--      Proves ONLY `service_role`-gated attendance RPC rules (`NOT_ENROLLED` in
--      Course A1 vs challenge success in Course A2). Because `service_role`
--      bypasses RLS, this section does NOT prove authenticated RLS isolation.
--   5. Instructor B (`SET LOCAL ROLE authenticated` + sub `bbbbbbbb-...`):
--      PROVES AUTHENTICATED RLS & RPC CROSS-TENANT ISOLATION (`SELECT` = 0 rows,
--      `UPDATE` = 0 rows, direct `DELETE` = 0 rows, RPCs raise `UNAUTHORIZED_COURSE`).
--   6. Suspended Instructor C (`SET LOCAL ROLE authenticated` + legacy GUC claims
--      + sub `cccccccc-...`): proves suspended denial + legacy claim fallback.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- [R3.1.1-1] Column Schema, Column ACLs & Function EXECUTE ACLs
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_priv TEXT;
  v_fn REGPROCEDURE;
  v_auth_fns REGPROCEDURE[] := ARRAY[
    'public.instructor_remove_course_enrollment(uuid, uuid)'::regprocedure,
    'public.instructor_reactivate_course_enrollment(uuid, uuid)'::regprocedure,
    'public.enroll_course_students_model_a(uuid, jsonb, jsonb)'::regprocedure,
    'public.instructor_record_manual_attendance(uuid, uuid, text, text, text)'::regprocedure
  ];
  v_srv_fns REGPROCEDURE[] := ARRAY[
    'public.create_attendance_challenge_atomic(uuid, uuid, uuid, bigint, bigint, text, timestamp with time zone)'::regprocedure,
    'public.finalize_student_attendance_atomic(uuid, uuid, uuid, uuid, text, integer)'::regprocedure
  ];
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'course_enrollments'
      AND column_name = 'removed_at'
      AND is_nullable = 'YES'
  ) THEN
    RAISE EXCEPTION 'T311_FAIL_COL: course_enrollments.removed_at column missing';
  END IF;

  -- Zero PUBLIC (0::oid) table or column privileges on course_enrollments / removed_at
  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    CROSS JOIN LATERAL pg_catalog.aclexplode(
      CASE WHEN pg_catalog.array_ndims(c.relacl) = 1 THEN c.relacl ELSE NULL::aclitem[] END
    ) a
    WHERE n.nspname = 'public'
      AND c.relname = 'course_enrollments'
      AND a.grantee = 0::oid
  ) OR EXISTS (
    SELECT 1
    FROM pg_catalog.pg_attribute att
    JOIN pg_catalog.pg_class c ON c.oid = att.attrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    CROSS JOIN LATERAL pg_catalog.aclexplode(
      CASE WHEN pg_catalog.array_ndims(att.attacl) = 1 THEN att.attacl ELSE NULL::aclitem[] END
    ) a
    WHERE n.nspname = 'public'
      AND c.relname = 'course_enrollments'
      AND att.attname = 'removed_at'
      AND a.grantee = 0::oid
  ) THEN
    RAISE EXCEPTION 'T311_FAIL_PUBLIC_ACL: PUBLIC retains privilege on course_enrollments or removed_at';
  END IF;

  -- authenticated: SELECT(removed_at) ONLY, zero INSERT/UPDATE/REFERENCES on removed_at
  IF NOT pg_catalog.has_column_privilege('authenticated', 'public.course_enrollments', 'removed_at', 'SELECT') THEN
    RAISE EXCEPTION 'T311_FAIL_AUTH_SEL: authenticated missing SELECT on removed_at';
  END IF;

  FOREACH v_priv IN ARRAY ARRAY['INSERT', 'UPDATE', 'REFERENCES'] LOOP
    IF pg_catalog.has_column_privilege('authenticated', 'public.course_enrollments', 'removed_at', v_priv) THEN
      RAISE EXCEPTION 'T311_FAIL_AUTH_WRITE: authenticated unexpectedly holds % on removed_at', v_priv;
    END IF;
  END LOOP;

  -- anon: zero privileges on course_enrollments & removed_at
  FOREACH v_priv IN ARRAY ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'REFERENCES'] LOOP
    IF pg_catalog.has_table_privilege('anon', 'public.course_enrollments', v_priv) THEN
      RAISE EXCEPTION 'T311_FAIL_ANON_TBL: anon unexpectedly holds % on course_enrollments', v_priv;
    END IF;
    IF v_priv <> 'DELETE' AND pg_catalog.has_column_privilege('anon', 'public.course_enrollments', 'removed_at', v_priv) THEN
      RAISE EXCEPTION 'T311_FAIL_ANON_COL: anon unexpectedly holds % on removed_at', v_priv;
    END IF;
  END LOOP;

  -- service_role: full table DML preserved
  FOREACH v_priv IN ARRAY ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE'] LOOP
    IF NOT pg_catalog.has_table_privilege('service_role', 'public.course_enrollments', v_priv) THEN
      RAISE EXCEPTION 'T311_FAIL_SRV_TBL: service_role missing % on course_enrollments', v_priv;
    END IF;
  END LOOP;

  -- Function EXECUTE ACLs verified strictly via pg_proc.proacl + pg_catalog.aclexplode
  -- (checking grantee = 0 for PUBLIC instead of has_function_privilege('PUBLIC', ...))
  FOREACH v_fn IN ARRAY v_auth_fns LOOP
    IF EXISTS (
      SELECT 1
      FROM pg_catalog.pg_proc p
      WHERE p.oid = v_fn
        AND (
          p.proacl IS NULL
          OR EXISTS (
            SELECT 1
            FROM pg_catalog.aclexplode(p.proacl) a
            WHERE a.grantee = 0::oid
              AND a.privilege_type = 'EXECUTE'
          )
        )
    ) THEN
      RAISE EXCEPTION 'T312_FAIL_FN_PUBLIC_ACL: PUBLIC retains EXECUTE on %', v_fn;
    END IF;

    IF NOT EXISTS (
      SELECT 1
      FROM pg_catalog.pg_proc p
      CROSS JOIN LATERAL pg_catalog.aclexplode(p.proacl) a
      JOIN pg_catalog.pg_roles r ON r.oid = a.grantee
      WHERE p.oid = v_fn
        AND r.rolname = 'authenticated'
        AND a.privilege_type = 'EXECUTE'
    ) OR EXISTS (
      SELECT 1
      FROM pg_catalog.pg_proc p
      CROSS JOIN LATERAL pg_catalog.aclexplode(p.proacl) a
      JOIN pg_catalog.pg_roles r ON r.oid = a.grantee
      WHERE p.oid = v_fn
        AND r.rolname IN ('anon', 'service_role')
        AND a.privilege_type = 'EXECUTE'
    ) THEN
      RAISE EXCEPTION 'T312_FAIL_FN_AUTH_ACL: unexpected EXECUTE ACL on %', v_fn;
    END IF;
  END LOOP;

  FOREACH v_fn IN ARRAY v_srv_fns LOOP
    IF EXISTS (
      SELECT 1
      FROM pg_catalog.pg_proc p
      WHERE p.oid = v_fn
        AND (
          p.proacl IS NULL
          OR EXISTS (
            SELECT 1
            FROM pg_catalog.aclexplode(p.proacl) a
            WHERE a.grantee = 0::oid
              AND a.privilege_type = 'EXECUTE'
          )
        )
    ) THEN
      RAISE EXCEPTION 'T312_FAIL_FN_SRV_PUBLIC_ACL: PUBLIC retains EXECUTE on %', v_fn;
    END IF;

    IF NOT EXISTS (
      SELECT 1
      FROM pg_catalog.pg_proc p
      CROSS JOIN LATERAL pg_catalog.aclexplode(p.proacl) a
      JOIN pg_catalog.pg_roles r ON r.oid = a.grantee
      WHERE p.oid = v_fn
        AND r.rolname = 'service_role'
        AND a.privilege_type = 'EXECUTE'
    ) OR EXISTS (
      SELECT 1
      FROM pg_catalog.pg_proc p
      CROSS JOIN LATERAL pg_catalog.aclexplode(p.proacl) a
      JOIN pg_catalog.pg_roles r ON r.oid = a.grantee
      WHERE p.oid = v_fn
        AND r.rolname IN ('anon', 'authenticated')
        AND a.privilege_type = 'EXECUTE'
    ) THEN
      RAISE EXCEPTION 'T312_FAIL_FN_SRV_ACL: unexpected EXECUTE ACL on %', v_fn;
    END IF;
  END LOOP;
END $$;

-- ----------------------------------------------------------------------------
-- [R3.1.1-2] Privileged Test Fixture Setup (Owner Role)
-- ----------------------------------------------------------------------------
INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data) VALUES
  ('aaaaaaaa-0000-4000-8000-000000000311', 'authenticated', 'authenticated', 'r311_a@uni.local', '{"name":"Dr R311 A"}'::jsonb),
  ('bbbbbbbb-0000-4000-8000-000000000311', 'authenticated', 'authenticated', 'r311_b@uni.local', '{"name":"Dr R311 B"}'::jsonb),
  ('cccccccc-0000-4000-8000-000000000311', 'authenticated', 'authenticated', 'r311_susp@uni.local', '{"name":"Dr R311 Susp"}'::jsonb)
ON CONFLICT (id) DO NOTHING;

UPDATE public.instructors
SET account_status = 'suspended', suspended_at = NOW(), suspended_reason = 'Test suspension'
WHERE id = 'cccccccc-0000-4000-8000-000000000311';

INSERT INTO public.courses (id, instructor_id, title, archived_at) VALUES
  ('10000000-0000-4000-8000-000000000311', 'aaaaaaaa-0000-4000-8000-000000000311', 'Course A1', NULL),
  ('10000000-0000-4000-8000-000000000312', 'aaaaaaaa-0000-4000-8000-000000000311', 'Course A2', NULL),
  ('10000000-0000-4000-8000-000000000313', 'aaaaaaaa-0000-4000-8000-000000000311', 'Course A Archived', NOW()),
  ('10000000-0000-4000-8000-000000000314', 'bbbbbbbb-0000-4000-8000-000000000311', 'Course B1', NULL);

INSERT INTO public.students (id, instructor_id, student_code, name, is_active) VALUES
  ('20000000-0000-4000-8000-000000000311', 'aaaaaaaa-0000-4000-8000-000000000311', 'R311_001', 'Student A1', TRUE),
  ('20000000-0000-4000-8000-000000000312', 'aaaaaaaa-0000-4000-8000-000000000311', 'R311_002', 'Student Clean', TRUE),
  ('20000000-0000-4000-8000-000000000313', 'bbbbbbbb-0000-4000-8000-000000000311', 'R311_001', 'Student B1', TRUE);

INSERT INTO public.course_enrollments (course_id, student_id, instructor_id, notes) VALUES
  ('10000000-0000-4000-8000-000000000311', '20000000-0000-4000-8000-000000000311', 'aaaaaaaa-0000-4000-8000-000000000311', 'Keep A1 note'),
  ('10000000-0000-4000-8000-000000000312', '20000000-0000-4000-8000-000000000311', 'aaaaaaaa-0000-4000-8000-000000000311', 'Keep A2 note'),
  ('10000000-0000-4000-8000-000000000313', '20000000-0000-4000-8000-000000000311', 'aaaaaaaa-0000-4000-8000-000000000311', 'Archived note'),
  ('10000000-0000-4000-8000-000000000311', '20000000-0000-4000-8000-000000000312', 'aaaaaaaa-0000-4000-8000-000000000311', NULL),
  ('10000000-0000-4000-8000-000000000314', '20000000-0000-4000-8000-000000000313', 'bbbbbbbb-0000-4000-8000-000000000311', NULL);

-- Historical closed session & attendance in Course A1, ONE active session for Inst A (A1)
-- and ONE active session for Inst B (B1), obeying `sessions_one_active_per_instructor_uidx`.
-- Course A2 starts closed and is activated after Course A1 session checks finish.
INSERT INTO public.sessions (id, course_id, instructor_id, is_active, closed_at) VALUES
  ('30000000-0000-4000-8000-000000000310', '10000000-0000-4000-8000-000000000311', 'aaaaaaaa-0000-4000-8000-000000000311', FALSE, NOW() - INTERVAL '1 hour'),
  ('30000000-0000-4000-8000-000000000311', '10000000-0000-4000-8000-000000000311', 'aaaaaaaa-0000-4000-8000-000000000311', TRUE, NULL),
  ('30000000-0000-4000-8000-000000000312', '10000000-0000-4000-8000-000000000312', 'aaaaaaaa-0000-4000-8000-000000000311', FALSE, NOW() - INTERVAL '30 minutes'),
  ('30000000-0000-4000-8000-000000000313', '10000000-0000-4000-8000-000000000313', 'aaaaaaaa-0000-4000-8000-000000000311', FALSE, NOW() - INTERVAL '30 minutes'),
  ('30000000-0000-4000-8000-000000000314', '10000000-0000-4000-8000-000000000314', 'bbbbbbbb-0000-4000-8000-000000000311', TRUE, NULL);

INSERT INTO public.attendance (session_id, course_id, student_id, instructor_id, status, attendance_source)
VALUES ('30000000-0000-4000-8000-000000000310', '10000000-0000-4000-8000-000000000311', '20000000-0000-4000-8000-000000000311', 'aaaaaaaa-0000-4000-8000-000000000311', 'present', 'electronic');

-- Pre-issued consumed challenge on Course A1 active session prior to soft-removal
INSERT INTO public.attendance_challenges (
  id, session_id, student_id, instructor_id, time_step, qr_step, qr_token_hash, expires_at, used_at
) VALUES (
  '70000000-0000-4000-8000-000000000311',
  '30000000-0000-4000-8000-000000000311',
  '20000000-0000-4000-8000-000000000311',
  'aaaaaaaa-0000-4000-8000-000000000311',
  1000,
  1000,
  'hash_pre_a1',
  NOW() + INTERVAL '40 seconds',
  NOW()
);

-- ----------------------------------------------------------------------------
-- [R3.1.1-3] `anon` Negative Tests (Table Access & All 6 RPCs Denied)
-- ----------------------------------------------------------------------------
SELECT set_config('request.jwt.claim.sub', '', true),
       set_config('request.jwt.claim.role', '', true),
       set_config('request.jwt.claims', '{"role":"anon"}', true);
SET LOCAL ROLE anon;

DO $$
DECLARE
  v_sqlstate TEXT;
BEGIN
  BEGIN
    PERFORM 1 FROM public.course_enrollments LIMIT 1;
    RAISE EXCEPTION 'T311_FAIL_ANON_SELECT: anon read course_enrollments';
  EXCEPTION WHEN insufficient_privilege THEN
    GET STACKED DIAGNOSTICS v_sqlstate = RETURNED_SQLSTATE;
    IF v_sqlstate IS DISTINCT FROM '42501' THEN RAISE; END IF;
  END;

  -- anon DELETE MUST fail specifically due to privilege denial (42501), NOT FK
  BEGIN
    DELETE FROM public.course_enrollments
    WHERE course_id = '10000000-0000-4000-8000-000000000311';
    RAISE EXCEPTION 'T312_FAIL_ANON_DEL: anon deleted course_enrollments';
  EXCEPTION WHEN insufficient_privilege THEN
    GET STACKED DIAGNOSTICS v_sqlstate = RETURNED_SQLSTATE;
    IF v_sqlstate IS DISTINCT FROM '42501' THEN RAISE; END IF;
  END;

  BEGIN
    PERFORM public.instructor_remove_course_enrollment(
      '10000000-0000-4000-8000-000000000311',
      '20000000-0000-4000-8000-000000000311'
    );
    RAISE EXCEPTION 'T311_FAIL_ANON_REM: anon executed instructor_remove_course_enrollment';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  BEGIN
    PERFORM public.instructor_reactivate_course_enrollment(
      '10000000-0000-4000-8000-000000000311',
      '20000000-0000-4000-8000-000000000311'
    );
    RAISE EXCEPTION 'T311_FAIL_ANON_REACT: anon executed instructor_reactivate_course_enrollment';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  BEGIN
    PERFORM public.enroll_course_students_model_a(
      '10000000-0000-4000-8000-000000000311',
      '[]'::jsonb,
      '[]'::jsonb
    );
    RAISE EXCEPTION 'T311_FAIL_ANON_IMP: anon executed enroll_course_students_model_a';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  BEGIN
    PERFORM * FROM public.instructor_record_manual_attendance(
      '30000000-0000-4000-8000-000000000311',
      '20000000-0000-4000-8000-000000000311',
      'anon attempt',
      'manual',
      NULL
    );
    RAISE EXCEPTION 'T311_FAIL_ANON_MAN: anon executed instructor_record_manual_attendance';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  BEGIN
    PERFORM public.create_attendance_challenge_atomic(
      '30000000-0000-4000-8000-000000000311',
      '20000000-0000-4000-8000-000000000311',
      'aaaaaaaa-0000-4000-8000-000000000311',
      1001, 1001, 'hash_anon', NOW() + INTERVAL '40 seconds'
    );
    RAISE EXCEPTION 'T311_FAIL_ANON_CH: anon executed create_attendance_challenge_atomic';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  BEGIN
    PERFORM public.finalize_student_attendance_atomic(
      '30000000-0000-4000-8000-000000000311',
      '20000000-0000-4000-8000-000000000311',
      'aaaaaaaa-0000-4000-8000-000000000311',
      '70000000-0000-4000-8000-000000000311',
      'dev1', 12
    );
    RAISE EXCEPTION 'T311_FAIL_ANON_FIN: anon executed finalize_student_attendance_atomic';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;

RESET ROLE;

-- ----------------------------------------------------------------------------
-- [R3.1.1-4] `authenticated` Inst A (Modern Empty Legacy Claim + JSON Claims)
-- ----------------------------------------------------------------------------
SELECT set_config('request.jwt.claim.sub', '', true),
       set_config('request.jwt.claim.role', '', true),
       set_config('request.jwt.claims', '{"sub":"aaaaaaaa-0000-4000-8000-000000000311","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;

DO $$
DECLARE
  v_soft BOOLEAN;
  v_msg TEXT;
  v_sqlstate TEXT;
  v_constraint TEXT;
BEGIN
  -- 1. Direct client-side UPDATE (removed_at) MUST fail specifically with 42501 privilege error
  BEGIN
    UPDATE public.course_enrollments
    SET removed_at = '2000-01-01'::timestamptz
    WHERE course_id = '10000000-0000-4000-8000-000000000311'
      AND student_id = '20000000-0000-4000-8000-000000000311';
    RAISE EXCEPTION 'T311_FAIL_DIRECT_UPD: authenticated directly updated removed_at';
  EXCEPTION WHEN insufficient_privilege THEN
    GET STACKED DIAGNOSTICS v_sqlstate = RETURNED_SQLSTATE;
    IF v_sqlstate IS DISTINCT FROM '42501' THEN RAISE; END IF;
  END;

  -- 2. Direct DELETE of own enrollment WITH historical attendance MUST fail specifically
  --    due to SQLSTATE 23503 + CONSTRAINT_NAME = 'attendance_enrollment_fk' (NOT RLS/privileges)
  BEGIN
    DELETE FROM public.course_enrollments
    WHERE course_id = '10000000-0000-4000-8000-000000000311'
      AND student_id = '20000000-0000-4000-8000-000000000311';
    RAISE EXCEPTION 'T311_FAIL_FK_DEL: deleted enrollment despite historical attendance';
  EXCEPTION WHEN foreign_key_violation THEN
    GET STACKED DIAGNOSTICS
      v_sqlstate = RETURNED_SQLSTATE,
      v_constraint = CONSTRAINT_NAME;
    IF v_sqlstate IS DISTINCT FROM '23503' OR v_constraint IS DISTINCT FROM 'attendance_enrollment_fk' THEN
      RAISE EXCEPTION 'T312_FAIL_FK_NAME: expected 23503/attendance_enrollment_fk, got %/%', v_sqlstate, v_constraint;
    END IF;
  END;

  -- 3. Physical deletion succeeds via RPC when student has NO historical attendance in course
  v_soft := public.instructor_remove_course_enrollment(
    '10000000-0000-4000-8000-000000000311',
    '20000000-0000-4000-8000-000000000312'
  );
  IF v_soft IS DISTINCT FROM FALSE THEN
    RAISE EXCEPTION 'T311_FAIL_CLEAN_DEL: expected physical delete (FALSE), got %', v_soft;
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.course_enrollments
    WHERE course_id = '10000000-0000-4000-8000-000000000311'
      AND student_id = '20000000-0000-4000-8000-000000000312'
  ) THEN
    RAISE EXCEPTION 'T311_FAIL_CLEAN_ROW: clean enrollment was not deleted';
  END IF;

  -- 4. Soft-removal via RPC when historical attendance exists -> returns TRUE, keeps row & attendance
  v_soft := public.instructor_remove_course_enrollment(
    '10000000-0000-4000-8000-000000000311',
    '20000000-0000-4000-8000-000000000311'
  );
  IF v_soft IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'T311_FAIL_SOFT_REM: expected soft-removal (TRUE), got %', v_soft;
  END IF;

  -- Re-removing already soft-removed enrollment rejects explicitly
  BEGIN
    PERFORM public.instructor_remove_course_enrollment(
      '10000000-0000-4000-8000-000000000311',
      '20000000-0000-4000-8000-000000000311'
    );
    RAISE EXCEPTION 'T311_FAIL_DOUBLE_REM';
  EXCEPTION WHEN raise_exception THEN
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
    IF v_msg NOT LIKE '%ENROLLMENT_ALREADY_REMOVED%' THEN RAISE; END IF;
  END;

  -- 5. Archived-course denial on removal, reactivation, and manual attendance
  BEGIN
    PERFORM public.instructor_remove_course_enrollment(
      '10000000-0000-4000-8000-000000000313',
      '20000000-0000-4000-8000-000000000311'
    );
    RAISE EXCEPTION 'T311_FAIL_ARCH_REM';
  EXCEPTION WHEN raise_exception THEN
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
    IF v_msg NOT LIKE '%COURSE_ARCHIVED%' THEN RAISE; END IF;
  END;

  BEGIN
    PERFORM public.instructor_reactivate_course_enrollment(
      '10000000-0000-4000-8000-000000000313',
      '20000000-0000-4000-8000-000000000311'
    );
    RAISE EXCEPTION 'T312_FAIL_ARCH_REACT';
  EXCEPTION WHEN raise_exception THEN
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
    IF v_msg NOT LIKE '%COURSE_ARCHIVED%' THEN RAISE; END IF;
  END;

  BEGIN
    PERFORM * FROM public.instructor_record_manual_attendance(
      '30000000-0000-4000-8000-000000000313',
      '20000000-0000-4000-8000-000000000311',
      'Archived course manual test',
      'manual',
      NULL
    );
    RAISE EXCEPTION 'T312_FAIL_ARCH_MAN';
  EXCEPTION WHEN raise_exception THEN
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
    IF v_msg NOT LIKE '%COURSE_ARCHIVED%' THEN RAISE; END IF;
  END;

  -- 6a. Manual attendance rejects removed Course A1 enrollment
  BEGIN
    PERFORM * FROM public.instructor_record_manual_attendance(
      '30000000-0000-4000-8000-000000000311',
      '20000000-0000-4000-8000-000000000311',
      'Should reject removed enrollment',
      'manual',
      NULL
    );
    RAISE EXCEPTION 'T311_FAIL_MAN_A1';
  EXCEPTION WHEN raise_exception THEN
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
    IF v_msg NOT LIKE '%STUDENT_NOT_ENROLLED%' THEN RAISE; END IF;
  END;
END $$;

RESET ROLE;

-- ----------------------------------------------------------------------------
-- [R3.1.1-5a] Service-Role Electronic Attendance: Blocked in Active A1
-- ----------------------------------------------------------------------------
SELECT set_config('request.jwt.claim.sub', '', true),
       set_config('request.jwt.claim.role', '', true),
       set_config('request.jwt.claims', '{"role":"service_role"}', true);
SET LOCAL ROLE service_role;

DO $$
DECLARE
  v_fin TEXT;
  v_msg TEXT;
BEGIN
  -- 1. Challenge creation blocked for removed Course A1 enrollment
  BEGIN
    PERFORM public.create_attendance_challenge_atomic(
      '30000000-0000-4000-8000-000000000311',
      '20000000-0000-4000-8000-000000000311',
      'aaaaaaaa-0000-4000-8000-000000000311',
      1001, 1001, 'hash_a1_new', NOW() + INTERVAL '40 seconds'
    );
    RAISE EXCEPTION 'T311_FAIL_CH_A1';
  EXCEPTION WHEN raise_exception THEN
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
    IF v_msg NOT LIKE '%NOT_ENROLLED%' THEN RAISE; END IF;
  END;

  -- 2. Pre-existing consumed challenge in Course A1 fails finalization with NOT_ENROLLED
  v_fin := public.finalize_student_attendance_atomic(
    '30000000-0000-4000-8000-000000000311',
    '20000000-0000-4000-8000-000000000311',
    'aaaaaaaa-0000-4000-8000-000000000311',
    '70000000-0000-4000-8000-000000000311',
    'dev_a1', 12
  );
  IF v_fin IS DISTINCT FROM 'NOT_ENROLLED' THEN
    RAISE EXCEPTION 'T311_FAIL_FIN_A1: expected NOT_ENROLLED, got %', v_fin;
  END IF;
END $$;

RESET ROLE;

-- ----------------------------------------------------------------------------
-- [R3.1.1-5b] Close A1 Session, Activate A2 Session & Verify Course B Continuity
-- ----------------------------------------------------------------------------
UPDATE public.sessions
SET is_active = FALSE, closed_at = NOW()
WHERE id = '30000000-0000-4000-8000-000000000311';

UPDATE public.sessions
SET is_active = TRUE, closed_at = NULL
WHERE id = '30000000-0000-4000-8000-000000000312';

-- 6b. Manual attendance succeeds on active Course A2 (Course B)
SELECT set_config('request.jwt.claim.sub', '', true),
       set_config('request.jwt.claim.role', '', true),
       set_config('request.jwt.claims', '{"sub":"aaaaaaaa-0000-4000-8000-000000000311","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;

DO $$
BEGIN
  PERFORM * FROM public.instructor_record_manual_attendance(
    '30000000-0000-4000-8000-000000000312',
    '20000000-0000-4000-8000-000000000311',
    'Course B active manual check',
    'manual',
    NULL
  );
END $$;

RESET ROLE;

-- 3. Service-role electronic challenge creation still succeeds on active Course A2!
SELECT set_config('request.jwt.claim.sub', '', true),
       set_config('request.jwt.claim.role', '', true),
       set_config('request.jwt.claims', '{"role":"service_role"}', true);
SET LOCAL ROLE service_role;

DO $$
DECLARE
  v_ch_a2 UUID;
BEGIN
  v_ch_a2 := public.create_attendance_challenge_atomic(
    '30000000-0000-4000-8000-000000000312',
    '20000000-0000-4000-8000-000000000311',
    'aaaaaaaa-0000-4000-8000-000000000311',
    1002, 1002, 'hash_a2_ok', NOW() + INTERVAL '40 seconds'
  );
  IF v_ch_a2 IS NULL THEN
    RAISE EXCEPTION 'T311_FAIL_CH_A2: challenge creation returned NULL';
  END IF;
END $$;

RESET ROLE;

-- ----------------------------------------------------------------------------
-- [R3.1.1-6] Cross-Instructor Isolation (`authenticated` Inst B -> Inst A)
-- ----------------------------------------------------------------------------
SELECT set_config('request.jwt.claim.sub', '', true),
       set_config('request.jwt.claim.role', '', true),
       set_config('request.jwt.claims', '{"sub":"bbbbbbbb-0000-4000-8000-000000000311","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;

DO $$
DECLARE
  v_cnt INT;
  v_msg TEXT;
BEGIN
  SELECT COUNT(*) INTO v_cnt
  FROM public.course_enrollments
  WHERE course_id = '10000000-0000-4000-8000-000000000311';
  IF v_cnt <> 0 THEN
    RAISE EXCEPTION 'T311_FAIL_CROSS_RLS_SEL: Inst B read Inst A enrollments (%)', v_cnt;
  END IF;

  UPDATE public.course_enrollments
  SET notes = 'tamper'
  WHERE course_id = '10000000-0000-4000-8000-000000000311';
  GET DIAGNOSTICS v_cnt = ROW_COUNT;
  IF v_cnt <> 0 THEN
    RAISE EXCEPTION 'T311_FAIL_CROSS_RLS_UPD: Inst B updated Inst A enrollments (%)', v_cnt;
  END IF;

  -- Direct DELETE across tenants MUST filter to 0 rows via RLS (NOT hit FK 23503 or 42501)
  DELETE FROM public.course_enrollments
  WHERE course_id = '10000000-0000-4000-8000-000000000311'
    AND student_id = '20000000-0000-4000-8000-000000000311';
  GET DIAGNOSTICS v_cnt = ROW_COUNT;
  IF v_cnt <> 0 THEN
    RAISE EXCEPTION 'T312_FAIL_CROSS_RLS_DEL: Inst B deleted Inst A enrollment (%)', v_cnt;
  END IF;

  BEGIN
    PERFORM public.instructor_remove_course_enrollment(
      '10000000-0000-4000-8000-000000000311',
      '20000000-0000-4000-8000-000000000311'
    );
    RAISE EXCEPTION 'T311_FAIL_CROSS_REM';
  EXCEPTION WHEN raise_exception THEN
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
    IF v_msg NOT LIKE '%UNAUTHORIZED_COURSE%' THEN RAISE; END IF;
  END;

  BEGIN
    PERFORM public.instructor_reactivate_course_enrollment(
      '10000000-0000-4000-8000-000000000311',
      '20000000-0000-4000-8000-000000000311'
    );
    RAISE EXCEPTION 'T311_FAIL_CROSS_REACT';
  EXCEPTION WHEN raise_exception THEN
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
    IF v_msg NOT LIKE '%UNAUTHORIZED_COURSE%' THEN RAISE; END IF;
  END;

  BEGIN
    PERFORM public.enroll_course_students_model_a(
      '10000000-0000-4000-8000-000000000311',
      '[{"student_code":"R311_001","name":"Tamper","academic_year":"3"}]'::jsonb,
      '[{"student_code":"R311_001","serial_number":"1","section_group":"A"}]'::jsonb
    );
    RAISE EXCEPTION 'T311_FAIL_CROSS_IMP';
  EXCEPTION WHEN raise_exception THEN
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
    IF v_msg NOT LIKE '%UNAUTHORIZED_COURSE%' THEN RAISE; END IF;
  END;
END $$;

RESET ROLE;

-- ----------------------------------------------------------------------------
-- [R3.1.1-7] Suspended Instructor Denial (Legacy Claim Fallback Check)
-- ----------------------------------------------------------------------------
SELECT set_config('request.jwt.claim.sub', 'cccccccc-0000-4000-8000-000000000311', true),
       set_config('request.jwt.claim.role', 'authenticated', true),
       set_config('request.jwt.claims', '', true);
SET LOCAL ROLE authenticated;

DO $$
DECLARE v_msg TEXT;
BEGIN
  BEGIN
    PERFORM public.instructor_remove_course_enrollment(
      '10000000-0000-4000-8000-000000000311',
      '20000000-0000-4000-8000-000000000311'
    );
    RAISE EXCEPTION 'T311_FAIL_SUSP_REM';
  EXCEPTION WHEN raise_exception THEN
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
    IF v_msg NOT LIKE '%INSTRUCTOR_SUSPENDED%' THEN RAISE; END IF;
  END;

  BEGIN
    PERFORM public.enroll_course_students_model_a(
      '10000000-0000-4000-8000-000000000311',
      '[{"student_code":"R311_001","name":"Tamper","academic_year":"3"}]'::jsonb,
      '[{"student_code":"R311_001","serial_number":"1","section_group":"A"}]'::jsonb
    );
    RAISE EXCEPTION 'T311_FAIL_SUSP_IMP';
  EXCEPTION WHEN raise_exception THEN
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
    IF v_msg NOT LIKE '%UNAUTHORIZED_INSTRUCTOR%' THEN RAISE; END IF;
  END;
END $$;

RESET ROLE;

-- ----------------------------------------------------------------------------
-- [R3.1.1-8] Reactivation & Re-Enrollment Without Duplicates (Inst A)
-- ----------------------------------------------------------------------------
SELECT set_config('request.jwt.claim.sub', 'aaaaaaaa-0000-4000-8000-000000000311', true),
       set_config('request.jwt.claim.role', 'authenticated', true),
       set_config('request.jwt.claims', '', true);
SET LOCAL ROLE authenticated;

DO $$
DECLARE
  v_cnt INT;
  v_note TEXT;
  v_msg TEXT;
BEGIN
  -- 1. Reactivate via RPC -> clears removed_at, preserves notes, prevents duplicate reactivation
  PERFORM public.instructor_reactivate_course_enrollment(
    '10000000-0000-4000-8000-000000000311',
    '20000000-0000-4000-8000-000000000311'
  );

  SELECT notes INTO v_note
  FROM public.course_enrollments
  WHERE course_id = '10000000-0000-4000-8000-000000000311'
    AND student_id = '20000000-0000-4000-8000-000000000311'
    AND removed_at IS NULL;
  IF v_note IS DISTINCT FROM 'Keep A1 note' THEN
    RAISE EXCEPTION 'T311_FAIL_REACT_NOTE: expected preserved note, got %', v_note;
  END IF;

  BEGIN
    PERFORM public.instructor_reactivate_course_enrollment(
      '10000000-0000-4000-8000-000000000311',
      '20000000-0000-4000-8000-000000000311'
    );
    RAISE EXCEPTION 'T311_FAIL_DOUBLE_REACT';
  EXCEPTION WHEN raise_exception THEN
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
    IF v_msg NOT LIKE '%ENROLLMENT_ALREADY_ACTIVE%' THEN RAISE; END IF;
  END;

  -- 2. Soft-remove again then re-enroll via enroll_course_students_model_a -> 1 active row, 0 duplicates
  PERFORM public.instructor_remove_course_enrollment(
    '10000000-0000-4000-8000-000000000311',
    '20000000-0000-4000-8000-000000000311'
  );

  PERFORM public.enroll_course_students_model_a(
    '10000000-0000-4000-8000-000000000311',
    '[{"student_code":"R311_001","name":"Student A1","academic_year":"3"}]'::jsonb,
    '[{"student_code":"R311_001","serial_number":"10","section_group":"A"}]'::jsonb
  );

  SELECT COUNT(*) INTO v_cnt
  FROM public.course_enrollments
  WHERE course_id = '10000000-0000-4000-8000-000000000311'
    AND student_id = '20000000-0000-4000-8000-000000000311'
    AND removed_at IS NULL;
  IF v_cnt <> 1 THEN
    RAISE EXCEPTION 'T311_FAIL_DUP_REENROLL: expected 1 active row, got %', v_cnt;
  END IF;
END $$;

RESET ROLE;

-- Verify global student status & historical attendance count remain intact
DO $$
DECLARE v_att INT;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.students
    WHERE id = '20000000-0000-4000-8000-000000000311' AND is_active = TRUE
  ) THEN
    RAISE EXCEPTION 'T311_FAIL_GLOBAL_ACTIVE: global student status altered';
  END IF;

  SELECT COUNT(*) INTO v_att
  FROM public.attendance
  WHERE course_id = '10000000-0000-4000-8000-000000000311'
    AND student_id = '20000000-0000-4000-8000-000000000311';
  IF v_att <> 1 THEN
    RAISE EXCEPTION 'T311_FAIL_HIST_ATT: historical attendance altered (%)', v_att;
  END IF;
END $$;

ROLLBACK;
