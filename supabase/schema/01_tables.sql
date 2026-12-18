-- ============================================================================
-- HADARNI — CLEAN REBUILD SCHEMA
-- Step 01: Core Tables, Composite Ownership FKs, Constraints & Query Indexes
-- Model A: Independent per-instructor SaaS workspaces (no global student_code)
-- ============================================================================

-- 1. Platform Owners (isolated governance table; bootstrapped by DB owner only)
CREATE TABLE public.platform_admins (
  user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE RESTRICT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by UUID REFERENCES auth.users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  revoked_at TIMESTAMPTZ
);

-- 2. Instructors (1:1 with auth.users; open self-signup defaults to 'active')
CREATE TABLE public.instructors (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE RESTRICT,
  name TEXT NOT NULL CHECK (char_length(btrim(name)) BETWEEN 2 AND 100),
  account_status TEXT NOT NULL DEFAULT 'active'
    CHECK (account_status IN ('active', 'suspended')),
  suspended_at TIMESTAMPTZ,
  suspended_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. Immutable Audit Log for Platform Owner Actions
CREATE TABLE public.platform_audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_user_id UUID NOT NULL REFERENCES public.platform_admins(user_id) ON DELETE RESTRICT,
  target_instructor_id UUID REFERENCES public.instructors(id) ON DELETE RESTRICT,
  action TEXT NOT NULL CHECK (action IN ('SUSPEND_INSTRUCTOR', 'REACTIVATE_INSTRUCTOR')),
  reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. Courses (strictly owned by one instructor; supports archiving via archived_at)
CREATE TABLE public.courses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  instructor_id UUID NOT NULL REFERENCES public.instructors(id) ON DELETE RESTRICT,
  title TEXT NOT NULL CHECK (char_length(btrim(title)) BETWEEN 2 AND 150),
  code TEXT CHECK (code IS NULL OR char_length(btrim(code)) <= 30),
  archived_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT courses_id_instructor_uk UNIQUE (id, instructor_id)
);

-- 5. Students (Model A: isolated per instructor; student_code unique ONLY within instructor)
CREATE TABLE public.students (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  instructor_id UUID NOT NULL REFERENCES public.instructors(id) ON DELETE RESTRICT,
  student_code TEXT NOT NULL CHECK (student_code ~ '^[A-Za-z0-9_-]{2,50}$'),
  name TEXT NOT NULL CHECK (char_length(btrim(name)) BETWEEN 2 AND 120),
  academic_year TEXT CHECK (academic_year IS NULL OR char_length(btrim(academic_year)) <= 50),
  device_fingerprint TEXT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT students_instructor_code_uk UNIQUE (instructor_id, student_code),
  CONSTRAINT students_id_instructor_uk UNIQUE (id, instructor_id)
);

-- 6. Course Enrollments (composite ownership FKs + per-course notes)
CREATE TABLE public.course_enrollments (
  course_id UUID NOT NULL,
  student_id UUID NOT NULL,
  instructor_id UUID NOT NULL,
  serial_number TEXT CHECK (serial_number IS NULL OR char_length(serial_number) <= 30),
  section_group TEXT CHECK (section_group IS NULL OR char_length(section_group) <= 50),
  notes TEXT CHECK (notes IS NULL OR char_length(notes) <= 500),
  enrolled_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (course_id, student_id),
  CONSTRAINT enrollments_course_student_instructor_uk UNIQUE (course_id, student_id, instructor_id),
  CONSTRAINT enrollments_course_instructor_fk
    FOREIGN KEY (course_id, instructor_id)
    REFERENCES public.courses(id, instructor_id) ON DELETE RESTRICT,
  CONSTRAINT enrollments_student_instructor_fk
    FOREIGN KEY (student_id, instructor_id)
    REFERENCES public.students(id, instructor_id) ON DELETE RESTRICT
);

-- 7. Attendance Sessions (zero secret_key column — secrets live exclusively in session_secrets)
CREATE TABLE public.sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  course_id UUID NOT NULL,
  instructor_id UUID NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  opened_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  closed_at TIMESTAMPTZ,
  CONSTRAINT sessions_id_instructor_uk UNIQUE (id, instructor_id),
  CONSTRAINT sessions_id_course_instructor_uk UNIQUE (id, course_id, instructor_id),
  CONSTRAINT sessions_course_instructor_fk
    FOREIGN KEY (course_id, instructor_id)
    REFERENCES public.courses(id, instructor_id) ON DELETE RESTRICT
);

