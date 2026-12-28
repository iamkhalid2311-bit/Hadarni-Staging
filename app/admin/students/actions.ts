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
  course_id: string;
  course_title: string;
  student_code: string;
  name: string;
  academic_year: string | null;
  serial_number: string | null;
  section_group: string | null;
  has_device_bound: boolean;
  is_active: boolean;
  notes: string | null;
  created_at: string;
  enrolled_at: string;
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

  revalidatePath("/instructor/students");
  revalidatePath("/instructor/courses");
  return { success: true };
}

export async function removeStudentFromCourseAction(
  courseId: string,
  studentId: string
): Promise<{ success: true; softRemoved: boolean } | { error: string }> {
  const auth = await requireActiveInstructor();
  if (!auth.ok) {
    return { error: auth.error };
  }

  if (!isValidUuid(courseId) || !isValidUuid(studentId)) {
    return { error: "معرف المادة أو الطالب غير صالح." };
  }

  const { supabase } = auth.context;
  const { data: softRemoved, error } = await supabase.rpc(
    "instructor_remove_course_enrollment",
    {
      p_course_id: courseId,
      p_student_id: studentId,
    }
  );

  if (error) {
    const msg = error.message || "";
    if (msg.includes("COURSE_ARCHIVED")) {
      return { error: "لا يمكن تعديل قيود الطلاب في مادة مؤرشفة." };
    }
    if (msg.includes("ENROLLMENT_NOT_FOUND")) {
      return { error: "الطالب غير مقيد في هذه المادة." };
    }
    if (msg.includes("ENROLLMENT_ALREADY_REMOVED")) {
      return { error: "تمت إزالة قيد الطالب من هذه المادة مسبقاً." };
    }
    if (
      msg.includes("UNAUTHORIZED_COURSE") ||
      msg.includes("STUDENT_NOT_OWNED") ||
      msg.includes("UNAUTHORIZED_INSTRUCTOR") ||
      msg.includes("INSTRUCTOR_SUSPENDED")
    ) {
      return { error: "غير مصرح لك بتعديل قيد هذا الطالب في هذه المادة." };
    }
    console.error("[removeStudentFromCourseAction] RPC error:", msg);
    return { error: "تعذر إزالة قيد الطالب من المادة حالياً." };
  }

  revalidatePath("/instructor/students");
  revalidatePath("/instructor/courses");
  revalidatePath(`/instructor/courses/${courseId}`);
  revalidatePath("/instructor/attendance");
  revalidatePath("/instructor/analytics");
  revalidatePath("/instructor");
  return { success: true, softRemoved: Boolean(softRemoved) };
}

export async function reactivateStudentEnrollmentAction(
  courseId: string,
  studentId: string
): Promise<{ success: true } | { error: string }> {
  const auth = await requireActiveInstructor();
  if (!auth.ok) {
    return { error: auth.error };
  }

  if (!isValidUuid(courseId) || !isValidUuid(studentId)) {
    return { error: "معرف المادة أو الطالب غير صالح." };
  }

  const { supabase } = auth.context;
  const { error } = await supabase.rpc(
    "instructor_reactivate_course_enrollment",
    {
      p_course_id: courseId,
      p_student_id: studentId,
    }
  );

  if (error) {
    const msg = error.message || "";
    if (msg.includes("COURSE_ARCHIVED")) {
      return { error: "لا يمكن إعادة قيد طالب في مادة مؤرشفة." };
    }
    if (msg.includes("ENROLLMENT_NOT_FOUND")) {
      return { error: "لا يوجد سجل قيد سابق لهذا الطالب في المادة." };
    }
    if (msg.includes("ENROLLMENT_ALREADY_ACTIVE")) {
      return { error: "الطالب مقيد بالفعل في هذه المادة." };
    }
    if (
      msg.includes("UNAUTHORIZED_COURSE") ||
      msg.includes("STUDENT_NOT_OWNED") ||
      msg.includes("UNAUTHORIZED_INSTRUCTOR") ||
      msg.includes("INSTRUCTOR_SUSPENDED")
    ) {
      return { error: "غير مصرح لك بتعديل قيد هذا الطالب في هذه المادة." };
    }
    console.error("[reactivateStudentEnrollmentAction] RPC error:", msg);
    return { error: "تعذر إعادة قيد الطالب في المادة." };
  }

  revalidatePath("/instructor/students");
  revalidatePath("/instructor/courses");
  revalidatePath(`/instructor/courses/${courseId}`);
  revalidatePath("/instructor/attendance");
  revalidatePath("/instructor/analytics");
  revalidatePath("/instructor");
  return { success: true };
}

