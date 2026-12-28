"use client";

import React, { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Menu, QrCode, X } from "lucide-react";
import { ThemeToggle } from "@/components/theme-toggle";
import { NavLinkStatusIndicator } from "@/components/ui/loading";

const NAV_ITEMS = [
  { href: "/instructor", label: "الرئيسية", exact: true },
  { href: "/instructor/courses", label: "موادي الدراسية", exact: false },
  { href: "/instructor/students", label: "الطلاب", exact: false },
  { href: "/instructor/attendance", label: "الجلسات والحضور", exact: false },
  { href: "/instructor/security", label: "الأمان والتنبيهات", exact: false },
  { href: "/instructor/analytics", label: "التقارير", exact: false },
];

export function InstructorNavbar() {
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);

  // /instructor renders its own scoped V2 Floating Glass Sidebar; sibling pages keep InstructorNavbar unchanged.
  if (pathname === "/instructor") {
    return null;
  }

  const isActive = (href: string, exact: boolean) =>
    exact ? pathname === href : pathname === href || pathname.startsWith(`${href}/`);

  return (
    <header className="sticky top-0 z-40 px-3 pt-3 sm:px-6 lg:px-8">
      <div className="hd-glass-chrome mx-auto flex h-14 max-w-6xl items-center justify-between gap-3 rounded-2xl px-3.5 sm:px-5">
        <div className="flex items-center gap-4 lg:gap-6 min-w-0">
          <Link
            href="/instructor"
            className="inline-flex items-center gap-2 shrink-0 rounded-xl px-1 py-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
          >
            <span
              className="inline-flex h-8 w-8 items-center justify-center rounded-xl bg-blue-600 text-white shadow-sm shadow-blue-500/25"
              aria-hidden="true"
            >
              <QrCode className="h-4 w-4" />
            </span>
            <span className="font-heading text-base sm:text-lg font-extrabold text-blue-600 dark:text-blue-400 whitespace-nowrap">
              حضّرني
            </span>
          </Link>

          <nav aria-label="تنقل المحاضر" className="hidden md:flex items-center gap-1">
            {NAV_ITEMS.map((item) => {
              const active = isActive(item.href, item.exact);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-full px-3 py-1.5 text-xs lg:text-sm font-semibold transition whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                    active
                      ? "bg-blue-600/12 text-blue-700 dark:bg-blue-500/20 dark:text-blue-300 font-bold"
                      : "text-slate-700 dark:text-slate-200 hover:bg-black/5 dark:hover:bg-white/10"
                  }`}
                >
                  <span>{item.label}</span>
                  <NavLinkStatusIndicator />
                </Link>
              );
            })}
          </nav>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <ThemeToggle />
          <button
            type="button"
            onClick={() => setMobileOpen((v) => !v)}
            aria-expanded={mobileOpen}
            aria-label={mobileOpen ? "إغلاق القائمة" : "فتح القائمة"}
            className="md:hidden inline-flex h-10 w-10 items-center justify-center rounded-xl border border-slate-900/10 dark:border-white/10 bg-white/70 dark:bg-slate-900/60 text-slate-900 dark:text-slate-100 hover:bg-black/5 dark:hover:bg-white/10 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
          >
            {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>
      </div>

      {mobileOpen && (
        <nav
          aria-label="قائمة الجوال"
          className="hd-surface md:hidden mx-auto mt-2 max-w-6xl rounded-2xl p-2 space-y-1"
        >
          {NAV_ITEMS.map((item) => {
            const active = isActive(item.href, item.exact);
            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={() => setMobileOpen(false)}
                className={`flex min-h-[44px] items-center justify-between rounded-xl px-4 py-2.5 text-sm font-bold transition ${
                  active
                    ? "bg-blue-600/12 text-blue-700 dark:bg-blue-500/20 dark:text-blue-300"
                    : "text-slate-800 dark:text-slate-100 hover:bg-black/5 dark:hover:bg-white/5"
                }`}
              >
                <span>{item.label}</span>
                <NavLinkStatusIndicator />
              </Link>
            );
          })}
        </nav>
      )}
    </header>
  );
}
