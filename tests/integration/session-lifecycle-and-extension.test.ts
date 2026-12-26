import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import {
  ALLOWED_SESSION_EXTENSION_MINUTES,
  DEFAULT_SESSION_DURATION_MINUTES,
  computeSessionLifecycleStatus,
  evaluateSessionValidity,
  formatRemainingDuration,
  isAllowedExtensionMinutes,
  resolveSessionExpiresAtMs,
} from "@/lib/session-lifecycle";

process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-key";
process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-secret-for-tests";
process.env.ATTENDANCE_HMAC_SECRET = "hmac-test-secret-key-64-chars";
process.env.TRUSTED_PROXY_HOPS = "1";

const INST_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const INST_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const COURSE_A = "10000000-0000-4000-8000-000000000001";
const COURSE_ARCHIVED = "10000000-0000-4000-8000-000000000002";
const STU_1 = "20000000-0000-4000-8000-000000000001";
const SESS_1 = "30000000-0000-4000-8000-000000000001";
const SESS_ARCHIVED = "30000000-0000-4000-8000-000000000002";

const cookieJar = new Map<string, string>();

interface MockSession {
  id: string;
  course_id: string;
  instructor_id: string;
  is_active: boolean;
  opened_at: string;
  closed_at: string | null;
  expires_at: string;
  close_reason: "manual" | "expired" | "instructor_suspended" | null;
}

interface MockExtension {
  id: string;
  session_id: string;
  instructor_id: string;
  previous_expires_at: string;
  new_expires_at: string;
  extension_minutes: 15 | 30;
  created_at: string;
}

const state = {
  nowMs: Date.UTC(2026, 11, 26, 12, 0, 0),
  user: null as { id: string; email: string } | null,
  instructors: new Map<string, { id: string; name: string; account_status: "active" | "suspended" }>(),
  courses: new Map<string, { id: string; instructor_id: string; title: string; code: string | null; archived_at: string | null; created_at: string }>(),
  students: new Map<string, { id: string; instructor_id: string; student_code: string; name: string; academic_year: string | null; has_device_bound: boolean; device_fingerprint: string | null; is_active: boolean }>(),
  enrollments: new Array<{ course_id: string; student_id: string; instructor_id: string; removed_at: string | null }>(),
  sessions: new Map<string, MockSession>(),
  secrets: new Map<string, { session_id: string; instructor_id: string; secret_key: string }>(),
  attendance: new Array<{ id: string; session_id: string; course_id: string; student_id: string; instructor_id: string; status: string; attendance_source: string; manual_reason: string | null; recorded_at: string }>(),
  challenges: new Map<string, { id: string; session_id: string; student_id: string; instructor_id: string; time_step: number; qr_step: number; qr_token_hash: string; expires_at: string; used_at: string | null; finalized_at: string | null }>(),
  extensions: new Array<MockExtension>(),
  enrollmentRequests: new Map<string, { id: string; instructor_id: string; student_id: string; session_id: string; course_id: string; status: string; expires_at: string; review_note: string | null; reviewed_at: string | null; consumed_at: string | null; created_at: string }>(),
  seq: 1,
};

// Serialization lock simulating Postgres FOR UPDATE on sessions row
let sessionLockChain: Promise<unknown> = Promise.resolve();
function withSessionLock<T>(fn: () => Promise<T> | T): Promise<T> {
  const next = sessionLockChain.then(() => fn());
  sessionLockChain = next.catch(() => undefined);
  return next;
}

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("next/headers", () => ({
  headers: async () => ({
    get: (name: string) => (name === "x-forwarded-for" ? "198.51.100.77" : null),
  }),
  cookies: async () => ({
    get: (name: string) => {
      const val = cookieJar.get(name);
      return val !== undefined ? { value: val } : undefined;
    },
    set: (name: string, val: string) => cookieJar.set(name, val),
    getAll: () => [],
  }),
}));

