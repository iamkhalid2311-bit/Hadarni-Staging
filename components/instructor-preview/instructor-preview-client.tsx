"use client";

import React, { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { AnimatePresence, MotionConfig, motion } from "framer-motion";
import {
  ArrowLeft,
  BarChart3,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  KeyRound,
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
import { handlePreviewEscapeKey } from "@/lib/preview-dialog-a11y";
import {
  PREVIEW_DESTINATIONS,
  PREVIEW_INSTRUCTOR,
  PREVIEW_SCENARIOS,
  type PreviewDestination,
  type ScenarioKey,
} from "@/components/instructor-preview/preview-data";
import styles from "@/app/instructor-preview/preview.module.css";

const subscribeNoop = () => () => {};

const EASE_STUDIO = [0.22, 1, 0.36, 1] as const;

const NAV_ITEMS = [
  { id: "home", label: "الرئيسية", destKey: null },
  { id: "courses", label: "المواد", destKey: "courses" },
  { id: "students", label: "الطلاب", destKey: "students" },
  { id: "attendance", label: "الجلسات", destKey: "attendance" },
  { id: "security", label: "الأمان", destKey: "security" },
  { id: "analytics", label: "التقارير", destKey: "analytics" },
] as const;

export function InstructorPreviewClient({
  initialScenario = "A",
}: {
  initialScenario?: ScenarioKey;
}) {
  const { theme, toggleTheme } = useTheme();
  const mounted = useSyncExternalStore(
    subscribeNoop,
    () => true,
    () => false
  );

  const [scenarioKey, setScenarioKey] = useState<ScenarioKey>(initialScenario);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [bannerDismissed, setBannerDismissed] = useState(false);
  const [activeDest, setActiveDest] = useState<PreviewDestination | null>(null);
  const navActionsRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      handlePreviewEscapeKey(e, () => {
        setAccountMenuOpen(false);
        setMobileMenuOpen(false);
        setActiveDest(null);
      });
    };
    const onPointerDown = (e: PointerEvent) => {
      if (
        accountMenuOpen &&
        navActionsRef.current &&
        !navActionsRef.current.contains(e.target as Node)
      ) {
        setAccountMenuOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("pointerdown", onPointerDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("pointerdown", onPointerDown);
    };
  }, [accountMenuOpen]);

  const scenario = PREVIEW_SCENARIOS[scenarioKey];
  const attentionCount =
    scenario.highSecurityAlertsCount + scenario.pendingRecoveriesCount;
  const activeNavId =
    NAV_ITEMS.find((item) => item.destKey === activeDest?.id)?.id ?? "home";

  const selectScenario = (key: ScenarioKey) => {
    setScenarioKey(key);
    setBannerDismissed(false);
    setActiveDest(null);
    setAccountMenuOpen(false);
  };

  const openDestination = (key: string | null) => {
    setAccountMenuOpen(false);
    setMobileMenuOpen(false);
    if (!key) {
      setActiveDest(null);
      return;
    }
    const target = PREVIEW_DESTINATIONS[key];
    if (target) setActiveDest(target);
  };

  return (
    <MotionConfig reducedMotion="user">
      <div className={styles.viewportShell}>
        <div className={styles.shellInner}>
          {/* Floating Frosted Glass Navigation Capsule */}
          <motion.div
            className={styles.floatingNavWrap}
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.28, ease: EASE_STUDIO }}
          >
            <header className={styles.floatingNav}>
              <div className={styles.navBrandGroup}>
                <button
                  type="button"
                  onClick={() => openDestination(null)}
                  className={styles.brandBtn}
                  aria-label="العودة إلى لوحة المحاضر"
                >
                  <span className={styles.brandMonogram} aria-hidden="true">
                    <QrCode className="h-4 w-4" />
                  </span>
                  <span className={styles.brandWord}>حضّرني</span>
                </button>
              </div>

              <nav className={styles.segmentedNav} aria-label="التنقل الرئيسي للمعاينة">
                {NAV_ITEMS.map((item) => {
                  const isActive = item.id === activeNavId;
                  const showSecurityDot = item.id === "security" && attentionCount > 0;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => openDestination(item.destKey)}
                      className={`${styles.navTab} ${isActive ? styles.navTabActive : ""}`}
                    >
                      {isActive && (
                        <motion.span
                          layoutId="preview-active-nav-pill"
                          className={styles.navTabPill}
                          transition={{ type: "spring", stiffness: 420, damping: 34 }}
                          aria-hidden="true"
                        />
                      )}
                      <span className={styles.navTabContent}>
                        <span>{item.label}</span>
                        {showSecurityDot && (
                          <span
                            className={
                              scenario.highSecurityAlertsCount > 0
                                ? styles.navDotRed
                                : styles.navDotAmber
                            }
                            aria-label={`${attentionCount} عناصر تتطلب انتباهك`}
                          />
                        )}
                      </span>
                    </button>
                  );
                })}
              </nav>

              <div className={styles.navActions} ref={navActionsRef}>
                <div
                  className={`${styles.presenceNavChip} ${
                    scenario.activeSessionsCount > 0 ? styles.presenceNavChipActive : ""
                  }`}
                >
                  <span
                    className={`${styles.dot} ${
                      scenario.activeSessionsCount > 0 ? styles.dotGreen : ""
                    }`}
                    aria-hidden="true"
                  />
                  {scenario.activeSessionsCount > 0 ? (
                    <span className={styles.num}>
                      {scenario.activeSessionsCount} جلسة مفتوحة
                    </span>
                  ) : (
                    <span>لا توجد جلسة نشطة</span>
                  )}
                </div>

                <button
                  type="button"
                  onClick={toggleTheme}
                  className={styles.glassCircleBtn}
                  aria-label={
                    mounted && theme === "dark"
                      ? "التبديل إلى الوضع الفاتح"
                      : "التبديل إلى الوضع الداكن"
                  }
                  title={mounted && theme === "dark" ? "الوضع الفاتح" : "الوضع الداكن"}
                >
                  {mounted && theme === "dark" ? (
                    <Sun className="h-4 w-4" />
                  ) : (
                    <Moon className="h-4 w-4" />
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => setAccountMenuOpen((v) => !v)}
                  aria-expanded={accountMenuOpen}
                  aria-haspopup="menu"
                  className={styles.accountPillBtn}
                >
                  <span className={styles.avatarBadge} aria-hidden="true">
                    أ
                  </span>
                  <span>د. أحمد</span>
                  <ChevronDown
                    className={`h-3.5 w-3.5 opacity-70 transition-transform duration-200 ${
                      accountMenuOpen ? "rotate-180" : ""
                    }`}
                    aria-hidden="true"
                  />
                </button>

                <AnimatePresence>
                  {accountMenuOpen && (
                    <motion.div
                      className={styles.accountPopover}
                      role="menu"
                      aria-label="حساب المحاضر في المعاينة"
                      initial={{ opacity: 0, y: -6, scale: 0.96 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, y: -4, scale: 0.97 }}
                      transition={{ duration: 0.16, ease: EASE_STUDIO }}
                    >
                      <div className={styles.popoverIdentity}>
                        <span className={styles.popoverName}>{PREVIEW_INSTRUCTOR.name}</span>
                        <span className={`${styles.popoverEmail} ${styles.bidiLtr}`}>
                          {PREVIEW_INSTRUCTOR.email}
                        </span>
                      </div>
                      <p className={styles.popoverNote}>
                        معاينة تصميمية مستقلة • زر الخروج شكلي ولا ينفّذ تسجيلاً فعلياً.
                      </p>
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => openDestination("logout")}
                        className={styles.popoverLogoutBtn}
                      >
                        تسجيل الخروج
                      </button>
                    </motion.div>
                  )}
                </AnimatePresence>

                <button
                  type="button"
                  onClick={() => setMobileMenuOpen((v) => !v)}
                  aria-expanded={mobileMenuOpen}
                  aria-label={mobileMenuOpen ? "إغلاق القائمة" : "فتح القائمة"}
                  className={`${styles.glassCircleBtn} ${styles.mobileMenuBtn}`}
                >
                  {mobileMenuOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
                </button>
              </div>
            </header>

            <AnimatePresence>
              {mobileMenuOpen && (
                <motion.nav
                  className={styles.mobileNavSheet}
                  aria-label="قائمة الجوال"
                  initial={{ opacity: 0, y: -8, scale: 0.98 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: -6, scale: 0.98 }}
                  transition={{ duration: 0.18, ease: EASE_STUDIO }}
                >
                  {NAV_ITEMS.map((item) => {
                    const isActive = item.id === activeNavId;
                    const showSecurityDot = item.id === "security" && attentionCount > 0;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => openDestination(item.destKey)}
                        className={`${styles.mobileNavRow} ${
                          isActive ? styles.mobileNavRowActive : ""
                        }`}
                      >
                        <span>{item.label}</span>
                        {showSecurityDot && (
                          <span
                            className={
                              scenario.highSecurityAlertsCount > 0
                                ? styles.badgeRed
                                : styles.badgeAmber
                            }
                          >
                            {attentionCount}
                          </span>
                        )}
                      </button>
                    );
                  })}

                  <div className={styles.mobileNavAccount}>
                    <div
                      className={styles.popoverIdentity}
                      style={{ borderBottom: 0, paddingBottom: 0 }}
                    >
                      <span className={styles.popoverName}>{PREVIEW_INSTRUCTOR.name}</span>
                      <span className={`${styles.popoverEmail} ${styles.bidiLtr}`}>
                        {PREVIEW_INSTRUCTOR.email}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => openDestination("logout")}
                      className={styles.popoverLogoutBtn}
                    >
                      تسجيل الخروج
                    </button>
                  </div>
                </motion.nav>
              )}
            </AnimatePresence>
          </motion.div>

          {/* Dismissible Confirmation Toast (State C) */}
          <AnimatePresence>
            {scenario.showConfirmedBanner && !bannerDismissed && (
              <motion.div
                role="status"
                className={styles.confirmToast}
                initial={{ opacity: 0, y: -6, scale: 0.985 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -6, scale: 0.985 }}
                transition={{ duration: 0.2, ease: EASE_STUDIO }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                  <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>تم تأكيد بريدك الإلكتروني وتفعيل حساب المحاضر بنجاح.</span>
                </div>
                <button
                  type="button"
                  onClick={() => setBannerDismissed(true)}
                  className={styles.toastDismiss}
                >
                  إخفاء
                </button>
              </motion.div>
            )}
          </AnimatePresence>

          {/* BAND 1: Unboxed Editorial Header + Integrated Architectural Metric Columns */}
          <AnimatePresence mode="wait">
            <motion.div
              key={scenarioKey}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.24, ease: EASE_STUDIO }}
              style={{ display: "flex", flexDirection: "column", gap: "24px" }}
            >
              <section
                className={styles.editorialBand}
                aria-label="ترحيب المحاضر والمؤشرات الأكاديمية"
              >
                <div className={styles.editorialGreeting}>
                  <div className={styles.editorialKickerRow}>
                    <span className={styles.kickerBadge}>بوابة المحاضر</span>
                    <span className={styles.kickerMeta}>معاينة تصميمية معزولة</span>
                  </div>
                  <h1 className={styles.editorialTitle}>مرحباً، {PREVIEW_INSTRUCTOR.name}</h1>
                  <p className={styles.editorialLead}>
                    متابعة المحاضرات، قوائم الطلاب، وسلامة التحقق في مساحة عمل موحّدة.
                  </p>
                </div>

                {/* Open Architectural Metric Columns (Unboxed!) */}
                <div
                  className={styles.metricColumns}
                  aria-label="ملخص المواد والطلاب والتقارير"
                >
                  <button
                    type="button"
                    onClick={() => openDestination("courses")}
                    className={styles.metricColBtn}
                  >
                    <div className={styles.metricLabelRow}>
                      <span>موادي الدراسية</span>
                      <BookOpen className="h-3.5 w-3.5 opacity-75" aria-hidden="true" />
                    </div>
                    <span className={styles.metricFigure}>{scenario.coursesCount}</span>
                    <span className={styles.metricSub}>إدارة المواد والأرشيف</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => openDestination("students")}
                    className={styles.metricColBtn}
                  >
                    <div className={styles.metricLabelRow}>
                      <span>طلابي</span>
                      <Users className="h-3.5 w-3.5 opacity-75" aria-hidden="true" />
                    </div>
                    <span className={styles.metricFigure}>{scenario.studentsCount}</span>
                    <span className={styles.metricSub}>استيراد Excel والبيانات</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => openDestination("analytics")}
                    className={styles.metricColBtn}
                  >
                    <div className={styles.metricLabelRow}>
                      <span>التقارير</span>
                      <BarChart3 className="h-3.5 w-3.5 opacity-75" aria-hidden="true" />
                    </div>
                    <span className={styles.metricActionLink}>
                      <span>عرض الإحصائيات</span>
                      <ArrowLeft
                        className={`h-3.5 w-3.5 ${styles.arrowGlide}`}
                        aria-hidden="true"
                      />
                    </span>
                    <span className={styles.metricSub}>ملخص الجلسات والحضور</span>
                  </button>
                </div>
              </section>

              {/* BAND 2: Deep Command Monolith + Optical Frosted Glass Attention Rail */}
              <main className={styles.workspaceGrid}>
                {/* Plane 1: Authoritative Session Command Monolith */}
                <section
                  className={`${styles.monolithStage} ${
                    scenario.activeSessionsCount > 0 ? styles.monolithStageActive : ""
                  }`}
                  aria-label="إدارة جلسات الحضور"
                >
                  <div className={styles.monolithTopMeta}>
                    <span
                      className={`${styles.monolithPill} ${
                        scenario.activeSessionsCount > 0 ? styles.monolithPillActive : ""
                      }`}
                    >
                      {scenario.activeSessionsCount > 0 ? (
                        <>
                          <span className={`${styles.dot} ${styles.dotGreen}`} aria-hidden="true" />
                          <span>تستقبل الحضور الآن</span>
                        </>
                      ) : scenario.coursesCount === 0 ? (
                        <span>تهيئة الحساب الجديد</span>
                      ) : (
                        <span>الجلسات والحضور</span>
                      )}
                    </span>

                    <span className={styles.monolithChapterMark}>
                      {scenario.activeSessionsCount > 0
                        ? `جلسات مفتوحة: ${scenario.activeSessionsCount}`
                        : "نظام التحقق بالبصمة والرمز الموقوت"}
                    </span>
                  </div>

                  <div className={styles.monolithCenter}>
                    {scenario.coursesCount === 0 ? (
                      <>
                        <div>
                          <h2 className={styles.monolithHeadline}>ابدأ بإضافة أول مقرر دراسي</h2>
                          <p className={styles.monolithCopy}>
                            لا توجد مقررات نشطة في مساحتك بعد. أنشئ مقررًا جديدًا ثم استورد كشف
                            الطلاب لتصبح جاهزًا لإدارة جلسات الحضور.
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => openDestination("courses")}
                          className={styles.ctaMonolithPrimary}
                        >
                          <span>إضافة أول مادة دراسية</span>
                          <ArrowLeft
                            className={`h-4 w-4 ${styles.arrowGlide}`}
                            aria-hidden="true"
                          />
                        </button>
                      </>
                    ) : scenario.activeSessionsCount > 0 ? (
                      <>
                        <div>
                          <h2 className={styles.monolithHeadline}>يوجد الآن جلسة حضور نشطة</h2>
                          <p className={styles.monolithCopy}>
                            توجد جلسة مفتوحة لاستقبال تسجيلات الطلاب. انتقل إلى صفحة الجلسات
                            لمتابعة الحضور اللحظي أو إدارة وقت الإغلاق.
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => openDestination("attendance")}
                          className={styles.ctaMonolithGreen}
                        >
                          <span>متابعة الجلسة النشطة</span>
                          <ArrowLeft
                            className={`h-4 w-4 ${styles.arrowGlide}`}
                            aria-hidden="true"
                          />
                        </button>
                      </>
                    ) : (
                      <>
                        <div>
                          <h2 className={styles.monolithHeadline}>لا توجد جلسة نشطة في هذه اللحظة</h2>
                          <p className={styles.monolithCopy}>
                            مقرراتك وقوائم طلابك جاهزة. يمكنك استعراض سجل المحاضرات السابقة أو فتح
                            جلسة حضور جديدة من صفحة الجلسات.
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => openDestination("attendance")}
                          className={styles.ctaMonolithPrimary}
                        >
                          <span>الانتقال إلى الجلسات</span>
                          <ArrowLeft
                            className={`h-4 w-4 ${styles.arrowGlide}`}
                            aria-hidden="true"
                          />
                        </button>
                      </>
                    )}
                  </div>

                  <div className={styles.monolithFooterStrip}>
                    <span className={styles.monolithFooterNote}>
                      {scenario.coursesCount > 0
                        ? `المساحة النشطة: ${scenario.coursesCount} مقررات • ${scenario.studentsCount} طالب`
                        : "بانتظار إعداد المقرر الدراسي الأول"}
                    </span>
                    <button
                      type="button"
                      onClick={() => openDestination("analytics")}
                      className={styles.monolithSecondaryLink}
                    >
                      <span>سجل الإحصائيات</span>
                      <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </section>

                {/* Plane 2: Optical Frosted Glass Contextual Attention Rail */}
                <aside className={styles.glassRail} aria-label="تنبيهات الأمان وطلبات الاستعادة">
                  <div className={styles.railHead}>
                    <h2 className={styles.railTitle}>يتطلب انتباهك</h2>
                    <span className={`${styles.railCounter} ${styles.num}`}>
                      {attentionCount > 0 ? `${attentionCount} قيد المتابعة` : "مستقر"}
                    </span>
                  </div>

                  <div className={styles.railList}>
                    {attentionCount === 0 ? (
                      <div className={styles.inspectRow}>
                        <div className={styles.inspectTop}>
                          <div className={styles.inspectTitleGroup}>
                            <span className={styles.iconWellCalm} aria-hidden="true">
                              <ShieldCheck className="h-4 w-4" />
                            </span>
                            <h3 className={styles.inspectHeading}>الوضع الأمني مستقر</h3>
                          </div>
                          <span className={styles.badgeCalm}>0 معلّق</span>
                        </div>
                        <p className={styles.inspectCopy}>
                          لا توجد تنبيهات عالية الخطورة غير مراجعة ولا طلبات استعادة بصمة بانتظار
                          الاعتماد.
                        </p>
                        <div className={styles.inspectFoot}>
                          <span className={styles.inspectMetaLabel}>سجل الأمان متاح للمراجعة</span>
                          <button
                            type="button"
                            onClick={() => openDestination("security")}
                            className={styles.glassActionLink}
                          >
                            <span>عرض السجل</span>
                            <ArrowLeft
                              className={`h-3.5 w-3.5 ${styles.arrowGlide}`}
                              aria-hidden="true"
                            />
                          </button>
                        </div>
                      </div>
                    ) : (
                      <>
                        {/* High-Severity Security Alerts */}
                        <article className={styles.inspectRow}>
                          <div className={styles.inspectTop}>
                            <div className={styles.inspectTitleGroup}>
                              <span
                                className={
                                  scenario.highSecurityAlertsCount > 0
                                    ? styles.iconWellRed
                                    : styles.iconWellCalm
                                }
                                aria-hidden="true"
                              >
                                <ShieldAlert className="h-4 w-4" />
                              </span>
                              <h3 className={styles.inspectHeading}>تنبيهات الأمان</h3>
                            </div>
                            <span
                              className={`${
                                scenario.highSecurityAlertsCount > 0
                                  ? styles.badgeRed
                                  : styles.badgeCalm
                              } ${styles.num}`}
                            >
                              {scenario.highSecurityAlertsCount > 0
                                ? `${scenario.highSecurityAlertsCount} عالي الخطورة`
                                : "0 عالي الخطورة"}
                            </span>
                          </div>
                          <p className={styles.inspectCopy}>
                            {scenario.highSecurityAlertsCount > 0
                              ? `تم رصد ${scenario.highSecurityAlertsCount} حدث أمني عالي الخطورة لم يُراجع بعد في مركز الأمان.`
                              : "لا توجد تنبيهات أمنية عالية الخطورة غير مراجعة."}
                          </p>
                          <div className={styles.inspectFoot}>
                            <span className={styles.inspectMetaLabel}>
                              {scenario.highSecurityAlertsCount > 0 ? "يتطلب فحص المحاضر" : "سليم"}
                            </span>
                            <button
                              type="button"
                              onClick={() => openDestination("security")}
                              className={styles.glassActionLink}
                            >
                              <span>مراجعة</span>
                              <ArrowLeft
                                className={`h-3.5 w-3.5 ${styles.arrowGlide}`}
                                aria-hidden="true"
                              />
                            </button>
                          </div>
                        </article>

                        {/* Pending Passkey Recovery Requests */}
                        <article className={styles.inspectRow}>
                          <div className={styles.inspectTop}>
                            <div className={styles.inspectTitleGroup}>
                              <span
                                className={
                                  scenario.pendingRecoveriesCount > 0
                                    ? styles.iconWellAmber
                                    : styles.iconWellCalm
                                }
                                aria-hidden="true"
                              >
                                <KeyRound className="h-4 w-4" />
                              </span>
                              <h3 className={styles.inspectHeading}>طلبات استعادة البصمة</h3>
                            </div>
                            <span
                              className={`${
                                scenario.pendingRecoveriesCount > 0
                                  ? styles.badgeAmber
                                  : styles.badgeCalm
                              } ${styles.num}`}
                            >
                              {scenario.pendingRecoveriesCount > 0
                                ? `${scenario.pendingRecoveriesCount} بانتظار المراجعة`
                                : "0 معلّق"}
                            </span>
                          </div>
                          <p className={styles.inspectCopy}>
                            {scenario.pendingRecoveriesCount > 0
                              ? "طلبات إعادة ربط أجهزة طلاب تحتاج التحقق والموافقة من المحاضر."
                              : "لا توجد طلبات استعادة بصمة بانتظار المراجعة."}
                          </p>
                          <div className={styles.inspectFoot}>
                            <span className={styles.inspectMetaLabel}>موافقة تحقق الهوية</span>
                            <button
                              type="button"
                              onClick={() => openDestination("recovery")}
                              className={styles.glassActionLink}
                            >
                              <span>مراجعة</span>
                              <ArrowLeft
                                className={`h-3.5 w-3.5 ${styles.arrowGlide}`}
                                aria-hidden="true"
                              />
                            </button>
                          </div>
                        </article>
                      </>
                    )}
                  </div>

                  <div className={styles.railFootNote}>
                    بيانات تجريبية للمعاينة البصرية فقط • لا تعكس سجلات حية
                  </div>
                </aside>
              </main>
            </motion.div>
          </AnimatePresence>
        </div>

        {/* Discreet Bottom Stage Dock (Fixed on Desktop, Non-Occluding In-Flow on Mobile) */}
        <aside className={styles.stageDockWrap} aria-label="تبديل حالات المعاينة">
          <div className={styles.stageDock}>
            <span className={styles.dockPrefix}>حالات المعاينة:</span>
            {(Object.keys(PREVIEW_SCENARIOS) as ScenarioKey[]).map((key) => {
              const isSelected = scenarioKey === key;
              return (
                <button
                  key={key}
                  type="button"
                  data-preview-state={key}
                  onClick={() => selectScenario(key)}
                  className={`${styles.dockChip} ${isSelected ? styles.dockChipActive : ""}`}
                >
                  {isSelected && (
                    <motion.span
                      layoutId="preview-dock-active-pill"
                      className={styles.dockActivePill}
                      transition={{ type: "spring", stiffness: 430, damping: 34 }}
                      aria-hidden="true"
                    />
                  )}
                  <span style={{ position: "relative", zIndex: 1 }}>
                    {PREVIEW_SCENARIOS[key].label}
                  </span>
                </button>
              );
            })}
          </div>
        </aside>

        {/* Floating Glass Destination Preview Dialog */}
        <AnimatePresence>
          {activeDest && (
            <motion.div
              className={styles.dialogScrim}
              role="dialog"
              aria-modal="true"
              aria-labelledby="preview-dest-title"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.16, ease: EASE_STUDIO }}
              onClick={(e) => {
                if (e.target === e.currentTarget) setActiveDest(null);
              }}
            >
              <motion.div
                className={styles.dialogGlass}
                initial={{ opacity: 0, y: 12, scale: 0.96 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 8, scale: 0.97 }}
                transition={{ duration: 0.2, ease: EASE_STUDIO }}
              >
                <h2
                  id="preview-dest-title"
                  style={{ margin: "0 0 8px", fontSize: "18px", fontWeight: 800 }}
                >
                  معاينة الوجهة — {activeDest.title}
                </h2>
                <p style={{ margin: "0 0 10px", fontSize: "13.5px", color: "var(--ink-2)" }}>
                  {activeDest.note}
                </p>
                <p style={{ margin: "0 0 18px", fontSize: "12.5px", color: "var(--ink-3)" }}>
                  المسار في التطبيق:{" "}
                  <span className={styles.bidiLtr} style={{ fontWeight: 700, color: "var(--ink)" }}>
                    {activeDest.targetPath}
                  </span>
                </p>
                <button
                  type="button"
                  onClick={() => setActiveDest(null)}
                  className={styles.dialogCloseBtn}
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
