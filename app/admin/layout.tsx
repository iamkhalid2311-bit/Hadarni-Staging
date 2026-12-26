import type { ReactNode } from "react";
import { redirect } from "next/navigation";
import { requireActiveInstructor, requirePlatformAdmin } from "@/lib/auth";
import { ROUTES } from "@/lib/routes";

export default async function LegacyAdminLayout({
  children,
}: {
  children: ReactNode;
}) {
  const [auth, platformAuth] = await Promise.all([
    requireActiveInstructor(),
    requirePlatformAdmin(),
  ]);

  if (!auth.ok && !platformAuth.ok) {
    redirect(ROUTES.login);
  }

  return <>{children}</>;
}
