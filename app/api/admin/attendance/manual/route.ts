import { NextRequest, NextResponse } from "next/server";
import { requireActiveInstructor } from "@/lib/auth";
import { isValidUuid } from "@/lib/security";
import {
  fetchManualCandidatesForInstructor,
  recordManualAttendanceForInstructor,
} from "@/lib/instructor-attendance";

export const dynamic = "force-dynamic";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store, no-cache, must-revalidate",
};

export async function GET(request: NextRequest) {
  const auth = await requireActiveInstructor();
  if (!auth.ok) {
    return NextResponse.json(
      { candidates: [], error: auth.error },
      { status: 401, headers: NO_STORE_HEADERS }
    );
  }

  const sessionId = request.nextUrl.searchParams.get("sessionId")?.trim() ?? "";
  if (!isValidUuid(sessionId)) {
    return NextResponse.json(
      { candidates: [], error: "معرف الجلسة غير صالح." },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const result = await fetchManualCandidatesForInstructor(
    auth.context.supabase,
    sessionId,
    auth.context.userId
  );

  return NextResponse.json(result, {
    status: result.error ? 403 : 200,
    headers: NO_STORE_HEADERS,
  });
}

export async function POST(request: NextRequest) {
  const auth = await requireActiveInstructor();
  if (!auth.ok) {
    return NextResponse.json(
      { error: auth.error },
      { status: 401, headers: NO_STORE_HEADERS }
    );
  }

  let body: {
    sessionId?: unknown;
    studentId?: unknown;
    reason?: unknown;
    status?: unknown;
    notes?: unknown;
  };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "صيغة الطلب غير صالحة." },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const result = await recordManualAttendanceForInstructor(
    auth.context.supabase,
    auth.context.userId,
    {
      sessionId: typeof body.sessionId === "string" ? body.sessionId : "",
      studentId: typeof body.studentId === "string" ? body.studentId : "",
      reason: typeof body.reason === "string" ? body.reason : "",
      status: body.status === "absent" ? "absent" : "manual",
      notes: typeof body.notes === "string" ? body.notes : undefined,
    }
  );

  if ("error" in result) {
    return NextResponse.json(
      { error: result.error },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  return NextResponse.json(result, { status: 200, headers: NO_STORE_HEADERS });
}
