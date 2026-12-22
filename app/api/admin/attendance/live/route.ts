import { NextRequest, NextResponse } from "next/server";
import { assertInstructorOwnsSession, requireActiveInstructor } from "@/lib/auth";
import { isValidUuid } from "@/lib/security";
import {
  fetchInstructorEnrollmentRequests,
  fetchSessionAttendeesForInstructor,
  getSessionDisplayTokensForInstructor,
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
  const sessionCheck = await assertInstructorOwnsSession(supabase, sessionId, userId);
  if (!sessionCheck.ok) {
    return NextResponse.json(
      { error: "الجلسة غير موجودة أو غير مصرح بها." },
      { status: 403, headers: NO_STORE_HEADERS }
    );
  }

  const wantOtp = parts.has("otp");
  const wantAttendees = parts.has("attendees");
  const wantEnrollment = parts.has("enrollment");

  if (wantOtp && !sessionCheck.isActive) {
    return NextResponse.json(
      { error: "الجلسة غير نشطة.", sessionClosed: true },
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
      serverNowMs: Date.now(),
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