-- 8. Session TOTP Secrets (100% isolated from client roles)
CREATE TABLE public.session_secrets (
  session_id UUID PRIMARY KEY,
  instructor_id UUID NOT NULL,
  secret_key TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT session_secrets_session_instructor_fk
    FOREIGN KEY (session_id, instructor_id)
    REFERENCES public.sessions(id, instructor_id) ON DELETE CASCADE
);

-- 9. Official Historical Attendance Records (ON DELETE RESTRICT + requires enrollment in session course)
CREATE TABLE public.attendance (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id UUID NOT NULL,
  course_id UUID NOT NULL,
  student_id UUID NOT NULL,
  instructor_id UUID NOT NULL,
  status TEXT NOT NULL DEFAULT 'present'
    CHECK (status IN ('present', 'manual', 'absent')),
  notes TEXT CHECK (notes IS NULL OR char_length(notes) <= 500),
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT attendance_session_student_uk UNIQUE (session_id, student_id),
  CONSTRAINT attendance_session_course_instructor_fk
    FOREIGN KEY (session_id, course_id, instructor_id)
    REFERENCES public.sessions(id, course_id, instructor_id) ON DELETE RESTRICT,
  CONSTRAINT attendance_enrollment_fk
    FOREIGN KEY (course_id, student_id, instructor_id)
    REFERENCES public.course_enrollments(course_id, student_id, instructor_id) ON DELETE RESTRICT,
  CONSTRAINT attendance_student_instructor_fk
    FOREIGN KEY (student_id, instructor_id)
    REFERENCES public.students(id, instructor_id) ON DELETE RESTRICT
);

-- 10. Server-Side Single-Use OTP Challenges (40s TTL, bound to QR step & student, ephemeral)
CREATE TABLE public.attendance_challenges (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id UUID NOT NULL,
  student_id UUID NOT NULL,
  instructor_id UUID NOT NULL,
  time_step BIGINT NOT NULL,
  qr_step BIGINT NOT NULL,
  qr_token_hash TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  finalized_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT challenges_session_instructor_fk
    FOREIGN KEY (session_id, instructor_id)
    REFERENCES public.sessions(id, instructor_id) ON DELETE CASCADE,
  CONSTRAINT challenges_student_instructor_fk
    FOREIGN KEY (student_id, instructor_id)
    REFERENCES public.students(id, instructor_id) ON DELETE CASCADE
);

-- 11. Server-Side Failure Attempts & Temporary Auto-Expiring Cooldowns (never permanent)
CREATE TABLE public.attendance_attempts (
  session_id UUID NOT NULL,
  instructor_id UUID NOT NULL,
  actor_key TEXT NOT NULL,
  fail_count INT NOT NULL DEFAULT 0 CHECK (fail_count >= 0),
  locked_started_at TIMESTAMPTZ,
  locked_until TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (session_id, actor_key),
  CONSTRAINT attempts_session_instructor_fk
    FOREIGN KEY (session_id, instructor_id)
    REFERENCES public.sessions(id, instructor_id) ON DELETE CASCADE
);

-- 12. Multi-Instance PostgreSQL Rate Limit Buckets
CREATE TABLE public.rate_limits (
  bucket_key TEXT PRIMARY KEY,
  request_count INT NOT NULL DEFAULT 1 CHECK (request_count >= 1),
  window_start TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Query & High-Volume Attendance Performance Indexes (900-3000 concurrent students)
CREATE INDEX courses_instructor_created_idx ON public.courses (instructor_id, created_at DESC);
CREATE INDEX students_instructor_code_idx ON public.students (instructor_id, student_code);
CREATE INDEX enrollments_instructor_course_idx ON public.course_enrollments (instructor_id, course_id, enrolled_at DESC);
CREATE INDEX enrollments_student_idx ON public.course_enrollments (student_id);
CREATE INDEX sessions_instructor_active_idx ON public.sessions (instructor_id, course_id, is_active, opened_at DESC);
CREATE INDEX attendance_session_recorded_idx ON public.attendance (session_id, recorded_at DESC);
CREATE INDEX attendance_instructor_session_idx ON public.attendance (instructor_id, session_id);
CREATE INDEX attendance_enrollment_idx ON public.attendance (course_id, student_id, instructor_id);
CREATE INDEX attendance_student_idx ON public.attendance (student_id);
CREATE INDEX challenges_active_lookup_idx ON public.attendance_challenges (session_id, student_id, expires_at) WHERE used_at IS NULL;
CREATE INDEX challenges_qr_replay_idx ON public.attendance_challenges (session_id, student_id, qr_token_hash) WHERE finalized_at IS NOT NULL;
CREATE INDEX attempts_instructor_session_idx ON public.attendance_attempts (instructor_id, session_id);
CREATE INDEX rate_limits_window_idx ON public.rate_limits (window_start);
