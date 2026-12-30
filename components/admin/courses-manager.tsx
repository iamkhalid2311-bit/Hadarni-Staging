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
  Search,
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
  const [searchQuery, setSearchQuery] = useState("");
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
  const displayed = useMemo(() => {
    const base = tab === "active" ? activeCourses : archivedCourses;
    const q = searchQuery.trim().toLowerCase();
    if (!q) return base;
    return base.filter(
      (c) =>
        c.title.toLowerCase().includes(q) ||
        (c.code && c.code.toLowerCase().includes(q))
    );
  }, [tab, activeCourses, archivedCourses, searchQuery]);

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
      {/* Core 2.0 Filter Pills & Search */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="hd-surface-subtle inline-flex rounded-full p-1 gap-1">
          <button
            type="button"
            onClick={() => setTab("active")}
            className={`min-h-[36px] rounded-full px-4 py-1.5 text-xs font-semibold transition ${
              tab === "active"
                ? "bg-[var(--hd-surface)] text-[var(--hd-ink)] shadow-sm"
                : "text-[var(--hd-ink-muted)] hover:text-[var(--hd-ink)]"
            }`}
          >
            المواد النشطة ({activeCourses.length})
          </button>
          <button
            type="button"
            onClick={() => setTab("archived")}
            className={`min-h-[36px] rounded-full px-4 py-1.5 text-xs font-semibold transition ${
              tab === "archived"
                ? "bg-[var(--hd-surface)] text-[var(--hd-ink)] shadow-sm"
                : "text-[var(--hd-ink-muted)] hover:text-[var(--hd-ink)]"
            }`}
          >
            الأرشيف ({archivedCourses.length})
          </button>
        </div>

        <div className="relative min-w-[210px] flex-1 sm:max-w-[260px]">
          <Search
            className="h-4 w-4 absolute start-3.5 top-1/2 -translate-y-1/2 pointer-events-none text-[var(--hd-ink-muted)]"
            aria-hidden="true"
          />
          <input
            id="courses-search-filter"
            name="coursesSearch"
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="ابحث باسم المادة أو الكود..."
            className="hd-input w-full h-10 rounded-full ps-9 pe-4 text-xs"
          />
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

      {/* Core 2.0 Course Bento Cards */}
      <div
        className={`grid gap-4 ${
          displayed.length <= 1 ? "grid-cols-1" : "grid-cols-1 xl:grid-cols-2"
        }`}
      >
        {displayed.map((course, idx) => {
          const thumbColors = [
            "from-emerald-200 to-emerald-400 text-emerald-950",
            "from-orange-200 to-orange-400 text-orange-950",
            "from-blue-200 to-blue-400 text-blue-950",
            "from-amber-200 to-amber-400 text-amber-950",
          ][idx % 4];

          return (
          <div
            key={course.id}
            className="hd-surface p-5 rounded-[22px] flex flex-col justify-between space-y-4 text-start"
          >
            <div className="space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div
                    className={`w-11 h-11 rounded-xl bg-gradient-to-br ${thumbColors} flex items-center justify-center text-[11px] font-extrabold shrink-0`}
                  >
                    {(course.code || "—").slice(0, 4)}
                  </div>
                  <div className="min-w-0">
                    <h3 className="text-[15px] font-bold leading-snug truncate">{course.title}</h3>
                    <div className="text-[11.5px] text-[var(--hd-ink-muted)] mt-0.5">
                      {course.code || "بدون رمز"}
                    </div>
                  </div>
                </div>
                <span
                  className={`text-[11px] px-2.5 py-0.5 rounded-md font-semibold shrink-0 ${
                    course.archived_at
                      ? "bg-red-500/10 text-red-600 dark:text-red-400"
                      : "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                  }`}
                >
                  {course.archived_at ? "مؤرشفة" : "نشطة"}
                </span>
              </div>

              <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-[var(--hd-ink-muted)]">
                <span>
                  الطلاب المقيدون: <strong className="text-[var(--hd-ink)] tabular-nums">{course.enrollments_count}</strong>
                </span>
                <span>
                  الجلسات: <strong className="text-[var(--hd-ink)] tabular-nums">{course.sessions_count}</strong>
                </span>
                {course.has_active_session && (
                  <span className="text-emerald-600 dark:text-emerald-400 font-bold">
                    • جلسة نشطة الآن
                  </span>
                )}
              </div>
            </div>

            <div className="space-y-2.5 pt-3 border-t border-[var(--hd-border)]">
              <div className="flex flex-col sm:flex-row sm:flex-wrap gap-2">
                <Link
                  href={`/instructor/courses/${course.id}`}
                  className="flex-1 min-w-[132px] min-h-[40px] inline-flex items-center justify-center gap-1.5 rounded-full hd-btn-secondary px-3 py-2 text-xs font-semibold whitespace-nowrap transition"
                >
                  <FolderOpen className="h-3.5 w-3.5 shrink-0" />
                  <span>التفاصيل والطلاب</span>
                  <NavLinkStatusIndicator />
                </Link>
                {!course.archived_at ? (
                  <Link
                    href={`/instructor/attendance?courseId=${course.id}`}
                    className="flex-1 min-w-[100px] min-h-[40px] inline-flex items-center justify-center gap-1.5 rounded-full hd-btn-primary px-3 py-2 text-xs font-semibold whitespace-nowrap transition"
                  >
                    <QrCode className="h-3.5 w-3.5 shrink-0" />
                    <span>الجلسات</span>
                    <NavLinkStatusIndicator />
                  </Link>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmAction({ type: "restore", course })}
                    className="flex-1 min-w-[100px] min-h-[40px] inline-flex items-center justify-center gap-1.5 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white px-3 py-2 text-xs font-semibold whitespace-nowrap transition"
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
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[10px] px-2.5 text-xs font-bold text-[var(--hd-accent)] hover:bg-blue-500/10 transition"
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
          );
        })}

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
                className="inline-flex items-center justify-center gap-2 rounded-xl hd-btn-primary px-5 py-2 text-sm font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 disabled:opacity-50"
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
