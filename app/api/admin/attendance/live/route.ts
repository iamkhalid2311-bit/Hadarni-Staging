import { NextRequest, NextResponse } from "next/server";
import { assertInstructorOwnsSession, requireActiveInstructor } from "@/lib/auth";
import { isValidUuid } from "@/lib/security";
import {
  fetchInstructorEnrollmentRequests,
  fetchSessionAttendeesForInstructor,
  getSessionDisplayTokensForInstructor,
  reconcileExpiredSessions,
} from "@/lib/instructor-attendance";

export const dynamic = "force-dynamic";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store, no-cache, must-revalidate",
};

export async function GET(request: NextRequest) {
  const auth = await requireActiveInstructor();
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: 401, headers: NO_STORE_HEADERS });
  }

  const sessionId = request.nextUrl.searchParams.get("sessionId")?.trim() ?? "";
  if (!isValidUuid(sessionId)) {
    return NextResponse.json(
      { error: "معرف الجلسة غير صالح." },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const includeParam = request.nextUrl.searchParams.get("include")?.trim() ?? "otp,attendees,enrollment";
  const parts = new Set(
    includeParam
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
  );

  const { supabase, userId } = auth.context;
  let sessionCheck = await assertInstructorOwnsSession(supabase, sessionId, userId);
  if (!sessionCheck.ok) {
    return NextResponse.json(
      { error: "الجلسة غير موجودة أو غير مصرح بها." },
      { status: 403, headers: NO_STORE_HEADERS }
    );
  }

  if (sessionCheck.isExpired) {
    await reconcileExpiredSessions();
    const refreshed = await assertInstructorOwnsSession(supabase, sessionId, userId);
    if (refreshed.ok) {
      sessionCheck = refreshed;
    }
  }

  const wantOtp = parts.has("otp");
  const wantAttendees = parts.has("attendees");
  const wantEnrollment = parts.has("enrollment");

  const sessionMeta = {
    sessionOpenedAt: sessionCheck.openedAt ?? null,
    sessionExpiresAt: sessionCheck.expiresAt ?? null,
    sessionClosedAt: sessionCheck.closedAt ?? null,
    sessionClosed: !sessionCheck.isActive,
    sessionExpired: Boolean(sessionCheck.isExpired || sessionCheck.closeReason === "expired"),
    closeReason: sessionCheck.isExpired ? "expired" : (sessionCheck.closeReason ?? null),
    serverNowMs: Date.now(),
  };

  if (wantOtp && !sessionCheck.isActive) {
    return NextResponse.json(
      {
        error: sessionMeta.sessionExpired
          ? "انتهت مدة الجلسة وتم إغلاقها تلقائياً."
          : "الجلسة غير نشطة.",
        ...sessionMeta,
      },
      { status: 409, headers: NO_STORE_HEADERS }
    );
  }

  const [tokensRes, attendeesRes, enrollmentRes] = await Promise.all([
    wantOtp
      ? getSessionDisplayTokensForInstructor(sessionId, userId)
      : Promise.resolve(null),
    wantAttendees
      ? fetchSessionAttendeesForInstructor(supabase, sessionId, userId)
      : Promise.resolve(null),
    wantEnrollment
      ? fetchInstructorEnrollmentRequests(supabase, userId, sessionId)
      : Promise.resolve(null),
  ]);

  return NextResponse.json(
    {
      ok: true,
      ...sessionMeta,
      ...(tokensRes
        ? {
            otp: tokensRes.otp ?? "",
            qrToken: tokensRes.qrToken ?? "",
            timing: tokensRes.timing ?? null,
            otpError: tokensRes.error ?? null,
          }
        : {}),
      ...(attendeesRes ? { attendees: attendeesRes.attendees } : {}),
      ...(enrollmentRes && enrollmentRes.ok
        ? { enrollmentRequests: enrollmentRes.requests }
        : {}),
    },
    { status: 200, headers: NO_STORE_HEADERS }
  );
}
