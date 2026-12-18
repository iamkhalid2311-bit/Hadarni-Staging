-- ============================================================================
-- HADARNI — CLEAN REBUILD SCHEMA
-- Step 02: Hardened Functions, Triggers & Atomic RPCs
-- All functions set `search_path = ''` and fully qualify objects.
-- ============================================================================

-- 1. Active Instructor Check (used inside RLS and authenticated RPCs)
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

-- 2. Auto-update `updated_at` Trigger Helper
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.updated_at = pg_catalog.now();
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_instructors_updated_at
  BEFORE UPDATE ON public.instructors
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER trg_students_updated_at
  BEFORE UPDATE ON public.students
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- 3. Auto-create Active Instructor Row on Self-Service Signup (auth.users Trigger)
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

  IF pg_catalog.char_length(v_name) < 2 THEN
    v_name := 'محاضر جديد';
  END IF;

  INSERT INTO public.instructors (id, name, account_status)
  VALUES (NEW.id, v_name, 'active')
  ON CONFLICT (id) DO NOTHING;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created_instructor ON auth.users;
CREATE TRIGGER on_auth_user_created_instructor
  AFTER INSERT ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_new_instructor_user();

-- 4. Keep attendance.course_id & attendance.instructor_id aligned with sessions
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

CREATE TRIGGER trg_attendance_sync_course_instructor
  BEFORE INSERT OR UPDATE OF session_id, course_id, instructor_id ON public.attendance
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_attendance_course_and_instructor();

-- 5. Platform Owner Status Management (service_role only; backend must verify getUser() first)
--    Suspending atomically closes active sessions and invalidates open challenges;
--    Reactivating NEVER reopens previously closed sessions or challenges.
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
  v_now TIMESTAMPTZ := pg_catalog.now();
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
    suspended_at = CASE WHEN p_status = 'suspended' THEN v_now ELSE NULL END,
    suspended_reason = CASE
      WHEN p_status = 'suspended' THEN NULLIF(pg_catalog.btrim(p_reason), '')
      ELSE NULL
    END
  WHERE id = p_instructor_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'INSTRUCTOR_NOT_FOUND';
  END IF;

  IF p_status = 'suspended' THEN
    -- Atomically close all active sessions and invalidate all unconsumed challenges
    UPDATE public.sessions
    SET
      is_active = FALSE,
      closed_at = COALESCE(closed_at, v_now)
    WHERE instructor_id = p_instructor_id
      AND is_active = TRUE;

    UPDATE public.attendance_challenges
    SET used_at = v_now
    WHERE instructor_id = p_instructor_id
      AND used_at IS NULL;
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

-- 6. Controlled Device Fingerprint Reset (active owning instructor only)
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

-- 7. Atomic Model A Batch Upload (Students + Enrollments in 1 transaction; zero cross-tenant leakage)
CREATE OR REPLACE FUNCTION public.enroll_course_students_model_a(
  p_course_id UUID,
  p_students JSONB,
  p_enrollments JSONB
)
RETURNS INT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_student_count INT;
  v_enrollment_count INT;
  v_enrolled_rows INT;
