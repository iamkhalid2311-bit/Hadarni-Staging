"use client";

import React, { useState } from "react";
import Link from "next/link";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowLeft,
  BarChart3,
  BookOpen,
  CheckCircle2,
  KeyRound,
  QrCode,
  ShieldAlert,
  ShieldCheck,
  Users,
} from "lucide-react";
import { useTerminology } from "@/components/terminology-provider";
import { InstructorShellChrome } from "@/components/admin/instructor-shell-chrome";
import { ROUTES } from "@/lib/routes";
import styles from "@/app/instructor/instructor-overview.module.css";

const EASE_SMOOTH = [0.22, 1, 0.36, 1] as const;

export interface OverviewCourseItem {
  id: string;
  title: string;
  code: string;
  archived: boolean;
}

export interface OverviewStudentItem {
  id: string;
  name: string;
  studentCode: string;
}

export interface OverviewDayBar {
  label: string;
  count: number;
}

export interface InstructorOverviewClientProps {
  name: string;
  email: string;
  activeCoursesCount: number;
  studentsCount: number;
  activeSessionsCount: number;
  unreviewedHighCount: number | null;
  unreviewedHighCountError?: boolean;
  pendingRecoveriesCount: number;
  recentCourses?: OverviewCourseItem[];
  recentStudents?: OverviewStudentItem[];
  weeklyBars?: OverviewDayBar[];
  emailJustConfirmed: boolean;
  logoutForm: React.ReactNode;
}

const THUMB_PALETTES = [
  { bg: "linear-gradient(135deg, #a7f3d0 0%, #34d399 100%)", fg: "#064e3b" },
  { bg: "linear-gradient(135deg, #fdba74 0%, #f97316 100%)", fg: "#431407" },
  { bg: "linear-gradient(135deg, #bfdbfe 0%, #3b82f6 100%)", fg: "#1e3a8a" },
  { bg: "linear-gradient(135deg, #fde68a 0%, #f59e0b 100%)", fg: "#451a03" },
  { bg: "linear-gradient(135deg, #f9a8d4 0%, #6366f1 100%)", fg: "#1e1b4b" },
];

const AVATAR_PALETTES = [
  { bg: "#fde68a", fg: "#78350f" },
  { bg: "#bfdbfe", fg: "#1e3a8a" },
  { bg: "#fbcfe8", fg: "#831843" },
  { bg: "#bbf7d0", fg: "#14532d" },
  { bg: "#ddd6fe", fg: "#4c1d95" },
];

