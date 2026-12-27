import { redirect } from "next/navigation";
import { adminLogoutAction } from "@/app/admin/actions";
import { requireActiveInstructor } from "@/lib/auth";
import { SubmitButton } from "@/components/ui/loading";
import { InstructorOverviewClient } from "@/components/admin/instructor-overview-client";
import { buildLoginRedirectUrl, ROUTES } from "@/lib/routes";
import { getExactUnreviewedHighSecurityCount } from "@/lib/security-counts";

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

  const [
    { count: activeCoursesCount },
    { count: studentsCount },
    { count: activeSessionsCount },
    unreviewedHighResult,
    { count: pendingRecoveriesCount },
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
  ]);

  const unreviewedHighCount = unreviewedHighResult.ok ? unreviewedHighResult.count : null;
  const unreviewedHighCountError = !unreviewedHighResult.ok;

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
      emailJustConfirmed={emailJustConfirmed}
      logoutForm={logoutForm}
    />
  );
}
