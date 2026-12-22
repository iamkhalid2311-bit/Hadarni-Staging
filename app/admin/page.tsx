import { adminLogoutAction } from "@/app/admin/actions";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { SubmitButton } from "@/components/ui/loading";
import Link from "next/link";
import { BookOpen, Users, QrCode, BarChart3, ShieldAlert } from "lucide-react";

export default async function InstructorOverviewPage() {
  const supabase = await createServerSupabaseClient();
  const { data: userData } = await supabase.auth.getUser();

  if (!userData?.user) return null;

  const [
    { data: instructor },
    { count: activeCoursesCount },
    { count: studentsCount },
    { count: activeSessionsCount },
    { data: highEventIds },
    { data: reviewedEventIds },
    { count: pendingRecoveriesCount },
  ] = await Promise.all([
    supabase
      .from("instructors")
      .select("name")
      .eq("id", userData.user.id)
      .single(),
    supabase
      .from("courses")
      .select("id", { count: "exact", head: true })
      .eq("instructor_id", userData.user.id)
      .is("archived_at", null),
    supabase
      .from("students")
      .select("id", { count: "exact", head: true })
      .eq("instructor_id", userData.user.id),
    supabase
      .from("sessions")
      .select("id", { count: "exact", head: true })
      .eq("instructor_id", userData.user.id)
      .eq("is_active", true),
    supabase
      .from("security_events")
      .select("id")
      .eq("instructor_id", userData.user.id)
      .eq("risk_level", "HIGH")
      .limit(200),
    supabase
      .from("security_event_reviews")
      .select("event_id")
      .eq("instructor_id", userData.user.id)
      .limit(500),
    supabase
      .from("passkey_recovery_requests")
      .select("id", { count: "exact", head: true })
      .eq("instructor_id", userData.user.id)
      .eq("status", "pending"),
  ]);

  const reviewedSet = new Set((reviewedEventIds ?? []).map((r) => r.event_id));
  const unreviewedHighCount = (highEventIds ?? []).filter((e) => !reviewedSet.has(e.id)).length;

  return (
    <main className="mx-auto w-full max-w-6xl px-4 py-10 sm:px-6 lg:px-8 space-y-8">
      <section className="glass-panel rounded-3xl p-6 md:p-8 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-heading font-extrabold tracking-tight text-blue-600 dark:text-blue-400">
            مرحباً، {instructor?.name || "دكتور"}
          </h1>
          <p className="mt-2 text-sm opacity-70 font-semibold">
            بوابة المحاضر لإدارة المواد والطلاب وجلسات الحضور
          </p>
        </div>

        <form action={adminLogoutAction}>
          <SubmitButton
            variant="destructive"
            pendingText="جاري تسجيل الخروج..."
            className="font-bold"
          >
            تسجيل الخروج
          </SubmitButton>
        </form>
      </section>

      {/* Quick Navigation Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        <Link
          href="/admin/courses"
          className="glass-panel p-5 rounded-2xl hover:border-blue-500/40 transition space-y-2"
        >
          <div className="flex items-center justify-between">
            <span className="text-sm font-bold opacity-75">موادي الدراسية</span>
            <BookOpen className="h-5 w-5 text-blue-600 dark:text-blue-400" />
          </div>
          <p className="text-3xl font-black text-blue-600 dark:text-blue-400">
            {activeCoursesCount ?? 0}
          </p>
          <p className="text-xs opacity-70">إدارة المواد والأرشيف والطلاب</p>
        </Link>

        <Link
          href="/admin/students"
          className="glass-panel p-5 rounded-2xl hover:border-emerald-500/40 transition space-y-2"
        >
          <div className="flex items-center justify-between">
            <span className="text-sm font-bold opacity-75">طلابي</span>
            <Users className="h-5 w-5 text-emerald-600 dark:text-emerald-400" />
          </div>
          <p className="text-3xl font-black text-emerald-600 dark:text-emerald-400">
            {studentsCount ?? 0}
          </p>
          <p className="text-xs opacity-70">رفع Excel وتعديل بيانات الطلاب</p>
        </Link>

        <Link
          href="/admin/attendance"
          className="glass-panel p-5 rounded-2xl hover:border-purple-500/40 transition space-y-2"
        >
          <div className="flex items-center justify-between">
            <span className="text-sm font-bold opacity-75">الجلسات والحضور</span>
            <QrCode className="h-5 w-5 text-purple-600 dark:text-purple-400" />
          </div>
          <p className="text-3xl font-black text-purple-600 dark:text-purple-400">
            {activeSessionsCount ?? 0}
          </p>
          <p className="text-xs opacity-70">جلسة نشطة حالياً • عرض QR</p>
        </Link>

        <Link
          href="/admin/security"
          className={`glass-panel p-5 rounded-2xl transition space-y-2 ${
            unreviewedHighCount > 0 || (pendingRecoveriesCount ?? 0) > 0
              ? "border-red-500/40 bg-red-500/5 hover:border-red-500/70"
              : "hover:border-red-500/40"
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-sm font-bold opacity-75">الأمان والتنبيهات</span>
            <ShieldAlert className="h-5 w-5 text-red-600 dark:text-red-400" />
          </div>
          <p className="text-3xl font-black text-red-600 dark:text-red-400">
            {unreviewedHighCount + (pendingRecoveriesCount ?? 0)}
          </p>
          <p className="text-xs opacity-70">
            {unreviewedHighCount} HIGH غير مراجعة • {pendingRecoveriesCount ?? 0} استعادة
          </p>
        </Link>

        <Link
          href="/admin/analytics"
          className="glass-panel p-5 rounded-2xl hover:border-amber-500/40 transition space-y-2"
        >
          <div className="flex items-center justify-between">
            <span className="text-sm font-bold opacity-75">التقارير والتحليلات</span>
            <BarChart3 className="h-5 w-5 text-amber-600 dark:text-amber-400" />
          </div>
          <p className="text-sm font-extrabold pt-2">عرض الإحصائيات &larr;</p>
          <p className="text-xs opacity-70">ملخص الحضور لكل مادة</p>
        </Link>
      </div>

      <section className="glass-panel p-6 rounded-3xl space-y-3">
        <h2 className="text-lg font-bold border-b border-black/10 dark:border-white/10 pb-3">
          بيانات الحساب
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
          <p>
            <span className="opacity-70">الاسم:</span>{" "}
            <span className="font-bold">{instructor?.name}</span>
          </p>
          <p>
            <span className="opacity-70">البريد الإلكتروني:</span>{" "}
            <span className="font-bold">{userData.user.email}</span>
          </p>
        </div>
      </section>
    </main>
  );
}