export function InstructorOverviewClient({
  name,
  email,
  activeCoursesCount,
  studentsCount,
  activeSessionsCount,
  unreviewedHighCount,
  unreviewedHighCountError = false,
  pendingRecoveriesCount,
  recentCourses = [],
  recentStudents = [],
  weeklyBars = [],
  emailJustConfirmed,
  logoutForm,
}: InstructorOverviewClientProps) {
  const scopeKey = email ? `account:${email.trim().toLowerCase()}` : "account:anon";
  const { terms } = useTerminology(scopeKey);
  const [bannerDismissed, setBannerDismissed] = useState(false);
  const [activeMetric, setActiveMetric] = useState<"courses" | "students">("courses");
  const [activeBarIdx, setActiveBarIdx] = useState<number>(() => {
    if (weeklyBars.length === 0) return 3;
    let bestIdx = weeklyBars.length - 1;
    let bestVal = -1;
    weeklyBars.forEach((b, i) => {
      if (b.count >= bestVal) {
        bestVal = b.count;
        bestIdx = i;
      }
    });
    return bestIdx;
  });
  const [activeCourseId, setActiveCourseId] = useState<string>(
    recentCourses[0]?.id ?? ""
  );

  const displayName = name || terms.defaultDisplayName;
  const hasHighCountError = unreviewedHighCountError || unreviewedHighCount === null;
  const safeHighCount = hasHighCountError ? 0 : unreviewedHighCount;
  const attentionTotal = hasHighCountError ? null : safeHighCount + pendingRecoveriesCount;
  const recoveryHref = `${ROUTES.instructorSecurity}?tab=recovery`;

  const barsToRender: OverviewDayBar[] =
    weeklyBars.length === 7
      ? weeklyBars
      : [
          { label: "السبت", count: 0 },
          { label: "الأحد", count: 0 },
          { label: "الإثنين", count: 0 },
          { label: "الثلاثاء", count: 0 },
          { label: "الأربعاء", count: 0 },
          { label: "الخميس", count: 0 },
          { label: "الجمعة", count: 0 },
        ];

  const maxSessionsInWeek = Math.max(1, ...barsToRender.map((b) => b.count));
  const totalSessionsInWeek = barsToRender.reduce((acc, b) => acc + b.count, 0);

  return (
    <InstructorShellChrome
      name={name}
      email={email}
      logoutForm={logoutForm}
      securityBadgeCount={hasHighCountError ? null : attentionTotal}
      securityBadgeTone={safeHighCount > 0 ? "red" : "amber"}
    >
      {/* Core 2.0 Top Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 mb-5">
        <div>
          <h1
            className="tracking-tight"
            style={{ fontSize: "27px", fontWeight: 700, color: "var(--hd-ink)" }}
          >
            {terms.dashboard.greetingPrefix}، {displayName}
          </h1>
          <p className="text-[13px] mt-0.5" style={{ color: "var(--hd-ink-2)" }}>
            {terms.dashboard.subtitle}
          </p>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          <span
            className="inline-flex items-center gap-2 rounded-full px-3.5 h-10 text-[12px] font-semibold"
            style={{
              backgroundColor: "var(--hd-surface)",
              border: "1px solid var(--hd-hairline)",
              color: activeSessionsCount > 0 ? "#16a34a" : "var(--hd-ink-2)",
            }}
          >
            <span
              className="w-2 h-2 rounded-full"
              style={{
                backgroundColor: activeSessionsCount > 0 ? "#22c55e" : "var(--hd-ink-3)",
              }}
              aria-hidden="true"
            />
            <span className={styles.tabular}>
              {activeSessionsCount > 0
                ? `${activeSessionsCount} جلسة نشطة الآن`
                : "لا توجد جلسة نشطة"}
            </span>
          </span>

          <Link href={ROUTES.instructorAttendance} className={styles.coreCtaPill}>
            <QrCode className="w-4 h-4" aria-hidden="true" />
            <span>
              {activeSessionsCount > 0 ? "إدارة الجلسة النشطة" : "الجلسات والحضور"}
            </span>
          </Link>
        </div>
      </div>

      <AnimatePresence>
        {emailJustConfirmed && !bannerDismissed && (
          <motion.div
            role="status"
            className={`${styles.confirmBanner} mb-5`}
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.16, ease: EASE_SMOOTH }}
          >
            <span style={{ display: "inline-flex", alignItems: "center", gap: "8px" }}>
              <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>تم تأكيد بريدك الإلكتروني وتفعيل حساب المحاضر بنجاح.</span>
            </span>
            <button
              type="button"
              onClick={() => setBannerDismissed(true)}
              className={styles.bannerDismissBtn}
            >
              إخفاء
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Core 2.0 Asymmetric Two-Column Bento Grid */}
      <div className="grid grid-cols-1 xl:grid-cols-[1.65fr_1fr] gap-5 items-start">
        {/* Left/Main Column */}
        <div className="flex flex-col gap-5">
          {/* Card 1: Overview Split Switch + Recent Students Strip */}
          <section className={styles.bentoCard} aria-label="نظرة عامة">
            <div className="flex items-center justify-between gap-3 mb-4">
              <h2 className="text-[16px] font-semibold" style={{ color: "var(--hd-ink)" }}>
                نظرة عامة
              </h2>
              <Link
                href={ROUTES.instructorAnalytics}
                className="inline-flex items-center gap-1.5 rounded-full px-3.5 h-8 text-[12px] font-medium"
                style={{
                  border: "1px solid var(--hd-hairline-strong)",
                  color: "var(--hd-ink-2)",
                  backgroundColor: "var(--hd-surface-elevated)",
                }}
              >
                <BarChart3 className="w-3.5 h-3.5" aria-hidden="true" />
                <span>التقارير التفصيلية</span>
              </Link>
            </div>

            <div className={styles.overviewSwitchBox}>
              <button
                type="button"
                onClick={() => setActiveMetric("courses")}
                className={`${styles.metricTile} ${
                  activeMetric === "courses" ? styles.metricTileActive : ""
                }`}
              >
                <div
                  className="inline-flex items-center gap-1.5 text-[12.5px] font-medium mb-2"
                  style={{ color: "var(--hd-ink-2)" }}
                >
                  <BookOpen className="w-4 h-4" aria-hidden="true" />
                  <span>المواد الدراسية النشطة</span>
                </div>
                <div className="flex items-center gap-3 flex-wrap">
                  <span
                    className={styles.tabular}
                    style={{
                      fontSize: "38px",
                      fontWeight: 700,
                      letterSpacing: "-0.03em",
                      lineHeight: 1.05,
                    }}
                  >
                    {activeCoursesCount}
                  </span>
                  <span
                    className="inline-flex items-center px-2 py-0.5 rounded-md text-[11.5px] font-semibold"
                    style={{
                      backgroundColor: "rgba(34, 197, 94, 0.12)",
                      color: "#16a34a",
                    }}
                  >
                    مقررات مفعّلة
                  </span>
                </div>
              </button>

              <button
                type="button"
                onClick={() => setActiveMetric("students")}
                className={`${styles.metricTile} ${
                  activeMetric === "students" ? styles.metricTileActive : ""
                }`}
              >
                <div
                  className="inline-flex items-center gap-1.5 text-[12.5px] font-medium mb-2"
                  style={{ color: "var(--hd-ink-2)" }}
                >
                  <Users className="w-4 h-4" aria-hidden="true" />
                  <span>إجمالي الطلاب المسجّلين</span>
                </div>
                <div className="flex items-center gap-3 flex-wrap">
                  <span
                    className={styles.tabular}
                    style={{
                      fontSize: "38px",
                      fontWeight: 700,
                      letterSpacing: "-0.03em",
                      lineHeight: 1.05,
                    }}
                  >
                    {studentsCount}
                  </span>
                  <span
                    className="inline-flex items-center px-2 py-0.5 rounded-md text-[11.5px] font-semibold"
                    style={{
                      backgroundColor: "rgba(37, 99, 235, 0.1)",
                      color: "#2563eb",
                    }}
                  >
                    قيد النشاط
                  </span>
                </div>
              </button>
            </div>

            {/* Bottom Students Avatar Strip */}
            <div className="mt-6">
              <div className="text-[14.5px] font-semibold">
                {studentsCount > 0
                  ? `أحدث الطلاب المسجّلين (${studentsCount} طالب)`
                  : "لا يوجد طلاب مسجّلون بعد"}
              </div>
              <p className="text-[12.5px] mt-0.5" style={{ color: "var(--hd-ink-2)" }}>
                {studentsCount > 0
                  ? "استعرض ملفات الطلاب أو أضف طلاباً جدداً إلى مقرراتك بسهولة."
                  : "انتقل إلى صفحة الطلاب لإضافة أول طالب أو استيراد كشف Excel."}
              </p>

              <div className="mt-5 flex items-center justify-between gap-3 flex-wrap">
                {recentStudents.map((st, idx) => {
                  const palette = AVATAR_PALETTES[idx % AVATAR_PALETTES.length];
                  const initials = st.name.trim().slice(0, 2) || "ط";
                  return (
                    <div
                      key={st.id}
                      className="flex flex-col items-center gap-1.5 min-w-[54px]"
                    >
                      <div
                        className="w-12 h-12 rounded-full flex items-center justify-center text-[13px] font-bold"
                        style={{ backgroundColor: palette.bg, color: palette.fg }}
                      >
                        {initials}
                      </div>
                      <span
                        className="text-[12px] font-medium max-w-[74px] truncate"
                        style={{ color: "var(--hd-ink-2)" }}
                        title={st.name}
                      >
                        {st.name.split(" ")[0]}
                      </span>
                    </div>
                  );
                })}

                <Link
                  href={ROUTES.instructorStudents}
                  className="flex flex-col items-center gap-1.5 min-w-[54px] text-decoration-none"
                >
                  <span
                    className="w-12 h-12 rounded-full flex items-center justify-center transition"
                    style={{
                      backgroundColor: "var(--hd-surface-elevated)",
                      border: "1px solid var(--hd-hairline-strong)",
                      color: "var(--hd-ink)",
                    }}
                  >
                    <ArrowLeft className="w-4 h-4" aria-hidden="true" />
                  </span>
                  <span
                    className="text-[12px] font-medium"
                    style={{ color: "var(--hd-ink-2)" }}
                  >
                    عرض الكل
                  </span>
                </Link>
              </div>
            </div>
          </section>

          {/* Card 2: Weekly Sessions Bar Chart (Core 2.0 glowing green bar + floating tooltip) */}
          <section className={styles.bentoCard} aria-label="نشاط الجلسات الأسبوعي">
            <div className="flex items-center justify-between gap-3 mb-5">
              <h2 className="text-[16px] font-semibold" style={{ color: "var(--hd-ink)" }}>
                نشاط الجلسات
              </h2>
              <span
                className="inline-flex items-center rounded-full px-3.5 h-8 text-[12px] font-medium"
                style={{
                  border: "1px solid var(--hd-hairline-strong)",
                  color: "var(--hd-ink-2)",
                  backgroundColor: "var(--hd-surface-elevated)",
                }}
              >
                آخر 7 أيام
              </span>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-6">
              <div className="pb-2">
                <div
                  className={styles.tabular}
                  style={{
                    fontSize: "40px",
                    fontWeight: 700,
                    letterSpacing: "-0.03em",
                    lineHeight: 1,
                    color: "var(--hd-ink-3)",
                  }}
                >
                  {totalSessionsInWeek}
                </div>
                <div className="text-[12px] mt-2" style={{ color: "var(--hd-ink-2)" }}>
                  إجمالي الجلسات المنعقدة خلال الأسبوع
                </div>
              </div>

              <div className="flex items-end gap-2.5 sm:gap-3.5 h-[190px] pt-8 flex-1 justify-end">
                {barsToRender.map((bar, idx) => {
                  const isActive = idx === activeBarIdx;
                  const heightPct =
                    bar.count === 0
                      ? 22
                      : Math.max(28, Math.round((bar.count / maxSessionsInWeek) * 100));
                  return (
                    <button
                      key={`${bar.label}-${idx}`}
                      type="button"
                      onClick={() => setActiveBarIdx(idx)}
                      onMouseEnter={() => setActiveBarIdx(idx)}
                      className="relative flex flex-col items-center justify-end h-full flex-1 max-w-[44px] cursor-pointer bg-transparent border-0 p-0"
                      aria-label={`${bar.label}: ${bar.count} جلسات`}
                    >
                      {isActive && (
                        <div className="absolute -top-8 flex flex-col items-center gap-1 pointer-events-none">
                          <span
                            className={`${styles.tabular} px-2 py-0.5 rounded-md text-[11px] font-bold shadow-sm whitespace-nowrap`}
                            style={{ backgroundColor: "#1a1d1f", color: "#ffffff" }}
                          >
                            {bar.count} جلسة
                          </span>
                          <span
                            className="w-2.5 h-2.5 rounded-full bg-white border-[2.5px]"
                            style={{ borderColor: "#22c55e" }}
                          />
                        </div>
                      )}

                      <div
                        className="w-full rounded-xl transition-all duration-150"
                        style={{
                          height: `${heightPct}%`,
                          background: isActive
                            ? "linear-gradient(180deg, #4fd18b 0%, rgba(79, 209, 139, 0.2) 100%)"
                            : "linear-gradient(180deg, rgba(148,163,184,0.35) 0%, rgba(148,163,184,0.08) 100%)",
                        }}
                      />

                      <span
                        className="text-[10.5px] mt-2 font-medium"
                        style={{
                          color: isActive ? "var(--hd-ink)" : "var(--hd-ink-3)",
                        }}
                      >
                        {bar.label}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </section>
        </div>

        {/* Right Side Column */}
        <div className="flex flex-col gap-5">
          {/* Card 3: Real Courses List (Popular Products Core 2.0 style) */}
          <section className={styles.bentoCard} aria-label="موادي الدراسية">
            <h2 className="text-[16px] font-semibold mb-3" style={{ color: "var(--hd-ink)" }}>
              موادي الدراسية
            </h2>

            {recentCourses.length === 0 ? (
              <div className="py-6 text-center space-y-3">
                <p className="text-[13px]" style={{ color: "var(--hd-ink-2)" }}>
                  لا توجد مقررات مضافة في حسابك حالياً.
                </p>
                <Link href={ROUTES.instructorCourses} className={styles.coreCtaPill}>
                  إضافة أول مقرر
                </Link>
              </div>
            ) : (
              <div className="flex flex-col gap-1">
                {recentCourses.map((course, idx) => {
                  const thumb = THUMB_PALETTES[idx % THUMB_PALETTES.length];
                  const isActive = course.id === activeCourseId;
                  return (
                    <Link
                      key={course.id}
                      href={`${ROUTES.instructorCourses}/${course.id}`}
                      onMouseEnter={() => setActiveCourseId(course.id)}
                      className="flex items-center justify-between gap-3 px-3 py-2.5 rounded-2xl transition no-underline"
                      style={{
                        backgroundColor: isActive ? "var(--hd-surface-elevated)" : "transparent",
                        border: isActive
                          ? "1px solid var(--hd-hairline)"
                          : "1px solid transparent",
                        boxShadow: isActive
                          ? "0 8px 24px rgba(0, 0, 0, 0.06), 0 1px 3px rgba(0, 0, 0, 0.04)"
                          : "none",
                        color: "inherit",
                      }}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div
                          className="w-11 h-11 rounded-xl flex items-center justify-center text-[11px] font-extrabold shrink-0"
                          style={{ background: thumb.bg, color: thumb.fg }}
                        >
                          {course.code.slice(0, 4)}
                        </div>
                        <div className="min-w-0">
                          <div className="text-[13px] font-semibold truncate">
                            {course.title}
                          </div>
                          <div
                            className="text-[11.5px]"
                            style={{ color: "var(--hd-ink-3)" }}
                          >
                            {course.code}
                          </div>
                        </div>
                      </div>

                      <span
                        className="px-2 py-0.5 rounded-md text-[11px] font-semibold shrink-0"
                        style={
                          course.archived
                            ? {
                                backgroundColor: "rgba(239, 68, 68, 0.1)",
                                color: "#dc2626",
                              }
                            : {
                                backgroundColor: "rgba(34, 197, 94, 0.12)",
                                color: "#16a34a",
                              }
                        }
                      >
                        {course.archived ? "مؤرشف" : "نشط"}
                      </span>
                    </Link>
                  );
                })}
              </div>
            )}

            <Link
              href={ROUTES.instructorCourses}
              className="mt-4 flex items-center justify-center h-10 rounded-full text-[13px] font-semibold no-underline transition"
              style={{
                border: "1px solid var(--hd-hairline-strong)",
                color: "var(--hd-ink)",
                backgroundColor: "var(--hd-surface-elevated)",
              }}
            >
              جميع المواد الدراسية
            </Link>
          </section>

          {/* Card 4: Security & Recovery Attention */}
          <section className={styles.bentoCard} aria-label="الأمان والمراجعة">
            <div className="flex items-center justify-between gap-2 mb-3">
              <h2 className="text-[16px] font-semibold" style={{ color: "var(--hd-ink)" }}>
                الأمان والتنبيهات
              </h2>
              {hasHighCountError ? (
                <span className="text-[11.5px] font-semibold text-amber-600">
                  تعذّر التحقق
                </span>
              ) : attentionTotal && attentionTotal > 0 ? (
                <span
                  className={`${styles.tabular} px-2 py-0.5 rounded-md text-[11.5px] font-bold`}
                  style={{
                    backgroundColor: "rgba(239, 68, 68, 0.1)",
                    color: "#dc2626",
                  }}
                >
                  {attentionTotal} يحتاج مراجعة
                </span>
              ) : (
                <span
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11.5px] font-semibold"
                  style={{
                    backgroundColor: "rgba(34, 197, 94, 0.12)",
                    color: "#16a34a",
                  }}
                >
                  <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>مستقر</span>
                </span>
              )}
            </div>

            <div className="flex flex-col gap-2.5">
              <Link
                href={ROUTES.instructorSecurity}
                className="flex items-center justify-between rounded-xl px-3.5 py-2.5 no-underline transition"
                style={{
                  backgroundColor: "var(--hd-surface-recessed)",
                  color: "inherit",
                }}
              >
                <span className="inline-flex items-center gap-2 text-[12.5px] font-medium">
                  <ShieldAlert className="w-4 h-4 text-red-500" aria-hidden="true" />
                  <span>تنبيهات عالية الخطورة</span>
                </span>
                <span className={`${styles.tabular} text-[13px] font-bold`}>
                  {hasHighCountError ? "—" : safeHighCount}
                </span>
              </Link>

              <Link
                href={recoveryHref}
                className="flex items-center justify-between rounded-xl px-3.5 py-2.5 no-underline transition"
                style={{
                  backgroundColor: "var(--hd-surface-recessed)",
                  color: "inherit",
                }}
              >
                <span className="inline-flex items-center gap-2 text-[12.5px] font-medium">
                  <KeyRound className="w-4 h-4 text-amber-500" aria-hidden="true" />
                  <span>طلبات استعادة البصمة</span>
                </span>
                <span className={`${styles.tabular} text-[13px] font-bold`}>
                  {pendingRecoveriesCount}
                </span>
              </Link>
            </div>
          </section>
        </div>
      </div>
    </InstructorShellChrome>
  );
}
