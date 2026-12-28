import type { ReactNode } from "react";
import { redirect } from "next/navigation";
import Link from "next/link";
import { ShieldCheck } from "lucide-react";
import { requireActiveInstructor, requirePlatformAdmin } from "@/lib/auth";
import { adminLogoutAction } from "@/app/admin/actions";
import { ThemeToggle } from "@/components/theme-toggle";
import { NavLinkStatusIndicator, SubmitButton } from "@/components/ui/loading";
import { buildLoginRedirectUrl, ROUTES } from "@/lib/routes";

export default async function PlatformAdminLayout({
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
      redirect(ROUTES.instructor);
    }
    redirect(buildLoginRedirectUrl(ROUTES.platformAdmin));
  }

  return (
    <div className="flex min-h-screen flex-col bg-background">
      <header className="sticky top-0 z-40 px-3 pt-3 sm:px-6 lg:px-8">
        <div className="hd-glass-chrome mx-auto flex h-14 max-w-6xl items-center justify-between gap-3 rounded-2xl px-4 sm:px-5 border-amber-500/25 dark:border-amber-400/20">
          <div className="flex items-center gap-3 min-w-0">
            <Link
              href={ROUTES.platformAdmin}
              className="inline-flex items-center gap-2 shrink-0 rounded-xl px-1 py-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
            >
              <span
                className="inline-flex h-8 w-8 items-center justify-center rounded-xl bg-amber-600 text-white shadow-sm shadow-amber-500/25"
                aria-hidden="true"
              >
                <ShieldCheck className="h-4 w-4" />
              </span>
              <span className="font-heading text-base sm:text-lg font-extrabold text-amber-700 dark:text-amber-400 whitespace-nowrap">
                حضّرني | إدارة المنصة
              </span>
            </Link>
            <span className="hidden md:inline-flex items-center rounded-full border border-amber-500/30 bg-amber-500/10 px-3 py-0.5 text-xs font-bold text-amber-800 dark:text-amber-300">
              Platform Administrator
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {instructorAuth.ok && (
              <Link
                href={ROUTES.instructor}
                className="hidden sm:inline-flex min-h-[36px] items-center gap-1.5 rounded-full border border-slate-900/10 dark:border-white/15 bg-black/5 dark:bg-white/5 px-3.5 py-1.5 text-xs font-bold text-slate-800 dark:text-slate-100 hover:bg-black/10 dark:hover:bg-white/10 transition"
              >
                <span>بوابة المحاضر</span>
                <NavLinkStatusIndicator />
              </Link>
            )}
            <ThemeToggle />
            <form action={adminLogoutAction}>
              <SubmitButton
                size="sm"
                variant="destructive"
                pendingText="جاري الخروج..."
                className="min-h-[36px] rounded-full px-4 font-bold"
              >
                خروج
              </SubmitButton>
            </form>
          </div>
        </div>
      </header>
      <div className="flex-1">{children}</div>
    </div>
  );
}
