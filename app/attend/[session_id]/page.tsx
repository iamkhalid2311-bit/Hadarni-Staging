"use client";

import React, { useState, useEffect, useCallback } from "react";
import { useParams } from "next/navigation";
import {
  getSessionMetadata,
  getSessionOptions,
  submitAttendance,
} from "@/app/actions/attendance";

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

      const res = await getSessionOptions(session_id, trimmed, qrToken);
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
      if (res.error) {
        setOptions([]);
        setChallengeId("");
        setErrorMsg(res.error);
        return;
      }
      if (res.options && res.challengeId) {
        setErrorMsg("");
        setOptions(res.options);
        setChallengeId(res.challengeId);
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

  const handleSelectOTP = async (otp: string) => {
    if (isSubmitting || cooldownTime > Date.now() || !challengeId || !qrToken) {
      return;
    }

    setIsSubmitting(true);
    setErrorMsg("");

    try {
      const res = await submitAttendance(
        session_id,
        studentCode,
        otp,
        challengeId,
        qrToken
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
            ) : options.length > 0 ? (
              <div>
                <p className="text-center font-bold mb-4">
                  اختر الرقم المعروض على شاشة المدرج الآن:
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
          </div>
        )}
      </div>
    </div>
  );
}
