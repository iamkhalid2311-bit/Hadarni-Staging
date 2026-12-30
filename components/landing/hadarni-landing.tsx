"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { QrCode, ShieldCheck, FileSpreadsheet, Smartphone, Fingerprint, CheckCircle2, AlertTriangle, Clock, FileWarning, Play, ScanLine, BarChart3 } from "lucide-react";
import { ThemeToggle } from "@/components/theme-toggle";
import { HadarniBrandMark } from "@/components/ui/hadarni-brand-mark";
import { NavLinkStatusIndicator } from "@/components/ui/loading";

type AudienceTab = "lecturers" | "students";

const LECTURER_FEATURES = [
  {
    num: "01",
    icon: QrCode,
    title: "جلسات QR دوّارة ورمز سريع",
    desc: "أنشئ جلسات حضور فورية برمز QR متجدد تلقائياً ورمز تحقق سريع (TOTP) يمنع مشاركة الروابط أو التصوير.",
  },
  {
    num: "02",
    icon: ShieldCheck,
    title: "حماية متعددة الطبقات",
    desc: "ربط بصمة الجهاز (WebAuthn/Passkeys)، كشف التكرار، وسجل تنبيهات أمنية لحظي لحماية كل محاضرة.",
  },
  {
    num: "03",
    icon: FileSpreadsheet,
    title: "إدارة وتصدير فوري",
    desc: "محضر حضور لحظي، تسجيل يدوي موثق، وإدارة كاملة للطلاب والمقررات مع تصدير Excel بضغطة زر.",
  },
];

const STUDENT_FEATURES = [
  {
    num: "01",
    icon: Smartphone,
    title: "مسح سريع بدون تعقيد",
    desc: "امسح رمز الـ QR من شاشة القاعة وأدخل كودك الجامعي لإتمام التحضير في ثوانٍ معدودة.",
  },
  {
    num: "02",
    icon: Fingerprint,
    title: "توثيق آمن بجهازك",
    desc: "ربط جهازك الشخصي لمرة واحدة لحماية هويتك ومنع أي انتحال أو تسجيل بالإنابة.",
  },
  {
    num: "03",
    icon: CheckCircle2,
    title: "تأكيد فوري وموثوق",
    desc: "احصل على تأكيد لحظي لحضورك في الجلسة مع حماية كاملة لبياناتك وسجلك الأكاديمي.",
  },
];

const CHALLENGES = [
  {
    num: "01",
    icon: AlertTriangle,
    title: "التحضير بالإنابة وتصوير الروابط",
    desc: "مشاركة روابط الحضور أو تصوير الشاشة يسمح بتسجيل طلاب غير متواجدين فعلياً في القاعة.",
    solution: "رمز QR متجدد + TOTP لحظي + بصمة الجهاز",
  },
  {
    num: "02",
    icon: Clock,
    title: "إضاعة وقت المحاضرة",
    desc: "تدوير الكشوف الورقية أو النداء بالأسماء يستهلك دقائق ثمينة من وقت الشرح ويعطّل التركيز.",
    solution: "تحضير عشرات الطلاب في ثوانٍ بمسح واحد",
  },
  {
    num: "03",
    icon: FileWarning,
    title: "أخطاء الرصد اليدوي",
    desc: "نقل الأسماء يدوياً إلى ملفات Excel يعرض السجلات للأخطاء البشرية وصعوبة المراجعة لاحقاً.",
    solution: "توثيق رقمي فوري وتصدير Excel بضغطة زر",
  },
];

const HOW_IT_WORKS = [
  {
    num: "01",
    icon: Play,
    title: "افتح الجلسة واعرض الرمز",
    desc: "يختار المحاضر المادة ويبدأ الجلسة ليظهر رمز QR المتجدد ورمز التحقق السريع على شاشة القاعة.",
  },
  {
    num: "02",
    icon: ScanLine,
    title: "يمسح الطالب الرمز ويوثّق جهازه",
    desc: "يمسح الطالب الرمز بهاتفه، يدخل كوده الجامعي، ويؤكد هويته عبر بصمة جهازه المربوطة.",
  },
  {
    num: "03",
    icon: BarChart3,
    title: "راقب المحضر وصدّر النتائج",
    desc: "يظهر الحضور لحظياً في لوحة المحاضر مع تنبيهات الأمان وإمكانية التصدير المباشر لملف Excel.",
  },
];

