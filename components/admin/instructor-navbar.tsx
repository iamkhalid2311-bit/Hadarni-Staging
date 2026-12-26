"use client";

import React, { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Menu, X } from "lucide-react";
import { ThemeToggle } from "@/components/theme-toggle";
import { NavLinkStatusIndicator } from "@/components/ui/loading";

interface InstructorNavbarProps {
  canAccessPlatformAdmin: boolean;
}

const NAV_ITEMS = [
  { href: "/instructor", label: "الرئيسية", exact: true },
  { href: "/instructor/courses", label: "موادي الدراسية", exact: false },
  { href: "/instructor/students", label: "الطلاب", exact: false },
  { href: "/instructor/attendance", label: "الجلسات والحضور", exact: false },
  { href: "/instructor/security", label: "الأمان والتنبيهات", exact: false },
  { href: "/instructor/analytics", label: "التقارير", exact: false },
];

export function InstructorNavbar({ canAccessPlatformAdmin }: InstructorNavbarProps) {
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);

  const isActive = (href: string, exact: boolean) =>
    exact ? pathname === href : pathname === href || pathname.startsWith(`${href}/`);

  return (
    <header className="sticky top-0 z-40 border-b border-black/10 dark:border-white/10 bg-white/80 dark:bg-black/75 backdrop-blur-xl">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 sm:px-6 lg:px-8">
        <div className="flex items-center gap-6 lg:gap-8">
          <Link
            href="/instructor"
            className="font-heading text-lg font-extrabold text-blue-600 dark:text-blue-400 whitespace-nowrap"
          >
            حضّرني | بوابة المحاضر
          </Link>

          <nav aria-label="تنقل المحاضر" className="hidden md:flex items-center gap-5">
            {NAV_ITEMS.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className={`inline-flex items-center gap-1.5 text-sm font-semibold transition whitespace-nowrap ${
                  isActive(item.href, item.exact)
                    ? "text-blue-600 dark:text-blue-400 font-extrabold"
                    : "hover:text-blue-500 opacity-85 hover:opacity-100"
                }`}
              >
                <span>{item.label}</span>
                <NavLinkStatusIndicator />
              </Link>
            ))}
            {canAccessPlatformAdmin && (
              <Link
                href="/platform-admin"
                className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-300 px-3 py-1 text-xs font-extrabold hover:bg-amber-500/25 transition whitespace-nowrap"
              >
                <span>إدارة المنصة</span>
                <NavLinkStatusIndicator />
              </Link>
            )}
          </nav>
        </div>

        <div className="flex items-center gap-2">
          <ThemeToggle />
          <button
            type="button"
            onClick={() => setMobileOpen((v) => !v)}
            aria-expanded={mobileOpen}
            aria-label={mobileOpen ? "إغلاق القائمة" : "فتح القائمة"}
            className="md:hidden inline-flex items-center justify-center rounded-xl p-2 hover:bg-black/10 dark:hover:bg-white/10 transition"
          >
            {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>
      </div>

      {mobileOpen && (
        <nav
          aria-label="قائمة الجوال"
          className="md:hidden border-t border-black/10 dark:border-white/10 bg-white/95 dark:bg-slate-950/95 px-4 py-3 space-y-1"
        >
          {NAV_ITEMS.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              onClick={() => setMobileOpen(false)}
              className={`flex items-center justify-between rounded-xl px-4 py-2.5 text-sm font-bold transition ${
                isActive(item.href, item.exact)
                  ? "bg-blue-600/10 text-blue-600 dark:text-blue-400"
                  : "hover:bg-black/5 dark:hover:bg-white/5"
              }`}
            >
              <span>{item.label}</span>
              <NavLinkStatusIndicator />
            </Link>
          ))}
          {canAccessPlatformAdmin && (
            <Link
              href="/platform-admin"
              onClick={() => setMobileOpen(false)}
              className="flex items-center justify-between rounded-xl px-4 py-2.5 text-sm font-bold bg-amber-500/15 text-amber-700 dark:text-amber-300"
            >
              <span>لوحة إدارة المنصة</span>
              <NavLinkStatusIndicator />
            </Link>
          )}
        </nav>
      )}
    </header>
  );
}
