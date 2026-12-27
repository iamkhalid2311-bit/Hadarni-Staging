"use client";

import React, { useEffect, useRef, useState, useSyncExternalStore } from "react";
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
  LogOut,
  Menu,
  Moon,
  QrCode,
  ShieldAlert,
  ShieldCheck,
  Sun,
  Type,
  Users,
  X,
} from "lucide-react";
import { useTheme } from "@/components/theme-provider";
import { handlePreviewEscapeKey } from "@/lib/preview-dialog-a11y";
import {
  V2_DESTINATIONS,
  V2_INSTRUCTOR,
  V2_NAV_DESTINATIONS,
  V2_SCENARIOS,
  type V2Destination,
  type V2DestinationId,
  type V2ScenarioKey,
} from "@/components/instructor-preview-v2/preview-v2-data";
import styles from "@/app/instructor-preview-v2/preview-v2.module.css";

const subscribeNoop = () => () => {};
const EASE_SMOOTH = [0.22, 1, 0.36, 1] as const;

type FontChoice = "tajawal" | "ibm";

const DEST_ICONS: Record<V2DestinationId, React.ReactNode> = {
  attendance: <CalendarClock className="h-4 w-4" aria-hidden="true" />,
  courses: <BookOpen className="h-4 w-4" aria-hidden="true" />,
  students: <Users className="h-4 w-4" aria-hidden="true" />,
  security: <ShieldAlert className="h-4 w-4" aria-hidden="true" />,
  recovery: <KeyRound className="h-4 w-4" aria-hidden="true" />,
  analytics: <BarChart3 className="h-4 w-4" aria-hidden="true" />,
  logout: <LogOut className="h-4 w-4" aria-hidden="true" />,
};

