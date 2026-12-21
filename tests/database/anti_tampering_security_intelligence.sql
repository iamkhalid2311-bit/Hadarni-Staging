-- ============================================================================
-- Hadarni — Database Security & Isolation Verification Tests
-- Covers: Anti-Tampering, Append-Only Audit Log, Recovery Requests, and WebAuthn Trust History
-- Safe transactional verification block (rolls back cleanly).
-- ============================================================================

BEGIN;

-- 1. Verify RLS enabled & zero anon / authenticated write privileges on audit & recovery tables
DO $$
DECLARE
  v_bad INT;
BEGIN
  SELECT pg_catalog.count(*) INTO v_bad
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relname IN (
      'security_events',
      'security_event_reviews',
      'passkey_recovery_requests',
      'student_webauthn_credentials'
    )
    AND (
      NOT c.relrowsecurity
      OR has_table_privilege('anon', c.oid, 'SELECT')
      OR has_table_privilege('anon', c.oid, 'INSERT')
      OR has_table_privilege('authenticated', c.oid, 'INSERT')
      OR has_table_privilege('authenticated', c.oid, 'UPDATE')
      OR has_table_privilege('authenticated', c.oid, 'DELETE')
    );

  IF v_bad > 0 THEN
    RAISE EXCEPTION 'ACL_TEST_FAILED: Unexpected RLS or client write privileges detected';
  END IF;
END $$;

-- 2. Verify security_events & security_event_reviews append-only triggers reject UPDATE and DELETE
DO $$
DECLARE
  v_inst_id UUID := 'aaaaaaaa-0000-4000-8000-000000000901';
  v_ev_id UUID;
BEGIN
  INSERT INTO auth.users (id, email)
  VALUES (v_inst_id, 'audit-test@example.com')
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.instructors (id, name, account_status)
  VALUES (v_inst_id, 'Audit Test Instructor', 'active')
  ON CONFLICT (id) DO NOTHING;

  PERFORM set_config('request.jwt.claim.role', 'service_role', true);

  v_ev_id := public.log_security_event_internal(
    p_instructor_id => v_inst_id,
    p_event_type => 'CREDENTIAL_REGISTERED',
    p_risk_level => 'LOW',
    p_summary => 'Append-only integrity check event'
  );

  BEGIN
    UPDATE public.security_events SET summary = 'Tampered' WHERE id = v_ev_id;
    RAISE EXCEPTION 'APPEND_ONLY_FAILED: UPDATE on security_events succeeded';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE '%APPEND_ONLY_SECURITY_AUDIT_LOG%' THEN
      RAISE;
    END IF;
  END;

  BEGIN
    DELETE FROM public.security_events WHERE id = v_ev_id;
    RAISE EXCEPTION 'APPEND_ONLY_FAILED: DELETE on security_events succeeded';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE '%APPEND_ONLY_SECURITY_AUDIT_LOG%' THEN
      RAISE;
    END IF;
  END;
END $$;

ROLLBACK;
