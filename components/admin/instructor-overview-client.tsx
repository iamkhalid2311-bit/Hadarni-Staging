"use client";

import React, { useState } from "react";
import Link from "next/link";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowLeft,
  BarChart3,
  BookOpen,
  CalendarClock,
  CheckCircle2,
  KeyRound,
  ShieldAlert,
  ShieldCheck,
  Users,
} from "lucide-react";
import { useTerminology } from "@/components/terminology-provider";
import { InstructorShellChrome } from "@/components/admin/instructor-shell-chrome";
import { NavLinkStatusIndicator } from "@/components/ui/loading";
import { ROUTES } from "@/lib/routes";
import styles from "@/app/instructor/instructor-overview.module.css";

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
  const scopeKey = email ? `account:${email.trim().toLowerCase()}` : "account:anon";
  const { terms } = useTerminology(scopeKey);
  const [bannerDismissed, setBannerDismissed] = useState(false);

  const displayName = name || terms.defaultDisplayName;
  const hasHighCountError = unreviewedHighCountError || unreviewedHighCount === null;
  const safeHighCount = hasHighCountError ? 0 : unreviewedHighCount;
  const attentionTotal = hasHighCountError ? null : safeHighCount + pendingRecoveriesCount;
  const recoveryHref = `${ROUTES.instructorSecurity}?tab=recovery`;

  return (
    <InstructorShellChrome
      name={name}
      email={email}
      logoutForm={logoutForm}
      securityBadgeCount={hasHighCountError ? null : attentionTotal}
      securityBadgeTone={safeHighCount > 0 ? "red" : "amber"}
    >
      <div className={styles.topUtilityBar}>
              <div className={styles.breadcrumbGroup}>
                <span className={styles.breadcrumbRoot}>{terms.dashboard.eyebrow}</span>
                <span className={styles.breadcrumbSep} aria-hidden="true">
                  /
                </span>
                <span style={{ fontSize: "13px", color: "var(--hd-ink-3)" }}>
                  {terms.nav.overview}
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

            <section className={styles.heroTitleBlock} aria-label={terms.dashboard.eyebrow}>
              <h1 className={styles.heroTitle}>
                {terms.dashboard.greetingPrefix}، {displayName}
              </h1>
              <p className={styles.heroSubtitle}>{terms.dashboard.subtitle}</p>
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
    </InstructorShellChrome>
  );
}
