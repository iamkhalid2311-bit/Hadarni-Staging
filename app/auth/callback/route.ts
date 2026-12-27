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
  const code = sp.get("code")?.trim() ?? "";
  const tokenHash = sp.get("token_hash")?.trim() ?? "";
  const otpTypeRaw = sp.get("type")?.trim() ?? "";
  const requestedNext = sp.get("next")?.trim() ?? "";

  // Only treat exact canonical local reset-password path or `type=recovery` as a recovery flow.
  const isRecoveryFlow =
    otpTypeRaw === "recovery" || requestedNext === ROUTES.resetPassword;

  if (supabaseError || errorCode) {
    const errorKey = errorCode === "otp_expired" ? "expired" : "invalid";
    if (isRecoveryFlow) {
      const resetErrUrl = new URL(ROUTES.resetPassword, canonicalOrigin);
      resetErrUrl.searchParams.set("error", errorKey);
      return NextResponse.redirect(resetErrUrl);
    }
    return NextResponse.redirect(
      buildLoginNoticeUrl(canonicalOrigin, {
        authError: errorKey,
      })
    );
  }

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
    if (isRecoveryFlow) {
      const resetErrUrl = new URL(ROUTES.resetPassword, canonicalOrigin);
      resetErrUrl.searchParams.set("error", "invalid");
      return NextResponse.redirect(resetErrUrl);
    }
    return NextResponse.redirect(
      buildLoginNoticeUrl(canonicalOrigin, { authError: "invalid" })
    );
  }

  if (!verifiedSessionUserId) {
    const lowerMsg = verificationErrorMessage.toLowerCase();
    const isCrossBrowserPkce =
      Boolean(code) &&
      (lowerMsg.includes("code verifier") || lowerMsg.includes("code_verifier"));

    if (isRecoveryFlow) {
      const resetErrUrl = new URL(ROUTES.resetPassword, canonicalOrigin);
      resetErrUrl.searchParams.set(
        "error",
        lowerMsg.includes("expired") ? "expired" : "invalid"
      );
      return NextResponse.redirect(resetErrUrl);
    }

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
    requestedNext: isRecoveryFlow ? "" : requestedNext,
  });

  if (!dest.ok) {
    return NextResponse.redirect(
      buildLoginNoticeUrl(canonicalOrigin, { authError: dest.reason })
    );
  }

  if (isRecoveryFlow) {
    return NextResponse.redirect(new URL(ROUTES.resetPassword, canonicalOrigin));
  }

  const targetUrl = new URL(dest.destination, canonicalOrigin);
  if (dest.role === "instructor" && !targetUrl.searchParams.has("confirmed")) {
    targetUrl.searchParams.set("confirmed", "1");
  }
  return NextResponse.redirect(targetUrl);
}
