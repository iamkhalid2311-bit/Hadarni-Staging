"use client";

import React, { useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import * as XLSX from "xlsx";
import {
  Archive,
  ArchiveRestore,
  ArrowRight,
  Download,
  Edit3,
  QrCode,
  Trash2,
  UserMinus,
} from "lucide-react";
import {
  deleteCourseSafeAction,
  setCourseArchivedAction,
  updateCourseAction,
} from "@/app/admin/actions";
import {
  ModalDialog,
  MODAL_CANCEL_BUTTON_CLASS,
  MODAL_INPUT_CLASS,
  MODAL_MUTED_TEXT_CLASS,
} from "@/components/ui/modal-dialog";
import { LoadingSpinner, NavLinkStatusIndicator } from "@/components/ui/loading";
import {
  editStudentProfileAction,
  reactivateStudentEnrollmentAction,
  removeStudentFromCourseAction,
  resetFingerprintAction,
  updateStudentNotesAction,
} from "@/app/admin/students/actions";
import { sanitizeSpreadsheetCell } from "@/lib/utils";
import { computeSessionLifecycleStatus } from "@/lib/session-lifecycle";

export interface CourseStudentDetail {
  student_id: string;
  student_code: string;
  name: string;
  academic_year: string | null;
  serial_number: string | null;
  section_group: string | null;
  notes: string | null;
  has_device_bound: boolean;
  is_active: boolean;
  enrolled_at: string;
  removed_at?: string | null;
  attendance_count: number;
}

export interface CourseSessionDetail {
  id: string;
  is_active: boolean;
  opened_at: string;
  closed_at: string | null;
  expires_at?: string | null;
  close_reason?: string | null;
  attendance_count: number;
}

interface CourseDetailsPanelProps {
  course: {
    id: string;
    title: string;
    code: string | null;
    archived_at: string | null;
    created_at: string;
  };
  students: CourseStudentDetail[];
  removedStudents?: CourseStudentDetail[];
  sessions: CourseSessionDetail[];
}

export function CourseDetailsPanel({
  course,
  students,
  removedStudents = [],
  sessions,
}: CourseDetailsPanelProps) {
  const router = useRouter();
  const [tab, setTab] = useState<"students" | "sessions" | "settings">("students");
  const [search, setSearch] = useState("");
  const [banner, setBanner] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  // Course-scoped note editing
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [noteInput, setNoteInput] = useState("");

  // Student profile editing modal
  const [editingStudent, setEditingStudent] = useState<CourseStudentDetail | null>(null);
  const [stuName, setStuName] = useState("");
  const [stuCode, setStuCode] = useState("");
  const [stuYear, setStuYear] = useState("");

  // Course settings form
  const [courseTitle, setCourseTitle] = useState(course.title);
  const [courseCode, setCourseCode] = useState(course.code ?? "");

  // Confirmation modal (remove/reactivate enrollment / reset fingerprint / archive / delete course)
  const [confirmModal, setConfirmModal] = useState<
    | { kind: "remove_enrollment"; student: CourseStudentDetail }
    | { kind: "reactivate_enrollment"; student: CourseStudentDetail }
    | { kind: "reset_fp"; student: CourseStudentDetail }
    | { kind: "archive" }
    | { kind: "restore" }
    | { kind: "delete_course" }
    | null
  >(null);
  const [showRemovedStudents, setShowRemovedStudents] = useState(false);
  const courseTabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const courseTabOrder = ["students", "sessions", "settings"] as const;

  const handleCourseTabKeyDown = (
    e: React.KeyboardEvent<HTMLButtonElement>,
    idx: number
  ) => {
    const isLtr = e.currentTarget.closest("[dir]")?.getAttribute("dir") === "ltr";
    let nextIdx: number | null = null;
    if (e.key === "ArrowLeft") {
      nextIdx = isLtr
        ? (idx - 1 + courseTabOrder.length) % courseTabOrder.length
        : (idx + 1) % courseTabOrder.length;
    } else if (e.key === "ArrowRight") {
      nextIdx = isLtr
        ? (idx + 1) % courseTabOrder.length
        : (idx - 1 + courseTabOrder.length) % courseTabOrder.length;
    } else if (e.key === "Home") {
      nextIdx = 0;
    } else if (e.key === "End") {
      nextIdx = courseTabOrder.length - 1;
    }
    if (nextIdx !== null) {
      e.preventDefault();
      setTab(courseTabOrder[nextIdx]);
      courseTabRefs.current[nextIdx]?.focus();
    }
  };

  const filteredStudents = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return students;
    return students.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        s.student_code.toLowerCase().includes(q) ||
        (s.academic_year && s.academic_year.toLowerCase().includes(q)) ||
        (s.section_group && s.section_group.toLowerCase().includes(q))
    );
  }, [students, search]);

  const handleExportStudents = () => {
    if (filteredStudents.length === 0) return;
    const rows = filteredStudents.map((s, idx) => ({
      "م": idx + 1,
      "الكود الجامعي": sanitizeSpreadsheetCell(s.student_code),
      "اسم الطالب": sanitizeSpreadsheetCell(s.name),
      "الفرقة": sanitizeSpreadsheetCell(s.academic_year ?? ""),
      "المجموعة": sanitizeSpreadsheetCell(s.section_group ?? ""),
      "الحالة": s.is_active ? "نشط" : "معطّل",
      "مرات الحضور بالمادة": s.attendance_count,
      "ملاحظات المادة": sanitizeSpreadsheetCell(s.notes ?? ""),
    }));
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "طلاب المادة");
    XLSX.writeFile(
      wb,
      `hadarni_course_${course.id.slice(0, 8)}_${new Date().toISOString().slice(0, 10)}.xlsx`
    );
  };

  const handleSaveCourseNote = async (studentId: string) => {
    if (busy) return;
    setBusy(true);
    setBanner(null);
    try {
      const res = await updateStudentNotesAction(studentId, noteInput, course.id);
      if ("error" in res && res.error) {
        setBanner({ type: "err", text: res.error });
        return;
      }
      setEditingNoteId(null);
      setBanner({ type: "ok", text: "تم حفظ ملاحظة الطالب لهذه المادة." });
      router.refresh();
    } catch {
      setBanner({ type: "err", text: "تعذر الاتصال بالخادم أثناء حفظ الملاحظة." });
    } finally {
      setBusy(false);
    }
  };

  const handleSaveStudentProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingStudent || busy) return;
    setBusy(true);
    setBanner(null);
    try {
      const res = await editStudentProfileAction(editingStudent.student_id, {
        name: stuName,
        student_code: stuCode,
        academic_year: stuYear,
      });
      if ("error" in res) {
        setBanner({ type: "err", text: res.error });
        return;
      }
      setEditingStudent(null);
      setBanner({ type: "ok", text: "تم تحديث بيانات الطالب بنجاح." });
      router.refresh();
    } catch {
      setBanner({ type: "err", text: "تعذر الاتصال بالخادم أثناء تحديث بيانات الطالب." });
    } finally {
      setBusy(false);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setBanner(null);
    try {
      const res = await updateCourseAction(course.id, courseTitle, courseCode);
      if ("error" in res) {
        setBanner({ type: "err", text: res.error });
        return;
      }
      setBanner({ type: "ok", text: "تم حفظ إعدادات المادة." });
      router.refresh();
    } catch {
      setBanner({ type: "err", text: "تعذر الاتصال بالخادم أثناء حفظ إعدادات المادة." });
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmAction = async () => {
    if (!confirmModal || busy) return;
    setBusy(true);
    setBanner(null);
    try {
      if (confirmModal.kind === "remove_enrollment") {
        const res = await removeStudentFromCourseAction(
          course.id,
          confirmModal.student.student_id
        );
        if ("error" in res) {
          setBanner({ type: "err", text: res.error });
          setConfirmModal(null);
          return;
        }
        setBanner({
          type: "ok",
          text: res.softRemoved
            ? `تمت إزالة "${confirmModal.student.name}" من هذه المادة مع حفظ سجل الحضور التاريخي وبقاء قيده في المواد الأخرى.`
            : `تمت إزالة قيد "${confirmModal.student.name}" من هذه المادة مع بقاء ملفه في موادك الأخرى.`,
        });
        setConfirmModal(null);
        router.refresh();
      } else if (confirmModal.kind === "reactivate_enrollment") {
        const res = await reactivateStudentEnrollmentAction(
          course.id,
          confirmModal.student.student_id
        );
        if ("error" in res) {
          setBanner({ type: "err", text: res.error });
          setConfirmModal(null);
          return;
        }
        setBanner({
          type: "ok",
          text: `تمت إعادة قيد "${confirmModal.student.name}" في هذه المادة بنجاح.`,
        });
        setConfirmModal(null);
        router.refresh();
      } else if (confirmModal.kind === "reset_fp") {
        const res = await resetFingerprintAction(confirmModal.student.student_id);
        if ("error" in res && res.error) {
          setBanner({ type: "err", text: res.error });
          setConfirmModal(null);
          return;
        }
        setBanner({
          type: "ok",
          text: res.message || "تمت إعادة ضبط بصمة الجهاز.",
        });
        setConfirmModal(null);
        router.refresh();
      } else if (confirmModal.kind === "archive" || confirmModal.kind === "restore") {
        const res = await setCourseArchivedAction(course.id, confirmModal.kind === "archive");
        if ("error" in res) {
          setBanner({ type: "err", text: res.error });
          setConfirmModal(null);
          return;
        }
        setBanner({
          type: "ok",
          text:
            confirmModal.kind === "archive"
              ? "تمت أرشفة المادة مع حفظ كافة السجلات التاريخية."
              : "تمت استعادة المادة إلى المواد النشطة.",
        });
        setConfirmModal(null);
        router.refresh();
      } else if (confirmModal.kind === "delete_course") {
        const res = await deleteCourseSafeAction(course.id);
        if ("error" in res) {
          setBanner({ type: "err", text: res.error });
          setConfirmModal(null);
          return;
        }
        router.push("/instructor/courses");
        router.refresh();
      }
    } catch {
      setConfirmModal(null);
      setBanner({ type: "err", text: "حدث خطأ غير متوقع في الاتصال بالخادم. حاول مرة أخرى." });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header Summary */}
      <div className="hd-surface rounded-2xl p-5 sm:p-6 flex flex-col md:flex-row md:items-center justify-between gap-4 text-start">
        <div className="space-y-2 min-w-0">
          <Link
            href="/instructor/courses"
            className="inline-flex items-center gap-1.5 text-xs font-bold text-[var(--hd-accent)] hover:underline"
          >
            <ArrowRight className="h-3.5 w-3.5" />
            <span>العودة إلى المواد الدراسية</span>
            <NavLinkStatusIndicator />
          </Link>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl sm:text-[28px] font-heading font-extrabold leading-tight">
              {course.title}
            </h1>
            {course.code && (
              <span className="bg-blue-500/10 text-[var(--hd-accent)] text-xs px-2.5 py-1 rounded-md font-bold font-mono">
                {course.code}
              </span>
            )}
            {course.archived_at && (
              <span className="bg-amber-500/15 text-amber-700 dark:text-amber-300 text-xs px-2.5 py-1 rounded-md font-bold">
                مؤرشفة
              </span>
            )}
          </div>
          <p className="text-xs opacity-75">
            {students.length} طالب مقيد • {sessions.length} جلسة حضور مسجلة
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {!course.archived_at && (
            <Link
              href={`/instructor/attendance?courseId=${course.id}`}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-[10px] hd-btn-primary px-4 py-2 text-xs sm:text-sm font-bold transition"
            >
              <QrCode className="h-4 w-4" />
              <span>إدارة الجلسات</span>
            </Link>
          )}
          <Link
            href="/instructor/students"
            className="inline-flex min-h-[40px] items-center gap-2 rounded-[10px] border border-black/12 dark:border-white/15 bg-transparent hover:bg-black/5 dark:hover:bg-white/10 px-4 py-2 text-xs sm:text-sm font-bold transition"
          >
            إدارة واستيراد الطلاب
          </Link>
        </div>
      </div>

      {/* Tabs */}
      <div className="w-full max-w-full">
        <div
          role="tablist"
          aria-label="أقسام المادة الدراسية"
          className="hd-surface-subtle flex flex-wrap sm:inline-flex w-full sm:w-auto rounded-xl p-1 gap-1"
        >
          <button
            ref={(el) => {
              courseTabRefs.current[0] = el;
            }}
            id="course-tab-students"
            type="button"
            role="tab"
            aria-selected={tab === "students"}
            aria-controls="course-panel-students"
            tabIndex={tab === "students" ? 0 : -1}
            onKeyDown={(e) => handleCourseTabKeyDown(e, 0)}
            onClick={() => setTab("students")}
            className={`flex-1 sm:flex-initial min-h-[38px] whitespace-nowrap rounded-[10px] px-3 sm:px-4 py-1.5 text-xs sm:text-sm font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
              tab === "students"
                ? "bg-[var(--hd-accent)] text-[var(--hd-accent-ink)] shadow-xs"
                : "text-slate-700 dark:text-slate-200 hover:bg-black/5 dark:hover:bg-white/5"
            }`}
          >
            الطلاب المقيدون ({students.length})
          </button>
          <button
            ref={(el) => {
              courseTabRefs.current[1] = el;
            }}
            id="course-tab-sessions"
            type="button"
            role="tab"
            aria-selected={tab === "sessions"}
            aria-controls="course-panel-sessions"
            tabIndex={tab === "sessions" ? 0 : -1}
            onKeyDown={(e) => handleCourseTabKeyDown(e, 1)}
            onClick={() => setTab("sessions")}
            className={`flex-1 sm:flex-initial min-h-[38px] whitespace-nowrap rounded-[10px] px-3 sm:px-4 py-1.5 text-xs sm:text-sm font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
              tab === "sessions"
                ? "bg-[var(--hd-accent)] text-[var(--hd-accent-ink)] shadow-xs"
                : "text-slate-700 dark:text-slate-200 hover:bg-black/5 dark:hover:bg-white/5"
            }`}
          >
            الجلسات والسجلات ({sessions.length})
          </button>
          <button
            ref={(el) => {
              courseTabRefs.current[2] = el;
            }}
            id="course-tab-settings"
            type="button"
            role="tab"
            aria-selected={tab === "settings"}
            aria-controls="course-panel-settings"
            tabIndex={tab === "settings" ? 0 : -1}
            onKeyDown={(e) => handleCourseTabKeyDown(e, 2)}
            onClick={() => setTab("settings")}
            className={`flex-1 sm:flex-initial min-h-[38px] whitespace-nowrap rounded-[10px] px-3 sm:px-4 py-1.5 text-xs sm:text-sm font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
              tab === "settings"
                ? "bg-[var(--hd-accent)] text-[var(--hd-accent-ink)] shadow-xs"
                : "text-slate-700 dark:text-slate-200 hover:bg-black/5 dark:hover:bg-white/5"
            }`}
          >
            إعدادات المادة
          </button>
        </div>
      </div>

      {banner && (
        <div
          role="alert"
          className={`p-4 rounded-2xl border text-sm font-bold ${
            banner.type === "ok"
              ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300"
              : "bg-red-500/10 border-red-500/30 text-red-600 dark:text-red-400"
          }`}
        >
          {banner.text}
        </div>
      )}

      {/* Tab 1: Course-specific Students */}
      {tab === "students" && (
        <section
          id="course-panel-students"
          role="tabpanel"
          aria-labelledby="course-tab-students"
          className="space-y-4"
        >
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
            <label htmlFor="course-student-search" className="sr-only">
              بحث في طلاب المادة
            </label>
            <input
              id="course-student-search"
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="بحث بالاسم أو الكود أو الفرقة أو المجموعة..."
              className="hd-input flex-1 min-h-[42px] rounded-[10px] px-3.5 py-2 text-sm"
            />
            <button
              type="button"
              onClick={handleExportStudents}
              disabled={filteredStudents.length === 0}
              className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-[10px] border border-black/12 dark:border-white/15 bg-transparent px-4 py-2 text-xs font-bold text-[#3f3a34] dark:text-slate-200 transition hover:bg-black/5 dark:hover:bg-white/10 disabled:opacity-45 whitespace-nowrap"
            >
              <Download className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>تصدير Excel ({filteredStudents.length})</span>
            </button>
          </div>

          {/* Mobile & Tablet Course Student Cards (<1280px) */}
          <div className="xl:hidden grid grid-cols-1 md:grid-cols-2 gap-3">
            {filteredStudents.length === 0 ? (
              <div className="md:col-span-2 hd-surface rounded-2xl p-8 text-center text-sm opacity-65">
                لا يوجد طلاب مطابقون للعرض في هذه المادة.
              </div>
            ) : (
              filteredStudents.map((s) => (
                <article
                  key={`m-${s.student_id}`}
                  className="hd-surface rounded-2xl p-4 space-y-3 text-start"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 space-y-1">
                      <h3 className="text-sm font-extrabold text-slate-900 dark:text-slate-50 leading-snug">
                        {s.name}
                      </h3>
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span
                          dir="ltr"
                          className="rounded-md bg-black/5 dark:bg-white/10 px-2 py-0.5 font-mono font-bold"
                        >
                          {s.student_code}
                        </span>
                        {(s.academic_year || s.section_group) && (
                          <span className="opacity-75">
                            {[s.academic_year, s.section_group].filter(Boolean).join(" • ")}
                          </span>
                        )}
                      </div>
                    </div>
                    <span
                      className={`shrink-0 rounded-md px-2 py-0.5 text-xs font-bold ${
                        s.is_active
                          ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                          : "bg-red-500/15 text-red-600 dark:text-red-400"
                      }`}
                    >
                      {s.is_active ? "نشط" : "معطّل"}
                    </span>
                  </div>

                  <div className="flex items-center justify-between text-xs">
                    <span className="opacity-75">
                      مرات الحضور: <strong className="tabular-nums">{s.attendance_count}</strong>
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingStudent(s);
                          setStuName(s.name);
                          setStuCode(s.student_code);
                          setStuYear(s.academic_year ?? "");
                        }}
                        className="inline-flex min-h-[40px] items-center rounded-[10px] bg-blue-500/10 hover:bg-blue-500/20 text-[var(--hd-accent)] px-3 py-2 font-bold"
                      >
                        تعديل
                      </button>
                      {s.has_device_bound && (
                        <button
                          type="button"
                          onClick={() => setConfirmModal({ kind: "reset_fp", student: s })}
                          className="inline-flex min-h-[40px] items-center rounded-[10px] bg-amber-500/10 hover:bg-amber-500/20 text-amber-700 dark:text-amber-300 px-3 py-2 font-bold"
                        >
                          ريست
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          setConfirmModal({ kind: "remove_enrollment", student: s })
                        }
                        className="inline-flex min-h-[40px] items-center rounded-[10px] bg-red-500/10 hover:bg-red-500/20 text-red-600 dark:text-red-400 px-3 py-2 font-bold"
                      >
                        إزالة
                      </button>
                    </div>
                  </div>
                </article>
              ))
            )}
          </div>

          <div className="hidden xl:block hd-surface rounded-2xl overflow-x-auto">
            <table className="w-full min-w-[740px] text-start text-sm">
              <thead className="text-xs bg-black/5 dark:bg-white/5 whitespace-nowrap">
                <tr>
                  <th className="px-2.5 2xl:px-4 py-3">الكود</th>
                  <th className="px-2.5 2xl:px-4 py-3">اسم الطالب</th>
                  <th className="px-2.5 2xl:px-4 py-3">الفرقة / المجموعة</th>
                  <th className="px-2.5 2xl:px-4 py-3">الحالة العامة</th>
                  <th className="px-2.5 2xl:px-4 py-3">الحضور</th>
                  <th className="px-2.5 2xl:px-4 py-3">ملاحظات المادة</th>
                  <th className="px-2.5 2xl:px-4 py-3 text-center">إجراءات</th>
                </tr>
              </thead>
              <tbody>
                {filteredStudents.map((s) => (
                  <tr
                    key={s.student_id}
                    className="border-b border-black/5 dark:border-white/5 last:border-0"
                  >
                    <td className="px-2.5 2xl:px-4 py-3 font-mono font-bold whitespace-nowrap">
                      {s.student_code}
                    </td>
                    <td className="px-2.5 2xl:px-4 py-3 font-semibold min-w-[135px] max-w-[180px] 2xl:max-w-[260px] leading-snug">
                      {s.name}
                    </td>
                    <td className="px-2.5 2xl:px-4 py-3 text-xs opacity-80 max-w-[130px] 2xl:max-w-[190px] leading-snug">
                      {[s.academic_year, s.section_group].filter(Boolean).join(" • ") || "—"}
                    </td>
                    <td className="px-2.5 2xl:px-4 py-3 whitespace-nowrap">
                      <span
                        title="الحالة العامة لملف الطالب عبر جميع المواد (تُدار من صفحة إدارة الطلاب)"
                        className={`inline-block rounded-md px-2 py-0.5 text-xs font-bold ${
                          s.is_active
                            ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                            : "bg-red-500/15 text-red-600 dark:text-red-400"
                        }`}
                      >
                        {s.is_active ? "نشط" : "معطّل عام"}
                      </span>
                    </td>
                    <td className="px-2.5 2xl:px-4 py-3 text-xs font-bold tabular-nums">
                      {s.attendance_count}
                    </td>
                    <td className="px-2.5 2xl:px-4 py-3 max-w-[135px] 2xl:max-w-[200px]">
                      {editingNoteId === s.student_id ? (
                        <div className="flex gap-1.5">
                          <input
                            type="text"
                            aria-label={`ملاحظة الطالب ${s.name}`}
                            value={noteInput}
                            onChange={(e) => setNoteInput(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                e.preventDefault();
                                handleSaveCourseNote(s.student_id);
                              } else if (e.key === "Escape") {
                                e.preventDefault();
                                e.stopPropagation();
                                setEditingNoteId(null);
                              }
                            }}
                            maxLength={500}
                            autoFocus
                            className="flex-1 rounded-lg border border-black/15 dark:border-white/15 bg-black/5 dark:bg-white/5 px-2 py-1 text-xs"
                          />
                          <button
                            type="button"
                            onClick={() => handleSaveCourseNote(s.student_id)}
                            className="text-emerald-600 text-xs font-bold hover:underline"
                          >
                            حفظ
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingNoteId(null)}
                            className="text-red-500 text-xs font-bold hover:underline"
                          >
                            إلغاء
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          title={s.notes || "اضغط لإضافة ملاحظة للمادة"}
                          onClick={() => {
                            setEditingNoteId(s.student_id);
                            setNoteInput(s.notes ?? "");
                          }}
                          className="text-right text-xs hover:text-blue-500 block truncate max-w-full"
                        >
                          {s.notes || <span className="opacity-45 italic">إضافة ملاحظة للمادة...</span>}
                        </button>
                      )}
                    </td>
                    <td className="px-2.5 2xl:px-4 py-3">
                      <div className="flex items-center justify-center gap-1 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingStudent(s);
                            setStuName(s.name);
                            setStuCode(s.student_code);
                            setStuYear(s.academic_year ?? "");
                          }}
                          className="min-h-[38px] rounded-[8px] bg-blue-500/10 hover:bg-blue-500/20 text-[var(--hd-accent)] px-2.5 py-1.5 text-xs font-bold"
                        >
                          تعديل
                        </button>
                        {s.has_device_bound && (
                          <button
                            type="button"
                            onClick={() => setConfirmModal({ kind: "reset_fp", student: s })}
                            className="min-h-[38px] rounded-[8px] bg-amber-500/10 hover:bg-amber-500/20 text-amber-700 dark:text-amber-300 px-2 py-1.5 text-xs font-bold"
                          >
                            ريست البصمة
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            setConfirmModal({ kind: "remove_enrollment", student: s })
                          }
                          className="min-h-[38px] inline-flex items-center gap-1 rounded-[8px] bg-red-500/10 hover:bg-red-500/20 text-red-600 dark:text-red-400 px-2 py-1.5 text-xs font-bold"
                        >
                          <UserMinus className="h-3.5 w-3.5" />
                          <span>إزالة</span>
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}

                {filteredStudents.length === 0 && (
                  <tr>
                    <td colSpan={7} className="px-6 py-10 text-center opacity-60">
                      لا يوجد طلاب مطابقون للعرض في هذه المادة.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {removedStudents.length > 0 && (
            <div className="hd-surface rounded-2xl p-4 space-y-3 border border-amber-500/20">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-extrabold">
                    الطلاب المُزالون من المادة ({removedStudents.length})
                  </h2>
                  <p className="text-xs opacity-70">
                    تمت إزالة قيدهم من هذه المادة مع حفظ سجلات حضورهم التاريخية، ولا يؤثر ذلك على موادهم الأخرى.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowRemovedStudents((prev) => !prev)}
                  className="rounded-xl bg-black/5 dark:bg-white/10 hover:bg-black/10 dark:hover:bg-white/20 px-3.5 py-1.5 text-xs font-bold transition"
                >
                  {showRemovedStudents ? "إخفاء القائمة" : "عرض وإعادة القيد"}
                </button>
              </div>

              {showRemovedStudents && (
                <div className="overflow-x-auto">
                  <table className="w-full text-right text-xs">
                    <thead className="bg-black/5 dark:bg-white/5">
                      <tr>
                        <th className="px-3 py-2">الكود</th>
                        <th className="px-3 py-2">الاسم</th>
                        <th className="px-3 py-2">الحضور التاريخي</th>
                        <th className="px-3 py-2">تاريخ الإزالة</th>
                        <th className="px-3 py-2 text-center">إجراء</th>
                      </tr>
                    </thead>
                    <tbody>
                      {removedStudents.map((rs) => (
                        <tr
                          key={rs.student_id}
                          className="border-b border-black/5 dark:border-white/5 last:border-0"
                        >
                          <td className="px-3 py-2.5 font-mono font-bold">{rs.student_code}</td>
                          <td className="px-3 py-2.5 font-semibold">{rs.name}</td>
                          <td className="px-3 py-2.5 font-bold">{rs.attendance_count}</td>
                          <td className="px-3 py-2.5 opacity-75">
                            {rs.removed_at
                              ? new Date(rs.removed_at).toLocaleDateString("ar-EG")
                              : "—"}
                          </td>
                          <td className="px-3 py-2.5 text-center">
                            <button
                              type="button"
                              onClick={() =>
                                setConfirmModal({ kind: "reactivate_enrollment", student: rs })
                              }
                              className="rounded-lg bg-emerald-600/15 hover:bg-emerald-600/25 text-emerald-700 dark:text-emerald-300 px-3 py-1 font-bold transition"
                            >
                              إعادة قيد بالمادة
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {/* Tab 2: Course Sessions & History */}
      {tab === "sessions" && (
        <section
          id="course-panel-sessions"
          role="tabpanel"
          aria-labelledby="course-tab-sessions"
          className="hd-surface rounded-2xl p-5 sm:p-6 space-y-4"
        >
          {sessions.length === 0 ? (
            <p className="text-center opacity-60 py-8 text-sm">
              لا توجد جلسات حضور مسجلة لهذه المادة حتى الآن.
            </p>
          ) : (
            <div className="space-y-3">
              {sessions.map((s) => {
                const lifecycle = computeSessionLifecycleStatus(s);
                const active = lifecycle === "active";
                const expired = lifecycle === "expired";
                return (
                  <div
                    key={s.id}
                    className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-2xl border border-black/10 dark:border-white/10"
                  >
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <span
                          className={`rounded-md px-2.5 py-0.5 text-xs font-bold ${
                            expired
                              ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                              : !active
                                ? "bg-slate-500/15 text-slate-600 dark:text-slate-300"
                                : "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                          }`}
                        >
                          {expired
                            ? "منتهية الصلاحية"
                            : !active
                              ? "منتهية"
                              : "نشطة"}
                        </span>
                        <span className="text-xs font-bold opacity-75">
                          الحضور: {s.attendance_count}
                        </span>
                      </div>
                      <p className="text-xs opacity-70">
                        فتحت: {new Date(s.opened_at).toLocaleString("ar-EG")}
                        {s.expires_at
                          ? ` • الإغلاق المحدد: ${new Date(s.expires_at).toLocaleString("ar-EG")}`
                          : ""}
                        {s.closed_at
                          ? ` • أُغلقت: ${new Date(s.closed_at).toLocaleString("ar-EG")}`
                          : ""}
                      </p>
                    </div>
                    <Link
                      href={`/instructor/attendance?courseId=${course.id}&sessionId=${s.id}`}
                      className="rounded-xl hd-btn-primary px-4 py-2 text-xs font-bold transition text-center"
                    >
                      {active ? "فتح عرض QR" : "عرض سجل الجلسة"}
                    </Link>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Tab 3: Course Settings (Edit, Archive/Restore, Safe Delete) */}
      {tab === "settings" && (
        <section
          id="course-panel-settings"
          role="tabpanel"
          aria-labelledby="course-tab-settings"
          className="grid grid-cols-1 md:grid-cols-2 gap-6"
        >
          <form onSubmit={handleSaveSettings} className="hd-surface rounded-2xl p-5 sm:p-6 space-y-4 text-start">
            <h2 className="text-lg font-extrabold flex items-center gap-2">
              <Edit3 className="h-4 w-4" />
              <span>تعديل معلومات المادة</span>
            </h2>
            <div className="space-y-2">
              <label htmlFor="settings-course-title" className="block text-xs font-bold">
                اسم المادة
              </label>
              <input
                id="settings-course-title"
                type="text"
                required
                minLength={2}
                maxLength={150}
                value={courseTitle}
                onChange={(e) => setCourseTitle(e.target.value)}
                className="hd-input w-full min-h-[42px] rounded-[10px] px-3.5 py-2.5 text-sm"
              />
            </div>
            <div className="space-y-2">
              <label htmlFor="settings-course-code" className="block text-xs font-bold">
                كود المادة
              </label>
              <input
                id="settings-course-code"
                type="text"
                maxLength={30}
                value={courseCode}
                onChange={(e) => setCourseCode(e.target.value)}
                className="hd-input w-full min-h-[42px] rounded-[10px] px-3.5 py-2.5 text-sm"
              />
            </div>
            <button
              type="submit"
              disabled={busy}
              className="w-full min-h-[42px] rounded-[10px] hd-btn-primary py-2.5 text-sm font-bold disabled:opacity-50"
            >
              {busy ? "جاري الحفظ..." : "حفظ التغييرات"}
            </button>
          </form>

          <div className="hd-surface rounded-2xl p-5 sm:p-6 space-y-4 text-start">
            <h2 className="text-lg font-extrabold">الأرشفة والحذف الآمن</h2>
            <p className="text-xs opacity-75 leading-relaxed">
              تُخفي الأرشفة المادة من المواد النشطة دون المساس بسجلات الحضور أو القيود التاريخية. أما الحذف النهائي فمُتاح فقط عند خلو المادة من الطلاب والجلسات.
            </p>
            <div className="space-y-3 pt-2">
              {course.archived_at ? (
                <button
                  type="button"
                  onClick={() => setConfirmModal({ kind: "restore" })}
                  className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white py-2.5 text-sm font-bold"
                >
                  <ArchiveRestore className="h-4 w-4" />
                  <span>استعادة المادة من الأرشيف</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmModal({ kind: "archive" })}
                  className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white py-2.5 text-sm font-bold"
                >
                  <Archive className="h-4 w-4" />
                  <span>أرشفة المادة</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setConfirmModal({ kind: "delete_course" })}
                className="w-full inline-flex items-center justify-center gap-2 rounded-xl border border-red-500/40 bg-red-500/10 hover:bg-red-500/20 text-red-600 dark:text-red-400 py-2.5 text-sm font-bold"
              >
                <Trash2 className="h-4 w-4" />
                <span>حذف المادة نهائياً</span>
              </button>
            </div>
          </div>
        </section>
      )}

      {/* Edit Student Modal */}
      {editingStudent && (
        <ModalDialog className="space-y-4">
          <form onSubmit={handleSaveStudentProfile} className="space-y-4">
            <h3 className="text-lg font-extrabold">تعديل بيانات الطالب</h3>
            <div className="space-y-2">
              <label htmlFor="edit-stu-name" className="block text-xs font-bold">
                اسم الطالب
              </label>
              <input
                id="edit-stu-name"
                type="text"
                required
                minLength={2}
                maxLength={120}
                value={stuName}
                onChange={(e) => setStuName(e.target.value)}
                className={MODAL_INPUT_CLASS}
              />
            </div>
            <div className="space-y-2">
              <label htmlFor="edit-stu-code" className="block text-xs font-bold">
                الكود الجامعي
              </label>
              <input
                id="edit-stu-code"
                type="text"
                required
                minLength={2}
                maxLength={50}
                value={stuCode}
                onChange={(e) => setStuCode(e.target.value)}
                className={`${MODAL_INPUT_CLASS} font-mono`}
              />
            </div>
            <div className="space-y-2">
              <label htmlFor="edit-stu-year" className="block text-xs font-bold">
                الفرقة الدراسية (اختياري)
              </label>
              <input
                id="edit-stu-year"
                type="text"
                maxLength={50}
                value={stuYear}
                onChange={(e) => setStuYear(e.target.value)}
                className={MODAL_INPUT_CLASS}
              />
            </div>
            <div className="flex justify-end gap-3 pt-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => setEditingStudent(null)}
                className={MODAL_CANCEL_BUTTON_CLASS}
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={busy}
                aria-busy={busy}
                className="inline-flex items-center justify-center gap-2 rounded-xl hd-btn-primary px-5 py-2 text-sm font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 disabled:opacity-50"
              >
                {busy && <LoadingSpinner size="sm" />}
                <span>{busy ? "جاري الحفظ..." : "حفظ"}</span>
              </button>
            </div>
          </form>
        </ModalDialog>
      )}

      {/* Confirm Action Modal */}
      {confirmModal && (
        <ModalDialog className="space-y-4">
          <h3 className="text-lg font-extrabold">
            {confirmModal.kind === "remove_enrollment"
              ? `إزالة "${confirmModal.student.name}" من المادة`
              : confirmModal.kind === "reactivate_enrollment"
                ? `إعادة قيد "${confirmModal.student.name}" في المادة`
                : confirmModal.kind === "reset_fp"
                  ? `إعادة ضبط بصمة "${confirmModal.student.name}"`
                  : confirmModal.kind === "archive"
                    ? "تأكيد أرشفة المادة"
                    : confirmModal.kind === "restore"
                      ? "تأكيد استعادة المادة"
                      : "تأكيد حذف المادة"}
          </h3>
          <p className={`text-sm leading-relaxed ${MODAL_MUTED_TEXT_CLASS}`}>
            {confirmModal.kind === "remove_enrollment"
              ? "سيتم إلغاء قيد الطالب من هذه المادة فقط مع بقاء ملفه وقيده في المواد الأخرى وحالته العامة كما هي. وإذا كانت له سجلات حضور تاريخية في هذه المادة فسيُحفظ سجل الحضور وتُلغى أهليته في هذه المادة فقط."
              : confirmModal.kind === "reactivate_enrollment"
                ? "سيتم تفعيل قيد الطالب في هذه المادة مجدداً دون تكرار، مع الاحتفاظ بسجلات حضوره التاريخية السابقة."
                : confirmModal.kind === "reset_fp"
                  ? "سيتمكن الطالب من تسجيل الحضور من جهاز جديد عند مسح QR القادم."
                  : confirmModal.kind === "archive"
                    ? "ستُحفظ كافة بيانات الطلاب وسجلات الحضور التاريخية مع إخفاء المادة من قائمة المواد النشطة."
                    : confirmModal.kind === "restore"
                      ? "ستعود المادة إلى قائمة المواد النشطة."
                      : "يتم الحذف النهائي فقط إذا لم يكن للمادة أي طلاب أو جلسات أو سجلات حضور."}
          </p>
          <div className="flex justify-end gap-3 pt-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => setConfirmModal(null)}
              className={MODAL_CANCEL_BUTTON_CLASS}
            >
              إلغاء
            </button>
            <button
              type="button"
              disabled={busy}
              aria-busy={busy}
              onClick={handleConfirmAction}
              className={`inline-flex items-center justify-center gap-2 rounded-xl px-5 py-2 text-sm font-bold text-white focus-visible:outline-none focus-visible:ring-2 disabled:opacity-50 ${
                confirmModal.kind === "reactivate_enrollment" || confirmModal.kind === "restore"
                  ? "bg-emerald-600 hover:bg-emerald-700 focus-visible:ring-emerald-500"
                  : "bg-red-600 hover:bg-red-700 focus-visible:ring-red-500"
              }`}
            >
              {busy && <LoadingSpinner size="sm" />}
              <span>{busy ? "جاري التنفيذ..." : "تأكيد"}</span>
            </button>
          </div>
        </ModalDialog>
      )}
    </div>
  );
}
