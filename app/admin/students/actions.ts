"use server";

import { revalidatePath } from "next/cache";
import {
  assertInstructorOwnsCourse,
  assertInstructorOwnsStudent,
  requireActiveInstructor,
} from "@/lib/auth";
import {
  isValidStudentCode,
  isValidUuid,
  normalizeStudentCode,
} from "@/lib/security";

interface RawStudentInput {
  student_code?: unknown;
  name?: unknown;
  academic_year?: unknown;
}

interface RawEnrollmentInput {
  student_code?: unknown;
  serial_number?: unknown;
  section_group?: unknown;
}

export interface InstructorStudentItem {
  id: string;
  student_code: string;
  name: string;
  academic_year: string | null;
  has_device_bound: boolean;
  is_active: boolean;
  notes: string | null;
  created_at: string;
}

export async function deleteStudentAction(studentId: string) {
  const auth = await requireActiveInstructor();
  if (!auth.ok) {
    return { error: auth.error };
  }

  if (!isValidUuid(studentId)) {
    return { error: "معرف الطالب غير صالح." };
  }

  const { supabase, userId } = auth.context;
  const ownsStudent = await assertInstructorOwnsStudent(supabase, studentId, userId);
  if (!ownsStudent) {
    return { error: "غير مصرح لك بحذف هذا الطالب." };
  }

  const { error } = await supabase.rpc("delete_instructor_student_safe", {
    p_student_id: studentId,
  });

  if (error) {
    const msg = error.message || "";
    if (msg.includes("STUDENT_HAS_ATTENDANCE_HISTORY")) {
      return {
        error:
          "لا يمكن حذف طالب لديه سجلات حضور تاريخية حفاظاً على سلامة السجلات؛ يمكنك تعطيل الطالب بدلاً من حذفه.",
      };
    }
    if (msg.includes("STUDENT_NOT_OWNED") || msg.includes("UNAUTHORIZED_INSTRUCTOR")) {
      return { error: "غير مصرح لك بحذف هذا الطالب." };
    }
    console.error("[deleteStudentAction] RPC error:", msg);
    return { error: "فشل حذف الطالب." };
  }

  revalidatePath("/admin/students");
  revalidatePath("/admin/courses");
  return { success: true };
}

export async function resetFingerprintAction(studentId: string) {
  const auth = await requireActiveInstructor();
  if (!auth.ok) {
    return { error: auth.error };
  }

  if (!isValidUuid(studentId)) {
    return { error: "معرف الطالب غير صالح." };
  }

  const { supabase, userId } = auth.context;
  const ownsStudent = await assertInstructorOwnsStudent(supabase, studentId, userId);
  if (!ownsStudent) {
    return { error: "غير مصرح لك بإعادة ضبط بصمة هذا الطالب." };
  }

  const { error } = await supabase.rpc("instructor_reset_student_fingerprint", {
    p_student_id: studentId,
  });

  if (error) {
    console.error("[resetFingerprintAction] RPC error:", error.message);
    return { error: "فشل إعادة ضبط بصمة الجهاز." };
  }

  revalidatePath("/admin/students");
  return {
    success: true,
    message: "تم مسح بصمة الجهاز بنجاح. يمكن للطالب التسجيل من جهاز جديد.",
  };
}

export async function updateStudentNotesAction(studentId: string, notes: string) {
  const auth = await requireActiveInstructor();
  if (!auth.ok) {
    return { error: auth.error };
  }

  if (!isValidUuid(studentId)) {
    return { error: "معرف الطالب غير صالح." };
  }

  if (typeof notes !== "string" || notes.length > 500) {
    return { error: "الملاحظات يجب ألا تتجاوز 500 حرف." };
  }

  const { supabase, userId } = auth.context;
  const ownsStudent = await assertInstructorOwnsStudent(supabase, studentId, userId);
  if (!ownsStudent) {
    return { error: "غير مصرح لك بتعديل ملاحظات هذا الطالب." };
  }

  const { error } = await supabase
    .from("course_enrollments")
    .update({ notes: notes.trim() || null })
    .eq("student_id", studentId)
    .eq("instructor_id", userId);

  if (error) {
    console.error("[updateStudentNotesAction] Update error:", error.message);
    return { error: "فشل تحديث الملاحظات." };
  }

  revalidatePath("/admin/students");
  return { success: true };
}