export async function editStudentProfileAction(
  studentId: string,
  input: {
    name: string;
    student_code: string;
    academic_year?: string | null;
    is_active?: boolean;
  }
): Promise<{ success: true } | { error: string }> {
  const auth = await requireActiveInstructor();
  if (!auth.ok) {
    return { error: auth.error };
  }

  if (!isValidUuid(studentId)) {
    return { error: "معرف الطالب غير صالح." };
  }

  const studentCode = normalizeStudentCode(input?.student_code);
  const name = typeof input?.name === "string" ? input.name.trim() : "";
  const academicYear =
    typeof input?.academic_year === "string" ? input.academic_year.trim() : "";

  if (!isValidStudentCode(studentCode)) {
    return { error: "يرجى إدخال كود جامعي صحيح (حروف إنجليزية وأرقام و _ أو - فقط)." };
  }

  if (name.length < 2 || name.length > 120) {
    return { error: "اسم الطالب يجب أن يكون بين 2 و 120 حرفاً." };
  }

  if (academicYear.length > 50) {
    return { error: "الفرقة الدراسية يجب ألا تتجاوز 50 حرفاً." };
  }

  const { supabase, userId } = auth.context;
  const ownsStudent = await assertInstructorOwnsStudent(supabase, studentId, userId);
  if (!ownsStudent) {
    return { error: "غير مصرح لك بتعديل بيانات هذا الطالب." };
  }

  const updatePayload: {
    student_code: string;
    name: string;
    academic_year: string | null;
    is_active?: boolean;
  } = {
    student_code: studentCode,
    name,
    academic_year: academicYear || null,
  };

  if (typeof input.is_active === "boolean") {
    updatePayload.is_active = input.is_active;
  }

  const { error } = await supabase
    .from("students")
    .update(updatePayload)
    .eq("id", studentId)
    .eq("instructor_id", userId);

  if (error) {
    if (error.code === "23505") {
      return { error: "الكود الجامعي مستخدم بالفعل لطالب آخر لديك." };
    }
    console.error("[editStudentProfileAction] Update error:", error.message);
    return { error: "تعذر تحديث بيانات الطالب." };
  }

  revalidatePath("/instructor/students");
  revalidatePath("/instructor/courses");
  return { success: true };
}

export async function toggleStudentActiveAction(
  studentId: string,
  isActive: boolean
): Promise<{ success: true } | { error: string }> {
  const auth = await requireActiveInstructor();
  if (!auth.ok) {
    return { error: auth.error };
  }

  if (!isValidUuid(studentId) || typeof isActive !== "boolean") {
    return { error: "بيانات الطالب غير صالحة." };
  }

  const { supabase, userId } = auth.context;
  const ownsStudent = await assertInstructorOwnsStudent(supabase, studentId, userId);
  if (!ownsStudent) {
    return { error: "غير مصرح لك بتعديل حالة هذا الطالب." };
  }

  const { error } = await supabase
    .from("students")
    .update({ is_active: isActive })
    .eq("id", studentId)
    .eq("instructor_id", userId);

  if (error) {
    console.error("[toggleStudentActiveAction] Update error:", error.message);
    return { error: "تعذر تحديث حالة الطالب." };
  }

  revalidatePath("/instructor/students");
  revalidatePath("/instructor/courses");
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

  revalidatePath("/instructor/students");
  revalidatePath("/instructor/courses");
  return {
    success: true,
    message: "تم مسح بصمة الجهاز بنجاح. يمكن للطالب التسجيل من جهاز جديد.",
  };
}

