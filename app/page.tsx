import Link from "next/link";
import { ThemeToggle } from "@/components/theme-toggle";
import { HadarniBrandMark } from "@/components/ui/hadarni-brand-mark";
import { NavLinkStatusIndicator } from "@/components/ui/loading";

export default function Home() {
  return (
    <main className="min-h-screen flex flex-col items-center justify-center p-4 relative">
      <div className="absolute top-6 left-6">
        <ThemeToggle />
      </div>
      
      <div className="text-center space-y-6 max-w-2xl mx-auto flex flex-col items-center">
        <HadarniBrandMark size={156} priority className="mb-1" />
        <h1 className="sr-only">حضّرني</h1>
        
        <p className="text-lg sm:text-2xl leading-[1.7] text-[var(--hd-ink-muted)]">
          نظام متكامل لإدارة حضور وانصراف الطلاب الذكي.
          <br />
          دقة، سرعة، وموثوقية في كل محاضرة.
        </p>
        
        <div className="flex flex-col sm:flex-row items-center justify-center gap-3.5 pt-6 w-full sm:w-auto">
          <Link 
            href="/login" 
            className="hd-btn-primary inline-flex items-center justify-center gap-2 w-full sm:w-auto min-h-[48px] rounded-[10px] px-9 py-3 text-base font-bold"
          >
            <span>تسجيل الدخول</span>
            <NavLinkStatusIndicator />
          </Link>
          <Link 
            href="/signup" 
            className="inline-flex items-center justify-center gap-2 w-full sm:w-auto min-h-[48px] rounded-[10px] border border-[var(--hd-border)] bg-[var(--hd-surface)] text-[var(--hd-ink)] px-9 py-3 text-base font-bold hover:bg-[var(--hd-surface-subtle)] transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--hd-accent)]"
          >
            <span>إنشاء حساب جديد</span>
            <NavLinkStatusIndicator />
          </Link>
        </div>
      </div>
    </main>
  );
}
