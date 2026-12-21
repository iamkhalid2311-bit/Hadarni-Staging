-- ============================================================================
-- Hadarni — Real PostgreSQL Verification Tests for Staging Migration:
-- 20261221_qr_totp_enrollment_governance.sql
-- Safe transactional test block (executes inside BEGIN ... ROLLBACK).
-- ============================================================================

BEGIN;

-- 1. Verify RLS, grants & ACLs on new tables and functions
DO $$
DECLARE
  v_bad INT;
BEGIN
  SELECT pg_catalog.count(*) INTO v_bad
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relname IN (
      'student_session_authorizations',
      'webauthn_enrollment_requests',
      'security_events',
      'security_event_reviews'
    )
    AND (
      NOT c.relrowsecurity
      OR has_table_privilege('anon', c.oid, 'SELECT')
      OR has_table_privilege('anon', c.oid, 'INSERT')
      OR has_table_privilege('authenticated', c.oid, 'INSERT')
      OR has_table_privilege('authenticated', c.oid, 'UPDATE')
      OR has_table_privilege('authenticated', c.oid, 'DELETE')
      OR has_table_privilege('authenticated', c.oid, 'TRUNCATE')
      OR has_table_privilege('service_role', 'public.security_events'::regclass, 'TRUNCATE')
    );

  IF v_bad > 0 THEN
    RAISE EXCEPTION 'FAIL_ACL_OR_RLS: Unexpected client/truncate privilege detected';
  END IF;

  -- student_session_authorizations must NOT be readable by authenticated either
  IF has_table_privilege('authenticated', 'public.student_session_authorizations'::regclass, 'SELECT') THEN
    RAISE EXCEPTION 'FAIL_CONTINUATION_ACL: authenticated has SELECT on student_session_authorizations';
  END IF;

  -- New SECURITY DEFINER RPCs must NOT be executable by PUBLIC or anon
  SELECT pg_catalog.count(*) INTO v_bad
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname IN (
      'issue_student_session_authorization_atomic',
      'verify_student_session_authorization_atomic',
      'revoke_student_session_authorization_atomic',
      'request_first_enrollment_approval_atomic',
      'instructor_decide_enrollment_request',
      'get_or_create_attendance_challenge_atomic',
      'get_or_create_webauthn_challenge_atomic',
      'consume_webauthn_challenge',
      'register_student_webauthn_credential_atomic',
      'mark_attendance_challenge_in_flight'
    )
    AND (
      has_function_privilege('public', p.oid, 'EXECUTE')
      OR has_function_privilege('anon', p.oid, 'EXECUTE')
    );

  IF v_bad > 0 THEN
    RAISE EXCEPTION 'FAIL_FUNCTION_ACL: PUBLIC or anon has EXECUTE on privileged RPC';
  END IF;
END $$;

-- 2. Verify BEFORE TRUNCATE trigger blocks TRUNCATE on append-only audit tables
DO $$
BEGIN
  BEGIN
    TRUNCATE TABLE public.security_events, public.security_event_reviews;
    RAISE EXCEPTION 'FAIL_TRUNCATE: TRUNCATE on security_events succeeded';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE '%APPEND_ONLY_SECURITY_AUDIT_LOG%' THEN
      RAISE;
    END IF;
  END;

  BEGIN
    TRUNCATE TABLE public.security_event_reviews;
    RAISE EXCEPTION 'FAIL_TRUNCATE: TRUNCATE on security_event_reviews succeeded';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE '%APPEND_ONLY_SECURITY_AUDIT_LOG%' THEN
      RAISE;
    END IF;
  END;

  BEGIN
    TRUNCATE TABLE public.attendance_audit_logs;
    RAISE EXCEPTION 'FAIL_TRUNCATE: TRUNCATE on attendance_audit_logs succeeded';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE '%APPEND_ONLY_SECURITY_AUDIT_LOG%' THEN
      RAISE;
    END IF;
  END;

  BEGIN
    TRUNCATE TABLE public.platform_audit_logs;
    RAISE EXCEPTION 'FAIL_TRUNCATE: TRUNCATE on platform_audit_logs succeeded';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE '%APPEND_ONLY_SECURITY_AUDIT_LOG%' THEN
      RAISE;
    END IF;
  END;
END $$;

-- 3. End-to-End DB Isolation, First Enrollment Approval Binding, Continuation & Session Close Revocation
DO $$
DECLARE
  v_inst_a UUID := 'aaaaaaaa-0000-4000-8000-000000000951';
  v_inst_b UUID := 'bbbbbbbb-0000-4000-8000-000000000952';
  v_course_a UUID := gen_random_uuid();
  v_sess_a UUID := gen_random_uuid();
  v_stu_a1 UUID := gen_random_uuid();
  v_stu_a2 UUID := gen_random_uuid();
  v_req_id UUID;
  v_ch_row RECORD;
  v_dec_row RECORD;
  v_cont_id UUID;
  v_cont_verify RECORD;
  v_cred_id UUID;
