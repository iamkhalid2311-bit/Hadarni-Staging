/**
 * Hadarni — Regression Tests for Live Attendance Sync, Reconciliation & Fast Manual Attendance
 */

import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  dedupeAttendeesByStudent,
  filterManualCandidates,
  mergeServerConfirmedAttendee,
  shouldApplyAttendanceSnapshot,
  type LiveAttendeeItem,
} from "@/lib/attendance-live";

const INST_A = "aaaaaaaa-0000-4000-8000-000000000001";
const INST_B = "bbbbbbbb-0000-4000-8000-000000000002";
const COURSE_A = "10000000-0000-4000-8000-000000000001";
const SESS_A = "30000000-0000-4000-8000-000000000001";
const STU_A = "20000000-0000-4000-8000-000000000001";
const STU_B = "20000000-0000-4000-8000-000000000002";

const db = {
  userId: INST_A as string | null,
  instructors: new Map<string, { id: string; name: string; account_status: "active" | "suspended" }>(),
  courses: new Map<string, { id: string; instructor_id: string; title: string; archived_at: string | null }>(),
  students: new Map<
    string,
    {
      id: string;
      instructor_id: string;
      student_code: string;
      name: string;
      academic_year: string | null;
      is_active: boolean;
    }
  >(),
  enrollments: new Array<{
    course_id: string;
    student_id: string;
    instructor_id: string;
    removed_at: string | null;
  }>(),
  sessions: new Map<
    string,
    { id: string; course_id: string; instructor_id: string; is_active: boolean; opened_at: string; closed_at: string | null }
  >(),
  secrets: new Map<string, { session_id: string; instructor_id: string; secret_key: string }>(),
  attendance: new Array<{
    id: string;
    session_id: string;
    course_id: string;
    student_id: string;
    instructor_id: string;
    status: string;
    attendance_source: string;
    manual_reason: string | null;
    recorded_at: string;
  }>(),
  enrollmentRequests: new Array<{
    id: string;
    instructor_id: string;
    session_id: string;
    course_id: string;
    student_id: string;
    status: string;
    expires_at: string | null;
    review_note: string | null;
    reviewed_at: string | null;
    consumed_at: string | null;
    created_at: string;
  }>(),
};

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminSupabaseClient: () => ({
    from: (table: string) => {
      if (table === "session_secrets") {
        const filters = new Map<string, unknown>();
        const builder = {
          select: () => builder,
          eq: (col: string, val: unknown) => {
            filters.set(col, val);
            return builder;
          },
          single: async () => {
            const row = db.secrets.get(String(filters.get("session_id")));
            if (!row || row.instructor_id !== filters.get("instructor_id")) {
              return { data: null, error: { message: "NOT_FOUND" } };
            }
            return { data: { secret_key: row.secret_key }, error: null };
          },
        };
        return builder;
      }
      throw new Error(`Unexpected admin table: ${table}`);
    },
  }),
}));