function RevealSection({
  id,
  ariaLabel,
  className = "",
  children,
}: {
  id?: string;
  ariaLabel?: string;
  className?: string;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLElement | null>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { threshold: 0.14 }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return (
    <section
      ref={ref}
      id={id}
      aria-label={ariaLabel}
      className={`min-h-[85vh] w-full flex flex-col justify-center py-24 sm:py-32 scroll-mt-16 transition-all duration-700 ease-out ${
        visible ? "opacity-100 translate-y-0" : "opacity-0 translate-y-8"
      } ${className}`}
    >
      {children}
    </section>
  );
}

export function HadarniLanding() {
  const [audience, setAudience] = useState<AudienceTab>("lecturers");
  const [openChallenge, setOpenChallenge] = useState<string>("01");
  const [activeNav, setActiveNav] = useState<string>("what-is-hadarni");
  const [highlightedSection, setHighlightedSection] = useState<string>("");
  const features = audience === "lecturers" ? LECTURER_FEATURES : STUDENT_FEATURES;

  const navigateToSection = (e: React.MouseEvent<HTMLAnchorElement>, sectionId: string) => {
    e.preventDefault();
    setActiveNav(sectionId);
    const target = document.getElementById(sectionId);
    if (target) {
      target.scrollIntoView({ behavior: "smooth", block: "start" });
      setHighlightedSection(sectionId);
      window.setTimeout(() => {
        setHighlightedSection((prev) => (prev === sectionId ? "" : prev));
      }, 950);
    }
  };

  return (
    <div
      dir="rtl"
      className="relative min-h-screen flex flex-col overflow-x-hidden bg-[#f6f6f6] text-[#111315] dark:bg-[#050506] dark:text-[#fcfcfc] transition-colors"
    >
      {/* Top Radial Glow Orb (Classioedu style) */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute top-[-180px] left-1/2 -translate-x-1/2 h-[520px] w-[780px] rounded-full bg-[#2a85ff]/[0.08] dark:bg-[#2a85ff]/[0.12] blur-[120px] transition-colors duration-500"
      />
      {/* Floating Pill Navbar (Class-io style) */}
      <header className="sticky top-4 z-40 w-full px-4 sm:px-6 lg:px-8">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-3 rounded-full border border-black/10 dark:border-white/10 bg-white/90 dark:bg-[#0d0e10]/90 px-4 py-2 backdrop-blur-md shadow-xs">
          <div className="flex items-center gap-2.5">
            <Link href="/" className="inline-flex items-center gap-2">
              <HadarniBrandMark size={30} priority />
            </Link>
            <span className="hidden sm:inline-flex items-center rounded-full border border-black/10 dark:border-white/10 bg-black/[0.03] dark:bg-white/[0.04] px-2.5 py-0.5 font-mono text-[11px] font-semibold text-[#5c626a] dark:text-[#9ca3af]">
              v2.0
            </span>
          </div>

          <nav aria-label="التنقل الرئيسي" className="hidden md:flex items-center gap-2 text-xs font-semibold text-[#5c626a] dark:text-[#9ca3af]">
            <a
              href="#what-is-hadarni"
              onClick={(e) => navigateToSection(e, "what-is-hadarni")}
              className={`rounded-full px-3.5 py-1.5 transition-all duration-200 ${
                activeNav === "what-is-hadarni"
                  ? "bg-black/5 dark:bg-white/10 text-[#111315] dark:text-white"
                  : "hover:text-[#111315] dark:hover:text-white"
              }`}
            >
              عن حضّرني
            </a>
            <a
              href="#challenges"
              onClick={(e) => navigateToSection(e, "challenges")}
              className={`rounded-full px-3.5 py-1.5 transition-all duration-200 ${
                activeNav === "challenges"
                  ? "bg-black/5 dark:bg-white/10 text-[#111315] dark:text-white"
                  : "hover:text-[#111315] dark:hover:text-white"
              }`}
            >
              التحديات
            </a>
            <a
              href="#how-it-works"
              onClick={(e) => navigateToSection(e, "how-it-works")}
              className={`rounded-full px-3.5 py-1.5 transition-all duration-200 ${
                activeNav === "how-it-works"
                  ? "bg-black/5 dark:bg-white/10 text-[#111315] dark:text-white"
                  : "hover:text-[#111315] dark:hover:text-white"
              }`}
            >
              كيف يعمل
            </a>
            <Link
              href="/signup"
              className="rounded-full px-3.5 py-1.5 hover:text-[#111315] dark:hover:text-white transition-all duration-200"
            >
              إنشاء حساب
            </Link>
          </nav>

          <div className="flex items-center gap-2">
            <ThemeToggle />
            <Link
              href="/login"
              className="inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-full bg-[#111315] text-[#fcfcfc] hover:bg-[#111315]/90 dark:bg-[#fcfcfc] dark:text-[#050506] dark:hover:bg-[#fcfcfc]/90 px-5 text-xs font-bold transition"
            >
              <span>ابدأ الآن</span>
              <NavLinkStatusIndicator />
            </Link>
          </div>
        </div>
      </header>

      {/* Main Hero / What is Hadarni? */}
      <main className="mx-auto flex flex-1 w-full max-w-5xl flex-col px-4 sm:px-6 lg:px-8">
        <div
          id="what-is-hadarni"
          className={`min-h-[85vh] w-full flex flex-col items-center justify-center py-16 sm:py-24 scroll-mt-24 rounded-3xl transition-all duration-500 ${
            highlightedSection === "what-is-hadarni"
              ? "ring-1 ring-[#2a85ff]/35 shadow-[0_0_60px_-15px_rgba(42,133,255,0.22)]"
              : ""
          }`}
        >
        <div className="flex flex-col items-center text-center max-w-2xl mx-auto space-y-4">
          <span className="text-[11px] font-bold tracking-[0.2em] uppercase text-[#6b7280] dark:text-[#9ca3af]">
            ماذا نقدّم
          </span>

          <h1 className="text-3xl sm:text-5xl font-heading font-extrabold tracking-tight leading-[1.15]">
            ما هو حضّرني؟
          </h1>

          <p className="text-sm sm:text-base leading-[1.75] text-[#5c626a] dark:text-[#9ca3af]">
            حضّرني هو نظام حضور ذكي للجامعات والكليات. يعتمد على رموز QR الدوّارة،
            رمز التحقق السريع، وبصمة الجهاز لتبسيط التحضير وضمان الدقة وحماية البيانات،
            مستبدلاً الطرق الورقية التقليدية بحلٍ فوري وآمن.
          </p>

          {/* Audience Pill Switcher */}
          <div
            role="tablist"
            aria-label="الفئة المستهدفة"
            className="mt-4 inline-flex items-center rounded-full border border-black/10 dark:border-white/10 bg-black/[0.04] dark:bg-white/[0.04] p-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={audience === "lecturers"}
              onClick={() => setAudience("lecturers")}
              className={`min-h-[38px] rounded-full px-6 text-xs font-bold transition ${
                audience === "lecturers"
                  ? "bg-[#111315] text-[#fcfcfc] dark:bg-[#fcfcfc] dark:text-[#050506] shadow-xs"
                  : "text-[#5c626a] dark:text-[#9ca3af] hover:text-[#111315] dark:hover:text-white"
              }`}
            >
              للمحاضرين
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={audience === "students"}
              onClick={() => setAudience("students")}
              className={`min-h-[38px] rounded-full px-6 text-xs font-bold transition ${
                audience === "students"
                  ? "bg-[#111315] text-[#fcfcfc] dark:bg-[#fcfcfc] dark:text-[#050506] shadow-xs"
                  : "text-[#5c626a] dark:text-[#9ca3af] hover:text-[#111315] dark:hover:text-white"
              }`}
            >
              للطلاب
            </button>
          </div>
        </div>

        {/* 3-Column Minimalist Feature Grid */}
        <section
          aria-label="مميزات حضّرني"
          className="mt-14 w-full grid grid-cols-1 md:grid-cols-3 gap-8 lg:gap-10"
        >
          {features.map((item) => {
            const Icon = item.icon;
            return (
              <div
                key={item.num}
                className="border-t border-black/10 dark:border-white/10 pt-6 space-y-4 text-start"
              >
                <div className="flex items-center justify-between">
                  <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-black/10 dark:border-white/10 bg-black/[0.03] dark:bg-white/[0.04] text-[#111315] dark:text-[#fcfcfc]">
                    <Icon className="h-4 w-4" aria-hidden="true" />
                  </div>
                  <span className="font-mono text-xs font-semibold text-[#6b7280] dark:text-[#6b7280]">
                    {item.num}
                  </span>
                </div>

                <h2 className="text-base sm:text-lg font-extrabold tracking-tight">
                  {item.title}
                </h2>

                <p className="text-xs sm:text-sm leading-[1.7] text-[#5c626a] dark:text-[#9ca3af]">
                  {item.desc}
                </p>
              </div>
            );
          })}
        </section>
        </div>

        {/* Challenges Section */}
        <RevealSection
          id="challenges"
          ariaLabel="التحديات التي نحلها"
          className={`rounded-3xl ${
            highlightedSection === "challenges"
              ? "ring-1 ring-[#2a85ff]/35 shadow-[0_0_60px_-15px_rgba(42,133,255,0.22)]"
              : ""
          }`}
        >
          <div className="flex flex-col items-center text-center max-w-2xl mx-auto space-y-3">
            <span className="text-[11px] font-bold tracking-[0.2em] uppercase text-[#6b7280] dark:text-[#9ca3af]">
              التحديات
            </span>
            <h2 className="text-2xl sm:text-4xl font-heading font-extrabold tracking-tight leading-[1.2]">
              لماذا تفشل الطرق التقليدية؟
            </h2>
            <p className="text-sm sm:text-base leading-[1.7] text-[#5c626a] dark:text-[#9ca3af]">
              رصدنا أبرز المشكلات اليومية في قاعات المحاضرات وبنينا حلاً تقنياً يعالجها من الجذور.
            </p>
          </div>

          <div className="mt-12 grid grid-cols-1 md:grid-cols-3 gap-6 lg:gap-8">
            {CHALLENGES.map((item) => {
              const Icon = item.icon;
              const isOpen = openChallenge === item.num;
              return (
                <button
                  key={item.num}
                  type="button"
                  onClick={() => setOpenChallenge(isOpen ? "" : item.num)}
                  className="group rounded-2xl border border-black/10 dark:border-white/10 bg-white/70 dark:bg-white/[0.02] p-6 space-y-4 text-start transition-all duration-300 hover:border-black/25 dark:hover:border-white/25 hover:-translate-y-0.5"
                >
                  <div className="flex items-center justify-between">
                    <div className="flex h-10 w-10 items-center justify-center rounded-full border border-black/10 dark:border-white/10 bg-black/[0.03] dark:bg-white/[0.04] transition-all duration-300 group-hover:scale-105 group-hover:border-[#2a85ff]/50">
                      <Icon className="h-4 w-4 transition-colors duration-300 group-hover:text-[#2a85ff]" aria-hidden="true" />
                    </div>
                    <span className="font-mono text-xs font-semibold text-[#6b7280] transition-colors duration-300 group-hover:text-[#111315] dark:group-hover:text-white/70">
                      {item.num}
                    </span>
                  </div>
                  <h3 className="text-base sm:text-lg font-extrabold tracking-tight transition-colors duration-300 group-hover:text-[#2a85ff]">
                    {item.title}
                  </h3>
                  <div
                    className={`grid transition-all duration-300 md:grid-rows-[1fr] md:opacity-100 ${
                      isOpen ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0"
                    }`}
                  >
                    <div className="overflow-hidden space-y-3">
                      <p className="text-xs sm:text-sm leading-[1.7] text-[#5c626a] dark:text-[#9ca3af]">
                        {item.desc}
                      </p>
                      <div className="pt-2 border-t border-black/5 dark:border-white/5 text-xs font-bold text-[#2a85ff]">
                        {item.solution}
                      </div>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </RevealSection>

        {/* How It Works Section */}
        <RevealSection
          id="how-it-works"
          ariaLabel="كيف يعمل حضّرني"
          className={`rounded-3xl ${
            highlightedSection === "how-it-works"
              ? "ring-1 ring-[#2a85ff]/35 shadow-[0_0_60px_-15px_rgba(42,133,255,0.22)]"
              : ""
          }`}
        >
          <div className="flex flex-col items-center text-center max-w-2xl mx-auto space-y-3">
            <span className="text-[11px] font-bold tracking-[0.2em] uppercase text-[#6b7280] dark:text-[#9ca3af]">
              كيف يعمل
            </span>
            <h2 className="text-2xl sm:text-4xl font-heading font-extrabold tracking-tight leading-[1.2]">
              ثلاث خطوات من القاعة إلى التقرير
            </h2>
            <p className="text-sm sm:text-base leading-[1.7] text-[#5c626a] dark:text-[#9ca3af]">
              تدفق بسيط ومصمم للعمل فوراً بدون تعقيد أو أجهزة إضافية.
            </p>
          </div>

          <div className="mt-12 grid grid-cols-1 md:grid-cols-3 gap-8 lg:gap-10">
            {HOW_IT_WORKS.map((step) => {
              const Icon = step.icon;
              return (
                <div
                  key={step.num}
                  className="group border-t border-black/10 dark:border-white/10 pt-6 space-y-4 text-start transition-colors duration-300 hover:border-[#2a85ff]/50"
                >
                  <div className="flex items-center justify-between">
                    <div className="flex h-12 w-12 items-center justify-center rounded-full border border-black/10 dark:border-white/10 bg-black/[0.03] dark:bg-white/[0.04] transition-all duration-300 group-hover:scale-105 group-hover:border-[#2a85ff]/50">
                      <Icon className="h-5 w-5 text-[#2a85ff]" aria-hidden="true" />
                    </div>
                    <span className="font-mono text-xs font-semibold text-[#6b7280] transition-colors duration-300 group-hover:text-[#2a85ff]">
                      {step.num}
                    </span>
                  </div>
                  <h3 className="text-base sm:text-lg font-extrabold tracking-tight">
                    {step.title}
                  </h3>
                  <p className="text-xs sm:text-sm leading-[1.7] text-[#5c626a] dark:text-[#9ca3af]">
                    {step.desc}
                  </p>
                </div>
              );
            })}
          </div>
        </RevealSection>
      </main>

      {/* Minimalist Footer */}
      <footer className="mt-20 border-t border-black/10 dark:border-white/10 py-8 px-4 sm:px-6 lg:px-8">
        <div className="mx-auto flex max-w-5xl flex-col sm:flex-row items-center justify-between gap-4 text-xs text-[#5c626a] dark:text-[#9ca3af]">
          <div className="flex items-center gap-3">
            <HadarniBrandMark size={28} />
            <span>• منصة الحضور الأكاديمي الذكي</span>
          </div>
          <div className="flex items-center gap-5 font-semibold">
            <Link href="/login" className="hover:text-[#111315] dark:hover:text-white transition">
              تسجيل الدخول
            </Link>
            <Link href="/signup" className="hover:text-[#111315] dark:hover:text-white transition">
              إنشاء حساب
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
