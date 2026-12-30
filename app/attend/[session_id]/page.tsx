"use client";

import React, { useState, useEffect, useCallback, useRef } from "react";
import { useParams } from "next/navigation";
import {
  checkFirstEnrollmentStatusAction,
  getSessionMetadata,
  getSessionOptions,
  registerStudentWebAuthnAction,
  requestFirstEnrollmentApprovalAction,
  requestStudentRecoveryAction,
  submitAttendance,
  type AttendanceTimingMetadata,
} from "@/app/actions/attendance";
import {
  isWebAuthnSupportedInBrowser,
  performWebAuthnAuthentication,
  performWebAuthnRegistration,
  type ClientWebAuthnAuthenticationOptions,
  type ClientWebAuthnRegistrationOptions,
} from "@/lib/webauthn-client";
import type { EnrollmentRequestStatus } from "@/lib/database.types";
import { InlineLoadingBanner, LoadingSpinner } from "@/components/ui/loading";
import { HadarniBrandMark } from "@/components/ui/hadarni-brand-mark";
import { ThemeToggle } from "@/components/theme-toggle";

export default function StudentAttendPage() {
  const { session_id } = useParams() as { session_id: string };

  const [studentCode, setStudentCode] = useState("");
  const [isCodeSaved, setIsCodeSaved] = useState(false);

  const [options, setOptions] = useState<string[]>([]);
  const [challengeId, setChallengeId] = useState("");
  const [courseTitle, setCourseTitle] = useState("");
  const [errorMsg, setErrorMsg] = useState("");
  const [attendanceOutcome, setAttendanceOutcome] = useState<
    "none" | "RECORDED" | "ALREADY_RECORDED"
  >("none");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [selectedOtp, setSelectedOtp] = useState<string | null>(null);
  const [loadingOptions, setLoadingOptions] = useState(false);
  const [optionsFetchError, setOptionsFetchError] = useState(false);
  const [refreshingStatus, setRefreshingStatus] = useState(false);

  // Server-driven anti-cheat & timing states
  const [cooldownTime, setCooldownTime] = useState(0);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [qrToken, setQrToken] = useState<string | null>(null);
  const qrTokenRef = useRef<string | null>(null);
  const [hasContinuation, setHasContinuation] = useState(false);
  const hasContinuationRef = useRef(false);
  const [requiresQrRescan, setRequiresQrRescan] = useState(false);
  const [hasCheckedUrl, setHasCheckedUrl] = useState(false);
  const [sessionUnavailableError, setSessionUnavailableError] = useState("");

  // Server-aligned TOTP & challenge lifecycle
  const clockOffsetMsRef = useRef(0);
  const [timing, setTiming] = useState<AttendanceTimingMetadata | null>(null);
  const [stepCountdownSec, setStepCountdownSec] = useState<number | null>(null);
  const [isChallengeExpired, setIsChallengeExpired] = useState(false);
  const isPausedForInteractionRef = useRef(false);

  // WebAuthn registration, first-enrollment governance, and recovery states
  const [webAuthnRegOptions, setWebAuthnRegOptions] =
    useState<ClientWebAuthnRegistrationOptions | null>(null);
  const [webAuthnAuthOptions, setWebAuthnAuthOptions] =
    useState<ClientWebAuthnAuthenticationOptions | null>(null);
  const [webAuthnRegistering, setWebAuthnRegistering] = useState(false);
  const [unsupportedFallbackNotice, setUnsupportedFallbackNotice] = useState(false);

  const [requiresFirstEnrollmentApproval, setRequiresFirstEnrollmentApproval] = useState(false);
  const [enrollmentStatus, setEnrollmentStatus] = useState<EnrollmentRequestStatus | "none">("none");
  const [enrollmentBusy, setEnrollmentBusy] = useState(false);
  const [enrollmentFeedback, setEnrollmentFeedback] = useState<{
    type: "ok" | "err";
    text: string;
  } | null>(null);
  const [enrollmentSuccessNotice, setEnrollmentSuccessNotice] = useState("");

  const [requiresRecoveryAuth, setRequiresRecoveryAuth] = useState(false);
  const [recoveryStatus, setRecoveryStatus] = useState<string | null>(null);
  const [showRecoveryForm, setShowRecoveryForm] = useState(false);
  const [recoveryCategory, setRecoveryCategory] = useState<
    "browser_data_cleared" | "passkey_deleted" | "phone_changed" | "synced_account_lost" | "other"
  >("passkey_deleted");
  const [recoveryReason, setRecoveryReason] = useState("");
  const [recoveryBusy, setRecoveryBusy] = useState(false);
  const [recoveryFeedback, setRecoveryFeedback] = useState<{
    type: "ok" | "err";
    text: string;
  } | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const qt = params.get("qt")?.trim() ?? "";
    if (qt) {
      qrTokenRef.current = qt;
      setQrToken(qt);
    } else {
      qrTokenRef.current = null;
      setQrToken(null);
      setErrorMsg("يرجى مسح رمز QR الظاهر على شاشة المحاضر.");
    }
    setHasCheckedUrl(true);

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

  // Keep pause ref synced whenever biometric prompt or form submission is active
  useEffect(() => {
    isPausedForInteractionRef.current =
      isSubmitting || webAuthnRegistering || cooldownTime > Date.now();
  }, [isSubmitting, webAuthnRegistering, cooldownTime]);

  const fetchOptions = useCallback(
    async (codeToCheck: string, opts?: { forceRefresh?: boolean }) => {
      const trimmed = codeToCheck.trim();
      if (!trimmed || !hasCheckedUrl) return;

      // After valid admission, use continuation authorization rather than retrying stale URL `qt`
      const tokenToSend = hasContinuationRef.current ? null : qrTokenRef.current;

      if (!tokenToSend && !hasContinuationRef.current) {
        setOptions([]);
        setChallengeId("");
        setTiming(null);
        setRequiresQrRescan(true);
        setErrorMsg("يرجى مسح رمز QR الظاهر على شاشة المحاضر.");
        return;
      }

      setLoadingOptions(true);
      setOptionsFetchError(false);
      try {
        const webAuthnSupported = isWebAuthnSupportedInBrowser();
        const res = await getSessionOptions(session_id, trimmed, tokenToSend, {
          webAuthnSupported,
          forceRefresh: opts?.forceRefresh,
        });

      if (
        ("status" in res && res.status === "ALREADY_RECORDED") ||
        res.alreadyAttended
      ) {
        setAttendanceOutcome("ALREADY_RECORDED");
        setErrorMsg("");
        return;
      }

      if ("continuationExpiresAtMs" in res && res.continuationExpiresAtMs) {
        hasContinuationRef.current = true;
        setHasContinuation(true);
        setRequiresQrRescan(false);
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

      if ("requiresQrRescan" in res && res.requiresQrRescan) {
        hasContinuationRef.current = false;
        setHasContinuation(false);
        setRequiresQrRescan(true);
        setOptions([]);
        setChallengeId("");
        setTiming(null);
        setWebAuthnRegOptions(null);
        setWebAuthnAuthOptions(null);
        setRequiresFirstEnrollmentApproval(false);
        setRequiresRecoveryAuth(false);
        setErrorMsg(res.error || "يرجى إعادة مسح رمز QR الظاهر على الشاشة.");
        return;
      }

      if ("requiresRecoveryAuthorization" in res && res.requiresRecoveryAuthorization) {
        setOptions([]);
        setChallengeId("");
        setTiming(null);
        setWebAuthnRegOptions(null);
        setWebAuthnAuthOptions(null);
        setRequiresFirstEnrollmentApproval(false);
        setRequiresRecoveryAuth(true);
        setShowRecoveryForm(res.recoveryStatus !== "pending");
        setErrorMsg(res.error || "");
        if (res.courseTitle) setCourseTitle(res.courseTitle);
        return;
      }

      if ("requiresFirstEnrollmentApproval" in res && res.requiresFirstEnrollmentApproval) {
        setOptions([]);
        setChallengeId("");
        setTiming(null);
        setWebAuthnRegOptions(null);
        setWebAuthnAuthOptions(null);
        setRequiresRecoveryAuth(false);
        setRequiresFirstEnrollmentApproval(true);
        setEnrollmentStatus(res.enrollmentStatus ?? "none");
        if (res.error) setErrorMsg(res.error);
        else setErrorMsg("");
        if (res.courseTitle) setCourseTitle(res.courseTitle);
        return;
      }

      if (res.error) {
        setOptions([]);
        setChallengeId("");
        setTiming(null);
        setWebAuthnRegOptions(null);
        setWebAuthnAuthOptions(null);
        setErrorMsg(res.error);
        return;
      }

      setRequiresFirstEnrollmentApproval(false);
      setRequiresRecoveryAuth(false);

      if (res.requiresWebAuthnRegistration && res.webauthnRegistrationOptions) {
        setErrorMsg("");
        setOptions([]);
        setChallengeId("");
        setTiming(null);
        setWebAuthnAuthOptions(null);
        setUnsupportedFallbackNotice(false);
        setEnrollmentStatus("approved");
        setEnrollmentFeedback(null);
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
        setIsChallengeExpired(false);

        if ("timing" in res && res.timing) {
          clockOffsetMsRef.current = res.timing.serverNowMs - Date.now();
          setTiming(res.timing);
          setStepCountdownSec(res.timing.remainingSeconds);
        } else {
          setTiming(null);
          setStepCountdownSec(null);
        }
        if (res.courseTitle) setCourseTitle(res.courseTitle);
      }
      } catch {
        setOptionsFetchError(true);
        setErrorMsg("تعذر الاتصال بالخادم للتحقق من الجلسة. تأكد من الإنترنت وأعد المحاولة.");
      } finally {
        setLoadingOptions(false);
      }
    },
    [session_id, hasCheckedUrl]
  );

  // Initial load on code save
  useEffect(() => {
    if (!hasCheckedUrl || !isCodeSaved || !studentCode.trim() || attendanceOutcome !== "none") {
      return;
    }
    fetchOptions(studentCode);
  }, [hasCheckedUrl, isCodeSaved, studentCode, attendanceOutcome, fetchOptions]);

  // Lightweight poll while waiting on instructor first-enrollment approval
  useEffect(() => {
    if (
      !hasCheckedUrl ||
      !isCodeSaved ||
      !studentCode.trim() ||
      attendanceOutcome !== "none" ||
      !requiresFirstEnrollmentApproval ||
      enrollmentStatus !== "pending" ||
      requiresQrRescan
    ) {
      return;
    }

    let cancelled = false;
    const pollApprovalStatus = async () => {
      if (cancelled || isPausedForInteractionRef.current) return;
      const tokenToSend = hasContinuationRef.current ? null : qrTokenRef.current;
      const res = await checkFirstEnrollmentStatusAction(
        session_id,
        studentCode,
        tokenToSend
      );
      if (cancelled) return;

      if (!res.ok) {
        if (res.status === "ALREADY_RECORDED" || res.alreadyAttended) {
          setAttendanceOutcome("ALREADY_RECORDED");
          setErrorMsg("");
          return;
        }
        if (res.requiresQrRescan) {
          hasContinuationRef.current = false;
          setHasContinuation(false);
          setRequiresQrRescan(true);
          setRequiresFirstEnrollmentApproval(false);
        }
        setEnrollmentFeedback({ type: "err", text: res.error });
        return;
      }

      if (res.continuationExpiresAtMs) {
        hasContinuationRef.current = true;
        setHasContinuation(true);
        setRequiresQrRescan(false);
      }

      if (res.requiresRecoveryAuthorization) {
        await fetchOptions(studentCode);
        return;
      }

      if (res.status === "approved" || res.recoveryApproved || res.hasActiveCredential) {
        setEnrollmentStatus("approved");
        setEnrollmentFeedback({
          type: "ok",
          text: "تمت موافقة المحاضر! جاري تجهيز خطوة ربط الجهاز...",
        });
        await fetchOptions(studentCode);
        return;
      }

      if (res.status === "rejected" || res.status === "expired") {
        setEnrollmentStatus(res.status);
        setEnrollmentFeedback(null);
      }
    };

    const timer = setInterval(pollApprovalStatus, 2500);

    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [
    hasCheckedUrl,
    isCodeSaved,
    studentCode,
    session_id,
    attendanceOutcome,
    requiresFirstEnrollmentApproval,
    enrollmentStatus,
    requiresQrRescan,
    fetchOptions,
  ]);

  // Server-aligned boundary renewal + countdown ticker (pauses during WebAuthn/submit!)
  useEffect(() => {
    if (
      !timing ||
      !isCodeSaved ||
      !studentCode.trim() ||
      attendanceOutcome !== "none" ||
      options.length === 0
    ) {
      return;
    }

    let cancelled = false;
    const serverNowAtResponse = Date.now() + clockOffsetMsRef.current;
    const msUntilBoundary = Math.max(400, timing.stepEndsAtMs - serverNowAtResponse + 250);

    const tick = setInterval(() => {
      const serverNow = Date.now() + clockOffsetMsRef.current;
      const remSec = Math.max(0, Math.ceil((timing.stepEndsAtMs - serverNow) / 1000));
      setStepCountdownSec(remSec);
      if (timing.challengeExpiresAtMs && serverNow > timing.challengeExpiresAtMs) {
        setIsChallengeExpired(true);
      }
    }, 500);

    const boundaryTimeout = setTimeout(() => {
      if (cancelled) return;
      if (isPausedForInteractionRef.current) {
        // Do not clobber an active biometric prompt or in-flight submit
        return;
      }
      fetchOptions(studentCode, { forceRefresh: true });
    }, msUntilBoundary);

    return () => {
      cancelled = true;
      clearInterval(tick);
      clearTimeout(boundaryTimeout);
    };
  }, [timing, isCodeSaved, studentCode, attendanceOutcome, options.length, fetchOptions]);

  useEffect(() => {
    if (cooldownTime <= Date.now()) return;

    const timer = setInterval(() => {
      const current = Date.now();
      setNowMs(current);
      if (current >= cooldownTime) {
        setCooldownTime(0);
        if (isCodeSaved && studentCode.trim()) {
          fetchOptions(studentCode, { forceRefresh: true });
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
    setAttendanceOutcome("none");
    setEnrollmentSuccessNotice("");
    hasContinuationRef.current = false;
    setHasContinuation(false);
    setRequiresQrRescan(false);
    localStorage.setItem("hadarni_student_code", trimmed);
    setIsCodeSaved(true);
  };

  const handleRequestFirstEnrollmentApproval = async () => {
    if (enrollmentBusy) return;
    const tokenToSend = hasContinuationRef.current ? null : qrTokenRef.current;
    if (!tokenToSend && !hasContinuationRef.current) {
      setErrorMsg("يرجى إعادة مسح رمز QR الظاهر على الشاشة أولاً.");
      return;
    }

    setEnrollmentBusy(true);
    setEnrollmentFeedback(null);
    setEnrollmentSuccessNotice("");
    setErrorMsg("");
    try {
      const res = await requestFirstEnrollmentApprovalAction(
        session_id,
        studentCode,
        tokenToSend
      );
      if ("error" in res) {
        if ("status" in res && (res.status === "ALREADY_RECORDED" || res.alreadyAttended)) {
          setAttendanceOutcome("ALREADY_RECORDED");
          setErrorMsg("");
          return;
        }
        if (res.requiresQrRescan) {
          hasContinuationRef.current = false;
          setHasContinuation(false);
          setRequiresQrRescan(true);
        }
        setEnrollmentFeedback({ type: "err", text: res.error });
        if (res.requiresRecoveryAuthorization) {
          await fetchOptions(studentCode);
        }
        return;
      }
      hasContinuationRef.current = true;
      setHasContinuation(true);
      setEnrollmentStatus(res.status);
      setEnrollmentFeedback({ type: "ok", text: res.message });
      if (res.status === "approved") {
        await fetchOptions(studentCode);
      }
    } catch {
      setEnrollmentFeedback({
        type: "err",
        text: "تعذر إرسال طلب الموافقة بسبب انقطاع الاتصال. حاول مرة أخرى.",
      });
    } finally {
      setEnrollmentBusy(false);
    }
  };

  const handleRegisterDeviceWebAuthn = async () => {
    if (!webAuthnRegOptions || webAuthnRegistering) return;
    const tokenToSend = hasContinuationRef.current ? null : qrTokenRef.current;
    if (!tokenToSend && !hasContinuationRef.current) {
      setRequiresQrRescan(true);
      setErrorMsg("يرجى إعادة مسح رمز QR الظاهر على الشاشة.");
      return;
    }

    setWebAuthnRegistering(true);
    isPausedForInteractionRef.current = true;
    setErrorMsg("");
    setEnrollmentSuccessNotice("");
    try {
      const attestation = await performWebAuthnRegistration(webAuthnRegOptions);
      const res = await registerStudentWebAuthnAction(
        session_id,
        studentCode,
        tokenToSend,
        webAuthnRegOptions.challengeId,
        attestation
      );
      if ("error" in res) {
        setErrorMsg(res.error);
        if (res.requiresQrRescan) {
          hasContinuationRef.current = false;
          setHasContinuation(false);
          setRequiresQrRescan(true);
          return;
        }
        if (res.cooldownUntilMs) {
          setCooldownTime(res.cooldownUntilMs);
          setNowMs(Date.now());
          return;
        }
        await fetchOptions(studentCode);
        return;
      }
      setWebAuthnRegOptions(null);
      setEnrollmentStatus("consumed");
      setEnrollmentSuccessNotice(
        "تم تسجيل مفتاح الجهاز بنجاح! اختر رمز التحضور الظاهر على الشاشة لإكمال الحضور."
      );
      await fetchOptions(studentCode, { forceRefresh: true });
    } catch (err) {
      const errName = err instanceof Error ? err.name : "";
      if (errName === "NotAllowedError") {
        setErrorMsg(
          "تم إلغاء التحقق من البصمة أو انتهت نافذة التوثيق. يمكنك الضغط على الزر لإعادة المحاولة."
        );
      } else if (errName === "InvalidStateError") {
        setErrorMsg("يوجد مفتاح مسجل مسبقاً لهذا الحساب على هذا الجهاز.");
      } else if (errName === "SecurityError") {
        setErrorMsg("خطأ في نطاق الأمان (Origin / RP ID). تأكد من فتح الرابط الرسمي للموقع.");
      } else if (errName === "NotSupportedError") {
        setErrorMsg("المتصفح أو الجهاز لا يدعم إنشاء مفتاح WebAuthn بالخصائص المطلوبة.");
      } else {
        setErrorMsg("تعذر تسجيل مفتاح الجهاز. تأكد من تفعيل قفل الشاشة أو البصمة في المتصفح.");
      }
    } finally {
      setWebAuthnRegistering(false);
      isPausedForInteractionRef.current = false;
    }
  };

  const handleRequestRecovery = async (e: React.FormEvent) => {
    e.preventDefault();
    const tokenToSend = hasContinuationRef.current ? null : qrTokenRef.current;
    if ((!tokenToSend && !hasContinuationRef.current) || !studentCode.trim() || recoveryBusy) return;
    setRecoveryBusy(true);
    setRecoveryFeedback(null);
    try {
      const res = await requestStudentRecoveryAction(
        session_id,
        studentCode,
        tokenToSend,
        recoveryCategory,
        recoveryReason
      );
      if ("error" in res) {
        if (
          ("status" in res && res.status === "ALREADY_RECORDED") ||
          ("alreadyAttended" in res && res.alreadyAttended)
        ) {
          setAttendanceOutcome("ALREADY_RECORDED");
          setErrorMsg("");
          return;
        }
        if (res.requiresQrRescan) {
          hasContinuationRef.current = false;
          setHasContinuation(false);
          setRequiresQrRescan(true);
        }
        setRecoveryFeedback({ type: "err", text: res.error });
        return;
      }
      setRecoveryStatus("pending");
      setRecoveryReason("");
      setShowRecoveryForm(false);
      setRecoveryFeedback({ type: "ok", text: res.message });
    } catch {
      setRecoveryFeedback({
        type: "err",
        text: "تعذر إرسال طلب الاستعادة بسبب مشكلة في الشبكة. حاول مرة أخرى.",
      });
    } finally {
      setRecoveryBusy(false);
    }
  };

  const handleSelectOTP = async (otp: string) => {
    const tokenToSend = hasContinuationRef.current ? null : qrTokenRef.current;
    if (
      isSubmitting ||
      cooldownTime > Date.now() ||
      !challengeId ||
      (!tokenToSend && !hasContinuationRef.current)
    ) {
      return;
    }

    setIsSubmitting(true);
    setSelectedOtp(otp);
    isPausedForInteractionRef.current = true;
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
          const serverNow = Date.now() + clockOffsetMsRef.current;
          const expiredDuringPrompt =
            Boolean(timing?.challengeExpiresAtMs && serverNow > timing.challengeExpiresAtMs);

          if (expiredDuringPrompt) {
            setErrorMsg("انتهت مهلة التحدي أثناء التحقق البيومتري، جاري تحديث الخيارات...");
            await fetchOptions(studentCode, { forceRefresh: true });
            return;
          }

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
        tokenToSend,
        webauthnAssertionPayload
      );

      if (
        ("status" in res && res.status === "ALREADY_RECORDED") ||
        res.alreadyAttended
      ) {
        setAttendanceOutcome("ALREADY_RECORDED");
        setErrorMsg("");
        return;
      }

      if (res.success) {
        setAttendanceOutcome("RECORDED");
        setErrorMsg("");
        return;
      }

      setErrorMsg(res.error || "خطأ غير معروف");

      if ("requiresQrRescan" in res && res.requiresQrRescan) {
        setHasContinuation(false);
        setRequiresQrRescan(true);
        setOptions([]);
        setChallengeId("");
        return;
      }

      if (res.cooldownUntilMs) {
        setCooldownTime(res.cooldownUntilMs);
        setNowMs(Date.now());
        return;
      }

      if (res.needsRefresh) {
        await fetchOptions(studentCode, { forceRefresh: true });
      }
    } catch {
      setErrorMsg("تعذر إرسال الحضور بسبب خطأ في الشبكة. يرجى المحاولة مرة أخرى.");
    } finally {
      setIsSubmitting(false);
      setSelectedOtp(null);
      isPausedForInteractionRef.current = false;
    }
  };

  if (attendanceOutcome === "RECORDED") {
    return (
      <div className="min-h-screen flex items-center justify-center p-4 bg-background text-foreground">
        <div className="w-full max-w-md rounded-3xl border border-emerald-500/40 bg-emerald-50 dark:bg-emerald-950/60 p-8 text-center text-slate-900 dark:text-slate-50 shadow-xl space-y-2">
          <h1 className="text-2xl font-bold text-emerald-700 dark:text-emerald-300">
            تم تسجيل الحضور بنجاح
          </h1>
          <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">
            الكود: {studentCode}
          </p>
        </div>
      </div>
    );
  }

  if (attendanceOutcome === "ALREADY_RECORDED") {
    return (
      <div className="min-h-screen flex items-center justify-center p-4 bg-background text-foreground">
        <div
          role="status"
          className="w-full max-w-md rounded-3xl border border-blue-500/40 bg-blue-50 dark:bg-slate-900 p-8 text-center text-slate-900 dark:text-slate-50 shadow-xl space-y-3"
        >
          <h1 className="text-2xl font-bold text-blue-700 dark:text-blue-300">
            تم تسجيل حضورك مسبقًا لهذه الجلسة.
          </h1>
          <p className="text-sm font-semibold text-slate-700 dark:text-slate-300">
            لا تحتاج إلى تسجيل الحضور مرة أخرى.
          </p>
          <p className="text-xs font-mono text-slate-600 dark:text-slate-400">
            الكود: {studentCode}
          </p>
        </div>
      </div>
    );
  }

  if (sessionUnavailableError) {
    return (
      <div className="min-h-screen flex items-center justify-center p-4 bg-background">
        <div
          role="alert"
          className="hd-surface p-6 sm:p-8 rounded-2xl text-center max-w-md w-full border-red-500/30 bg-red-500/10 space-y-4"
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
    <div dir="rtl" className="min-h-screen flex flex-col items-center justify-center p-4 relative bg-[var(--hd-canvas)] text-[var(--hd-ink)]">
      <div className="absolute top-5 left-5">
        <ThemeToggle />
      </div>
      <div className="hd-surface p-6 sm:p-8 rounded-[22px] w-full max-w-md">
        <div className="text-center mb-7 space-y-2 flex flex-col items-center">
          <HadarniBrandMark size={64} priority />
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-[var(--hd-ink)]">
            تسجيل الحضور
          </h1>
          <p className="text-xs sm:text-sm text-[var(--hd-ink-muted)] font-semibold">{courseTitle}</p>
        </div>

        {errorMsg && (
          <div
            role="alert"
            className="bg-rose-500/10 text-rose-700 dark:text-rose-200 border border-rose-500/30 p-3 rounded-2xl text-sm mb-6 font-semibold"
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
                className="hd-input w-full min-h-[48px] rounded-[10px] p-3 text-center text-xl font-bold tracking-widest"
                value={studentCode}
                onChange={(e) => setStudentCode(e.target.value)}
                placeholder="مثال: 20210015"
              />
            </div>
            <button
              type="submit"
              className="hd-btn-primary w-full min-h-[44px] rounded-[10px] font-bold"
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
                  hasContinuationRef.current = false;
                  setHasContinuation(false);
                  setRequiresQrRescan(false);
                  setOptions([]);
                  setChallengeId("");
                  setTiming(null);
                  setStepCountdownSec(null);
                  setWebAuthnRegOptions(null);
                  setWebAuthnAuthOptions(null);
                  setRequiresFirstEnrollmentApproval(false);
                  setRequiresRecoveryAuth(false);
                  setUnsupportedFallbackNotice(false);
                  setRecoveryStatus(null);
                  setShowRecoveryForm(false);
                  setRecoveryFeedback(null);
                  setEnrollmentFeedback(null);
                  setEnrollmentSuccessNotice("");
                  setErrorMsg("");
                }}
                className="inline-flex min-h-[36px] items-center rounded-[8px] px-2.5 text-xs font-bold text-red-600 dark:text-red-400 hover:bg-red-500/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--hd-accent)] transition"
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
            ) : requiresFirstEnrollmentApproval ? (
              <div className="space-y-4 rounded-2xl border border-amber-500/30 bg-amber-500/10 p-5 text-center">
                <h2 className="text-base font-extrabold text-amber-700 dark:text-amber-300">
                  مطلوب موافقة المحاضر لتسجيل الجهاز لأول مرة
                </h2>
                <p className="text-xs leading-relaxed opacity-85">
                  لحماية حسابك ومنع تسجيل أي هاتف بالإنابة عنك، يتطلب ربط جهازك لأول مرة موافقة مباشرة من محاضر المادة لهذه الجلسة.
                </p>
                {enrollmentStatus === "pending" && (
                  <div className="space-y-2">
                    <div className="rounded-xl border border-blue-500/30 bg-blue-500/10 p-3 text-xs font-bold text-blue-700 dark:text-blue-300">
                      طلب تسجيل جهازك قيد انتظار موافقة المحاضر... سيتم تحديث الشاشة تلقائياً فور الاعتماد دون الحاجة لإعادة مسح QR.
                    </div>
                    <button
                      type="button"
                      disabled={refreshingStatus}
                      aria-busy={refreshingStatus}
                      onClick={async () => {
                        setRefreshingStatus(true);
                        try {
                          await fetchOptions(studentCode);
                        } finally {
                          setRefreshingStatus(false);
                        }
                      }}
                      className="inline-flex items-center justify-center gap-1.5 text-xs font-bold text-[var(--hd-accent)] hover:underline disabled:opacity-50"
                    >
                      {refreshingStatus && <LoadingSpinner size="xs" />}
                      <span>{refreshingStatus ? "جاري التحديث..." : "تحديث الحالة الآن"}</span>
                    </button>
                  </div>
                )}
                {enrollmentStatus === "approved" && (
                  <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs font-bold text-emerald-700 dark:text-emerald-300">
                    تمت موافقة المحاضر! جاري تجهيز تحدي ربط الجهاز...
                  </div>
                )}
                {enrollmentStatus === "rejected" && (
                  <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-xs font-bold text-red-700 dark:text-red-300">
                    تم رفض طلب التسجيل السابق من المحاضر. يرجى التوجه للمحاضر شخصياً.
                  </div>
                )}
                {enrollmentStatus === "expired" && (
                  <div className="rounded-xl border border-amber-500/30 bg-amber-500/15 p-3 text-xs font-bold text-amber-800 dark:text-amber-200">
                    انتهت مهلة الطلب أو الموافقة السابقة. يمكنك إرسال طلب جديد الآن.
                  </div>
                )}
                {enrollmentFeedback && (
                  <div
                    role="alert"
                    className={`rounded-xl border p-2.5 text-xs font-semibold ${
                      enrollmentFeedback.type === "ok"
                        ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                        : "border-red-500/30 bg-red-500/10 text-red-600 dark:text-red-300"
                    }`}
                  >
                    {enrollmentFeedback.text}
                  </div>
                )}
                {enrollmentStatus !== "pending" && enrollmentStatus !== "approved" && (
                  <button
                    type="button"
                    disabled={enrollmentBusy}
                    aria-busy={enrollmentBusy}
                    onClick={handleRequestFirstEnrollmentApproval}
                    className="w-full inline-flex items-center justify-center gap-2 rounded-xl hd-btn-primary py-3 text-sm font-bold transition disabled:opacity-50"
                  >
                    {enrollmentBusy && <LoadingSpinner size="sm" />}
                    <span>
                      {enrollmentBusy
                        ? "جاري إرسال الطلب..."
                        : "طلب موافقة المحاضر لربط الجهاز"}
                    </span>
                  </button>
                )}
              </div>
            ) : webAuthnRegOptions ? (
              <div className="space-y-4 rounded-2xl border border-blue-500/30 bg-blue-500/10 p-5 text-center">
                <div className="inline-flex items-center gap-1.5 rounded-md bg-emerald-500/15 px-2.5 py-1 text-xs font-extrabold text-emerald-700 dark:text-emerald-300">
                  تمت موافقة المحاضر — جاهز لتسجيل الجهاز
                </div>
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
                  aria-busy={webAuthnRegistering}
                  onClick={handleRegisterDeviceWebAuthn}
                  className="w-full inline-flex items-center justify-center gap-2 rounded-xl hd-btn-primary py-3 text-sm font-bold transition disabled:opacity-50"
                >
                  {webAuthnRegistering && <LoadingSpinner size="sm" />}
                  <span>
                    {webAuthnRegistering ? "جاري تسجيل مفتاح الجهاز..." : "ربط هذا الجهاز والمتابعة"}
                  </span>
                </button>
              </div>
            ) : options.length > 0 ? (
              <div className="space-y-4">
                {enrollmentSuccessNotice && (
                  <div
                    role="status"
                    className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs font-bold text-emerald-700 dark:text-emerald-300"
                  >
                    {enrollmentSuccessNotice}
                  </div>
                )}
                {unsupportedFallbackNotice && (
                  <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs font-semibold text-amber-800 dark:text-amber-200">
                    متصفحك الحالي لا يدعم التوثيق البيومتري للأجهزة (WebAuthn). سيعمل التحقق عبر رمز QR وربط المتصفح، ولحماية أعلى يُنصح باستخدام Chrome أو Safari.
                  </div>
                )}
                {stepCountdownSec !== null && (
                  <div className="flex items-center justify-between rounded-xl border border-blue-500/20 bg-blue-500/10 px-3.5 py-2 text-xs font-bold text-blue-700 dark:text-blue-300">
                    <span>
                      {isChallengeExpired
                        ? "جاري تجديد رمز التحقق..."
                        : "يتجدد الرمز تلقائياً حسب وقت الخادم"}
                    </span>
                    <span dir="ltr" className="font-mono text-sm font-black">
                      {stepCountdownSec}s
                    </span>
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
                      type="button"
                      disabled={isSubmitting || isChallengeExpired}
                      aria-busy={isSubmitting && selectedOtp === opt}
                      onClick={() => handleSelectOTP(opt)}
                      className={`inline-flex items-center justify-center gap-2 border py-6 rounded-xl font-mono text-2xl font-bold tracking-widest transition disabled:opacity-50 ${
                        isSubmitting && selectedOtp === opt
                          ? "bg-blue-600/20 border-blue-500 text-blue-700 dark:text-blue-200"
                          : "bg-black/5 hover:bg-blue-500/20 dark:bg-white/5 dark:hover:bg-blue-500/20 border-black/10 dark:border-white/10"
                      }`}
                    >
                      {isSubmitting && selectedOtp === opt && <LoadingSpinner size="sm" />}
                      <span>{opt}</span>
                    </button>
                  ))}
                </div>
                {isSubmitting && (
                  <div className="flex justify-center">
                    <InlineLoadingBanner label="جاري توثيق الجهاز وتسجيل الحضور..." />
                  </div>
                )}
              </div>
            ) : requiresRecoveryAuth ? (
              <div className="text-center text-xs opacity-80 py-2">
                يرجى استخدام نموذج استعادة مفتاح الجهاز بالأسفل وانتظار موافقة المحاضر.
              </div>
            ) : loadingOptions ? (
              <div className="flex justify-center py-6">
                <InlineLoadingBanner label="جاري التحقق من الجلسة وبيانات الطالب..." />
              </div>
            ) : optionsFetchError ? (
              <div className="text-center space-y-3 py-4">
                <button
                  type="button"
                  onClick={() => fetchOptions(studentCode, { forceRefresh: true })}
                  className="rounded-xl hd-btn-primary px-5 py-2.5 text-xs font-bold transition"
                >
                  إعادة التحقق والمحاولة
                </button>
              </div>
            ) : (
              <p className="text-center text-sm opacity-60 py-6">
                {hasCheckedUrl && (requiresQrRescan || (!qrToken && !hasContinuation))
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
                طلب استعادة مفتاح الجهاز الخاص بك قيد المراجعة لدى المحاضر حالياً.
              </div>
            )}

            {recoveryStatus === "rejected" && (
              <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-xs font-semibold text-red-700 dark:text-red-300">
                تم رفض آخر طلب استعادة من قِبل المحاضر. يرجى مراجعة المحاضر شخصياً.
              </div>
            )}

            {(hasContinuation || qrToken) &&
              !requiresQrRescan &&
              (webAuthnAuthOptions || requiresRecoveryAuth || errorMsg) &&
              recoveryStatus !== "pending" && (
                <div className="border-t border-black/10 dark:border-white/10 pt-3">
                  <button
                    type="button"
                    onClick={() => {
                      setShowRecoveryForm((v) => !v);
                      setRecoveryFeedback(null);
                    }}
                    className="text-xs font-bold text-[var(--hd-accent)] hover:underline block mx-auto"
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
                        <label
                          htmlFor="recovery-category-select"
                          className="block text-xs font-bold mb-1"
                        >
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
                          className="w-full rounded-xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 p-2 text-xs font-semibold"
                        >
                          <option value="passkey_deleted">
                            تم حذف مفتاح المرور (Passkey) من الجهاز
                          </option>
                          <option value="phone_changed">تم تغيير الهاتف أو الجهاز</option>
                          <option value="synced_account_lost">
                            فقدان حساب المزامنة السحابي (iCloud/Google)
                          </option>
                          <option value="browser_data_cleared">
                            مسح بيانات المتصفح والمفتاح لا يظهر
                          </option>
                          <option value="other">سبب آخر</option>
                        </select>
                      </div>
                      <div>
                        <label
                          htmlFor="recovery-reason-input"
                          className="block text-xs font-bold mb-1"
                        >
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
                          className="w-full rounded-xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 placeholder:text-slate-500 dark:placeholder:text-slate-400 p-2 text-xs"
                        />
                      </div>
                      <button
                        type="submit"
                        disabled={recoveryBusy}
                        aria-busy={recoveryBusy}
                        className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white py-2 text-xs font-bold transition disabled:opacity-50"
                      >
                        {recoveryBusy && <LoadingSpinner size="xs" />}
                        <span>
                          {recoveryBusy
                            ? "جاري إرسال الطلب..."
                            : "إرسال طلب الاستعادة للمحاضر"}
                        </span>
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
