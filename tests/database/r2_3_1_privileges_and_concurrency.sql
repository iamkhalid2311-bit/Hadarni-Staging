-- ============================================================================
-- HADARNI — R2.3.1 EXHAUSTIVE COLUMN PRIVILEGE & FUNCTION VERIFICATION SUITE
-- Target: Post-migration (supabase/migrations/20261212_r2_3_1_security_review_fixes.sql)
-- Non-destructive: wrapped in BEGIN ... ROLLBACK; ZERO `WHEN OTHERS THEN NULL`.
-- Status: NOT RUN in sandbox (no local PostgreSQL / psql available).
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- [R2.3.1-A] Exhaustive `has_column_privilege` + Inherited `PUBLIC` Audit
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_role TEXT;
  v_priv TEXT;
  v_col TEXT;
  v_allowed_student_cols TEXT[] := ARRAY[
    'id', 'instructor_id', 'student_code', 'name', 'academic_year',
    'has_device_bound', 'is_active', 'created_at', 'updated_at'
  ];
BEGIN
  -- 1. Zero table or column privileges granted to PUBLIC pseudo-role (oid 0)
  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    CROSS JOIN LATERAL pg_catalog.aclexplode(COALESCE(c.relacl, ARRAY[]::aclitem[])) a
    WHERE n.nspname = 'public'
      AND c.relname IN ('students', 'attendance', 'attendance_audit_logs', 'sessions', 'session_secrets')
      AND a.grantee = 0::oid
  ) THEN
    RAISE EXCEPTION 'FAIL PUBLIC_RELACL: PUBLIC pseudo-role retains table privilege';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM information_schema.table_privileges
    WHERE table_schema = 'public'
      AND table_name IN ('students', 'attendance', 'attendance_audit_logs', 'sessions', 'session_secrets')
      AND grantee = 'PUBLIC'
  ) OR EXISTS (
    SELECT 1
    FROM information_schema.column_privileges
    WHERE table_schema = 'public'
      AND table_name IN ('students', 'attendance', 'attendance_audit_logs', 'sessions', 'session_secrets')
      AND grantee = 'PUBLIC'
  ) THEN
    RAISE EXCEPTION 'FAIL PUBLIC_INFOSCHEMA: PUBLIC listed in table_privileges or column_privileges';
  END IF;

  -- Verify anon has ZERO table privileges on core & sensitive tables
  FOREACH v_priv IN ARRAY ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'] LOOP
    IF pg_catalog.has_table_privilege('anon', 'public.students', v_priv)
       OR pg_catalog.has_table_privilege('anon', 'public.attendance', v_priv)
       OR pg_catalog.has_table_privilege('anon', 'public.attendance_audit_logs', v_priv)
       OR pg_catalog.has_table_privilege('anon', 'public.sessions', v_priv)
       OR pg_catalog.has_table_privilege('anon', 'public.session_secrets', v_priv) THEN
      RAISE EXCEPTION 'FAIL ANON_TABLE_PRIV: role anon retains % privilege', v_priv;
    END IF;
  END LOOP;

  -- 2. Raw `students.device_fingerprint` MUST be unreadable/unwritable across PUBLIC, anon, authenticated
  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_attribute att
    JOIN pg_catalog.pg_class c ON c.oid = att.attrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    CROSS JOIN LATERAL pg_catalog.aclexplode(COALESCE(att.attacl, ARRAY[]::aclitem[])) a
    WHERE n.nspname = 'public'
      AND c.relname = 'students'
      AND att.attname = 'device_fingerprint'
      AND a.grantee = 0::oid
  ) THEN
    RAISE EXCEPTION 'FAIL COL_FP_PUBLIC: PUBLIC retains column privilege on students.device_fingerprint';
  END IF;

  FOREACH v_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    FOREACH v_priv IN ARRAY ARRAY['SELECT', 'INSERT', 'UPDATE', 'REFERENCES'] LOOP
      IF pg_catalog.has_column_privilege(v_role, 'public.students', 'device_fingerprint', v_priv) THEN
        RAISE EXCEPTION 'FAIL COL_FP: role % retains % on students.device_fingerprint', v_role, v_priv;
      END IF;
    END LOOP;
  END LOOP;

  -- Verify authenticated CAN read safe boolean `has_device_bound` while anon/public cannot
  IF NOT pg_catalog.has_column_privilege('authenticated', 'public.students', 'has_device_bound', 'SELECT') THEN
    RAISE EXCEPTION 'FAIL COL_SAFE_FP: authenticated missing SELECT on students.has_device_bound';
  END IF;
  FOREACH v_col IN ARRAY v_allowed_student_cols LOOP
    IF pg_catalog.has_column_privilege('anon', 'public.students', v_col, 'SELECT') THEN
      RAISE EXCEPTION 'FAIL ANON_STU_COL: anon has SELECT on students.%', v_col;
    END IF;
  END LOOP;

  -- 3. `public.attendance`: ZERO column-level INSERT, UPDATE, REFERENCES across ALL columns & client roles
  FOR v_col IN
    SELECT column_name::TEXT
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'attendance'
  LOOP
    FOREACH v_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      FOREACH v_priv IN ARRAY ARRAY['INSERT', 'UPDATE', 'REFERENCES'] LOOP
        IF pg_catalog.has_column_privilege(v_role, 'public.attendance', v_col, v_priv) THEN
          RAISE EXCEPTION 'FAIL ATT_COL_WRITE: role % retains % on attendance.%', v_role, v_priv, v_col;
        END IF;
      END LOOP;
    END LOOP;

    IF pg_catalog.has_column_privilege('anon', 'public.attendance', v_col, 'SELECT') THEN
      RAISE EXCEPTION 'FAIL ATT_COL_READ: anon retains SELECT on attendance.%', v_col;
    END IF;
    IF NOT pg_catalog.has_column_privilege('authenticated', 'public.attendance', v_col, 'SELECT') THEN
      RAISE EXCEPTION 'FAIL ATT_AUTH_SELECT: authenticated missing SELECT on attendance.%', v_col;
    END IF;
  END LOOP;

  -- 4. `public.attendance_audit_logs`: ZERO column-level INSERT, UPDATE, REFERENCES; SELECT only for authenticated
  FOR v_col IN
    SELECT column_name::TEXT
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'attendance_audit_logs'
  LOOP
    FOREACH v_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      FOREACH v_priv IN ARRAY ARRAY['INSERT', 'UPDATE', 'REFERENCES'] LOOP
        IF pg_catalog.has_column_privilege(v_role, 'public.attendance_audit_logs', v_col, v_priv) THEN
          RAISE EXCEPTION 'FAIL AUDIT_COL_WRITE: role % retains % on attendance_audit_logs.%', v_role, v_priv, v_col;
        END IF;
      END LOOP;
    END LOOP;

    IF pg_catalog.has_column_privilege('anon', 'public.attendance_audit_logs', v_col, 'SELECT') THEN
      RAISE EXCEPTION 'FAIL AUDIT_ANON_SELECT: anon retains SELECT on attendance_audit_logs.%', v_col;
    END IF;
    IF NOT pg_catalog.has_column_privilege('authenticated', 'public.attendance_audit_logs', v_col, 'SELECT') THEN
      RAISE EXCEPTION 'FAIL AUDIT_AUTH_SELECT: authenticated missing SELECT on attendance_audit_logs.%', v_col;
    END IF;
  END LOOP;

  -- 5. `public.sessions`: ZERO column-level INSERT, UPDATE, REFERENCES across ALL columns & client roles
  FOR v_col IN
    SELECT column_name::TEXT
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'sessions'
  LOOP
    FOREACH v_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      FOREACH v_priv IN ARRAY ARRAY['INSERT', 'UPDATE', 'REFERENCES'] LOOP
        IF pg_catalog.has_column_privilege(v_role, 'public.sessions', v_col, v_priv) THEN
          RAISE EXCEPTION 'FAIL SESS_COL_WRITE: role % retains % on sessions.%', v_role, v_priv, v_col;
        END IF;
      END LOOP;
    END LOOP;

    IF pg_catalog.has_column_privilege('anon', 'public.sessions', v_col, 'SELECT') THEN
      RAISE EXCEPTION 'FAIL SESS_COL_READ: anon retains SELECT on sessions.%', v_col;
    END IF;
    IF NOT pg_catalog.has_column_privilege('authenticated', 'public.sessions', v_col, 'SELECT') THEN
      RAISE EXCEPTION 'FAIL SESS_AUTH_SELECT: authenticated missing SELECT on sessions.%', v_col;
    END IF;
  END LOOP;

  -- 6. Approved RPC execution privileges remain intact
  IF NOT pg_catalog.has_function_privilege('authenticated', 'public.start_session_atomic(uuid)', 'EXECUTE')
     OR NOT pg_catalog.has_function_privilege('authenticated', 'public.close_session_atomic(uuid)', 'EXECUTE')
     OR NOT pg_catalog.has_function_privilege('authenticated', 'public.instructor_record_manual_attendance(uuid, uuid, text, text, text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'FAIL RPC_GRANTS: Missing expected EXECUTE privilege for authenticated';
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- [R2.3.1-B] End-to-End Runtime Flow Verification With Revoked Direct Columns
-- ----------------------------------------------------------------------------
INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
VALUES
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'authenticated', 'authenticated', 'r231_a@test.local', '{"name":"Dr A"}'::jsonb)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.courses (id, instructor_id, title) VALUES
  ('10000000-0000-4000-8000-000000000001', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Course R231');

INSERT INTO public.students (id, instructor_id, student_code, name, device_fingerprint) VALUES
  ('20000000-0000-4000-8000-000000000001', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'R001', 'Manual Stu', 'fp_hidden_hash'),
  ('20000000-0000-4000-8000-000000000002', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'R002', 'Elec Stu', NULL);

INSERT INTO public.course_enrollments (course_id, student_id, instructor_id) VALUES
  ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),
  ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000002', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');