BEGIN
  IF v_uid IS NULL OR NOT public.is_active_instructor() THEN
    RAISE EXCEPTION 'UNAUTHORIZED_INSTRUCTOR';
  END IF;

  IF p_course_id IS NULL OR NOT EXISTS (
    SELECT 1
    FROM public.courses c
    WHERE c.id = p_course_id
      AND c.instructor_id = v_uid
      AND c.archived_at IS NULL
  ) THEN
    RAISE EXCEPTION 'UNAUTHORIZED_COURSE';
  END IF;

  IF pg_catalog.jsonb_typeof(p_students) IS DISTINCT FROM 'array'
     OR pg_catalog.jsonb_typeof(p_enrollments) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'INVALID_BATCH_FORMAT';
  END IF;

  v_student_count := pg_catalog.jsonb_array_length(p_students);
  v_enrollment_count := pg_catalog.jsonb_array_length(p_enrollments);

  IF v_student_count = 0 OR v_student_count > 5000 OR v_student_count <> v_enrollment_count THEN
    RAISE EXCEPTION 'INVALID_BATCH_SIZE';
  END IF;

  -- Upsert students strictly scoped to current instructor_id (preserves existing device_fingerprint & is_active)
  INSERT INTO public.students (instructor_id, student_code, name, academic_year)
  SELECT
    v_uid,
    NULLIF(pg_catalog.btrim(s ->> 'student_code'), ''),
    NULLIF(pg_catalog.btrim(s ->> 'name'), ''),
    NULLIF(pg_catalog.btrim(s ->> 'academic_year'), '')
  FROM pg_catalog.jsonb_array_elements(p_students) AS s
  ON CONFLICT (instructor_id, student_code) DO UPDATE
  SET
    name = EXCLUDED.name,
    academic_year = COALESCE(EXCLUDED.academic_year, public.students.academic_year),
    updated_at = pg_catalog.now();

  -- Upsert enrollments using resolved instructor-owned student_id (preserves existing notes)
  INSERT INTO public.course_enrollments (
    course_id, student_id, instructor_id, serial_number, section_group
  )
  SELECT
    p_course_id,
    st.id,
    v_uid,
    NULLIF(pg_catalog.btrim(e ->> 'serial_number'), ''),
    NULLIF(pg_catalog.btrim(e ->> 'section_group'), '')
  FROM pg_catalog.jsonb_array_elements(p_enrollments) AS e
  JOIN public.students st
    ON st.instructor_id = v_uid
   AND st.student_code = NULLIF(pg_catalog.btrim(e ->> 'student_code'), '')
  ON CONFLICT (course_id, student_id) DO UPDATE
  SET
    serial_number = COALESCE(EXCLUDED.serial_number, public.course_enrollments.serial_number),
    section_group = COALESCE(EXCLUDED.section_group, public.course_enrollments.section_group);

  GET DIAGNOSTICS v_enrolled_rows = ROW_COUNT;
  IF v_enrolled_rows <> v_enrollment_count THEN
    RAISE EXCEPTION 'ENROLLMENT_MISMATCH';
  END IF;

  RETURN v_enrolled_rows;
END;
$$;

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

