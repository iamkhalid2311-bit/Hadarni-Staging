/**
 * Hadarni — Integration Tests for Hardened Attendance Engine (R2 Fixes 1, 2, 3)
 * Covers:
 * - Mandatory QR Token (8 cases: missing, empty, invalid format, expired, wrong session, valid, OTP replay, QR replay)
 * - Temporary Auto-Expiring Cooldowns (30s fails 1..4, 120s fails >=5, auto-expiry recovery, 600s decay, NAT safety)
 * - Instructor Suspension & Reactivation (atomic session close, challenge invalidation, metadata/options/submit stop)
 *
 * Status: NOT RUN in sandbox (Node/npm/vitest absent locally).
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  generateQrToken,
  generateSecret,
  generateTOTP,
  getCurrentTimeStep,
  QR_PERIOD,
} from "@/lib/totp";

process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-key";
process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-secret-for-tests";
process.env.ATTENDANCE_HMAC_SECRET = "hmac-test-secret-key-64-chars";
process.env.TRUSTED_PROXY_HOPS = "1";

const SESSION_A = "30000000-0000-4000-8000-000000000001";
const SESSION_B = "30000000-0000-4000-8000-000000000002";
const INSTRUCTOR_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const COURSE_A = "10000000-0000-4000-8000-000000000001";
const STUDENT_1 = "20000000-0000-4000-8000-000000000001";
const STUDENT_2 = "20000000-0000-4000-8000-000000000002";

const clientState = {
  ip: "198.51.100.10",
  vercelIp: null as string | null,
  deviceToken: "device-student-1",
  deviceJars: new Map<string, Map<string, string>>(),
};

function getActiveCookieJar(): Map<string, string> {
  let jar = clientState.deviceJars.get(clientState.deviceToken);
  if (!jar) {
    jar = new Map<string, string>();
    clientState.deviceJars.set(clientState.deviceToken, jar);
  }
  return jar;
}

const dbState = {
  rateLimitAllowed: true,
  instructors: new Map<string, { id: string; account_status: "active" | "suspended" }>(),
  sessions: new Map<
    string,
    {
      id: string;
      course_id: string;
      instructor_id: string;
      is_active: boolean;
      opened_at: string;
      closed_at: string | null;
      courseTitle: string;
    }
  >(),
  secrets: new Map<string, { session_id: string; instructor_id: string; secret_key: string }>(),
  students: new Map<
    string,
    {
      id: string;
      instructor_id: string;
      student_code: string;
      is_active: boolean;
      device_fingerprint: string | null;
    }
  >(),
  enrollments: new Array<{ course_id: string; student_id: string; instructor_id: string; removed_at: string | null }>(),
  attendance: new Array<{ id: string; session_id: string; student_id: string; instructor_id: string }>(),
  challenges: new Map<
    string,
    {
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
    }
  >(),
  attempts: new Map<
    string,
    {
      fail_count: number;
      locked_started_at: string;
      locked_until: string;
      updated_at: string;
    }
  >(),
  sessionAuthorizations: new Map<
    string,
    {
      id: string;
      session_id: string;
      student_id: string;
      instructor_id: string;
      token_hash: string;
      initial_qr_step: number;
      initial_qr_token_hash: string;
      expires_at: string;
      revoked_at: string | null;
      revocation_reason: string | null;
    }
  >(),
};

vi.mock("next/headers", () => ({
  headers: async () => ({
    get: (name: string) => {
      if (name === "x-vercel-forwarded-for") return clientState.vercelIp;
      if (name === "x-forwarded-for" || name === "x-real-ip") return clientState.ip;
      return null;
    },
  }),
  cookies: async () => ({
    get: (name: string) => {
      const val = getActiveCookieJar().get(name);
      return val !== undefined ? { value: val } : undefined;
    },
    set: (name: string, value: string) => {
      getActiveCookieJar().set(name, value);
    },
    getAll: () =>
      Array.from(getActiveCookieJar().entries()).map(([name, value]) => ({
        name,
        value,
      })),
  }),
}));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminSupabaseClient: () => ({
    rpc: async (fn: string, args: Record<string, unknown>) => {
      if (fn === "check_and_increment_rate_limit") {
        return { data: dbState.rateLimitAllowed, error: null };
      }

      if (fn === "issue_student_session_authorization_atomic") {
        const sid = String(args.p_session_id);
        const stid = String(args.p_student_id);
        const qrHash = String(args.p_qr_token_hash);
        if (dbState.attendance.some((a) => a.session_id === sid && a.student_id === stid)) {
          return { data: null, error: { message: "ALREADY_ATTENDED" } };
        }
        const replayed = Array.from(dbState.challenges.values()).some(
          (c) =>
            c.session_id === sid &&
            c.student_id === stid &&
            c.qr_token_hash === qrHash &&
            c.finalized_at !== null
        );
        if (replayed) {
          return { data: null, error: { message: "QR_TOKEN_REPLAYED" } };
        }
        for (const sa of dbState.sessionAuthorizations.values()) {
          if (sa.session_id === sid && sa.student_id === stid && !sa.revoked_at) {
            sa.revoked_at = new Date().toISOString();
            sa.revocation_reason = "superseded";
          }
        }
        const id = `80000000-0000-4000-8000-${String(dbState.sessionAuthorizations.size + 1).padStart(12, "0")}`;
        dbState.sessionAuthorizations.set(id, {
          id,
          session_id: sid,
          student_id: stid,
          instructor_id: String(args.p_instructor_id),
          token_hash: String(args.p_token_hash),
          initial_qr_step: Number(args.p_qr_step),
          initial_qr_token_hash: qrHash,
          expires_at: String(args.p_expires_at),
          revoked_at: null,
          revocation_reason: null,
        });
        return { data: id, error: null };
      }

      if (fn === "verify_student_session_authorization_atomic") {
        const sa = Array.from(dbState.sessionAuthorizations.values()).find(
          (r) => r.token_hash === args.p_token_hash
        );
        if (!sa) return { data: [{ status: "NOT_FOUND" }], error: null };
        if (sa.student_id !== args.p_student_id || sa.instructor_id !== args.p_instructor_id) {
          return { data: [{ auth_id: sa.id, status: "IDENTITY_MISMATCH" }], error: null };
        }
        if (sa.session_id !== args.p_session_id) {
          return { data: [{ auth_id: sa.id, status: "SESSION_MISMATCH" }], error: null };
        }
        if (sa.revoked_at) {
          return { data: [{ auth_id: sa.id, status: "REVOKED" }], error: null };
        }
        if (new Date(sa.expires_at).getTime() <= Date.now()) {
          sa.revoked_at = new Date().toISOString();
          return { data: [{ auth_id: sa.id, status: "EXPIRED" }], error: null };
        }
        return {
          data: [
            {
              auth_id: sa.id,
              status: "VALID",
              initial_qr_step: sa.initial_qr_step,
              initial_qr_token_hash: sa.initial_qr_token_hash,
              expires_at: sa.expires_at,
            },
          ],
          error: null,
        };
      }

      if (fn === "revoke_student_session_authorization_atomic") {
        for (const sa of dbState.sessionAuthorizations.values()) {
          if (sa.session_id === args.p_session_id && sa.student_id === args.p_student_id && !sa.revoked_at) {
            sa.revoked_at = new Date().toISOString();
            sa.revocation_reason = String(args.p_reason ?? "revoked");
          }
        }
        return { data: 1, error: null };
      }

      if (fn === "mark_attendance_challenge_in_flight") {
        return { data: true, error: null };
      }

      if (fn === "get_or_create_attendance_challenge_atomic") {
        const inst = dbState.instructors.get(String(args.p_instructor_id));
        if (!inst || inst.account_status !== "active") {
          return { data: null, error: { message: "INSTRUCTOR_SUSPENDED" } };
        }
        const sess = dbState.sessions.get(String(args.p_session_id));
        if (!sess || !sess.is_active || sess.closed_at !== null) {
          return { data: null, error: { message: "SESSION_CLOSED" } };
        }
        const stu = dbState.students.get(String(args.p_student_id));
        if (!stu || stu.instructor_id !== args.p_instructor_id || !stu.is_active) {
          return { data: null, error: { message: "STUDENT_INACTIVE" } };
        }
        const replayed = Array.from(dbState.challenges.values()).some(
          (c) =>
            c.session_id === args.p_session_id &&
            c.student_id === args.p_student_id &&
            c.qr_token_hash === args.p_qr_token_hash &&
            c.finalized_at !== null
        );
        if (replayed) {
          return { data: null, error: { message: "QR_TOKEN_REPLAYED" } };
        }
        const existing = Array.from(dbState.challenges.values()).find(
          (c) =>
            c.session_id === args.p_session_id &&
            c.student_id === args.p_student_id &&
            c.used_at === null &&
            c.finalized_at === null
        );
        if (
          existing &&
          !args.p_force_new &&
          existing.time_step === Number(args.p_time_step) &&
          new Date(existing.expires_at).getTime() > Date.now() + 5000
        ) {
          return {
            data: [
              {
                challenge_id: existing.id,
                time_step: existing.time_step,
                expires_at: existing.expires_at,
                reused: true,
                conflict: false,
              },
            ],
            error: null,
          };
        }
        const nowIso = new Date().toISOString();
        for (const c of dbState.challenges.values()) {
          if (
            c.session_id === args.p_session_id &&
            c.student_id === args.p_student_id &&
            c.used_at === null
          ) {
            c.used_at = nowIso;
          }
        }
        const id = `70000000-0000-4000-8000-${String(dbState.challenges.size + 1).padStart(12, "0")}`;
        dbState.challenges.set(id, {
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
        const inst = dbState.instructors.get(String(args.p_instructor_id));
        if (!inst || inst.account_status !== "active") {
          return { data: null, error: { message: "INSTRUCTOR_SUSPENDED" } };
        }
        const sess = dbState.sessions.get(String(args.p_session_id));
        if (!sess || !sess.is_active || sess.closed_at !== null) {
          return { data: null, error: { message: "SESSION_CLOSED" } };
        }
        const stu = dbState.students.get(String(args.p_student_id));
        if (!stu || stu.instructor_id !== args.p_instructor_id || !stu.is_active) {
          return { data: null, error: { message: "STUDENT_INACTIVE" } };
        }
        const replayed = Array.from(dbState.challenges.values()).some(
          (c) =>
            c.session_id === args.p_session_id &&
            c.student_id === args.p_student_id &&
            c.qr_token_hash === args.p_qr_token_hash &&
            c.finalized_at !== null
        );
        if (replayed) {
          return { data: null, error: { message: "QR_TOKEN_REPLAYED" } };
        }
        const nowIso = new Date().toISOString();
        for (const c of dbState.challenges.values()) {
          if (
            c.session_id === args.p_session_id &&
            c.student_id === args.p_student_id &&
            c.used_at === null
          ) {
            c.used_at = nowIso;
          }
        }
        const id = `70000000-0000-4000-8000-${String(dbState.challenges.size + 1).padStart(12, "0")}`;
        dbState.challenges.set(id, {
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
        const ch = dbState.challenges.get(String(args.p_challenge_id));
        const sess = ch ? dbState.sessions.get(ch.session_id) : undefined;
        const inst = sess ? dbState.instructors.get(sess.instructor_id) : undefined;
        if (
          !ch ||
          !sess ||
          !inst ||
          inst.account_status !== "active" ||
          !sess.is_active ||
          sess.closed_at !== null ||
          ch.session_id !== args.p_session_id ||
          ch.student_id !== args.p_student_id ||
          ch.used_at !== null ||
          ch.finalized_at !== null ||
          new Date(ch.expires_at).getTime() <= Date.now()
        ) {
          return { data: [], error: null };
        }
        ch.used_at = new Date().toISOString();
        return {
          data: [
            {
              time_step: ch.time_step,
              qr_step: ch.qr_step,
              expires_at: ch.expires_at,
            },
          ],
          error: null,
        };
      }

      if (fn === "record_attendance_attempt_failure") {
        const key = `${args.p_session_id}:${args.p_actor_key}`;
        const nowMs = Date.now();
        const cooldownSec = Number(args.p_cooldown_seconds ?? 30);
        const extendedAfter = Number(args.p_extended_after ?? 5);
        const extendedSec = Number(args.p_extended_seconds ?? 120);
        const decaySec = Number(args.p_decay_seconds ?? 600);

        const prev = dbState.attempts.get(key);
        const decayed =
          !prev || new Date(prev.updated_at).getTime() + decaySec * 1000 <= nowMs;
        const nextCount = decayed ? 1 : prev.fail_count + 1;
        const durationSec = nextCount >= extendedAfter ? extendedSec : cooldownSec;
        const prevLockMs = prev ? new Date(prev.locked_until).getTime() : 0;
        const nextLockMs = Math.max(prevLockMs, nowMs + durationSec * 1000);

        const next = {
          fail_count: nextCount,
          locked_started_at: new Date(nowMs).toISOString(),
          locked_until: new Date(nextLockMs).toISOString(),
          updated_at: new Date(nowMs).toISOString(),
        };
        dbState.attempts.set(key, next);
        return { data: [{ ...next, is_locked: nextLockMs > nowMs }], error: null };
      }

      if (fn === "finalize_student_attendance_atomic") {
        const inst = dbState.instructors.get(String(args.p_instructor_id));
        if (!inst || inst.account_status !== "active") {
          return { data: "INSTRUCTOR_SUSPENDED", error: null };
        }
        const sess = dbState.sessions.get(String(args.p_session_id));
        if (!sess || !sess.is_active || sess.closed_at !== null) {
          return { data: "SESSION_CLOSED", error: null };
        }
        const ch = dbState.challenges.get(String(args.p_challenge_id));
        if (
          !ch ||
          ch.session_id !== sess.id ||
          ch.student_id !== args.p_student_id ||
          ch.instructor_id !== args.p_instructor_id ||
          ch.used_at === null ||
          ch.finalized_at !== null ||
          new Date(ch.expires_at).getTime() + 5000 < Date.now()
        ) {
          return { data: "CHALLENGE_INVALID", error: null };
        }
        const stu = dbState.students.get(String(args.p_student_id));
        if (!stu || stu.instructor_id !== args.p_instructor_id) {
          return { data: "STUDENT_NOT_FOUND", error: null };
        }
        if (!stu.is_active) return { data: "STUDENT_INACTIVE", error: null };
        const enrolled = dbState.enrollments.some(
          (e) =>
            e.course_id === sess.course_id &&
            e.student_id === stu.id &&
            e.instructor_id === sess.instructor_id &&
            e.removed_at === null
        );
        if (!enrolled) return { data: "NOT_ENROLLED", error: null };
        if (stu.device_fingerprint && stu.device_fingerprint !== args.p_device_hash) {
          return { data: "DEVICE_MISMATCH", error: null };
        }
        if (!stu.device_fingerprint) {
          stu.device_fingerprint = String(args.p_device_hash);
        }
        ch.finalized_at = new Date().toISOString();
        const dup = dbState.attendance.some(
          (a) => a.session_id === sess.id && a.student_id === stu.id
        );
        if (dup) return { data: "ALREADY_ATTENDED", error: null };
        dbState.attendance.push({
          id: `att-${dbState.attendance.length + 1}`,
          session_id: sess.id,
          student_id: stu.id,
          instructor_id: sess.instructor_id,
        });
        return { data: "RECORDED", error: null };
      }

      if (fn === "platform_set_instructor_status") {
        const inst = dbState.instructors.get(String(args.p_instructor_id));
        if (!inst) return { data: null, error: { message: "INSTRUCTOR_NOT_FOUND" } };
        const status = args.p_status as "active" | "suspended";
        inst.account_status = status;
        const nowIso = new Date().toISOString();
        if (status === "suspended") {
          for (const s of dbState.sessions.values()) {
            if (s.instructor_id === inst.id && s.is_active) {
              s.is_active = false;
              s.closed_at = s.closed_at ?? nowIso;
            }
          }
          for (const c of dbState.challenges.values()) {
            if (c.instructor_id === inst.id && c.used_at === null) {
              c.used_at = nowIso;
            }
          }
        }
        return { data: null, error: null };
      }

      return { data: null, error: null };
    },

    from: (table: string) => {
      const filters: Array<{ op: "eq" | "is" | "not"; col: string; val: unknown }> = [];
      let action: "select" | "insert" | "update" = "select";
      let payload: Record<string, unknown> = {};

      const applyFilters = <T extends Record<string, unknown>>(rows: T[]): T[] =>
        rows.filter((row) =>
          filters.every((f) => {
            const actual = row[f.col];
            if (f.op === "eq") return actual === f.val;
            if (f.op === "is") return actual === f.val;
            if (f.op === "not" && f.val === null) return actual !== null && actual !== undefined;
            return true;
          })
        );

      const resolveRows = () => {
        if (table === "sessions") {
          const rows = Array.from(dbState.sessions.values()).map((s) => ({
            ...s,
            courses: { title: s.courseTitle },
            instructors: dbState.instructors.get(s.instructor_id) ?? {
              account_status: "suspended",
            },
          }));
          return applyFilters(rows);
        }
        if (table === "instructors") {
          return applyFilters(Array.from(dbState.instructors.values()));
        }
        if (table === "session_secrets") {
          return applyFilters(Array.from(dbState.secrets.values()));
        }
        if (table === "students") {
          return applyFilters(Array.from(dbState.students.values()));
        }
        if (table === "course_enrollments") {
          return applyFilters(dbState.enrollments);
        }
        if (table === "attendance") {
          return applyFilters(dbState.attendance);
        }
        if (table === "attendance_challenges") {
          return applyFilters(Array.from(dbState.challenges.values()));
        }
        if (table === "attendance_attempts") {
          const rows = Array.from(dbState.attempts.entries()).map(([k, v]) => {
            const sep = k.indexOf(":");
            return {
              session_id: k.slice(0, sep),
              actor_key: k.slice(sep + 1),
              ...v,
            };
          });
          return applyFilters(rows);
        }
        return [];
      };

      const builder: Record<string, unknown> = {
        select: () => builder,
        insert: (rows: Array<Record<string, unknown>>) => {
          action = "insert";
          payload = rows[0];
          return builder;
        },
        update: (p: Record<string, unknown>) => {
          action = "update";
          payload = p;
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
        not: (col: string, _op: string, val: unknown) => {
          filters.push({ op: "not", col, val });
          return builder;
        },
        limit: () => builder,
        single: async () => {
          if (action === "insert" && table === "attendance_challenges") {
            const id = `70000000-0000-4000-8000-${String(dbState.challenges.size + 1).padStart(12, "0")}`;
            dbState.challenges.set(id, {
              id,
              session_id: String(payload.session_id),
              student_id: String(payload.student_id),
              instructor_id: String(payload.instructor_id),
              time_step: Number(payload.time_step),
              qr_step: Number(payload.qr_step),
              qr_token_hash: String(payload.qr_token_hash),
              expires_at: String(payload.expires_at),
              used_at: null,
              finalized_at: null,
            });
            return { data: { id }, error: null };
          }
          const rows = resolveRows();
          return { data: rows[0] ?? null, error: null };
        },
        maybeSingle: async () => {
          const rows = resolveRows();
          return { data: rows[0] ?? null, error: null };
        },
        then: (resolve: (val: unknown) => void) => {
          if (action === "update" && table === "attendance_challenges") {
            for (const ch of dbState.challenges.values()) {
              const sid = filters.find((f) => f.col === "session_id")?.val;
              const stid = filters.find((f) => f.col === "student_id")?.val;
              if (ch.session_id === sid && ch.student_id === stid && ch.used_at === null) {
                ch.used_at = String(payload.used_at);
              }
            }
          }
          resolve({ data: null, error: null });
        },
      };

      return builder;
    },
  }),
}));

describe("Attendance Engine Security & Remediation (R2)", () => {
  let secretA: string;

  beforeEach(() => {
    vi.useRealTimers();
    clientState.ip = "198.51.100.10";
    clientState.vercelIp = null;
    clientState.deviceToken = "device-student-1";
    clientState.deviceJars.clear();
    dbState.rateLimitAllowed = true;
    dbState.instructors.clear();
    dbState.sessions.clear();
    dbState.secrets.clear();
    dbState.students.clear();
    dbState.enrollments.length = 0;
    dbState.attendance.length = 0;
    dbState.challenges.clear();
    dbState.attempts.clear();
    dbState.sessionAuthorizations.clear();

    secretA = generateSecret();
    const secretB = generateSecret();

    dbState.instructors.set(INSTRUCTOR_A, { id: INSTRUCTOR_A, account_status: "active" });
    dbState.sessions.set(SESSION_A, {
      id: SESSION_A,
      course_id: COURSE_A,
      instructor_id: INSTRUCTOR_A,
      is_active: true,
      opened_at: new Date().toISOString(),
      closed_at: null,
      courseTitle: "أمن المعلومات",
    });
    dbState.sessions.set(SESSION_B, {
      id: SESSION_B,
      course_id: COURSE_A,
      instructor_id: INSTRUCTOR_A,
      is_active: true,
      opened_at: new Date().toISOString(),
      closed_at: null,
      courseTitle: "شبكات الحاسب",
    });
    dbState.secrets.set(SESSION_A, {
      session_id: SESSION_A,
      instructor_id: INSTRUCTOR_A,
      secret_key: secretA,
    });
    dbState.secrets.set(SESSION_B, {
      session_id: SESSION_B,
      instructor_id: INSTRUCTOR_A,
      secret_key: secretB,
    });
    dbState.students.set(STUDENT_1, {
      id: STUDENT_1,
      instructor_id: INSTRUCTOR_A,
      student_code: "2025001",
      is_active: true,
      device_fingerprint: null,
    });
    dbState.students.set(STUDENT_2, {
      id: STUDENT_2,
      instructor_id: INSTRUCTOR_A,
      student_code: "2025002",
      is_active: true,
      device_fingerprint: null,
    });
    dbState.enrollments.push(
      { course_id: COURSE_A, student_id: STUDENT_1, instructor_id: INSTRUCTOR_A, removed_at: null },
      { course_id: COURSE_A, student_id: STUDENT_2, instructor_id: INSTRUCTOR_A, removed_at: null }
    );
  });

  it("enforces mandatory QR token across all 8 attack & happy scenarios", async () => {
    const { getSessionOptions, submitAttendance } = await import("@/app/actions/attendance");
    const validQr = generateQrToken(secretA, SESSION_A);

    // 1. Missing qt -> rejected
    const missingOpts = await getSessionOptions(SESSION_A, "2025001");
    expect(missingOpts.error).toContain("QR");

    // 2. Empty qt -> rejected
    const emptyOpts = await getSessionOptions(SESSION_A, "2025001", "   ");
    expect(emptyOpts.error).toContain("QR");

    // 3. Invalid format / tampered qt -> rejected
    const invalidOpts = await getSessionOptions(SESSION_A, "2025001", "12345.deadbeefdeadbeef");
    expect(invalidOpts.error).toContain("QR");

    // 4. Expired qt (2 windows ago) -> rejected
    const expiredQr = generateQrToken(secretA, SESSION_A, Date.now() - QR_PERIOD * 2 * 1000);
    const expiredOpts = await getSessionOptions(SESSION_A, "2025001", expiredQr);
    expect(expiredOpts.error).toContain("انتهت صلاحية رمز QR");

    // 5. Wrong-session qt -> rejected as invalid QR signature
    const wrongSessionQr = generateQrToken(secretA, SESSION_B);
    const wrongOpts = await getSessionOptions(SESSION_A, "2025001", wrongSessionQr);
    expect(wrongOpts.error).toContain("غير صالح");

    // 6. Valid qt -> issues challenge + submits OTP cleanly
    const validOpts = await getSessionOptions(SESSION_A, "2025001", validQr);
    expect(validOpts.options).toHaveLength(4);
    expect(validOpts.challengeId).toBeTruthy();

    // Unadmitted browser without continuation cookie or qt is rejected before consuming challenge!
    const savedDeviceToken = clientState.deviceToken;
    clientState.deviceToken = "unadmitted-attacker-browser";
    const submitNoQr = await submitAttendance(
      SESSION_A,
      "2025001",
      validOpts.options![0],
      validOpts.challengeId!,
      ""
    );
    expect(submitNoQr.success).toBe(false);
    expect(submitNoQr.error).toContain("QR");
    clientState.deviceToken = savedDeviceToken;

    const correctOtp = generateTOTP(secretA, getCurrentTimeStep());
    const ok = await submitAttendance(
      SESSION_A,
      "2025001",
      correctOtp,
      validOpts.challengeId!,
      validQr
    );
    expect(ok.success).toBe(true);

    // 7. Replaying same challengeId fails
    const replayChallenge = await submitAttendance(
      SESSION_A,
      "2025001",
      correctOtp,
      validOpts.challengeId!,
      validQr
    );
    expect(replayChallenge.success).toBe(false);

    // 8. Replaying finalized qr_token_hash for same student is blocked
    dbState.attendance.length = 0; // Even if attendance lookup were bypassed, qr_token_hash blocks replay
    const replayQrOpts = await getSessionOptions(SESSION_A, "2025001", validQr);
    expect(replayQrOpts.error).toContain("مسبقاً");
  });

  it("applies temporary auto-expiring cooldowns (no permanent block) and isolates NAT peers", async () => {
    const { getSessionOptions, submitAttendance } = await import("@/app/actions/attendance");
    const baseTime = Date.now();
    vi.useFakeTimers();
    vi.setSystemTime(baseTime);

    const qr = generateQrToken(secretA, SESSION_A, baseTime);

    // Wrong OTP attempt #1 -> 30s temporary cooldown, NEVER permanent blocked flag
    const opts1 = await getSessionOptions(SESSION_A, "2025001", qr);
    const correctOtp = generateTOTP(secretA, getCurrentTimeStep(baseTime));
    const wrongOtp = opts1.options!.find((o) => o !== correctOtp)!;

    const fail1 = await submitAttendance(SESSION_A, "2025001", wrongOtp, opts1.challengeId!, qr);
    expect(fail1.success).toBe(false);
    expect("blocked" in fail1).toBe(false);
    expect(fail1.cooldownUntilMs).toBeGreaterThan(baseTime);
    expect(fail1.cooldownUntilMs).toBeLessThanOrEqual(baseTime + 31_000);

    // During cooldown: same student/device cannot fetch options
    const duringCooldown = await getSessionOptions(SESSION_A, "2025001", qr);
    expect(duringCooldown.cooldownUntilMs).toBeGreaterThan(baseTime);

    // NAT safety: Student 2 sharing the exact same IP (198.51.100.10) with different device cookie is unaffected!
    clientState.deviceToken = "device-student-2";
    const student2Opts = await getSessionOptions(SESSION_A, "2025002", qr);
    expect(student2Opts.options).toHaveLength(4);
    expect(student2Opts.cooldownUntilMs).toBeUndefined();

    // Advance clock 31s -> Student 1 cooldown automatically expires without manual unlock!
    clientState.deviceToken = "device-student-1";
    vi.setSystemTime(baseTime + 31_000);
    const refreshedQr = generateQrToken(secretA, SESSION_A, baseTime + 31_000);
    const afterCooldown = await getSessionOptions(SESSION_A, "2025001", refreshedQr);
    expect(afterCooldown.options).toHaveLength(4);
    expect(afterCooldown.cooldownUntilMs).toBeUndefined();

    // Complete 4 more wrong attempts -> 5th triggers 120s temporary cooldown (still expires after 121s!)
    let t = baseTime + 31_000;
    for (let attempt = 2; attempt <= 5; attempt++) {
      const q = generateQrToken(secretA, SESSION_A, t);
      const o = await getSessionOptions(SESSION_A, "2025001", q);
      const cOtp = generateTOTP(secretA, getCurrentTimeStep(t));
      const wOtp = o.options!.find((x) => x !== cOtp)!;
      const failRes = await submitAttendance(SESSION_A, "2025001", wOtp, o.challengeId!, q);
      expect(failRes.success).toBe(false);
      if (attempt < 5) {
        t += 31_000;
      } else {
        expect(failRes.cooldownUntilMs).toBeGreaterThanOrEqual(t + 115_000);
        t += 121_000;
      }
      vi.setSystemTime(t);
    }

    // After 120s lock expires, Student 1 succeeds immediately with valid OTP!
    const finalQr = generateQrToken(secretA, SESSION_A, t);
    const finalOpts = await getSessionOptions(SESSION_A, "2025001", finalQr);
    const okRes = await submitAttendance(
      SESSION_A,
      "2025001",
      generateTOTP(secretA, getCurrentTimeStep(t)),
      finalOpts.challengeId!,
      finalQr
    );
    expect(okRes.success).toBe(true);
  });

  it("halts metadata, challenge creation, and submission immediately upon instructor suspension", async () => {
    const { getSessionMetadata, getSessionOptions, submitAttendance } = await import(
      "@/app/actions/attendance"
    );
    const qr = generateQrToken(secretA, SESSION_A);
    const opts = await getSessionOptions(SESSION_A, "2025001", qr);
    expect(opts.challengeId).toBeTruthy();

    // Suspend instructor (closes sessions & invalidates open challenges)
    const { createAdminSupabaseClient } = await import("@/lib/supabase/admin");
    await createAdminSupabaseClient().rpc("platform_set_instructor_status", {
      p_admin_user_id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
      p_instructor_id: INSTRUCTOR_A,
      p_status: "suspended",
      p_reason: "abuse",
    });

    const meta = await getSessionMetadata(SESSION_A);
    expect(meta.error).toContain("غير متاحة");

    const blockedOpts = await getSessionOptions(SESSION_A, "2025001", qr);
    expect(blockedOpts.error).toContain("غير متاحة");

    const blockedSubmit = await submitAttendance(
      SESSION_A,
      "2025001",
      generateTOTP(secretA, getCurrentTimeStep()),
      opts.challengeId!,
      qr
    );
    expect(blockedSubmit.success).toBe(false);

    // Reactivating does NOT reopen closed SESSION_A
    await createAdminSupabaseClient().rpc("platform_set_instructor_status", {
      p_admin_user_id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
      p_instructor_id: INSTRUCTOR_A,
      p_status: "active",
      p_reason: "cleared",
    });
    expect(dbState.sessions.get(SESSION_A)?.is_active).toBe(false);
    const stillClosedMeta = await getSessionMetadata(SESSION_A);
    expect(stillClosedMeta.error).toContain("غير متاحة");

    // Direct RPC check: suspending instructor between consume and finalize rejects cleanly with zero side-effects
    dbState.instructors.get(INSTRUCTOR_A)!.account_status = "active";
    const freshSessId = "30000000-0000-4000-8000-000000000009";
    dbState.sessions.set(freshSessId, {
      id: freshSessId,
      course_id: COURSE_A,
      instructor_id: INSTRUCTOR_A,
      is_active: true,
      opened_at: new Date().toISOString(),
      closed_at: null,
      courseTitle: "حماية الأنظمة",
    });
    const freshSecret = generateSecret();
    dbState.secrets.set(freshSessId, {
      session_id: freshSessId,
      instructor_id: INSTRUCTOR_A,
      secret_key: freshSecret,
    });
    const freshQr = generateQrToken(freshSecret, freshSessId);
    const freshOpts = await getSessionOptions(freshSessId, "2025001", freshQr);
    expect(freshOpts.challengeId).toBeTruthy();

    // Consume succeeds before suspension
    const admin = createAdminSupabaseClient();
    const consumed = await admin.rpc("consume_attendance_challenge", {
      p_challenge_id: freshOpts.challengeId!,
      p_session_id: freshSessId,
      p_student_id: STUDENT_1,
    });
    expect(consumed.data).toHaveLength(1);

    // Mid-flight suspension happens right before finalize runs
    await admin.rpc("platform_set_instructor_status", {
      p_admin_user_id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
      p_instructor_id: INSTRUCTOR_A,
      p_status: "suspended",
      p_reason: "mid-flight suspend",
    });

    const finalizeAfterSuspend = await admin.rpc("finalize_student_attendance_atomic", {
      p_session_id: freshSessId,
      p_student_id: STUDENT_1,
      p_instructor_id: INSTRUCTOR_A,
      p_challenge_id: freshOpts.challengeId!,
      p_device_hash: "should-not-bind",
      p_max_session_age_hours: 12,
    });
    expect(finalizeAfterSuspend.data).toBe("INSTRUCTOR_SUSPENDED");
    expect(dbState.students.get(STUDENT_1)?.device_fingerprint).toBeNull();
    expect(dbState.attendance).toHaveLength(0);

    // Challenge creation also blocked atomically when suspended
    const createSuspended = await admin.rpc("create_attendance_challenge_atomic", {
      p_session_id: freshSessId,
      p_student_id: STUDENT_1,
      p_instructor_id: INSTRUCTOR_A,
      p_time_step: getCurrentTimeStep(),
      p_qr_step: 1,
      p_qr_token_hash: "suspended-try",
      p_expires_at: new Date(Date.now() + 40_000).toISOString(),
    });
    expect(createSuspended.error?.message).toContain("INSTRUCTOR_SUSPENDED");
  });

  it("ignores spoofed XFF/X-Real-IP headers when proxy trust is absent (fails closed on IP)", async () => {
    const origHops = process.env.TRUSTED_PROXY_HOPS;
    const origHeader = process.env.TRUSTED_PROXY_HEADER;
    const origProxyIps = process.env.TRUSTED_PROXY_IPS;
    const origVercel = process.env.VERCEL;
    const origStrict = process.env.STRICT_TRUSTED_PROXY;
    delete process.env.TRUSTED_PROXY_HOPS;
    delete process.env.TRUSTED_PROXY_HEADER;
    delete process.env.TRUSTED_PROXY_IPS;
    delete process.env.VERCEL;

    try {
      const { getSessionOptions, submitAttendance } = await import("@/app/actions/attendance");
      const qr = generateQrToken(secretA, SESSION_A);

      // Attacker sends wrong OTP with forged X-Forwarded-For #1 -> gets device-bound cooldown
      clientState.ip = "198.51.100.1";
      const opts1 = await getSessionOptions(SESSION_A, "2025001", qr);
      const correctOtp = generateTOTP(secretA, getCurrentTimeStep());
      const wrongOtp = opts1.options!.find((o) => o !== correctOtp)!;

      const fail1 = await submitAttendance(SESSION_A, "2025001", wrongOtp, opts1.challengeId!, qr);
      expect(fail1.success).toBe(false);
      expect(fail1.cooldownUntilMs).toBeGreaterThan(Date.now());

      // Attacker rotates forged X-Forwarded-For #2 on same device -> cooldown CANNOT be bypassed!
      clientState.ip = "203.0.113.250";
      const rotated = await getSessionOptions(SESSION_A, "2025001", qr);
      expect(rotated.cooldownUntilMs).toBeGreaterThan(Date.now());

      // Under STRICT_TRUSTED_PROXY=true without proxy config -> fails closed immediately
      process.env.STRICT_TRUSTED_PROXY = "true";
      const strictDenied = await getSessionOptions(SESSION_A, "2025002", qr);
      expect(strictDenied.error).toContain("الشبكة الآمن");

      // With trusted proxy configured (VERCEL=1 + x-vercel-forwarded-for), strict mode succeeds
      process.env.VERCEL = "1";
      clientState.vercelIp = "203.0.113.77";
      const strictWithVercel = await getSessionOptions(SESSION_A, "2025002", qr);
      expect(strictWithVercel.options).toHaveLength(4);
    } finally {
      if (origHops !== undefined) process.env.TRUSTED_PROXY_HOPS = origHops;
      else delete process.env.TRUSTED_PROXY_HOPS;
      if (origHeader !== undefined) process.env.TRUSTED_PROXY_HEADER = origHeader;
      else delete process.env.TRUSTED_PROXY_HEADER;
      if (origProxyIps !== undefined) process.env.TRUSTED_PROXY_IPS = origProxyIps;
      else delete process.env.TRUSTED_PROXY_IPS;
      if (origVercel !== undefined) process.env.VERCEL = origVercel;
      else delete process.env.VERCEL;
      if (origStrict !== undefined) process.env.STRICT_TRUSTED_PROXY = origStrict;
      else delete process.env.STRICT_TRUSTED_PROXY;
    }
  });
});