vi.mock("@/lib/supabase/server", () => ({
  createServerSupabaseClient: async () => ({
    auth: {
      getUser: async () => ({
        data: { user: db.userId ? { id: db.userId, email: "inst@hadarni.test" } : null },
        error: null,
      }),
    },
    from: (table: string) => {
      const filters: Array<{ op: string; col: string; val: unknown }> = [];
      const evalRows = () => {
        if (table === "instructors") return Array.from(db.instructors.values());
        if (table === "sessions") return Array.from(db.sessions.values());
        if (table === "students") return Array.from(db.students.values());
        if (table === "courses") return Array.from(db.courses.values());
        if (table === "webauthn_enrollment_requests") return [...db.enrollmentRequests];
        if (table === "course_enrollments") {
          return db.enrollments.map((e) => ({
            ...e,
            students: db.students.get(e.student_id) ?? null,
          }));
        }
        if (table === "attendance") {
          return [...db.attendance]
            .sort((a, b) => Date.parse(b.recorded_at) - Date.parse(a.recorded_at))
            .map((a) => ({
              ...a,
              students: db.students.get(a.student_id) ?? null,
            }));
        }
        return [];
      };

      const filtered = () =>
        evalRows().filter((row) =>
          filters.every((f) => {
            const val = (row as Record<string, unknown>)[f.col];
            if (f.op === "eq") return val === f.val;
            if (f.op === "is") return f.val === null ? val === null : val === f.val;
            return true;
          })
        );

      const builder: Record<string, unknown> = {
        select: () => builder,
        order: () => builder,
        limit: () => builder,
        eq: (col: string, val: unknown) => {
          filters.push({ op: "eq", col, val });
          return builder;
        },
        is: (col: string, val: unknown) => {
          filters.push({ op: "is", col, val });
          return builder;
        },
        maybeSingle: async () => ({ data: filtered()[0] ?? null, error: null }),
        single: async () => {
          const rows = filtered();
          return rows[0] ? { data: rows[0], error: null } : { data: null, error: { message: "NOT_FOUND" } };
        },
        then: (resolve: (value: { data: unknown[]; error: null }) => void) =>
          resolve({ data: filtered(), error: null }),
      };
      return builder;
    },
    rpc: async (fn: string, args: Record<string, unknown>) => {
      if (fn === "instructor_record_manual_attendance") {
        if (!db.userId) return { data: null, error: { message: "UNAUTHORIZED_INSTRUCTOR" } };
        const sess = db.sessions.get(String(args.p_session_id));
        if (!sess || sess.instructor_id !== db.userId) {
          return { data: null, error: { message: "SESSION_NOT_OWNED" } };
        }
        if (!sess.is_active || sess.closed_at) {
          return { data: null, error: { message: "SESSION_CLOSED" } };
        }
        const stu = db.students.get(String(args.p_student_id));
        if (!stu || stu.instructor_id !== db.userId) {
          return { data: null, error: { message: "STUDENT_NOT_OWNED" } };
        }
        if (!stu.is_active) {
          return { data: null, error: { message: "STUDENT_INACTIVE" } };
        }
        const enrolled = db.enrollments.some(
          (e) =>
            e.course_id === sess.course_id &&
            e.student_id === stu.id &&
            e.instructor_id === db.userId &&
            e.removed_at === null
        );
        if (!enrolled) {
          return { data: null, error: { message: "STUDENT_NOT_ENROLLED" } };
        }
        const dup = db.attendance.some(
          (a) => a.session_id === sess.id && a.student_id === stu.id
        );
        if (dup) {
          return { data: null, error: { message: "ALREADY_ATTENDED" } };
        }

        const recordedAt = new Date().toISOString();
        const attId = `att-${db.attendance.length + 1}`;
        const status = args.p_status === "absent" ? "absent" : "manual";
        db.attendance.push({
          id: attId,
          session_id: sess.id,
          course_id: sess.course_id,
          student_id: stu.id,
          instructor_id: db.userId,
          status,
          attendance_source: "manual",
          manual_reason: String(args.p_reason),
          recorded_at: recordedAt,
        });

        return {
          data: [
            {
              attendance_id: attId,
              session_id: sess.id,
              student_id: stu.id,
              status,
              attendance_source: "manual",
              recorded_at: recordedAt,
            },
          ],
          error: null,
        };
      }
      throw new Error(`Unexpected RPC: ${fn}`);
    },
  }),
}));

