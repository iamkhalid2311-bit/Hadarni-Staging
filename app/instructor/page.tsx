import { redirect } from "next/navigation";
import { adminLogoutAction } from "@/app/admin/actions";
import { requireActiveInstructor } from "@/lib/auth";
import { SubmitButton } from "@/components/ui/loading";
import {
  InstructorOverviewClient,
  type OverviewCourseItem,
  type OverviewStudentItem,
  type OverviewDayBar,
} from "@/components/admin/instructor-overview-client";
import { buildLoginRedirectUrl, ROUTES } from "@/lib/routes";
import { getExactUnreviewedHighSecurityCount } from "@/lib/security-counts";

const ARABIC_DAYS = [
  "الأحد",
  "الإثنين",
  "الثلاثاء",
  "الأربعاء",
  "الخميس",
  "الجمعة",
  "السبت",
];

export default async function InstructorOverviewPage({
  searchParams,
}: {
  searchParams?: Promise<{ confirmed?: string }>;
} = {}) {
  const auth = await requireActiveInstructor();
  if (!auth.ok) {
    redirect(buildLoginRedirectUrl(ROUTES.instructor));
  }

  const sp = searchParams ? await searchParams : undefined;
  const emailJustConfirmed = sp?.confirmed === "1";

  const { supabase, userId, name, email } = auth.context;
  const sevenDaysAgo = new Date();
  sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 6);
  sevenDaysAgo.setHours(0, 0, 0, 0);

  const [
    { count: activeCoursesCount },
    { count: studentsCount },
    { count: activeSessionsCount },
    unreviewedHighResult,
    { count: pendingRecoveriesCount },
    { data: coursesData },
    { data: studentsData },
    { data: recentSessionsData },
  ] = await Promise.all([
    supabase
      .from("courses")
      .select("id", { count: "exact", head: true })
      .eq("instructor_id", userId)
      .is("archived_at", null),
    supabase
      .from("students")
      .select("id", { count: "exact", head: true })
      .eq("instructor_id", userId),
    supabase
      .from("sessions")
      .select("id", { count: "exact", head: true })
      .eq("instructor_id", userId)
      .eq("is_active", true),
    getExactUnreviewedHighSecurityCount(supabase, userId),
    supabase
      .from("passkey_recovery_requests")
      .select("id", { count: "exact", head: true })
      .eq("instructor_id", userId)
      .eq("status", "pending"),
    supabase
      .from("courses")
      .select("id, title, code, archived_at")
      .eq("instructor_id", userId)
      .order("created_at", { ascending: false })
      .limit(5),
    supabase
      .from("students")
      .select("id, name, student_code")
      .eq("instructor_id", userId)
      .order("created_at", { ascending: false })
      .limit(5),
    supabase
      .from("sessions")
      .select("id, created_at")
      .eq("instructor_id", userId)
      .gte("created_at", sevenDaysAgo.toISOString())
      .limit(200),
  ]);

  const unreviewedHighCount = unreviewedHighResult.ok ? unreviewedHighResult.count : null;
  const unreviewedHighCountError = !unreviewedHighResult.ok;

  const recentCourses: OverviewCourseItem[] = (coursesData ?? []).map((c) => ({
    id: c.id,
    title: c.title,
    code: c.code || "—",
    archived: c.archived_at !== null,
  }));

  const recentStudents: OverviewStudentItem[] = (studentsData ?? []).map((s) => ({
    id: s.id,
    name: s.name || "طالب",
    studentCode: s.student_code || "",
  }));

  // Build 7-day session activity bars
  const dayBuckets = new Map<string, { label: string; count: number }>();
  for (let i = 0; i < 7; i++) {
    const d = new Date(sevenDaysAgo);
    d.setDate(sevenDaysAgo.getDate() + i);
    const key = d.toISOString().slice(0, 10);
    dayBuckets.set(key, { label: ARABIC_DAYS[d.getDay()], count: 0 });
  }
  for (const s of recentSessionsData ?? []) {
    if (!s.created_at) continue;
    const key = String(s.created_at).slice(0, 10);
    const existing = dayBuckets.get(key);
    if (existing) {
      existing.count += 1;
    }
  }
  const weeklyBars: OverviewDayBar[] = Array.from(dayBuckets.values());

  const logoutForm = (
    <form action={adminLogoutAction} className="w-full">
      <SubmitButton
        variant="destructive"
        pendingText="جاري تسجيل الخروج..."
        className="w-full min-h-[38px] font-bold"
      >
        تسجيل الخروج
      </SubmitButton>
    </form>
  );

  return (
    <InstructorOverviewClient
      name={name || ""}
      email={email || ""}
      activeCoursesCount={activeCoursesCount ?? 0}
      studentsCount={studentsCount ?? 0}
      activeSessionsCount={activeSessionsCount ?? 0}
      unreviewedHighCount={unreviewedHighCount}
      unreviewedHighCountError={unreviewedHighCountError}
      pendingRecoveriesCount={pendingRecoveriesCount ?? 0}
      recentCourses={recentCourses}
      recentStudents={recentStudents}
      weeklyBars={weeklyBars}
      emailJustConfirmed={emailJustConfirmed}
      logoutForm={logoutForm}
    />
  );
}
