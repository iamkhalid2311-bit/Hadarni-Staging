import { redirect } from "next/navigation";
import { requireActiveInstructor } from "@/lib/auth";

export default async function AnalyticsPage() {
  const auth = await requireActiveInstructor();
  if (!auth.ok) {
    redirect("/login");
  }

  const { supabase, userId } = auth.context;

  // Fetch instructor's own courses only
  const { data: courses } = await supabase
    .from("courses")
    .select("id")
    .eq("instructor_id", userId);

  const courseIds = (courses ?? []).map((c) => c.id);
  const courseCount = courseIds.length;

  let studentCount = 0;
  let sessionCount = 0;

  if (courseIds.length > 0) {
    const [{ data: enrollments }, { count: closedSessions }] = await Promise.all([
      supabase
        .from("course_enrollments")
        .select("student_id")
        .in("course_id", courseIds),
      supabase
        .from("sessions")
        .select("id", { count: "exact", head: true })
        .in("course_id", courseIds)
        .eq("is_active", false),
    ]);

    studentCount = new Set((enrollments ?? []).map((e) => e.student_id)).size;
    sessionCount = closedSessions ?? 0;
  }

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-8 sm:px-6 lg:px-8 space-y-8">
      <div>
        <h1 className="text-3xl font-heading font-extrabold tracking-tight">التحليلات والإحصائيات</h1>
        <p className="mt-2 text-sm opacity-70">نظرة عامة على أداء المنظومة وحجم البيانات المسجلة.</p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        <div className="glass-panel p-8 rounded-3xl text-center space-y-2 bg-blue-500/5">
          <div className="text-4xl">👥</div>
          <h2 className="text-xl font-bold">إجمالي الطلاب</h2>
          <p className="text-4xl font-black text-blue-600 dark:text-blue-400">{studentCount}</p>
        </div>

        <div className="glass-panel p-8 rounded-3xl text-center space-y-2 bg-green-500/5">
          <div className="text-4xl">📚</div>
          <h2 className="text-xl font-bold">إجمالي المواد</h2>
          <p className="text-4xl font-black text-green-600 dark:text-green-400">{courseCount}</p>
        </div>

        <div className="glass-panel p-8 rounded-3xl text-center space-y-2 bg-purple-500/5">
          <div className="text-4xl">⏱️</div>
          <h2 className="text-xl font-bold">الجلسات المكتملة</h2>
          <p className="text-4xl font-black text-purple-600 dark:text-purple-400">{sessionCount}</p>
        </div>
      </div>
    </div>
  );
}
