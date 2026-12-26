import { redirect } from "next/navigation";
import Link from "next/link";
import { requireActiveInstructor } from "@/lib/auth";
import { buildLoginRedirectUrl, ROUTES } from "@/lib/routes";

export default async function InstructorAnalyticsPage() {
  const auth = await requireActiveInstructor();
  if (!auth.ok) {
    redirect(buildLoginRedirectUrl(ROUTES.instructorAnalytics));
  }

  const { supabase, userId } = auth.context;

  const [{ data: courses }, { count: studentTotal }] = await Promise.all([
    supabase
      .from("courses")
      .select("id, title, code, archived_at")
      .eq("instructor_id", userId)
      .order("created_at", { ascending: false }),
    supabase
      .from("students")
      .select("id", { count: "exact", head: true })
      .eq("instructor_id", userId),
  ]);

  const activeCourses = (courses ?? []).filter((c) => c.archived_at === null);
  const archivedCount = (courses ?? []).length - activeCourses.length;
  const activeCourseIds = activeCourses.map((c) => c.id);

  let activeSessionsCount = 0;
  let closedSessionsCount = 0;
  let attendanceRecordsCount = 0;

  const courseBreakdown = new Map<
    string,
    { enrollments: number; sessions: number; attendance: number }
  >();
  for (const c of activeCourses) {
    courseBreakdown.set(c.id, { enrollments: 0, sessions: 0, attendance: 0 });
  }

  if (activeCourseIds.length > 0) {
    const [{ data: enrollments }, { data: sessions }, { data: attendances }] =
      await Promise.all([
        supabase
          .from("course_enrollments")
          .select("course_id")
          .eq("instructor_id", userId)
          .in("course_id", activeCourseIds)
          .is("removed_at", null),
        supabase
          .from("sessions")
          .select("course_id, is_active")
          .eq("instructor_id", userId)
          .in("course_id", activeCourseIds),
        supabase
          .from("attendance")
          .select("course_id, status")
          .eq("instructor_id", userId)
          .in("course_id", activeCourseIds),
      ]);

    for (const e of enrollments ?? []) {
      const entry = courseBreakdown.get(e.course_id);
      if (entry) entry.enrollments += 1;
    }

    for (const s of sessions ?? []) {
      if (s.is_active) activeSessionsCount += 1;
      else closedSessionsCount += 1;
      const entry = courseBreakdown.get(s.course_id);
      if (entry) entry.sessions += 1;
    }

    for (const a of attendances ?? []) {
      if (a.status === "present" || a.status === "manual") {
        attendanceRecordsCount += 1;
        const entry = courseBreakdown.get(a.course_id);
        if (entry) entry.attendance += 1;
      }
    }
  }

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-8 sm:px-6 lg:px-8 space-y-8">
      <div>
        <h1 className="text-3xl font-heading font-extrabold tracking-tight">التقارير والتحليلات</h1>
        <p className="mt-2 text-sm opacity-70">
          ملخص أداء المواد النشطة، الجلسات، وإجمالي سجلات الحضور الموثقة.
        </p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
        <div className="glass-panel p-6 rounded-3xl space-y-2 bg-blue-500/5">
          <h2 className="text-sm font-bold opacity-75">المواد النشطة</h2>
          <p className="text-4xl font-black text-blue-600 dark:text-blue-400">
            {activeCourses.length}
          </p>
          {archivedCount > 0 && (
            <p className="text-xs opacity-60">+ {archivedCount} مادة في الأرشيف</p>
          )}
        </div>

        <div className="glass-panel p-6 rounded-3xl space-y-2 bg-emerald-500/5">
          <h2 className="text-sm font-bold opacity-75">إجمالي الطلاب</h2>
          <p className="text-4xl font-black text-emerald-600 dark:text-emerald-400">
            {studentTotal ?? 0}
          </p>
        </div>

        <div className="glass-panel p-6 rounded-3xl space-y-2 bg-purple-500/5">
          <h2 className="text-sm font-bold opacity-75">الجلسات (نشطة / مكتملة)</h2>
          <p className="text-4xl font-black text-purple-600 dark:text-purple-400">
            {activeSessionsCount} / {closedSessionsCount}
          </p>
        </div>

        <div className="glass-panel p-6 rounded-3xl space-y-2 bg-amber-500/5">
          <h2 className="text-sm font-bold opacity-75">سجلات الحضور</h2>
          <p className="text-4xl font-black text-amber-600 dark:text-amber-400">
            {attendanceRecordsCount}
          </p>
        </div>
      </div>

      <section className="glass-panel rounded-3xl p-6 space-y-4">
        <h2 className="text-xl font-bold">تفاصيل المواد النشطة</h2>
        {activeCourses.length === 0 ? (
          <p className="py-8 text-center text-sm opacity-60">لا توجد مواد نشطة لعرض تقاريرها.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-right text-sm">
              <thead className="text-xs bg-black/5 dark:bg-white/5">
                <tr>
                  <th className="px-4 py-3">المادة</th>
                  <th className="px-4 py-3">الكود</th>
                  <th className="px-4 py-3">الطلاب المقيدون</th>
                  <th className="px-4 py-3">الجلسات</th>
                  <th className="px-4 py-3">إجمالي الحضور</th>
                  <th className="px-4 py-3">إدارة</th>
                </tr>
              </thead>
              <tbody>
                {activeCourses.map((c) => {
                  const row = courseBreakdown.get(c.id) ?? {
                    enrollments: 0,
                    sessions: 0,
                    attendance: 0,
                  };
                  return (
                    <tr
                      key={c.id}
                      className="border-b border-black/5 dark:border-white/5 last:border-0"
                    >
                      <td className="px-4 py-3 font-bold">{c.title}</td>
                      <td className="px-4 py-3 font-mono text-xs">{c.code || "—"}</td>
                      <td className="px-4 py-3 font-bold">{row.enrollments}</td>
                      <td className="px-4 py-3 font-bold">{row.sessions}</td>
                      <td className="px-4 py-3 font-bold text-emerald-600 dark:text-emerald-400">
                        {row.attendance}
                      </td>
                      <td className="px-4 py-3">
                        <Link
                          href={ROUTES.instructorCourseDetail(c.id)}
                          className="text-blue-600 dark:text-blue-400 text-xs font-bold hover:underline"
                        >
                          فتح التقرير والطلاب
                        </Link>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
