"use client";

import React, { useState, useEffect, useCallback } from "react";
import { useParams } from "next/navigation";
import {
  getSessionMetadata,
  getSessionOptions,
  registerStudentWebAuthnAction,
  requestStudentRecoveryAction,
  submitAttendance,
} from "@/app/actions/attendance";
import {
  isWebAuthnSupportedInBrowser,
  performWebAuthnAuthentication,
  performWebAuthnRegistration,
  type ClientWebAuthnAuthenticationOptions,
  type ClientWebAuthnRegistrationOptions,
} from "@/lib/webauthn-client";

export default function StudentAttendPage() {
  const { session_id } = useParams() as { session_id: string };

  const [studentCode, setStudentCode] = useState("");
  const [isCodeSaved, setIsCodeSaved] = useState(false);

  const [options, setOptions] = useState<string[]>([]);
  const [challengeId, setChallengeId] = useState("");
  const [courseTitle, setCourseTitle] = useState("");
  const [errorMsg, setErrorMsg] = useState("");
  const [success, setSuccess] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Server-driven anti-cheat states
  const [cooldownTime, setCooldownTime] = useState(0);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [qrToken, setQrToken] = useState<string | null>(null);
  const [hasCheckedUrl, setHasCheckedUrl] = useState(false);
  const [sessionUnavailableError, setSessionUnavailableError] = useState("");
  const [webAuthnRegOptions, setWebAuthnRegOptions] =
    useState<ClientWebAuthnRegistrationOptions | null>(null);
  const [webAuthnAuthOptions, setWebAuthnAuthOptions] =
    useState<ClientWebAuthnAuthenticationOptions | null>(null);
  const [webAuthnRegistering, setWebAuthnRegistering] = useState(false);
  const [unsupportedFallbackNotice, setUnsupportedFallbackNotice] = useState(false);
  const [recoveryStatus, setRecoveryStatus] = useState<string | null>(null);
  const [showRecoveryForm, setShowRecoveryForm] = useState(false);
  const [recoveryCategory, setRecoveryCategory] = useState<
    "browser_data_cleared" | "passkey_deleted" | "phone_changed" | "synced_account_lost" | "other"
  >("passkey_deleted");
  const [recoveryReason, setRecoveryReason] = useState("");
  const [recoveryBusy, setRecoveryBusy] = useState(false);
  const [recoveryFeedback, setRecoveryFeedback] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const qt = params.get("qt")?.trim() ?? "";
    if (qt) {
      setQrToken(qt);
    } else {
      setQrToken(null);
      setErrorMsg("يرجى مسح رمز QR الظاهر على شاشة المحاضر.");
    }
    setHasCheckedUrl(true);

    // Convenience-only prefill (never used as a security control)
    const savedCode = localStorage.getItem("hadarni_student_code");
    if (savedCode) {
      setStudentCode(savedCode);
      setIsCodeSaved(true);
    }

    getSessionMetadata(session_id).then((res) => {
      if (res.error) {
        if ("sessionUnavailable" in res && res.sessionUnavailable) {
          setSessionUnavailableError(res.error);
        }
        setErrorMsg(res.error);
      } else if (res.courseTitle) {
        setSessionUnavailableError("");
        setCourseTitle(res.courseTitle);
      }
    });
  }, [session_id]);

  const fetchOptions = useCallback(
    async (codeToCheck: string) => {
      const trimmed = codeToCheck.trim();
      if (!trimmed || !hasCheckedUrl) return;

      if (!qrToken) {
        setOptions([]);
        setChallengeId("");
        setErrorMsg("يرجى مسح رمز QR الظاهر على شاشة المحاضر.");
        return;
      }

      const webAuthnSupported = isWebAuthnSupportedInBrowser();
      const res = await getSessionOptions(session_id, trimmed, qrToken, {
        webAuthnSupported,
      });
      if (res.alreadyAttended) {
        setSuccess(true);
        setErrorMsg("");
        return;
      }
      if (res.cooldownUntilMs) {
        setCooldownTime(res.cooldownUntilMs);
        setNowMs(Date.now());
        setErrorMsg(res.error || "");
        return;
      }
      if ("recoveryStatus" in res) {
        setRecoveryStatus((res.recoveryStatus as string | null) ?? null);
      }
      if (res.error) {
        setOptions([]);
        setChallengeId("");
        setWebAuthnRegOptions(null);
        setWebAuthnAuthOptions(null);
        setErrorMsg(res.error);
        return;
      }
      if (res.requiresWebAuthnRegistration && res.webauthnRegistrationOptions) {
        setErrorMsg("");
        setOptions([]);
        setChallengeId("");
        setWebAuthnAuthOptions(null);
        setUnsupportedFallbackNotice(false);
        setWebAuthnRegOptions(res.webauthnRegistrationOptions);
        if (res.courseTitle) setCourseTitle(res.courseTitle);
        return;
      }
      if (res.options && res.challengeId) {
        setErrorMsg("");
        setWebAuthnRegOptions(null);
        setOptions(res.options);
        setChallengeId(res.challengeId);
        setWebAuthnAuthOptions(res.webauthnAuthOptions ?? null);
        setUnsupportedFallbackNotice(Boolean(res.webauthnUnsupportedFallback));
        if (res.courseTitle) setCourseTitle(res.courseTitle);
      }
    },
    [session_id, qrToken, hasCheckedUrl]
  );

  useEffect(() => {
    if (!hasCheckedUrl || !isCodeSaved || !studentCode.trim() || success) return;

    fetchOptions(studentCode);
    const interval = setInterval(() => {
      fetchOptions(studentCode);
    }, 20000);

    return () => clearInterval(interval);
  }, [hasCheckedUrl, isCodeSaved, studentCode, success, fetchOptions]);

  useEffect(() => {
    if (cooldownTime <= Date.now()) return;

    const timer = setInterval(() => {
      const current = Date.now();
      setNowMs(current);
      if (current >= cooldownTime) {
        setCooldownTime(0);
        if (isCodeSaved && studentCode.trim()) {
          fetchOptions(studentCode);
        }
      }
    }, 1000);

    return () => clearInterval(timer);
  }, [cooldownTime, isCodeSaved, studentCode, fetchOptions]);

  const handleSaveCode = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = studentCode.trim();
    if (!trimmed) return;
    setStudentCode(trimmed);
    setErrorMsg("");
    localStorage.setItem("hadarni_student_code", trimmed);
    setIsCodeSaved(true);
  };

  const handleRegisterDeviceWebAuthn = async () => {
    if (!webAuthnRegOptions || !qrToken || webAuthnRegistering) return;
    setWebAuthnRegistering(true);
    setErrorMsg("");
    try {
      const attestation = await performWebAuthnRegistration(webAuthnRegOptions);
      const res = await registerStudentWebAuthnAction(
        session_id,
        studentCode,
        qrToken,
        webAuthnRegOptions.challengeId,
        attestation
      );
      if ("error" in res) {
        setErrorMsg(res.error);
        if (res.cooldownUntilMs) {
          setCooldownTime(res.cooldownUntilMs);
          setNowMs(Date.now());
        }
        return;
      }
      setWebAuthnRegOptions(null);
      await fetchOptions(studentCode);
    } catch (err) {
      const errName = err instanceof Error ? err.name : "";
      if (errName === "NotAllowedError") {
        setErrorMsg("تم إلغاء التحقق من البصمة أو قفل الشاشة. يرجى المحاولة مرة أخرى لربط الجهاز.");
      } else {
        setErrorMsg("تعذر تسجيل مفتاح الجهاز. تأكد من تفعيل قفل الشاشة أو البصمة في المتصفح.");
      }
    } finally {
      setWebAuthnRegistering(false);
    }
  };

  const handleRequestRecovery = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!qrToken || !studentCode.trim() || recoveryBusy) return;
    setRecoveryBusy(true);
    setRecoveryFeedback(null);
    try {
      const res = await requestStudentRecoveryAction(
        session_id,
        studentCode,
        qrToken,
        recoveryCategory,
        recoveryReason
      );
      if ("error" in res) {
        setRecoveryFeedback({ type: "err", text: res.error });
        return;
      }
      setRecoveryStatus("pending");
      setRecoveryReason("");
      setShowRecoveryForm(false);
      setRecoveryFeedback({ type: "ok", text: res.message });
    } finally {
      setRecoveryBusy(false);
    }
  };

  const handleSelectOTP = async (otp: string) => {
    if (isSubmitting || cooldownTime > Date.now() || !challengeId || !qrToken) {
      return;
    }

    setIsSubmitting(true);
    setErrorMsg("");

    try {
      let webauthnAssertionPayload:
        | {
            challengeId: string;
            response: Awaited<ReturnType<typeof performWebAuthnAuthentication>>;
          }
        | undefined;

      if (webAuthnAuthOptions) {
        try {
          const assertion = await performWebAuthnAuthentication(webAuthnAuthOptions);
          webauthnAssertionPayload = {
            challengeId: webAuthnAuthOptions.challengeId,
            response: assertion,
          };
        } catch (err) {
          const errName = err instanceof Error ? err.name : "";
          setErrorMsg(
            errName === "NotAllowedError"
              ? "تم إلغاء توثيق الجهاز (البصمة/قفل الشاشة). يرجى إعادة الضغط على الرقم وتأكيد الهوية."
              : "تعذر توثيق الجهاز المسجل. تأكد من استخدام نفس الجهاز المسجل."
          );
          return;
        }
      }

      const res = await submitAttendance(
        session_id,
        studentCode,
        otp,
        challengeId,
        qrToken,
        webauthnAssertionPayload
      );

      if (res.success || res.alreadyAttended) {
        setSuccess(true);
        return;
      }

      setErrorMsg(res.error || "خطأ غير معروف");

      if (res.cooldownUntilMs) {
        setCooldownTime(res.cooldownUntilMs);
        setNowMs(Date.now());
        return;
      }

      if (res.needsRefresh) {
        await fetchOptions(studentCode);
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  if (success) {
    return (
      <div className="min-h-screen flex items-center justify-center p-4">
        <div className="glass-panel p-8 rounded-3xl text-center max-w-md bg-green-500/10 border-green-500/30">
          <h1 className="text-2xl font-bold text-green-600 mb-2">
            تم تسجيل الحضور بنجاح
          </h1>
          <p className="opacity-80">الكود: {studentCode}</p>
        </div>
      </div>
    );
  }

  if (sessionUnavailableError) {
    return (
      <div className="min-h-screen flex items-center justify-center p-4 bg-background">
        <div
          role="alert"
          className="glass-panel p-6 sm:p-8 rounded-3xl text-center max-w-md w-full border-red-500/30 bg-red-500/10 space-y-4"
        >
          <h1 className="text-2xl font-heading font-bold text-red-600 dark:text-red-400">
            تعذر فتح جلسة الحضور
          </h1>
          <p className="text-sm font-semibold leading-relaxed">{sessionUnavailableError}</p>
        </div>
      </div>
    );
  }

  const remainingCooldownSec = Math.max(
    0,
    Math.ceil((cooldownTime - nowMs) / 1000)
  );

  return (
    <div className="min-h-screen flex items-center justify-center p-4 bg-background">
      <div className="glass-panel p-6 sm:p-8 rounded-3xl w-full max-w-md">
        <div className="text-center mb-8">
          <h1 className="text-2xl font-heading font-bold text-blue-600 mb-1">
            تسجيل الحضور
          </h1>
          <p className="text-sm opacity-70 font-semibold">{courseTitle}</p>
        </div>

        {errorMsg && (
          <div
            role="alert"
            className="bg-red-500/20 text-red-600 dark:text-red-300 border border-red-500/30 p-3 rounded-xl text-sm mb-6 font-semibold"
          >
            {errorMsg}
          </div>
        )}

        {!isCodeSaved ? (
          <form onSubmit={handleSaveCode} className="space-y-4">
            <div>
              <label htmlFor="student-code-input" className="block mb-2 text-sm font-bold">
                الكود الجامعي
              </label>
              <input
                id="student-code-input"
                type="text"
                required
                className="w-full bg-black/5 dark:bg-white/5 border border-black/10 dark:border-white/10 rounded-xl p-3 text-center text-xl font-bold tracking-widest"
                value={studentCode}
                onChange={(e) => setStudentCode(e.target.value)}
                placeholder="مثال: 20210015"
              />
            </div>
            <button
              type="submit"
              className="w-full bg-blue-600 hover:bg-blue-700 text-white py-3 rounded-xl font-bold transition"
            >
              متابعة
            </button>
          </form>
        ) : (
          <div className="space-y-6">
            <div className="flex justify-between items-center text-sm font-bold border-b border-black/10 dark:border-white/10 pb-4">
              <span>
                الطالب: <span className="text-blue-500">{studentCode}</span>
              </span>
              <button
                onClick={() => {
                  setIsCodeSaved(false);
                  setOptions([]);
                  setChallengeId("");
                  setWebAuthnRegOptions(null);
                  setWebAuthnAuthOptions(null);
                  setUnsupportedFallbackNotice(false);
                  setRecoveryStatus(null);
                  setShowRecoveryForm(false);
                  setRecoveryFeedback(null);
                  setErrorMsg("");
                }}
                className="text-red-500 underline text-xs"
              >
                تغيير
              </button>
            </div>

            {remainingCooldownSec > 0 ? (
              <div className="text-center py-8 space-y-4">
                <p className="text-red-500 font-bold">الواجهة مجمدة مؤقتاً</p>
                <p className="font-mono text-2xl font-bold">
                  {remainingCooldownSec} ثانية
                </p>
              </div>
            ) : webAuthnRegOptions ? (
              <div className="space-y-4 rounded-2xl border border-blue-500/30 bg-blue-500/10 p-5 text-center">
                <h2 className="text-base font-extrabold text-blue-600 dark:text-blue-300">
                  توثيق وربط الجهاز (مرة واحدة)
                </h2>
                <p className="text-xs leading-relaxed opacity-85">
                  لحماية حضورك، قم بربط هذا الجهاز باستخدام البصمة أو Face ID أو قفل الشاشة. لا يمكن استخدام هذا المفتاح لطالب آخر في نفس الجلسة.
                </p>
                <p className="text-[11px] opacity-70">
                  ملاحظة: قد تتزامن مفاتيح المرور السحابية (Synced Passkeys) عبر أجهزتك الشخصية المسجلة على نفس الحساب السحابي.
                </p>
                <button
                  type="button"
                  disabled={webAuthnRegistering}
                  onClick={handleRegisterDeviceWebAuthn}
                  className="w-full rounded-xl bg-blue-600 hover:bg-blue-700 text-white py-3 text-sm font-bold transition disabled:opacity-50"
                >
                  {webAuthnRegistering ? "جاري ربط الجهاز..." : "ربط هذا الجهاز والمتابعة"}
                </button>
              </div>
            ) : options.length > 0 ? (
              <div className="space-y-4">
                {unsupportedFallbackNotice && (
                  <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs font-semibold text-amber-800 dark:text-amber-200">
                    متصفحك الحالي لا يدعم التوثيق البيومتري للأجهزة (WebAuthn). سيعمل التحقق عبر رمز QR وربط المتصفح، ولحماية أعلى يُنصح باستخدام Chrome أو Safari.
                  </div>
                )}
                <p className="text-center font-bold">
                  {webAuthnAuthOptions
                    ? "اختر الرقم المعروض على شاشة المدرج وأكّد بالبصمة/قفل الشاشة:"
                    : "اختر الرقم المعروض على شاشة المدرج الآن:"}
                </p>
                <div className="grid grid-cols-2 gap-3">
                  {options.map((opt) => (
                    <button
                      key={opt}
                      disabled={isSubmitting}
                      onClick={() => handleSelectOTP(opt)}
                      className="bg-black/5 hover:bg-blue-500/20 dark:bg-white/5 dark:hover:bg-blue-500/20 border border-black/10 dark:border-white/10 py-6 rounded-xl font-mono text-2xl font-bold tracking-widest transition disabled:opacity-50"
                    >
                      {opt}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <p className="text-center text-sm opacity-60 py-6">
                {hasCheckedUrl && !qrToken
                  ? "يرجى إعادة مسح رمز QR من شاشة المحاضر."
                  : "جاري التحقق من الجلسة وبيانات الطالب..."}
              </p>
            )}

            {recoveryFeedback && (
              <div
                role="alert"
                className={`rounded-xl border p-3 text-xs font-semibold ${
                  recoveryFeedback.type === "ok"
                    ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                    : "border-red-500/30 bg-red-500/10 text-red-600 dark:text-red-300"
                }`}
              >
                {recoveryFeedback.text}
              </div>
            )}

            {recoveryStatus === "pending" && (
              <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs font-semibold text-amber-800 dark:text-amber-200">
                طلب استعادة مفتاح الجهاز الخاص بك قيد المراجعة لدى المحاضر حالياً. إذا كان المفتاح ما زال محفوظاً في جهازك بعد مسح بيانات المتصفح يمكنك المتابعة به مباشرة.
              </div>
            )}

            {recoveryStatus === "rejected" && (
              <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-xs font-semibold text-red-700 dark:text-red-300">
                تم رفض آخر طلب استعادة من قِبل المحاضر. يرجى مراجعة المحاضر شخصياً.
              </div>
            )}

            {qrToken && (webAuthnAuthOptions || errorMsg) && recoveryStatus !== "pending" && (
              <div className="border-t border-black/10 dark:border-white/10 pt-3">
                <button
                  type="button"
                  onClick={() => {
                    setShowRecoveryForm((v) => !v);
                    setRecoveryFeedback(null);
                  }}
                  className="text-xs font-bold text-blue-600 dark:text-blue-400 hover:underline block mx-auto"
                >
                  {showRecoveryForm
                    ? "إخفاء نموذج استعادة مفتاح الجهاز"
                    : "فقدت مفتاح الجهاز أو غيّرت هاتفك؟ طلب استعادة"}
                </button>

                {showRecoveryForm && (
                  <form
                    onSubmit={handleRequestRecovery}
                    className="mt-3 space-y-3 rounded-2xl border border-black/10 dark:border-white/10 bg-black/5 dark:bg-white/5 p-4 text-right"
                  >
                    <p className="text-xs font-bold">طلب استعادة مفتاح الجهاز للمحاضر</p>
                    <p className="text-[11px] opacity-75 leading-relaxed">
                      ملاحظة: مسح بيانات المتصفح لا يحذف Passkey المحفوظ في نظام الهاتف أو iCloud/Google؛ يُطلب اعتماد المحاضر فقط عند حذف المفتاح فعلياً أو تغيير الهاتف.
                    </p>
                    <div>
                      <label htmlFor="recovery-category-select" className="block text-xs font-bold mb-1">
                        سبب الحالة
                      </label>
                      <select
                        id="recovery-category-select"
                        value={recoveryCategory}
                        onChange={(e) =>
                          setRecoveryCategory(
                            e.target.value as
                              | "browser_data_cleared"
                              | "passkey_deleted"
                              | "phone_changed"
                              | "synced_account_lost"
                              | "other"
                          )
                        }
                        className="w-full rounded-xl border border-black/10 dark:border-white/10 bg-white dark:bg-zinc-900 p-2 text-xs font-semibold"
                      >
                        <option value="passkey_deleted">تم حذف مفتاح المرور (Passkey) من الجهاز</option>
                        <option value="phone_changed">تم تغيير الهاتف أو الجهاز</option>
                        <option value="synced_account_lost">فقدان حساب المزامنة السحابي (iCloud/Google)</option>
                        <option value="browser_data_cleared">مسح بيانات المتصفح والمفتاح لا يظهر</option>
                        <option value="other">سبب آخر</option>
                      </select>
                    </div>
                    <div>
                      <label htmlFor="recovery-reason-input" className="block text-xs font-bold mb-1">
                        توضيح للطالب (يظهر للمحاضر)
                      </label>
                      <textarea
                        id="recovery-reason-input"
                        required
                        minLength={5}
                        maxLength={500}
                        rows={2}
                        value={recoveryReason}
                        onChange={(e) => setRecoveryReason(e.target.value)}
                        placeholder="اشرح باختصار سبب طلب إعادة ربط الجهاز..."
                        className="w-full rounded-xl border border-black/10 dark:border-white/10 bg-white dark:bg-zinc-900 p-2 text-xs"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={recoveryBusy}
                      className="w-full rounded-xl bg-amber-600 hover:bg-amber-700 text-white py-2 text-xs font-bold transition disabled:opacity-50"
                    >
                      {recoveryBusy ? "جاري إرسال الطلب..." : "إرسال طلب الاستعادة للمحاضر"}
                    </button>
                  </form>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
