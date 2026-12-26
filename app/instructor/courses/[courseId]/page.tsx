import { redirect } from "next/navigation";
import Link from "next/link";
import { requireActiveInstructor } from "@/lib/auth";
import { isValidUuid } from "@/lib/security";
import { buildLoginRedirectUrl, ROUTES } from "@/lib/routes";
import {
  CourseDetailsPanel,
  type CourseSessionDetail,
  type CourseStudentDetail,
} from "@/components/admin/course-details-panel";

export default async function InstructorCourseDetailsPage({
  params,
}: {
  params: Promise<{ courseId: string }>;
}) {
  const { courseId } = await params;
  const auth = await requireActiveInstructor();
  if (!auth.ok) {
    redirect(
      buildLoginRedirectUrl(
        isValidUuid(courseId) ? ROUTES.instructorCourseDetail(courseId) : ROUTES.instructorCourses
      )
    );
  }

  if (!isValidUuid(courseId)) {
    return (
      <main className="mx-auto max-w-4xl px-4 py-12 text-center space-y-4">
        <h1 className="text-2xl font-bold">معرف المادة غير صالح</h1>
        <Link href={ROUTES.instructorCourses} className="text-blue-600 font-bold hover:underline">
          العودة إلى المواد الدراسية
        </Link>
      </main>
    );
  }

  const { supabase, userId } = auth.context;

  const { data: course } = await supabase
    .from("courses")
    .select("id, title, code, archived_at, created_at")
    .eq("id", courseId)
    .eq("instructor_id", userId)
    .maybeSingle();

  if (!course) {
    return (
      <main className="mx-auto max-w-4xl px-4 py-12 text-center space-y-4">
        <h1 className="text-2xl font-bold">المادة غير موجودة أو غير مصرح بالوصول إليها</h1>
        <Link href={ROUTES.instructorCourses} className="text-blue-600 font-bold hover:underline">
          العودة إلى المواد الدراسية
        </Link>
      </main>
    );
  }

  const [{ data: enrollmentRows }, { data: sessionRows }, { data: attendanceRows }] =
    await Promise.all([
      supabase
        .from("course_enrollments")
        .select(
          `
          serial_number,
          section_group,
          notes,
          enrolled_at,
          removed_at,
          students!inner (
            id,
            student_code,
            name,
            academic_year,
            has_device_bound,
            has_webauthn_credential,
            is_active
          )
        `
        )
        .eq("course_id", courseId)
        .eq("instructor_id", userId)
        .order("enrolled_at", { ascending: false }),
      supabase
        .from("sessions")
        .select("id, is_active, opened_at, closed_at, expires_at, close_reason, attendance(count)")
        .eq("course_id", courseId)
        .eq("instructor_id", userId)
        .order("opened_at", { ascending: false }),
      supabase
        .from("attendance")
        .select("student_id")
        .eq("course_id", courseId)
        .eq("instructor_id", userId)
        .in("status", ["present", "manual"]),
    ]);

  const attendanceCounts = new Map<string, number>();
  for (const a of attendanceRows ?? []) {
    attendanceCounts.set(a.student_id, (attendanceCounts.get(a.student_id) ?? 0) + 1);
  }

  const students: CourseStudentDetail[] = [];
  const removedStudents: CourseStudentDetail[] = [];
  for (const row of enrollmentRows ?? []) {
    const stuRel = row.students as unknown as
      | {
          id: string;
          student_code: string;
          name: string;
          academic_year: string | null;
          has_device_bound: boolean;
          has_webauthn_credential?: boolean;
          is_active: boolean;
        }
      | Array<{
          id: string;
          student_code: string;
          name: string;
          academic_year: string | null;
          has_device_bound: boolean;
          has_webauthn_credential?: boolean;
          is_active: boolean;
        }>
      | null;
    const stu = Array.isArray(stuRel) ? stuRel[0] : stuRel;
    if (!stu) continue;

    const item: CourseStudentDetail = {
      student_id: stu.id,
      student_code: stu.student_code,
      name: stu.name,
      academic_year: stu.academic_year,
      serial_number: row.serial_number ?? null,
      section_group: row.section_group ?? null,
      notes: row.notes ?? null,
      has_device_bound: Boolean(stu.has_device_bound || stu.has_webauthn_credential),
      is_active: stu.is_active,
      enrolled_at: row.enrolled_at,
      removed_at: row.removed_at ?? null,
      attendance_count: attendanceCounts.get(stu.id) ?? 0,
    };

    if (row.removed_at === null) {
      students.push(item);
    } else {
      removedStudents.push(item);
    }
  }

  const sessions: CourseSessionDetail[] = (sessionRows ?? []).map((s) => {
    const attRel = s.attendance as unknown as Array<{ count?: number }> | null;
    const row = s as {
      id: string;
      is_active: boolean;
      opened_at: string;
      closed_at: string | null;
      expires_at?: string | null;
      close_reason?: string | null;
    };
    return {
      id: row.id,
      is_active: row.is_active,
      opened_at: row.opened_at,
      closed_at: row.closed_at,
      expires_at: row.expires_at ?? null,
      close_reason: row.close_reason ?? null,
      attendance_count: Number(attRel?.[0]?.count ?? 0),
    };
  });

  return (
    <main className="mx-auto w-full max-w-6xl px-4 py-8 sm:px-6 lg:px-8">
      <CourseDetailsPanel
        course={course}
        students={students}
        removedStudents={removedStudents}
        sessions={sessions}
      />
    </main>
  );
}
