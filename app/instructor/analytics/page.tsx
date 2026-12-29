import { redirect } from "next/navigation";
import Link from "next/link";
import { BookOpen, CalendarClock, CheckCircle2, Users } from "lucide-react";
import { requireActiveInstructor } from "@/lib/auth";
import { PageHeader, StatTile, SurfaceCard } from "@/components/ui/hadarni-shell";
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
    <div className="w-full space-y-6">
      <PageHeader
        eyebrow="لوحة المحاضر"
        title="التقارير والتحليلات"
        description="ملخص أداء المواد النشطة، الجلسات، وإجمالي سجلات الحضور الموثقة."
      />

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatTile
          label="المواد النشطة"
          value={activeCourses.length}
          hint={archivedCount > 0 ? `+ ${archivedCount} مادة في الأرشيف` : "ضمن مساحتك الحالية"}
          icon={<BookOpen className="h-4 w-4" />}
          tone="blue"
        />
        <StatTile
          label="إجمالي الطلاب"
          value={studentTotal ?? 0}
          hint="طلاب مسجلون"
          icon={<Users className="h-4 w-4" />}
          tone="emerald"
        />
        <StatTile
          label="الجلسات (نشطة / مكتملة)"
          value={
            <span dir="ltr" className="inline-block">
              {activeSessionsCount} / {closedSessionsCount}
            </span>
          }
          hint="عبر المواد النشطة"
          icon={<CalendarClock className="h-4 w-4" />}
          tone="slate"
        />
        <StatTile
          label="سجلات الحضور"
          value={attendanceRecordsCount}
          hint="إجمالي الحضور المسجل"
          icon={<CheckCircle2 className="h-4 w-4" />}
          tone="amber"
        />
      </div>

      <SurfaceCard className="space-y-4">
        <div className="flex items-center justify-between gap-3">
          <h2 className="font-heading text-lg font-extrabold text-slate-900 dark:text-slate-50">
            تفاصيل المواد النشطة
          </h2>
          <span className="text-xs font-bold tabular-nums text-slate-500 dark:text-slate-400">
            {activeCourses.length} مادة
          </span>
        </div>
        {activeCourses.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 py-10 text-center space-y-2">
            <p className="text-sm font-semibold text-slate-600 dark:text-slate-300">
              لا توجد مواد نشطة لعرض تقاريرها.
            </p>
            <Link
              href={ROUTES.instructorCourses}
              className="inline-flex text-xs font-bold text-blue-600 dark:text-blue-400 hover:underline"
            >
              إضافة أول مادة دراسية
            </Link>
          </div>
        ) : (
          <>
            {/* Mobile cards (<768px) */}
            <div className="md:hidden space-y-3">
              {activeCourses.map((c) => {
                const row = courseBreakdown.get(c.id) ?? {
                  enrollments: 0,
                  sessions: 0,
                  attendance: 0,
                };
                return (
                  <div
                    key={c.id}
                    className="hd-surface-subtle rounded-xl p-4 space-y-3 text-start"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <p className="font-bold text-slate-900 dark:text-slate-50 leading-snug">
                        {c.title}
                      </p>
                      {c.code ? (
                        <span className="inline-flex shrink-0 rounded-md bg-blue-600/10 px-2 py-0.5 font-mono text-xs font-bold text-blue-700 dark:bg-blue-500/15 dark:text-blue-300">
                          {c.code}
                        </span>
                      ) : null}
                    </div>
                    <div className="grid grid-cols-3 gap-2 text-xs">
                      <div className="rounded-lg bg-white/60 dark:bg-slate-900/40 px-2.5 py-2">
                        <p className="opacity-70 font-semibold">الطلاب</p>
                        <p className="font-extrabold tabular-nums mt-0.5">{row.enrollments}</p>
                      </div>
                      <div className="rounded-lg bg-white/60 dark:bg-slate-900/40 px-2.5 py-2">
                        <p className="opacity-70 font-semibold">الجلسات</p>
                        <p className="font-extrabold tabular-nums mt-0.5">{row.sessions}</p>
                      </div>
                      <div className="rounded-lg bg-white/60 dark:bg-slate-900/40 px-2.5 py-2">
                        <p className="opacity-70 font-semibold">الحضور</p>
                        <p className="font-extrabold tabular-nums text-emerald-700 dark:text-emerald-400 mt-0.5">
                          {row.attendance}
                        </p>
                      </div>
                    </div>
                    <Link
                      href={ROUTES.instructorCourseDetail(c.id)}
                      className="inline-flex w-full min-h-[38px] items-center justify-center rounded-[10px] border border-black/12 dark:border-white/15 bg-white/70 dark:bg-slate-900/50 text-xs font-bold text-blue-600 dark:text-blue-400 hover:bg-blue-600/10 transition"
                    >
                      فتح التقرير والطلاب
                    </Link>
                  </div>
                );
              })}
            </div>

            {/* Desktop table (>=768px) */}
            <div className="hidden md:block overflow-x-auto -mx-2 px-2">
            <table className="w-full min-w-[620px] text-start text-sm">
              <thead className="border-b border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-600 dark:text-slate-300">
                <tr>
                  <th className="px-4 py-3 text-start">المادة</th>
                  <th className="px-4 py-3 text-start">الكود</th>
                  <th className="px-4 py-3 text-start">الطلاب المقيدون</th>
                  <th className="px-4 py-3 text-start">الجلسات</th>
                  <th className="px-4 py-3 text-start">إجمالي الحضور</th>
                  <th className="px-4 py-3 text-start">إدارة</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {activeCourses.map((c) => {
                  const row = courseBreakdown.get(c.id) ?? {
                    enrollments: 0,
                    sessions: 0,
                    attendance: 0,
                  };
                  return (
                    <tr
                      key={c.id}
                      className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                    >
                      <td className="px-4 py-3.5 font-bold text-slate-900 dark:text-slate-50">
                        {c.title}
                      </td>
                      <td className="px-4 py-3.5">
                        {c.code ? (
                          <span className="inline-flex rounded-md bg-blue-600/10 px-2 py-0.5 font-mono text-xs font-bold text-blue-700 dark:bg-blue-500/15 dark:text-blue-300">
                            {c.code}
                          </span>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="px-4 py-3.5 font-bold tabular-nums">{row.enrollments}</td>
                      <td className="px-4 py-3.5 font-bold tabular-nums">{row.sessions}</td>
                      <td className="px-4 py-3.5 font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
                        {row.attendance}
                      </td>
                      <td className="px-4 py-3.5">
                        <Link
                          href={ROUTES.instructorCourseDetail(c.id)}
                          className="inline-flex min-h-[34px] items-center rounded-lg px-2.5 text-xs font-bold text-blue-600 dark:text-blue-400 hover:bg-blue-600/10 transition"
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
          </>
        )}
      </SurfaceCard>
    </div>
  );
}
