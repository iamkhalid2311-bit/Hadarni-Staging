-- ============================================================================
-- HADARNI — TARGETED HOTFIX: Qualify `expires_at` in
-- `public.get_or_create_attendance_challenge_atomic` (fixes SQLSTATE 42702)
-- Target: Staging `cgkykcofefumexvulbjn` ONLY (additive forward migration)
-- ============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.get_or_create_attendance_challenge_atomic(
  p_session_id UUID,
  p_student_id UUID,
  p_instructor_id UUID,
  p_time_step BIGINT,
  p_qr_step BIGINT,
  p_qr_token_hash TEXT,
  p_expires_at TIMESTAMPTZ,
  p_force_new BOOLEAN DEFAULT FALSE
)
RETURNS TABLE(
  challenge_id UUID,
  time_step BIGINT,
  expires_at TIMESTAMPTZ,
  reused BOOLEAN,
  conflict BOOLEAN
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_claim_role TEXT := COALESCE(
    NULLIF(pg_catalog.current_setting('request.jwt.claim.role', true), ''),
    NULLIF(pg_catalog.current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'
  );
  v_now TIMESTAMPTZ := pg_catalog.now();
  v_inst_status TEXT;
  v_course_id UUID;
  v_sess_instructor_id UUID;
  v_is_active BOOLEAN;
  v_closed_at TIMESTAMPTZ;
  v_stu_active BOOLEAN;
  v_existing RECORD;
  v_new_id UUID;
BEGIN
  IF v_claim_role IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'UNAUTHORIZED_CALLER_ROLE';
  END IF;

  -- (L1) Instructor FOR SHARE
  SELECT i.account_status INTO v_inst_status
  FROM public.instructors i
  WHERE i.id = p_instructor_id
  FOR SHARE;

  IF NOT FOUND OR v_inst_status IS DISTINCT FROM 'active' THEN
    RAISE EXCEPTION 'INSTRUCTOR_SUSPENDED';
  END IF;

  -- (L3a) Session FOR SHARE
  SELECT s.course_id, s.instructor_id, s.is_active, s.closed_at
  INTO v_course_id, v_sess_instructor_id, v_is_active, v_closed_at
  FROM public.sessions s
  WHERE s.id = p_session_id
  FOR SHARE;

  IF v_course_id IS NULL
     OR v_sess_instructor_id IS DISTINCT FROM p_instructor_id
     OR NOT v_is_active
     OR v_closed_at IS NOT NULL THEN
    RAISE EXCEPTION 'SESSION_CLOSED';
  END IF;

  -- (L3b) Lock relevant session/student challenges BEFORE (L4a)/(L4b)
  SELECT ac.* INTO v_existing
  FROM public.attendance_challenges ac
  WHERE ac.session_id = p_session_id
    AND ac.student_id = p_student_id
    AND ac.used_at IS NULL
    AND ac.finalized_at IS NULL
  ORDER BY ac.created_at DESC
  LIMIT 1
  FOR UPDATE;

  -- (L4a) Student FOR SHARE
  SELECT st.is_active INTO v_stu_active
  FROM public.students st
  WHERE st.id = p_student_id
    AND st.instructor_id = p_instructor_id
  FOR SHARE;

  IF NOT FOUND OR NOT v_stu_active THEN
    RAISE EXCEPTION 'STUDENT_INACTIVE';
  END IF;

  -- (L4b) Active enrollment FOR SHARE
  PERFORM 1
  FROM public.course_enrollments ce
  WHERE ce.course_id = v_course_id
    AND ce.student_id = p_student_id
    AND ce.instructor_id = p_instructor_id
    AND ce.removed_at IS NULL
  FOR SHARE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_ENROLLED';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.attendance a
    WHERE a.session_id = p_session_id
      AND a.student_id = p_student_id
  ) THEN
    RAISE EXCEPTION 'ALREADY_ATTENDED';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.attendance_challenges ac
    WHERE ac.session_id = p_session_id
      AND ac.student_id = p_student_id
      AND ac.qr_token_hash = p_qr_token_hash
      AND ac.finalized_at IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'QR_TOKEN_REPLAYED';
  END IF;

  -- Never clobber an in-flight challenge (actively undergoing submission/biometric verification)
  IF v_existing.id IS NOT NULL
     AND v_existing.in_flight_at IS NOT NULL
     AND v_existing.in_flight_at > v_now - INTERVAL '30 seconds'
     AND v_existing.expires_at > v_now THEN
    RETURN QUERY SELECT v_existing.id, v_existing.time_step, v_existing.expires_at, TRUE, TRUE;
    RETURN;
  END IF;

  -- Reuse active same-step challenge during routine polling/renders
  IF v_existing.id IS NOT NULL
     AND NOT p_force_new
     AND v_existing.time_step = p_time_step
     AND v_existing.expires_at > v_now + INTERVAL '5 seconds' THEN
    RETURN QUERY SELECT v_existing.id, v_existing.time_step, v_existing.expires_at, TRUE, FALSE;
    RETURN;
  END IF;

  -- Explicitly alias target table `ac` so `ac.expires_at` never collides with OUT param `expires_at`
  UPDATE public.attendance_challenges AS ac
  SET used_at = v_now
  WHERE ac.session_id = p_session_id
    AND ac.student_id = p_student_id
    AND ac.used_at IS NULL
    AND (
      ac.in_flight_at IS NULL
      OR ac.in_flight_at <= v_now - INTERVAL '30 seconds'
      OR ac.expires_at <= v_now
    );

  INSERT INTO public.attendance_challenges (
    session_id,
    student_id,
    instructor_id,
    time_step,
    qr_step,
    qr_token_hash,
    expires_at
  )
  VALUES (
    p_session_id,
    p_student_id,
    p_instructor_id,
    p_time_step,
    p_qr_step,
    p_qr_token_hash,
    p_expires_at
  )
  RETURNING id INTO v_new_id;

  RETURN QUERY SELECT v_new_id, p_time_step, p_expires_at, FALSE, FALSE;
END;
$$;

REVOKE ALL ON FUNCTION public.get_or_create_attendance_challenge_atomic(UUID, UUID, UUID, BIGINT, BIGINT, TEXT, TIMESTAMPTZ, BOOLEAN)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_or_create_attendance_challenge_atomic(UUID, UUID, UUID, BIGINT, BIGINT, TEXT, TIMESTAMPTZ, BOOLEAN)
  TO service_role;

COMMIT;
