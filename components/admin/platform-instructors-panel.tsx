"use client";

import React, { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  setPlatformInstructorStatusAction,
  type PlatformAuditLogItem,
  type PlatformCourseSummary,
  type PlatformInstructorSummary,
  type PlatformSessionMonitorItem,
  type PlatformStudentSummary,
  type PlatformSystemSettingsSummary,
} from "@/app/admin/platform/actions";
import type { AccountStatus } from "@/lib/database.types";
import { Button } from "@/components/ui/button";
import {
  ModalDialog,
  MODAL_CANCEL_BUTTON_CLASS,
  MODAL_INPUT_CLASS,
  MODAL_MUTED_TEXT_CLASS,
} from "@/components/ui/modal-dialog";
import { LoadingSpinner } from "@/components/ui/loading";

interface PlatformWorkspaceProps {
  currentAdminUserId: string;
  initialInstructors: PlatformInstructorSummary[];
  initialCourses?: PlatformCourseSummary[];
  initialStudents?: PlatformStudentSummary[];
  initialSessions?: PlatformSessionMonitorItem[];
  initialAuditLogs: PlatformAuditLogItem[];
  stats?: {
    totalInstructors: number;
    activeInstructors: number;
    suspendedInstructors: number;
    totalCourses: number;
    archivedCourses: number;
    totalStudents: number;
    totalEnrollments: number;
    activeSessions: number;
    totalSessions: number;
    totalAttendanceRecords: number;
  };
  systemSettings?: PlatformSystemSettingsSummary;
}

type PlatformTab =
  | "overview"
  | "instructors"
  | "courses"
  | "students"
  | "sessions"
  | "audit";

