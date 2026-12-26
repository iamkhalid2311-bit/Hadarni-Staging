import type { ReactNode } from "react";
import { redirect } from "next/navigation";
import { requireActiveInstructor, requirePlatformAdmin } from "@/lib/auth";
import { InstructorNavbar } from "@/components/admin/instructor-navbar";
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

  return (
    <div className="flex min-h-screen flex-col bg-background">
      <InstructorNavbar canAccessPlatformAdmin={platformAuth.ok} />
      <div className="flex-1">{children}</div>
    </div>
  );
}
