import type { ReactNode } from "react";
import { redirect } from "next/navigation";
import Link from "next/link";
import { requireActiveInstructor, requirePlatformAdmin } from "@/lib/auth";
import { adminLogoutAction } from "@/app/admin/actions";
import { ThemeToggle } from "@/components/theme-toggle";
import { Button } from "@/components/ui/button";

export default async function PlatformLayout({
  children,
}: {
  children: ReactNode;
}) {
  const [platformAuth, instructorAuth] = await Promise.all([
    requirePlatformAdmin(),
    requireActiveInstructor(),
  ]);

  if (!platformAuth.ok) {
    if (instructorAuth.ok) {
      redirect("/admin");
    }
    redirect("/login");
  }

  return (
    <div className="flex min-h-screen flex-col bg-background">
      <header className="sticky top-0 z-40 border-b border-amber-500/20 bg-white/85 dark:bg-slate-950/85 backdrop-blur-xl">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
          <div className="flex items-center gap-4">
            <Link
              href="/platform"
              className="font-heading text-lg font-extrabold text-amber-600 dark:text-amber-400"
            >
              حضّرني | إدارة المنصة
            </Link>
            <span className="hidden sm:inline-block rounded-full bg-amber-500/15 px-3 py-0.5 text-xs font-bold text-amber-700 dark:text-amber-300">
              Platform Administrator
            </span>
          </div>

          <div className="flex items-center gap-3">
            {instructorAuth.ok && (
              <Link
                href="/admin"
                className="rounded-xl border border-black/10 dark:border-white/15 px-3 py-1.5 text-xs font-bold hover:bg-black/5 dark:hover:bg-white/10 transition"
              >
                بوابة المحاضر
              </Link>
            )}
            <ThemeToggle />
            <form action={adminLogoutAction}>
              <Button type="submit" size="sm" variant="destructive" className="font-bold">
                خروج
              </Button>
            </form>
          </div>
        </div>
      </header>
      <div className="flex-1">{children}</div>
    </div>
  );
}