/**
 * F-05 Remediation: Student notes belong strictly to `(course_id, student_id, instructor_id)`
 * in `public.course_enrollments` and must never mutate enrollments of other courses.
 */
export async function updateStudentNotesAction(
  studentId: string,
  notes: string,
  courseId: string
) {
  const auth = await requireActiveInstructor();
  if (!auth.ok) {
    return { error: auth.error };
  }

  if (!isValidUuid(studentId) || !isValidUuid(courseId)) {
    return { error: "معرف الطالب أو المادة غير صالح." };
  }

  if (typeof notes !== "string" || notes.length > 500) {
    return { error: "الملاحظات يجب ألا تتجاوز 500 حرف." };
  }

  const { supabase, userId } = auth.context;
  const [{ data: course }, ownsStudent] = await Promise.all([
    supabase
      .from("courses")
      .select("id")
      .eq("id", courseId)
      .eq("instructor_id", userId)
      .maybeSingle(),
    assertInstructorOwnsStudent(supabase, studentId, userId),
  ]);

  if (!course || !ownsStudent) {
    return { error: "غير مصرح لك بتعديل ملاحظات هذا الطالب لهذه المادة." };
  }

  const { data: updated, error } = await supabase
    .from("course_enrollments")
    .update({ notes: notes.trim() || null })
    .eq("course_id", courseId)
    .eq("student_id", studentId)
    .eq("instructor_id", userId)
    .is("removed_at", null)
    .select("course_id")
    .maybeSingle();

  if (error) {
    console.error("[updateStudentNotesAction] Update error:", error.message);
    return { error: "فشل تحديث الملاحظات." };
  }

  if (!updated) {
    return { error: "الطالب غير مقيد في هذه المادة." };
  }

  revalidatePath("/instructor/students");
  revalidatePath(`/instructor/courses/${courseId}`);
  return { success: true };
}

