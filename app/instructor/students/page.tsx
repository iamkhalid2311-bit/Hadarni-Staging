"use client";

import React, { useState, useEffect, useMemo, useRef, useCallback } from "react";
import Link from "next/link";
import * as XLSX from "xlsx";
import { Download, Edit3, FileSpreadsheet, MoreVertical, RotateCcw, Trash2, UserMinus, UserPlus } from "lucide-react";
import { sanitizeSpreadsheetCell } from "@/lib/utils";
import {
  addSingleStudentAction,
  deleteStudentAction,
  editStudentProfileAction,
  fetchStudentsData,
  removeStudentFromCourseAction,
  resetFingerprintAction,
  toggleStudentActiveAction,
  updateStudentNotesAction,
  uploadStudentsAction,
  type InstructorStudentItem,
} from "@/app/admin/students/actions";
function normalizeStudentCodeInput(value: string): string {
  return value.trim();
}

function isValidStudentCodeInput(value: string): boolean {
  return value.length >= 2 && value.length <= 50 && /^[A-Za-z0-9_-]+$/.test(value);
}
import {
  ModalDialog,
  MODAL_CANCEL_BUTTON_CLASS,
  MODAL_INPUT_CLASS,
  MODAL_MUTED_TEXT_CLASS,
} from "@/components/ui/modal-dialog";
import {
  InlineLoadingBanner,
  LoadingSpinner,
  NavLinkStatusIndicator,
  PageLoadingSkeleton,
} from "@/components/ui/loading";

type Course = { id: string; title: string };
type SortKey = "name" | "student_code" | "academic_year" | "course_title" | "created_at";
type OpenStudentMenu = {
  key: string;
  student: InstructorStudentItem;
  isMobile: boolean;
  top?: number;
  bottom?: number;
  left: number;
};

