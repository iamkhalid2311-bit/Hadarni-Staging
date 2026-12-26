import { NextRequest, NextResponse } from "next/server";
import { requireActiveInstructor } from "@/lib/auth";
import { extendSessionForInstructor } from "@/lib/instructor-attendance";
import { isValidUuid } from "@/lib/security";

export const dynamic = "force-dynamic";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store, no-cache, must-revalidate",
};

export async function POST(request: NextRequest) {
  const auth = await requireActiveInstructor();
  if (!auth.ok) {
    return NextResponse.json(
      { error: auth.error },
      { status: 401, headers: NO_STORE_HEADERS }
    );
  }

  let body: { sessionId?: unknown; extensionMinutes?: unknown } | null = null;
  try {
    body = (await request.json()) as {
      sessionId?: unknown;
      extensionMinutes?: unknown;
    };
  } catch {
    return NextResponse.json(
      { error: "صيغة الطلب غير صالحة." },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const sessionId = typeof body?.sessionId === "string" ? body.sessionId.trim() : "";
  const extensionMinutes = Number(body?.extensionMinutes);

  if (!isValidUuid(sessionId)) {
    return NextResponse.json(
      { error: "معرف الجلسة غير صالح." },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const result = await extendSessionForInstructor(
    auth.context.supabase,
    auth.context.userId,
    sessionId,
    extensionMinutes
  );

  if (!result.success) {
    return NextResponse.json(
      { error: result.error },
      { status: result.status, headers: NO_STORE_HEADERS }
    );
  }

  return NextResponse.json(
    {
      ok: true,
      sessionId: result.sessionId,
      previousExpiresAt: result.previousExpiresAt,
      newExpiresAt: result.newExpiresAt,
      extensionMinutes: result.extensionMinutes,
      extendedAt: result.extendedAt,
      serverNowMs: Date.now(),
    },
    { status: 200, headers: NO_STORE_HEADERS }
  );
}
