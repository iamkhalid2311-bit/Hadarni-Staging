import { beforeEach, describe, expect, it, vi } from "vitest";
import { sanitizeSpreadsheetCell } from "@/lib/utils";
import { generateQrToken, generateSecret, generateTOTP, getCurrentTimeStep } from "@/lib/totp";

process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-key";
process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-secret-for-tests";
process.env.ATTENDANCE_HMAC_SECRET = "hmac-test-secret-key-64-chars";
process.env.TRUSTED_PROXY_HOPS = "1";

const INST_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const INST_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const OWNER_C = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

const COURSE_A1 = "10000000-0000-4000-8000-000000000001";
const COURSE_A2 = "10000000-0000-4000-8000-000000000002";
const COURSE_A3_EMPTY = "10000000-0000-4000-8000-000000000003";
const COURSE_B1 = "10000000-0000-4000-8000-000000000004";

const STU_1 = "20000000-0000-4000-8000-000000000001";
const STU_2 = "20000000-0000-4000-8000-000000000002";

const SESS_ACTIVE = "30000000-0000-4000-8000-000000000001";
const SESS_ENDED = "30000000-0000-4000-8000-000000000002";
const SESS_EXPIRED = "30000000-0000-4000-8000-000000000003";
const SESS_B = "30000000-0000-4000-8000-000000000004";

const cookieJar = new Map<string, string>();

const db = {
  user: null as { id: string; email: string } | null,
  platformAdmins: new Map<string, { user_id: string; is_active: boolean; revoked_at: string | null }>(),
  instructors: new Map<string, { id: string; name: string; account_status: "active" | "suspended"; suspended_at: string | null; suspended_reason: string | null; created_at: string }>(),
  courses: new Map<string, { id: string; instructor_id: string; title: string; code: string | null; archived_at: string | null; created_at: string }>(),
  students: new Map<string, { id: string; instructor_id: string; student_code: string; name: string; academic_year: string | null; has_device_bound: boolean; device_fingerprint: string | null; is_active: boolean; created_at: string }>(),
  enrollments: new Array<{ course_id: string; student_id: string; instructor_id: string; serial_number: string | null; section_group: string | null; notes: string | null; enrolled_at: string; removed_at: string | null }>(),
  sessions: new Map<string, { id: string; course_id: string; instructor_id: string; is_active: boolean; opened_at: string; closed_at: string | null }>(),
  secrets: new Map<string, { session_id: string; instructor_id: string; secret_key: string }>(),
  attendance: new Array<{ id: string; session_id: string; course_id: string; student_id: string; instructor_id: string; status: string; attendance_source?: string; manual_reason?: string | null }>(),
  challenges: new Map<string, { id: string; session_id: string; student_id: string; instructor_id: string; time_step: number; qr_step: number; qr_token_hash: string; expires_at: string; used_at: string | null; finalized_at: string | null }>(),
  auditLogs: new Array<{ id: string; admin_user_id: string; target_instructor_id: string; action: string; reason: string | null; created_at: string }>(),
};

vi.mock("next/cache", () => ({
  revalidatePath: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  redirect: vi.fn((path: string) => {
    throw new Error(`REDIRECT:${path}`);
  }),
}));

vi.mock("next/headers", () => ({
  headers: async () => ({
    get: (name: string) => (name === "x-forwarded-for" ? "198.51.100.42" : null),
  }),
  cookies: async () => ({
    get: (name: string) => {
      const val = cookieJar.get(name);
      return val !== undefined ? { value: val } : undefined;
    },
    set: (name: string, val: string) => {
      cookieJar.set(name, val);
    },
    getAll: () => [],
  }),
}));

