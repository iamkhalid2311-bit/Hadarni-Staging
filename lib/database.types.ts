export type AccountStatus = "active" | "suspended";
export type AttendanceStatus = "present" | "manual" | "absent";
export type AttendanceSource = "electronic" | "manual";
export type SessionCloseReason = "manual" | "expired" | "instructor_suspended";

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
  expires_at?: string;
  close_reason?: SessionCloseReason | null;
}

export interface SessionExtensionRow {
  id: string;
  session_id: string;
  instructor_id: string;
  previous_expires_at: string;
  new_expires_at: string;
  extension_minutes: 15 | 30;
  created_at: string;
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

export type SecurityRiskLevel = "LOW" | "MEDIUM" | "HIGH";

export type SecurityEventType =
  | "CREDENTIAL_REGISTERED"
  | "CREDENTIAL_AUTHENTICATED"
  | "CREDENTIAL_AUTHENTICATION_FAILED"
  | "CREDENTIAL_IDENTITY_MISMATCH"
  | "MULTI_IDENTITY_ATTEMPT"
  | "CHALLENGE_REPLAY_ATTEMPT"
  | "SESSION_LOCK_VIOLATION"
  | "CREDENTIAL_REVOKED"
  | "RECOVERY_REQUESTED"
  | "RECOVERY_APPROVED"
  | "RECOVERY_REJECTED"
  | "CREDENTIAL_REBOUND"
  | "RATE_LIMIT_TRIGGERED"
  | "SUSPICIOUS_ATTENDANCE_ACTIVITY"
  | "ATTESTATION_UNAVAILABLE"
  | "ATTESTATION_VALIDATION_FAILED"
  | "QR_ADMISSION_GRANTED"
  | "QR_ADMISSION_DENIED"
  | "CONTINUATION_ISSUED"
  | "CONTINUATION_DENIED"
  | "CONTINUATION_REVOKED"
  | "CHALLENGE_CREATED"
  | "CHALLENGE_CONSUMED"
  | "CHALLENGE_EXPIRED"
  | "CHALLENGE_CONFLICT"
  | "ENROLLMENT_REQUESTED"
  | "ENROLLMENT_APPROVED"
  | "ENROLLMENT_REJECTED"
  | "ENROLLMENT_EXPIRED"
  | "ENROLLMENT_DENIED";

export type EnrollmentRequestStatus =
  | "pending"
  | "approved"
  | "rejected"
  | "expired"
  | "consumed"
  | "revoked";

export type RecoveryCategory =
  | "browser_data_cleared"
  | "passkey_deleted"
  | "phone_changed"
  | "synced_account_lost"
  | "other";

export type RecoveryStatus =
  | "pending"
  | "approved"
  | "rejected"
  | "completed"
  | "cancelled";

export interface PasskeyRecoveryRequestRow {
  id: string;
  instructor_id: string;
  student_id: string;
  session_id: string | null;
  course_id: string | null;
  previous_credential_row_id: string | null;
  recovery_category: RecoveryCategory;
  student_reason: string;
  status: RecoveryStatus;
  verification_note: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  completed_credential_row_id: string | null;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface SecurityEventRow {
  id: string;
  instructor_id: string;
  student_id: string | null;
  credential_row_id: string | null;
  credential_ref: string | null;
  session_id: string | null;
  course_id: string | null;
  recovery_request_id: string | null;
  event_type: SecurityEventType;
  risk_level: SecurityRiskLevel;
  dedupe_key: string | null;
  summary: string;
  recommended_action: string | null;
  context: Record<string, unknown>;
  created_at: string;
}

export interface SecurityEventReviewRow {
  id: string;
  event_id: string;
  instructor_id: string;
  reviewed_by: string;
  review_note: string | null;
  created_at: string;
}