SELECT set_config('request.jwt.claim.sub', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true),
       set_config('request.jwt.claim.role', 'authenticated', true),
       set_config('request.jwt.claims', '{"sub":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
DO $$
DECLARE
  v_sess RECORD;
  v_man RECORD;
  v_bound BOOLEAN;
  v_cnt INT;
BEGIN
  -- 1. Read has_device_bound succeeds; SELECT device_fingerprint fails (42501)
  SELECT has_device_bound INTO v_bound FROM public.students WHERE id = '20000000-0000-4000-8000-000000000001';
  IF v_bound IS NOT TRUE THEN RAISE EXCEPTION 'FAIL R231_BOUND_READ'; END IF;
  BEGIN
    PERFORM device_fingerprint FROM public.students LIMIT 1;
    RAISE EXCEPTION 'FAIL R231_FP_READ';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;

  -- 2. Column-level UPDATE / INSERT bypass attempts fail (42501)
  BEGIN
    UPDATE public.attendance SET notes = 'tampered';
    RAISE EXCEPTION 'FAIL R231_ATT_COL_UPDATE';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;

  BEGIN
    UPDATE public.sessions SET is_active = FALSE;
    RAISE EXCEPTION 'FAIL R231_SESS_COL_UPDATE';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;

  -- 3. Valid RPC session start + manual attendance + SELECT still work seamlessly
  SELECT * INTO v_sess FROM public.start_session_atomic('10000000-0000-4000-8000-000000000001');
  SELECT * INTO v_man FROM public.instructor_record_manual_attendance(
    v_sess.id, '20000000-0000-4000-8000-000000000001', 'التحقق من عمل الحضور اليدوي بعد R2.3.1', 'manual', NULL
  );
  IF v_man.attendance_id IS NULL THEN RAISE EXCEPTION 'FAIL R231_MANUAL'; END IF;

  SELECT COUNT(*) INTO v_cnt FROM public.attendance WHERE session_id = v_sess.id;
  IF v_cnt <> 1 THEN RAISE EXCEPTION 'FAIL R231_ATT_SELECT'; END IF;
END $$;
RESET ROLE;

-- 4. Electronic attendance via service_role RPC also continues working cleanly
SELECT set_config('request.jwt.claim.sub', '', true),
       set_config('request.jwt.claim.role', 'service_role', true),
       set_config('request.jwt.claims', '{"role":"service_role"}', true);
SET LOCAL ROLE service_role;
DO $$
DECLARE
  v_sess_id UUID;
  v_ch_id UUID;
  v_outcome TEXT;
BEGIN
  SELECT id INTO v_sess_id
  FROM public.sessions
  WHERE instructor_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
    AND is_active = TRUE
  LIMIT 1;

  SELECT public.create_attendance_challenge_atomic(
    v_sess_id,
    '20000000-0000-4000-8000-000000000002',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    4000,
    2500,
    'r231_qr_hash',
    NOW() + INTERVAL '40 seconds'
  ) INTO v_ch_id;

  PERFORM * FROM public.consume_attendance_challenge(
    v_ch_id,
    v_sess_id,
    '20000000-0000-4000-8000-000000000002'
  );

  SELECT public.finalize_student_attendance_atomic(
    v_sess_id,
    '20000000-0000-4000-8000-000000000002',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    v_ch_id,
    'r231_elec_fp',
    12
  ) INTO v_outcome;
  IF v_outcome <> 'RECORDED' THEN
    RAISE EXCEPTION 'FAIL R231_ELECTRONIC: %', v_outcome;
  END IF;
END $$;
RESET ROLE;

ROLLBACK;
