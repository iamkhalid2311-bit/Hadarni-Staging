import type { ReactNode } from "react";
import { redirect } from "next/navigation";
import { requireActiveInstructor, requirePlatformAdmin } from "@/lib/auth";
import { InstructorNavbar } from "@/components/admin/instructor-navbar";

export default async function AdminLayout({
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
      redirect("/platform");
    }
    redirect("/login");
  }

  return (
    <div className="flex min-h-screen flex-col bg-background">
      <InstructorNavbar canAccessPlatformAdmin={platformAuth.ok} />
      <div className="flex-1">{children}</div>
    </div>
  );
}
