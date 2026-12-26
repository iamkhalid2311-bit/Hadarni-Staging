import type { ReactNode } from "react";
import { redirect } from "next/navigation";
import { requireActiveInstructor, requirePlatformAdmin } from "@/lib/auth";
import { buildLoginRedirectUrl, ROUTES } from "@/lib/routes";

export default async function LegacyPlatformLayout({
  children,
}: {
  children: ReactNode;
}) {
  const [platformAuth, instructorAuth] = await Promise.all([
    requirePlatformAdmin(),
    requireActiveInstructor(),
  ]);

  if (platformAuth.ok) {
    redirect(ROUTES.platformAdmin);
  }

  if (instructorAuth.ok) {
    redirect(ROUTES.instructor);
  }

  redirect(buildLoginRedirectUrl(ROUTES.platformAdmin));
  return <>{children}</>;
}