function makeSupabaseMock(isAdmin: boolean) {
  return {
    auth: {
      getUser: async () => ({ data: { user: state.user }, error: null }),
    },
    rpc: async (fn: string, args: Record<string, unknown> = {}) => {
      const callerId = isAdmin ? null : state.user?.id ?? null;

      if (fn === "close_expired_attendance_sessions") {
        return withSessionLock(() => {
          const nowIso = new Date(state.nowMs).toISOString();
          let closedCount = 0;
          for (const s of state.sessions.values()) {
            if (s.is_active && s.closed_at === null && new Date(s.expires_at).getTime() <= state.nowMs) {
              s.is_active = false;
              s.closed_at = nowIso;
              s.close_reason = "expired";
              for (const ch of state.challenges.values()) {
                if (ch.session_id === s.id && ch.used_at === null) {
                  ch.used_at = nowIso;
                }
              }
              closedCount += 1;
            }
          }
          return { data: closedCount, error: null };
        });
      }

      if (fn === "start_session_atomic") {
        if (!callerId) return { data: null, error: { message: "UNAUTHORIZED_INSTRUCTOR" } };
        const inst = state.instructors.get(callerId);
        if (!inst) return { data: null, error: { message: "UNAUTHORIZED_INSTRUCTOR" } };
        if (inst.account_status !== "active") return { data: null, error: { message: "INSTRUCTOR_SUSPENDED" } };
        const courseId = String(args.p_course_id ?? "");
        const course = state.courses.get(courseId);
        if (!course || course.instructor_id !== callerId || course.archived_at !== null) {
          return { data: null, error: { message: "UNAUTHORIZED_COURSE" } };
        }
        // Lazy retire expired open session first
        for (const s of state.sessions.values()) {
          if (s.instructor_id === callerId && s.is_active && new Date(s.expires_at).getTime() <= state.nowMs) {
            s.is_active = false;
            s.closed_at = new Date(state.nowMs).toISOString();
            s.close_reason = "expired";
          }
        }
        for (const s of state.sessions.values()) {
          if (s.instructor_id === callerId && s.is_active && s.closed_at === null) {
            return { data: null, error: { message: "ACTIVE_SESSION_ALREADY_EXISTS" } };
          }
        }
        const id = `30000000-0000-4000-8000-${String(state.seq++).padStart(12, "0")}`;
        const openedAt = new Date(state.nowMs).toISOString();
        const expiresAt = new Date(state.nowMs + 120 * 60_000).toISOString();
        const created: MockSession = {
          id,
          course_id: courseId,
          instructor_id: callerId,
          is_active: true,
          opened_at: openedAt,
          closed_at: null,
          expires_at: expiresAt,
          close_reason: null,
        };
        state.sessions.set(id, created);
        state.secrets.set(id, {
          session_id: id,
          instructor_id: callerId,
          secret_key: "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP",
        });
        return { data: [{ id, course_id: courseId, is_active: true, opened_at: openedAt, expires_at: expiresAt }], error: null };
      }

      if (fn === "instructor_extend_session_atomic") {
        return withSessionLock(async () => {
          // Small micro-yield to exercise concurrent promise interleaving under lock
          await Promise.resolve();
          if (!callerId) return { data: null, error: { message: "UNAUTHORIZED_INSTRUCTOR" } };
          const inst = state.instructors.get(callerId);
          if (!inst) return { data: null, error: { message: "UNAUTHORIZED_INSTRUCTOR" } };
          if (inst.account_status !== "active") return { data: null, error: { message: "INSTRUCTOR_SUSPENDED" } };
          const minutes = Number(args.p_extension_minutes);
          if (minutes !== 15 && minutes !== 30) {
            return { data: null, error: { message: "INVALID_EXTENSION_DURATION" } };
          }
          const sess = state.sessions.get(String(args.p_session_id ?? ""));
          if (!sess || sess.instructor_id !== callerId) {
            return { data: null, error: { message: "SESSION_NOT_OWNED" } };
          }
          const course = state.courses.get(sess.course_id);
          if (!course || course.instructor_id !== callerId) {
            return { data: null, error: { message: "UNAUTHORIZED_COURSE" } };
          }
          if (course.archived_at !== null) {
            return { data: null, error: { message: "COURSE_ARCHIVED" } };
          }
          if (!sess.is_active || sess.closed_at !== null) {
            return { data: null, error: { message: "SESSION_CLOSED" } };
          }
          const prevMs = new Date(sess.expires_at).getTime();
          if (prevMs <= state.nowMs) {
            return { data: null, error: { message: "SESSION_EXPIRED" } };
          }
          const prevIso = sess.expires_at;
          const nextIso = new Date(prevMs + minutes * 60_000).toISOString();
          const nowIso = new Date(state.nowMs).toISOString();
          sess.expires_at = nextIso;
          state.extensions.push({
            id: `ext-${state.seq++}`,
            session_id: sess.id,
            instructor_id: callerId,
            previous_expires_at: prevIso,
            new_expires_at: nextIso,
            extension_minutes: minutes,
            created_at: nowIso,
          });
          return {
            data: [
              {
                session_id: sess.id,
                previous_expires_at: prevIso,
                new_expires_at: nextIso,
                extension_minutes: minutes,
                extended_at: nowIso,
              },
            ],
            error: null,
          };
        });
      }

      if (fn === "instructor_record_manual_attendance") {
        if (!callerId) return { data: null, error: { message: "UNAUTHORIZED_INSTRUCTOR" } };
        const sess = state.sessions.get(String(args.p_session_id ?? ""));
        if (!sess || sess.instructor_id !== callerId) {
          return { data: null, error: { message: "SESSION_NOT_OWNED" } };
        }
        if (!sess.is_active || sess.closed_at !== null) {
          return { data: null, error: { message: "SESSION_CLOSED" } };
        }
        if (new Date(sess.expires_at).getTime() <= state.nowMs) {
          return { data: null, error: { message: "SESSION_EXPIRED" } };
        }
        const stuId = String(args.p_student_id ?? "");
        const duplicate = state.attendance.some(
          (a) => a.session_id === sess.id && a.student_id === stuId
        );
        if (duplicate) return { data: null, error: { message: "ALREADY_ATTENDED" } };
        const rec = {
          id: `att-${state.seq++}`,
          session_id: sess.id,
          course_id: sess.course_id,
          student_id: stuId,
          instructor_id: callerId,
          status: String(args.p_status ?? "manual"),
          attendance_source: "manual",
          manual_reason: String(args.p_reason ?? ""),
          recorded_at: new Date(state.nowMs).toISOString(),
        };
        state.attendance.push(rec);
        return {
          data: [
            {
              attendance_id: rec.id,
              session_id: rec.session_id,
              student_id: rec.student_id,
              status: rec.status,
              attendance_source: rec.attendance_source,
              recorded_at: rec.recorded_at,
            },
          ],
          error: null,
        };
      }

      if (fn === "finalize_student_attendance_atomic") {
        const sess = state.sessions.get(String(args.p_session_id ?? ""));
        if (
          !sess ||
          sess.instructor_id !== String(args.p_instructor_id ?? "") ||
          !sess.is_active ||
          sess.closed_at !== null ||
          new Date(sess.expires_at).getTime() <= state.nowMs
        ) {
          return { data: "SESSION_CLOSED", error: null };
        }
        const ch = state.challenges.get(String(args.p_challenge_id ?? ""));
        if (!ch || !ch.used_at || ch.finalized_at) {
          return { data: "CHALLENGE_INVALID", error: null };
        }
        const dup = state.attendance.some(
          (a) => a.session_id === sess.id && a.student_id === ch.student_id
        );
        if (dup) return { data: "ALREADY_ATTENDED", error: null };
        ch.finalized_at = new Date(state.nowMs).toISOString();
        state.attendance.push({
          id: `att-${state.seq++}`,
          session_id: sess.id,
          course_id: sess.course_id,
          student_id: ch.student_id,
          instructor_id: sess.instructor_id,
          status: "present",
          attendance_source: "electronic",
          manual_reason: null,
          recorded_at: new Date(state.nowMs).toISOString(),
        });
        return { data: "RECORDED", error: null };
      }

      if (fn === "consume_attendance_challenge") {
        const ch = state.challenges.get(String(args.p_challenge_id ?? ""));
        const sess = state.sessions.get(String(args.p_session_id ?? ""));
        if (
          !ch ||
          !sess ||
          !sess.is_active ||
          sess.closed_at !== null ||
          new Date(sess.expires_at).getTime() <= state.nowMs ||
          ch.used_at !== null ||
          new Date(ch.expires_at).getTime() <= state.nowMs
        ) {
          return { data: [], error: null };
        }
        ch.used_at = new Date(state.nowMs).toISOString();
        return {
          data: [{ time_step: ch.time_step, qr_step: ch.qr_step, expires_at: ch.expires_at }],
          error: null,
        };
      }

      if (fn === "instructor_decide_enrollment_request") {
        if (!callerId) return { data: null, error: { message: "UNAUTHORIZED_INSTRUCTOR" } };
        const reqRow = state.enrollmentRequests.get(String(args.p_request_id ?? ""));
        if (!reqRow || reqRow.instructor_id !== callerId) {
          return { data: null, error: { message: "ENROLLMENT_REQUEST_NOT_FOUND" } };
        }
        const sess = state.sessions.get(reqRow.session_id);
        if (
          !sess ||
          !sess.is_active ||
          sess.closed_at !== null ||
          new Date(sess.expires_at).getTime() <= state.nowMs
        ) {
          return { data: null, error: { message: "SESSION_CLOSED" } };
        }
        return {
          data: [
            {
              outcome: String(args.p_decision ?? "approved").toUpperCase(),
              student_id: reqRow.student_id,
              session_id: reqRow.session_id,
              course_id: reqRow.course_id,
              expires_at: new Date(state.nowMs + 180_000).toISOString(),
            },
          ],
          error: null,
        };
      }

      if (fn === "check_and_increment_rate_limit") {
        return { data: true, error: null };
      }

      return { data: null, error: null };
    },
    from: (table: string) => {
      const filters: Record<string, unknown> = {};
      const gtFilters: Record<string, string> = {};
      const isNullCols: string[] = [];
      let inFilter: { col: string; vals: unknown[] } | null = null;
      const builder = {
        select: () => builder,
        insert: async () => ({ error: null }),
        update: () => builder,
        eq: (col: string, val: unknown) => {
          filters[col] = val;
          return builder;
        },
        gt: (col: string, val: string) => {
          gtFilters[col] = val;
          return builder;
        },
        in: (col: string, vals: unknown[]) => {
          inFilter = { col, vals };
          return builder;
        },
        is: (col: string, val: unknown) => {
          if (val === null) isNullCols.push(col);
          return builder;
        },
        order: () => builder,
        limit: () => builder,
        maybeSingle: async () => {
          const rows = resolveTableRows();
          return { data: rows[0] ?? null, error: null };
        },
        single: async () => {
          const rows = resolveTableRows();
          if (!rows[0]) return { data: null, error: { message: "PGRST116" } };
          return { data: rows[0], error: null };
        },
        then: (resolve: (res: { data: unknown[]; error: null }) => void) => {
          resolve({ data: resolveTableRows(), error: null });
        },
      };

      function resolveTableRows(): Array<Record<string, unknown>> {
        if (table === "instructors") {
          return Array.from(state.instructors.values()).filter((r) =>
            Object.entries(filters).every(([k, v]) => (r as Record<string, unknown>)[k] === v)
          );
        }
        if (table === "courses") {
          return Array.from(state.courses.values()).filter(
            (r) =>
              Object.entries(filters).every(([k, v]) => (r as Record<string, unknown>)[k] === v) &&
              isNullCols.every((c) => (r as Record<string, unknown>)[c] === null)
          );
        }
        if (table === "sessions") {
          return Array.from(state.sessions.values())
            .filter((s) => {
              const rec = s as unknown as Record<string, unknown>;
              if (!Object.entries(filters).every(([k, v]) => rec[k] === v)) {
                return false;
              }
              if (inFilter && !inFilter.vals.includes(rec[inFilter.col])) {
                return false;
              }
              if (!isNullCols.every((c) => rec[c] === null)) {
                return false;
              }
              if (
                Object.entries(gtFilters).some(
                  ([col, threshold]) =>
                    new Date(String(rec[col])).getTime() <=
                    new Date(threshold).getTime()
                )
              ) {
                return false;
              }
              return true;
            })
            .map((s) => {
              const c = state.courses.get(s.course_id);
              const count = state.attendance.filter((a) => a.session_id === s.id).length;
              return {
                ...s,
                courses: c ? { title: c.title, code: c.code } : null,
                attendance: [{ count }],
              };
            });
        }
        if (table === "session_secrets") {
          return Array.from(state.secrets.values()).filter((r) =>
            Object.entries(filters).every(([k, v]) => (r as Record<string, unknown>)[k] === v)
          );
        }
        if (table === "attendance") {
          return state.attendance
            .filter((r) =>
              Object.entries(filters).every(([k, v]) => (r as Record<string, unknown>)[k] === v)
            )
            .map((a) => {
              const st = state.students.get(a.student_id);
              return {
                ...a,
                students: st
                  ? {
                      id: st.id,
                      name: st.name,
                      student_code: st.student_code,
                      academic_year: st.academic_year,
                    }
                  : null,
              };
            });
        }
        if (table === "students") {
          return Array.from(state.students.values()).filter((r) =>
            Object.entries(filters).every(([k, v]) => (r as Record<string, unknown>)[k] === v)
          );
        }
        if (table === "course_enrollments") {
          return state.enrollments
            .filter(
              (r) =>
                Object.entries(filters).every(([k, v]) => (r as Record<string, unknown>)[k] === v) &&
                isNullCols.every((c) => (r as Record<string, unknown>)[c] === null)
            )
            .map((e) => ({
              ...e,
              students: state.students.get(e.student_id) ?? null,
            }));
        }
        if (table === "webauthn_enrollment_requests") {
          return Array.from(state.enrollmentRequests.values()).filter((r) =>
            Object.entries(filters).every(([k, v]) => (r as Record<string, unknown>)[k] === v)
          );
        }
        return [];
      }

      return builder;
    },
  };
}