describe("Attendance Sync, Reconciliation & Fast Manual Attendance", () => {
  beforeEach(() => {
    db.userId = INST_A;
    db.instructors.clear();
    db.courses.clear();
    db.students.clear();
    db.enrollments.length = 0;
    db.sessions.clear();
    db.secrets.clear();
    db.attendance.length = 0;
    db.enrollmentRequests.length = 0;

    db.instructors.set(INST_A, { id: INST_A, name: "د. أحمد", account_status: "active" });
    db.instructors.set(INST_B, { id: INST_B, name: "د. سلمى", account_status: "active" });
    db.courses.set(COURSE_A, { id: COURSE_A, instructor_id: INST_A, title: "نظم التشغيل", archived_at: null });
    db.students.set(STU_A, {
      id: STU_A,
      instructor_id: INST_A,
      student_code: "2026010",
      name: "سامر امير موريس مهنى",
      academic_year: "الثالثة",
      is_active: true,
    });
    db.students.set(STU_B, {
      id: STU_B,
      instructor_id: INST_A,
      student_code: "2026001",
      name: "ساره ايمن ابو المكارم",
      academic_year: "الثالثة",
      is_active: true,
    });
    db.enrollments.push(
      { course_id: COURSE_A, student_id: STU_A, instructor_id: INST_A, removed_at: null },
      { course_id: COURSE_A, student_id: STU_B, instructor_id: INST_A, removed_at: null }
    );
    db.sessions.set(SESS_A, {
      id: SESS_A,
      course_id: COURSE_A,
      instructor_id: INST_A,
      is_active: true,
      opened_at: new Date().toISOString(),
      closed_at: null,
    });
    db.secrets.set(SESS_A, {
      session_id: SESS_A,
      instructor_id: INST_A,
      secret_key: "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP",
    });
  });

  it("1 & 4: commits student attendance and surfaces missed Realtime events cleanly on live reconciliation", async () => {
    const { GET: getLive } = await import("@/app/api/admin/attendance/live/route");

    // Simulate electronic attendance committed to DB while Realtime missed the frame
    db.attendance.push({
      id: "att-elec-1",
      session_id: SESS_A,
      course_id: COURSE_A,
      student_id: STU_A,
      instructor_id: INST_A,
      status: "present",
      attendance_source: "electronic",
      manual_reason: null,
      recorded_at: "2026-12-22T13:25:44.887Z",
    });

    const req = new NextRequest(
      `http://localhost/api/admin/attendance/live?sessionId=${SESS_A}&include=otp,attendees,enrollment`
    );
    const res = await getLive(req);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toContain("no-store");

    const body = (await res.json()) as {
      ok: boolean;
      otp: string;
      attendees: LiveAttendeeItem[];
    };
    expect(body.ok).toBe(true);
    expect(body.otp).toMatch(/^\d{4}$/);
    expect(body.attendees).toHaveLength(1);
    expect(body.attendees[0].students?.name).toBe("سامر امير موريس مهنى");
    expect(body.attendees[0].students?.student_code).toBe("2026010");
  });

  it("2 & 6: manual attendance records one row, returns authoritative attendee, and does not conceal existing electronic attendance", async () => {
    const { GET: getManual, POST: postManual } = await import(
      "@/app/api/admin/attendance/manual/route"
    );

    db.attendance.push({
      id: "att-elec-1",
      session_id: SESS_A,
      course_id: COURSE_A,
      student_id: STU_A,
      instructor_id: INST_A,
      status: "present",
      attendance_source: "electronic",
      manual_reason: null,
      recorded_at: "2026-12-22T13:25:44.887Z",
    });

    // Only STU_B remains eligible in manual candidates
    const candRes = await getManual(
      new NextRequest(`http://localhost/api/admin/attendance/manual?sessionId=${SESS_A}`)
    );
    expect(candRes.status).toBe(200);
    const candBody = (await candRes.json()) as { candidates: Array<{ id: string }> };
    expect(candBody.candidates.map((c) => c.id)).toEqual([STU_B]);

    // Record manual attendance for STU_B
    const postReq = new NextRequest("http://localhost/api/admin/attendance/manual", {
      method: "POST",
      body: JSON.stringify({
        sessionId: SESS_A,
        studentId: STU_B,
        reason: "تعذر مسح الهاتف",
        status: "manual",
      }),
    });
    const postRes = await postManual(postReq);
    expect(postRes.status).toBe(200);
    const postBody = (await postRes.json()) as {
      success: boolean;
      attendee: LiveAttendeeItem;
    };
    expect(postBody.success).toBe(true);
    expect(postBody.attendee.students?.id).toBe(STU_B);
    expect(postBody.attendee.students?.name).toBe("ساره ايمن ابو المكارم");

    // Merging authoritative manual row preserves electronic STU_A row as well
    const initialList: LiveAttendeeItem[] = [
      {
        status: "present",
        attendance_source: "electronic",
        manual_reason: null,
        recorded_at: "2026-12-22T13:25:44.887Z",
        students: {
          id: STU_A,
          name: "سامر امير موريس مهنى",
          student_code: "2026010",
          academic_year: "الثالثة",
        },
      },
    ];
    const merged = mergeServerConfirmedAttendee(initialList, postBody.attendee);
    expect(merged).toHaveLength(2);
    expect(merged.map((m) => m.students?.id)).toEqual([STU_B, STU_A]);
    expect(db.attendance).toHaveLength(2);
  });

  it("3 & 5: deduplicates overlapping Realtime/polling rows and prevents stale poll overwrite", () => {
    const rowOld: LiveAttendeeItem = {
      status: "present",
      attendance_source: "electronic",
      manual_reason: null,
      recorded_at: "2026-12-22T13:25:44.000Z",
      students: { id: STU_A, name: "سامر", student_code: "2026010", academic_year: null },
    };
    const rowDup: LiveAttendeeItem = {
      ...rowOld,
      recorded_at: "2026-12-22T13:25:45.000Z",
    };
    const deduped = dedupeAttendeesByStudent([rowOld, rowDup]);
    expect(deduped).toHaveLength(1);
    expect(deduped[0].recorded_at).toBe("2026-12-22T13:25:45.000Z");

    // Stale polling seq=3 arrives after manual/realtime seq=4 already applied
    expect(shouldApplyAttendanceSnapshot(3, 4)).toBe(false);
    expect(shouldApplyAttendanceSnapshot(4, 4)).toBe(false);
    expect(shouldApplyAttendanceSnapshot(5, 4)).toBe(true);

    // Client-side manual search filter
    expect(
      filterManualCandidates(
        [
          { id: STU_A, student_code: "2026010", name: "سامر امير", academic_year: "3" },
          { id: STU_B, student_code: "2026001", name: "ساره ايمن", academic_year: "3" },
        ],
        "2026001"
      )
    ).toHaveLength(1);
  });

  it("7 & 9: concurrent manual submissions record exactly one row and reject duplicate", async () => {
    const { POST: postManual } = await import("@/app/api/admin/attendance/manual/route");
    const makeReq = () =>
      new NextRequest("http://localhost/api/admin/attendance/manual", {
        method: "POST",
        body: JSON.stringify({
          sessionId: SESS_A,
          studentId: STU_B,
          reason: "تسجيل متزامن مكرر",
          status: "manual",
        }),
      });

    const [r1, r2] = await Promise.all([postManual(makeReq()), postManual(makeReq())]);
    const statuses = [r1.status, r2.status].sort();
    expect(statuses).toEqual([200, 400]);
    expect(db.attendance.filter((a) => a.student_id === STU_B)).toHaveLength(1);
  });

  it("8: blocks unauthenticated and cross-instructor access on live and manual endpoints", async () => {
    const { GET: getLive } = await import("@/app/api/admin/attendance/live/route");
    const { GET: getManual, POST: postManual } = await import(
      "@/app/api/admin/attendance/manual/route"
    );

    // Cross-instructor B cannot view A's live attendance or candidates or record manual attendance
    db.userId = INST_B;
    const crossLive = await getLive(
      new NextRequest(`http://localhost/api/admin/attendance/live?sessionId=${SESS_A}`)
    );
    expect(crossLive.status).toBe(403);

    const crossCand = await getManual(
      new NextRequest(`http://localhost/api/admin/attendance/manual?sessionId=${SESS_A}`)
    );
    expect(crossCand.status).toBe(403);

    const crossPost = await postManual(
      new NextRequest("http://localhost/api/admin/attendance/manual", {
        method: "POST",
        body: JSON.stringify({
          sessionId: SESS_A,
          studentId: STU_A,
          reason: "محاولة وصول متجاوزة",
        }),
      })
    );
    expect(crossPost.status).toBe(400);
    expect(db.attendance).toHaveLength(0);

    // Unauthenticated caller returns 401
    db.userId = null;
    const anonLive = await getLive(
      new NextRequest(`http://localhost/api/admin/attendance/live?sessionId=${SESS_A}`)
    );
    expect(anonLive.status).toBe(401);
  });
});
