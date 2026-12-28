import type { ReactNode } from "react";
import { redirect } from "next/navigation";
import { adminLogoutAction } from "@/app/admin/actions";
import { requireActiveInstructor, requirePlatformAdmin } from "@/lib/auth";
import { InstructorWorkspaceShell } from "@/components/admin/instructor-workspace-shell";
import { SubmitButton } from "@/components/ui/loading";
import { buildLoginRedirectUrl, ROUTES } from "@/lib/routes";

export default async function InstructorLayout({
  children,
}: {
  children: ReactNode;
}) {
  const [auth, platformAuth] = await Promise.all([
    requireActiveInstructor(),
    requirePlatformAdmin(),
  ]);

  if (!auth.ok) {
    if (platformAuth.ok) {
      redirect(ROUTES.platformAdmin);
    }
    redirect(buildLoginRedirectUrl(ROUTES.instructor));
  }

  const logoutForm = (
    <form action={adminLogoutAction} className="w-full">
      <SubmitButton
        variant="destructive"
        pendingText="جاري تسجيل الخروج..."
        className="w-full min-h-[38px] rounded-[10px] font-bold"
      >
        تسجيل الخروج
      </SubmitButton>
    </form>
  );

  return (
    <InstructorWorkspaceShell
      name={auth.context.name || ""}
      email={auth.context.email || ""}
      logoutForm={logoutForm}
    >
      {children}
    </InstructorWorkspaceShell>
  );
}