function makeQueryClient(isAdmin: boolean) {
  return {
    auth: {
      getUser: async () => ({ data: { user: db.user }, error: null }),
      signInWithPassword: async ({ email }: { email: string; password: string }) => {
        if (email === "owner@uni.local") {
          return {
            data: { user: { id: OWNER_C, email }, session: { access_token: "tok" } },
            error: null,
          };
        }
        if (email === "a@uni.local") {
          return {
            data: { user: { id: INST_A, email }, session: { access_token: "tok" } },
            error: null,
          };
        }
        if (email === "unknown@uni.local") {
          return {
            data: {
              user: { id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd", email },
              session: { access_token: "tok" },
            },
            error: null,
          };
        }
        return { data: { user: null, session: null }, error: { message: "Invalid" } };
      },
      signOut: async () => {
        db.user = null;
        return { error: null };
      },
      admin: {
        listUsers: async () => ({
          data: {
            users: Array.from(db.instructors.values()).map((i) => ({
              id: i.id,
              email: `${i.name.toLowerCase().replace(/\s+/g, "")}@uni.local`,
            })),
          },
        }),
      },
    },
    rpc: async (fn: string, args: Record<string, unknown>) => {
      if (fn === "check_and_increment_rate_limit") {
        return { data: true, error: null };
      }
      if (fn === "mark_attendance_challenge_in_flight") {
        return { data: true, error: null };
      }
      if (fn === "issue_student_session_authorization_atomic") {
        return { data: "80000000-0000-4000-8000-000000000001", error: null };
      }
      if (fn === "verify_student_session_authorization_atomic") {
        return { data: [{ status: "NOT_FOUND" }], error: null };
      }
      if (fn === "revoke_student_session_authorization_atomic") {
        return { data: 1, error: null };
      }
      if (fn === "get_or_create_attendance_challenge_atomic") {
        const sess = db.sessions.get(String(args.p_session_id));
        const enrolled =
          sess &&
          db.enrollments.some(
            (e) =>
              e.course_id === sess.course_id &&
              e.student_id === String(args.p_student_id) &&
              e.instructor_id === String(args.p_instructor_id) &&
              e.removed_at === null
          );
        if (!enrolled) {
          return { data: null, error: { message: "NOT_ENROLLED" } };
        }
        const id = `70000000-0000-4000-8000-${String(db.challenges.size + 1).padStart(12, "0")}`;
        db.challenges.set(id, {
          id,
          session_id: String(args.p_session_id),
          student_id: String(args.p_student_id),
          instructor_id: String(args.p_instructor_id),
          time_step: Number(args.p_time_step),
          qr_step: Number(args.p_qr_step),
          qr_token_hash: String(args.p_qr_token_hash),
          expires_at: String(args.p_expires_at),
          used_at: null,
          finalized_at: null,
        });
        return {
          data: [
            {
              challenge_id: id,
              time_step: Number(args.p_time_step),
              expires_at: String(args.p_expires_at),
              reused: false,
              conflict: false,
            },
          ],
          error: null,
        };
      }
      if (fn === "create_attendance_challenge_atomic") {
        const sess = db.sessions.get(String(args.p_session_id));
        const enrolled =
          sess &&
          db.enrollments.some(
            (e) =>
              e.course_id === sess.course_id &&
              e.student_id === String(args.p_student_id) &&
              e.instructor_id === String(args.p_instructor_id) &&
              e.removed_at === null
          );
        if (!enrolled) {
          return { data: null, error: { message: "NOT_ENROLLED" } };
        }
        const id = `70000000-0000-4000-8000-${String(db.challenges.size + 1).padStart(12, "0")}`;
        db.challenges.set(id, {
          id,
          session_id: String(args.p_session_id),
          student_id: String(args.p_student_id),
          instructor_id: String(args.p_instructor_id),
          time_step: Number(args.p_time_step),
          qr_step: Number(args.p_qr_step),
          qr_token_hash: String(args.p_qr_token_hash),
          expires_at: String(args.p_expires_at),
          used_at: null,
          finalized_at: null,
        });
        return { data: id, error: null };
      }
      if (fn === "consume_attendance_challenge") {
        const ch = db.challenges.get(String(args.p_challenge_id));
        if (!ch || ch.used_at !== null) return { data: [], error: null };
        ch.used_at = new Date().toISOString();
        return { data: [{ time_step: ch.time_step, qr_step: ch.qr_step, expires_at: ch.expires_at }], error: null };
      }
      if (fn === "finalize_student_attendance_atomic") {
        const sess = db.sessions.get(String(args.p_session_id));
        if (!sess || !sess.is_active) return { data: "SESSION_CLOSED", error: null };
        const stu = db.students.get(String(args.p_student_id));
        if (!stu || !stu.is_active) return { data: "STUDENT_INACTIVE", error: null };
        const enrolled = db.enrollments.some(
          (e) =>
            e.course_id === sess.course_id &&
            e.student_id === stu.id &&
            e.instructor_id === sess.instructor_id &&
            e.removed_at === null
        );
        if (!enrolled) return { data: "NOT_ENROLLED", error: null };
        const ch = db.challenges.get(String(args.p_challenge_id));
        if (ch) ch.finalized_at = new Date().toISOString();
        db.attendance.push({
          id: `att-${db.attendance.length + 1}`,
          session_id: sess.id,
          course_id: sess.course_id,
          student_id: stu.id,
          instructor_id: sess.instructor_id,
          status: "present",
        });
        return { data: "RECORDED", error: null };
      }
      if (fn === "instructor_record_manual_attendance") {
        const sess = db.sessions.get(String(args.p_session_id));
        if (!sess) {
          return { data: null, error: { message: "SESSION_NOT_OWNED" } };
        }
        const course = db.courses.get(sess.course_id);
        if (!course) {
          return { data: null, error: { message: "UNAUTHORIZED_COURSE" } };
        }
        if (course.archived_at !== null) {
          return { data: null, error: { message: "COURSE_ARCHIVED" } };
        }
        if (!sess.is_active) {
          return { data: null, error: { message: "SESSION_CLOSED" } };
        }
        const enrolled = db.enrollments.some(
          (e) =>
            e.course_id === sess.course_id &&
            e.student_id === String(args.p_student_id) &&
            e.instructor_id === sess.instructor_id &&
            e.removed_at === null
        );
        if (!enrolled) {
          return { data: null, error: { message: "STUDENT_NOT_ENROLLED" } };
        }
        const attId = `att-${db.attendance.length + 1}`;
        db.attendance.push({
          id: attId,
          session_id: sess.id,
          course_id: sess.course_id,
          student_id: String(args.p_student_id),
          instructor_id: sess.instructor_id,
          status: String(args.p_status ?? "manual"),
          attendance_source: "manual",
          manual_reason: String(args.p_reason ?? ""),
        });
        return { data: attId, error: null };
      }
      if (fn === "enroll_course_students_model_a") {
        const courseId = String(args.p_course_id);
        const course = db.courses.get(courseId);
        if (!course || !db.user || course.instructor_id !== db.user.id) {
          return { data: null, error: { message: "UNAUTHORIZED_COURSE" } };
        }
        const stuList = args.p_students as Array<{
          student_code: string;
          name: string;
          academic_year: string | null;
        }>;
        const enrList = args.p_enrollments as Array<{
          student_code: string;
          serial_number: string | null;
          section_group: string | null;
        }>;
        for (const s of stuList) {
          const enr = enrList.find((e) => e.student_code === s.student_code);
          let stu = Array.from(db.students.values()).find(
            (st) => st.instructor_id === course.instructor_id && st.student_code === s.student_code
          );
          if (!stu) {
            const newId = `20000000-0000-4000-8000-${String(db.students.size + 1).padStart(12, "0")}`;
            stu = {
              id: newId,
              instructor_id: course.instructor_id,
              student_code: s.student_code,
              name: s.name,
              academic_year: s.academic_year,
              has_device_bound: false,
              device_fingerprint: null,
              is_active: true,
              created_at: new Date().toISOString(),
            };
            db.students.set(newId, stu);
          } else {
            stu.name = s.name;
            stu.academic_year = s.academic_year;
          }
          const existing = db.enrollments.find(
            (e) => e.course_id === courseId && e.student_id === stu!.id
          );
          if (existing) {
            existing.serial_number = enr?.serial_number ?? existing.serial_number;
            existing.section_group = enr?.section_group ?? existing.section_group;
            existing.removed_at = null;
          } else {
            db.enrollments.push({
              course_id: courseId,
              student_id: stu.id,
              instructor_id: course.instructor_id,
              serial_number: enr?.serial_number ?? null,
              section_group: enr?.section_group ?? null,
              notes: null,
              enrolled_at: new Date().toISOString(),
              removed_at: null,
            });
          }
        }
        return { data: stuList.length, error: null };
      }
      if (fn === "instructor_remove_course_enrollment") {
        if (isAdmin || !db.user) {
          return { data: null, error: { message: "UNAUTHORIZED_INSTRUCTOR" } };
        }
        const inst = db.instructors.get(db.user.id);
        if (!inst) return { data: null, error: { message: "UNAUTHORIZED_INSTRUCTOR" } };
        if (inst.account_status !== "active") {
          return { data: null, error: { message: "INSTRUCTOR_SUSPENDED" } };
        }
        const course = db.courses.get(String(args.p_course_id));
        if (!course || course.instructor_id !== db.user.id) {
          return { data: null, error: { message: "UNAUTHORIZED_COURSE" } };
        }
        if (course.archived_at !== null) {
          return { data: null, error: { message: "COURSE_ARCHIVED" } };
        }
        const stu = db.students.get(String(args.p_student_id));
        if (!stu || stu.instructor_id !== db.user.id) {
          return { data: null, error: { message: "STUDENT_NOT_OWNED" } };
        }
        const idx = db.enrollments.findIndex(
          (e) =>
            e.course_id === course.id &&
            e.student_id === stu.id &&
            e.instructor_id === db.user!.id
        );
        if (idx === -1) {
          return { data: null, error: { message: "ENROLLMENT_NOT_FOUND" } };
        }
        if (db.enrollments[idx].removed_at !== null) {
          return { data: null, error: { message: "ENROLLMENT_ALREADY_REMOVED" } };
        }
        const hasAtt = db.attendance.some(
          (a) =>
            a.course_id === course.id &&
            a.student_id === stu.id &&
            a.instructor_id === db.user!.id
        );
        if (hasAtt) {
          db.enrollments[idx].removed_at = new Date().toISOString();
          return { data: true, error: null };
        }
        db.enrollments.splice(idx, 1);
        return { data: false, error: null };
      }
      if (fn === "instructor_reactivate_course_enrollment") {
        if (isAdmin || !db.user) {
          return { data: null, error: { message: "UNAUTHORIZED_INSTRUCTOR" } };
        }
        const inst = db.instructors.get(db.user.id);
        if (!inst) return { data: null, error: { message: "UNAUTHORIZED_INSTRUCTOR" } };
        if (inst.account_status !== "active") {
          return { data: null, error: { message: "INSTRUCTOR_SUSPENDED" } };
        }
        const course = db.courses.get(String(args.p_course_id));
        if (!course || course.instructor_id !== db.user.id) {
          return { data: null, error: { message: "UNAUTHORIZED_COURSE" } };
        }
        if (course.archived_at !== null) {
          return { data: null, error: { message: "COURSE_ARCHIVED" } };
        }
        const stu = db.students.get(String(args.p_student_id));
        if (!stu || stu.instructor_id !== db.user.id) {
          return { data: null, error: { message: "STUDENT_NOT_OWNED" } };
        }
        const enrollment = db.enrollments.find(
          (e) =>
            e.course_id === course.id &&
            e.student_id === stu.id &&
            e.instructor_id === db.user!.id
        );
        if (!enrollment) {
          return { data: null, error: { message: "ENROLLMENT_NOT_FOUND" } };
        }
        if (enrollment.removed_at === null) {
          return { data: null, error: { message: "ENROLLMENT_ALREADY_ACTIVE" } };
        }
        enrollment.removed_at = null;
        return { data: null, error: null };
      }
      return { data: null, error: null };
    },
    from: (table: string) => {
      const filters: Array<{ op: "eq" | "is" | "in" | "not"; col: string; val: unknown }> = [];
      let opType: "select" | "update" | "delete" = "select";
      let payload: Record<string, unknown> = {};
      let countOnly = false;
      let limitVal: number | null = null;

      const matchRow = (row: Record<string, unknown>) =>
        filters.every((f) => {
          const val = row[f.col];
          if (f.op === "eq") return val === f.val;
          if (f.op === "is") return val === f.val;
          if (f.op === "in") return Array.isArray(f.val) && f.val.includes(val);
          if (f.op === "not" && f.val === null) return val !== null && val !== undefined;
          return true;
        });

      const resolveBaseRows = (): Array<Record<string, unknown>> => {
        if (table === "platform_admins") {
          return Array.from(db.platformAdmins.values());
        }
        if (table === "instructors") {
          return Array.from(db.instructors.values());
        }
        if (table === "courses") {
          return Array.from(db.courses.values()).map((c) => ({
            ...c,
            course_enrollments: [
              {
                count: db.enrollments.filter((e) => e.course_id === c.id && e.removed_at === null)
                  .length,
              },
            ],
            sessions: Array.from(db.sessions.values()).filter((s) => s.course_id === c.id),
          }));
        }
        if (table === "students") {
          return Array.from(db.students.values());
        }
        if (table === "course_enrollments") {
          return db.enrollments.map((e) => ({
            ...e,
            students: db.students.get(e.student_id) ?? null,
          }));
        }
        if (table === "sessions") {
          // NOTE: Intentionally mirrors real DB schema: sessions -> courses FK exists,
          // while sessions -> instructors direct FK does NOT exist!
          return Array.from(db.sessions.values()).map((s) => ({
            ...s,
            courses: db.courses.get(s.course_id) ?? null,
            attendance: [{ count: db.attendance.filter((a) => a.session_id === s.id).length }],
          }));
        }
        if (table === "session_secrets") {
          return Array.from(db.secrets.values());
        }
        if (table === "attendance") {
          return db.attendance;
        }
        if (table === "attendance_challenges") {
          return Array.from(db.challenges.values());
        }
        if (table === "attendance_attempts") {
          return [];
        }
        if (table === "platform_audit_logs") {
          return db.auditLogs;
        }
        return [];
      };

      const executeMutation = (): { rows: Array<Record<string, unknown>>; error: { code?: string; message: string } | null } => {
        if (opType === "update") {
          if (table === "courses") {
            const matched: Array<Record<string, unknown>> = [];
            for (const c of db.courses.values()) {
              if (matchRow(c as unknown as Record<string, unknown>)) {
                Object.assign(c, payload);
                matched.push(c as unknown as Record<string, unknown>);
              }
            }
            return { rows: matched, error: null };
          }
          if (table === "students") {
            const matched: Array<Record<string, unknown>> = [];
            for (const s of db.students.values()) {
              if (matchRow(s as unknown as Record<string, unknown>)) {
                if (
                  typeof payload.student_code === "string" &&
                  Array.from(db.students.values()).some(
                    (other) =>
                      other.id !== s.id &&
                      other.instructor_id === s.instructor_id &&
                      other.student_code === payload.student_code
                  )
                ) {
                  return { rows: [], error: { code: "23505", message: "duplicate key" } };
                }
                Object.assign(s, payload);
                matched.push(s as unknown as Record<string, unknown>);
              }
            }
            return { rows: matched, error: null };
          }
          if (table === "course_enrollments") {
            if (!isAdmin && "removed_at" in payload) {
              return {
                rows: [],
                error: {
                  code: "42501",
                  message: "permission denied for column removed_at of relation course_enrollments",
                },
              };
            }
            const matched: Array<Record<string, unknown>> = [];
            for (const e of db.enrollments) {
              if (matchRow(e as unknown as Record<string, unknown>)) {
                Object.assign(e, payload);
                matched.push(e as unknown as Record<string, unknown>);
              }
            }
            return { rows: matched, error: null };
          }
        }

        if (opType === "delete") {
          if (table === "courses") {
            const deleted: Array<Record<string, unknown>> = [];
            for (const [id, c] of db.courses.entries()) {
              if (matchRow(c as unknown as Record<string, unknown>)) {
                db.courses.delete(id);
                deleted.push(c as unknown as Record<string, unknown>);
              }
            }
            return { rows: deleted, error: null };
          }
          if (table === "course_enrollments") {
            const remaining = [];
            const deleted: Array<Record<string, unknown>> = [];
            for (const e of db.enrollments) {
              if (matchRow(e as unknown as Record<string, unknown>)) {
                deleted.push(e as unknown as Record<string, unknown>);
              } else {
                remaining.push(e);
              }
            }
            db.enrollments.length = 0;
            db.enrollments.push(...remaining);
            return { rows: deleted, error: null };
          }
        }

        return { rows: resolveBaseRows().filter(matchRow), error: null };
      };

      const builder: Record<string, unknown> = {
        select: (cols?: string, opts?: { count?: string; head?: boolean }) => {
          if (typeof cols === "string" && cols.includes("instructors!inner")) {
            throw new Error("PGRST200: direct join sessions->instructors does not exist");
          }
          if (opts?.head) countOnly = true;
          return builder;
        },
        update: (p: Record<string, unknown>) => {
          opType = "update";
          payload = p;
          return builder;
        },
        delete: () => {
          opType = "delete";
          return builder;
        },
        eq: (col: string, val: unknown) => {
          filters.push({ op: "eq", col, val });
          return builder;
        },
        is: (col: string, val: unknown) => {
          filters.push({ op: "is", col, val });
          return builder;
        },
        in: (col: string, val: unknown[]) => {
          filters.push({ op: "in", col, val });
          return builder;
        },
        not: (col: string, _op: string, val: unknown) => {
          filters.push({ op: "not", col, val });
          return builder;
        },
        order: () => builder,
        limit: (n: number) => {
          limitVal = n;
          return builder;
        },
        single: async () => {
          const res = executeMutation();
          if (res.error) return { data: null, error: res.error };
          return {
            data: res.rows[0] ?? null,
            error: res.rows[0] ? null : { message: "NOT_FOUND" },
          };
        },
        maybeSingle: async () => {
          const res = executeMutation();
          if (res.error) return { data: null, error: res.error };
          return { data: res.rows[0] ?? null, error: null };
        },
        then: (resolve: (v: unknown) => void) => {
          if (isAdmin && table === "instructors" && filters.length === 0) {
            // allow platform read
          }
          const res = executeMutation();
          if (countOnly) {
            resolve({ data: null, count: res.rows.length, error: res.error });
          } else {
            const sliced =
              limitVal !== null && opType === "select" ? res.rows.slice(0, limitVal) : res.rows;
            resolve({ data: sliced, count: res.rows.length, error: res.error });
          }
        },
      };
      return builder;
    },
  };
}

vi.mock("@/lib/supabase/server", () => ({
  createServerSupabaseClient: async () => makeQueryClient(false),
}));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminSupabaseClient: () => makeQueryClient(true),
}));