export default function StudentsPage() {
  const [students, setStudents] = useState<InstructorStudentItem[]>([]);
  const [courses, setCourses] = useState<Course[]>([]);
  const [selectedCourse, setSelectedCourse] = useState("");
  const [filterCourseId, setFilterCourseId] = useState("all");
  const [isImportOpen, setIsImportOpen] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadMsg, setUploadMsg] = useState("");
  const [banner, setBanner] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  // Add Student modal state (primary workflow)
  const [isAddOpen, setIsAddOpen] = useState(false);
  const [addCourseId, setAddCourseId] = useState("");
  const [addName, setAddName] = useState("");
  const [addCode, setAddCode] = useState("");
  const [addYear, setAddYear] = useState("");
  const [addSectionGroup, setAddSectionGroup] = useState("");
  const [addSerialNumber, setAddSerialNumber] = useState("");
  const [addFieldErrors, setAddFieldErrors] = useState<{
    course_id?: string;
    name?: string;
    student_code?: string;
    academic_year?: string;
    section_group?: string;
    serial_number?: string;
  }>({});
  const [addFormError, setAddFormError] = useState<string | null>(null);
  const [isAdding, setIsAdding] = useState(false);

  // Sort & Search
  const [sortKey, setSortKey] = useState<SortKey>("created_at");
  const [sortAsc, setSortAsc] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");

  // Course-scoped Notes editing (`studentId:courseId`)
  const [editingNoteKey, setEditingNoteKey] = useState<string | null>(null);
  const [notesValue, setNotesValue] = useState("");
  const [openMenu, setOpenMenu] = useState<OpenStudentMenu | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const lastMenuTriggerRef = useRef<HTMLButtonElement | null>(null);
  const focusRafRef = useRef<number | null>(null);

  // Student profile editing modal
  const [editingStudent, setEditingStudent] = useState<InstructorStudentItem | null>(null);
  const [editName, setEditName] = useState("");
  const [editCode, setEditCode] = useState("");
  const [editYear, setEditYear] = useState("");

  // Inline confirmation modal (no blocking confirm/alert)
  const [confirmModal, setConfirmModal] = useState<
    | { kind: "reset"; student: InstructorStudentItem }
    | { kind: "remove_course"; student: InstructorStudentItem }
    | { kind: "delete"; student: InstructorStudentItem }
    | { kind: "toggle_global_active"; student: InstructorStudentItem }
    | null
  >(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const loadData = async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const data = await fetchStudentsData();
      setStudents(data.students);
      setCourses(data.courses);
    } catch {
      const msg = "تعذر تحميل بيانات الطلاب. يرجى التحقق من الاتصال والمحاولة مجدداً.";
      setLoadError(msg);
      setBanner({ type: "err", text: msg });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const closeStudentActionMenu = useCallback((restoreFocus = false) => {
    if (focusRafRef.current !== null) {
      cancelAnimationFrame(focusRafRef.current);
      focusRafRef.current = null;
    }
    setOpenMenu(null);
    if (restoreFocus) {
      const trigger = lastMenuTriggerRef.current;
      focusRafRef.current = requestAnimationFrame(() => {
        focusRafRef.current = null;
        if (trigger?.isConnected) {
          trigger.focus();
        }
      });
    }
  }, []);

  useEffect(() => {
    return () => {
      if (focusRafRef.current !== null) {
        cancelAnimationFrame(focusRafRef.current);
        focusRafRef.current = null;
      }
    };
  }, []);

  const openStudentActionMenu = (
    key: string,
    student: InstructorStudentItem,
    isMobile: boolean,
    triggerEl: HTMLButtonElement,
    viaKeyboard: boolean
  ) => {
    if (openMenu?.key === key) {
      closeStudentActionMenu(viaKeyboard);
      return;
    }

    const rect = triggerEl.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const menuWidth = 176;
    const itemCount = (isMobile ? 1 : 0) + (student.has_device_bound ? 1 : 0) + 2;
    const estimatedHeight = itemCount * 42 + 16;
    const left = Math.max(8, Math.min(rect.left, vw - menuWidth - 8));
    const spaceBelow = vh - rect.bottom;
    const spaceAbove = rect.top;

    lastMenuTriggerRef.current = triggerEl;

    if (spaceBelow >= estimatedHeight + 8 || spaceBelow >= spaceAbove) {
      setOpenMenu({
        key,
        student,
        isMobile,
        top: Math.max(8, Math.min(rect.bottom + 4, vh - estimatedHeight - 8)),
        left,
      });
    } else {
      setOpenMenu({
        key,
        student,
        isMobile,
        bottom: Math.max(8, Math.min(vh - rect.top + 4, vh - estimatedHeight - 8)),
        left,
      });
    }
  };

  useEffect(() => {
    if (!openMenu) return;

    const initialFocusRaf = requestAnimationFrame(() => {
      const firstEnabled = menuRef.current?.querySelector<HTMLButtonElement>(
        '[role="menuitem"]:not(:disabled)'
      );
      if (firstEnabled?.isConnected) {
        firstEnabled.focus();
      }
    });

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        closeStudentActionMenu(true);
      }
    };
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (
        target &&
        !menuRef.current?.contains(target) &&
        !lastMenuTriggerRef.current?.contains(target)
      ) {
        closeStudentActionMenu(false);
      }
    };
    const onScrollOrResize = () => {
      closeStudentActionMenu(false);
    };

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("scroll", onScrollOrResize, { capture: true, passive: true });
    window.addEventListener("resize", onScrollOrResize);
    return () => {
      cancelAnimationFrame(initialFocusRaf);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("scroll", onScrollOrResize, { capture: true });
      window.removeEventListener("resize", onScrollOrResize);
    };
  }, [openMenu, closeStudentActionMenu]);

  const handleMenuKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const items = Array.from(
      menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? []
    ).filter((el) => !el.disabled);
    if (items.length === 0) return;

    const activeIdx = items.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === "ArrowDown") {
      e.preventDefault();
      const next = activeIdx >= 0 ? (activeIdx + 1) % items.length : 0;
      items[next]?.focus();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      const prev =
        activeIdx >= 0 ? (activeIdx - 1 + items.length) % items.length : items.length - 1;
      items[prev]?.focus();
    } else if (e.key === "Home") {
      e.preventDefault();
      items[0]?.focus();
    } else if (e.key === "End") {
      e.preventDefault();
      items[items.length - 1]?.focus();
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      closeStudentActionMenu(true);
    } else if (e.key === "Tab") {
      closeStudentActionMenu(false);
    }
  };

  const filteredStudents = useMemo(() => {
    let result = [...students];

    if (filterCourseId !== "all") {
      result = result.filter((s) => s.course_id === filterCourseId);
    }

    if (searchQuery.trim()) {
      const q = searchQuery.trim().toLowerCase();
      result = result.filter(
        (s) =>
          s.name.toLowerCase().includes(q) ||
          s.student_code.toLowerCase().includes(q) ||
          s.course_title.toLowerCase().includes(q) ||
          (s.academic_year && s.academic_year.toLowerCase().includes(q))
      );
    }

    result.sort((a, b) => {
      const aVal = (a[sortKey] || "").toString().toLowerCase();
      const bVal = (b[sortKey] || "").toString().toLowerCase();
      if (aVal < bVal) return sortAsc ? -1 : 1;
      if (aVal > bVal) return sortAsc ? 1 : -1;
      return 0;
    });

    return result;
  }, [students, filterCourseId, searchQuery, sortKey, sortAsc]);

  const handleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortAsc(!sortAsc);
    } else {
      setSortKey(key);
      setSortAsc(true);
    }
  };

  const openAddStudentModal = () => {
    setAddFieldErrors({});
    setAddFormError(null);
    setAddName("");
    setAddCode("");
    setAddYear("");
    setAddSectionGroup("");
    setAddSerialNumber("");
    if (filterCourseId !== "all" && courses.some((c) => c.id === filterCourseId)) {
      setAddCourseId(filterCourseId);
    } else if (courses.length === 1) {
      setAddCourseId(courses[0].id);
    } else {
      setAddCourseId("");
    }
    setIsAddOpen(true);
  };

  const handleAddStudentSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isAdding) return;

    const fieldErrors: typeof addFieldErrors = {};
    const trimmedCourseId = addCourseId.trim();
    const normalizedCode = normalizeStudentCodeInput(addCode);
    const trimmedName = addName.trim();
    const trimmedYear = addYear.trim();
    const trimmedGroup = addSectionGroup.trim();
    const trimmedSerial = addSerialNumber.trim();

    if (!trimmedCourseId) {
      fieldErrors.course_id = "يرجى اختيار المادة الدراسية.";
    }
    if (trimmedName.length < 2 || trimmedName.length > 120) {
      fieldErrors.name = "اسم الطالب يجب أن يكون بين حرفين و120 حرفاً.";
    }
    if (!isValidStudentCodeInput(normalizedCode)) {
      fieldErrors.student_code =
        "أدخل كوداً جامعياً صالحاً (حروف إنجليزية وأرقام و _ أو - فقط).";
    }
    if (trimmedYear.length > 50) {
      fieldErrors.academic_year = "الفرقة الدراسية يجب ألا تتجاوز 50 حرفاً.";
    }
    if (trimmedGroup.length > 50) {
      fieldErrors.section_group = "المجموعة/السكشن يجب ألا يتجاوز 50 حرفاً.";
    }
    if (trimmedSerial.length > 30) {
      fieldErrors.serial_number = "الرقم التسلسلي يجب ألا يتجاوز 30 حرفاً.";
    }

    if (Object.keys(fieldErrors).length > 0) {
      setAddFieldErrors(fieldErrors);
      setAddFormError(null);
      return;
    }

    setAddFieldErrors({});
    setAddFormError(null);
    setBanner(null);
    setIsAdding(true);

    try {
      const res = await addSingleStudentAction({
        course_id: trimmedCourseId,
        student_code: normalizedCode,
        name: trimmedName,
        academic_year: trimmedYear || null,
        section_group: trimmedGroup || null,
        serial_number: trimmedSerial || null,
      });

      if ("error" in res) {
        setAddFormError(res.error);
        return;
      }

      const courseTitle =
        courses.find((c) => c.id === trimmedCourseId)?.title ?? "المادة المختارة";
      setIsAddOpen(false);
      setBanner({
        type: "ok",
        text: res.reactivated
          ? `تمت إعادة قيد الطالب "${trimmedName}" في مادة "${courseTitle}" بنجاح.`
          : `تمت إضافة الطالب "${trimmedName}" إلى مادة "${courseTitle}" بنجاح.`,
      });
      await loadData();
    } catch {
      setAddFormError("تعذر الاتصال بالخادم أثناء إضافة الطالب. حاول مرة أخرى.");
    } finally {
      setIsAdding(false);
    }
  };

  const openImportModal = () => {
    setUploadMsg("");
    if (filterCourseId !== "all" && courses.some((c) => c.id === filterCourseId)) {
      setSelectedCourse(filterCourseId);
    } else if (courses.length === 1) {
      setSelectedCourse(courses[0].id);
    }
    setIsImportOpen(true);
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !selectedCourse) {
      setUploadMsg("يرجى اختيار المادة والملف أولاً.");
      return;
    }

    setIsUploading(true);
    setUploadMsg("");
    setBanner(null);
    const reader = new FileReader();
    reader.onload = async (evt) => {
      try {
        const bstr = evt.target?.result;
        const wb = XLSX.read(bstr, { type: "binary" });
        const ws = wb.Sheets[wb.SheetNames[0]];
        const data = XLSX.utils.sheet_to_json<Record<string, unknown>>(ws);

        const studentsData = data
          .map((row) => ({
            student_code: String(row["الكود الجامعي"] || row["student_code"] || "").trim(),
            name: String(row["اسم الطالب"] || row["name"] || "").trim(),
            academic_year: String(row["الفرقة"] || row["academic_year"] || "").trim(),
          }))
          .filter((s) => s.student_code && s.student_code !== "undefined");

        const enrollmentsData = data
          .map((row) => ({
            course_id: selectedCourse,
            student_code: String(row["الكود الجامعي"] || row["student_code"] || "").trim(),
            serial_number: String(row["م"] || row["م."] || row["Serial"] || "").trim(),
            section_group: String(row["المجموعة/السكشن"] || row["المجموعة"] || "").trim(),
          }))
          .filter((item) => item.student_code && item.student_code !== "undefined");

        const res = await uploadStudentsAction(selectedCourse, studentsData, enrollmentsData);
        if (res.error) {
          setUploadMsg(res.error);
        } else {
          setUploadMsg(`تم رفع ${studentsData.length} طالب بنجاح وربطهم بالمادة المختارة.`);
          await loadData();
        }
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        setUploadMsg("حدث خطأ أثناء معالجة الملف: " + message);
      } finally {
        setIsUploading(false);
        e.target.value = "";
      }
    };
    reader.readAsBinaryString(file);
  };

  const handleExport = () => {
    if (filteredStudents.length === 0) return;
    const exportData = filteredStudents.map((s, i) => ({
      "م": i + 1,
      "المادة": sanitizeSpreadsheetCell(s.course_title),
      "الكود الجامعي": sanitizeSpreadsheetCell(s.student_code),
      "اسم الطالب": sanitizeSpreadsheetCell(s.name),
      "الفرقة": sanitizeSpreadsheetCell(s.academic_year || ""),
      "المجموعة": sanitizeSpreadsheetCell(s.section_group || ""),
      "الحالة": s.is_active ? "نشط" : "معطّل",
      "ملاحظات": sanitizeSpreadsheetCell(s.notes || ""),
    }));
    const ws = XLSX.utils.json_to_sheet(exportData);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "الطلاب");
    XLSX.writeFile(wb, `hadarni_students_${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  const handleSaveNotes = async (student: InstructorStudentItem) => {
    if (busy) return;
    setBusy(true);
    setBanner(null);
    try {
      const res = await updateStudentNotesAction(student.id, notesValue, student.course_id);
      if (res.error) {
        setBanner({ type: "err", text: res.error });
      } else {
        setStudents((prev) =>
          prev.map((row) =>
            row.id === student.id && row.course_id === student.course_id
              ? { ...row, notes: notesValue.trim() || null }
              : row
          )
        );
        setEditingNoteKey(null);
        setBanner({
          type: "ok",
          text: `تم حفظ ملاحظة الطالب "${student.name}" لمادة "${student.course_title}".`,
        });
      }
    } catch {
      setBanner({ type: "err", text: "تعذر الاتصال بالخادم أثناء حفظ الملاحظة." });
    } finally {
      setBusy(false);
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingStudent || busy) return;
    setBusy(true);
    setBanner(null);
    try {
      const res = await editStudentProfileAction(editingStudent.id, {
        name: editName,
        student_code: editCode,
        academic_year: editYear,
      });
      if ("error" in res) {
        setBanner({ type: "err", text: res.error });
        return;
      }
      setEditingStudent(null);
      setBanner({ type: "ok", text: "تم تحديث بيانات الطالب بنجاح." });
      await loadData();
    } catch {
      setBanner({ type: "err", text: "تعذر الاتصال بالخادم أثناء تحديث بيانات الطالب." });
    } finally {
      setBusy(false);
    }
  };

  const handleToggleActive = async (student: InstructorStudentItem) => {
    if (busy) return;
    setBusy(true);
    setBanner(null);
    try {
      const res = await toggleStudentActiveAction(student.id, !student.is_active);
      if ("error" in res) {
        setBanner({ type: "err", text: res.error });
        return;
      }
      setStudents((prev) =>
        prev.map((row) =>
          row.id === student.id ? { ...row, is_active: !student.is_active } : row
        )
      );
      setBanner({
        type: "ok",
        text: student.is_active
          ? `تم تعطيل الطالب "${student.name}".`
          : `تم تفعيل الطالب "${student.name}".`,
      });
    } catch {
      setBanner({ type: "err", text: "تعذر الاتصال بالخادم أثناء تحديث حالة الطالب." });
    } finally {
      setBusy(false);
    }
  };

  const handleExecuteConfirm = async () => {
    if (!confirmModal || busy) return;
    setBusy(true);
    setBanner(null);
    try {
      const { kind, student } = confirmModal;
      if (kind === "reset") {
        const res = await resetFingerprintAction(student.id);
        if (res.error) {
          setBanner({ type: "err", text: res.error });
        } else {
          setStudents((prev) =>
            prev.map((s) => (s.id === student.id ? { ...s, has_device_bound: false } : s))
          );
          setBanner({ type: "ok", text: res.message || "تمت إعادة ضبط بصمة الجهاز." });
        }
      } else if (kind === "remove_course") {
        const res = await removeStudentFromCourseAction(student.course_id, student.id);
        if ("error" in res) {
          setBanner({ type: "err", text: res.error });
        } else {
          setStudents((prev) =>
            prev.filter(
              (s) => !(s.id === student.id && s.course_id === student.course_id)
            )
          );
          setBanner({
            type: "ok",
            text: res.softRemoved
              ? `تمت إزالة قيد "${student.name}" من مادة "${student.course_title}" مع حفظ سجل الحضور التاريخي وبقاء قيده في موادك الأخرى.`
              : `تمت إزالة قيد "${student.name}" من مادة "${student.course_title}" مع بقاء ملفه في موادك الأخرى.`,
          });
        }
      } else if (kind === "toggle_global_active") {
        await handleToggleActive(student);
      } else if (kind === "delete") {
        const res = await deleteStudentAction(student.id);
        if (res.error) {
          setBanner({ type: "err", text: res.error });
        } else {
          setStudents((prev) => prev.filter((s) => s.id !== student.id));
          setBanner({ type: "ok", text: `تم حذف ملف الطالب "${student.name}" بنجاح.` });
        }
      }
      setConfirmModal(null);
    } catch {
      setConfirmModal(null);
      setBanner({ type: "err", text: "تعذر الاتصال بالخادم أثناء تنفيذ العملية. حاول مرة أخرى." });
    } finally {
      setBusy(false);
    }
  };

  const SortIcon = ({ field }: { field: SortKey }) => {
    if (sortKey !== field) return <span className="opacity-30 mr-1">⇅</span>;
    return <span className="mr-1 text-blue-500">{sortAsc ? "↑" : "↓"}</span>;
  };

  return (
    <div className="w-full space-y-5">
      {/* Core 2.0 Top Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1
            className="tracking-tight"
            style={{ fontSize: "27px", fontWeight: 700, color: "var(--hd-ink)" }}
          >
            إدارة الطلاب
          </h1>
          <p className="text-[13px] mt-0.5 text-[var(--hd-ink-muted)]">
            أضف الطلاب مباشرة إلى موادك الدراسية، صفِّ القوائم، عدّل البيانات والملاحظات، وأدر القيود بسهولة.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={openImportModal}
            disabled={loading || courses.length === 0}
            className="hd-btn-secondary inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-full px-4 py-2 text-xs font-semibold disabled:opacity-45 whitespace-nowrap"
          >
            <FileSpreadsheet className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>استيراد Excel</span>
          </button>
          <button
            type="button"
            onClick={handleExport}
            disabled={filteredStudents.length === 0}
            className="hd-btn-secondary inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-full px-4 py-2 text-xs font-semibold disabled:opacity-45 whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>تصدير Excel</span>
          </button>
          <button
            type="button"
            onClick={openAddStudentModal}
            disabled={loading || courses.length === 0}
            className="hd-btn-primary inline-flex min-h-[40px] items-center justify-center gap-2 rounded-full px-5 py-2 text-xs font-semibold disabled:opacity-50"
          >
            <UserPlus className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>إضافة طالب</span>
          </button>
        </div>
      </div>

      {!loading && courses.length === 0 && (
        <div className="rounded-[22px] border border-amber-500/30 bg-amber-500/10 p-4 text-sm font-semibold text-amber-800 dark:text-amber-200 flex flex-wrap items-center justify-between gap-3">
          <span>أنشئ مادة دراسية أولاً لتتمكن من إضافة الطلاب أو استيرادهم إليها.</span>
          <Link
            href="/instructor/courses"
            className="rounded-full bg-amber-600 px-4 py-2 text-xs font-bold text-white transition hover:bg-amber-700"
          >
            الانتقال إلى المواد الدراسية
          </Link>
        </div>
      )}

      {banner && (
        <div
          role="alert"
          className={`p-4 rounded-[22px] border text-sm font-bold ${
            banner.type === "ok"
              ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300"
              : "bg-red-500/10 border-red-500/30 text-red-600 dark:text-red-400"
          }`}
        >
          {banner.text}
        </div>
      )}

      {/* Core 2.0 Bento Summary Switch */}
      <section className="hd-surface rounded-[22px] p-4 sm:p-5">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="hd-surface-subtle rounded-[16px] p-1.5 sm:col-span-2 grid grid-cols-2 gap-1.5">
            <div className="rounded-[12px] bg-[var(--hd-surface)] border border-[var(--hd-border)] p-3.5 shadow-xs">
              <div className="text-[11.5px] font-semibold text-[var(--hd-ink-muted)]">
                إجمالي الطلاب
              </div>
              <div className="text-[28px] font-bold tabular-nums leading-tight mt-0.5">
                {students.length}
              </div>
            </div>
            <div className="rounded-[12px] p-3.5">
              <div className="text-[11.5px] font-semibold text-[var(--hd-ink-muted)]">
                أجهزة مربوطة ببصمة
              </div>
              <div className="text-[28px] font-bold tabular-nums leading-tight mt-0.5 text-emerald-600 dark:text-emerald-400">
                {students.filter((st) => st.has_device_bound).length}
              </div>
            </div>
          </div>
          <div className="hd-surface-subtle rounded-[16px] p-4 flex flex-col justify-center">
            <div className="text-[11.5px] font-semibold text-[var(--hd-ink-muted)]">
              الحسابات النشطة
            </div>
            <div className="text-[28px] font-bold tabular-nums leading-tight mt-0.5">
              {students.filter((st) => st.is_active).length}
            </div>
          </div>
        </div>
      </section>

      {/* Core 2.0 Bento Search & Filter Toolbar */}
      <div className="hd-surface rounded-[22px] p-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-1 flex-col gap-2.5 sm:flex-row sm:items-center">
          <label htmlFor="students-search-input" className="sr-only">
            بحث في الطلاب
          </label>
          <input
            id="students-search-input"
            type="search"
            placeholder="بحث بالاسم أو الكود أو المادة أو الفرقة..."
            className="hd-input flex-1 min-h-[40px] rounded-full px-4 py-2 text-xs sm:text-sm"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
          <label htmlFor="students-course-filter" className="sr-only">
            تصفية حسب المادة
          </label>
          <select
            id="students-course-filter"
            value={filterCourseId}
            onChange={(e) => setFilterCourseId(e.target.value)}
            className="hd-input min-h-[40px] rounded-full px-4 py-2 text-xs sm:text-sm font-semibold sm:w-56"
          >
            <option value="all">جميع المواد ({courses.length})</option>
            {courses.map((c) => (
              <option key={c.id} value={c.id}>
                {c.title}
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-2 text-xs font-semibold text-[var(--hd-ink-muted)] shrink-0">
          <span className="rounded-full bg-[var(--hd-surface-subtle)] px-3 py-1.5 tabular-nums">
            المعروض: <strong className="text-[var(--hd-ink)]">{filteredStudents.length}</strong> من {students.length}
          </span>
        </div>
      </div>

      {/* Mobile & Tablet Student Cards (<1280px) */}
      <div className="xl:hidden grid grid-cols-1 md:grid-cols-2 gap-3">
        {loading ? (
          <div className="md:col-span-2 hd-surface rounded-2xl p-6">
            <PageLoadingSkeleton variant="students" label="جاري تحميل بيانات الطلاب..." />
          </div>
        ) : loadError && students.length === 0 ? (
          <div className="md:col-span-2 hd-surface rounded-2xl p-8 text-center space-y-4">
            <p className="text-sm font-bold text-red-600 dark:text-red-400">{loadError}</p>
            <button
              type="button"
              onClick={loadData}
              className="rounded-[10px] hd-btn-primary px-5 py-2 text-sm font-bold transition"
            >
              إعادة المحاولة
            </button>
          </div>
        ) : filteredStudents.length === 0 ? (
          <div className="md:col-span-2 hd-surface rounded-2xl p-8 text-center">
            {searchQuery || filterCourseId !== "all" ? (
              <span className="opacity-60 text-sm">لا توجد نتائج مطابقة للبحث أو التصفية.</span>
            ) : (
              <div className="space-y-3">
                <p className="opacity-70 font-semibold text-sm">
                  لا يوجد طلاب مسجلين حتى الآن.
                </p>
                {courses.length > 0 && (
                  <button
                    type="button"
                    onClick={openAddStudentModal}
                    className="hd-btn-primary inline-flex min-h-[40px] items-center gap-2 rounded-full px-5 py-2 text-xs font-semibold"
                  >
                    <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>إضافة أول طالب</span>
                  </button>
                )}
              </div>
            )}
          </div>
        ) : (
          filteredStudents.map((s) => {
            const rowKey = `${s.id}:${s.course_id}`;
            const mobileMenuKey = `m:${rowKey}`;
            const isMenuOpen = openMenu?.key === mobileMenuKey;
            return (
              <article
                key={mobileMenuKey}
                className="hd-surface rounded-[22px] p-4 flex flex-col justify-between space-y-3 text-start"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-9 h-9 rounded-full bg-[var(--hd-surface-subtle)] border border-[var(--hd-border)] flex items-center justify-center text-xs font-bold shrink-0">
                      {s.name.trim().slice(0, 2) || "ط"}
                    </div>
                    <div className="min-w-0 space-y-0.5">
                      <h3 className="text-sm font-bold text-[var(--hd-ink)] leading-snug truncate">
                        {s.name}
                      </h3>
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span
                          dir="ltr"
                          className="rounded-md bg-[var(--hd-surface-subtle)] px-2 py-0.5 font-mono font-bold text-[var(--hd-ink)]"
                        >
                          {s.student_code}
                        </span>
                        {s.academic_year && (
                          <span className="text-[var(--hd-ink-muted)] font-semibold">
                            {s.academic_year}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="shrink-0">
                    <button
                      type="button"
                      aria-haspopup="menu"
                      aria-expanded={isMenuOpen}
                      aria-label={`إجراءات الطالب ${s.name}`}
                      onClick={(e) =>
                        openStudentActionMenu(
                          mobileMenuKey,
                          s,
                          true,
                          e.currentTarget,
                          e.detail === 0
                        )
                      }
                      onKeyDown={(e) => {
                        if (e.key === "ArrowDown") {
                          e.preventDefault();
                          openStudentActionMenu(mobileMenuKey, s, true, e.currentTarget, true);
                        }
                      }}
                      className="inline-flex h-11 w-11 items-center justify-center rounded-[10px] border border-black/10 dark:border-white/15 hover:bg-black/5 dark:hover:bg-white/10 transition"
                    >
                      <MoreVertical className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <Link
                    href={`/instructor/courses/${s.course_id}`}
                    className="inline-flex items-center gap-1 text-[var(--hd-accent)] font-bold hover:underline"
                  >
                    <span>{s.course_title}</span>
                    <NavLinkStatusIndicator />
                  </Link>
                  <button
                    type="button"
                    disabled={busy}
                    title="الحالة العامة للطالب عبر جميع المواد"
                    onClick={() =>
                      setConfirmModal({ kind: "toggle_global_active", student: s })
                    }
                    className={`px-2 py-0.5 rounded-md text-xs font-bold transition ${
                      s.is_active
                        ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                        : "bg-red-500/15 text-red-600 dark:text-red-400"
                    }`}
                  >
                    {s.is_active ? "نشط" : "معطّل عام"}
                  </button>
                  <span
                    className={`px-2 py-0.5 rounded-md text-xs font-bold ${
                      s.has_device_bound
                        ? "bg-blue-500/10 text-[var(--hd-accent)]"
                        : "bg-gray-500/10 text-gray-500"
                    }`}
                  >
                    {s.has_device_bound ? "بصمة مربوطة" : "بلا بصمة"}
                  </span>
                </div>

                <div className="pt-2 border-t border-black/8 dark:border-white/8 flex items-center justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    {editingNoteKey === rowKey ? (
                      <div className="flex gap-1.5">
                        <input
                          type="text"
                          aria-label={`ملاحظة الطالب ${s.name} في مادة ${s.course_title}`}
                          className="hd-input flex-1 rounded-lg px-2.5 py-1.5 text-xs"
                          value={notesValue}
                          maxLength={500}
                          onChange={(e) => setNotesValue(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              handleSaveNotes(s);
                            } else if (e.key === "Escape") {
                              e.preventDefault();
                              e.stopPropagation();
                              setEditingNoteKey(null);
                            }
                          }}
                          autoFocus
                        />
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleSaveNotes(s)}
                          className="text-emerald-600 text-xs font-bold px-2 min-h-[36px]"
                        >
                          حفظ
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingNoteKey(null)}
                          className="text-red-500 text-xs font-bold px-1.5 min-h-[36px]"
                        >
                          إلغاء
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setEditingNoteKey(rowKey);
                          setNotesValue(s.notes || "");
                        }}
                        className="text-start text-xs text-slate-600 dark:text-slate-300 hover:text-blue-600 truncate max-w-full block py-1"
                      >
                        {s.notes || <span className="opacity-55 italic">إضافة ملاحظة للمادة...</span>}
                      </button>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setEditingStudent(s);
                      setEditName(s.name);
                      setEditCode(s.student_code);
                      setEditYear(s.academic_year ?? "");
                    }}
                    className="shrink-0 hd-btn-secondary inline-flex min-h-[38px] items-center gap-1 rounded-full px-4 py-1.5 text-xs font-semibold transition"
                  >
                    تعديل
                  </button>
                </div>
              </article>
            );
          })
        )}
      </div>

      {/* Desktop Students Core 2.0 Bento Directory (>=1280px) */}
      <div className="hidden xl:block hd-surface rounded-[22px] p-5 space-y-4">
        {loading ? (
          <div className="p-4">
            <PageLoadingSkeleton variant="students" label="جاري تحميل بيانات الطلاب..." />
          </div>
        ) : loadError && students.length === 0 ? (
          <div className="p-10 text-center space-y-4">
            <p className="text-sm font-bold text-red-600 dark:text-red-400">{loadError}</p>
            <button
              type="button"
              onClick={loadData}
              className="rounded-full hd-btn-primary px-5 py-2 text-xs font-semibold transition"
            >
              إعادة المحاولة
            </button>
          </div>
        ) : (
          <>
            {/* Sort Pill Strip */}
            <div className="flex items-center justify-between gap-3 pb-3 border-b border-[var(--hd-border)]">
              <span className="text-xs font-semibold text-[var(--hd-ink-muted)]">
                ترتيب القائمة:
              </span>
              <div className="hd-surface-subtle inline-flex rounded-full p-1 gap-1">
                {(
                  [
                    { key: "student_code", label: "الكود" },
                    { key: "name", label: "الاسم" },
                    { key: "course_title", label: "المادة" },
                    { key: "academic_year", label: "الفرقة" },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => handleSort(item.key)}
                    className={`rounded-full px-3 py-1 text-xs font-semibold transition ${
                      sortKey === item.key
                        ? "bg-[var(--hd-surface)] text-[var(--hd-ink)] shadow-xs"
                        : "text-[var(--hd-ink-muted)] hover:text-[var(--hd-ink)]"
                    }`}
                  >
                    <SortIcon field={item.key} />
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            {filteredStudents.length === 0 ? (
              <div className="py-12 text-center">
                {searchQuery || filterCourseId !== "all" ? (
                  <span className="text-[var(--hd-ink-muted)] text-sm">
                    لا توجد نتائج مطابقة للبحث أو التصفية.
                  </span>
                ) : (
                  <div className="space-y-3">
                    <p className="text-[var(--hd-ink-muted)] font-semibold text-sm">
                      لا يوجد طلاب مسجلين حتى الآن.
                    </p>
                    {courses.length > 0 && (
                      <button
                        type="button"
                        onClick={openAddStudentModal}
                        className="hd-btn-primary inline-flex items-center gap-2 rounded-full px-5 py-2 text-xs font-semibold"
                      >
                        <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>إضافة أول طالب</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            ) : (
              <div className="flex flex-col gap-2">
                {filteredStudents.map((s) => {
                  const rowKey = `${s.id}:${s.course_id}`;
                  return (
                    <div
                      key={rowKey}
                      className="flex items-center justify-between gap-4 rounded-2xl border border-[var(--hd-border)] bg-[var(--hd-surface)] px-4 py-3 hover:shadow-sm transition"
                    >
                      {/* Student Identity + Avatar */}
                      <div className="flex items-center gap-3 min-w-[230px] max-w-[280px]">
                        <div className="w-10 h-10 rounded-full bg-[var(--hd-surface-subtle)] border border-[var(--hd-border)] flex items-center justify-center text-xs font-bold shrink-0">
                          {s.name.trim().slice(0, 2) || "ط"}
                        </div>
                        <div className="min-w-0">
                          <div className="text-[13.5px] font-bold text-[var(--hd-ink)] truncate">
                            {s.name}
                          </div>
                          <div className="flex items-center gap-2 text-[11.5px] text-[var(--hd-ink-muted)] mt-0.5">
                            <span dir="ltr" className="font-mono font-semibold text-[var(--hd-ink)]">
                              {s.student_code}
                            </span>
                            {s.academic_year && <span>· {s.academic_year}</span>}
                          </div>
                        </div>
                      </div>

                      {/* Course & Status Badges */}
                      <div className="flex flex-wrap items-center gap-2 min-w-[230px]">
                        <Link
                          href={`/instructor/courses/${s.course_id}`}
                          title={s.course_title}
                          className="inline-flex max-w-[170px] items-center gap-1 rounded-full bg-[var(--hd-surface-subtle)] px-3 py-1 text-xs font-semibold text-[var(--hd-ink)] hover:opacity-80 transition"
                        >
                          <span className="truncate">{s.course_title}</span>
                          <NavLinkStatusIndicator />
                        </Link>
                        <button
                          type="button"
                          disabled={busy}
                          title="الحالة العامة للطالب عبر جميع المواد"
                          onClick={() =>
                            setConfirmModal({ kind: "toggle_global_active", student: s })
                          }
                          className={`px-2.5 py-0.5 rounded-md text-[11.5px] font-semibold transition ${
                            s.is_active
                              ? "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300"
                              : "bg-red-500/12 text-red-600 dark:text-red-400"
                          }`}
                        >
                          {s.is_active ? "نشط" : "معطّل عام"}
                        </button>
                        <span
                          className={`px-2.5 py-0.5 rounded-md text-[11.5px] font-semibold whitespace-nowrap ${
                            s.has_device_bound
                              ? "bg-blue-500/12 text-blue-700 dark:text-blue-300"
                              : "bg-[var(--hd-surface-subtle)] text-[var(--hd-ink-muted)]"
                          }`}
                        >
                          {s.has_device_bound ? "بصمة مربوطة" : "بلا بصمة"}
                        </span>
                      </div>

                      {/* Inline Notes */}
                      <div className="flex-1 min-w-[150px] max-w-[220px]">
                        {editingNoteKey === rowKey ? (
                          <div className="flex gap-1.5">
                            <input
                              type="text"
                              aria-label={`ملاحظة الطالب ${s.name} في مادة ${s.course_title}`}
                              className="hd-input flex-1 rounded-full px-3 py-1 text-xs"
                              value={notesValue}
                              maxLength={500}
                              onChange={(e) => setNotesValue(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === "Enter") {
                                  e.preventDefault();
                                  handleSaveNotes(s);
                                } else if (e.key === "Escape") {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  setEditingNoteKey(null);
                                }
                              }}
                              autoFocus
                            />
                            <button
                              type="button"
                              disabled={busy}
                              aria-busy={busy}
                              onClick={() => handleSaveNotes(s)}
                              className="inline-flex items-center gap-1 text-emerald-600 text-xs font-bold hover:underline disabled:opacity-50"
                            >
                              {busy && <LoadingSpinner size="xs" />}
                              <span>{busy ? "..." : "حفظ"}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingNoteKey(null)}
                              className="text-red-500 text-xs font-bold hover:underline"
                            >
                              إلغاء
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            className="text-start text-xs text-[var(--hd-ink-muted)] hover:text-[var(--hd-ink)] block truncate max-w-full"
                            title={s.notes || "اضغط لإضافة ملاحظة خاصة بهذه المادة"}
                            onClick={() => {
                              setEditingNoteKey(rowKey);
                              setNotesValue(s.notes || "");
                            }}
                          >
                            {s.notes || <span className="opacity-55 italic">إضافة ملاحظة...</span>}
                          </button>
                        )}
                      </div>

                      {/* Pill Actions */}
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingStudent(s);
                            setEditName(s.name);
                            setEditCode(s.student_code);
                            setEditYear(s.academic_year ?? "");
                          }}
                          className="hd-btn-secondary min-h-[36px] rounded-full px-3.5 py-1 text-xs font-semibold transition"
                        >
                          تعديل
                        </button>
                        <button
                          type="button"
                          aria-haspopup="menu"
                          aria-expanded={openMenu?.key === `d:${rowKey}`}
                          aria-label={`مزيد من الإجراءات للطالب ${s.name}`}
                          onClick={(e) =>
                            openStudentActionMenu(
                              `d:${rowKey}`,
                              s,
                              false,
                              e.currentTarget,
                              e.detail === 0
                            )
                          }
                          onKeyDown={(e) => {
                            if (e.key === "ArrowDown") {
                              e.preventDefault();
                              openStudentActionMenu(
                                `d:${rowKey}`,
                                s,
                                false,
                                e.currentTarget,
                                true
                              );
                            }
                          }}
                          className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-[var(--hd-border)] hover:bg-[var(--hd-surface-subtle)] transition"
                        >
                          <MoreVertical className="h-4 w-4" aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </>
        )}
      </div>

      {!loading && students.length > 0 && (
        <div className="text-sm opacity-60 text-center">
          إجمالي القيود: <span className="font-bold">{students.length}</span>
          {(searchQuery || filterCourseId !== "all") && (
            <span>
              {" "}
              | المعروض: <span className="font-bold">{filteredStudents.length}</span>
            </span>
          )}
        </div>
      )}

      {/* Viewport-anchored Floating Student Action Menu (escapes overflow-x-auto clipping) */}
      {openMenu && (
        <div
          ref={menuRef}
          data-student-action-menu
          role="menu"
          aria-label={`إجراءات الطالب ${openMenu.student.name}`}
          onKeyDown={handleMenuKeyDown}
          style={{
            top: openMenu.top,
            bottom: openMenu.bottom,
            left: openMenu.left,
          }}
          className="fixed z-50 w-44 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-1.5 shadow-xl space-y-1 text-xs font-bold"
        >
          {openMenu.isMobile && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                const targetStudent = openMenu.student;
                closeStudentActionMenu(false);
                setEditingStudent(targetStudent);
                setEditName(targetStudent.name);
                setEditCode(targetStudent.student_code);
                setEditYear(targetStudent.academic_year ?? "");
              }}
              className="flex w-full min-h-[42px] items-center gap-2 rounded-lg px-3 py-2 text-start text-[var(--hd-accent)] hover:bg-blue-500/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
            >
              <Edit3 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>تعديل البيانات</span>
            </button>
          )}
          {openMenu.student.has_device_bound && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                const targetStudent = openMenu.student;
                closeStudentActionMenu(false);
                setConfirmModal({ kind: "reset", student: targetStudent });
              }}
              className="flex w-full min-h-[42px] items-center gap-2 rounded-lg px-3 py-2 text-start text-amber-700 dark:text-amber-300 hover:bg-amber-500/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
            >
              <RotateCcw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>ريست البصمة</span>
            </button>
          )}
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              const targetStudent = openMenu.student;
              closeStudentActionMenu(false);
              setConfirmModal({ kind: "remove_course", student: targetStudent });
            }}
            className="flex w-full min-h-[42px] items-center gap-2 rounded-lg px-3 py-2 text-start text-orange-700 dark:text-orange-300 hover:bg-orange-500/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
          >
            <UserMinus className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>إزالة من المادة</span>
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              const targetStudent = openMenu.student;
              closeStudentActionMenu(false);
              setConfirmModal({ kind: "delete", student: targetStudent });
            }}
            className="flex w-full min-h-[42px] items-center gap-2 rounded-lg px-3 py-2 text-start text-red-600 dark:text-red-400 hover:bg-red-500/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
          >
            <Trash2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>حذف نهائياً</span>
          </button>
        </div>
      )}

      {/* Add Student Modal (Primary Workflow) */}
      {isAddOpen && (
        <ModalDialog
          maxWidthClass="max-w-lg"
          ariaLabelledBy="add-student-modal-title"
          className="space-y-4"
          onClose={() => {
            if (!isAdding) {
              setIsAddOpen(false);
            }
          }}
          closeOnBackdrop={!isAdding}
        >
          <form onSubmit={handleAddStudentSubmit} noValidate className="space-y-4">
            <div className="space-y-1">
              <h3 id="add-student-modal-title" className="text-lg font-extrabold">
                إضافة طالب جديد
              </h3>
              <p className={`text-xs leading-relaxed ${MODAL_MUTED_TEXT_CLASS}`}>
                أدخل بيانات الطالب واختر المادة لإضافته مباشرة إلى قائمة طلابك.
              </p>
            </div>

            {addFormError && (
              <div
                role="alert"
                className="rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-xs font-bold text-red-700 dark:text-red-300"
              >
                {addFormError}
              </div>
            )}

            <div className="space-y-1.5">
              <label htmlFor="add-stu-course" className="block text-xs font-bold">
                المادة الدراسية <span className="text-red-500">*</span>
              </label>
              <select
                id="add-stu-course"
                value={addCourseId}
                onChange={(e) => {
                  setAddCourseId(e.target.value);
                  if (addFieldErrors.course_id) {
                    setAddFieldErrors((prev) => ({ ...prev, course_id: undefined }));
                  }
                }}
                className={MODAL_INPUT_CLASS}
                aria-invalid={Boolean(addFieldErrors.course_id)}
                disabled={isAdding}
              >
                <option value="">-- اختر المادة --</option>
                {courses.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.title}
                  </option>
                ))}
              </select>
              {addFieldErrors.course_id && (
                <p className="text-xs font-semibold text-red-600 dark:text-red-400">
                  {addFieldErrors.course_id}
                </p>
              )}
            </div>

            <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label htmlFor="add-stu-name" className="block text-xs font-bold">
                  اسم الطالب <span className="text-red-500">*</span>
                </label>
                <input
                  id="add-stu-name"
                  type="text"
                  required
                  minLength={2}
                  maxLength={120}
                  placeholder="الاسم الرباعي أو الثلاثي"
                  value={addName}
                  onChange={(e) => {
                    setAddName(e.target.value);
                    if (addFieldErrors.name) {
                      setAddFieldErrors((prev) => ({ ...prev, name: undefined }));
                    }
                  }}
                  className={MODAL_INPUT_CLASS}
                  aria-invalid={Boolean(addFieldErrors.name)}
                  disabled={isAdding}
                  autoFocus
                />
                {addFieldErrors.name && (
                  <p className="text-xs font-semibold text-red-600 dark:text-red-400">
                    {addFieldErrors.name}
                  </p>
                )}
              </div>

              <div className="space-y-1.5">
                <label htmlFor="add-stu-code" className="block text-xs font-bold">
                  الكود الجامعي <span className="text-red-500">*</span>
                </label>
                <input
                  id="add-stu-code"
                  type="text"
                  dir="ltr"
                  required
                  minLength={2}
                  maxLength={50}
                  placeholder="مثال: 2026001"
                  value={addCode}
                  onChange={(e) => {
                    setAddCode(e.target.value);
                    if (addFieldErrors.student_code) {
                      setAddFieldErrors((prev) => ({ ...prev, student_code: undefined }));
                    }
                  }}
                  className={`${MODAL_INPUT_CLASS} font-mono text-left`}
                  aria-invalid={Boolean(addFieldErrors.student_code)}
                  disabled={isAdding}
                />
                {addFieldErrors.student_code && (
                  <p className="text-xs font-semibold text-red-600 dark:text-red-400">
                    {addFieldErrors.student_code}
                  </p>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-3">
              <div className="space-y-1.5">
                <label htmlFor="add-stu-year" className="block text-xs font-bold">
                  الفرقة (اختياري)
                </label>
                <input
                  id="add-stu-year"
                  type="text"
                  maxLength={50}
                  placeholder="مثال: الثالثة"
                  value={addYear}
                  onChange={(e) => setAddYear(e.target.value)}
                  className={MODAL_INPUT_CLASS}
                  disabled={isAdding}
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="add-stu-group" className="block text-xs font-bold">
                  المجموعة/السكشن
                </label>
                <input
                  id="add-stu-group"
                  type="text"
                  maxLength={50}
                  placeholder="اختياري"
                  value={addSectionGroup}
                  onChange={(e) => setAddSectionGroup(e.target.value)}
                  className={MODAL_INPUT_CLASS}
                  disabled={isAdding}
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="add-stu-serial" className="block text-xs font-bold">
                  الرقم التسلسلي
                </label>
                <input
                  id="add-stu-serial"
                  type="text"
                  maxLength={30}
                  placeholder="اختياري"
                  value={addSerialNumber}
                  onChange={(e) => setAddSerialNumber(e.target.value)}
                  className={MODAL_INPUT_CLASS}
                  disabled={isAdding}
                />
              </div>
            </div>

            <div className="flex justify-end gap-3 pt-2">
              <button
                type="button"
                disabled={isAdding}
                onClick={() => setIsAddOpen(false)}
                className={MODAL_CANCEL_BUTTON_CLASS}
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={isAdding}
                aria-busy={isAdding}
                className="inline-flex items-center justify-center gap-2 rounded-xl hd-btn-primary px-5 py-2 text-sm font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 disabled:opacity-50"
              >
                {isAdding && <LoadingSpinner size="sm" />}
                <span>{isAdding ? "جاري الإضافة..." : "حفظ وإضافة"}</span>
              </button>
            </div>
          </form>
        </ModalDialog>
      )}

      {/* Excel Import Modal (Secondary Utility) */}
      {isImportOpen && (
        <ModalDialog
          maxWidthClass="max-w-lg"
          ariaLabelledBy="import-excel-modal-title"
          className="space-y-4"
        >
          <div className="space-y-1">
            <h3 id="import-excel-modal-title" className="text-lg font-extrabold">
              استيراد طلاب من ملف Excel
            </h3>
            <p className={`text-xs leading-relaxed ${MODAL_MUTED_TEXT_CLASS}`}>
              اختر المادة ثم ارفع ملف Excel (.xlsx / .xls / .csv) يحتوي على أعمدة: الكود الجامعي، اسم الطالب، الفرقة.
            </p>
          </div>

          <div className="space-y-3">
            <div className="space-y-1.5">
              <label htmlFor="upload-course-select" className="block text-xs font-bold">
                المادة المستهدفة
              </label>
              <select
                id="upload-course-select"
                className={MODAL_INPUT_CLASS}
                value={selectedCourse}
                onChange={(e) => setSelectedCourse(e.target.value)}
                disabled={isUploading}
              >
                <option value="">-- اختر المادة --</option>
                {courses.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.title}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="upload-excel-input" className="block text-xs font-bold">
                ملف الكشف (Excel / CSV)
              </label>
              <input
                id="upload-excel-input"
                type="file"
                accept=".xlsx, .xls, .csv"
                onChange={handleFileUpload}
                disabled={isUploading || !selectedCourse}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-slate-800 p-3 text-sm file:ml-3 file:rounded-lg file:border-0 file:bg-blue-600/10 file:px-3.5 file:py-1.5 file:text-xs file:font-bold file:text-blue-700 dark:file:text-blue-300 hover:file:bg-blue-600/20 disabled:opacity-50"
              />
            </div>

            {isUploading && (
              <InlineLoadingBanner label="جاري رفع ومعالجة بيانات الكشف..." />
            )}

            {uploadMsg && (
              <p
                role="alert"
                className={`text-xs font-bold ${
                  uploadMsg.includes("خطأ") ||
                  uploadMsg.includes("فشل") ||
                  uploadMsg.includes("غير صالح") ||
                  uploadMsg.includes("يرجى")
                    ? "text-red-600 dark:text-red-400"
                    : "text-emerald-700 dark:text-emerald-300"
                }`}
              >
                {uploadMsg}
              </p>
            )}
          </div>

          <div className="flex justify-end pt-2">
            <button
              type="button"
              disabled={isUploading}
              onClick={() => setIsImportOpen(false)}
              className={MODAL_CANCEL_BUTTON_CLASS}
            >
              إغلاق
            </button>
          </div>
        </ModalDialog>
      )}

      {/* Edit Student Profile Modal */}
      {editingStudent && (
        <ModalDialog className="space-y-4">
          <form onSubmit={handleSaveProfile} className="space-y-4">
            <h3 className="text-lg font-extrabold">تعديل بيانات الطالب</h3>
            <div className="space-y-2">
              <label htmlFor="modal-stu-name" className="block text-xs font-bold">
                اسم الطالب
              </label>
              <input
                id="modal-stu-name"
                type="text"
                required
                minLength={2}
                maxLength={120}
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                className={MODAL_INPUT_CLASS}
              />
            </div>
            <div className="space-y-2">
              <label htmlFor="modal-stu-code" className="block text-xs font-bold">
                الكود الجامعي
              </label>
              <input
                id="modal-stu-code"
                type="text"
                required
                minLength={2}
                maxLength={50}
                value={editCode}
                onChange={(e) => setEditCode(e.target.value)}
                className={`${MODAL_INPUT_CLASS} font-mono`}
              />
            </div>
            <div className="space-y-2">
              <label htmlFor="modal-stu-year" className="block text-xs font-bold">
                الفرقة الدراسية (اختياري)
              </label>
              <input
                id="modal-stu-year"
                type="text"
                maxLength={50}
                value={editYear}
                onChange={(e) => setEditYear(e.target.value)}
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

      {/* Confirmation Modal */}
      {confirmModal && (
        <ModalDialog className="space-y-4">
          <h3 className="text-lg font-extrabold">
            {confirmModal.kind === "reset"
              ? `إعادة ضبط بصمة "${confirmModal.student.name}"`
              : confirmModal.kind === "remove_course"
                ? `إزالة "${confirmModal.student.name}" من "${confirmModal.student.course_title}"`
                : confirmModal.kind === "toggle_global_active"
                  ? confirmModal.student.is_active
                    ? `تعطيل ملف "${confirmModal.student.name}" العام`
                    : `إعادة تفعيل ملف "${confirmModal.student.name}" العام`
                  : `حذف ملف "${confirmModal.student.name}" نهائياً`}
          </h3>
          <p className={`text-sm leading-relaxed ${MODAL_MUTED_TEXT_CLASS}`}>
            {confirmModal.kind === "reset"
              ? "سيتمكن الطالب من التسجيل من جهاز جديد عند مسح رمز QR القادم."
              : confirmModal.kind === "remove_course"
                ? "سيتم إلغاء قيد الطالب من هذه المادة فقط مع بقاء ملفه وقيده وحالته العامة في بقية المواد. إذا وُجدت له سجلات حضور تاريخية في هذه المادة فسيتم حفظها وأرشفة قيده فيها دون التأثير على أي مادة أخرى."
                : confirmModal.kind === "toggle_global_active"
                  ? confirmModal.student.is_active
                    ? `تحذير: هذا الإجراء يعطّل حساب الطالب العام عبر جميع موادك الدراسية وليس هذه المادة فقط. إذا كنت تريد إزالته من مادة "${confirmModal.student.course_title}" فقط دون التأثير على باقي المواد، اختر «إزالة من المادة».`
                    : "سيعيد هذا الإجراء تفعيل الطالب عبر جميع موادك الدراسية المقيد بها."
                  : "سيتم حذف ملف الطالب إذا لم يكن له أي سجل حضور تاريخي. في حال وجود حضور سابق، سيحفظ النظام السجلات ويرفض الحذف."}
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
              onClick={handleExecuteConfirm}
              className={`inline-flex items-center justify-center gap-2 rounded-xl px-5 py-2 text-sm font-bold text-white focus-visible:outline-none focus-visible:ring-2 disabled:opacity-50 ${
                confirmModal.kind === "toggle_global_active" && !confirmModal.student.is_active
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
