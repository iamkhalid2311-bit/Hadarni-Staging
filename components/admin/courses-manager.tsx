"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Archive,
  ArchiveRestore,
  Edit3,
  QrCode,
  Trash2,
  FolderOpen,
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

export interface ManagedCourseItem {
  id: string;
  title: string;
  code: string | null;
  archived_at: string | null;
  created_at: string;
  enrollments_count: number;
  sessions_count: number;
  has_active_session: boolean;
}

export function CoursesManager({ courses }: { courses: ManagedCourseItem[] }) {
  const router = useRouter();
  const [tab, setTab] = useState<"active" | "archived">("active");
  const [banner, setBanner] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  const [editingCourse, setEditingCourse] = useState<ManagedCourseItem | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editCode, setEditCode] = useState("");
  const [busy, setBusy] = useState(false);

  const [confirmAction, setConfirmAction] = useState<{
    type: "archive" | "restore" | "delete";
    course: ManagedCourseItem;
  } | null>(null);

  const activeCourses = useMemo(
    () => courses.filter((c) => c.archived_at === null),
    [courses]
  );
  const archivedCourses = useMemo(
    () => courses.filter((c) => c.archived_at !== null),
    [courses]
  );
  const displayed = tab === "active" ? activeCourses : archivedCourses;

  const openEditModal = (course: ManagedCourseItem) => {
    setBanner(null);
    setEditTitle(course.title);
    setEditCode(course.code ?? "");
    setEditingCourse(course);
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingCourse || busy) return;
    setBusy(true);
    setBanner(null);
    try {
      const res = await updateCourseAction(editingCourse.id, editTitle, editCode);
      if ("error" in res) {
        setBanner({ type: "err", text: res.error });
        return;
      }
      setEditingCourse(null);
      setBanner({ type: "ok", text: "تم تحديث بيانات المادة بنجاح." });
      router.refresh();
    } catch {
      setBanner({ type: "err", text: "تعذر الاتصال بالخادم أثناء حفظ التعديلات. حاول مرة أخرى." });
    } finally {
      setBusy(false);
    }
  };

  const handleExecuteConfirm = async () => {
    if (!confirmAction || busy) return;
    setBusy(true);
    setBanner(null);
    try {
      const { type, course } = confirmAction;
      if (type === "archive" || type === "restore") {
        const res = await setCourseArchivedAction(course.id, type === "archive");
        if ("error" in res) {
          setBanner({ type: "err", text: res.error });
          setConfirmAction(null);
          return;
        }
        setBanner({
          type: "ok",
          text:
            type === "archive"
              ? `تمت أرشفة مادة "${course.title}" مع الحفاظ على كافة السجلات التاريخية.`
              : `تمت استعادة مادة "${course.title}" إلى المواد النشطة.`,
        });
      } else {
        const res = await deleteCourseSafeAction(course.id);
        if ("error" in res) {
          setBanner({ type: "err", text: res.error });
          setConfirmAction(null);
          return;
        }
        setBanner({ type: "ok", text: `تم حذف مادة "${course.title}" بنجاح.` });
      }
      setConfirmAction(null);
      router.refresh();
    } catch {
      setConfirmAction(null);
      setBanner({ type: "err", text: "تعذر الاتصال بالخادم أثناء تنفيذ العملية. حاول مرة أخرى." });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Filter Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="hd-surface-subtle inline-flex rounded-xl p-1 gap-1">
          <button
            type="button"
            onClick={() => setTab("active")}
            className={`min-h-[38px] rounded-[10px] px-4 py-1.5 text-xs sm:text-sm font-bold transition ${
              tab === "active"
                ? "bg-blue-600 text-white shadow-sm"
                : "text-slate-700 dark:text-slate-200 hover:bg-black/5 dark:hover:bg-white/5"
            }`}
          >
            المواد النشطة ({activeCourses.length})
          </button>
          <button
            type="button"
            onClick={() => setTab("archived")}
            className={`min-h-[38px] rounded-[10px] px-4 py-1.5 text-xs sm:text-sm font-bold transition ${
              tab === "archived"
                ? "bg-amber-600 text-white shadow-sm"
                : "text-slate-700 dark:text-slate-200 hover:bg-black/5 dark:hover:bg-white/5"
            }`}
          >
            الأرشيف ({archivedCourses.length})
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

      {/* Course Cards */}
      <div
        className={`grid gap-4 ${
          displayed.length <= 1 ? "grid-cols-1" : "grid-cols-1 xl:grid-cols-2"
        }`}
      >
        {displayed.map((course) => (
          <div
            key={course.id}
            className="hd-surface p-5 rounded-2xl flex flex-col justify-between space-y-4 text-start"
          >
            <div className="space-y-2">
              <div className="flex items-start justify-between gap-2">
                <h3 className="text-lg font-extrabold leading-snug">{course.title}</h3>
                <div className="flex items-center gap-1.5 shrink-0">
                  {course.code && (
                    <span className="bg-blue-500/10 text-blue-600 dark:text-blue-400 text-xs px-2.5 py-1 rounded-md font-bold">
                      {course.code}
                    </span>
                  )}
                  {course.archived_at && (
                    <span className="bg-amber-500/15 text-amber-700 dark:text-amber-300 text-xs px-2.5 py-1 rounded-md font-bold">
                      مؤرشفة
                    </span>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs opacity-75">
                <span>
                  الطلاب المقيدون: <strong>{course.enrollments_count}</strong>
                </span>
                <span>
                  الجلسات: <strong>{course.sessions_count}</strong>
                </span>
                {course.has_active_session && (
                  <span className="text-emerald-600 dark:text-emerald-400 font-bold">
                    • جلسة نشطة الآن
                  </span>
                )}
              </div>
            </div>

            <div className="space-y-2.5 pt-3 border-t border-black/10 dark:border-white/10">
              <div className="flex flex-col sm:flex-row sm:flex-wrap gap-2">
                <Link
                  href={`/instructor/courses/${course.id}`}
                  className="flex-1 min-w-[132px] min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-[10px] border border-black/12 dark:border-white/15 bg-black/[0.03] dark:bg-white/[0.05] hover:bg-black/[0.07] dark:hover:bg-white/10 px-2.5 py-2 text-xs font-bold whitespace-nowrap transition"
                >
                  <FolderOpen className="h-3.5 w-3.5 shrink-0" />
                  <span>التفاصيل والطلاب</span>
                  <NavLinkStatusIndicator />
                </Link>
                {!course.archived_at ? (
                  <Link
                    href={`/instructor/attendance?courseId=${course.id}`}
                    className="flex-1 min-w-[100px] min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-[10px] bg-blue-600 hover:bg-blue-700 text-white px-2.5 py-2 text-xs font-bold whitespace-nowrap transition"
                  >
                    <QrCode className="h-3.5 w-3.5 shrink-0" />
                    <span>الجلسات</span>
                    <NavLinkStatusIndicator />
                  </Link>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmAction({ type: "restore", course })}
                    className="flex-1 min-w-[100px] min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-[10px] bg-emerald-600 hover:bg-emerald-700 text-white px-2.5 py-2 text-xs font-bold whitespace-nowrap transition"
                  >
                    <ArchiveRestore className="h-3.5 w-3.5 shrink-0" />
                    <span>استعادة</span>
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-1 pt-0.5">
                <button
                  type="button"
                  onClick={() => openEditModal(course)}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[10px] px-2.5 text-xs font-bold text-blue-600 dark:text-blue-400 hover:bg-blue-500/10 transition"
                >
                  <Edit3 className="h-3.5 w-3.5" />
                  <span>تعديل</span>
                </button>

                <div className="flex items-center gap-1">
                  {!course.archived_at && (
                    <button
                      type="button"
                      onClick={() => setConfirmAction({ type: "archive", course })}
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[10px] px-2.5 text-xs font-bold text-amber-700 dark:text-amber-400 hover:bg-amber-500/10 transition"
                    >
                      <Archive className="h-3.5 w-3.5" />
                      <span>أرشفة</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setConfirmAction({ type: "delete", course })}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[10px] px-2.5 text-xs font-bold text-red-600 dark:text-red-400 hover:bg-red-500/10 transition"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>حذف</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        ))}

        {displayed.length === 0 && (
          <div className="md:col-span-2 text-center p-12 border border-dashed border-black/15 dark:border-white/20 rounded-2xl">
            <p className="opacity-60 font-semibold text-sm">
              {tab === "active"
                ? "لا توجد مواد نشطة حالياً. أضف مادتك الأولى للبدء."
                : "لا توجد مواد مؤرشفة."}
            </p>
          </div>
        )}
      </div>

      {/* Edit Course Modal */}
      {editingCourse && (
        <ModalDialog className="space-y-4">
          <form onSubmit={handleSaveEdit} className="space-y-4">
            <h3 className="text-lg font-extrabold">تعديل بيانات المادة</h3>
            <div className="space-y-2">
              <label htmlFor="edit-course-title" className="block text-xs font-bold">
                اسم المادة
              </label>
              <input
                id="edit-course-title"
                type="text"
                required
                minLength={2}
                maxLength={150}
                value={editTitle}
                onChange={(e) => setEditTitle(e.target.value)}
                className={MODAL_INPUT_CLASS}
              />
            </div>
            <div className="space-y-2">
              <label htmlFor="edit-course-code" className="block text-xs font-bold">
                كود المادة (اختياري)
              </label>
              <input
                id="edit-course-code"
                type="text"
                maxLength={30}
                value={editCode}
                onChange={(e) => setEditCode(e.target.value)}
                className={MODAL_INPUT_CLASS}
              />
            </div>
            <div className="flex justify-end gap-3 pt-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => setEditingCourse(null)}
                className={MODAL_CANCEL_BUTTON_CLASS}
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={busy}
                aria-busy={busy}
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white px-5 py-2 text-sm font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 disabled:opacity-50"
              >
                {busy && <LoadingSpinner size="sm" />}
                <span>{busy ? "جاري الحفظ..." : "حفظ التعديلات"}</span>
              </button>
            </div>
          </form>
        </ModalDialog>
      )}

      {/* Archive / Restore / Safe Delete Confirmation Modal */}
      {confirmAction && (
        <ModalDialog className="space-y-4">
          <h3 className="text-lg font-extrabold">
            {confirmAction.type === "archive"
              ? `تأكيد أرشفة "${confirmAction.course.title}"`
              : confirmAction.type === "restore"
                ? `استعادة "${confirmAction.course.title}"`
                : `تأكيد حذف "${confirmAction.course.title}"`}
          </h3>
          <p className={`text-sm leading-relaxed ${MODAL_MUTED_TEXT_CLASS}`}>
            {confirmAction.type === "archive"
              ? "ستختفي المادة من قائمة المواد النشطة والجلسات الجديدة، لكنها ستبقى محفوظة بكامل طلابها وسجلات حضورها التاريخية ويمكنك استعادتها في أي وقت."
              : confirmAction.type === "restore"
                ? "ستعود المادة إلى قائمة المواد النشطة لتتمكن من بدء جلسات جديدة لها."
                : "يسمح النظام بالحذف النهائي فقط للمواد التي لا تحتوي على طلاب مقيدين أو جلسات أو سجلات حضور تاريخية. في حال وجود سجلات، استخدم خيار الأرشفة بدلاً من الحذف."}
          </p>
          <div className="flex justify-end gap-3 pt-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => setConfirmAction(null)}
              className={MODAL_CANCEL_BUTTON_CLASS}
            >
              إلغاء
            </button>
            <button
              type="button"
              disabled={busy}
              aria-busy={busy}
              onClick={handleExecuteConfirm}
              className={`inline-flex items-center justify-center gap-2 rounded-xl px-5 py-2 text-sm font-bold text-white focus-visible:outline-none focus-visible:ring-2 disabled:opacity-50 ${
                confirmAction.type === "delete"
                  ? "bg-red-600 hover:bg-red-700 focus-visible:ring-red-500"
                  : confirmAction.type === "archive"
                    ? "bg-amber-600 hover:bg-amber-700 focus-visible:ring-amber-500"
                    : "bg-emerald-600 hover:bg-emerald-700 focus-visible:ring-emerald-500"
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
