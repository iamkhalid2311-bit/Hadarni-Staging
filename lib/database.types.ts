export type AccountStatus = "active" | "suspended";
export type AttendanceStatus = "present" | "manual" | "absent";
export type AttendanceSource = "electronic" | "manual";

export interface InstructorRow {
  id: string;
  name: string;
  account_status: AccountStatus;
  suspended_at: string | null;
  suspended_reason: string | null;
  created_at: string;
  updated_at: string;
}

export interface CourseRow {
  id: string;
  instructor_id: string;
  title: string;
  code: string | null;
  archived_at: string | null;
  created_at: string;
}

export interface StudentRow {
  id: string;
  instructor_id: string;
  student_code: string;
  name: string;
  academic_year: string | null;
  has_device_bound: boolean;
  has_webauthn_credential?: boolean;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface CourseEnrollmentRow {
  course_id: string;
  student_id: string;
  instructor_id: string;
  serial_number: string | null;
  section_group: string | null;
  notes: string | null;
  enrolled_at: string;
  removed_at: string | null;
}

export interface SessionRow {
  id: string;
  course_id: string;
  instructor_id: string;
  is_active: boolean;
  opened_at: string;
  closed_at: string | null;
}

export interface AttendanceRow {
  id: string;
  session_id: string;
  course_id: string;
  student_id: string;
  instructor_id: string;
  status: AttendanceStatus;
  attendance_source: AttendanceSource;
  recorded_by: string | null;
  manual_reason: string | null;
  notes: string | null;
  recorded_at: string;
}

export interface AttendanceAuditLogRow {
  id: string;
  attendance_id: string;
  session_id: string;
  course_id: string;
  student_id: string;
  instructor_id: string;
  performed_by: string;
  action: "MANUAL_MARK_PRESENT" | "MANUAL_MARK_ABSENT";
  reason: string;
  created_at: string;
}

export interface AttendanceChallengeRow {
  id: string;
  session_id: string;
  student_id: string;
  instructor_id: string;
  time_step: number;
  qr_step: number;
  qr_token_hash: string;
  expires_at: string;
  used_at: string | null;
  finalized_at: string | null;
  created_at: string;
}

export interface AttendanceAttemptRow {
  session_id: string;
  instructor_id: string;
  actor_key: string;
  fail_count: number;
  locked_started_at: string | null;
  locked_until: string | null;
  updated_at: string;
}

export interface PlatformAuditLogRow {
  id: string;
  admin_user_id: string;
  target_instructor_id: string;
  action: "SUSPEND_INSTRUCTOR" | "REACTIVATE_INSTRUCTOR";
  reason: string | null;
  created_at: string;
}