describe("Hadarni Phase 3 Regression Suite", () => {
  beforeEach(() => {
    cookieJar.clear();
    db.user = null;
    db.platformAdmins.clear();
    db.instructors.clear();
    db.courses.clear();
    db.students.clear();
    db.enrollments.length = 0;
    db.sessions.clear();
    db.secrets.clear();
    db.attendance.length = 0;
    db.challenges.clear();
    db.auditLogs.length = 0;

    const now = new Date().toISOString();
    db.instructors.set(INST_A, {
      id: INST_A,
      name: "Dr A",
      account_status: "active",
      suspended_at: null,
      suspended_reason: null,
      created_at: now,
    });
    db.instructors.set(INST_B, {
      id: INST_B,
      name: "Dr B",
      account_status: "active",
      suspended_at: null,
      suspended_reason: null,
      created_at: now,
    });
    db.platformAdmins.set(OWNER_C, {
      user_id: OWNER_C,
      is_active: true,
      revoked_at: null,
    });

    db.courses.set(COURSE_A1, {
      id: COURSE_A1,
      instructor_id: INST_A,
      title: "Operating Systems",
      code: "CS301",
      archived_at: null,
      created_at: now,
    });
    db.courses.set(COURSE_A2, {
      id: COURSE_A2,
      instructor_id: INST_A,
      title: "Algorithms",
      code: "CS202",
      archived_at: null,
      created_at: now,
    });
    db.courses.set(COURSE_A3_EMPTY, {
      id: COURSE_A3_EMPTY,
      instructor_id: INST_A,
      title: "Empty Seminar",
      code: null,
      archived_at: null,
      created_at: now,
    });
    db.courses.set(COURSE_B1, {
      id: COURSE_B1,
      instructor_id: INST_B,
      title: "Networks B",
      code: "NET101",
      archived_at: null,
      created_at: now,
    });

    db.students.set(STU_1, {
      id: STU_1,
      instructor_id: INST_A,
      student_code: "2025001",
      name: "سارة أحمد",
      academic_year: "الفرقة الثالثة",
      has_device_bound: false,
      device_fingerprint: null,
      is_active: true,
      created_at: now,
    });
    db.students.set(STU_2, {
      id: STU_2,
      instructor_id: INST_A,
      student_code: "2025002",
      name: "أحمد علي",
      academic_year: "الفرقة الثالثة",
      has_device_bound: false,
      device_fingerprint: null,
      is_active: true,
      created_at: now,
    });

    db.enrollments.push(
      {
        course_id: COURSE_A1,
        student_id: STU_1,
        instructor_id: INST_A,
        serial_number: "1",
        section_group: "A",
        notes: "Course A1 initial",
        enrolled_at: now,
        removed_at: null,
      },
      {
        course_id: COURSE_A2,
        student_id: STU_1,
        instructor_id: INST_A,
        serial_number: "2",
        section_group: "B",
        notes: "Course A2 untouched",
        enrolled_at: now,
        removed_at: null,
      }
    );

    const secretActive = generateSecret();
    db.sessions.set(SESS_ACTIVE, {
      id: SESS_ACTIVE,
      course_id: COURSE_A1,
      instructor_id: INST_A,
      is_active: true,
      opened_at: now,
      closed_at: null,
    });
    db.secrets.set(SESS_ACTIVE, {
      session_id: SESS_ACTIVE,
      instructor_id: INST_A,
      secret_key: secretActive,
    });

    db.sessions.set(SESS_ENDED, {
      id: SESS_ENDED,
      course_id: COURSE_A2,
      instructor_id: INST_A,
      is_active: false,
      opened_at: now,
      closed_at: now,
    });
    db.secrets.set(SESS_ENDED, {
      session_id: SESS_ENDED,
      instructor_id: INST_A,
      secret_key: generateSecret(),
    });

    const expiredOpenedAt = new Date(Date.now() - 13 * 60 * 60 * 1000).toISOString();
    db.sessions.set(SESS_EXPIRED, {
      id: SESS_EXPIRED,
      course_id: COURSE_A2,
      instructor_id: INST_A,
      is_active: true,
      opened_at: expiredOpenedAt,
      closed_at: null,
    });
    db.secrets.set(SESS_EXPIRED, {
      session_id: SESS_EXPIRED,
      instructor_id: INST_A,
      secret_key: generateSecret(),
    });

    db.sessions.set(SESS_B, {
      id: SESS_B,
      course_id: COURSE_B1,
      instructor_id: INST_B,
      is_active: true,
      opened_at: now,
      closed_at: null,
    });
    db.secrets.set(SESS_B, {
      session_id: SESS_B,
      instructor_id: INST_B,
      secret_key: generateSecret(),
    });
  });

  it("F-01: accurately distinguishes active, manually ended, expired, and invalid QR sessions", async () => {
    const { getSessionMetadata, getSessionOptions, submitAttendance } = await import(
      "@/app/actions/attendance"
    );

    // 1. Active session succeeds without requiring direct sessions->instructors FK
    const activeMeta = await getSessionMetadata(SESS_ACTIVE);
    expect(activeMeta.error).toBeUndefined();
    expect(activeMeta.courseTitle).toBe("Operating Systems");

    const activeSecret = db.secrets.get(SESS_ACTIVE)!.secret_key;
    const qr = generateQrToken(activeSecret, SESS_ACTIVE);
    const opts = await getSessionOptions(SESS_ACTIVE, "2025001", qr);
    expect(opts.challengeId).toBeTruthy();

    const sub = await submitAttendance(
      SESS_ACTIVE,
      "2025001",
      generateTOTP(activeSecret, getCurrentTimeStep()),
      opts.challengeId!,
      qr
    );
    expect(sub.success).toBe(true);

    // 2. Manually ended session reports manually ended & rejects check-in
    const endedMeta = await getSessionMetadata(SESS_ENDED);
    expect(endedMeta.error).toContain("تم إغلاق هذه الجلسة");
    expect(endedMeta.reason).toBe("MANUALLY_ENDED");

    // 3. Expired session (>12h) reports expired & rejects check-in
    const expiredMeta = await getSessionMetadata(SESS_EXPIRED);
    expect(expiredMeta.error).toContain("انتهت صلاحية هذه الجلسة");
    expect(expiredMeta.reason).toBe("EXPIRED");

    // 4. Non-existent session reports invalid/not found
    const missingMeta = await getSessionMetadata("99999999-9999-4999-8999-999999999999");
    expect(missingMeta.error).toContain("غير موجودة");
    expect(missingMeta.reason).toBe("NOT_FOUND");
  });

  it("F-02: sessions page init never auto-opens an arbitrary session without course/session intent", async () => {
    const { getSessionsManagementInitAction } = await import("@/app/admin/attendance/actions");
    db.user = { id: INST_A, email: "a@uni.local" };

    // Default visit: no auto-selected course, no auto-opened QR
    const defaultInit = await getSessionsManagementInitAction();
    expect(defaultInit.initialCourseId).toBe("");
    expect(defaultInit.initialPresentSession).toBeNull();
    expect(defaultInit.courses.length).toBeGreaterThan(0);

    // Course filter without sessionId: selects course without auto-opening QR
    const courseInit = await getSessionsManagementInitAction(COURSE_A1);
    expect(courseInit.initialCourseId).toBe(COURSE_A1);
    expect(courseInit.initialPresentSession).toBeNull();

    // Valid deep-link to own active session opens presentation with OTP & QR token
    const deepOwn = await getSessionsManagementInitAction(COURSE_A1, SESS_ACTIVE);
    expect(deepOwn.initialPresentSession?.id).toBe(SESS_ACTIVE);
    expect(deepOwn.otp).toMatch(/^\d{4}$/);
    expect(deepOwn.qrToken).toContain(".");

    // Cross-instructor deep-link is blocked
    const deepCross = await getSessionsManagementInitAction(undefined, SESS_B);
    expect(deepCross.initialPresentSession).toBeNull();
  });

  it("Part 4: enforces authorized course edit, safe archive/restore, and safe delete", async () => {
    const {
      updateCourseAction,
      setCourseArchivedAction,
      deleteCourseSafeAction,
    } = await import("@/app/admin/actions");

    db.user = { id: INST_A, email: "a@uni.local" };

    // Own edit works
    const editOk = await updateCourseAction(COURSE_A2, "Advanced Algorithms", "CS302");
    expect("success" in editOk && editOk.success).toBe(true);
    expect(db.courses.get(COURSE_A2)?.title).toBe("Advanced Algorithms");

    // Cross-instructor edit rejected
    const crossEdit = await updateCourseAction(COURSE_B1, "Hacked", "HCK");
    expect("error" in crossEdit).toBe(true);

    // Archiving course with active session is blocked until session closes
    const archActiveBlocked = await setCourseArchivedAction(COURSE_A1, true);
    expect("error" in archActiveBlocked).toBe(true);

    // Close expired session on COURSE_A2 so COURSE_A2 has only closed sessions
    db.sessions.get(SESS_EXPIRED)!.is_active = false;
    db.sessions.get(SESS_EXPIRED)!.closed_at = new Date().toISOString();

    // Archiving course without active session succeeds and can be restored
    const archOk = await setCourseArchivedAction(COURSE_A2, true);
    expect("success" in archOk && archOk.success).toBe(true);
    expect(db.courses.get(COURSE_A2)?.archived_at).not.toBeNull();

    const restoreOk = await setCourseArchivedAction(COURSE_A2, false);
    expect("success" in restoreOk && restoreOk.success).toBe(true);
    expect(db.courses.get(COURSE_A2)?.archived_at).toBeNull();

    // Delete blocked when course has enrollments/sessions; allowed on empty course
    const delNonEmpty = await deleteCourseSafeAction(COURSE_A1);
    expect("error" in delNonEmpty).toBe(true);

    const delEmpty = await deleteCourseSafeAction(COURSE_A3_EMPTY);
    expect("success" in delEmpty && delEmpty.success).toBe(true);
    expect(db.courses.has(COURSE_A3_EMPTY)).toBe(false);
  });

  it("Part 5 & F-05: scopes student notes per course, edits profile safely, and removes enrollment without deleting global student", async () => {
    const {
      updateStudentNotesAction,
      editStudentProfileAction,
      toggleStudentActiveAction,
      removeStudentFromCourseAction,
      fetchStudentsData,
    } = await import("@/app/admin/students/actions");

    db.user = { id: INST_A, email: "a@uni.local" };

    // Modify Course A1 notes -> Course A2 remains unchanged
    const noteA1 = await updateStudentNotesAction(STU_1, "Updated A1 only", COURSE_A1);
    expect("success" in noteA1 && noteA1.success).toBe(true);
    const e1 = db.enrollments.find((e) => e.course_id === COURSE_A1 && e.student_id === STU_1);
    const e2 = db.enrollments.find((e) => e.course_id === COURSE_A2 && e.student_id === STU_1);
    expect(e1?.notes).toBe("Updated A1 only");
    expect(e2?.notes).toBe("Course A2 untouched");

    // Reject unauthorized courseId & mismatched student/course
    const badCourse = await updateStudentNotesAction(STU_1, "cross", COURSE_B1);
    expect("error" in badCourse).toBe(true);
    const notEnrolled = await updateStudentNotesAction(STU_2, "mismatch", COURSE_A1);
    expect("error" in notEnrolled).toBe(true);

    // Multi-course representation in fetchStudentsData
    const listed = await fetchStudentsData();
    const stu1Courses = listed.students.filter((s) => s.id === STU_1);
    expect(stu1Courses).toHaveLength(2);

    // Edit student profile & duplicate student_code check
    const editProf = await editStudentProfileAction(STU_1, {
      name: "سارة أحمد محمد",
      student_code: "2025001",
      academic_year: "الفرقة الرابعة",
    });
    expect("success" in editProf && editProf.success).toBe(true);
    expect(db.students.get(STU_1)?.name).toBe("سارة أحمد محمد");

    const dupCode = await editStudentProfileAction(STU_1, {
      name: "سارة أحمد محمد",
      student_code: "2025002",
    });
    expect("error" in dupCode).toBe(true);

    // Toggle active status
    const disableRes = await toggleStudentActiveAction(STU_1, false);
    expect("success" in disableRes && disableRes.success).toBe(true);
    expect(db.students.get(STU_1)?.is_active).toBe(false);

    // Clean removal from COURSE_A2 (no attendance) physically deletes the enrollment
    const removeA2 = await removeStudentFromCourseAction(COURSE_A2, STU_1);
    expect("success" in removeA2 && removeA2.success).toBe(true);
    if ("success" in removeA2) expect(removeA2.softRemoved).toBe(false);
    expect(db.students.has(STU_1)).toBe(true);
    expect(
      db.enrollments.some((e) => e.course_id === COURSE_A1 && e.student_id === STU_1)
    ).toBe(true);
    expect(
      db.enrollments.some((e) => e.course_id === COURSE_A2 && e.student_id === STU_1)
    ).toBe(false);

    // Soft-removal in COURSE_A1 when historical attendance exists preserves attendance & row with removed_at
    db.attendance.push({
      id: "att-hist-1",
      session_id: SESS_ACTIVE,
      course_id: COURSE_A1,
      student_id: STU_1,
      instructor_id: INST_A,
      status: "present",
    });
    const removeWithAtt = await removeStudentFromCourseAction(COURSE_A1, STU_1);
    expect("success" in removeWithAtt && removeWithAtt.success).toBe(true);
    if ("success" in removeWithAtt) expect(removeWithAtt.softRemoved).toBe(true);
    const softRow = db.enrollments.find(
      (e) => e.course_id === COURSE_A1 && e.student_id === STU_1
    );
    expect(softRow?.removed_at).toBeTruthy();
    expect(db.attendance.some((a) => a.course_id === COURSE_A1 && a.student_id === STU_1)).toBe(true);
  });

  it("Part 7 & Security: enforces Platform Admin isolation, spreadsheet neutralization, and security headers", async () => {
    const { getPlatformWorkspaceDataAction } = await import("@/app/admin/platform/actions");
    const nextConfigMod = await import("@/next.config");

    // Instructor cannot load Platform Admin workspace
    db.user = { id: INST_A, email: "a@uni.local" };
    const denied = await getPlatformWorkspaceDataAction();
    expect(denied.ok).toBe(false);

    // Platform Admin without instructor row can load platform-wide views
    db.user = { id: OWNER_C, email: "owner@uni.local" };
    const allowed = await getPlatformWorkspaceDataAction();
    expect(allowed.ok).toBe(true);
    if (allowed.ok) {
      expect(allowed.stats.totalInstructors).toBe(2);
      expect(allowed.courses.length).toBe(4);
      expect(allowed.students.length).toBe(2);
      expect("device_fingerprint" in allowed.students[0]).toBe(false);
    }

    // Formula injection neutralization
    expect(sanitizeSpreadsheetCell("=CMD('calc')")).toBe("'=CMD('calc')");
    expect(sanitizeSpreadsheetCell("+123")).toBe("'+123");
    expect(sanitizeSpreadsheetCell("-SUM(A1)")).toBe("'-SUM(A1)");
    expect(sanitizeSpreadsheetCell("@import")).toBe("'@import");
    expect(sanitizeSpreadsheetCell("سارة أيمن")).toBe("سارة أيمن");

    // Security headers in next.config.ts
    expect(nextConfigMod.default.poweredByHeader).toBe(false);
    const hdrRules = await nextConfigMod.default.headers?.();
    const headerKeys = new Set((hdrRules?.[0]?.headers ?? []).map((h) => h.key));
    expect(headerKeys.has("X-Frame-Options")).toBe(true);
    expect(headerKeys.has("X-Content-Type-Options")).toBe(true);
    expect(headerKeys.has("Referrer-Policy")).toBe(true);
    expect(headerKeys.has("Content-Security-Policy")).toBe(true);
  });

  it("Review Gap Coverage: loginAction role routing, revoked Platform Admin block, and cross-tenant guards", async () => {
    const { loginAction } = await import("@/app/login/actions");
    const { getPlatformWorkspaceDataAction } = await import("@/app/admin/platform/actions");
    const {
      editStudentProfileAction,
      removeStudentFromCourseAction,
    } = await import("@/app/admin/students/actions");

    const form = (email: string, password: string) => {
      const fd = new FormData();
      fd.set("email", email);
      fd.set("password", password);
      return fd;
    };

    // 1. Pure Platform Admin (no instructors row) logs in -> redirects to /platform-admin
    await expect(loginAction(undefined, form("owner@uni.local", "secret123"))).rejects.toThrow(
      "REDIRECT:/platform-admin"
    );

    // 2. Active Instructor logs in -> redirects to /instructor
    await expect(loginAction(undefined, form("a@uni.local", "secret123"))).rejects.toThrow(
      "REDIRECT:/instructor"
    );

    // 3. Suspended Instructor logs in -> rejected with suspension error
    db.instructors.get(INST_A)!.account_status = "suspended";
    const suspLogin = await loginAction(undefined, form("a@uni.local", "secret123"));
    expect(suspLogin?.error).toContain("تعليق");
    db.instructors.get(INST_A)!.account_status = "active";

    // 4. Auth user without instructor or platform_admin row -> rejected
    const unknownLogin = await loginAction(undefined, form("unknown@uni.local", "secret123"));
    expect(unknownLogin?.error).toContain("غير مسجل");

    // 5. Revoked platform admin cannot access Platform Admin workspace
    db.user = { id: OWNER_C, email: "owner@uni.local" };
    db.platformAdmins.get(OWNER_C)!.revoked_at = new Date().toISOString();
    const revokedAccess = await getPlatformWorkspaceDataAction();
    expect(revokedAccess.ok).toBe(false);

    // 6. Cross-instructor removeStudentFromCourseAction & editStudentProfileAction + invalid codes rejected
    db.user = { id: INST_B, email: "b@uni.local" };
    const crossRemove = await removeStudentFromCourseAction(COURSE_A1, STU_1);
    expect("error" in crossRemove).toBe(true);
    const crossEditStu = await editStudentProfileAction(STU_1, {
      name: "Tamper",
      student_code: "9999",
    });
    expect("error" in crossEditStu).toBe(true);

    db.user = { id: INST_A, email: "a@uni.local" };
    const badCodeEdit = await editStudentProfileAction(STU_1, {
      name: "Valid Name",
      student_code: "bad code with spaces",
    });
    expect("error" in badCodeEdit).toBe(true);
  });

  it("Phase 3.1: soft-removal isolates Course A from Course B, blocks attendance, allows clean reactivation, returns exact admin counts, & drops prod unsafe-eval", async () => {
    const {
      fetchStudentsData,
      reactivateStudentEnrollmentAction,
      removeStudentFromCourseAction,
      uploadStudentsAction,
    } = await import("@/app/admin/students/actions");
    const { getSessionOptions, submitAttendance } = await import("@/app/actions/attendance");
    const {
      getSessionManualCandidatesAction,
      recordManualAttendanceAction,
    } = await import("@/app/admin/attendance/actions");
    const { getPlatformWorkspaceDataAction } = await import("@/app/admin/platform/actions");
    const nextConfigMod = await import("@/next.config");

    // 1. Record historical attendance in COURSE_A1 so soft-removal triggers
    const activeSecret = db.secrets.get(SESS_ACTIVE)!.secret_key;
    const qrA1 = generateQrToken(activeSecret, SESS_ACTIVE);
    const issuedBefore = await getSessionOptions(SESS_ACTIVE, "2025001", qrA1);
    expect(issuedBefore.challengeId).toBeTruthy();

    // Historical attendance in an earlier closed session of COURSE_A1
    const SESS_A1_PREV = "30000000-0000-4000-8000-000000000099";
    db.sessions.set(SESS_A1_PREV, {
      id: SESS_A1_PREV,
      course_id: COURSE_A1,
      instructor_id: INST_A,
      is_active: false,
      opened_at: new Date(Date.now() - 86400_000).toISOString(),
      closed_at: new Date(Date.now() - 82800_000).toISOString(),
    });
    db.attendance.push({
      id: "att-prev-a1",
      session_id: SESS_A1_PREV,
      course_id: COURSE_A1,
      student_id: STU_1,
      instructor_id: INST_A,
      status: "present",
    });

    // Active session on COURSE_A2 to prove Course B stays unaffected
    const SESS_A2_OPEN = "30000000-0000-4000-8000-000000000088";
    const secretA2 = generateSecret();
    db.sessions.set(SESS_A2_OPEN, {
      id: SESS_A2_OPEN,
      course_id: COURSE_A2,
      instructor_id: INST_A,
      is_active: true,
      opened_at: new Date().toISOString(),
      closed_at: null,
    });
    db.secrets.set(SESS_A2_OPEN, {
      session_id: SESS_A2_OPEN,
      instructor_id: INST_A,
      secret_key: secretA2,
    });

    // 2. Soft-remove STU_1 from COURSE_A1
    db.user = { id: INST_A, email: "a@uni.local" };
    const softRes = await removeStudentFromCourseAction(COURSE_A1, STU_1);
    expect("success" in softRes && softRes.success && softRes.softRemoved).toBe(true);
    expect(db.students.get(STU_1)?.is_active).toBe(true); // global status NOT touched
    expect(db.attendance.some((a) => a.id === "att-prev-a1")).toBe(true); // history preserved

    // Re-removing already soft-removed enrollment returns accurate message
    const doubleRemove = await removeStudentFromCourseAction(COURSE_A1, STU_1);
    expect("error" in doubleRemove).toBe(true);

    // 3. Soft-removed student excluded from active rosters and manual candidates in COURSE_A1
    const roster = await fetchStudentsData();
    expect(roster.students.some((s) => s.course_id === COURSE_A1 && s.id === STU_1)).toBe(false);
    expect(roster.students.some((s) => s.course_id === COURSE_A2 && s.id === STU_1)).toBe(true);

    const candidates = await getSessionManualCandidatesAction(SESS_ACTIVE);
    expect(candidates.candidates.some((c) => c.id === STU_1)).toBe(false);

    // Manual attendance blocked for removed enrollment
    const manualBlocked = await recordManualAttendanceAction(
      SESS_ACTIVE,
      STU_1,
      "محاولة يدوية لطالب مزال",
      "manual"
    );
    expect("error" in manualBlocked).toBe(true);

    // 4. Both new QR challenges AND already-issued QR challenge in COURSE_A1 fail for removed enrollment
    const blockedOpts = await getSessionOptions(SESS_ACTIVE, "2025001", qrA1);
    expect(blockedOpts.error).toBeTruthy();

    const otpA1 = generateTOTP(activeSecret, getCurrentTimeStep());
    const finalizeBlocked = await submitAttendance(
      SESS_ACTIVE,
      "2025001",
      otpA1,
      issuedBefore.challengeId!,
      qrA1
    );
    expect(finalizeBlocked.error).toBeTruthy();

    // 5. Meanwhile, Course A2 attendance still succeeds normally!
    const qrA2 = generateQrToken(secretA2, SESS_A2_OPEN);
    const optsA2 = await getSessionOptions(SESS_A2_OPEN, "2025001", qrA2);
    expect(optsA2.challengeId).toBeTruthy();

    // 6. Re-activate STU_1 in COURSE_A1 via action -> clears removed_at, no duplicates, keeps notes
    const reactRes = await reactivateStudentEnrollmentAction(COURSE_A1, STU_1);
    expect("success" in reactRes && reactRes.success).toBe(true);
    expect(
      db.enrollments.filter((e) => e.course_id === COURSE_A1 && e.student_id === STU_1)
    ).toHaveLength(1);
    expect(
      db.enrollments.find((e) => e.course_id === COURSE_A1 && e.student_id === STU_1)?.notes
    ).toBe("Course A1 initial");

    // Soft-remove again then test re-enrollment via Excel upload Reactivation (no duplicate rows)
    const softAgain = await removeStudentFromCourseAction(COURSE_A1, STU_1);
    expect("success" in softAgain && softAgain.softRemoved).toBe(true);
    const reUpload = await uploadStudentsAction(
      COURSE_A1,
      [{ student_code: "2025001", name: "سارة أحمد", academic_year: "الفرقة الثالثة" }],
      [{ student_code: "2025001", serial_number: "9", section_group: "C" }]
    );
    expect("success" in reUpload && reUpload.success).toBe(true);
    const a1Rows = db.enrollments.filter(
      (e) => e.course_id === COURSE_A1 && e.student_id === STU_1
    );
    expect(a1Rows).toHaveLength(1);
    expect(a1Rows[0].removed_at).toBeNull();
    expect(a1Rows[0].serial_number).toBe("9");

    // Eligibility is restored after reactivation
    const restoredOpts = await getSessionOptions(SESS_ACTIVE, "2025001", qrA1);
    expect(restoredOpts.challengeId).toBeTruthy();

    // Reactivating an already-active enrollment returns an explicit error
    const doubleReactivate = await reactivateStudentEnrollmentAction(COURSE_A1, STU_1);
    expect("error" in doubleReactivate).toBe(true);

    // Archived-course rejection on enrollment removal, reactivation, and manual attendance RPCs
    db.user = { id: INST_A, email: "a@uni.local" };
    db.courses.get(COURSE_A1)!.archived_at = new Date().toISOString();
    const archRemove = await removeStudentFromCourseAction(COURSE_A1, STU_1);
    expect("error" in archRemove && archRemove.error).toContain("مؤرشفة");
    const archReactivate = await reactivateStudentEnrollmentAction(COURSE_A1, STU_1);
    expect("error" in archReactivate && archReactivate.error).toContain("مؤرشفة");
    const archManual = await recordManualAttendanceAction(
      SESS_ACTIVE,
      STU_1,
      "تسجيل يدوي بمادة مؤرشفة",
      "manual"
    );
    expect("error" in archManual && archManual.error).toContain("مؤرشفة");
    db.courses.get(COURSE_A1)!.archived_at = null;

    // 7. Exact Platform Admin counts exceed the 500-item display limit!
    for (let i = 3; i <= 515; i += 1) {
      const sid = `20000000-0000-4000-8000-${String(i).padStart(12, "0")}`;
      db.students.set(sid, {
        id: sid,
        instructor_id: INST_A,
        student_code: `99${String(i).padStart(5, "0")}`,
        name: `طالب ${i}`,
        academic_year: null,
        has_device_bound: false,
        device_fingerprint: null,
        is_active: true,
        created_at: new Date().toISOString(),
      });
    }
    db.user = { id: OWNER_C, email: "owner@uni.local" };
    const platformData = await getPlatformWorkspaceDataAction();
    expect(platformData.ok).toBe(true);
    if (platformData.ok) {
      expect(platformData.students.length).toBe(500);
      expect(platformData.stats.totalStudents).toBe(515);
      expect(platformData.stats.totalCourses).toBe(4);
      expect(platformData.stats.totalEnrollments).toBe(2);
    }

    // 8. Production CSP excludes 'unsafe-eval' while development preserves it
    try {
      vi.stubEnv("NODE_ENV", "production");
      const prodHdrs = await nextConfigMod.default.headers?.();
      const prodCsp = (prodHdrs?.[0]?.headers ?? []).find(
        (h) => h.key === "Content-Security-Policy"
      )?.value;
      expect(prodCsp).toBeTruthy();
      expect(prodCsp).not.toContain("'unsafe-eval'");
      expect(prodCsp).toContain("script-src 'self' 'unsafe-inline'");

      vi.stubEnv("NODE_ENV", "development");
      const devHdrs = await nextConfigMod.default.headers?.();
      const devCsp = (devHdrs?.[0]?.headers ?? []).find(
        (h) => h.key === "Content-Security-Policy"
      )?.value;
      expect(devCsp).toContain("'unsafe-eval'");
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
