import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { SignupForm } from "@/components/auth/signup-form";
import { LoginSplitArtwork } from "@/components/auth/login-split-artwork";
import { ThemeToggle } from "@/components/theme-toggle";
import { ROUTES } from "@/lib/routes";

export default function SignupPage() {
  return (
    <div className="min-h-screen grid grid-cols-1 lg:grid-cols-2 bg-[var(--hd-canvas)] text-[var(--hd-ink)]">
      {/* Right Half (in RTL): Clean Minimalist Signup Column */}
      <div className="relative flex min-h-screen flex-col justify-between overflow-hidden px-5 py-6 sm:px-10">
        {/* Subtle bottom-corner icons echoing the artwork half */}
        <svg
          aria-hidden="true"
          className="pointer-events-none absolute bottom-4 left-4 right-4 h-44 w-[calc(100%-2rem)] text-[#1a1d1f]/[0.06] dark:text-[#fcfcfc]/[0.06]"
          xmlns="http://www.w3.org/2000/svg"
        >
          <g transform="translate(24 110) rotate(-14)" stroke="currentColor" strokeWidth="1.6" fill="none">
            <rect x="0" y="0" width="22" height="22" rx="4" />
            <rect x="4" y="4" width="5.5" height="5.5" rx="1" />
            <rect x="12.5" y="4" width="5.5" height="5.5" rx="1" />
            <rect x="4" y="12.5" width="5.5" height="5.5" rx="1" />
          </g>
          <g transform="translate(110 130) rotate(12)" stroke="#2a85ff" strokeOpacity="0.45" strokeWidth="1.8" fill="none">
            <path d="M10 1.5l7 3v5c0 4.5-3 8.2-7 9.5-4-1.3-7-5-7-9.5v-5l7-3z" />
            <path d="M7 10.2l2.1 2.1 4-4.2" strokeLinecap="round" strokeLinejoin="round" />
          </g>
          <g transform="translate(210 120) rotate(-10)" stroke="currentColor" strokeWidth="1.5" fill="none">
            <circle cx="11" cy="11" r="8" />
            <circle cx="11" cy="11" r="3.5" />
          </g>
          <g transform="translate(300 112) rotate(16)" stroke="currentColor" strokeWidth="1.5" fill="none">
            <path d="M4 1h9l5 5v13a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V3a2 2 0 0 1 2-2z" />
            <path d="M13 1v5h5" />
          </g>
        </svg>
        <header className="flex w-full items-center justify-between gap-3">
          <Link
            href={ROUTES.home}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full border border-[var(--hd-border)] bg-[var(--hd-surface)] px-3.5 py-1.5 text-xs font-bold text-[var(--hd-ink-muted)] hover:text-[var(--hd-ink)] hover:bg-black/5 dark:hover:bg-white/10 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--hd-accent)]"
          >
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            <span>الرئيسية</span>
          </Link>
          <ThemeToggle />
        </header>

        <main className="flex flex-1 items-center justify-center py-8">
          <SignupForm />
        </main>

        <div className="h-4" aria-hidden="true" />
      </div>

      {/* Left Half (in RTL): Attendance Icon Pattern Showcase */}
      <LoginSplitArtwork />
    </div>
  );
}
