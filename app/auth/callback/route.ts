import { NextResponse, type NextRequest } from "next/server";
import type { EmailOtpType } from "@supabase/supabase-js";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { resolveCanonicalAppOrigin } from "@/lib/auth-origin";
import { resolvePostAuthDestination } from "@/lib/auth-destination";
import { ROUTES } from "@/lib/routes";

const ALLOWED_EMAIL_OTP_TYPES = new Set<EmailOtpType>([
  "signup",
  "email",
  "recovery",
  "invite",
  "email_change",
]);

function buildLoginNoticeUrl(
  origin: string,
  params: { authError?: string; confirmed?: string }
): URL {
  const url = new URL(ROUTES.login, origin);
  if (params.authError) url.searchParams.set("authError", params.authError);
  if (params.confirmed) url.searchParams.set("confirmed", params.confirmed);
  return url;
}

export async function GET(request: NextRequest) {
  const canonicalOrigin = resolveCanonicalAppOrigin(request.headers);
  if (!canonicalOrigin) {
    return NextResponse.json(
      { error: "تعذر التحقق من نطاق الاستضافة المعتمد لتأكيد الحساب." },
      { status: 500 }
    );
  }

  const sp = request.nextUrl.searchParams;
  const supabaseError = sp.get("error")?.trim();
  const errorCode = sp.get("error_code")?.trim();

  if (supabaseError || errorCode) {
    return NextResponse.redirect(
      buildLoginNoticeUrl(canonicalOrigin, {
        authError: errorCode === "otp_expired" ? "expired" : "invalid",
      })
    );
  }

  const code = sp.get("code")?.trim() ?? "";
  const tokenHash = sp.get("token_hash")?.trim() ?? "";
  const otpTypeRaw = sp.get("type")?.trim() ?? "";
  const requestedNext = sp.get("next")?.trim() ?? "";

  const supabase = await createServerSupabaseClient();

  let verifiedSessionUserId: string | null = null;
  let verificationErrorMessage = "";

  if (code) {
    const { data, error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error && data.session && data.user) {
      verifiedSessionUserId = data.user.id;
    } else {
      verificationErrorMessage = error?.message ?? "";
    }
  } else if (tokenHash && ALLOWED_EMAIL_OTP_TYPES.has(otpTypeRaw as EmailOtpType)) {
    const { data, error } = await supabase.auth.verifyOtp({
      token_hash: tokenHash,
      type: otpTypeRaw as EmailOtpType,
    });
    if (!error && data.session && data.user) {
      verifiedSessionUserId = data.user.id;
    } else {
      verificationErrorMessage = error?.message ?? "";
    }
  } else {
    return NextResponse.redirect(
      buildLoginNoticeUrl(canonicalOrigin, { authError: "invalid" })
    );
  }

  if (!verifiedSessionUserId) {
    const lowerMsg = verificationErrorMessage.toLowerCase();
    const isCrossBrowserPkce =
      Boolean(code) &&
      (lowerMsg.includes("code verifier") || lowerMsg.includes("code_verifier"));

    return NextResponse.redirect(
      buildLoginNoticeUrl(
        canonicalOrigin,
        isCrossBrowserPkce
          ? { confirmed: "external_browser" }
          : { authError: lowerMsg.includes("expired") ? "expired" : "invalid" }
      )
    );
  }

  const dest = await resolvePostAuthDestination({
    supabase,
    userId: verifiedSessionUserId,
    requestedNext,
  });

  if (!dest.ok) {
    return NextResponse.redirect(
      buildLoginNoticeUrl(canonicalOrigin, { authError: dest.reason })
    );
  }

  const targetUrl = new URL(dest.destination, canonicalOrigin);
  if (dest.role === "instructor" && !targetUrl.searchParams.has("confirmed")) {
    targetUrl.searchParams.set("confirmed", "1");
  }
  return NextResponse.redirect(targetUrl);
}