export async function addSingleStudentAction(input: {
  course_id: string;
  student_code: string;
  name: string;
  academic_year?: string | null;
  section_group?: string | null;
  serial_number?: string | null;
}): Promise<{ success: true; reactivated?: boolean } | { error: string }> {
  const auth = await requireActiveInstructor();
  if (!auth.ok) {
    return { error: auth.error };
  }

  const courseId = typeof input?.course_id === "string" ? input.course_id.trim() : "";
  if (!isValidUuid(courseId)) {
    return { error: "يرجى اختيار مادة دراسية صالحة." };
  }

  const studentCode = normalizeStudentCode(input?.student_code);
  if (!isValidStudentCode(studentCode)) {
    return {
      error: "يرجى إدخال كود جامعي صحيح (حروف إنجليزية وأرقام و _ أو - فقط).",
    };
  }

  const name = typeof input?.name === "string" ? input.name.trim() : "";
  if (name.length < 2 || name.length > 120) {
    return { error: "اسم الطالب يجب أن يكون بين 2 و 120 حرفاً." };
  }

  const academicYear =
    typeof input?.academic_year === "string" ? input.academic_year.trim() : "";
  if (academicYear.length > 50) {
    return { error: "الفرقة الدراسية يجب ألا تتجاوز 50 حرفاً." };
  }

  const sectionGroup =
    typeof input?.section_group === "string" ? input.section_group.trim() : "";
  if (sectionGroup.length > 50) {
    return { error: "المجموعة/السكشن يجب ألا يتجاوز 50 حرفاً." };
  }

  const serialNumber =
    typeof input?.serial_number === "string" ? input.serial_number.trim() : "";
  if (serialNumber.length > 30) {
    return { error: "الرقم التسلسلي يجب ألا يتجاوز 30 حرفاً." };
  }

  const { supabase, userId } = auth.context;
  const ownsCourse = await assertInstructorOwnsCourse(supabase, courseId, userId);
  if (!ownsCourse) {
    return { error: "غير مصرح لك بإضافة طلاب لهذه المادة." };
  }

  // Model A duplicate-safety check strictly scoped to the current instructor
  const { data: existingStudent } = await supabase
    .from("students")
    .select("id, name")
    .eq("instructor_id", userId)
    .eq("student_code", studentCode)
    .maybeSingle();

  let reactivated = false;
  if (existingStudent) {
    const { data: existingEnrollment } = await supabase
      .from("course_enrollments")
      .select("removed_at")
      .eq("course_id", courseId)
      .eq("student_id", existingStudent.id)
      .eq("instructor_id", userId)
      .maybeSingle();

    if (existingEnrollment && existingEnrollment.removed_at === null) {
      return {
        error: `الطالب صاحب الكود "${studentCode}" مقيد بالفعل في هذه المادة.`,
      };
    }

    if (existingStudent.name.trim() !== name) {
      return {
        error: `الكود الجامعي "${studentCode}" مسجل بالفعل لديك باسم "${existingStudent.name}". لتعديل الاسم استخدم زر «تعديل».`,
      };
    }

    if (existingEnrollment && existingEnrollment.removed_at !== null) {
      reactivated = true;
    }
  }

  const { error: rpcError } = await supabase.rpc(
    "enroll_course_students_model_a",
    {
      p_course_id: courseId,
      p_students: [
        {
          student_code: studentCode,
          name,
          academic_year: academicYear || null,
        },
      ],
      p_enrollments: [
        {
          student_code: studentCode,
          serial_number: serialNumber || null,
          section_group: sectionGroup || null,
        },
      ],
    }
  );

  if (rpcError) {
    const msg = rpcError.message || "";
    if (msg.includes("UNAUTHORIZED_COURSE") || msg.includes("UNAUTHORIZED_INSTRUCTOR")) {
      return { error: "غير مصرح لك بإجراء هذه العملية." };
    }
    console.error("[addSingleStudentAction] Atomic RPC error:", msg);
    return { error: "تعذر إضافة الطالب وحفظ قيده. يرجى المحاولة مرة أخرى." };
  }

  revalidatePath("/instructor/students");
  revalidatePath("/instructor/courses");
  revalidatePath(`/instructor/courses/${courseId}`);
  return { success: true, reactivated };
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

  revalidatePath("/instructor/students");
  revalidatePath("/instructor/courses");
  revalidatePath(`/instructor/courses/${courseId}`);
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

  const courseTitleMap = new Map((courses ?? []).map((c) => [c.id, c.title]));

  const { data: enrollments } = await supabase
    .from("course_enrollments")
    .select(
      `
      course_id,
      serial_number,
      section_group,
      notes,
      enrolled_at,
      students!inner (
        id,
        student_code,
        name,
        academic_year,
        has_device_bound,
        has_webauthn_credential,
        is_active,
        created_at
      )
    `
    )
    .eq("instructor_id", userId)
    .in("course_id", courseIds)
    .is("removed_at", null)
    .order("enrolled_at", { ascending: false });

  const items: InstructorStudentItem[] = [];

  for (const row of enrollments ?? []) {
    const stuRel = row.students as unknown as
      | {
          id: string;
          student_code: string;
          name: string;
          academic_year: string | null;
          has_device_bound: boolean;
          has_webauthn_credential?: boolean;
          is_active: boolean;
          created_at: string;
        }
      | Array<{
          id: string;
          student_code: string;
          name: string;
          academic_year: string | null;
          has_device_bound: boolean;
          has_webauthn_credential?: boolean;
          is_active: boolean;
          created_at: string;
        }>
      | null;
    const stu = Array.isArray(stuRel) ? stuRel[0] : stuRel;
    if (!stu) continue;

    items.push({
      id: stu.id,
      course_id: row.course_id,
      course_title: courseTitleMap.get(row.course_id) ?? "مادة دراسية",
      student_code: stu.student_code,
      name: stu.name,
      academic_year: stu.academic_year,
      serial_number: row.serial_number ?? null,
      section_group: row.section_group ?? null,
      has_device_bound: Boolean(stu.has_device_bound || stu.has_webauthn_credential),
      is_active: stu.is_active,
      notes: row.notes ?? null,
      created_at: stu.created_at,
      enrolled_at: row.enrolled_at,
    });
  }

  return {
    students: items,
    courses: courses ?? [],
  };
}
