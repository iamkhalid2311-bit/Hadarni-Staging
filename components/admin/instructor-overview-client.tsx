"use client";

import React, { useEffect, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { AnimatePresence, MotionConfig, motion } from "framer-motion";
import {
  ArrowLeft,
  BarChart3,
  BookOpen,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  KeyRound,
  LayoutDashboard,
  Menu,
  Moon,
  QrCode,
  ShieldAlert,
  ShieldCheck,
  Sun,
  Users,
  X,
} from "lucide-react";
import { useTheme } from "@/components/theme-provider";
import { NavLinkStatusIndicator } from "@/components/ui/loading";
import { ModalDialog, MODAL_MUTED_TEXT_CLASS } from "@/components/ui/modal-dialog";
import { ChangePasswordSection } from "@/components/auth/change-password-section";
import { ROUTES } from "@/lib/routes";
import styles from "@/app/instructor/instructor-overview.module.css";

const subscribeNoop = () => () => {};
const EASE_SMOOTH = [0.22, 1, 0.36, 1] as const;

export interface InstructorOverviewClientProps {
  name: string;
  email: string;
  activeCoursesCount: number;
  studentsCount: number;
  activeSessionsCount: number;
  unreviewedHighCount: number | null;
  unreviewedHighCountError?: boolean;
  pendingRecoveriesCount: number;
  emailJustConfirmed: boolean;
  logoutForm: React.ReactNode;
}

const WORKSPACE_LINKS = [
  {
    href: ROUTES.instructorCourses,
    title: "موادي الدراسية",
    description: "إدارة المواد والأرشيف والطلاب المرتبطين بكل مقرر.",
    group: "core" as const,
    icon: "courses" as const,
  },
  {
    href: ROUTES.instructorStudents,
    title: "الطلاب",
    description: "رفع كشوف Excel وتعديل بيانات الطلاب وحالة القيد.",
    group: "core" as const,
    icon: "students" as const,
  },
  {
    href: ROUTES.instructorAttendance,
    title: "الجلسات والحضور",
    description: "متابعة سجل الجلسات وإدارة الحضور.",
    group: "core" as const,
    icon: "attendance" as const,
  },
  {
    href: ROUTES.instructorSecurity,
    title: "الأمان والتنبيهات",
    description: "مراجعة الأحداث الأمنية عالية الخطورة وطلبات استعادة البصمة.",
    group: "governance" as const,
    icon: "security" as const,
  },
  {
    href: ROUTES.instructorAnalytics,
    title: "التقارير والتحليلات",
    description: "ملخص الحضور ومؤشرات الأداء لكل مادة.",
    group: "governance" as const,
    icon: "analytics" as const,
  },
];

function renderDestIcon(icon: (typeof WORKSPACE_LINKS)[number]["icon"]) {
  switch (icon) {
    case "courses":
      return <BookOpen className="h-4 w-4" aria-hidden="true" />;
    case "students":
      return <Users className="h-4 w-4" aria-hidden="true" />;
    case "attendance":
      return <CalendarClock className="h-4 w-4" aria-hidden="true" />;
    case "security":
      return <ShieldAlert className="h-4 w-4" aria-hidden="true" />;
    case "analytics":
      return <BarChart3 className="h-4 w-4" aria-hidden="true" />;
  }
}

export function InstructorOverviewClient({
  name,
  email,
  activeCoursesCount,
  studentsCount,
  activeSessionsCount,
  unreviewedHighCount,
  unreviewedHighCountError = false,
  pendingRecoveriesCount,
  emailJustConfirmed,
  logoutForm,
}: InstructorOverviewClientProps) {
  const { theme, toggleTheme } = useTheme();
  const mounted = useSyncExternalStore(
    subscribeNoop,
    () => true,
    () => false
  );

  const [accountOpen, setAccountOpen] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [passwordModalOpen, setPasswordModalOpen] = useState(false);
  const [bannerDismissed, setBannerDismissed] = useState(false);
  const accountAreaRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setAccountOpen(false);
        setMobileOpen(false);
        setPasswordModalOpen(false);
      }
    };
    const onPointerDown = (e: PointerEvent) => {
      if (
        accountOpen &&
        accountAreaRef.current &&
        !accountAreaRef.current.contains(e.target as Node)
      ) {
        setAccountOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("pointerdown", onPointerDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("pointerdown", onPointerDown);
    };
  }, [accountOpen]);

  const displayName = name || "دكتور";
  const avatarInitial = displayName.trim().charAt(0) || "م";
  const hasHighCountError = unreviewedHighCountError || unreviewedHighCount === null;
  const safeHighCount = hasHighCountError ? 0 : unreviewedHighCount;
  const attentionTotal = hasHighCountError ? null : safeHighCount + pendingRecoveriesCount;
  const recoveryHref = `${ROUTES.instructorSecurity}?tab=recovery`;

  return (
    <MotionConfig reducedMotion="user">
      <div className={styles.shell}>
        <div className={styles.frame}>
          {/* Tier 2: Floating Glass Sidebar (Desktop >=1024px) */}
          <aside className={styles.sidebarWrap} aria-label="التنقل الرئيسي للوحة المحاضر">
            <div className={styles.sidebarGlass}>
              <div>
                <div className={styles.brandHeader}>
                  <Link
                    href={ROUTES.instructor}
                    className={styles.brandLink}
                    aria-label="العودة إلى لوحة المحاضر"
                  >
                    <span className={styles.brandMonogram} aria-hidden="true">
                      <QrCode className="h-4 w-4" />
                    </span>
                    <span className={styles.brandText}>
                      <span className={styles.brandName}>حضّرني</span>
                      <span className={styles.brandRole}>بوابة المحاضر</span>
                    </span>
                  </Link>
                </div>

                <nav className={styles.sideNav} aria-label="أقسام بوابة المحاضر">
                  <span className={styles.sideNavLabel}>مساحة العمل</span>

                  <Link
                    href={ROUTES.instructor}
                    className={`${styles.sideNavItem} ${styles.sideNavItemActive}`}
                  >
                    <span className={styles.sideNavInner}>
                      <LayoutDashboard className="h-4 w-4" aria-hidden="true" />
                      <span>نظرة عامة</span>
                    </span>
                    <NavLinkStatusIndicator />
                  </Link>

                  {WORKSPACE_LINKS.map((item) => {
                    const showBadge =
                      item.icon === "security" && !hasHighCountError && (attentionTotal ?? 0) > 0;
                    return (
                      <Link
                        key={item.href}
                        href={item.href}
                        className={styles.sideNavItem}
                      >
                        <span className={styles.sideNavInner}>
                          {renderDestIcon(item.icon)}
                          <span>{item.title}</span>
                        </span>
                        <span style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
                          {showBadge && (
                            <span
                              className={`${styles.sideNavCount} ${
                                safeHighCount > 0 ? styles.countRed : styles.countAmber
                              }`}
                              aria-label={`${attentionTotal} عناصر للمتابعة`}
                            >
                              {attentionTotal}
                            </span>
                          )}
                          <NavLinkStatusIndicator />
                        </span>
                      </Link>
                    );
                  })}
                </nav>
              </div>

              <div className={styles.sideFooter} ref={accountAreaRef}>
                <button
                  type="button"
                  onClick={toggleTheme}
                  className={styles.themeToggleBtn}
                  aria-label={
                    mounted && theme === "dark"
                      ? "التبديل إلى الوضع الفاتح"
                      : "التبديل إلى الوضع الداكن"
                  }
                >
                  {mounted && theme === "dark" ? (
                    <>
                      <Sun className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>فاتح</span>
                    </>
                  ) : (
                    <>
                      <Moon className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>داكن</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => setAccountOpen((v) => !v)}
                  aria-expanded={accountOpen}
                  aria-haspopup="menu"
                  className={styles.accountCardBtn}
                >
                  <span className={styles.accountIdentityMini}>
                    <span className={styles.avatar} aria-hidden="true">
                      {avatarInitial}
                    </span>
                    <span className={styles.accountMeta}>
                      <span className={styles.accountNameShort}>{displayName}</span>
                      <span className={`${styles.accountEmailMini} ${styles.bidiLtr}`}>
                        {email}
                      </span>
                    </span>
                  </span>
                  <ChevronDown
                    className={`h-3.5 w-3.5 opacity-70 transition-transform duration-150 ${
                      accountOpen ? "rotate-180" : ""
                    }`}
                    aria-hidden="true"
                  />
                </button>

                <AnimatePresence>
                  {accountOpen && (
                    <motion.div
                      className={styles.accountPopover}
                      role="menu"
                      aria-label="بيانات حساب المحاضر"
                      initial={{ opacity: 0, y: 6, scale: 0.97 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, y: 4, scale: 0.98 }}
                      transition={{ duration: 0.14, ease: EASE_SMOOTH }}
                    >
                      <div className={styles.popoverHeader}>
                        <span className={styles.popoverName}>{displayName}</span>
                        <span className={`${styles.popoverEmail} ${styles.bidiLtr}`}>
                          {email}
                        </span>
                      </div>
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setAccountOpen(false);
                          setPasswordModalOpen(true);
                        }}
                        className="mb-2 inline-flex w-full min-h-[38px] items-center justify-center gap-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 px-3 py-2 text-xs font-bold text-slate-900 dark:text-slate-100 hover:bg-slate-200 dark:hover:bg-slate-700 transition"
                      >
                        <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>تغيير كلمة المرور</span>
                      </button>
                      {logoutForm}
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            </div>
          </aside>

          {/* Tier 2: Mobile Floating Top Bar (<1024px) */}
          <header className={styles.mobileTopBar} aria-label="شريط الجوال">
            <Link
              href={ROUTES.instructor}
              className={styles.brandLink}
              aria-label="العودة إلى الرئيسية"
            >
              <span className={styles.brandMonogram} aria-hidden="true">
                <QrCode className="h-4 w-4" />
              </span>
              <span className={styles.brandText}>
                <span className={styles.brandName}>حضّرني</span>
                <span className={styles.brandRole}>بوابة المحاضر</span>
              </span>
            </Link>

            <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
              <button
                type="button"
                onClick={toggleTheme}
                className={styles.mobileIconBtn}
                aria-label={
                  mounted && theme === "dark"
                    ? "التبديل إلى الوضع الفاتح"
                    : "التبديل إلى الوضع الداكن"
                }
              >
                {mounted && theme === "dark" ? (
                  <Sun className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Moon className="h-4 w-4" aria-hidden="true" />
                )}
              </button>
              <button
                type="button"
                onClick={() => setMobileOpen(true)}
                className={styles.mobileIconBtn}
                aria-label="فتح القائمة"
                aria-expanded={mobileOpen}
              >
                <Menu className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </header>

          {/* Main Content Region (Solid Tier 1 Surfaces) */}
          <main className={styles.contentRegion}>
            <div className={styles.topUtilityBar}>
              <div className={styles.breadcrumbGroup}>
                <span className={styles.breadcrumbRoot}>لوحة المحاضر</span>
                <span className={styles.breadcrumbSep} aria-hidden="true">
                  /
                </span>
                <span style={{ fontSize: "13px", color: "var(--hd-ink-3)" }}>
                  نظرة عامة
                </span>
              </div>

              <span
                className={`${styles.presenceBadge} ${
                  activeSessionsCount > 0 ? styles.presenceBadgeLive : ""
                }`}
              >
                <span
                  className={`${styles.dot} ${activeSessionsCount > 0 ? styles.dotGreen : ""}`}
                  aria-hidden="true"
                />
                {activeSessionsCount > 0 ? (
                  <span className={styles.tabular}>
                    {activeSessionsCount} جلسة نشطة حالياً
                  </span>
                ) : (
                  <span>لا توجد جلسة نشطة</span>
                )}
              </span>
            </div>

            <AnimatePresence>
              {emailJustConfirmed && !bannerDismissed && (
                <motion.div
                  role="status"
                  className={styles.confirmBanner}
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

            <section className={styles.heroTitleBlock} aria-label="هوية المحاضر">
              <h1 className={styles.heroTitle}>مرحباً، {displayName}</h1>
              <p className={styles.heroSubtitle}>
                بوابة المحاضر لإدارة المواد والطلاب وجلسات الحضور ومتابعة الأمان.
              </p>
            </section>

            <motion.div
              initial={{ opacity: 0.96, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.18, ease: EASE_SMOOTH }}
              style={{ display: "flex", flexDirection: "column", gap: "20px" }}
            >
              {/* Band 1: Focal Session Status + Security & Recovery Attention */}
              <section className={styles.primaryGrid} aria-label="حالة الجلسات والمراجعة">
                <div
                  className={`${styles.focalCard} ${
                    activeSessionsCount > 0 ? styles.focalCardActive : ""
                  }`}
                >
                  <div className={styles.focalTop}>
                    <span
                      className={`${styles.focalPill} ${
                        activeSessionsCount > 0 ? styles.focalPillLive : ""
                      }`}
                    >
                      {activeSessionsCount > 0 ? (
                        <>
                          <span className={`${styles.dot} ${styles.dotGreen}`} aria-hidden="true" />
                          <span>جلسة نشطة حالياً</span>
                        </>
                      ) : activeCoursesCount === 0 ? (
                        <span>بداية الإعداد</span>
                      ) : (
                        <span>حالة الجلسات</span>
                      )}
                    </span>
                    <span className={styles.focalMeta}>
                      {activeSessionsCount > 0
                        ? `العدد النشط: ${activeSessionsCount}`
                        : "لا توجد جلسات QR مفتوحة حالياً"}
                    </span>
                  </div>

                  <div>
                    {activeCoursesCount === 0 ? (
                      <>
                        <h2 className={styles.focalHeading}>ابدأ بإضافة أول مقرر دراسي</h2>
                        <p className={styles.focalCopy}>
                          لا توجد مقررات نشطة في حسابك بعد. انتقل إلى صفحة المواد لإضافة مقرر جديد
                          واستيراد كشوف الطلاب.
                        </p>
                      </>
                    ) : activeSessionsCount > 0 ? (
                      <>
                        <h2 className={styles.focalHeading}>
                          توجد {activeSessionsCount} جلسة حضور نشطة حالياً
                        </h2>
                        <p className={styles.focalCopy}>
                          انتقل إلى صفحة الجلسات والحضور لمتابعة الجلسة الجارية وإدارة تسجيل الطلاب.
                        </p>
                      </>
                    ) : (
                      <>
                        <h2 className={styles.focalHeading}>لا توجد جلسة نشطة في هذه اللحظة</h2>
                        <p className={styles.focalCopy}>
                          مقرراتك وقوائم طلابك جاهزة. انتقل إلى صفحة الجلسات عند الحاجة لمتابعة
                          السجل السابق أو إدارة الحضور.
                        </p>
                      </>
                    )}
                  </div>

                  <div className={styles.focalActions}>
                    {activeCoursesCount === 0 ? (
                      <Link href={ROUTES.instructorCourses} className={styles.btnFocalPrimary}>
                        <span>الانتقال إلى المواد الدراسية</span>
                        <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                      </Link>
                    ) : activeSessionsCount > 0 ? (
                      <Link href={ROUTES.instructorAttendance} className={styles.btnFocalLive}>
                        <span>الانتقال إلى الجلسات والحضور</span>
                        <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                      </Link>
                    ) : (
                      <>
                        <Link href={ROUTES.instructorAttendance} className={styles.btnFocalPrimary}>
                          <span>الانتقال إلى الجلسات</span>
                          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                        </Link>
                        <Link href={ROUTES.instructorAnalytics} className={styles.btnFocalGhost}>
                          <span>التقارير</span>
                        </Link>
                      </>
                    )}
                  </div>
                </div>

                {/* Solid Attention Panel */}
                <div className={styles.attentionCard}>
                  <div className={styles.cardHead}>
                    <h2 className={styles.cardTitle}>المراجعة والأمان</h2>
                    <span
                      className={
                        hasHighCountError
                          ? styles.statusPillAmber
                          : safeHighCount > 0
                          ? styles.statusPillRed
                          : pendingRecoveriesCount > 0
                          ? styles.statusPillAmber
                          : styles.statusPillGreen
                      }
                    >
                      {hasHighCountError ? (
                        <span>تعذر التحقق</span>
                      ) : (attentionTotal ?? 0) > 0 ? (
                        <span className={styles.tabular}>{attentionTotal} للمراجعة</span>
                      ) : (
                        <span>مستقر</span>
                      )}
                    </span>
                  </div>

                  <div className={styles.attentionRows}>
                    {!hasHighCountError && (attentionTotal ?? 0) === 0 ? (
                      <div className={styles.attentionRow}>
                        <div className={styles.attentionRowTop}>
                          <div className={styles.attentionLabelGroup}>
                            <span className={`${styles.iconWell} ${styles.wellGreen}`}>
                              <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                            </span>
                            <h3 className={styles.attentionName}>لا توجد عناصر معلّقة</h3>
                          </div>
                          <span className={`${styles.statusPillNeutral} ${styles.tabular}`}>0</span>
                        </div>
                        <p className={styles.attentionDesc}>
                          لا توجد أحداث أمنية عالية الخطورة غير مراجعة ولا طلبات استعادة بصمة
                          بانتظار الموافقة.
                        </p>
                        <Link href={ROUTES.instructorSecurity} className={styles.inlineActionLink}>
                          <span>استعراض مركز الأمان</span>
                          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                        </Link>
                      </div>
                    ) : (
                      <>
                        <div className={styles.attentionRow}>
                          <div className={styles.attentionRowTop}>
                            <div className={styles.attentionLabelGroup}>
                              <span
                                className={`${styles.iconWell} ${
                                  hasHighCountError
                                    ? styles.wellAmber
                                    : safeHighCount > 0
                                    ? styles.wellRed
                                    : styles.wellGreen
                                }`}
                              >
                                <ShieldAlert className="h-4 w-4" aria-hidden="true" />
                              </span>
                              <h3 className={styles.attentionName}>أحداث أمنية عالية الخطورة</h3>
                            </div>
                            <span
                              className={
                                hasHighCountError
                                  ? styles.statusPillAmber
                                  : safeHighCount > 0
                                  ? styles.statusPillRed
                                  : styles.statusPillNeutral
                              }
                            >
                              {hasHighCountError ? (
                                <span>غير متاح</span>
                              ) : (
                                <>
                                  <span className={styles.tabular}>{safeHighCount}</span>
                                  <span>{safeHighCount > 0 ? "غير مراجعة" : "سليم"}</span>
                                </>
                              )}
                            </span>
                          </div>
                          <p className={styles.attentionDesc}>
                            {hasHighCountError
                              ? "تعذر حساب عدد الأحداث غير المراجعة حالياً. يرجى مراجعة مركز الأمان مباشرة."
                              : safeHighCount > 0
                              ? "أحداث عالية الخطورة لم تُراجع بعد في مركز الأمان."
                              : "لا توجد أحداث عالية الخطورة غير مراجعة."}
                          </p>
                          <Link href={ROUTES.instructorSecurity} className={styles.inlineActionLink}>
                            <span>مراجعة الأمان</span>
                            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                          </Link>
                        </div>

                        <div className={styles.attentionRow}>
                          <div className={styles.attentionRowTop}>
                            <div className={styles.attentionLabelGroup}>
                              <span
                                className={`${styles.iconWell} ${
                                  pendingRecoveriesCount > 0 ? styles.wellAmber : styles.wellGreen
                                }`}
                              >
                                <KeyRound className="h-4 w-4" aria-hidden="true" />
                              </span>
                              <h3 className={styles.attentionName}>طلبات استعادة البصمة</h3>
                            </div>
                            <span
                              className={
                                pendingRecoveriesCount > 0
                                  ? styles.statusPillAmber
                                  : styles.statusPillNeutral
                              }
                            >
                              <span className={styles.tabular}>{pendingRecoveriesCount}</span>
                              <span>{pendingRecoveriesCount > 0 ? "بانتظار التحقق" : "مكتمل"}</span>
                            </span>
                          </div>
                          <p className={styles.attentionDesc}>
                            طلبات إعادة ربط أجهزة طلاب تتطلب تحقق الهوية وليست تلقائياً هجمات حرجة.
                          </p>
                          <Link href={recoveryHref} className={styles.inlineActionLink}>
                            <span>مراجعة الطلبات</span>
                            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                          </Link>
                        </div>
                      </>
                    )}
                  </div>
                </div>
              </section>

              {/* Band 2: Integrated KPI Hairline Strip */}
              <section className={styles.kpiStrip} aria-label="ملخص الأرقام الأساسية">
                <div className={styles.kpiItem}>
                  <span className={styles.kpiLabel}>
                    <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>موادي الدراسية</span>
                  </span>
                  <span className={styles.kpiValue}>{activeCoursesCount}</span>
                  <span className={styles.kpiHint}>المقررات النشطة</span>
                </div>
                <div className={styles.kpiItem}>
                  <span className={styles.kpiLabel}>
                    <Users className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>طلابي</span>
                  </span>
                  <span className={styles.kpiValue}>{studentsCount}</span>
                  <span className={styles.kpiHint}>إجمالي الطلاب</span>
                </div>
                <div className={styles.kpiItem}>
                  <span className={styles.kpiLabel}>
                    <CalendarClock className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>الجلسات النشطة</span>
                  </span>
                  <span className={styles.kpiValue}>{activeSessionsCount}</span>
                  <span className={styles.kpiHint}>
                    {activeSessionsCount > 0 ? "مفتوحة حالياً" : "لا جلسة جارية"}
                  </span>
                </div>
                <div className={styles.kpiItem}>
                  <span className={styles.kpiLabel}>
                    <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>عناصر المتابعة</span>
                  </span>
                  <span className={styles.kpiValue}>
                    {hasHighCountError ? "—" : attentionTotal}
                  </span>
                  <span className={styles.kpiHint}>
                    {hasHighCountError ? "تعذر تحميل عدد الأمان" : "أمان + استعادة بصمة"}
                  </span>
                </div>
              </section>

              {/* Band 3: Balanced 3+2 Workspace Destinations */}
              <section className={styles.destinationsSection} aria-label="أقسام مساحة العمل">
                <h2 className={styles.sectionHeading}>الانتقال السريع إلى الأقسام</h2>
                <div className={styles.destinationsGrid}>
                  {WORKSPACE_LINKS.map((item) => (
                    <Link
                      key={item.href}
                      href={item.href}
                      className={`${styles.destRowCard} ${
                        item.group === "governance" ? styles.destCardSecondary : ""
                      }`}
                    >
                      <div className={styles.destTop}>
                        <span className={styles.destIconTitle}>
                          {renderDestIcon(item.icon)}
                          <span className={styles.destTitle}>{item.title}</span>
                        </span>
                        <span style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
                          <NavLinkStatusIndicator />
                          <ArrowLeft className="h-3.5 w-3.5 opacity-60 shrink-0" aria-hidden="true" />
                        </span>
                      </div>
                      <span className={styles.destDesc}>{item.description}</span>
                    </Link>
                  ))}
                </div>
              </section>
            </motion.div>
          </main>
        </div>

        {/* Tier 3: Opaque Mobile Drawer Sheet */}
        <AnimatePresence>
          {mobileOpen && (
            <motion.div
              className={styles.mobileSheetScrim}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.14 }}
              onClick={(e) => {
                if (e.target === e.currentTarget) setMobileOpen(false);
              }}
            >
              <motion.nav
                className={styles.mobileSheet}
                aria-label="قائمة الجوال"
                initial={{ x: 24, opacity: 0 }}
                animate={{ x: 0, opacity: 1 }}
                exit={{ x: 24, opacity: 0 }}
                transition={{ duration: 0.18, ease: EASE_SMOOTH }}
              >
                <div>
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      paddingBottom: "14px",
                      borderBottom: "1px solid var(--hd-hairline)",
                      marginBottom: "12px",
                    }}
                  >
                    <span className={styles.brandText}>
                      <span className={styles.brandName}>حضّرني</span>
                      <span className={styles.brandRole}>بوابة المحاضر</span>
                    </span>
                    <button
                      type="button"
                      className={styles.mobileIconBtn}
                      onClick={() => setMobileOpen(false)}
                      aria-label="إغلاق القائمة"
                    >
                      <X className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>

                  <div className={styles.sideNav}>
                    <Link
                      href={ROUTES.instructor}
                      onClick={() => setMobileOpen(false)}
                      className={`${styles.sideNavItem} ${styles.sideNavItemActive}`}
                      style={{ minHeight: "44px" }}
                    >
                      <span className={styles.sideNavInner}>
                        <LayoutDashboard className="h-4 w-4" aria-hidden="true" />
                        <span>نظرة عامة</span>
                      </span>
                      <NavLinkStatusIndicator />
                    </Link>

                    {WORKSPACE_LINKS.map((item) => {
                      const showBadge =
                        item.icon === "security" && !hasHighCountError && (attentionTotal ?? 0) > 0;
                      return (
                        <Link
                          key={item.href}
                          href={item.href}
                          onClick={() => setMobileOpen(false)}
                          className={styles.sideNavItem}
                          style={{ minHeight: "44px" }}
                        >
                          <span className={styles.sideNavInner}>
                            {renderDestIcon(item.icon)}
                            <span>{item.title}</span>
                          </span>
                          <span style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
                            {showBadge && (
                              <span
                                className={`${styles.sideNavCount} ${
                                  safeHighCount > 0 ? styles.countRed : styles.countAmber
                                }`}
                              >
                                {attentionTotal}
                              </span>
                            )}
                            <NavLinkStatusIndicator />
                          </span>
                        </Link>
                      );
                    })}
                  </div>
                </div>

                <div
                  style={{
                    paddingTop: "14px",
                    borderTop: "1px solid var(--hd-hairline)",
                    display: "flex",
                    flexDirection: "column",
                    gap: "10px",
                  }}
                >
                  <div className={styles.popoverHeader} style={{ borderBottom: 0, paddingBottom: 0, marginBottom: 0 }}>
                    <span className={styles.popoverName}>{displayName}</span>
                    <span className={`${styles.popoverEmail} ${styles.bidiLtr}`}>
                      {email}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setMobileOpen(false);
                      setPasswordModalOpen(true);
                    }}
                    className="inline-flex w-full min-h-[44px] items-center justify-center gap-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 px-3 py-2 text-sm font-bold text-slate-900 dark:text-slate-100 hover:bg-slate-200 dark:hover:bg-slate-700 transition"
                  >
                    <KeyRound className="h-4 w-4" aria-hidden="true" />
                    <span>تغيير كلمة المرور</span>
                  </button>
                  {logoutForm}
                </div>
              </motion.nav>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Shared ModalDialog for in-app password change (PG-01) */}
        {passwordModalOpen && (
          <ModalDialog
            ariaLabelledBy="change-password-modal-title"
            maxWidthClass="max-w-md"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 id="change-password-modal-title" className="text-lg font-extrabold font-heading">
                  تغيير كلمة المرور
                </h2>
                <p className={`mt-1 text-xs ${MODAL_MUTED_TEXT_CLASS}`}>
                  أدخل كلمة المرور الحالية ثم اختر كلمة مرور جديدة (8 أحرف على الأقل).
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPasswordModalOpen(false)}
                aria-label="إغلاق نافذة تغيير كلمة المرور"
                className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800 transition"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <ChangePasswordSection onCancel={() => setPasswordModalOpen(false)} />
          </ModalDialog>
        )}
      </div>
    </MotionConfig>
  );
}
