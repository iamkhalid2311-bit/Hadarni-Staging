"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { QrCode, ArrowLeft, ShieldCheck } from "lucide-react";
import { parseStudentSessionTarget, ROUTES } from "@/lib/routes";
import { ThemeToggle } from "@/components/theme-toggle";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { LoadingSpinner, NavLinkStatusIndicator } from "@/components/ui/loading";

export function StudentPortalClient() {
  const router = useRouter();
  const [sessionInput, setSessionInput] = useState("");
  const [errorMsg, setErrorMsg] = useState("");
  const [navigating, setNavigating] = useState(false);

  const handleOpenAttendance = (e: React.FormEvent) => {
    e.preventDefault();
    if (navigating) return;
    setErrorMsg("");

    const destination = parseStudentSessionTarget(sessionInput);
    if (!destination) {
      setErrorMsg("يرجى لصق رابط الحضور الصحيح أو إدخال معرف الجلسة الصالح.");
      return;
    }

    setNavigating(true);
    router.push(destination);
  };

  return (
    <main className="min-h-screen flex flex-col items-center justify-center px-4 py-10 relative">
      <div className="absolute top-6 left-6">
        <ThemeToggle />
      </div>

      <div className="w-full max-w-lg space-y-6">
        <div className="text-center space-y-3">
          <div className="mx-auto inline-flex h-14 w-14 items-center justify-center rounded-2xl bg-blue-600/10 text-blue-600 dark:text-blue-400">
            <QrCode className="h-7 w-7" />
          </div>
          <h1 className="text-3xl sm:text-4xl font-heading font-extrabold tracking-tight text-blue-600 dark:text-blue-400">
            حضّرني | بوابة الطالب
          </h1>
          <p className="text-sm sm:text-base opacity-75">
            امسح رمز QR المعروض في القاعة بكاميرا هاتفك للدخول مباشرة إلى صفحة تسجيل الحضور، أو الصق رابط الجلسة أدناه.
          </p>
        </div>

        <section className="glass-panel rounded-3xl p-6 sm:p-8 space-y-5">
          <form onSubmit={handleOpenAttendance} className="space-y-4">
            <div className="space-y-2">
              <label htmlFor="student-session-input" className="block text-sm font-bold">
                رابط الحضور أو معرف الجلسة
              </label>
              <Input
                id="student-session-input"
                type="text"
                dir="ltr"
                value={sessionInput}
                onChange={(e) => {
                  setSessionInput(e.target.value);
                  if (errorMsg) setErrorMsg("");
                }}
                placeholder="/attend/30000000-0000-4000-8000-000000000001?qt=..."
                className="font-mono text-sm"
              />
            </div>

            {errorMsg && (
              <p role="alert" className="text-xs sm:text-sm font-bold text-red-600 dark:text-red-400">
                {errorMsg}
              </p>
            )}

            <Button
              type="submit"
              disabled={navigating}
              aria-busy={navigating}
              className="w-full inline-flex items-center justify-center gap-2 font-bold"
            >
              {navigating ? <LoadingSpinner size="sm" /> : <ArrowLeft className="h-4 w-4" />}
              <span>{navigating ? "جاري الانتقال..." : "الانتقال إلى تسجيل الحضور"}</span>
            </Button>
          </form>

          <div className="rounded-2xl border border-blue-500/20 bg-blue-500/5 p-4 text-xs sm:text-sm space-y-1.5">
            <div className="flex items-center gap-2 font-bold text-blue-700 dark:text-blue-300">
              <ShieldCheck className="h-4 w-4 shrink-0" />
              <span>لا يتطلب حساب بريد إلكتروني للطالب</span>
            </div>
            <p className="opacity-75 leading-relaxed">
              يتم التحقق عبر رمز الجلسة (QR) ورمز التحقق السريع (TOTP) وبصمة الجهاز الخاصة بك داخل المحاضرة.
            </p>
          </div>
        </section>

        <div className="text-center">
          <Link
            href={ROUTES.home}
            className="inline-flex items-center gap-1.5 text-sm font-bold opacity-75 hover:opacity-100 hover:underline"
          >
            <span>العودة إلى الصفحة الرئيسية</span>
            <NavLinkStatusIndicator />
          </Link>
        </div>
      </div>
    </main>
  );
}