export async function uploadStudentsAction(
  courseId: string,
  studentsData: RawStudentInput[],
  enrollmentsData: RawEnrollmentInput[]
) {
  const auth = await requireActiveInstructor();
  if (!auth.ok) {
    return { error: auth.error };
  }

  if (!isValidUuid(courseId)) {
    return { error: "معرف المادة غير صالح." };
  }

  const { supabase, userId } = auth.context;
  const ownsCourse = await assertInstructorOwnsCourse(supabase, courseId, userId);
  if (!ownsCourse) {
    return { error: "غير مصرح لك برفع طلاب لهذه المادة." };
  }

  if (!Array.isArray(studentsData) || !Array.isArray(enrollmentsData)) {
    return { error: "صيغة البيانات المرسلة غير صالحة." };
  }

  if (studentsData.length === 0 || studentsData.length > 5000) {
    return {
      error: "عدد الطلاب يجب أن يكون بين 1 و 5000 طالب في المرة الواحدة.",
    };
  }

  const seenStudentCodes = new Set<string>();
  const cleanStudents: Array<{
    student_code: string;
    name: string;
    academic_year: string | null;
  }> = [];

  for (const row of studentsData) {
    const code = normalizeStudentCode(row?.student_code);
    const name = typeof row?.name === "string" ? row.name.trim() : "";
    const academicYear =
      typeof row?.academic_year === "string" ? row.academic_year.trim() : "";

    if (!isValidStudentCode(code)) {
      return { error: `كود طالب غير صالح في الملف: "${code || "فارغ"}"` };
    }
    if (seenStudentCodes.has(code)) {
      return {
        error: `يوجد تكرار للكود الجامعي داخل الملف: "${code}". يرجى إزالة التكرار والمحاولة مجدداً.`,
      };
    }
    if (name.length < 2 || name.length > 120) {
      return { error: `اسم الطالب غير صالح للكود "${code}".` };
    }
    if (academicYear.length > 50) {
      return { error: `الفرقة الدراسية طويلة جداً للكود "${code}".` };
    }

    seenStudentCodes.add(code);
    cleanStudents.push({
      student_code: code,
      name,
      academic_year: academicYear || null,
    });
  }

  const seenEnrollmentCodes = new Set<string>();
  const cleanEnrollments: Array<{
    student_code: string;
    serial_number: string | null;
    section_group: string | null;
  }> = [];

  for (const row of enrollmentsData) {
    const code = normalizeStudentCode(row?.student_code);
    if (!seenStudentCodes.has(code)) {
      return { error: "بيانات التسجيل تحتوي على كود غير مطابق لقائمة الطلاب." };
    }
    if (seenEnrollmentCodes.has(code)) {
      return { error: `يوجد تكرار في بيانات التسجيل للكود "${code}".` };
    }
    seenEnrollmentCodes.add(code);

    const serialNumber =
      typeof row?.serial_number === "string"
        ? row.serial_number.trim().slice(0, 30)
        : "";
    const sectionGroup =
      typeof row?.section_group === "string"
        ? row.section_group.trim().slice(0, 50)
        : "";

    cleanEnrollments.push({
      student_code: code,
      serial_number: serialNumber || null,
      section_group: sectionGroup || null,
    });
  }

  if (cleanEnrollments.length !== cleanStudents.length) {
    return {
      error: "يجب أن يقابل كل طالب سجل قيد صالح في المادة المختارة.",
    };
  }

  const { error: rpcError } = await supabase.rpc(
    "enroll_course_students_model_a",
    {
      p_course_id: courseId,
      p_students: cleanStudents,
      p_enrollments: cleanEnrollments,
    }
  );

  if (rpcError) {
    const msg = rpcError.message || "";
    if (msg.includes("UNAUTHORIZED_COURSE") || msg.includes("UNAUTHORIZED_INSTRUCTOR")) {
      return { error: "غير مصرح لك بإجراء هذه العملية." };
    }
    console.error("[uploadStudentsAction] Atomic RPC error:", msg);
    return { error: "فشل رفع بيانات الطلاب وربطهم بالمادة. لم يتم حفظ أي تغييرات." };
  }

  revalidatePath("/admin/students");
  revalidatePath("/admin/courses");
  return { success: true };
}

export async function fetchStudentsData(): Promise<{
  students: InstructorStudentItem[];
  courses: Array<{ id: string; title: string }>;
}> {
  const auth = await requireActiveInstructor();
  if (!auth.ok) {
    return { students: [], courses: [] };
  }

  const { supabase, userId } = auth.context;

  const { data: courses } = await supabase
    .from("courses")
    .select("id, title")
    .eq("instructor_id", userId)
    .is("archived_at", null)
    .order("created_at", { ascending: false });

  const courseIds = (courses ?? []).map((c) => c.id);
  if (courseIds.length === 0) {
    return { students: [], courses: [] };
  }

  const { data: enrollments } = await supabase
    .from("course_enrollments")
    .select(
      `
      notes,
      students!inner (
        id,
        student_code,
        name,
        academic_year,
        has_device_bound,
        is_active,
        created_at
      )
    `
    )
    .eq("instructor_id", userId)
    .in("course_id", courseIds)
    .order("enrolled_at", { ascending: false });

  const studentMap = new Map<string, InstructorStudentItem>();

  for (const row of enrollments ?? []) {
    const stuRel = row.students as unknown as
      | Omit<InstructorStudentItem, "notes">
      | Array<Omit<InstructorStudentItem, "notes">>
      | null;
    const stu = Array.isArray(stuRel) ? stuRel[0] : stuRel;
    if (!stu) continue;

    if (!studentMap.has(stu.id)) {
      studentMap.set(stu.id, {
        ...stu,
        notes: row.notes ?? null,
      });
    } else if (row.notes && !studentMap.get(stu.id)?.notes) {
      studentMap.get(stu.id)!.notes = row.notes;
    }
  }

  return {
    students: Array.from(studentMap.values()),
    courses: courses ?? [],
  };
}
