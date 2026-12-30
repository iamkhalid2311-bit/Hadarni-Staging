import { redirect } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, BookOpen, CalendarClock, CheckCircle2, QrCode, Users } from "lucide-react";
import { requireActiveInstructor } from "@/lib/auth";
import { buildLoginRedirectUrl, ROUTES } from "@/lib/routes";
import styles from "@/app/instructor/instructor-overview.module.css";

const THUMB_PALETTES = [
  { bg: "linear-gradient(135deg, #a7f3d0 0%, #34d399 100%)", fg: "#064e3b" },
  { bg: "linear-gradient(135deg, #fdba74 0%, #f97316 100%)", fg: "#431407" },
  { bg: "linear-gradient(135deg, #bfdbfe 0%, #3b82f6 100%)", fg: "#1e3a8a" },
  { bg: "linear-gradient(135deg, #fde68a 0%, #f59e0b 100%)", fg: "#451a03" },
  { bg: "linear-gradient(135deg, #f9a8d4 0%, #6366f1 100%)", fg: "#1e1b4b" },
];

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

  const maxCourseAttendance = Math.max(
    1,
    ...activeCourses.map((c) => courseBreakdown.get(c.id)?.attendance ?? 0)
  );
  const topCoursesForChart = activeCourses.slice(0, 7);

  return (
    <div className="w-full space-y-5">
      {/* Core 2.0 Top Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1
            className="tracking-tight"
            style={{ fontSize: "27px", fontWeight: 700, color: "var(--hd-ink)" }}
          >
            التقارير والتحليلات
          </h1>
          <p className="text-[13px] mt-0.5" style={{ color: "var(--hd-ink-2)" }}>
            ملخص أداء المواد النشطة، الجلسات، وإجمالي سجلات الحضور الموثقة.
          </p>
        </div>

        <Link href={ROUTES.instructorAttendance} className={styles.coreCtaPill}>
          <QrCode className="w-4 h-4" aria-hidden="true" />
          <span>الجلسات والحضور</span>
        </Link>
      </div>

      {/* Core 2.0 Asymmetric Two-Column Bento Grid */}
      <div className="grid grid-cols-1 xl:grid-cols-[1.65fr_1fr] gap-5 items-start">
        {/* Left Column */}
        <div className="flex flex-col gap-5">
          {/* Card 1: Overview Split Switch */}
          <section className={styles.bentoCard} aria-label="ملخص الأداء">
            <div className="flex items-center justify-between gap-3 mb-4">
              <h2 className="text-[16px] font-semibold" style={{ color: "var(--hd-ink)" }}>
                نظرة عامة
              </h2>
              <span
                className="inline-flex items-center rounded-full px-3.5 h-8 text-[12px] font-medium"
                style={{
                  border: "1px solid var(--hd-hairline-strong)",
                  color: "var(--hd-ink-2)",
                  backgroundColor: "var(--hd-surface-elevated)",
                }}
              >
                {archivedCount > 0 ? `+ ${archivedCount} مادة مؤرشفة` : "المواد النشطة"}
              </span>
            </div>

            <div className={styles.overviewSwitchBox}>
              <div className={`${styles.metricTile} ${styles.metricTileActive}`}>
                <div
                  className="inline-flex items-center gap-1.5 text-[12.5px] font-medium mb-2"
                  style={{ color: "var(--hd-ink-2)" }}
                >
                  <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                  <span>إجمالي سجلات الحضور</span>
                </div>
                <div className="flex items-center gap-3 flex-wrap">
                  <span
                    className={styles.tabular}
                    style={{
                      fontSize: "38px",
                      fontWeight: 700,
                      letterSpacing: "-0.03em",
                      lineHeight: 1.05,
                    }}
                  >
                    {attendanceRecordsCount}
                  </span>
                  <span
                    className="inline-flex items-center px-2 py-0.5 rounded-md text-[11.5px] font-semibold"
                    style={{
                      backgroundColor: "rgba(34, 197, 94, 0.12)",
                      color: "#16a34a",
                    }}
                  >
                    موثّق
                  </span>
                </div>
              </div>

              <div className={styles.metricTile}>
                <div
                  className="inline-flex items-center gap-1.5 text-[12.5px] font-medium mb-2"
                  style={{ color: "var(--hd-ink-2)" }}
                >
                  <Users className="w-4 h-4" aria-hidden="true" />
                  <span>إجمالي الطلاب</span>
                </div>
                <div className="flex items-center gap-3 flex-wrap">
                  <span
                    className={styles.tabular}
                    style={{
                      fontSize: "38px",
                      fontWeight: 700,
                      letterSpacing: "-0.03em",
                      lineHeight: 1.05,
                    }}
                  >
                    {studentTotal ?? 0}
                  </span>
                  <span
                    className="inline-flex items-center px-2 py-0.5 rounded-md text-[11.5px] font-semibold"
                    style={{
                      backgroundColor: "rgba(37, 99, 235, 0.1)",
                      color: "#2563eb",
                    }}
                  >
                    {activeCourses.length} مادة نشطة
                  </span>
                </div>
              </div>
            </div>

            <div className="mt-5 grid grid-cols-2 gap-3 pt-4 border-t" style={{ borderColor: "var(--hd-hairline)" }}>
              <div>
                <div className="text-[12px]" style={{ color: "var(--hd-ink-2)" }}>
                  الجلسات النشطة الآن
                </div>
                <div className={`${styles.tabular} text-[22px] font-bold mt-0.5`}>
                  {activeSessionsCount}
                </div>
              </div>
              <div>
                <div className="text-[12px]" style={{ color: "var(--hd-ink-2)" }}>
                  الجلسات المكتملة
                </div>
                <div className={`${styles.tabular} text-[22px] font-bold mt-0.5`}>
                  {closedSessionsCount}
                </div>
              </div>
            </div>
          </section>

          {/* Card 2: Course Attendance Comparison Bar Chart */}
          <section className={styles.bentoCard} aria-label="توزيع الحضور حسب المادة">
            <div className="flex items-center justify-between gap-3 mb-5">
              <h2 className="text-[16px] font-semibold" style={{ color: "var(--hd-ink)" }}>
                توزيع الحضور حسب المادة
              </h2>
              <span
                className="inline-flex items-center gap-1.5 rounded-full px-3.5 h-8 text-[12px] font-medium"
                style={{
                  border: "1px solid var(--hd-hairline-strong)",
                  color: "var(--hd-ink-2)",
                  backgroundColor: "var(--hd-surface-elevated)",
                }}
              >
                <CalendarClock className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{activeCourses.length} مادة</span>
              </span>
            </div>

            {topCoursesForChart.length === 0 ? (
              <div className="py-10 text-center text-[13px]" style={{ color: "var(--hd-ink-2)" }}>
                لا توجد مواد نشطة لعرض الرسم البياني الخاص بها.
              </div>
            ) : (
              <div className="flex items-end gap-3 h-[195px] pt-8">
                {topCoursesForChart.map((c, idx) => {
                  const row = courseBreakdown.get(c.id) ?? {
                    enrollments: 0,
                    sessions: 0,
                    attendance: 0,
                  };
                  const isTop = row.attendance === maxCourseAttendance && row.attendance > 0;
                  const heightPct =
                    row.attendance === 0
                      ? 18
                      : Math.max(26, Math.round((row.attendance / maxCourseAttendance) * 100));
                  return (
                    <Link
                      key={c.id}
                      href={ROUTES.instructorCourseDetail(c.id)}
                      className="relative flex flex-col items-center justify-end h-full flex-1 max-w-[64px] no-underline group"
                      title={`${c.title}: ${row.attendance} سجل حضور`}
                    >
                      {isTop && (
                        <div className="absolute -top-8 flex flex-col items-center gap-1 pointer-events-none">
                          <span
                            className={`${styles.tabular} px-2 py-0.5 rounded-md text-[11px] font-bold shadow-sm whitespace-nowrap`}
                            style={{ backgroundColor: "#1a1d1f", color: "#ffffff" }}
                          >
                            {row.attendance}
                          </span>
                          <span
                            className="w-2.5 h-2.5 rounded-full bg-white border-[2.5px]"
                            style={{ borderColor: "#22c55e" }}
                          />
                        </div>
                      )}
                      <div
                        className="w-full rounded-xl transition-all duration-150"
                        style={{
                          height: `${heightPct}%`,
                          background: isTop
                            ? "linear-gradient(180deg, #4fd18b 0%, rgba(79, 209, 139, 0.2) 100%)"
                            : idx === 0
                            ? "linear-gradient(180deg, rgba(148,163,184,0.45) 0%, rgba(148,163,184,0.12) 100%)"
                            : "linear-gradient(180deg, rgba(148,163,184,0.35) 0%, rgba(148,163,184,0.08) 100%)",
                        }}
                      />
                      <span
                        className="text-[10.5px] mt-2 font-medium max-w-full truncate"
                        style={{ color: isTop ? "var(--hd-ink)" : "var(--hd-ink-3)" }}
                      >
                        {c.code || c.title.slice(0, 6)}
                      </span>
                    </Link>
                  );
                })}
              </div>
            )}
          </section>
        </div>

        {/* Right Column: Detailed Course List (Core 2.0 Popular Products style) */}
        <section className={styles.bentoCard} aria-label="تفاصيل المواد النشطة">
          <div className="flex items-center justify-between gap-2 mb-3">
            <h2 className="text-[16px] font-semibold" style={{ color: "var(--hd-ink)" }}>
              تفاصيل المواد النشطة
            </h2>
            <span className={`${styles.tabular} text-[12px] font-semibold`} style={{ color: "var(--hd-ink-3)" }}>
              {activeCourses.length} مادة
            </span>
          </div>

          {activeCourses.length === 0 ? (
            <div className="py-8 text-center space-y-3">
              <p className="text-[13px]" style={{ color: "var(--hd-ink-2)" }}>
                لا توجد مواد نشطة لعرض تقاريرها.
              </p>
              <Link href={ROUTES.instructorCourses} className={styles.coreCtaPill}>
                <BookOpen className="w-4 h-4" aria-hidden="true" />
                <span>إضافة أول مادة</span>
              </Link>
            </div>
          ) : (
            <div className="flex flex-col gap-1.5">
              {activeCourses.map((c, idx) => {
                const row = courseBreakdown.get(c.id) ?? {
                  enrollments: 0,
                  sessions: 0,
                  attendance: 0,
                };
                const thumb = THUMB_PALETTES[idx % THUMB_PALETTES.length];
                return (
                  <Link
                    key={c.id}
                    href={ROUTES.instructorCourseDetail(c.id)}
                    className="flex items-center justify-between gap-3 px-3 py-2.5 rounded-2xl transition no-underline hover:bg-[var(--hd-surface-elevated)]"
                    style={{
                      border: "1px solid var(--hd-hairline)",
                      color: "inherit",
                    }}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div
                        className="w-11 h-11 rounded-xl flex items-center justify-center text-[11px] font-extrabold shrink-0"
                        style={{ background: thumb.bg, color: thumb.fg }}
                      >
                        {(c.code || "—").slice(0, 4)}
                      </div>
                      <div className="min-w-0">
                        <div className="text-[13px] font-semibold truncate">{c.title}</div>
                        <div className={`${styles.tabular} text-[11.5px]`} style={{ color: "var(--hd-ink-3)" }}>
                          {row.enrollments} طالب · {row.sessions} جلسة
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <span
                        className={`${styles.tabular} px-2 py-0.5 rounded-md text-[11.5px] font-bold`}
                        style={{
                          backgroundColor: "rgba(34, 197, 94, 0.12)",
                          color: "#16a34a",
                        }}
                      >
                        {row.attendance} حضور
                      </span>
                      <ArrowLeft className="w-3.5 h-3.5 opacity-50" aria-hidden="true" />
                    </div>
                  </Link>
                );
              })}
            </div>
          )}

          <Link
            href={ROUTES.instructorCourses}
            className="mt-4 flex items-center justify-center h-10 rounded-full text-[13px] font-semibold no-underline transition"
            style={{
              border: "1px solid var(--hd-hairline-strong)",
              color: "var(--hd-ink)",
              backgroundColor: "var(--hd-surface-elevated)",
            }}
          >
            إدارة المواد الدراسية
          </Link>
        </section>
      </div>
    </div>
  );
}
