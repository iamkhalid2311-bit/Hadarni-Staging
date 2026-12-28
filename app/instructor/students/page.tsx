"use client";

import React, { useState, useEffect, useMemo } from "react";
import Link from "next/link";
import * as XLSX from "xlsx";
import { sanitizeSpreadsheetCell } from "@/lib/utils";
import {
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
import {
  ModalDialog,
  MODAL_CANCEL_BUTTON_CLASS,
  MODAL_INPUT_CLASS,
  MODAL_MUTED_TEXT_CLASS,
} from "@/components/ui/modal-dialog";
import { PageHeader } from "@/components/ui/hadarni-shell";
import {
  InlineLoadingBanner,
  LoadingSpinner,
  NavLinkStatusIndicator,
  PageLoadingSkeleton,
} from "@/components/ui/loading";

type Course = { id: string; title: string };
type SortKey = "name" | "student_code" | "academic_year" | "course_title" | "created_at";

export default function StudentsPage() {
  const [students, setStudents] = useState<InstructorStudentItem[]>([]);
  const [courses, setCourses] = useState<Course[]>([]);
  const [selectedCourse, setSelectedCourse] = useState("");
  const [filterCourseId, setFilterCourseId] = useState("all");
  const [isUploading, setIsUploading] = useState(false);
  const [uploadMsg, setUploadMsg] = useState("");
  const [banner, setBanner] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  // Sort & Search
  const [sortKey, setSortKey] = useState<SortKey>("created_at");
  const [sortAsc, setSortAsc] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");

  // Course-scoped Notes editing (`studentId:courseId`)
  const [editingNoteKey, setEditingNoteKey] = useState<string | null>(null);
  const [notesValue, setNotesValue] = useState("");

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
    <div className="mx-auto w-full max-w-6xl px-4 py-8 sm:px-6 lg:px-8 space-y-6">
      <PageHeader
        eyebrow="بوابة المحاضر"
        title="إدارة الطلاب"
        description="رفع كشوف الطلاب، تصفية كل مادة، تعديل البيانات والملاحظات الخاصة بكل مقرر، وإدارة القيود بأمان."
      />

      {/* Upload Section */}
      <div className="hd-surface p-6 rounded-3xl space-y-4">
        <h2 className="font-heading text-lg font-extrabold text-slate-900 dark:text-slate-50">
          رفع شيت طلاب (Excel)
        </h2>
        <p className="text-sm text-slate-600 dark:text-slate-300">
          اختر المادة ثم ارفع ملف Excel يحتوي على أعمدة: الكود الجامعي، اسم الطالب، الفرقة.
        </p>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label htmlFor="upload-course-select" className="sr-only">
              المادة المستهدفة لرفع الكشف
            </label>
            <select
              id="upload-course-select"
              className="hd-input w-full min-h-[44px] rounded-xl px-3.5 py-2.5 text-sm"
              value={selectedCourse}
              onChange={(e) => setSelectedCourse(e.target.value)}
            >
              <option value="">-- اختر المادة --</option>
              {courses.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.title}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="upload-excel-input" className="sr-only">
              ملف شيت الطلاب Excel
            </label>
            <input
              id="upload-excel-input"
              type="file"
              accept=".xlsx, .xls, .csv"
              onChange={handleFileUpload}
              disabled={isUploading || !selectedCourse}
              className="w-full bg-black/5 dark:bg-white/5 border border-black/10 dark:border-white/10 rounded-xl p-3 file:mr-4 file:py-2 file:px-4 file:rounded-full file:border-0 file:text-sm file:font-semibold file:bg-blue-50 file:text-blue-700 hover:file:bg-blue-100 text-sm disabled:opacity-50"
            />
          </div>
        </div>
        {isUploading && (
          <InlineLoadingBanner label="جاري رفع ومعالجة بيانات الكشف..." />
        )}
        {uploadMsg && (
          <p
            role="alert"
            className={`text-sm font-semibold ${
              uploadMsg.includes("خطأ") || uploadMsg.includes("فشل") || uploadMsg.includes("غير صالح")
                ? "text-red-500"
                : "text-emerald-600 dark:text-emerald-400"
            }`}
          >
            {uploadMsg}
          </p>
        )}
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

      {/* Toolbar: Search + Course Filter + Export */}
      <div className="flex flex-col md:flex-row items-stretch md:items-center gap-3">
        <label htmlFor="students-search-input" className="sr-only">
          بحث في الطلاب
        </label>
        <input
          id="students-search-input"
          type="search"
          placeholder="بحث بالاسم أو الكود أو المادة أو الفرقة..."
          className="flex-1 bg-black/5 dark:bg-white/5 border border-black/10 dark:border-white/10 rounded-xl p-3 text-sm"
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
          className="bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-xl p-3 text-sm font-semibold"
        >
          <option value="all">جميع المواد ({courses.length})</option>
          {courses.map((c) => (
            <option key={c.id} value={c.id}>
              {c.title}
            </option>
          ))}
        </select>
        <button
          type="button"
          onClick={handleExport}
          disabled={filteredStudents.length === 0}
          className="bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white px-6 py-3 rounded-xl text-sm font-bold transition whitespace-nowrap"
        >
          تصدير Excel ({filteredStudents.length})
        </button>
      </div>

      {/* Students Table */}
      <div className="glass-panel rounded-2xl overflow-x-auto">
        {loading ? (
          <div className="p-6">
            <PageLoadingSkeleton variant="students" label="جاري تحميل بيانات الطلاب..." />
          </div>
        ) : loadError && students.length === 0 ? (
          <div className="p-10 text-center space-y-4">
            <p className="text-sm font-bold text-red-600 dark:text-red-400">{loadError}</p>
            <button
              type="button"
              onClick={loadData}
              className="rounded-xl bg-blue-600 hover:bg-blue-700 text-white px-5 py-2 text-sm font-bold transition"
            >
              إعادة المحاولة
            </button>
          </div>
        ) : (
          <table className="w-full text-sm text-right">
            <thead className="text-xs uppercase bg-black/5 dark:bg-white/5">
              <tr>
                <th className="px-4 py-3 w-10">#</th>
                <th
                  className="px-4 py-3 cursor-pointer hover:text-blue-500 select-none"
                  onClick={() => handleSort("student_code")}
                >
                  <SortIcon field="student_code" />
                  الكود
                </th>
                <th
                  className="px-4 py-3 cursor-pointer hover:text-blue-500 select-none"
                  onClick={() => handleSort("name")}
                >
                  <SortIcon field="name" />
                  اسم الطالب
                </th>
                <th
                  className="px-4 py-3 cursor-pointer hover:text-blue-500 select-none"
                  onClick={() => handleSort("course_title")}
                >
                  <SortIcon field="course_title" />
                  المادة
                </th>
                <th
                  className="px-4 py-3 cursor-pointer hover:text-blue-500 select-none"
                  onClick={() => handleSort("academic_year")}
                >
                  <SortIcon field="academic_year" />
                  الفرقة
                </th>
                <th className="px-4 py-3">الحالة العامة / البصمة</th>
                <th className="px-4 py-3">ملاحظات المادة</th>
                <th className="px-4 py-3 text-center">إجراءات</th>
              </tr>
            </thead>
            <tbody>
              {filteredStudents.map((s, idx) => {
                const rowKey = `${s.id}:${s.course_id}`;
                return (
                  <tr
                    key={rowKey}
                    className="border-b border-black/5 dark:border-white/5 last:border-0 hover:bg-black/[0.02] dark:hover:bg-white/[0.02] transition"
                  >
                    <td className="px-4 py-3 opacity-50 text-xs">{idx + 1}</td>
                    <td className="px-4 py-3 font-mono font-bold">{s.student_code}</td>
                    <td className="px-4 py-3 font-semibold">{s.name}</td>
                    <td className="px-4 py-3 text-xs">
                      <Link
                        href={`/instructor/courses/${s.course_id}`}
                        className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 font-bold hover:underline"
                      >
                        <span>{s.course_title}</span>
                        <NavLinkStatusIndicator />
                      </Link>
                    </td>
                    <td className="px-4 py-3 text-xs">{s.academic_year || "—"}</td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          disabled={busy}
                          title="الحالة العامة للطالب عبر جميع المواد"
                          onClick={() =>
                            setConfirmModal({ kind: "toggle_global_active", student: s })
                          }
                          className={`px-2 py-0.5 rounded-full text-xs font-bold transition ${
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
                              ? "bg-blue-500/10 text-blue-600 dark:text-blue-400"
                              : "bg-gray-500/10 text-gray-500"
                          }`}
                        >
                          {s.has_device_bound ? "بصمة مربوطة" : "بلا بصمة"}
                        </span>
                      </div>
                    </td>
                    <td className="px-4 py-3 max-w-[210px]">
                      {editingNoteKey === rowKey ? (
                        <div className="flex gap-1.5">
                          <input
                            type="text"
                            className="flex-1 bg-black/5 dark:bg-white/5 border border-black/10 dark:border-white/10 rounded-lg px-2 py-1 text-xs"
                            value={notesValue}
                            maxLength={500}
                            onChange={(e) => setNotesValue(e.target.value)}
                            onKeyDown={(e) => e.key === "Enter" && handleSaveNotes(s)}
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
                            <span>{busy ? "حفظ..." : "حفظ"}</span>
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
                          className="text-right hover:text-blue-500 text-xs block truncate max-w-full"
                          title={s.notes || "اضغط لإضافة ملاحظة خاصة بهذه المادة"}
                          onClick={() => {
                            setEditingNoteKey(rowKey);
                            setNotesValue(s.notes || "");
                          }}
                        >
                          {s.notes || <span className="opacity-45 italic">إضافة ملاحظة...</span>}
                        </button>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap items-center justify-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingStudent(s);
                            setEditName(s.name);
                            setEditCode(s.student_code);
                            setEditYear(s.academic_year ?? "");
                          }}
                          className="bg-blue-500/10 text-blue-600 dark:text-blue-400 hover:bg-blue-500/20 px-2.5 py-1 rounded-lg text-xs font-bold transition"
                        >
                          تعديل
                        </button>
                        {s.has_device_bound && (
                          <button
                            type="button"
                            onClick={() => setConfirmModal({ kind: "reset", student: s })}
                            className="bg-amber-500/10 text-amber-700 dark:text-amber-300 hover:bg-amber-500/20 px-2.5 py-1 rounded-lg text-xs font-bold transition"
                          >
                            ريست
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setConfirmModal({ kind: "remove_course", student: s })}
                          className="bg-orange-500/10 text-orange-700 dark:text-orange-300 hover:bg-orange-500/20 px-2.5 py-1 rounded-lg text-xs font-bold transition"
                        >
                          إزالة من المادة
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmModal({ kind: "delete", student: s })}
                          className="bg-red-500/10 text-red-600 dark:text-red-400 hover:bg-red-500/20 px-2.5 py-1 rounded-lg text-xs font-bold transition"
                        >
                          حذف
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}

              {!loading && filteredStudents.length === 0 && (
                <tr>
                  <td colSpan={8} className="px-6 py-12 text-center opacity-50">
                    {searchQuery || filterCourseId !== "all"
                      ? "لا توجد نتائج مطابقة للبحث أو التصفية."
                      : "لا يوجد طلاب مسجلين حتى الآن. ارفع شيت Excel لإضافة طلاب."}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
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
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white px-5 py-2 text-sm font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 disabled:opacity-50"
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
