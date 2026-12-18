"use client";

import React, { useState, useEffect } from "react";
import { createBrowserSupabaseClient } from "@/lib/supabase/client";
import { QRCodeSVG } from "qrcode.react";
import {
  closeSessionAction,
  getInstructorAttendanceInitAction,
  getSessionAttendeesAction,
  getSessionManualCandidatesAction,
  getSessionOtpAction,
  recordManualAttendanceAction,
  startSessionAction,
  type InstructorSessionSummary,
  type ManualAttendanceCandidate,
} from "./actions";

interface CourseItem {
  id: string;
  title: string;
}

interface AttendeeItem {
  status: string;
  attendance_source?: string;
  manual_reason?: string | null;
  recorded_at: string;
  students: {
    id: string;
    name: string;
    student_code: string;
    academic_year: string | null;
  } | null;
}

export default function InstructorDashboard() {
  const [courses, setCourses] = useState<CourseItem[]>([]);
  const [selectedCourse, setSelectedCourse] = useState("");
  const [activeSession, setActiveSession] =
    useState<InstructorSessionSummary | null>(null);
  const [otp, setOtp] = useState("");
  const [qrToken, setQrToken] = useState("");
  const [attendees, setAttendees] = useState<AttendeeItem[]>([]);
  const [showManualForm, setShowManualForm] = useState(false);
  const [manualCandidates, setManualCandidates] = useState<ManualAttendanceCandidate[]>([]);
  const [manualStudentId, setManualStudentId] = useState("");
  const [manualReason, setManualReason] = useState("");
  const [manualError, setManualError] = useState("");
  const [manualBusy, setManualBusy] = useState(false);

  const supabase = createBrowserSupabaseClient();

  useEffect(() => {
    async function init() {
      const res = await getInstructorAttendanceInitAction();
      setCourses(res.courses);
      if (res.activeSession) {
        setActiveSession(res.activeSession);
        setOtp(res.otp || "");
        setQrToken(res.qrToken || "");
      }
    }
    init();
  }, []);

  // Real-time listener for attendance (scoped by RLS to instructor's own session)
  useEffect(() => {
    if (!activeSession) return;

    const loadAttendees = async () => {
      const res = await getSessionAttendeesAction(activeSession.id);
      setAttendees((res.attendees as unknown as AttendeeItem[]) || []);
    };
    loadAttendees();

    const channel = supabase
      .channel(`attendance_changes_${activeSession.id}`)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "attendance",
          filter: `session_id=eq.${activeSession.id}`,
        },
        async () => {
          await loadAttendees();
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [activeSession, supabase]);

  // Poll server for current OTP (secret never leaves server)
  useEffect(() => {
    if (!activeSession?.id) return;

    let cancelled = false;
    const refreshOtp = async () => {
      const res = await getSessionOtpAction(activeSession.id);
      if (!cancelled) {
        if (res.otp) setOtp(res.otp);
        if (res.qrToken) setQrToken(res.qrToken);
      }
    };

    refreshOtp();
    const interval = setInterval(refreshOtp, 5000);

    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [activeSession]);

  const startSession = async () => {
    if (!selectedCourse) return alert("اختر المادة أولاً");

    const res = await startSessionAction(selectedCourse);
    if (res.error || !res.session) {
      alert(res.error || "حدث خطأ أثناء بدء الجلسة");
      return;
    }

    setActiveSession(res.session);
    setOtp(res.otp || "");
    setQrToken(res.qrToken || "");
  };

  const closeSession = async () => {
    if (!activeSession) return;
    const res = await closeSessionAction(activeSession.id);
    if (res.error) {
      alert(res.error);
      return;
    }
    setActiveSession(null);
    setOtp("");
    setQrToken("");
    setAttendees([]);
    setShowManualForm(false);
    setManualCandidates([]);
  };

  const openManualFallback = async () => {
    if (!activeSession) return;
    if (showManualForm) {
      setShowManualForm(false);
      return;
    }
    setManualError("");
    const res = await getSessionManualCandidatesAction(activeSession.id);
    if (res.error) {
      setManualError(res.error);
    }
    setManualCandidates(res.candidates);
    setManualStudentId("");
    setManualReason("");
    setShowManualForm(true);
  };

  const submitManualFallback = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeSession || manualBusy) return;
    if (!manualStudentId) {
      setManualError("يرجى اختيار الطالب أولاً.");
      return;
    }

    setManualBusy(true);
    setManualError("");
    try {
      const res = await recordManualAttendanceAction(
        activeSession.id,
        manualStudentId,
        manualReason,
        "manual"
      );
      if (res.error) {
        setManualError(res.error);
        return;
      }

      const [attRes, candRes] = await Promise.all([
        getSessionAttendeesAction(activeSession.id),
        getSessionManualCandidatesAction(activeSession.id),
      ]);
      setAttendees((attRes.attendees as unknown as AttendeeItem[]) || []);
      setManualCandidates(candRes.candidates);
      setManualStudentId("");
      setManualReason("");
      setShowManualForm(false);
    } finally {
      setManualBusy(false);
    }
  };

  return (
    <div className="min-h-screen p-8 space-y-8 max-w-6xl mx-auto">
      <div className="flex items-center justify-between">
        <h1 className="text-3xl font-heading font-bold text-blue-600">
          إدارة الحضور (المُحاضر)
        </h1>
      </div>

      {!activeSession ? (
        <div className="max-w-xl mx-auto">
          <div className="glass-panel p-8 rounded-3xl space-y-6">
            <h2 className="text-xl font-bold">بدء جلسة تحضير جديدة</h2>
            <div>
              <label className="block mb-2 text-sm font-semibold">
                اختر المادة / السكشن
              </label>
              <select
                className="w-full bg-black/5 dark:bg-white/5 border border-black/10 dark:border-white/10 rounded-xl p-3"
                value={selectedCourse}
                onChange={(e) => setSelectedCourse(e.target.value)}
              >
                <option value="">-- اختر --</option>
                {courses.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.title}
                  </option>
                ))}
              </select>
            </div>
            <button
              onClick={startSession}
              className="w-full bg-blue-600 hover:bg-blue-700 text-white rounded-xl py-3 font-bold transition"
            >
              بدء الجلسة وعرض QR
            </button>
            <p className="text-xs opacity-50 text-center">
              تأكد من رفع شيت الطلاب أولاً من صفحة &quot;الطلاب&quot;
            </p>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
          {/* Projector View (QR & OTP) */}
          <div className="glass-panel p-10 rounded-3xl flex flex-col items-center justify-center text-center space-y-8 bg-blue-500/5">
            <h2 className="text-2xl font-bold text-red-500 animate-pulse">
              الجلسة قيد التشغيل
            </h2>
            <div className="p-4 bg-white rounded-2xl shadow-xl">
              <QRCodeSVG
                value={`${typeof window !== "undefined" ? window.location.origin : ""}/attend/${activeSession.id}${qrToken ? `?qt=${encodeURIComponent(qrToken)}` : ""}`}
                size={300}
              />
            </div>
            <div className="space-y-2">
              <p className="text-sm opacity-70">رمز الدخول (يتغير كل 20 ثانية)</p>
              <div className="text-6xl font-mono font-bold tracking-[0.2em] text-blue-600">
                {otp}
              </div>
            </div>
            <button
              onClick={closeSession}
              className="mt-8 bg-red-600 hover:bg-red-700 text-white px-8 py-3 rounded-xl font-bold transition shadow-lg shadow-red-500/25"
            >
              إنهاء الجلسة وإغلاق التحضير
            </button>
          </div>

          {/* Real-time Attendees List */}
          <div className="glass-panel p-8 rounded-3xl space-y-4">
            <div className="flex items-center justify-between border-b border-white/10 pb-4">
              <h2 className="text-2xl font-bold">المحضر اللحظي</h2>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={openManualFallback}
                  className="bg-amber-500/15 text-amber-700 dark:text-amber-300 hover:bg-amber-500/25 px-3 py-1 rounded-full text-xs font-bold transition"
                >
                  {showManualForm ? "إخفاء التسجيل اليدوي" : "تسجيل يدوي (احتياطي)"}
                </button>
                <span className="bg-green-500/20 text-green-600 px-4 py-1 rounded-full font-bold">
                  {attendees.length} طالب
                </span>
              </div>
            </div>

            {showManualForm && (
              <form
                onSubmit={submitManualFallback}
                className="p-4 rounded-2xl bg-black/5 dark:bg-white/5 border border-black/10 dark:border-white/10 space-y-3"
              >
                <div className="text-xs font-bold opacity-80">
                  مسار الحضور اليدوي الموثق (يتطلب سبباً واضحاً)
                </div>
                {manualError && (
                  <p className="text-xs font-bold text-red-600">{manualError}</p>
                )}
                <select
                  value={manualStudentId}
                  onChange={(e) => setManualStudentId(e.target.value)}
                  className="w-full rounded-xl border border-black/10 dark:border-white/10 bg-white dark:bg-zinc-900 p-2.5 text-sm"
                  required
                >
                  <option value="">-- اختر الطالب المقيد بالمادة --</option>
                  {manualCandidates.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.student_code})
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  value={manualReason}
                  onChange={(e) => setManualReason(e.target.value)}
                  placeholder="السبب (مثال: تعطل هاتف الطالب أو إعادة ربط الجهاز)"
                  minLength={3}
                  maxLength={300}
                  required
                  className="w-full rounded-xl border border-black/10 dark:border-white/10 bg-white dark:bg-zinc-900 p-2.5 text-sm"
                />
                <button
                  type="submit"
                  disabled={manualBusy}
                  className="w-full bg-amber-600 hover:bg-amber-700 text-white rounded-xl py-2 text-sm font-bold transition disabled:opacity-50"
                >
                  {manualBusy ? "جاري التسجيل..." : "تأكيد التسجيل اليدوي"}
                </button>
              </form>
            )}

            <div className="overflow-y-auto max-h-[500px] pr-2 space-y-3">
              {attendees.map((att, i) => (
                <div
                  key={att.students?.id || i}
                  className="flex items-center justify-between p-4 bg-green-500/10 border border-green-500/20 rounded-xl transition-all duration-500 animate-in fade-in slide-in-from-right-4"
                >
                  <div>
                    <p className="font-bold">
                      {att.students?.name || "طالب غير معروف"}
                    </p>
                    <p className="text-sm opacity-70">
                      {att.students?.student_code} | {att.students?.academic_year}
                    </p>
                    {att.attendance_source === "manual" && att.manual_reason && (
                      <p className="text-xs text-amber-600 dark:text-amber-400 mt-1">
                        السبب: {att.manual_reason}
                      </p>
                    )}
                  </div>
                  <div
                    className={
                      att.attendance_source === "manual"
                        ? "text-amber-600 dark:text-amber-400 font-bold text-sm"
                        : "text-green-500"
                    }
                  >
                    {att.attendance_source === "manual"
                      ? att.status === "absent"
                        ? "غياب (يدوي)"
                        : "حضور يدوي ✔️"
                      : "تم التحضير ✔️"}
                  </div>
                </div>
              ))}
              {attendees.length === 0 && (
                <p className="text-center opacity-50 py-10 italic">
                  في انتظار تسجيل الطلاب...
                </p>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