BEGIN
  INSERT INTO auth.users (id, email) VALUES (v_inst_a, 'test-inst-a-951@example.com') ON CONFLICT (id) DO NOTHING;
  INSERT INTO auth.users (id, email) VALUES (v_inst_b, 'test-inst-b-952@example.com') ON CONFLICT (id) DO NOTHING;
  INSERT INTO public.instructors (id, name, account_status) VALUES (v_inst_a, 'Inst A', 'active') ON CONFLICT (id) DO NOTHING;
  INSERT INTO public.instructors (id, name, account_status) VALUES (v_inst_b, 'Inst B', 'active') ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.courses (id, instructor_id, title) VALUES (v_course_a, v_inst_a, 'Gov 101');
  INSERT INTO public.sessions (id, course_id, instructor_id, is_active) VALUES (v_sess_a, v_course_a, v_inst_a, TRUE);
  INSERT INTO public.students (id, instructor_id, student_code, name) VALUES (v_stu_a1, v_inst_a, 'S951', 'Stu 1');
  INSERT INTO public.students (id, instructor_id, student_code, name) VALUES (v_stu_a2, v_inst_a, 'S952', 'Stu 2');
  INSERT INTO public.course_enrollments (course_id, student_id, instructor_id) VALUES (v_course_a, v_stu_a1, v_inst_a);
  INSERT INTO public.course_enrollments (course_id, student_id, instructor_id) VALUES (v_course_a, v_stu_a2, v_inst_a);

  -- Act as service_role
  PERFORM set_config('request.jwt.claim.role', 'service_role', true);

  -- A) Registration challenge MUST fail before instructor approval
  BEGIN
    PERFORM * FROM public.get_or_create_webauthn_challenge_atomic(
      v_sess_a, v_stu_a1, v_inst_a, 'registration',
      'challenge_12345678901234567890123456789012', NOW() + INTERVAL '2 minutes', FALSE
    );
    RAISE EXCEPTION 'FAIL_GATE: Registration challenge issued without instructor approval';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE '%ENROLLMENT_APPROVAL_REQUIRED%' THEN
      RAISE;
    END IF;
  END;

  -- B) Create pending request for stu_a1
  SELECT request_id INTO v_req_id
  FROM public.request_first_enrollment_approval_atomic(v_sess_a, v_stu_a1, v_inst_a);

  -- C) Instructor B CANNOT approve Instructor A's request
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  PERFORM set_config('request.jwt.claims', pg_catalog.jsonb_build_object('sub', v_inst_b, 'role', 'authenticated')::TEXT, true);
  BEGIN
    PERFORM * FROM public.instructor_decide_enrollment_request(v_req_id, 'approved', 'hijack', 180);
    RAISE EXCEPTION 'FAIL_ISOLATION: Instructor B approved Instructor A request';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE '%ENROLLMENT_REQUEST_NOT_FOUND%' THEN
      RAISE;
    END IF;
  END;

  -- D) Instructor A approves exact request
  PERFORM set_config('request.jwt.claims', pg_catalog.jsonb_build_object('sub', v_inst_a, 'role', 'authenticated')::TEXT, true);
  SELECT * INTO v_dec_row FROM public.instructor_decide_enrollment_request(v_req_id, 'approved', 'verified in class', 180);
  IF v_dec_row.outcome IS DISTINCT FROM 'APPROVED' THEN
    RAISE EXCEPTION 'FAIL_APPROVAL: Expected APPROVED, got %', v_dec_row.outcome;
  END IF;

  -- E) service_role creates registration challenge bound to approved request & registers credential
  PERFORM set_config('request.jwt.claim.role', 'service_role', true);
  SELECT * INTO v_ch_row FROM public.get_or_create_webauthn_challenge_atomic(
    v_sess_a, v_stu_a1, v_inst_a, 'registration',
    'challenge_abcdef123456789012345678901234', NOW() + INTERVAL '2 minutes', FALSE
  );

  -- Consume challenge
  PERFORM * FROM public.consume_webauthn_challenge(v_ch_row.challenge_id, v_sess_a, v_stu_a1, 'registration');

  -- Student A2 CANNOT register using Student A1's request/challenge!
  BEGIN
    PERFORM public.register_student_webauthn_credential_atomic(
      v_sess_a, v_stu_a2, v_inst_a, 'cred_id_a2_attempt_1234567890', 'spki_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      -7, 1, ARRAY['internal'], NULL, 'platform', 'none', 'unavailable', '{}'::jsonb, FALSE, FALSE, TRUE,
      v_ch_row.challenge_id, v_req_id
    );
    RAISE EXCEPTION 'FAIL_BINDING: Student A2 registered using Student A1 approval';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE '%ENROLLMENT_APPROVAL_MISMATCH%' THEN
      RAISE;
    END IF;
  END;

  -- Student A1 registers cleanly; consumes enrollment request atomically
  v_cred_id := public.register_student_webauthn_credential_atomic(
    v_sess_a, v_stu_a1, v_inst_a, 'cred_id_a1_valid_1234567890', 'spki_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
    -7, 1, ARRAY['internal'], NULL, 'platform', 'none', 'unavailable', '{}'::jsonb, FALSE, FALSE, TRUE,
    v_ch_row.challenge_id, v_req_id
  );
  IF v_cred_id IS NULL THEN
    RAISE EXCEPTION 'FAIL_REGISTER: Expected non-null credential id';
  END IF;

  -- E2) Attendance challenge issuance + reuse + force-new update (verifies non-ambiguous expires_at)
  DECLARE
    v_att_ch1 RECORD;
    v_att_ch2 RECORD;
    v_att_ch3 RECORD;
  BEGIN
    SELECT * INTO v_att_ch1 FROM public.get_or_create_attendance_challenge_atomic(
      v_sess_a, v_stu_a1, v_inst_a, 100, 100,
      'hash_qr_0123456789abcdef0123456789abcdef0123456789abcdef',
      NOW() + INTERVAL '45 seconds', FALSE
    );
    IF v_att_ch1.challenge_id IS NULL OR v_att_ch1.reused THEN
      RAISE EXCEPTION 'FAIL_ATT_CH1: Expected fresh attendance challenge';
    END IF;

    SELECT * INTO v_att_ch2 FROM public.get_or_create_attendance_challenge_atomic(
      v_sess_a, v_stu_a1, v_inst_a, 100, 100,
      'hash_qr_0123456789abcdef0123456789abcdef0123456789abcdef',
      NOW() + INTERVAL '45 seconds', FALSE
    );
    IF v_att_ch2.challenge_id IS DISTINCT FROM v_att_ch1.challenge_id OR NOT v_att_ch2.reused THEN
      RAISE EXCEPTION 'FAIL_ATT_CH2: Expected reused attendance challenge';
    END IF;

    SELECT * INTO v_att_ch3 FROM public.get_or_create_attendance_challenge_atomic(
      v_sess_a, v_stu_a1, v_inst_a, 101, 100,
      'hash_qr_0123456789abcdef0123456789abcdef0123456789abcdef',
      NOW() + INTERVAL '45 seconds', TRUE
    );
    IF v_att_ch3.challenge_id IS NULL OR v_att_ch3.challenge_id = v_att_ch1.challenge_id THEN
      RAISE EXCEPTION 'FAIL_ATT_CH3: Expected replaced attendance challenge on force_new';
    END IF;
  END;

  -- F) Issue continuation authorization, test identity mismatch, and verify session close auto-revokes
  v_cont_id := public.issue_student_session_authorization_atomic(
    v_sess_a, v_stu_a1, v_inst_a,
    'hash_tok_0123456789abcdef0123456789abcdef0123456789abcdef',
    100, 'hash_qr_0123456789abcdef0123456789abcdef0123456789abcdef',
    NOW() + INTERVAL '15 minutes'
  );

  SELECT * INTO v_cont_verify FROM public.verify_student_session_authorization_atomic(
    v_sess_a, v_stu_a2, v_inst_a,
    'hash_tok_0123456789abcdef0123456789abcdef0123456789abcdef'
  );
  IF v_cont_verify.status IS DISTINCT FROM 'IDENTITY_MISMATCH' THEN
    RAISE EXCEPTION 'FAIL_CONT_IDENTITY: Expected IDENTITY_MISMATCH, got %', v_cont_verify.status;
  END IF;

  -- Close session as Instructor A -> continuation & pending enrollments auto-revoked!
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  PERFORM set_config('request.jwt.claims', pg_catalog.jsonb_build_object('sub', v_inst_a, 'role', 'authenticated')::TEXT, true);
  PERFORM * FROM public.close_session_atomic(v_sess_a);

  PERFORM set_config('request.jwt.claim.role', 'service_role', true);
  SELECT * INTO v_cont_verify FROM public.verify_student_session_authorization_atomic(
    v_sess_a, v_stu_a1, v_inst_a,
    'hash_tok_0123456789abcdef0123456789abcdef0123456789abcdef'
  );
  IF v_cont_verify.status IS DISTINCT FROM 'REVOKED' THEN
    RAISE EXCEPTION 'FAIL_CLOSE_REVOKE: Expected REVOKED after session close, got %', v_cont_verify.status;
  END IF;
END $$;

ROLLBACK;
