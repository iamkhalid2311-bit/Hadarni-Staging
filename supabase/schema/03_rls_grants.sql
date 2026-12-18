-- ============================================================================
-- HADARNI — CLEAN REBUILD SCHEMA
-- Step 03: RLS, Least-Privilege Table/Column Grants, Function Grants & Realtime
-- ============================================================================

-- 1. Enable RLS on ALL 12 tables (Default Deny)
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

-- 2. Revoke ALL default privileges from PUBLIC, anon, authenticated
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

-- 3. Least-Privilege Column Grants for `authenticated`
GRANT SELECT (id, name, account_status, suspended_at, suspended_reason, created_at, updated_at)
  ON public.instructors TO authenticated;
GRANT UPDATE (name) ON public.instructors TO authenticated;

GRANT SELECT (id, instructor_id, title, code, archived_at, created_at)
  ON public.courses TO authenticated;
GRANT INSERT (id, instructor_id, title, code)
  ON public.courses TO authenticated;
GRANT UPDATE (title, code, archived_at)
  ON public.courses TO authenticated;
GRANT DELETE ON public.courses TO authenticated;

GRANT SELECT (id, instructor_id, student_code, name, academic_year, device_fingerprint, is_active, created_at, updated_at)
  ON public.students TO authenticated;
GRANT INSERT (id, instructor_id, student_code, name, academic_year, is_active)
  ON public.students TO authenticated;
GRANT UPDATE (student_code, name, academic_year, is_active)
  ON public.students TO authenticated;
GRANT DELETE ON public.students TO authenticated;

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

GRANT SELECT (id, session_id, course_id, student_id, instructor_id, status, notes, recorded_at)
  ON public.attendance TO authenticated;
GRANT INSERT (id, session_id, course_id, student_id, instructor_id, status, notes)
  ON public.attendance TO authenticated;
GRANT UPDATE (status, notes)
  ON public.attendance TO authenticated;

-- 4. Strict Per-Operation RLS Policies

-- instructors
CREATE POLICY instructors_select_own ON public.instructors
  FOR SELECT TO authenticated
  USING (auth.uid() = id);

CREATE POLICY instructors_update_own ON public.instructors
  FOR UPDATE TO authenticated
  USING (auth.uid() = id AND account_status = 'active')
  WITH CHECK (auth.uid() = id AND account_status = 'active');

-- courses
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

-- students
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

-- course_enrollments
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

-- sessions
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

-- attendance (requires active enrollment in session's exact course)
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

-- 5. Function Execution Privileges
REVOKE ALL ON FUNCTION public.is_active_instructor() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_active_instructor() TO authenticated;

REVOKE ALL ON FUNCTION public.set_updated_at() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.handle_new_instructor_user() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.sync_attendance_course_and_instructor() FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.instructor_reset_student_fingerprint(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.instructor_reset_student_fingerprint(UUID) TO authenticated;

REVOKE ALL ON FUNCTION public.enroll_course_students_model_a(UUID, JSONB, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.enroll_course_students_model_a(UUID, JSONB, JSONB) TO authenticated;

REVOKE ALL ON FUNCTION public.delete_instructor_student_safe(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_instructor_student_safe(UUID) TO authenticated;

REVOKE ALL ON FUNCTION public.start_session_atomic(UUID) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.start_session_atomic(UUID) TO authenticated;

REVOKE ALL ON FUNCTION public.platform_set_instructor_status(UUID, UUID, TEXT, TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.platform_set_instructor_status(UUID, UUID, TEXT, TEXT)
  TO service_role;

REVOKE ALL ON FUNCTION public.check_and_increment_rate_limit(TEXT, INT, INT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_and_increment_rate_limit(TEXT, INT, INT)
  TO service_role;

REVOKE ALL ON FUNCTION public.create_attendance_challenge_atomic(UUID, UUID, UUID, BIGINT, BIGINT, TEXT, TIMESTAMPTZ)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_attendance_challenge_atomic(UUID, UUID, UUID, BIGINT, BIGINT, TEXT, TIMESTAMPTZ)
  TO service_role;

REVOKE ALL ON FUNCTION public.consume_attendance_challenge(UUID, UUID, UUID)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consume_attendance_challenge(UUID, UUID, UUID)
  TO service_role;

REVOKE ALL ON FUNCTION public.record_attendance_attempt_failure(UUID, TEXT, INT, INT, INT, INT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_attendance_attempt_failure(UUID, TEXT, INT, INT, INT, INT)
  TO service_role;

REVOKE ALL ON FUNCTION public.finalize_student_attendance_atomic(UUID, UUID, UUID, UUID, TEXT, INT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.finalize_student_attendance_atomic(UUID, UUID, UUID, UUID, TEXT, INT)
  TO service_role;

-- 6. Selective Supabase Realtime (instructor dashboard only; protected by attendance_select_own RLS)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = 'attendance'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.attendance;
    END IF;
  END IF;
END $$;
