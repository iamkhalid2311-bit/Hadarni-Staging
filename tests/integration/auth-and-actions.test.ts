/**
 * Hadarni — Integration Tests for Auth Guards, Model A Isolation & Platform Owner Actions
 * Status: NOT RUN in sandbox (Node/npm/vitest absent locally).
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

const INST_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const INST_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const OWNER_C = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const COURSE_A = "10000000-0000-4000-8000-000000000001";
const COURSE_B = "10000000-0000-4000-8000-000000000002";

const state = {
  user: null as { id: string; email: string } | null,
  platformAdmins: new Map<string, { user_id: string; is_active: boolean; revoked_at: string | null }>(),
  instructors: new Map<
    string,
    {
      id: string;
      name: string;
      email: string;
      account_status: "active" | "suspended";
      suspended_at: string | null;
      suspended_reason: string | null;
      created_at: string;
    }
  >(),
  courses: new Map<string, { id: string; instructor_id: string; title: string; archived_at: string | null }>(),
  students: new Map<
    string,
    {
      id: string;
      instructor_id: string;
      student_code: string;
      name: string;
      academic_year: string | null;
      device_fingerprint: string | null;
      is_active: boolean;
      created_at: string;
    }
  >(),
  enrollments: new Array<{ course_id: string; student_id: string; instructor_id: string; notes: string | null; removed_at: string | null }>(),
  sessions: new Map<string, { id: string; course_id: string; instructor_id: string; is_active: boolean; opened_at?: string; closed_at?: string | null }>(),
  secrets: new Map<string, { session_id: string; instructor_id: string; secret_key: string }>(),
  attendance: new Array<{ id: string; session_id: string; course_id: string; student_id: string; instructor_id: string; status: string; attendance_source: string; manual_reason: string | null }>(),
  attendanceAuditLogs: new Array<{ attendance_id: string; performed_by: string; reason: string; action: string }>(),
  simulateSecretInsertError: false,
  simulateSecretReadError: false,
  simulateCloseError: false,
  auditLogs: new Array<{
    id: string;
    admin_user_id: string;
    target_instructor_id: string;
    action: "SUSPEND_INSTRUCTOR" | "REACTIVATE_INSTRUCTOR";
    reason: string | null;
    created_at: string;
  }>(),
};

vi.mock("next/headers", () => ({
  headers: async () => ({ get: () => null }),
  cookies: async () => ({ get: () => undefined, set: () => {}, getAll: () => [] }),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: vi.fn((url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  }),
}));

vi.mock("@/lib/supabase/server", () => ({
  createServerSupabaseClient: async () => ({
    auth: {
      getUser: async () => ({ data: { user: state.user }, error: null }),
    },
    rpc: async (fn: string, args: Record<string, unknown>) => {
      if (!state.user) return { data: null, error: { message: "UNAUTHORIZED_INSTRUCTOR" } };
      const inst = state.instructors.get(state.user.id);
      if (!inst || inst.account_status !== "active") {
        return { data: null, error: { message: "UNAUTHORIZED_INSTRUCTOR" } };
      }
      if (fn === "instructor_reset_student_fingerprint") {
        const stu = state.students.get(String(args.p_student_id));
        if (!stu || stu.instructor_id !== state.user.id) {
          return { data: null, error: { message: "STUDENT_NOT_OWNED" } };
        }
        stu.device_fingerprint = null;
        return { data: null, error: null };
      }
      if (fn === "enroll_course_students_model_a") {
        const course = state.courses.get(String(args.p_course_id));
        if (!course || course.instructor_id !== state.user.id) {
          return { data: null, error: { message: "UNAUTHORIZED_COURSE" } };
        }
        const stuList = args.p_students as Array<{
          student_code: string;
          name: string;
          academic_year: string | null;
        }>;
        for (const s of stuList) {
          const existing = Array.from(state.students.values()).find(
            (x) => x.instructor_id === state.user!.id && x.student_code === s.student_code
          );
          const id =
            existing?.id ??
            `20000000-0000-4000-8000-${String(state.students.size + 1).padStart(12, "0")}`;
          state.students.set(id, {
            id,
            instructor_id: state.user.id,
            student_code: s.student_code,
            name: s.name,
            academic_year: s.academic_year,
            device_fingerprint: existing?.device_fingerprint ?? null,
            is_active: existing?.is_active ?? true,
            created_at: new Date().toISOString(),
          });
          const existingEnroll = state.enrollments.find(
            (e) => e.course_id === course.id && e.student_id === id
          );
          if (!existingEnroll) {
            state.enrollments.push({
              course_id: course.id,
              student_id: id,
              instructor_id: state.user.id,
              notes: null,
              removed_at: null,
            });
          } else {
            existingEnroll.removed_at = null;
          }
        }
        return { data: stuList.length, error: null };
      }
      if (fn === "start_session_atomic") {
        const course = state.courses.get(String(args.p_course_id));
        if (!course || course.instructor_id !== state.user.id || course.archived_at !== null) {
          return { data: null, error: { message: "UNAUTHORIZED_COURSE" } };
        }
        const alreadyActive = Array.from(state.sessions.values()).some(
          (s) => s.instructor_id === state.user!.id && s.is_active
        );
        if (alreadyActive) {
          return { data: null, error: { message: "ACTIVE_SESSION_ALREADY_EXISTS" } };
        }
        if (state.simulateSecretInsertError) {
          return { data: null, error: { message: "SIMULATED_SECRET_WRITE_FAILURE" } };
        }
        const sessId = `30000000-0000-4000-8000-${String(state.sessions.size + 10).padStart(12, "0")}`;
        const openedAt = new Date().toISOString();
        const sessionRow = {
          id: sessId,
          course_id: course.id,
          instructor_id: state.user.id,
          is_active: true,
          opened_at: openedAt,
          closed_at: null,
        };
        state.sessions.set(sessId, sessionRow);
        state.secrets.set(sessId, {
          session_id: sessId,
          instructor_id: state.user.id,
          secret_key: "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP",
        });
        return {
          data: [
            {
              id: sessId,
              course_id: course.id,
              is_active: true,
              opened_at: openedAt,
            },
          ],
          error: null,
        };
      }
      if (fn === "close_session_atomic") {
        if (state.simulateCloseError) {
          return { data: null, error: { message: "SIMULATED_CLOSE_FAILURE" } };
        }
        const sess = state.sessions.get(String(args.p_session_id));
        if (!sess || sess.instructor_id !== state.user.id) {
          return { data: null, error: { message: "SESSION_NOT_OWNED" } };
        }
        if (!sess.is_active || sess.closed_at) {
          return { data: null, error: { message: "SESSION_ALREADY_CLOSED" } };
        }
        const nowIso = new Date().toISOString();
        sess.is_active = false;
        sess.closed_at = nowIso;
        return { data: [{ id: sess.id, closed_at: nowIso }], error: null };
      }
      if (fn === "instructor_record_manual_attendance") {
        const sess = state.sessions.get(String(args.p_session_id));
        if (!sess || sess.instructor_id !== state.user.id) {
          return { data: null, error: { message: "SESSION_NOT_OWNED" } };
        }
        if (!sess.is_active || sess.closed_at) {
          return { data: null, error: { message: "SESSION_CLOSED" } };
        }
        const stu = state.students.get(String(args.p_student_id));
        if (!stu || stu.instructor_id !== state.user.id) {
          return { data: null, error: { message: "STUDENT_NOT_OWNED" } };
        }
        if (!stu.is_active) {
          return { data: null, error: { message: "STUDENT_INACTIVE" } };
        }
        const enrolled = state.enrollments.some(
          (e) =>
            e.course_id === sess.course_id &&
            e.student_id === stu.id &&
            e.instructor_id === state.user!.id
        );
        if (!enrolled) {
          return { data: null, error: { message: "STUDENT_NOT_ENROLLED" } };
        }
        const dup = state.attendance.some(
          (a) => a.session_id === sess.id && a.student_id === stu.id
        );
        if (dup) {
          return { data: null, error: { message: "ALREADY_ATTENDED" } };
        }
        const reason = String(args.p_reason ?? "").trim();
        if (reason.length < 3) {
          return { data: null, error: { message: "INVALID_MANUAL_REASON" } };
        }
        const status = args.p_status === "absent" ? "absent" : "manual";
        const attId = `att-man-${state.attendance.length + 1}`;
        state.attendance.push({
          id: attId,
          session_id: sess.id,
          course_id: sess.course_id,
          student_id: stu.id,
          instructor_id: state.user.id,
          status,
          attendance_source: "manual",
          manual_reason: reason,
        });
        state.attendanceAuditLogs.push({
          attendance_id: attId,
          performed_by: state.user.id,
          reason,
          action: status === "absent" ? "MANUAL_MARK_ABSENT" : "MANUAL_MARK_PRESENT",
        });
        return {
          data: [
            {
              attendance_id: attId,
              session_id: sess.id,
              student_id: stu.id,
              status,
              attendance_source: "manual",
              recorded_at: new Date().toISOString(),
            },
          ],
          error: null,
        };
      }
      return { data: null, error: null };
    },
    from: (table: string) => {
      const filters: Array<[string, unknown]> = [];
      let op: "select" | "update" = "select";
      let payload: Record<string, unknown> = {};

      const resolve = (): Array<Record<string, unknown>> => {
        if (table === "instructors") {
          return Array.from(state.instructors.values()).filter((r) =>
            filters.every(([k, v]) => (r as Record<string, unknown>)[k] === v)
          );
        }
        if (table === "courses") {
          return Array.from(state.courses.values()).filter((r) =>
            filters.every(([k, v]) => (r as Record<string, unknown>)[k] === v)
          );
        }
        if (table === "course_enrollments") {
          return state.enrollments
            .filter((r) => filters.every(([k, v]) => (r as Record<string, unknown>)[k] === v))
            .map((e) => {
              const stu = state.students.get(e.student_id);
              return {
                ...e,
                students: stu
                  ? {
                      id: stu.id,
                      student_code: stu.student_code,
                      name: stu.name,
                      academic_year: stu.academic_year,
                      has_device_bound: stu.device_fingerprint !== null,
                      is_active: stu.is_active,
                      created_at: stu.created_at,
                    }
                  : null,
              };
            });
        }
        if (table === "sessions") {
          return Array.from(state.sessions.values()).filter((r) =>
            filters.every(([k, v]) => (r as Record<string, unknown>)[k] === v)
          );
        }
        return [];
      };

      const q: Record<string, unknown> = {
        select: () => q,
        update: (p: Record<string, unknown>) => {
          op = "update";
          payload = p;
          return q;
        },
        eq: (k: string, v: unknown) => {
          filters.push([k, v]);
          return q;
        },
        in: () => q,
        is: (k: string, v: unknown) => {
          filters.push([k, v]);
          return q;
        },
        order: () => q,
        maybeSingle: async () => ({ data: resolve()[0] ?? null, error: null }),
        single: async () => {
          if (table === "session_secrets" && state.simulateSecretReadError) {
            return { data: null, error: { message: "SIMULATED_SECRET_READ_ERR" } };
          }
          const rows = resolve();
          return { data: rows[0] ?? null, error: rows[0] ? null : { message: "NOT_FOUND" } };
        },
        then: (res: (v: unknown) => void) => {
          if (op === "update" && table === "course_enrollments") {
            const matches = resolve() as typeof state.enrollments;
            for (const m of matches) Object.assign(m, payload);
          }
          res({ data: resolve(), error: null });
        },
      };
      return q;
    },
  }),
}));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminSupabaseClient: () => ({
    auth: {
      admin: {
        listUsers: async () => ({
          data: {
            users: Array.from(state.instructors.values()).map((i) => ({
              id: i.id,
              email: i.email,
            })),
          },
          error: null,
        }),
      },
    },
    rpc: async (fn: string, args: Record<string, unknown>) => {
      if (fn === "platform_set_instructor_status") {
        const adminRow = state.platformAdmins.get(String(args.p_admin_user_id));
        if (!adminRow || !adminRow.is_active || adminRow.revoked_at !== null) {
          return { data: null, error: { message: "UNAUTHORIZED_PLATFORM_ADMIN" } };
        }
        const inst = state.instructors.get(String(args.p_instructor_id));
        if (!inst) return { data: null, error: { message: "INSTRUCTOR_NOT_FOUND" } };
        const nextStatus = args.p_status as "active" | "suspended";
        inst.account_status = nextStatus;
        inst.suspended_at = nextStatus === "suspended" ? new Date().toISOString() : null;
        inst.suspended_reason =
          nextStatus === "suspended" ? String(args.p_reason ?? "") : null;

        if (nextStatus === "suspended") {
          for (const s of state.sessions.values()) {
            if (s.instructor_id === inst.id) s.is_active = false;
          }
        }
        state.auditLogs.push({
          id: `log-${state.auditLogs.length + 1}`,
          admin_user_id: String(args.p_admin_user_id),
          target_instructor_id: inst.id,
          action:
            nextStatus === "suspended" ? "SUSPEND_INSTRUCTOR" : "REACTIVATE_INSTRUCTOR",
          reason: args.p_reason ? String(args.p_reason) : null,
          created_at: new Date().toISOString(),
        });
        return { data: null, error: null };
      }
      return { data: null, error: null };
    },
    from: (table: string) => {
      const filters: Array<[string, unknown]> = [];
      const resolve = () => {
        if (table === "platform_admins") {
          return Array.from(state.platformAdmins.values()).filter((r) =>
            filters.every(([k, v]) => (r as Record<string, unknown>)[k] === v)
          );
        }
        if (table === "instructors") {
          return Array.from(state.instructors.values()).filter((r) =>
            filters.every(([k, v]) => (r as Record<string, unknown>)[k] === v)
          );
        }
        if (table === "courses") {
          return Array.from(state.courses.values()).filter((r) =>
            filters.every(([k, v]) => (r as Record<string, unknown>)[k] === v)
          );
        }
        if (table === "sessions") {
          return Array.from(state.sessions.values()).filter((r) =>
            filters.every(([k, v]) => (r as Record<string, unknown>)[k] === v)
          );
        }
        if (table === "session_secrets") {
          return Array.from(state.secrets.values()).filter((r) =>
            filters.every(([k, v]) => (r as Record<string, unknown>)[k] === v)
          );
        }
        if (table === "platform_audit_logs") {
          return state.auditLogs;
        }
        return [];
      };

      const q: Record<string, unknown> = {
        select: () => q,
        eq: (k: string, v: unknown) => {
          filters.push([k, v]);
          return q;
        },
        is: (k: string, v: unknown) => {
          filters.push([k, v]);
          return q;
        },
        order: () => q,
        limit: () => q,
        single: async () => {
          if (table === "session_secrets" && state.simulateSecretReadError) {
            return { data: null, error: { message: "SIMULATED_SECRET_READ_ERR" } };
          }
          const rows = resolve();
          return { data: rows[0] ?? null, error: rows[0] ? null : { message: "NOT_FOUND" } };
        },
        maybeSingle: async () => ({ data: resolve()[0] ?? null, error: null }),
        then: (res: (v: unknown) => void) => res({ data: resolve(), error: null }),
      };
      return q;
    },
  }),
}));

describe("Auth Guards, Model A Isolation & Platform Owner Actions", () => {
  beforeEach(() => {
    state.user = null;
    state.platformAdmins.clear();
    state.instructors.clear();
    state.courses.clear();
    state.students.clear();
    state.enrollments.length = 0;
    state.sessions.clear();
    state.secrets.clear();
    state.attendance.length = 0;
    state.attendanceAuditLogs.length = 0;
    state.simulateSecretInsertError = false;
    state.simulateSecretReadError = false;
    state.simulateCloseError = false;
    state.auditLogs.length = 0;

    state.instructors.set(INST_A, {
      id: INST_A,
      name: "Dr A",
      email: "a@uni.local",
      account_status: "active",
      suspended_at: null,
      suspended_reason: null,
      created_at: new Date().toISOString(),
    });
    state.instructors.set(INST_B, {
      id: INST_B,
      name: "Dr B",
      email: "b@uni.local",
      account_status: "active",
      suspended_at: null,
      suspended_reason: null,
      created_at: new Date().toISOString(),
    });
    state.instructors.set(OWNER_C, {
      id: OWNER_C,
      name: "Platform Owner",
      email: "owner@uni.local",
      account_status: "active",
      suspended_at: null,
      suspended_reason: null,
      created_at: new Date().toISOString(),
    });
    state.platformAdmins.set(OWNER_C, {
      user_id: OWNER_C,
      is_active: true,
      revoked_at: null,
    });
    state.courses.set(COURSE_A, {
      id: COURSE_A,
      instructor_id: INST_A,
      title: "Course A",
      archived_at: null,
    });
    state.courses.set(COURSE_B, {
      id: COURSE_B,
      instructor_id: INST_B,
      title: "Course B",
      archived_at: null,
    });
    state.sessions.set("30000000-0000-4000-8000-000000000002", {
      id: "30000000-0000-4000-8000-000000000002",
      course_id: COURSE_B,
      instructor_id: INST_B,
      is_active: true,
    });
  });

  it("enforces active instructor auth and blocks suspended accounts", async () => {
    const { requireActiveInstructor } = await import("@/lib/auth");

    expect((await requireActiveInstructor()).ok).toBe(false);

    state.instructors.get(INST_A)!.account_status = "suspended";
    state.user = { id: INST_A, email: "a@uni.local" };
    const susp = await requireActiveInstructor();
    expect(susp.ok).toBe(false);

    state.instructors.get(INST_A)!.account_status = "active";
    const active = await requireActiveInstructor();
    expect(active.ok).toBe(true);
  });

  it("maintains strict Model A student isolation across instructors with identical student_code", async () => {
    const { uploadStudentsAction, resetFingerprintAction } = await import(
      "@/app/admin/students/actions"
    );

    state.user = { id: INST_A, email: "a@uni.local" };
    const upA = await uploadStudentsAction(
      COURSE_A,
      [{ student_code: "2025001", name: "Student A" }],
      [{ student_code: "2025001", serial_number: "1", section_group: "A" }]
    );
    expect(upA.success).toBe(true);

    // Invalid missing enrollment payload rejects cleanly
    const badUp = await uploadStudentsAction(
      COURSE_A,
      [{ student_code: "2025002", name: "Bad Upload" }],
      undefined as unknown as Array<{ student_code: string }>
    );
    expect(badUp.error).toBeTruthy();

    // Instructor B uploads identical student_code into B's workspace independently
    state.user = { id: INST_B, email: "b@uni.local" };
    const upB = await uploadStudentsAction(
      COURSE_B,
      [{ student_code: "2025001", name: "Student B" }],
      [{ student_code: "2025001", serial_number: "1", section_group: "B" }]
    );
    expect(upB.success).toBe(true);
    expect(state.students.size).toBe(2);

    // Instructor B cannot reset Instructor A's student fingerprint
    const stuA = Array.from(state.students.values()).find((s) => s.instructor_id === INST_A)!;
    const crossReset = await resetFingerprintAction(stuA.id);
    expect(crossReset.error).toBeTruthy();
  });

  it("restricts Platform Owner management exclusively to verified platform_admins", async () => {
    const {
      listPlatformInstructorsAction,
      setPlatformInstructorStatusAction,
    } = await import("@/app/admin/platform/actions");

    // Regular instructor A is rejected
    state.user = { id: INST_A, email: "a@uni.local" };
    const deniedList = await listPlatformInstructorsAction();
    expect(deniedList.ok).toBe(false);
    const deniedSuspend = await setPlatformInstructorStatusAction(
      INST_B,
      "suspended",
      "unauthorized try"
    );
    expect("error" in deniedSuspend).toBe(true);

    // Platform Owner C loads instructors & cannot self-suspend or suspend without reason
    state.user = { id: OWNER_C, email: "owner@uni.local" };
    const listOk = await listPlatformInstructorsAction();
    expect(listOk.ok).toBe(true);
    if (listOk.ok) {
      expect(listOk.instructors).toHaveLength(3);
    }

    const selfSuspend = await setPlatformInstructorStatusAction(
      OWNER_C,
      "suspended",
      "self test"
    );
    expect("error" in selfSuspend).toBe(true);

    const noReasonSuspend = await setPlatformInstructorStatusAction(
      INST_B,
      "suspended",
      "no"
    );
    expect("error" in noReasonSuspend).toBe(true);

    // Platform Owner suspends Instructor B -> closes active session + logs audit entry
    const suspendOk = await setPlatformInstructorStatusAction(
      INST_B,
      "suspended",
      "violation verified"
    );
    expect("success" in suspendOk && suspendOk.success).toBe(true);
    expect(state.instructors.get(INST_B)?.account_status).toBe("suspended");
    expect(state.sessions.get("30000000-0000-4000-8000-000000000002")?.is_active).toBe(
      false
    );
    expect(state.auditLogs).toHaveLength(1);
    expect(state.auditLogs[0].action).toBe("SUSPEND_INSTRUCTOR");

    // Reactivate Instructor B -> logs audit entry without reopening old session
    const reactivateOk = await setPlatformInstructorStatusAction(
      INST_B,
      "active",
      "resolved"
    );
    expect("success" in reactivateOk && reactivateOk.success).toBe(true);
    expect(state.instructors.get(INST_B)?.account_status).toBe("active");
    expect(state.sessions.get("30000000-0000-4000-8000-000000000002")?.is_active).toBe(
      false
    );
    expect(state.auditLogs).toHaveLength(2);
    expect(state.auditLogs[1].action).toBe("REACTIVATE_INSTRUCTOR");
  });

  it("enforces atomic session lifecycle, single active session, and audited manual attendance without raw fingerprint exposure", async () => {
    const {
      closeSessionAction,
      recordManualAttendanceAction,
      startSessionAction,
    } = await import("@/app/admin/attendance/actions");
    const { fetchStudentsData, uploadStudentsAction } = await import(
      "@/app/admin/students/actions"
    );

    // Prepare enrolled student for A with sensitive raw device hash
    state.user = { id: INST_A, email: "a@uni.local" };
    await uploadStudentsAction(
      COURSE_A,
      [{ student_code: "2025999", name: "Manual Test Student" }],
      [{ student_code: "2025999", serial_number: "9", section_group: "M1" }]
    );
    const stuA = Array.from(state.students.values()).find((s) => s.instructor_id === INST_A)!;
    stuA.device_fingerprint = "sensitive-raw-hmac-hash-must-never-leak";

    // fetchStudentsData exposes boolean has_device_bound ONLY (zero raw device_fingerprint)
    const studentsResp = await fetchStudentsData();
    expect(studentsResp.students).toHaveLength(1);
    expect(studentsResp.students[0].has_device_bound).toBe(true);
    expect("device_fingerprint" in studentsResp.students[0]).toBe(false);
    expect(JSON.stringify(studentsResp)).not.toContain("sensitive-raw-hmac-hash");

    // 1. Active instructor + own course succeeds and returns OTP/QR without secret_key
    const started = await startSessionAction(COURSE_A);
    expect(started.error).toBeUndefined();
    expect(started.session?.course_id).toBe(COURSE_A);
    expect(started.otp).toMatch(/^\d{4}$/);
    expect(started.qrToken).toMatch(/^\d+\.[0-9a-f]{16}$/i);
    expect(JSON.stringify(started)).not.toContain("JBSWY3DPEHPK3PXP");

    // 2. Starting second active session while first is open MUST fail cleanly
    const countWhileOpen = state.sessions.size;
    const secondStart = await startSessionAction(COURSE_A);
    expect(secondStart.error).toContain("جلسة حضور نشطة");
    expect(state.sessions.size).toBe(countWhileOpen);

    // 3. Cross-instructor course denied without creating any session
    const crossCourse = await startSessionAction(COURSE_B);
    expect(crossCourse.error).toBeTruthy();
    expect(state.sessions.size).toBe(countWhileOpen);

    // 4. Manual attendance fallback succeeds with reason + audit log, rejects duplicate & short reason
    const badReason = await recordManualAttendanceAction(started.session!.id, stuA.id, "no");
    expect(badReason.error).toBeTruthy();

    const manualOk = await recordManualAttendanceAction(
      started.session!.id,
      stuA.id,
      "تعذر المسح من هاتف الطالب"
    );
    expect(manualOk.success).toBe(true);
    expect(state.attendance).toHaveLength(1);
    expect(state.attendance[0].attendance_source).toBe("manual");
    expect(state.attendanceAuditLogs).toHaveLength(1);

    const manualDup = await recordManualAttendanceAction(
      started.session!.id,
      stuA.id,
      "محاولة تكرار"
    );
    expect(manualDup.error).toContain("مسبقاً");

    // Cross-instructor cannot mark Instructor A's session manually
    state.user = { id: INST_B, email: "b@uni.local" };
    const crossManual = await recordManualAttendanceAction(
      started.session!.id,
      stuA.id,
      "تجاوز غير مصرح"
    );
    expect(crossManual.error).toBeTruthy();

    // 5. Close session via close_session_atomic; closed session cannot be closed again or accept manual marks
    state.user = { id: INST_A, email: "a@uni.local" };
    const closed = await closeSessionAction(started.session!.id);
    expect(closed.success).toBe(true);
    const reclose = await closeSessionAction(started.session!.id);
    expect(reclose.error).toContain("مغلقة");

    // 6. Suspended instructor denied cleanly
    state.instructors.get(INST_A)!.account_status = "suspended";
    const suspendedStart = await startSessionAction(COURSE_A);
    expect(suspendedStart.error).toBeTruthy();

    // 7. Atomic failure after closing old session leaves zero partial sessions
    state.instructors.get(INST_A)!.account_status = "active";
    state.simulateSecretInsertError = true;
    const atomicFail = await startSessionAction(COURSE_A);
    expect(atomicFail.error).toBeTruthy();
    expect(state.sessions.size).toBe(countWhileOpen);

    // 8. If start_session_atomic succeeds but token derivation fails, close_session_atomic closes the orphan session safely
    state.simulateSecretInsertError = false;
    state.simulateSecretReadError = true;
    const tokenFailClosed = await startSessionAction(COURSE_A);
    expect(tokenFailClosed.error).toContain("تم إغلاقها بأمان");
    const activeAfterCleanup = Array.from(state.sessions.values()).filter(
      (s) => s.instructor_id === INST_A && s.is_active
    );
    expect(activeAfterCleanup).toHaveLength(0);

    // 9. If cleanup close_session_atomic also fails, clear manual warning is returned without leaking secrets
    state.simulateCloseError = true;
    const tokenAndCloseFail = await startSessionAction(COURSE_A);
    expect(tokenAndCloseFail.error).toContain("تعذر إغلاق الجلسة تلقائياً");
    expect(JSON.stringify(tokenAndCloseFail)).not.toContain("JBSWY3DPEHPK3PXP");
  });
});