export function PlatformInstructorsPanel({
  currentAdminUserId,
  initialInstructors,
  initialCourses = [],
  initialStudents = [],
  initialSessions = [],
  initialAuditLogs,
  stats: providedStats,
  systemSettings,
}: PlatformWorkspaceProps) {
  const router = useRouter();
  const [activeTab, setActiveTab] = useState<PlatformTab>("overview");
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | AccountStatus>("all");
  const [courseSearchQuery, setCourseSearchQuery] = useState("");
  const [courseArchiveFilter, setCourseArchiveFilter] = useState<"all" | "active" | "archived">(
    "all"
  );
  const [studentSearchQuery, setStudentSearchQuery] = useState("");
  const [studentStatusFilter, setStudentStatusFilter] = useState<"all" | "active" | "inactive">(
    "all"
  );
  const [sessionSearchQuery, setSessionSearchQuery] = useState("");
  const [sessionStateFilter, setSessionStateFilter] = useState<"all" | "open" | "closed">("all");
  const [feedback, setFeedback] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [pendingAction, setPendingAction] = useState<{
    instructor: PlatformInstructorSummary;
    targetStatus: AccountStatus;
  } | null>(null);
  const [reasonInput, setReasonInput] = useState("");
  const [isSaving, setIsSaving] = useState(false);

  const computedStats = useMemo(() => {
    if (providedStats) return providedStats;
    const totalInstructors = initialInstructors.length;
    const activeInstructors = initialInstructors.filter(
      (i) => i.account_status === "active"
    ).length;
    return {
      totalInstructors,
      activeInstructors,
      suspendedInstructors: totalInstructors - activeInstructors,
      totalCourses: initialCourses.length,
      archivedCourses: initialCourses.filter((c) => c.archived_at !== null).length,
      totalStudents: initialStudents.length,
      totalEnrollments: 0,
      activeSessions: initialSessions.filter((s) => s.is_active).length,
      totalSessions: initialSessions.length,
      totalAttendanceRecords: 0,
    };
  }, [
    providedStats,
    initialInstructors,
    initialCourses,
    initialStudents,
    initialSessions,
  ]);

  const filteredInstructors = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return initialInstructors.filter((inst) => {
      if (statusFilter !== "all" && inst.account_status !== statusFilter) {
        return false;
      }
      if (!q) return true;
      return (
        inst.name.toLowerCase().includes(q) ||
        inst.email.toLowerCase().includes(q) ||
        inst.id.toLowerCase().includes(q)
      );
    });
  }, [initialInstructors, searchQuery, statusFilter]);

  const filteredCourses = useMemo(() => {
    const q = courseSearchQuery.trim().toLowerCase();
    return initialCourses.filter((c) => {
      if (courseArchiveFilter === "active" && c.archived_at !== null) return false;
      if (courseArchiveFilter === "archived" && c.archived_at === null) return false;
      if (!q) return true;
      return (
        c.title.toLowerCase().includes(q) ||
        (c.code && c.code.toLowerCase().includes(q)) ||
        c.instructor_name.toLowerCase().includes(q)
      );
    });
  }, [initialCourses, courseSearchQuery, courseArchiveFilter]);

  const filteredStudents = useMemo(() => {
    const q = studentSearchQuery.trim().toLowerCase();
    return initialStudents.filter((st) => {
      if (studentStatusFilter === "active" && !st.is_active) return false;
      if (studentStatusFilter === "inactive" && st.is_active) return false;
      if (!q) return true;
      return (
        st.name.toLowerCase().includes(q) ||
        st.student_code.toLowerCase().includes(q) ||
        st.instructor_name.toLowerCase().includes(q) ||
        st.courses_titles.some((title) => title.toLowerCase().includes(q))
      );
    });
  }, [initialStudents, studentSearchQuery, studentStatusFilter]);

  const filteredSessions = useMemo(() => {
    const q = sessionSearchQuery.trim().toLowerCase();
    return initialSessions.filter((s) => {
      if (sessionStateFilter === "open" && !s.is_active) return false;
      if (sessionStateFilter === "closed" && s.is_active) return false;
      if (!q) return true;
      return (
        s.course_title.toLowerCase().includes(q) ||
        s.instructor_name.toLowerCase().includes(q)
      );
    });
  }, [initialSessions, sessionSearchQuery, sessionStateFilter]);

  const openConfirmModal = (
    instructor: PlatformInstructorSummary,
    targetStatus: AccountStatus
  ) => {
    setFeedback(null);
    setReasonInput("");
    setPendingAction({ instructor, targetStatus });
  };

  const handleConfirmStatusChange = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingAction || isSaving) return;

    setIsSaving(true);
    setFeedback(null);
    try {
      const res = await setPlatformInstructorStatusAction(
        pendingAction.instructor.id,
        pendingAction.targetStatus,
        reasonInput
      );

      if ("error" in res) {
        setFeedback({ type: "err", text: res.error });
        return;
      }

      setFeedback({
        type: "ok",
        text:
          pendingAction.targetStatus === "suspended"
            ? `تم تعليق حساب المحاضر "${pendingAction.instructor.name}" وإغلاق جلساته النشطة.`
            : `تمت إعادة تفعيل حساب المحاضر "${pendingAction.instructor.name}".`,
      });
      setPendingAction(null);
      setReasonInput("");
      router.refresh();
    } finally {
      setIsSaving(false);
    }
  };

  const tabs: Array<{ id: PlatformTab; label: string }> = [
    { id: "overview", label: "نظرة عامة والإعدادات" },
    { id: "instructors", label: `المحاضرون (${initialInstructors.length})` },
    { id: "courses", label: `المقررات (${initialCourses.length})` },
    { id: "students", label: `الطلاب (${initialStudents.length})` },
    { id: "sessions", label: `الجلسات والحضور (${initialSessions.length})` },
    { id: "audit", label: `سجل التدقيق (${initialAuditLogs.length})` },
  ];

  return (
    <div className="space-y-6">
      {/* Platform Navigation Tabs */}
      <nav aria-label="أقسام إدارة المنصة" className="hd-surface-subtle inline-flex flex-wrap gap-1.5 rounded-2xl p-1.5">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setActiveTab(t.id)}
            className={`min-h-[38px] rounded-xl px-4 py-1.5 text-xs sm:text-sm font-bold transition ${
              activeTab === t.id
                ? "bg-amber-600 text-white shadow-sm"
                : "text-slate-700 dark:text-slate-200 hover:bg-black/5 dark:hover:bg-white/10"
            }`}
          >
            {t.label}
          </button>
        ))}
      </nav>

      {feedback && (
        <div
          role="alert"
          className={`p-4 rounded-2xl border text-sm font-bold ${
            feedback.type === "ok"
              ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300"
              : "bg-red-500/10 border-red-500/30 text-red-600 dark:text-red-400"
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* TAB 1: Platform Overview & Security Settings */}
      {activeTab === "overview" && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="glass-panel rounded-2xl p-5">
              <p className="text-xs font-semibold opacity-70">المحاضرون (نشط / معلّق)</p>
              <p className="mt-2 text-3xl font-extrabold text-blue-600 dark:text-blue-400">
                {computedStats.activeInstructors} / {computedStats.suspendedInstructors}
              </p>
            </div>
            <div className="glass-panel rounded-2xl p-5">
              <p className="text-xs font-semibold opacity-70">المقررات (الكل / مؤرشفة)</p>
              <p className="mt-2 text-3xl font-extrabold text-emerald-600 dark:text-emerald-400">
                {computedStats.totalCourses} / {computedStats.archivedCourses}
              </p>
            </div>
            <div className="glass-panel rounded-2xl p-5">
              <p className="text-xs font-semibold opacity-70">الطلاب / القيود</p>
              <p className="mt-2 text-3xl font-extrabold text-purple-600 dark:text-purple-400">
                {computedStats.totalStudents} / {computedStats.totalEnrollments}
              </p>
            </div>
            <div className="glass-panel rounded-2xl p-5">
              <p className="text-xs font-semibold opacity-70">الجلسات النشطة / سجلات الحضور</p>
              <p className="mt-2 text-3xl font-extrabold text-amber-600 dark:text-amber-400">
                {computedStats.activeSessions} / {computedStats.totalAttendanceRecords}
              </p>
            </div>
          </div>

          {systemSettings && (
            <section className="glass-panel rounded-3xl p-6 space-y-4">
              <h2 className="text-lg font-extrabold">حالة إعدادات النظام والأمان (للقراءة فقط)</h2>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-sm">
                <div className="p-3 rounded-xl bg-black/5 dark:bg-white/5 flex justify-between">
                  <span className="opacity-75">نموذج العزل:</span>
                  <span className="font-bold">{systemSettings.modelArchitecture}</span>
                </div>
                <div className="p-3 rounded-xl bg-black/5 dark:bg-white/5 flex justify-between">
                  <span className="opacity-75">التسجيل الذاتي للمحاضرين:</span>
                  <span className="font-bold">
                    {systemSettings.selfRegistrationOpen ? "مفعل" : "مقيد"}
                  </span>
                </div>
                <div className="p-3 rounded-xl bg-black/5 dark:bg-white/5 flex justify-between">
                  <span className="opacity-75">بيئة Vercel Trusted Proxy:</span>
                  <span className="font-bold">
                    {systemSettings.vercelRuntime ? "نشطة (VERCEL=1)" : "وضع محلي"}
                  </span>
                </div>
                <div className="p-3 rounded-xl bg-black/5 dark:bg-white/5 flex justify-between">
                  <span className="opacity-75">مفتاح HMAC الخادمي:</span>
                  <span className="font-bold">
                    {systemSettings.hmacSecretConfigured ? "مضبوط" : "غير مضبوط"}
                  </span>
                </div>
              </div>
            </section>
          )}
        </div>
      )}

      {/* TAB 2: Instructors Management */}
      {activeTab === "instructors" && (
        <section className="glass-panel rounded-3xl p-6 space-y-5">
          <div className="flex flex-col sm:flex-row gap-4 justify-between items-start sm:items-center">
            <h2 className="text-xl font-bold">إدارة حسابات المحاضرين</h2>
            <div className="flex flex-wrap gap-3 w-full sm:w-auto">
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="بحث بالاسم أو البريد..."
                aria-label="بحث في المحاضرين"
                className="flex-1 sm:w-64 rounded-xl border border-black/10 dark:border-white/10 bg-black/5 dark:bg-white/5 px-3 py-2 text-sm"
              />
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as "all" | AccountStatus)}
                aria-label="تصفية حسب حالة الحساب"
                className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 px-3 py-2 text-sm font-semibold"
              >
                <option value="all">جميع الحالات</option>
                <option value="active">نشط فقط</option>
                <option value="suspended">معلّق فقط</option>
              </select>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-right text-sm border-collapse">
              <thead>
                <tr className="border-b border-black/10 dark:border-white/10 opacity-75">
                  <th className="py-3 px-3">المحاضر</th>
                  <th className="py-3 px-3">البريد الإلكتروني</th>
                  <th className="py-3 px-3">الحالة</th>
                  <th className="py-3 px-3">المقررات / الجلسات</th>
                  <th className="py-3 px-3">سبب التعليق</th>
                  <th className="py-3 px-3">الإجراء</th>
                </tr>
              </thead>
              <tbody>
                {filteredInstructors.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center opacity-60">
                      لا توجد نتائج مطابقة للبحث.
                    </td>
                  </tr>
                ) : (
                  filteredInstructors.map((inst) => {
                    const isSelf = inst.id === currentAdminUserId;
                    const isSuspended = inst.account_status === "suspended";
                    return (
                      <tr
                        key={inst.id}
                        className="border-b border-black/5 dark:border-white/5 last:border-0"
                      >
                        <td className="py-3.5 px-3 font-bold">
                          {inst.name}
                          {isSelf && (
                            <span className="mr-2 rounded-full bg-amber-500/20 px-2 py-0.5 text-xs text-amber-700 dark:text-amber-300">
                              أنت
                            </span>
                          )}
                        </td>
                        <td className="py-3.5 px-3 font-mono text-xs opacity-80">{inst.email}</td>
                        <td className="py-3.5 px-3">
                          <span
                            className={`inline-block rounded-full px-3 py-1 text-xs font-bold ${
                              isSuspended
                                ? "bg-red-500/15 text-red-600 dark:text-red-400"
                                : "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                            }`}
                          >
                            {isSuspended ? "معلّق" : "نشط"}
                          </span>
                        </td>
                        <td className="py-3.5 px-3 text-xs opacity-80">
                          {inst.courses_count} مقرر • {inst.active_sessions_count} نشطة
                        </td>
                        <td className="py-3.5 px-3 text-xs opacity-75 max-w-xs truncate">
                          {inst.suspended_reason || "—"}
                        </td>
                        <td className="py-3.5 px-3">
                          {isSuspended ? (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => openConfirmModal(inst, "active")}
                              className="font-bold text-emerald-700 dark:text-emerald-300 border-emerald-500/40"
                            >
                              إعادة التفعيل
                            </Button>
                          ) : (
                            <Button
                              type="button"
                              size="sm"
                              variant="destructive"
                              disabled={isSelf}
                              onClick={() => openConfirmModal(inst, "suspended")}
                              className="font-bold"
                            >
                              تعليق الحساب
                            </Button>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* TAB 3: Platform-wide Courses */}
      {activeTab === "courses" && (
        <section className="glass-panel rounded-3xl p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <h2 className="text-xl font-bold">جميع المقررات الدراسية عبر المنصة</h2>
            <span className="text-xs font-bold opacity-70">
              المعروض: {filteredCourses.length} من {initialCourses.length}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2">
              <label htmlFor="platform-courses-search" className="sr-only">
                بحث في المقررات أو المحاضرين
              </label>
              <input
                id="platform-courses-search"
                type="search"
                value={courseSearchQuery}
                onChange={(e) => setCourseSearchQuery(e.target.value)}
                placeholder="بحث باسم المقرر أو الكود أو المحاضر..."
                className="w-full rounded-xl border border-black/10 dark:border-white/10 bg-black/5 dark:bg-white/5 px-4 py-2.5 text-sm"
              />
            </div>
            <div>
              <label htmlFor="platform-courses-filter" className="sr-only">
                تصفية حالة المقرر
              </label>
              <select
                id="platform-courses-filter"
                value={courseArchiveFilter}
                onChange={(e) =>
                  setCourseArchiveFilter(e.target.value as "all" | "active" | "archived")
                }
                className="w-full rounded-xl border border-black/10 dark:border-white/10 bg-black/5 dark:bg-white/5 px-4 py-2.5 text-sm font-semibold"
              >
                <option value="all">جميع المقررات</option>
                <option value="active">النشطة فقط</option>
                <option value="archived">المؤرشفة فقط</option>
              </select>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-right text-sm">
              <thead className="text-xs bg-black/5 dark:bg-white/5">
                <tr>
                  <th className="py-3 px-3">المقرر</th>
                  <th className="py-3 px-3">الكود</th>
                  <th className="py-3 px-3">المحاضر</th>
                  <th className="py-3 px-3">الحالة</th>
                  <th className="py-3 px-3">الطلاب / الجلسات</th>
                </tr>
              </thead>
              <tbody>
                {filteredCourses.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-8 text-center opacity-60">
                      {initialCourses.length === 0
                        ? "لا توجد مقررات مسجلة بعد."
                        : "لا توجد مقررات مطابقة لمعايير البحث الحالية."}
                    </td>
                  </tr>
                ) : (
                  filteredCourses.map((c) => (
                    <tr
                      key={c.id}
                      className="border-b border-black/5 dark:border-white/5 last:border-0"
                    >
                      <td className="py-3 px-3 font-bold">{c.title}</td>
                      <td className="py-3 px-3 font-mono text-xs">{c.code || "—"}</td>
                      <td className="py-3 px-3">{c.instructor_name}</td>
                      <td className="py-3 px-3 text-xs font-bold">
                        {c.archived_at ? "مؤرشف" : "نشط"}
                      </td>
                      <td className="py-3 px-3 text-xs">
                        {c.enrollments_count} طالب • {c.sessions_count} جلسة
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* TAB 4: Platform-wide Students */}
      {activeTab === "students" && (
        <section className="glass-panel rounded-3xl p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <h2 className="text-xl font-bold">الطلاب والقيود عبر المنصة (حد العرض 500)</h2>
            <span className="text-xs font-bold opacity-70">
              المعروض: {filteredStudents.length} من {initialStudents.length}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2">
              <label htmlFor="platform-students-search" className="sr-only">
                بحث في الطلاب عبر المنصة
              </label>
              <input
                id="platform-students-search"
                type="search"
                value={studentSearchQuery}
                onChange={(e) => setStudentSearchQuery(e.target.value)}
                placeholder="بحث بالاسم أو الكود الجامعي أو المحاضر أو المادة..."
                className="w-full rounded-xl border border-black/10 dark:border-white/10 bg-black/5 dark:bg-white/5 px-4 py-2.5 text-sm"
              />
            </div>
            <div>
              <label htmlFor="platform-students-filter" className="sr-only">
                تصفية الحالة العامة للطالب
              </label>
              <select
                id="platform-students-filter"
                value={studentStatusFilter}
                onChange={(e) =>
                  setStudentStatusFilter(e.target.value as "all" | "active" | "inactive")
                }
                className="w-full rounded-xl border border-black/10 dark:border-white/10 bg-black/5 dark:bg-white/5 px-4 py-2.5 text-sm font-semibold"
              >
                <option value="all">جميع الحالات</option>
                <option value="active">النشطون فقط</option>
                <option value="inactive">المعطّلون فقط</option>
              </select>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-right text-sm">
              <thead className="text-xs bg-black/5 dark:bg-white/5">
                <tr>
                  <th className="py-3 px-3">الكود</th>
                  <th className="py-3 px-3">الاسم</th>
                  <th className="py-3 px-3">المحاضر المالك</th>
                  <th className="py-3 px-3">المقررات المسجلة</th>
                  <th className="py-3 px-3">الحالة / البصمة</th>
                </tr>
              </thead>
              <tbody>
                {filteredStudents.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-8 text-center opacity-60">
                      {initialStudents.length === 0
                        ? "لا يوجد طلاب مسجلون بعد."
                        : "لا توجد نتائج طلاب مطابقة لمعايير البحث."}
                    </td>
                  </tr>
                ) : (
                  filteredStudents.map((st) => (
                    <tr
                      key={st.id}
                      className="border-b border-black/5 dark:border-white/5 last:border-0"
                    >
                      <td className="py-3 px-3 font-mono font-bold">{st.student_code}</td>
                      <td className="py-3 px-3 font-semibold">{st.name}</td>
                      <td className="py-3 px-3 text-xs">{st.instructor_name}</td>
                      <td className="py-3 px-3 text-xs">
                        {st.courses_titles.join("، ") || "غير مقيد"}
                      </td>
                      <td className="py-3 px-3 text-xs">
                        {st.is_active ? "نشط" : "معطّل"} •{" "}
                        {st.has_device_bound ? "بصمة مربوطة" : "بلا بصمة"}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* TAB 5: Attendance Monitoring */}
      {activeTab === "sessions" && (
        <section className="glass-panel rounded-3xl p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <h2 className="text-xl font-bold">مراقبة جلسات الحضور عبر المنصة</h2>
            <span className="text-xs font-bold opacity-70">
              المعروض: {filteredSessions.length} من {initialSessions.length}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2">
              <label htmlFor="platform-sessions-search" className="sr-only">
                بحث في الجلسات
              </label>
              <input
                id="platform-sessions-search"
                type="search"
                value={sessionSearchQuery}
                onChange={(e) => setSessionSearchQuery(e.target.value)}
                placeholder="بحث باسم المقرر أو المحاضر..."
                className="w-full rounded-xl border border-black/10 dark:border-white/10 bg-black/5 dark:bg-white/5 px-4 py-2.5 text-sm"
              />
            </div>
            <div>
              <label htmlFor="platform-sessions-filter" className="sr-only">
                تصفية حالة الجلسة
              </label>
              <select
                id="platform-sessions-filter"
                value={sessionStateFilter}
                onChange={(e) =>
                  setSessionStateFilter(e.target.value as "all" | "open" | "closed")
                }
                className="w-full rounded-xl border border-black/10 dark:border-white/10 bg-black/5 dark:bg-white/5 px-4 py-2.5 text-sm font-semibold"
              >
                <option value="all">جميع الجلسات</option>
                <option value="open">المفتوحة فقط</option>
                <option value="closed">المغلقة فقط</option>
              </select>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-right text-sm">
              <thead className="text-xs bg-black/5 dark:bg-white/5">
                <tr>
                  <th className="py-3 px-3">المقرر</th>
                  <th className="py-3 px-3">المحاضر</th>
                  <th className="py-3 px-3">الحالة</th>
                  <th className="py-3 px-3">وقت البدء</th>
                  <th className="py-3 px-3">الحضور المسجل</th>
                </tr>
              </thead>
              <tbody>
                {filteredSessions.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-8 text-center opacity-60">
                      {initialSessions.length === 0
                        ? "لا توجد جلسات مسجلة حتى الآن."
                        : "لا توجد جلسات مطابقة لمعايير البحث الحالية."}
                    </td>
                  </tr>
                ) : (
                  filteredSessions.map((s) => (
                    <tr
                      key={s.id}
                      className="border-b border-black/5 dark:border-white/5 last:border-0"
                    >
                      <td className="py-3 px-3 font-bold">{s.course_title}</td>
                      <td className="py-3 px-3 text-xs">{s.instructor_name}</td>
                      <td className="py-3 px-3 text-xs font-bold">
                        {s.is_active ? "مفتوحة" : "مغلقة"}
                      </td>
                      <td className="py-3 px-3 text-xs font-mono">
                        {new Date(s.opened_at).toLocaleString("ar-EG")}
                      </td>
                      <td className="py-3 px-3 font-bold">{s.attendance_count}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* TAB 6: Platform Audit Logs */}
      {activeTab === "audit" && (
        <section className="glass-panel rounded-3xl p-6 space-y-4">
          <h2 className="text-xl font-bold">سجل إجراءات إدارة المنصة (Audit Logs)</h2>
          <div className="overflow-x-auto">
            <table className="w-full text-right text-sm border-collapse">
              <thead>
                <tr className="border-b border-black/10 dark:border-white/10 opacity-75">
                  <th className="py-3 px-3">التوقيت</th>
                  <th className="py-3 px-3">المحاضر المستهدف</th>
                  <th className="py-3 px-3">الإجراء</th>
                  <th className="py-3 px-3">السبب</th>
                </tr>
              </thead>
              <tbody>
                {initialAuditLogs.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="py-6 text-center opacity-60">
                      لا توجد إجراءات مسجلة حتى الآن.
                    </td>
                  </tr>
                ) : (
                  initialAuditLogs.map((log) => (
                    <tr
                      key={log.id}
                      className="border-b border-black/5 dark:border-white/5 last:border-0"
                    >
                      <td className="py-3 px-3 font-mono text-xs opacity-75">
                        {new Date(log.created_at).toLocaleString("ar-EG")}
                      </td>
                      <td className="py-3 px-3 font-bold">{log.target_instructor_name}</td>
                      <td className="py-3 px-3">
                        <span
                          className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-bold ${
                            log.action === "SUSPEND_INSTRUCTOR"
                              ? "bg-red-500/15 text-red-600 dark:text-red-400"
                              : "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                          }`}
                        >
                          {log.action === "SUSPEND_INSTRUCTOR" ? "تعليق" : "إعادة تفعيل"}
                        </span>
                      </td>
                      <td className="py-3 px-3 text-xs opacity-80">{log.reason || "—"}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Confirmation Modal */}
      {pendingAction && (
        <ModalDialog className="space-y-4">
          <form onSubmit={handleConfirmStatusChange} className="space-y-4">
            <h3 className="text-lg font-extrabold">
              {pendingAction.targetStatus === "suspended"
                ? `تأكيد تعليق حساب "${pendingAction.instructor.name}"`
                : `تأكيد إعادة تفعيل "${pendingAction.instructor.name}"`}
            </h3>
            <p className={`text-xs leading-relaxed ${MODAL_MUTED_TEXT_CLASS}`}>
              {pendingAction.targetStatus === "suspended"
                ? "سيتم منع المحاضر من الدخول أو إدارة مواده، كما سيتم إغلاق جميع جلسات الحضور النشطة وإبطال التحديات المفتوحة فوراً."
                : "سيتمكن المحاضر من تسجيل الدخول وإنشاء جلسات جديدة، ولن تُفتح الجلسات التي أُغلقت أثناء التعليق تلقائياً."}
            </p>

            <div>
              <label htmlFor="platform-reason-textarea" className="block text-xs font-bold mb-1.5">
                {pendingAction.targetStatus === "suspended"
                  ? "سبب التعليق (مطلوب)"
                  : "ملاحظة / سبب التفعيل (اختياري)"}
              </label>
              <textarea
                id="platform-reason-textarea"
                rows={3}
                required={pendingAction.targetStatus === "suspended"}
                value={reasonInput}
                onChange={(e) => setReasonInput(e.target.value)}
                placeholder="اكتب السبب الإداري لتوثيقه في سجل المراجعة..."
                className={MODAL_INPUT_CLASS}
              />
            </div>

            <div className="flex justify-end gap-3 pt-2">
              <button
                type="button"
                disabled={isSaving}
                onClick={() => setPendingAction(null)}
                className={MODAL_CANCEL_BUTTON_CLASS}
              >
                إلغاء
              </button>
              <Button
                type="submit"
                disabled={isSaving}
                aria-busy={isSaving}
                variant={pendingAction.targetStatus === "suspended" ? "destructive" : "default"}
                className="inline-flex items-center justify-center gap-2 font-bold rounded-xl px-5 py-2 h-auto"
              >
                {isSaving && <LoadingSpinner size="sm" />}
                <span>
                  {isSaving
                    ? "جاري التنفيذ..."
                    : pendingAction.targetStatus === "suspended"
                      ? "تأكيد التعليق"
                      : "تأكيد التفعيل"}
                </span>
              </Button>
            </div>
          </form>
        </ModalDialog>
      )}
    </div>
  );
}
