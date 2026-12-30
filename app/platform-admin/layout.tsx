import type { ReactNode } from "react";
import { redirect } from "next/navigation";
import Link from "next/link";
import { ShieldCheck } from "lucide-react";
import { requireActiveInstructor, requirePlatformAdmin } from "@/lib/auth";
import { adminLogoutAction } from "@/app/admin/actions";
import { ThemeToggle } from "@/components/theme-toggle";
import { HadarniBrandMark } from "@/components/ui/hadarni-brand-mark";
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
    <div dir="rtl" className="flex min-h-screen flex-col bg-[var(--hd-canvas)] text-[var(--hd-ink)]">
      <header className="sticky top-0 z-40 px-4 pt-4 sm:px-6 lg:px-8">
        <div className="hd-surface mx-auto flex h-16 max-w-[1320px] items-center justify-between gap-3 rounded-[20px] px-4 sm:px-6">
          <div className="flex items-center gap-3 min-w-0">
            <Link
              href={ROUTES.platformAdmin}
              className="inline-flex items-center gap-2.5 shrink-0 rounded-xl px-1 py-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--hd-accent)]"
            >
              <HadarniBrandMark size={40} priority />
              <span className="inline-flex items-center gap-1.5 text-sm sm:text-base font-bold text-[var(--hd-ink)] whitespace-nowrap">
                <ShieldCheck className="h-4 w-4 shrink-0 text-amber-500" aria-hidden="true" />
                <span>إدارة المنصة</span>
              </span>
            </Link>
            <span className="hidden md:inline-flex items-center rounded-md bg-amber-500/12 px-2.5 py-0.5 text-[11.5px] font-semibold text-amber-700 dark:text-amber-300">
              Platform Administrator
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {instructorAuth.ok && (
              <Link
                href={ROUTES.instructor}
                className="hidden sm:inline-flex min-h-[36px] items-center gap-1.5 rounded-[10px] border border-slate-900/10 dark:border-white/15 bg-black/5 dark:bg-white/5 px-3.5 py-1.5 text-xs font-bold text-slate-800 dark:text-slate-100 hover:bg-black/10 dark:hover:bg-white/10 transition"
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
                className="min-h-[36px] rounded-[10px] px-4 font-bold"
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