vi.mock("@/lib/supabase/server", () => ({
  createServerSupabaseClient: async () => makeSupabaseMock(false),
}));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminSupabaseClient: () => makeSupabaseMock(true),
}));

describe("Hadarni Two-Hour Session Lifecycle, Auto-Closure & Extension", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    state.nowMs = Date.UTC(2026, 11, 26, 12, 0, 0);
    vi.setSystemTime(state.nowMs);
    cookieJar.clear();
    state.user = { id: INST_A, email: "inst-a@uni.local" };
    state.instructors.clear();
    state.courses.clear();
    state.students.clear();
    state.enrollments = [];
    state.sessions.clear();
    state.secrets.clear();
    state.attendance = [];
    state.challenges.clear();
    state.extensions = [];
    state.enrollmentRequests.clear();
    state.seq = 1;

    state.instructors.set(INST_A, {
      id: INST_A,
      name: "د. سارة",
      account_status: "active",
    });
    state.instructors.set(INST_B, {
      id: INST_B,
      name: "د. طارق",
      account_status: "active",
    });
    state.courses.set(COURSE_A, {
      id: COURSE_A,
      instructor_id: INST_A,
      title: "هندسة البرمجيات",
      code: "CS401",
      archived_at: null,
      created_at: new Date(state.nowMs).toISOString(),
    });
    state.courses.set(COURSE_ARCHIVED, {
      id: COURSE_ARCHIVED,
      instructor_id: INST_A,
      title: "مادة مؤرشفة",
      code: "CS000",
      archived_at: new Date(state.nowMs - 86_400_000).toISOString(),
      created_at: new Date(state.nowMs).toISOString(),
    });
    state.students.set(STU_1, {
      id: STU_1,
      instructor_id: INST_A,
      student_code: "2026001",
      name: "أحمد محمد",
      academic_year: "الرابعة",
      has_device_bound: true,
      device_fingerprint: "dev-hash-1",
      is_active: true,
    });
    state.enrollments.push({
      course_id: COURSE_A,
      student_id: STU_1,
      instructor_id: INST_A,
      removed_at: null,
    });

    const openedIso = new Date(state.nowMs).toISOString();
    const expiresIso = new Date(state.nowMs + 120 * 60_000).toISOString();
    state.sessions.set(SESS_1, {
      id: SESS_1,
      course_id: COURSE_A,
      instructor_id: INST_A,
      is_active: true,
      opened_at: openedIso,
      closed_at: null,
      expires_at: expiresIso,
      close_reason: null,
    });
    state.secrets.set(SESS_1, {
      session_id: SESS_1,
      instructor_id: INST_A,
      secret_key: "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP",
    });

    state.sessions.set(SESS_ARCHIVED, {
      id: SESS_ARCHIVED,
      course_id: COURSE_ARCHIVED,
      instructor_id: INST_A,
      is_active: false,
      opened_at: openedIso,
      closed_at: openedIso,
      expires_at: new Date(state.nowMs + 240 * 60_000).toISOString(),
      close_reason: "manual",
    });
  });

  it("sets server-authoritative 120-minute duration and rejects attendance strictly at/after expires_at", () => {
    expect(DEFAULT_SESSION_DURATION_MINUTES).toBe(120);
    expect(ALLOWED_SESSION_EXTENSION_MINUTES).toEqual([15, 30]);
    expect(isAllowedExtensionMinutes(15)).toBe(true);
    expect(isAllowedExtensionMinutes(30)).toBe(true);
    expect(isAllowedExtensionMinutes(45)).toBe(false);

    const session = state.sessions.get(SESS_1)!;
    const expectedDeadline = state.nowMs + 120 * 60_000;
    expect(resolveSessionExpiresAtMs(session)).toBe(expectedDeadline);
    expect(formatRemainingDuration(120 * 60_000)).toBe("02:00:00");
    expect(formatRemainingDuration(14 * 60_000 + 5_000)).toBe("14:05");

    // 1ms before deadline: still active
    expect(evaluateSessionValidity(session, "active", expectedDeadline - 1)).toEqual({
      ok: true,
    });
    expect(computeSessionLifecycleStatus(session, expectedDeadline - 1)).toBe("active");

    // Exact deadline: expired immediately regardless of client clock
    const atDeadline = evaluateSessionValidity(session, "active", expectedDeadline);
    expect(atDeadline.ok).toBe(false);
    if (!atDeadline.ok) {
      expect(atDeadline.reason).toBe("EXPIRED");
    }
    expect(computeSessionLifecycleStatus(session, expectedDeadline)).toBe("expired");
  });

  it("preserves exact opened_at & expires_at across refreshes and blocks new session until closed or expired", async () => {
    const { getSessionsManagementInitAction, startSessionAction } = await import(
      "@/app/admin/attendance/actions"
    );

    const init1 = await getSessionsManagementInitAction(COURSE_A);
    expect(init1.sessions[0].expires_at).toBe(state.sessions.get(SESS_1)!.expires_at);
    expect(init1.sessions[0].lifecycle_status).toBe("active");

    // Starting a second session while still within 120m fails atomically
    const dupStart = await startSessionAction(COURSE_A);
    expect(dupStart.error).toContain("توجد جلسة حضور نشطة");

    // Simulate reload 45 minutes later: deadline does NOT reset
    state.nowMs += 45 * 60_000;
    vi.setSystemTime(state.nowMs);
    const init2 = await getSessionsManagementInitAction(COURSE_A);
    expect(init2.sessions[0].expires_at).toBe(init1.sessions[0].expires_at);
    expect(init2.sessions[0].opened_at).toBe(init1.sessions[0].opened_at);
  });

  it("allows instructor +15m and +30m cumulative auditable extensions via POST /api/admin/attendance/extend", async () => {
    const { POST } = await import("@/app/api/admin/attendance/extend/route");
    const baseExpiry = new Date(state.sessions.get(SESS_1)!.expires_at).getTime();

    // +15 minutes
    const req15 = new NextRequest("https://hadarni-staging-preview.vercel.app/api/admin/attendance/extend", {
      method: "POST",
      body: JSON.stringify({ sessionId: SESS_1, extensionMinutes: 15 }),
    });
    const res15 = await POST(req15);
    expect(res15.status).toBe(200);
    const body15 = (await res15.json()) as { newExpiresAt: string; extensionMinutes: number };
    expect(body15.extensionMinutes).toBe(15);
    expect(new Date(body15.newExpiresAt).getTime()).toBe(baseExpiry + 15 * 60_000);

    // +30 minutes cumulative (+45m total)
    const req30 = new NextRequest("https://hadarni-staging-preview.vercel.app/api/admin/attendance/extend", {
      method: "POST",
      body: JSON.stringify({ sessionId: SESS_1, extensionMinutes: 30 }),
    });
    const res30 = await POST(req30);
    expect(res30.status).toBe(200);
    const body30 = (await res30.json()) as { newExpiresAt: string; previousExpiresAt: string };
    expect(body30.previousExpiresAt).toBe(body15.newExpiresAt);
    expect(new Date(body30.newExpiresAt).getTime()).toBe(baseExpiry + 45 * 60_000);

    expect(state.extensions).toHaveLength(2);
    expect(state.extensions[1].extension_minutes).toBe(30);
  });

  it("serializes concurrent extensions atomically without losing either delta", async () => {
    const { POST } = await import("@/app/api/admin/attendance/extend/route");
    const baseExpiry = new Date(state.sessions.get(SESS_1)!.expires_at).getTime();

    const makeReq = (mins: number) =>
      new NextRequest("https://hadarni-staging-preview.vercel.app/api/admin/attendance/extend", {
        method: "POST",
        body: JSON.stringify({ sessionId: SESS_1, extensionMinutes: mins }),
      });

    const [r1, r2] = await Promise.all([POST(makeReq(15)), POST(makeReq(30))]);
    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);

    const finalExpiry = new Date(state.sessions.get(SESS_1)!.expires_at).getTime();
    expect(finalExpiry).toBe(baseExpiry + 45 * 60_000);
    expect(state.extensions).toHaveLength(2);
  });

  it("rejects unauthorized, cross-instructor, invalid-duration, archived, manually closed, and expired extension attempts", async () => {
    const { POST } = await import("@/app/api/admin/attendance/extend/route");
    const callExtend = (sessionId: string, extensionMinutes: unknown) =>
      POST(
        new NextRequest("https://hadarni-staging-preview.vercel.app/api/admin/attendance/extend", {
          method: "POST",
          body: JSON.stringify({ sessionId, extensionMinutes }),
        })
      );

    // Invalid duration
    expect((await callExtend(SESS_1, 45)).status).toBe(400);
    expect((await callExtend(SESS_1, -15)).status).toBe(400);

    // Cross-instructor access denied
    state.user = { id: INST_B, email: "inst-b@uni.local" };
    expect((await callExtend(SESS_1, 15)).status).toBe(403);

    // Unauthenticated denied
    state.user = null;
    expect((await callExtend(SESS_1, 15)).status).toBe(401);

    // Archived course denied
    state.user = { id: INST_A, email: "inst-a@uni.local" };
    const archivedSess = state.sessions.get(SESS_ARCHIVED)!;
    archivedSess.is_active = true;
    archivedSess.closed_at = null;
    archivedSess.close_reason = null;
    expect((await callExtend(SESS_ARCHIVED, 15)).status).toBe(409);

    // Expired session cannot be extended or revived
    state.nowMs += 120 * 60_000;
    vi.setSystemTime(state.nowMs);
    const expiredRes = await callExtend(SESS_1, 15);
    expect(expiredRes.status).toBe(409);
    expect(state.sessions.get(SESS_1)!.is_active).toBe(true); // DB close waits for reconciler/cron, still rejected cleanly

    // Manually closed session cannot be extended
    const sess = state.sessions.get(SESS_1)!;
    sess.is_active = false;
    sess.closed_at = new Date(state.nowMs).toISOString();
    sess.close_reason = "manual";
    state.nowMs -= 60 * 60_000;
    vi.setSystemTime(state.nowMs);
    expect((await callExtend(SESS_1, 15)).status).toBe(409);
    expect(state.extensions).toHaveLength(0);
  });

  it("blocks QR entry, manual attendance, enrollment decisions, and live OTP polling after expiry while preserving recorded attendance", async () => {
    const {
      getSessionMetadata,
      getSessionOptions,
      submitAttendance,
    } = await import("@/app/actions/attendance");
    const {
      decideFirstEnrollmentRequestAction,
    } = await import("@/app/admin/security/actions");
    const {
      recordManualAttendanceAction,
    } = await import("@/app/admin/attendance/actions");
    const { GET: liveGET } = await import("@/app/api/admin/attendance/live/route");

    // Pre-existing recorded attendance before deadline MUST be preserved
    state.attendance.push({
      id: "att-pre-1",
      session_id: SESS_1,
      course_id: COURSE_A,
      student_id: STU_1,
      instructor_id: INST_A,
      status: "present",
      attendance_source: "electronic",
      manual_reason: null,
      recorded_at: new Date(state.nowMs + 10 * 60_000).toISOString(),
    });

    // Pending in-flight challenge & enrollment request created before expiry
    state.challenges.set("40000000-0000-4000-8000-000000000001", {
      id: "40000000-0000-4000-8000-000000000001",
      session_id: SESS_1,
      student_id: STU_1,
      instructor_id: INST_A,
      time_step: 1,
      qr_step: 1,
      qr_token_hash: "a".repeat(64),
      expires_at: new Date(state.nowMs + 125 * 60_000).toISOString(),
      used_at: null,
      finalized_at: null,
    });
    state.enrollmentRequests.set("50000000-0000-4000-8000-000000000001", {
      id: "50000000-0000-4000-8000-000000000001",
      instructor_id: INST_A,
      student_id: STU_1,
      session_id: SESS_1,
      course_id: COURSE_A,
      status: "pending",
      expires_at: new Date(state.nowMs + 125 * 60_000).toISOString(),
      review_note: null,
      reviewed_at: null,
      consumed_at: null,
      created_at: new Date(state.nowMs).toISOString(),
    });

    // Move clock 1 second past the 120-minute deadline (simulating in-flight race past boundary)
    state.nowMs += 120 * 60_000 + 1_000;
    vi.setSystemTime(state.nowMs);

    const meta = await getSessionMetadata(SESS_1);
    expect(meta.sessionUnavailable).toBe(true);
    expect(meta.reason).toBe("EXPIRED");

    const opts = await getSessionOptions(SESS_1, "2026001");
    expect(opts.error).toContain("انتهت صلاحية هذه الجلسة");

    const submit = await submitAttendance(
      SESS_1,
      "2026001",
      "123456",
      "40000000-0000-4000-8000-000000000001"
    );
    expect(submit.success).toBe(false);

    const manual = await recordManualAttendanceAction(SESS_1, STU_1, "عذر فني", "manual");
    expect(manual.error).toContain("انتهت صلاحية هذه الجلسة");

    const decide = await decideFirstEnrollmentRequestAction(
      "50000000-0000-4000-8000-000000000001",
      "approved"
    );
    expect("error" in decide && Boolean(decide.error)).toBe(true);

    // Live polling reconciles automatic closure in DB and returns sessionClosed + 409 for OTP
    const liveOtpRes = await liveGET(
      new NextRequest(`https://hadarni-staging-preview.vercel.app/api/admin/attendance/live?sessionId=${SESS_1}&include=otp`)
    );
    expect(liveOtpRes.status).toBe(409);
    const liveOtpBody = (await liveOtpRes.json()) as {
      sessionClosed: boolean;
      sessionExpired: boolean;
      closeReason: string;
    };
    expect(liveOtpBody.sessionClosed).toBe(true);
    expect(liveOtpBody.sessionExpired).toBe(true);
    expect(liveOtpBody.closeReason).toBe("expired");
    expect(state.sessions.get(SESS_1)!.is_active).toBe(false);
    expect(state.sessions.get(SESS_1)!.close_reason).toBe("expired");

    // Recorded attendance stays intact and readable on the closed session!
    const liveAttRes = await liveGET(
      new NextRequest(`https://hadarni-staging-preview.vercel.app/api/admin/attendance/live?sessionId=${SESS_1}&include=attendees`)
    );
    expect(liveAttRes.status).toBe(200);
    const liveAttBody = (await liveAttRes.json()) as { attendees: Array<{ id: string }>; sessionClosed: boolean };
    expect(liveAttBody.sessionClosed).toBe(true);
    expect(liveAttBody.attendees).toHaveLength(1);
    expect(state.attendance).toHaveLength(1);
  });

  it("closes expired sessions idempotently under concurrent scheduler invocations and allows starting a new session afterwards", async () => {
    const { reconcileExpiredSessions } = await import("@/lib/instructor-attendance");
    const { startSessionAction } = await import("@/app/admin/attendance/actions");

    state.nowMs += 120 * 60_000;
    vi.setSystemTime(state.nowMs);

    const [c1, c2, c3] = await Promise.all([
      reconcileExpiredSessions(),
      reconcileExpiredSessions(),
      reconcileExpiredSessions(),
    ]);
    expect(c1 + c2 + c3).toBe(1);
    expect(state.sessions.get(SESS_1)!.is_active).toBe(false);
    expect(state.sessions.get(SESS_1)!.close_reason).toBe("expired");

    // Subsequent runs are pure no-ops
    expect(await reconcileExpiredSessions()).toBe(0);

    // Instructor can now open a brand-new 120-minute session
    const nextStart = await startSessionAction(COURSE_A);
    expect(nextStart.error).toBeUndefined();
    expect(nextStart.session?.expires_at).toBe(
      new Date(state.nowMs + 120 * 60_000).toISOString()
    );
  });
});