export function InstructorPreviewV2Client({
  initialScenario = "A",
  initialCompareFonts = false,
  initialFont = "tajawal",
}: {
  initialScenario?: V2ScenarioKey;
  initialCompareFonts?: boolean;
  initialFont?: FontChoice;
}) {
  const { theme, toggleTheme } = useTheme();
  const mounted = useSyncExternalStore(
    subscribeNoop,
    () => true,
    () => false
  );

  const [scenarioKey, setScenarioKey] = useState<V2ScenarioKey>(initialScenario);
  const [fontChoice, setFontChoice] = useState<FontChoice>(initialFont);
  const [showFontLab, setShowFontLab] = useState(initialCompareFonts);
  const [accountOpen, setAccountOpen] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [bannerDismissed, setBannerDismissed] = useState(false);
  const [activeDest, setActiveDest] = useState<V2Destination | null>(null);
  const accountAreaRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      handlePreviewEscapeKey(e, () => {
        setAccountOpen(false);
        setMobileOpen(false);
        setActiveDest(null);
      });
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

  const scenario = V2_SCENARIOS[scenarioKey];
  const attentionTotal =
    scenario.highSecurityAlertsCount + scenario.pendingRecoveriesCount;
  const activeNavId = activeDest?.id ?? "home";

  const selectScenario = (key: V2ScenarioKey) => {
    setScenarioKey(key);
    setBannerDismissed(false);
    setActiveDest(null);
    setAccountOpen(false);
  };

  const openDestination = (id: V2DestinationId | null) => {
    setAccountOpen(false);
    setMobileOpen(false);
    if (!id) {
      setActiveDest(null);
      return;
    }
    setActiveDest(V2_DESTINATIONS[id]);
  };

  return (
    <MotionConfig reducedMotion="user">
      <div
        className={`${styles.shell} ${fontChoice === "ibm" ? styles.shellIbm : ""}`}
      >
        <div className={styles.frame}>
          {/* Tier 2: Floating Glass Sidebar (Desktop >=1024px) */}
          <aside className={styles.sidebarWrap} aria-label="التنقل الرئيسي للوحة المحاضر">
            <div className={styles.sidebarGlass}>
              <div>
                <div className={styles.brandHeader}>
                  <button
                    type="button"
                    className={styles.brandBtn}
                    onClick={() => openDestination(null)}
                    aria-label="العودة إلى نظرة عامة لوحة المحاضر"
                  >
                    <span className={styles.brandMonogram} aria-hidden="true">
                      <QrCode className="h-4 w-4" />
                    </span>
                    <span className={styles.brandText}>
                      <span className={styles.brandName}>حضّرني</span>
                      <span className={styles.brandRole}>{V2_INSTRUCTOR.roleLabel}</span>
                    </span>
                  </button>
                </div>

                <nav className={styles.sideNav} aria-label="أقسام بوابة المحاضر">
                  <span className={styles.sideNavLabel}>مساحة العمل</span>

                  <button
                    type="button"
                    onClick={() => openDestination(null)}
                    className={`${styles.sideNavItem} ${
                      activeNavId === "home" ? styles.sideNavItemActive : ""
                    }`}
                  >
                    {activeNavId === "home" && (
                      <motion.span
                        layoutId="v2-nav-indicator"
                        className={styles.sideNavActiveBg}
                        transition={{ type: "spring", stiffness: 420, damping: 34 }}
                        aria-hidden="true"
                      />
                    )}
                    <span className={styles.sideNavInner}>
                      <LayoutDashboard className="h-4 w-4" aria-hidden="true" />
                      <span>نظرة عامة</span>
                    </span>
                  </button>

                  {V2_NAV_DESTINATIONS.map((id) => {
                    const dest = V2_DESTINATIONS[id];
                    const isActive = activeNavId === id;
                    const showBadge = id === "security" && attentionTotal > 0;
                    return (
                      <button
                        key={id}
                        type="button"
                        onClick={() => openDestination(id)}
                        className={`${styles.sideNavItem} ${
                          isActive ? styles.sideNavItemActive : ""
                        }`}
                      >
                        {isActive && (
                          <motion.span
                            layoutId="v2-nav-indicator"
                            className={styles.sideNavActiveBg}
                            transition={{ type: "spring", stiffness: 420, damping: 34 }}
                            aria-hidden="true"
                          />
                        )}
                        <span className={styles.sideNavInner}>
                          {DEST_ICONS[id]}
                          <span>{dest.title}</span>
                        </span>
                        {showBadge && (
                          <span
                            className={`${styles.sideNavCount} ${
                              scenario.highSecurityAlertsCount > 0
                                ? styles.countRed
                                : styles.countAmber
                            }`}
                            aria-label={`${attentionTotal} عناصر للمتابعة`}
                          >
                            {attentionTotal}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </nav>
              </div>

              <div className={styles.sideFooter} ref={accountAreaRef}>
                <div className={styles.sideToolRow}>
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
                </div>

                <button
                  type="button"
                  onClick={() => setAccountOpen((v) => !v)}
                  aria-expanded={accountOpen}
                  aria-haspopup="menu"
                  className={styles.accountCardBtn}
                >
                  <span className={styles.accountIdentityMini}>
                    <span className={styles.avatar} aria-hidden="true">
                      {V2_INSTRUCTOR.initial}
                    </span>
                    <span className={styles.accountMeta}>
                      <span className={styles.accountNameShort}>
                        {V2_INSTRUCTOR.shortName}
                      </span>
                      <span className={`${styles.accountEmailMini} ${styles.bidiLtr}`}>
                        {V2_INSTRUCTOR.email}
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
                      aria-label="حساب المحاضر في المعاينة"
                      initial={{ opacity: 0, y: 6, scale: 0.97 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, y: 4, scale: 0.98 }}
                      transition={{ duration: 0.16, ease: EASE_SMOOTH }}
                    >
                      <div className={styles.popoverHeader}>
                        <span className={styles.popoverName}>{V2_INSTRUCTOR.name}</span>
                        <span className={`${styles.popoverEmail} ${styles.bidiLtr}`}>
                          {V2_INSTRUCTOR.email}
                        </span>
                      </div>
                      <p className={styles.popoverNote}>
                        نموذج أولي معزول — زر تسجيل الخروج للعرض البصري فقط ولا ينفّذ أي إجراء فعلي.
                      </p>
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => openDestination("logout")}
                        className={styles.popoverLogoutBtn}
                      >
                        <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>تسجيل الخروج</span>
                      </button>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            </div>
          </aside>

          {/* Tier 2: Mobile Floating Top Bar (<1024px) */}
          <header className={styles.mobileTopBar} aria-label="شريط الجوال">
            <button
              type="button"
              className={styles.brandBtn}
              onClick={() => openDestination(null)}
              aria-label="العودة إلى الرئيسية"
            >
              <span className={styles.brandMonogram} aria-hidden="true">
                <QrCode className="h-4 w-4" />
              </span>
              <span className={styles.brandText}>
                <span className={styles.brandName}>حضّرني</span>
                <span className={styles.brandRole}>{V2_INSTRUCTOR.roleLabel}</span>
              </span>
            </button>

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

          {/* Main Content Region (Solid Tier 1 Surfaces — ZERO glass-on-glass) */}
          <main className={styles.contentRegion}>
            {/* Top Utility Bar (In-flow: never overlaps scrolled content or toasts) */}
            <div className={styles.topUtilityBar}>
              <div className={styles.breadcrumbGroup}>
                <span className={styles.breadcrumbRoot}>لوحة المحاضر</span>
                <span className={styles.breadcrumbSep} aria-hidden="true">
                  /
                </span>
                <span style={{ fontSize: "13px", color: "var(--v2-ink-3)" }}>
                  نظرة عامة
                </span>
                <span className={styles.prototypeTag}>
                  معاينة تصميمية V2 • بيانات تجريبية
                </span>
              </div>

              <div className={styles.utilityRight}>
                <span
                  className={`${styles.presenceBadge} ${
                    scenario.activeSessionsCount > 0 ? styles.presenceBadgeLive : ""
                  }`}
                >
                  <span
                    className={`${styles.dot} ${
                      scenario.activeSessionsCount > 0 ? styles.dotGreen : ""
                    }`}
                    aria-hidden="true"
                  />
                  {scenario.activeSessionsCount > 0 ? (
                    <span className={styles.tabular}>
                      {scenario.activeSessionsCount} جلسة نشطة الآن
                    </span>
                  ) : (
                    <span>لا توجد جلسة نشطة</span>
                  )}
                </span>
              </div>
            </div>

            {/* State C In-Flow Confirmation Toast (Never hidden behind sticky chrome!) */}
            <AnimatePresence>
              {scenario.showConfirmedBanner && !bannerDismissed && (
                <motion.div
                  role="status"
                  className={styles.confirmBanner}
                  initial={{ opacity: 0, y: -6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  transition={{ duration: 0.18, ease: EASE_SMOOTH }}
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

            {/* Editorial Greeting + Local Prototype Controls */}
            <section className={styles.heroRow} aria-label="هوية المحاضر وإعدادات المعاينة">
              <div className={styles.heroTitleBlock}>
                <h1 className={styles.heroTitle}>مرحباً، {V2_INSTRUCTOR.name}</h1>
                <p className={styles.heroSubtitle}>
                  نظرة مركزة على حالة الجلسات، وتنبيهات الأمان، وطلبات استعادة البصمة في مساحة واحدة.
                </p>
              </div>

              <div className={styles.controlsBar}>
                <div className={styles.scenarioTrack} role="group" aria-label="حالات المعاينة">
                  {(Object.keys(V2_SCENARIOS) as V2ScenarioKey[]).map((key) => {
                    const isActive = scenarioKey === key;
                    return (
                      <button
                        key={key}
                        type="button"
                        data-v2-state={key}
                        onClick={() => selectScenario(key)}
                        className={`${styles.scenarioBtn} ${
                          isActive ? styles.scenarioBtnActive : ""
                        }`}
                      >
                        {isActive && (
                          <motion.span
                            layoutId="v2-scenario-pill"
                            className={styles.scenarioActivePill}
                            transition={{ type: "spring", stiffness: 420, damping: 34 }}
                            aria-hidden="true"
                          />
                        )}
                        <span style={{ position: "relative", zIndex: 1 }}>
                          {V2_SCENARIOS[key].shortLabel}
                        </span>
                      </button>
                    );
                  })}
                </div>

                <button
                  type="button"
                  onClick={() => setShowFontLab((v) => !v)}
                  aria-pressed={showFontLab}
                  className={`${styles.fontToggleBtn} ${
                    showFontLab ? styles.fontToggleBtnActive : ""
                  }`}
                >
                  <Type className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>مقارنة الخطوط</span>
                </button>
              </div>
            </section>

            {/* Operational Dashboard Content */}
            <AnimatePresence mode="wait">
              <motion.div
                key={`${scenarioKey}-${fontChoice}`}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.22, ease: EASE_SMOOTH }}
                style={{ display: "flex", flexDirection: "column", gap: "20px" }}
              >
                {/* Band 1: Focal Session Status + Solid Attention Panel */}
                <section className={styles.primaryGrid} aria-label="حالة الجلسات والمراجعة">
                  <div
                    className={`${styles.focalCard} ${
                      scenario.activeSessionsCount > 0 ? styles.focalCardActive : ""
                    }`}
                  >
                    <div className={styles.focalTop}>
                      <span
                        className={`${styles.focalPill} ${
                          scenario.activeSessionsCount > 0 ? styles.focalPillLive : ""
                        }`}
                      >
                        {scenario.activeSessionsCount > 0 ? (
                          <>
                            <span className={`${styles.dot} ${styles.dotGreen}`} aria-hidden="true" />
                            <span>جلسة مفتوحة الآن</span>
                          </>
                        ) : scenario.coursesCount === 0 ? (
                          <span>بداية الإعداد</span>
                        ) : (
                          <span>حالة الجلسات</span>
                        )}
                      </span>
                      <span className={styles.focalMeta}>
                        {scenario.activeSessionsCount > 0
                          ? `العدد النشط: ${scenario.activeSessionsCount}`
                          : "لا توجد إجراءات QR نشطة حالياً"}
                      </span>
                    </div>

                    <div>
                      {scenario.coursesCount === 0 ? (
                        <>
                          <h2 className={styles.focalHeading}>ابدأ بإضافة أول مقرر دراسي</h2>
                          <p className={styles.focalCopy}>
                            لا توجد مقررات مسجلة في حسابك بعد. انتقل إلى صفحة المواد لإضافة مقرر جديد
                            واستيراد كشوف الطلاب قبل فتح أي جلسة حضور.
                          </p>
                        </>
                      ) : scenario.activeSessionsCount > 0 ? (
                        <>
                          <h2 className={styles.focalHeading}>توجد جلسة حضور نشطة حالياً</h2>
                          <p className={styles.focalCopy}>
                            تمثّل هذه الحالة تغيّر نقطة التركيز البصري عند وجود جلسة جارية (دون اختلاق
                            معرّف جلسة أو سجل حضور حقيقي في المعاينة).
                          </p>
                        </>
                      ) : (
                        <>
                          <h2 className={styles.focalHeading}>لا توجد جلسة نشطة في هذه اللحظة</h2>
                          <p className={styles.focalCopy}>
                            بيانات المقررات والطلاب جاهزة. انتقل إلى صفحة الجلسات عند الحاجة لمتابعة
                            السجل السابق أو إدارة الحضور.
                          </p>
                        </>
                      )}
                    </div>

                    <div className={styles.focalActions}>
                      {scenario.coursesCount === 0 ? (
                        <button
                          type="button"
                          onClick={() => openDestination("courses")}
                          className={styles.btnFocalPrimary}
                        >
                          <span>الانتقال إلى المواد الدراسية</span>
                          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                        </button>
                      ) : scenario.activeSessionsCount > 0 ? (
                        <button
                          type="button"
                          onClick={() => openDestination("attendance")}
                          className={styles.btnFocalLive}
                        >
                          <span>الانتقال إلى صفحة الجلسات</span>
                          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                        </button>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => openDestination("attendance")}
                            className={styles.btnFocalPrimary}
                          >
                            <span>الانتقال إلى الجلسات</span>
                            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            onClick={() => openDestination("analytics")}
                            className={styles.btnFocalGhost}
                          >
                            <span>التقارير</span>
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  {/* Tier 1 Solid Attention Panel */}
                  <div className={styles.attentionCard}>
                    <div className={styles.cardHead}>
                      <h2 className={styles.cardTitle}>المراجعة والأمان</h2>
                      <span
                        className={
                          scenario.highSecurityAlertsCount > 0
                            ? styles.statusPillRed
                            : scenario.pendingRecoveriesCount > 0
                            ? styles.statusPillAmber
                            : styles.statusPillGreen
                        }
                      >
                        {attentionTotal > 0 ? (
                          <span className={styles.tabular}>{attentionTotal} للمراجعة</span>
                        ) : (
                          <span>مستقر</span>
                        )}
                      </span>
                    </div>

                    <div className={styles.attentionRows}>
                      {attentionTotal === 0 ? (
                        <div className={styles.attentionRow}>
                          <div className={styles.attentionRowTop}>
                            <div className={styles.attentionLabelGroup}>
                              <span className={`${styles.iconWell} ${styles.wellGreen}`}>
                                <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                              </span>
                              <h3 className={styles.attentionName}>لا توجد عناصر معلّقة</h3>
                            </div>
                            <span className={styles.statusPillNeutral}>
                              <span className={styles.mono}>0</span>
                            </span>
                          </div>
                          <p className={styles.attentionDesc}>
                            لا توجد أحداث أمنية عالية الخطورة غير مراجعة ولا طلبات استعادة بصمة
                            بانتظار الموافقة.
                          </p>
                          <button
                            type="button"
                            onClick={() => openDestination("security")}
                            className={styles.inlineActionLink}
                          >
                            <span>استعراض مركز الأمان</span>
                            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        </div>
                      ) : (
                        <>
                          <div className={styles.attentionRow}>
                            <div className={styles.attentionRowTop}>
                              <div className={styles.attentionLabelGroup}>
                                <span
                                  className={`${styles.iconWell} ${
                                    scenario.highSecurityAlertsCount > 0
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
                                  scenario.highSecurityAlertsCount > 0
                                    ? styles.statusPillRed
                                    : styles.statusPillNeutral
                                }
                              >
                                <span className={styles.mono}>
                                  {scenario.highSecurityAlertsCount}
                                </span>
                                <span>{scenario.highSecurityAlertsCount > 0 ? "غير مراجَع" : "سليم"}</span>
                              </span>
                            </div>
                            <p className={styles.attentionDesc}>
                              {scenario.highSecurityAlertsCount > 0
                                ? "أحداث عالية الخطورة لم تُراجع بعد في مركز الأمان."
                                : "لا توجد أحداث عالية الخطورة غير مراجعة."}
                            </p>
                            <button
                              type="button"
                              onClick={() => openDestination("security")}
                              className={styles.inlineActionLink}
                            >
                              <span>مراجعة الأمان</span>
                              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          </div>

                          <div className={styles.attentionRow}>
                            <div className={styles.attentionRowTop}>
                              <div className={styles.attentionLabelGroup}>
                                <span
                                  className={`${styles.iconWell} ${
                                    scenario.pendingRecoveriesCount > 0
                                      ? styles.wellAmber
                                      : styles.wellGreen
                                  }`}
                                >
                                  <KeyRound className="h-4 w-4" aria-hidden="true" />
                                </span>
                                <h3 className={styles.attentionName}>طلبات استعادة البصمة</h3>
                              </div>
                              <span
                                className={
                                  scenario.pendingRecoveriesCount > 0
                                    ? styles.statusPillAmber
                                    : styles.statusPillNeutral
                                }
                              >
                                <span className={styles.mono}>
                                  {scenario.pendingRecoveriesCount}
                                </span>
                                <span>{scenario.pendingRecoveriesCount > 0 ? "بانتظار التحقق" : "مكتمل"}</span>
                              </span>
                            </div>
                            <p className={styles.attentionDesc}>
                              طلبات إعادة ربط أجهزة طلاب تتطلب تحقق الهوية وليست تلقائياً هجمات حرجة.
                            </p>
                            <button
                              type="button"
                              onClick={() => openDestination("recovery")}
                              className={styles.inlineActionLink}
                            >
                              <span>مراجعة الطلبات</span>
                              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          </div>
                        </>
                      )}
                    </div>

                    <div className={styles.cardFootnote}>
                      بيانات تجريبية مطابقة لحالات المعاينة الموثقة
                    </div>
                  </div>
                </section>

                {/* Band 2: Integrated KPI Hairline Strip (NOT separate boxes!) */}
                <section className={styles.kpiStrip} aria-label="ملخص الأرقام الأساسية">
                  <div className={styles.kpiItem}>
                    <span className={styles.kpiLabel}>
                      <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>المواد النشطة</span>
                    </span>
                    <span className={`${styles.kpiValue} ${styles.kpiValueMono}`}>
                      {scenario.coursesCount}
                    </span>
                    <span className={styles.kpiHint}>إجمالي المقررات الفعّالة</span>
                  </div>
                  <div className={styles.kpiItem}>
                    <span className={styles.kpiLabel}>
                      <Users className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>الطلاب</span>
                    </span>
                    <span className={`${styles.kpiValue} ${styles.kpiValueMono}`}>
                      {scenario.studentsCount}
                    </span>
                    <span className={styles.kpiHint}>طلاب ضمن مساحة المحاضر</span>
                  </div>
                  <div className={styles.kpiItem}>
                    <span className={styles.kpiLabel}>
                      <CalendarClock className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>الجلسات النشطة</span>
                    </span>
                    <span className={`${styles.kpiValue} ${styles.kpiValueMono}`}>
                      {scenario.activeSessionsCount}
                    </span>
                    <span className={styles.kpiHint}>
                      {scenario.activeSessionsCount > 0 ? "مفتوحة حالياً" : "لا جلسة جارية"}
                    </span>
                  </div>
                  <div className={styles.kpiItem}>
                    <span className={styles.kpiLabel}>
                      <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>عناصر المتابعة</span>
                    </span>
                    <span className={`${styles.kpiValue} ${styles.kpiValueMono}`}>
                      {attentionTotal}
                    </span>
                    <span className={styles.kpiHint}>أمان + استعادة بصمة</span>
                  </div>
                </section>

                {/* Band 3: Differentiated 5-Destination Workspace Navigation */}
                <section
                  className={styles.destinationsSection}
                  aria-label="أقسام مساحة العمل"
                >
                  <h2 className={styles.sectionHeading}>الانتقال السريع إلى الأقسام</h2>
                  <div className={styles.destinationsGrid}>
                    {V2_NAV_DESTINATIONS.map((id) => {
                      const dest = V2_DESTINATIONS[id];
                      const isGovernance = dest.group === "governance";
                      return (
                        <button
                          key={id}
                          type="button"
                          onClick={() => openDestination(id)}
                          className={`${styles.destRowCard} ${
                            isGovernance ? styles.destCardSecondary : ""
                          }`}
                        >
                          <div className={styles.destTop}>
                            <span className={styles.destIconTitle}>
                              {DEST_ICONS[id]}
                              <span className={styles.destTitle}>{dest.title}</span>
                            </span>
                            <ArrowLeft
                              className="h-3.5 w-3.5 opacity-60 shrink-0"
                              aria-hidden="true"
                            />
                          </div>
                          <span className={styles.destDesc}>{dest.description}</span>
                          <span className={`${styles.destPath} ${styles.bidiLtr}`}>
                            {dest.targetPath}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </section>
              </motion.div>
            </AnimatePresence>

            {/* Side-by-Side Typography Comparison Experiment */}
            <AnimatePresence>
              {showFontLab && (
                <motion.section
                  className={styles.fontLab}
                  aria-label="مقارنة الخطوط العربية"
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -4 }}
                  transition={{ duration: 0.2, ease: EASE_SMOOTH }}
                >
                  <div className={styles.fontLabHead}>
                    <div>
                      <h2 className={styles.fontLabTitle}>
                        مقارنة الخطوط: Tajawal (الافتراضي) مقابل IBM Plex Sans Arabic (مرشّح)
                      </h2>
                      <p className={styles.fontLabSub}>
                        اختبار معزول داخل المعاينة فقط باستخدام next/font/google دون تعديل خط التطبيق الحقيقي.
                      </p>
                    </div>
                    <div className={styles.scenarioTrack} role="group" aria-label="تطبيق خط المعاينة">
                      <button
                        type="button"
                        onClick={() => setFontChoice("tajawal")}
                        className={`${styles.scenarioBtn} ${
                          fontChoice === "tajawal" ? styles.scenarioBtnActive : ""
                        }`}
                      >
                        Tajawal (افتراضي)
                      </button>
                      <button
                        type="button"
                        onClick={() => setFontChoice("ibm")}
                        className={`${styles.scenarioBtn} ${
                          fontChoice === "ibm" ? styles.scenarioBtnActive : ""
                        }`}
                      >
                        IBM Plex Sans Arabic
                      </button>
                    </div>
                  </div>

                  <div className={styles.fontGrid}>
                    <div className={`${styles.specimenBox} ${styles.specimenTajawal}`}>
                      <div className={styles.specimenHeader}>
                        <strong>A. Tajawal (400 / 500 / 700 / 800)</strong>
                        <span className={styles.statusPillNeutral}>بلا وزن 600 أصلي</span>
                      </div>
                      <h3 className={styles.specimenHeadingSample}>
                        مرحباً، د. أحمد عبد الرحمن — الجلسات والحضور
                      </h3>
                      <p className={styles.specimenBodySample}>
                        متابعة مقررات Excel ورموز QR وTOTP مع{" "}
                        <bdi className={styles.bidiLtr}>{V2_INSTRUCTOR.email}</bdi> ضمن واجهة
                        عربية متزنة وواضحة.
                      </p>
                      <div className={styles.specimenWeightsRow}>
                        <span style={{ fontWeight: 400 }}>عادي 400</span>
                        <span style={{ fontWeight: 500 }}>متوسط 500</span>
                        <span style={{ fontWeight: 700 }}>عريض 700</span>
                        <span style={{ fontWeight: 800 }}>أعرض 800</span>
                      </div>
                      <div className={styles.specimenNumbersRow}>
                        <div className={styles.specimenNumCell}>
                          <span className={styles.specimenNumLabel}>أرقام الخط نفسه</span>
                          <span className={styles.specimenNumVal}>11111 / 88888</span>
                        </div>
                        <div className={styles.specimenNumCell}>
                          <span className={styles.specimenNumLabel}>IBM Plex Mono</span>
                          <span className={`${styles.specimenNumVal} ${styles.mono}`}>
                            4829 · 23
                          </span>
                        </div>
                        <div className={styles.specimenNumCell}>
                          <span className={styles.specimenNumLabel}>التوازن</span>
                          <span className={styles.specimenNumVal}>دافئ / هندسي</span>
                        </div>
                      </div>
                    </div>

                    <div className={`${styles.specimenBox} ${styles.specimenIbm}`}>
                      <div className={styles.specimenHeader}>
                        <strong>B. IBM Plex Sans Arabic (400 / 500 / 600 / 700)</strong>
                        <span className={styles.statusPillGreen}>يدعم وزن 600 أصلياً</span>
                      </div>
                      <h3 className={styles.specimenHeadingSample}>
                        مرحباً، د. أحمد عبد الرحمن — الجلسات والحضور
                      </h3>
                      <p className={styles.specimenBodySample}>
                        متابعة مقررات Excel ورموز QR وTOTP مع{" "}
                        <bdi className={styles.bidiLtr}>{V2_INSTRUCTOR.email}</bdi> ضمن واجهة
                        عربية متزنة وواضحة.
                      </p>
                      <div className={styles.specimenWeightsRow}>
                        <span style={{ fontWeight: 400 }}>عادي 400</span>
                        <span style={{ fontWeight: 500 }}>متوسط 500</span>
                        <span style={{ fontWeight: 600 }}>نصف عريض 600</span>
                        <span style={{ fontWeight: 700 }}>عريض 700</span>
                      </div>
                      <div className={styles.specimenNumbersRow}>
                        <div className={styles.specimenNumCell}>
                          <span className={styles.specimenNumLabel}>أرقام الخط نفسه</span>
                          <span className={styles.specimenNumVal}>11111 / 88888</span>
                        </div>
                        <div className={styles.specimenNumCell}>
                          <span className={styles.specimenNumLabel}>IBM Plex Mono</span>
                          <span className={`${styles.specimenNumVal} ${styles.mono}`}>
                            4829 · 23
                          </span>
                        </div>
                        <div className={styles.specimenNumCell}>
                          <span className={styles.specimenNumLabel}>التوازن</span>
                          <span className={styles.specimenNumVal}>تقني / محايد</span>
                        </div>
                      </div>
                    </div>
                  </div>
                </motion.section>
              )}
            </AnimatePresence>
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
              transition={{ duration: 0.16 }}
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
                transition={{ duration: 0.2, ease: EASE_SMOOTH }}
              >
                <div>
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      paddingBottom: "14px",
                      borderBottom: "1px solid var(--v2-hairline)",
                      marginBottom: "12px",
                    }}
                  >
                    <span className={styles.brandText}>
                      <span className={styles.brandName}>حضّرني</span>
                      <span className={styles.brandRole}>{V2_INSTRUCTOR.roleLabel}</span>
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
                    <button
                      type="button"
                      onClick={() => openDestination(null)}
                      className={`${styles.sideNavItem} ${
                        activeNavId === "home" ? styles.sideNavItemActive : ""
                      }`}
                      style={{ minHeight: "44px" }}
                    >
                      <span className={styles.sideNavInner}>
                        <LayoutDashboard className="h-4 w-4" aria-hidden="true" />
                        <span>نظرة عامة</span>
                      </span>
                    </button>
                    {V2_NAV_DESTINATIONS.map((id) => {
                      const dest = V2_DESTINATIONS[id];
                      const showBadge = id === "security" && attentionTotal > 0;
                      return (
                        <button
                          key={id}
                          type="button"
                          onClick={() => openDestination(id)}
                          className={styles.sideNavItem}
                          style={{ minHeight: "44px" }}
                        >
                          <span className={styles.sideNavInner}>
                            {DEST_ICONS[id]}
                            <span>{dest.title}</span>
                          </span>
                          {showBadge && (
                            <span
                              className={`${styles.sideNavCount} ${
                                scenario.highSecurityAlertsCount > 0
                                  ? styles.countRed
                                  : styles.countAmber
                              }`}
                            >
                              {attentionTotal}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div
                  style={{
                    paddingTop: "14px",
                    borderTop: "1px solid var(--v2-hairline)",
                    display: "flex",
                    flexDirection: "column",
                    gap: "10px",
                  }}
                >
                  <div className={styles.popoverHeader} style={{ borderBottom: 0, paddingBottom: 0 }}>
                    <span className={styles.popoverName}>{V2_INSTRUCTOR.name}</span>
                    <span className={`${styles.popoverEmail} ${styles.bidiLtr}`}>
                      {V2_INSTRUCTOR.email}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => openDestination("logout")}
                    className={styles.popoverLogoutBtn}
                    style={{ minHeight: "44px" }}
                  >
                    <LogOut className="h-4 w-4" aria-hidden="true" />
                    <span>تسجيل الخروج (شكلي)</span>
                  </button>
                </div>
              </motion.nav>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Tier 3: Opaque Destination Preview Dialog */}
        <AnimatePresence>
          {activeDest && (
            <motion.div
              className={styles.modalScrim}
              role="dialog"
              aria-modal="true"
              aria-labelledby="v2-modal-title"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.14 }}
              onClick={(e) => {
                if (e.target === e.currentTarget) setActiveDest(null);
              }}
            >
              <motion.div
                className={styles.modalDialog}
                initial={{ opacity: 0, y: 10, scale: 0.97 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 6, scale: 0.98 }}
                transition={{ duration: 0.18, ease: EASE_SMOOTH }}
              >
                <div className={styles.modalHeader}>
                  <h2 id="v2-modal-title" className={styles.modalTitle}>
                    معاينة الوجهة — {activeDest.title}
                  </h2>
                  <button
                    type="button"
                    className={styles.modalCloseIconBtn}
                    onClick={() => setActiveDest(null)}
                    aria-label="إغلاق"
                  >
                    <X className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
                <p
                  style={{
                    margin: "0 0 10px",
                    fontSize: "14px",
                    lineHeight: 1.6,
                    color: "var(--v2-ink-2)",
                  }}
                >
                  {activeDest.description}
                </p>
                <p style={{ margin: "0 0 18px", fontSize: "12.5px", color: "var(--v2-ink-3)" }}>
                  المسار المستهدف في التطبيق:{" "}
                  <bdi
                    className={`${styles.bidiLtr} ${styles.mono}`}
                    style={{ fontWeight: 600, color: "var(--v2-ink)" }}
                  >
                    {activeDest.targetPath}
                  </bdi>
                </p>
                <button
                  type="button"
                  onClick={() => setActiveDest(null)}
                  className={styles.modalPrimaryBtn}
                >
                  إغلاق المعاينة
                </button>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </MotionConfig>
  );
}
