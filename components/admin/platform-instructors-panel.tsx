"use client";

import React, { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  setPlatformInstructorStatusAction,
  type PlatformAuditLogItem,
  type PlatformInstructorSummary,
} from "@/app/admin/platform/actions";
import type { AccountStatus } from "@/lib/database.types";
import { Button } from "@/components/ui/button";

interface PlatformInstructorsPanelProps {
  currentAdminUserId: string;
  initialInstructors: PlatformInstructorSummary[];
  initialAuditLogs: PlatformAuditLogItem[];
}

export function PlatformInstructorsPanel({
  currentAdminUserId,
  initialInstructors,
  initialAuditLogs,
}: PlatformInstructorsPanelProps) {
  const router = useRouter();
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | AccountStatus>("all");
  const [feedback, setFeedback] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [pendingAction, setPendingAction] = useState<{
    instructor: PlatformInstructorSummary;
    targetStatus: AccountStatus;
  } | null>(null);
  const [reasonInput, setReasonInput] = useState("");
  const [isSaving, setIsSaving] = useState(false);

  const stats = useMemo(() => {
    const total = initialInstructors.length;
    const active = initialInstructors.filter((i) => i.account_status === "active").length;
    const suspended = total - active;
    return { total, active, suspended };
  }, [initialInstructors]);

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

  return (
    <div className="space-y-8">
      {/* Stats Row */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="glass-panel rounded-2xl p-5">
          <p className="text-xs font-semibold opacity-70">إجمالي المحاضرين</p>
          <p className="mt-2 text-3xl font-extrabold text-blue-600 dark:text-blue-400">
            {stats.total}
          </p>
        </div>
        <div className="glass-panel rounded-2xl p-5">
          <p className="text-xs font-semibold opacity-70">حسابات نشطة</p>
          <p className="mt-2 text-3xl font-extrabold text-emerald-600 dark:text-emerald-400">
            {stats.active}
          </p>
        </div>
        <div className="glass-panel rounded-2xl p-5">
          <p className="text-xs font-semibold opacity-70">حسابات معلّقة</p>
          <p className="mt-2 text-3xl font-extrabold text-red-600 dark:text-red-400">
            {stats.suspended}
          </p>
        </div>
      </div>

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

      {/* Instructors Management Table */}
      <section className="glass-panel rounded-3xl p-6 space-y-5">
        <div className="flex flex-col sm:flex-row gap-4 justify-between items-start sm:items-center">
          <h2 className="text-xl font-bold">حسابات المحاضرين</h2>
          <div className="flex flex-wrap gap-3 w-full sm:w-auto">
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="بحث بالاسم أو البريد..."
              className="flex-1 sm:w-64 rounded-xl border border-black/10 dark:border-white/10 bg-black/5 dark:bg-white/5 px-3 py-2 text-sm"
            />
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as "all" | AccountStatus)}
              aria-label="تصفية حسب حالة الحساب"
              className="rounded-xl border border-black/10 dark:border-white/10 bg-black/5 dark:bg-white/5 px-3 py-2 text-sm font-semibold"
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

      {/* Platform Audit Logs */}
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

      {/* Confirmation Modal */}
      {pendingAction && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
        >
          <form
            onSubmit={handleConfirmStatusChange}
            className="glass-panel w-full max-w-md rounded-3xl p-6 space-y-4 bg-white dark:bg-zinc-900 border border-black/15 dark:border-white/15"
          >
            <h3 className="text-lg font-extrabold">
              {pendingAction.targetStatus === "suspended"
                ? `تأكيد تعليق حساب "${pendingAction.instructor.name}"`
                : `تأكيد إعادة تفعيل "${pendingAction.instructor.name}"`}
            </h3>
            <p className="text-xs opacity-80 leading-relaxed">
              {pendingAction.targetStatus === "suspended"
                ? "سيتم منع المحاضر من الدخول أو إدارة مواده، كما سيتم إغلاق جميع جلسات الحضور النشطة وإبطال التحديات المفتوحة فوراً."
                : "سيتمكن المحاضر من تسجيل الدخول وإنشاء جلسات جديدة، ولن تُفتح الجلسات التي أُغلقت أثناء التعليق تلقائياً."}
            </p>

            <div>
              <label className="block text-xs font-bold mb-1.5">
                {pendingAction.targetStatus === "suspended"
                  ? "سبب التعليق (مطلوب)"
                  : "ملاحظة / سبب التفعيل (اختياري)"}
              </label>
              <textarea
                rows={3}
                required={pendingAction.targetStatus === "suspended"}
                value={reasonInput}
                onChange={(e) => setReasonInput(e.target.value)}
                placeholder="اكتب السبب الإداري لتوثيقه في سجل المراجعة..."
                className="w-full rounded-xl border border-black/10 dark:border-white/10 bg-black/5 dark:bg-white/5 p-3 text-sm"
              />
            </div>

            <div className="flex justify-end gap-3 pt-2">
              <Button
                type="button"
                variant="outline"
                disabled={isSaving}
                onClick={() => setPendingAction(null)}
              >
                إلغاء
              </Button>
              <Button
                type="submit"
                disabled={isSaving}
                variant={pendingAction.targetStatus === "suspended" ? "destructive" : "default"}
                className="font-bold"
              >
                {isSaving
                  ? "جاري التنفيذ..."
                  : pendingAction.targetStatus === "suspended"
                    ? "تأكيد التعليق"
                    : "تأكيد التفعيل"}
              </Button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