-- 8b. Atomic Instructor Session Creation (authenticated only; canonical lock order 1->2
--     so session start & Platform Owner suspension serialize without race or orphan secret)
CREATE OR REPLACE FUNCTION public.start_session_atomic(
  p_course_id UUID
)
RETURNS TABLE(
  id UUID,
  course_id UUID,
  is_active BOOLEAN,
  opened_at TIMESTAMPTZ
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_claim_role TEXT := pg_catalog.current_setting('request.jwt.claim.role', true);
  v_inst_status TEXT;
  v_rand_bytes BYTEA;
  v_chunk BIGINT;
  v_idx INT;
  v_secret TEXT := '';
  v_alphabet CONSTANT TEXT := 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  v_session_id UUID;
  v_is_active BOOLEAN;
  v_opened_at TIMESTAMPTZ;
  g INT;
  k INT;
BEGIN
  IF v_uid IS NULL OR v_claim_role IS DISTINCT FROM 'authenticated' THEN
    RAISE EXCEPTION 'UNAUTHORIZED_INSTRUCTOR';
  END IF;

  -- Canonical lock order: (1) instructors FOR SHARE -> (2) sessions INSERT
  SELECT i.account_status INTO v_inst_status
  FROM public.instructors i
  WHERE i.id = v_uid
  FOR SHARE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'UNAUTHORIZED_INSTRUCTOR';
  END IF;

  IF v_inst_status IS DISTINCT FROM 'active' THEN
    RAISE EXCEPTION 'INSTRUCTOR_SUSPENDED';
  END IF;

  IF p_course_id IS NULL OR NOT EXISTS (
    SELECT 1
    FROM public.courses c
    WHERE c.id = p_course_id
      AND c.instructor_id = v_uid
      AND c.archived_at IS NULL
  ) THEN
    RAISE EXCEPTION 'UNAUTHORIZED_COURSE';
  END IF;

  -- Cryptographic 160-bit Base32 TOTP secret generated inside PostgreSQL (RFC 4648)
  v_rand_bytes := extensions.gen_random_bytes(20);
  FOR g IN 0..3 LOOP
    v_chunk := (pg_catalog.get_byte(v_rand_bytes, g * 5)::BIGINT << 32)
            | (pg_catalog.get_byte(v_rand_bytes, g * 5 + 1)::BIGINT << 24)
            | (pg_catalog.get_byte(v_rand_bytes, g * 5 + 2)::BIGINT << 16)
            | (pg_catalog.get_byte(v_rand_bytes, g * 5 + 3)::BIGINT << 8)
            | pg_catalog.get_byte(v_rand_bytes, g * 5 + 4)::BIGINT;
    FOR k IN 0..7 LOOP
      v_idx := ((v_chunk >> ((7 - k) * 5)) & 31)::INT;
      v_secret := v_secret || pg_catalog.substr(v_alphabet, v_idx + 1, 1);
    END LOOP;
  END LOOP;

  INSERT INTO public.sessions (course_id, instructor_id, is_active)
  VALUES (p_course_id, v_uid, TRUE)
  RETURNING public.sessions.id, public.sessions.is_active, public.sessions.opened_at
  INTO v_session_id, v_is_active, v_opened_at;

  INSERT INTO public.session_secrets (session_id, instructor_id, secret_key)
  VALUES (v_session_id, v_uid, v_secret);

  RETURN QUERY SELECT v_session_id, p_course_id, v_is_active, v_opened_at;
END;
$$;

-- 9. Distributed Rate Limiter (service_role only)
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

-- 10a. Atomic Challenge Creation (service_role only; enforces canonical lock order 1->2->3
--      so no challenge can ever be created concurrently for a suspended instructor or closed session)
CREATE OR REPLACE FUNCTION public.create_attendance_challenge_atomic(
  p_session_id UUID,
  p_student_id UUID,
  p_instructor_id UUID,
  p_time_step BIGINT,
  p_qr_step BIGINT,
  p_qr_token_hash TEXT,
  p_expires_at TIMESTAMPTZ
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_claim_role TEXT := pg_catalog.current_setting('request.jwt.claim.role', true);
  v_now TIMESTAMPTZ := pg_catalog.now();
  v_inst_status TEXT;
  v_course_id UUID;
  v_sess_instructor_id UUID;
  v_is_active BOOLEAN;
  v_closed_at TIMESTAMPTZ;
  v_stu_active BOOLEAN;
  v_challenge_id UUID;
BEGIN
  IF v_claim_role IN ('anon', 'authenticated') THEN
    RAISE EXCEPTION 'UNAUTHORIZED_CALLER_ROLE';
  END IF;

  -- Canonical lock order: (1) instructors FOR SHARE -> (2) sessions FOR SHARE -> (3) attendance_challenges
  SELECT i.account_status INTO v_inst_status
  FROM public.instructors i
  WHERE i.id = p_instructor_id
  FOR SHARE;

  IF v_inst_status IS DISTINCT FROM 'active' THEN
    RAISE EXCEPTION 'INSTRUCTOR_SUSPENDED';
  END IF;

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

  SELECT st.is_active INTO v_stu_active
  FROM public.students st
  WHERE st.id = p_student_id
    AND st.instructor_id = p_instructor_id;

  IF NOT FOUND OR NOT v_stu_active THEN
    RAISE EXCEPTION 'STUDENT_INACTIVE';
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

  UPDATE public.attendance_challenges
  SET used_at = v_now
  WHERE session_id = p_session_id
    AND student_id = p_student_id
    AND used_at IS NULL;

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
  RETURNING id INTO v_challenge_id;

  RETURN v_challenge_id;
END;
$$;

-- 10b. Atomic One-Time Challenge Consumption (service_role only; canonical lock order 1->2->3)
CREATE OR REPLACE FUNCTION public.consume_attendance_challenge(
  p_challenge_id UUID,
  p_session_id UUID,
  p_student_id UUID
)
RETURNS TABLE(time_step BIGINT, qr_step BIGINT, expires_at TIMESTAMPTZ)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_claim_role TEXT := pg_catalog.current_setting('request.jwt.claim.role', true);
  v_now TIMESTAMPTZ := pg_catalog.now();
  v_instructor_id UUID;
  v_inst_status TEXT;
  v_is_active BOOLEAN;
  v_closed_at TIMESTAMPTZ;
BEGIN
  IF v_claim_role IN ('anon', 'authenticated') THEN
    RAISE EXCEPTION 'UNAUTHORIZED_CALLER_ROLE';
  END IF;

  -- Read immutable session owner without locking so lock acquisition follows canonical order 1->2->3
  SELECT s.instructor_id INTO v_instructor_id
  FROM public.sessions s
  WHERE s.id = p_session_id;

  IF v_instructor_id IS NULL THEN
    RETURN;
  END IF;

  SELECT i.account_status INTO v_inst_status
  FROM public.instructors i
  WHERE i.id = v_instructor_id
  FOR SHARE;

  IF v_inst_status IS DISTINCT FROM 'active' THEN
    RETURN;
  END IF;

  SELECT s.is_active, s.closed_at
  INTO v_is_active, v_closed_at
  FROM public.sessions s
  WHERE s.id = p_session_id
    AND s.instructor_id = v_instructor_id
  FOR SHARE;

  IF NOT FOUND OR NOT v_is_active OR v_closed_at IS NOT NULL THEN
    RETURN;
  END IF;

  RETURN QUERY
  UPDATE public.attendance_challenges ac
  SET used_at = v_now
  WHERE ac.id = p_challenge_id
    AND ac.session_id = p_session_id
    AND ac.student_id = p_student_id
    AND ac.instructor_id = v_instructor_id
    AND ac.used_at IS NULL
    AND ac.finalized_at IS NULL
    AND ac.expires_at > v_now
  RETURNING ac.time_step, ac.qr_step, ac.expires_at;
END;
$$;

-- 11. Failure Attempt & Temporary Auto-Expiring Cooldown Tracker (service_role only)
--     * Failures 1..4 -> 30s temporary cooldown (matches student UI countdown)
--     * Failures >=5  -> 120s temporary cooldown (prevents rapid brute-force without permanent lock)
--     * Idle decay after 600s (10 min) resets fail_count to 1 cleanly
CREATE OR REPLACE FUNCTION public.record_attendance_attempt_failure(
  p_session_id UUID,
  p_actor_key TEXT,
  p_cooldown_seconds INT DEFAULT 30,
  p_extended_after INT DEFAULT 5,
  p_extended_seconds INT DEFAULT 120,
  p_decay_seconds INT DEFAULT 600
)
RETURNS TABLE(
  fail_count INT,
  locked_started_at TIMESTAMPTZ,
  locked_until TIMESTAMPTZ,
  is_locked BOOLEAN
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_claim_role TEXT := pg_catalog.current_setting('request.jwt.claim.role', true);
  v_now TIMESTAMPTZ := pg_catalog.now();
  v_instructor_id UUID;
BEGIN
  IF v_claim_role IN ('anon', 'authenticated') THEN
    RAISE EXCEPTION 'UNAUTHORIZED_CALLER_ROLE';
  END IF;

  IF p_cooldown_seconds <= 0 OR p_extended_after <= 1 OR p_extended_seconds < p_cooldown_seconds OR p_decay_seconds <= 0 THEN
    RAISE EXCEPTION 'INVALID_COOLDOWN_ARGS';
  END IF;

  SELECT s.instructor_id INTO v_instructor_id
  FROM public.sessions s
  WHERE s.id = p_session_id;

  IF v_instructor_id IS NULL THEN
    RAISE EXCEPTION 'SESSION_NOT_FOUND';
  END IF;

  RETURN QUERY
  INSERT INTO public.attendance_attempts (
    session_id, instructor_id, actor_key, fail_count, locked_started_at, locked_until, updated_at
  )
  VALUES (
    p_session_id,
    v_instructor_id,
    p_actor_key,
    1,
    v_now,
    v_now + pg_catalog.make_interval(secs => p_cooldown_seconds),
    v_now
  )
  ON CONFLICT (session_id, actor_key) DO UPDATE
  SET
    fail_count = CASE
      WHEN public.attendance_attempts.updated_at + pg_catalog.make_interval(secs => p_decay_seconds) <= v_now THEN 1
      ELSE public.attendance_attempts.fail_count + 1
    END,
    locked_started_at = v_now,
    locked_until = GREATEST(
      COALESCE(public.attendance_attempts.locked_until, v_now),
      v_now + pg_catalog.make_interval(
        secs => CASE
          WHEN (
            CASE
              WHEN public.attendance_attempts.updated_at + pg_catalog.make_interval(secs => p_decay_seconds) <= v_now THEN 1
              ELSE public.attendance_attempts.fail_count + 1
            END
          ) >= p_extended_after THEN p_extended_seconds
          ELSE p_cooldown_seconds
        END
      )
    ),
    updated_at = v_now
  RETURNING
    public.attendance_attempts.fail_count,
    public.attendance_attempts.locked_started_at,
    public.attendance_attempts.locked_until,
    (public.attendance_attempts.locked_until > v_now) AS is_locked;
END;
$$;

-- 12. Atomic High-Concurrency Attendance Recording (verifies active instructor, open session,
--     valid consumed unfinalized challenge, student & enrollment, device lock, idempotent insert)
CREATE OR REPLACE FUNCTION public.finalize_student_attendance_atomic(
  p_session_id UUID,
  p_student_id UUID,
  p_instructor_id UUID,
  p_challenge_id UUID,
  p_device_hash TEXT,
  p_max_session_age_hours INT DEFAULT 12
)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_claim_role TEXT := pg_catalog.current_setting('request.jwt.claim.role', true);
  v_now TIMESTAMPTZ := pg_catalog.now();
  v_inst_status TEXT;
  v_course_id UUID;
  v_sess_instructor_id UUID;
  v_is_active BOOLEAN;
  v_opened_at TIMESTAMPTZ;
  v_closed_at TIMESTAMPTZ;
  v_ch_used_at TIMESTAMPTZ;
  v_ch_expires_at TIMESTAMPTZ;
  v_ch_finalized_at TIMESTAMPTZ;
  v_stu_active BOOLEAN;
  v_stu_fp TEXT;
  v_inserted_id UUID;
BEGIN
  IF v_claim_role IN ('anon', 'authenticated') THEN
    RAISE EXCEPTION 'UNAUTHORIZED_CALLER_ROLE';
  END IF;

  -- Lock instructor row FOR SHARE so concurrent suspension serializes cleanly
  SELECT i.account_status INTO v_inst_status
  FROM public.instructors i
  WHERE i.id = p_instructor_id
  FOR SHARE;

  IF v_inst_status IS DISTINCT FROM 'active' THEN
    RETURN 'INSTRUCTOR_SUSPENDED';
  END IF;

  SELECT s.course_id, s.instructor_id, s.is_active, s.opened_at, s.closed_at
  INTO v_course_id, v_sess_instructor_id, v_is_active, v_opened_at, v_closed_at
  FROM public.sessions s
  WHERE s.id = p_session_id
  FOR SHARE;

  IF v_course_id IS NULL
     OR v_sess_instructor_id IS DISTINCT FROM p_instructor_id
     OR NOT v_is_active
     OR v_closed_at IS NOT NULL
     OR v_opened_at > v_now
     OR v_opened_at < v_now - pg_catalog.make_interval(hours => p_max_session_age_hours) THEN
    RETURN 'SESSION_CLOSED';
  END IF;

  -- Lock & verify challenge inside PostgreSQL (must be consumed via OTP check, unexpired, unfinalized)
  SELECT ac.used_at, ac.expires_at, ac.finalized_at
  INTO v_ch_used_at, v_ch_expires_at, v_ch_finalized_at
  FROM public.attendance_challenges ac
  WHERE ac.id = p_challenge_id
    AND ac.session_id = p_session_id
    AND ac.student_id = p_student_id
    AND ac.instructor_id = p_instructor_id
  FOR UPDATE;

  IF NOT FOUND
     OR v_ch_used_at IS NULL
     OR v_ch_finalized_at IS NOT NULL
     OR v_ch_expires_at + INTERVAL '5 seconds' < v_now THEN
    RETURN 'CHALLENGE_INVALID';
  END IF;

  -- Lock only this student's row to prevent concurrent multi-device binding race
  SELECT st.is_active, st.device_fingerprint
  INTO v_stu_active, v_stu_fp
  FROM public.students st
  WHERE st.id = p_student_id
    AND st.instructor_id = p_instructor_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN 'STUDENT_NOT_FOUND';
  END IF;

  IF NOT v_stu_active THEN
    RETURN 'STUDENT_INACTIVE';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.course_enrollments ce
    WHERE ce.course_id = v_course_id
      AND ce.student_id = p_student_id
      AND ce.instructor_id = p_instructor_id
  ) THEN
    RETURN 'NOT_ENROLLED';
  END IF;

  IF v_stu_fp IS NOT NULL AND v_stu_fp IS DISTINCT FROM p_device_hash THEN
    RETURN 'DEVICE_MISMATCH';
  END IF;

  IF v_stu_fp IS NULL THEN
    UPDATE public.students
    SET device_fingerprint = p_device_hash
    WHERE id = p_student_id
      AND instructor_id = p_instructor_id
      AND device_fingerprint IS NULL;
  END IF;

  UPDATE public.attendance_challenges
  SET finalized_at = v_now
  WHERE id = p_challenge_id
    AND finalized_at IS NULL;

  INSERT INTO public.attendance (
    session_id, course_id, student_id, instructor_id, status
  )
  VALUES (
    p_session_id, v_course_id, p_student_id, p_instructor_id, 'present'
  )
  ON CONFLICT (session_id, student_id) DO NOTHING
  RETURNING id INTO v_inserted_id;

  IF v_inserted_id IS NULL THEN
    RETURN 'ALREADY_ATTENDED';
  END IF;

  RETURN 'RECORDED';
END;
$$;
