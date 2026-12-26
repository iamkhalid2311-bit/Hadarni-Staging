import { redirect } from "next/navigation";
import { requireActiveInstructor } from "@/lib/auth";
import { CreateCourseForm } from "@/components/admin/create-course-form";
import { CoursesManager, type ManagedCourseItem } from "@/components/admin/courses-manager";
import { buildLoginRedirectUrl, ROUTES } from "@/lib/routes";

export default async function InstructorCoursesPage() {
  const auth = await requireActiveInstructor();
  if (!auth.ok) {
    redirect(buildLoginRedirectUrl(ROUTES.instructorCourses));
  }

  const { supabase, userId } = auth.context;

  const [{ data: courses }, { data: activeEnrollments }] = await Promise.all([
    supabase
      .from("courses")
      .select(
        `
      id,
      title,
      code,
      archived_at,
      created_at,
      sessions (id, is_active)
    `
      )
      .eq("instructor_id", userId)
      .order("created_at", { ascending: false }),
    supabase
      .from("course_enrollments")
      .select("course_id")
      .eq("instructor_id", userId)
      .is("removed_at", null),
  ]);

  const activeEnrollmentCounts = new Map<string, number>();
  for (const row of activeEnrollments ?? []) {
    activeEnrollmentCounts.set(
      row.course_id,
      (activeEnrollmentCounts.get(row.course_id) ?? 0) + 1
    );
  }

  const items: ManagedCourseItem[] = (courses ?? []).map((c) => {
    const sessionsRel = (c.sessions as unknown as Array<{ id: string; is_active: boolean }> | null) ?? [];
    return {
      id: c.id,
      title: c.title,
      code: c.code ?? null,
      archived_at: c.archived_at ?? null,
      created_at: c.created_at,
      enrollments_count: activeEnrollmentCounts.get(c.id) ?? 0,
      sessions_count: sessionsRel.length,
      has_active_session: sessionsRel.some((s) => s.is_active),
    };
  });

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-8 sm:px-6 lg:px-8 space-y-8">
      <div>
        <h1 className="text-3xl font-heading font-extrabold tracking-tight">المواد الدراسية</h1>
        <p className="mt-2 text-sm opacity-70">
          إضافة المواد الدراسية، تعديل بياناتها، استعراض الطلاب والجلسات، والأرشفة الآمنة.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
        <div className="lg:col-span-1">
          <CreateCourseForm />
        </div>

        <div className="lg:col-span-2">
          <CoursesManager courses={items} />
        </div>
      </div>
    </div>
  );
}
