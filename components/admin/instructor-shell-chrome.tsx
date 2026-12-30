"use client";

import React, { useEffect, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { AnimatePresence, MotionConfig, motion } from "framer-motion";
import {
  BarChart3,
  BookOpen,
  CalendarClock,
  ChevronDown,
  ChevronUp,
  Bell,
  Calendar,
  KeyRound,
  Settings,
  LayoutDashboard,
  Menu,
  Moon,
  ShieldAlert,
  Sun,
  Users,
  X,
} from "lucide-react";
import { useTheme } from "@/components/theme-provider";
import {
  TerminologyScopeProvider,
  useTerminology,
} from "@/components/terminology-provider";
import { createBrowserSupabaseClient } from "@/lib/supabase/client";
import {
  PROFESSIONAL_TITLE_OPTIONS,
  type ProfessionalTitle,
} from "@/lib/terminology";
import { NavLinkStatusIndicator } from "@/components/ui/loading";
import { HadarniBrandMark } from "@/components/ui/hadarni-brand-mark";
import { ModalDialog, MODAL_MUTED_TEXT_CLASS } from "@/components/ui/modal-dialog";
import { ChangePasswordSection } from "@/components/auth/change-password-section";
import { ROUTES } from "@/lib/routes";
import styles from "@/app/instructor/instructor-overview.module.css";

const subscribeNoop = () => () => {};
const EASE_SMOOTH = [0.22, 1, 0.36, 1] as const;

const SIDEBAR_ITEMS = [
  { href: ROUTES.instructor, key: "overview" as const, exact: true, icon: "overview" as const },
  { href: ROUTES.instructorCourses, key: "courses" as const, exact: false, icon: "courses" as const },
  { href: ROUTES.instructorStudents, key: "students" as const, exact: false, icon: "students" as const },
  { href: ROUTES.instructorAttendance, key: "attendance" as const, exact: false, icon: "attendance" as const },
  { href: ROUTES.instructorSecurity, key: "security" as const, exact: false, icon: "security" as const },
  { href: ROUTES.instructorAnalytics, key: "analytics" as const, exact: false, icon: "analytics" as const },
];

function renderNavIcon(icon: (typeof SIDEBAR_ITEMS)[number]["icon"]) {
  switch (icon) {
    case "overview":
      return <LayoutDashboard className="h-4 w-4" aria-hidden="true" />;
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

export interface InstructorShellChromeProps {
  name: string;
  email: string;
  logoutForm: React.ReactNode;
  securityBadgeCount?: number | null;
  securityBadgeTone?: "red" | "amber";
  children: React.ReactNode;
}

/**
 * Single unified Instructor workspace shell shared by `/instructor` and all
 * `/instructor/*` subpages. Owns the 248px RTL desktop floating glass sidebar,
 * 1320px frame, mobile top bar + drawer, theme toggle, account popover,
 * scope-isolated terminology selector, and password change dialog.
 */
export function InstructorShellChrome({
  name,
  email,
  logoutForm,
  securityBadgeCount = null,
  securityBadgeTone = "amber",
  children,
}: InstructorShellChromeProps) {
  const pathname = usePathname();
  const { theme, toggleTheme } = useTheme();
  const scopeKey = email ? `account:${email.trim().toLowerCase()}` : "account:anon";
  const { professionalTitle, setProfessionalTitle, clearTerminology, terms } =
    useTerminology(scopeKey);
  const mounted = useSyncExternalStore(
    subscribeNoop,
    () => true,
    () => false
  );

  const [accountOpen, setAccountOpen] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [coursesExpanded, setCoursesExpanded] = useState(true);
  const [passwordModalOpen, setPasswordModalOpen] = useState(false);
  const accountAreaRef = useRef<HTMLDivElement | null>(null);
  const notificationsRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setAccountOpen(false);
        setNotificationsOpen(false);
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
      if (
        notificationsOpen &&
        notificationsRef.current &&
        !notificationsRef.current.contains(e.target as Node)
      ) {
        setNotificationsOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("pointerdown", onPointerDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("pointerdown", onPointerDown);
    };
  }, [accountOpen, notificationsOpen]);

  useEffect(() => {
    let active = true;
    const supabase = createBrowserSupabaseClient();
    supabase.auth.getUser().then((res: { data?: { user?: { user_metadata?: Record<string, unknown> } | null } }) => {
      if (!active) return;
      const url = res?.data?.user?.user_metadata?.avatar_url;
      if (typeof url === "string" && url.length > 0) {
        setAvatarUrl(url);
      }
    });
    const onProfileUpdated = (e: Event) => {
      const detail = (e as CustomEvent<{ avatarUrl?: string | null }>).detail;
      if (detail && typeof detail.avatarUrl === "string") {
        setAvatarUrl(detail.avatarUrl);
      }
    };
    window.addEventListener("hadarni-profile-updated", onProfileUpdated);
    return () => {
      active = false;
      window.removeEventListener("hadarni-profile-updated", onProfileUpdated);
    };
  }, []);

  const displayName = name || terms.defaultDisplayName;
  const avatarInitial = displayName.trim().charAt(0) || "م";
  const isItemActive = (href: string, exact: boolean) =>
    exact ? pathname === href : pathname === href || pathname.startsWith(`${href}/`);
  const showSecurityBadge =
    typeof securityBadgeCount === "number" && securityBadgeCount > 0;

  return (
    <TerminologyScopeProvider scopeKey={scopeKey}>
      <MotionConfig reducedMotion="user">
        <div className={styles.shell}>
          <div className={styles.frame}>
            {/* Desktop Floating Glass Sidebar */}
            <aside className={styles.sidebarWrap} aria-label={terms.portalAriaLabel}>
              <div className={styles.sidebarGlass}>
                <div>
                  <div className={styles.brandHeader}>
                    <Link
                      href={ROUTES.instructor}
                      className={styles.brandLink}
                      aria-label={terms.portalAriaLabel}
                    >
                      <HadarniBrandMark size={38} layout="horizontal" priority />
                    </Link>
                  </div>

                  <nav className={styles.sideNav} aria-label={terms.portalAriaLabel}>
                    <Link
                      href={ROUTES.instructor}
                      className={`${styles.sideNavItem} ${
                        isItemActive(ROUTES.instructor, true)
                          ? styles.sideNavItemActive
                          : ""
                      }`}
                    >
                      <span className={styles.sideNavInner}>
                        {renderNavIcon("overview")}
                        <span>{terms.nav.overview}</span>
                      </span>
                      <NavLinkStatusIndicator />
                    </Link>

                    <div>
                      <button
                        type="button"
                        onClick={() => setCoursesExpanded((v) => !v)}
                        className={styles.sideNavItem}
                      >
                        <span className={styles.sideNavInner}>
                          {renderNavIcon("courses")}
                          <span>المقررات والعمليات</span>
                        </span>
                        {coursesExpanded ? (
                          <ChevronUp className="h-3.5 w-3.5 opacity-60" aria-hidden="true" />
                        ) : (
                          <ChevronDown className="h-3.5 w-3.5 opacity-60" aria-hidden="true" />
                        )}
                      </button>

                      {coursesExpanded && (
                        <div className={styles.treeList}>
                          {SIDEBAR_ITEMS.filter(
                            (i) =>
                              i.key === "courses" ||
                              i.key === "students" ||
                              i.key === "attendance"
                          ).map((item) => {
                            const active = isItemActive(item.href, item.exact);
                            return (
                              <div key={item.href} className={styles.treeItemWrap}>
                                <Link
                                  href={item.href}
                                  className={`${styles.sideNavItem} ${
                                    active ? styles.sideNavItemActive : ""
                                  }`}
                                  style={{ minHeight: "36px", fontSize: "13px" }}
                                >
                                  <span className={styles.sideNavInner}>
                                    <span>{terms.nav[item.key]}</span>
                                  </span>
                                  <NavLinkStatusIndicator />
                                </Link>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    {SIDEBAR_ITEMS.filter(
                      (i) => i.key === "security" || i.key === "analytics"
                    ).map((item) => {
                      const active = isItemActive(item.href, item.exact);
                      const hasBadge = item.icon === "security" && showSecurityBadge;
                      return (
                        <Link
                          key={item.href}
                          href={item.href}
                          className={`${styles.sideNavItem} ${
                            active ? styles.sideNavItemActive : ""
                          }`}
                        >
                          <span className={styles.sideNavInner}>
                            {renderNavIcon(item.icon)}
                            <span>{terms.nav[item.key]}</span>
                          </span>
                          <span style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
                            {hasBadge && (
                              <span
                                className={`${styles.sideNavCount} ${
                                  securityBadgeTone === "red"
                                    ? styles.countRed
                                    : styles.countAmber
                                }`}
                              >
                                {securityBadgeCount}
                              </span>
                            )}
                            <NavLinkStatusIndicator />
                          </span>
                        </Link>
                      );
                    })}
                  </nav>
                </div>
              </div>
            </aside>

            {/* Mobile Floating Top Bar (<1024px) */}
            <header className={styles.mobileTopBar} aria-label="شريط الجوال">
              <Link
                href={ROUTES.instructor}
                className={styles.brandLink}
                aria-label="العودة إلى الرئيسية"
              >
                <HadarniBrandMark size={38} priority />
                <span className={styles.brandRole}>{terms.workspaceBadge}</span>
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

            {/* Main Workspace Content */}
            <main className={styles.contentRegion}>
              {/* Platform-Wide Top Bar: Day/Date Pill + Notifications Bell */}
              <div className="flex items-center justify-between gap-3 pt-1">
                {mounted ? (
                  <div className="inline-flex items-center gap-2 rounded-full border border-[var(--hd-border)] bg-[var(--hd-surface)] px-3.5 py-1.5 text-xs font-bold text-[var(--hd-ink-muted)] shadow-2xs">
                    <Calendar className="h-3.5 w-3.5 text-[#2a85ff]" aria-hidden="true" />
                    <span>
                      {new Intl.DateTimeFormat("ar-EG", {
                        weekday: "long",
                        day: "numeric",
                        month: "long",
                        year: "numeric",
                      }).format(new Date())}
                    </span>
                  </div>
                ) : (
                  <div />
                )}
                <div className="flex items-center gap-2">
                  {/* User Account Icon + Popover (Rightmost in RTL) */}
                  <div ref={accountAreaRef} className="relative">
                    <button
                      type="button"
                      onClick={() => {
                        setNotificationsOpen(false);
                        setAccountOpen((v) => !v);
                      }}
                      aria-expanded={accountOpen}
                      aria-haspopup="menu"
                      aria-label="حساب المحاضر"
                      className="inline-flex h-10 w-10 overflow-hidden items-center justify-center rounded-full border border-[var(--hd-border)] bg-[var(--hd-accent-soft)] text-sm font-extrabold text-[var(--hd-accent)] shadow-2xs hover:opacity-90 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--hd-accent)]"
                    >
                      {avatarUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={avatarUrl}
                          alt={displayName}
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        avatarInitial
                      )}
                    </button>

                    <AnimatePresence>
                      {accountOpen && (
                        <motion.div
                          role="menu"
                          aria-label="بيانات الحساب"
                          initial={{ opacity: 0, y: 6, scale: 0.97 }}
                          animate={{ opacity: 1, y: 0, scale: 1 }}
                          exit={{ opacity: 0, y: 4, scale: 0.98 }}
                          transition={{ duration: 0.14, ease: EASE_SMOOTH }}
                          className="absolute end-0 top-12 z-50 w-64 max-w-[calc(100vw-2rem)] rounded-[20px] border border-[var(--hd-border)] bg-[var(--hd-surface)] p-4 shadow-xl text-start"
                        >
                          <div className="border-b border-[var(--hd-border)] pb-3 mb-3 space-y-0.5">
                            <p className="text-sm font-extrabold text-[var(--hd-ink)] truncate">
                              {displayName}
                            </p>
                            <p className="text-xs text-[var(--hd-ink-muted)] truncate" dir="ltr">
                              {email}
                            </p>
                          </div>
                          <Link
                            href="/instructor/settings"
                            role="menuitem"
                            onClick={() => setAccountOpen(false)}
                            className="mb-2 inline-flex w-full min-h-[38px] items-center justify-center gap-2 rounded-full border border-[var(--hd-border)] bg-[var(--hd-surface-muted)] px-3 py-2 text-xs font-bold text-[var(--hd-ink)] hover:bg-black/5 dark:hover:bg-white/10 transition"
                          >
                            <Settings className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>إعدادات الحساب</span>
                          </Link>
                          <div onSubmit={() => clearTerminology()}>{logoutForm}</div>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>

                  {/* Theme Toggle Icon (Center) */}
                  <button
                    type="button"
                    onClick={toggleTheme}
                    aria-label={
                      mounted && theme === "dark"
                        ? "التبديل إلى الوضع الفاتح"
                        : "التبديل إلى الوضع الداكن"
                    }
                    className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-[var(--hd-border)] bg-[var(--hd-surface)] text-[var(--hd-ink)] shadow-2xs hover:bg-black/5 dark:hover:bg-white/10 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--hd-accent)]"
                  >
                    {mounted && theme === "dark" ? (
                      <Sun className="h-4 w-4" aria-hidden="true" />
                    ) : (
                      <Moon className="h-4 w-4" aria-hidden="true" />
                    )}
                  </button>

                  {/* Notifications Bell (Leftmost in RTL) */}
                  <div ref={notificationsRef} className="relative">
                    <button
                      type="button"
                      onClick={() => {
                        setAccountOpen(false);
                        setNotificationsOpen((v) => !v);
                      }}
                      aria-expanded={notificationsOpen}
                      aria-label="إشعارات المنصة"
                      className="relative inline-flex h-10 w-10 items-center justify-center rounded-full border border-[var(--hd-border)] bg-[var(--hd-surface)] text-[var(--hd-ink)] shadow-2xs hover:bg-black/5 dark:hover:bg-white/10 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--hd-accent)]"
                    >
                      <Bell className="h-4 w-4" aria-hidden="true" />
                      {showSecurityBadge && (
                        <span
                          aria-hidden="true"
                          className="absolute top-2 end-2 h-2 w-2 rounded-full bg-[#2a85ff] ring-2 ring-[var(--hd-surface)]"
                        />
                      )}
                    </button>

                    <AnimatePresence>
                      {notificationsOpen && (
                        <motion.div
                          role="dialog"
                          aria-label="إشعارات المنصة"
                          initial={{ opacity: 0, y: 6, scale: 0.97 }}
                          animate={{ opacity: 1, y: 0, scale: 1 }}
                          exit={{ opacity: 0, y: 4, scale: 0.98 }}
                          transition={{ duration: 0.14, ease: EASE_SMOOTH }}
                          className="absolute end-0 top-12 z-50 w-80 max-w-[calc(100vw-2rem)] rounded-[20px] border border-[var(--hd-border)] bg-[var(--hd-surface)] p-4 shadow-xl text-start"
                        >
                          <div className="flex items-center justify-between border-b border-[var(--hd-border)] pb-3 mb-3">
                            <span className="text-sm font-extrabold text-[var(--hd-ink)]">
                              إشعارات المنصة
                            </span>
                            {showSecurityBadge && (
                              <span className="inline-flex min-w-[21px] h-[21px] items-center justify-center rounded-[7px] bg-[#ffbc99] px-[5px] text-[15px] font-extrabold leading-none text-[#1a1d1f] tabular-nums">
                                {securityBadgeCount}
                              </span>
                            )}
                          </div>

                          {showSecurityBadge ? (
                            <Link
                              href="/instructor/security"
                              onClick={() => setNotificationsOpen(false)}
                              className="block rounded-2xl border border-[var(--hd-border)] bg-[var(--hd-surface-muted)] p-3 text-xs hover:border-[#2a85ff]/40 transition"
                            >
                              <p className="font-bold text-[var(--hd-ink)]">
                                تنبيهات أمنية تتطلب المراجعة
                              </p>
                              <p className="mt-1 text-[var(--hd-ink-muted)]">
                                يوجد {securityBadgeCount} حدث أمني غير مراجع في مركز الأمان.
                              </p>
                            </Link>
                          ) : (
                            <p className="py-6 text-center text-xs text-[var(--hd-ink-muted)]">
                              لا توجد إشعارات جديدة على مستوى المنصة حالياً.
                            </p>
                          )}
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                </div>
              </div>

              <div className="w-full min-w-0">{children}</div>
            </main>
          </div>

          {/* Mobile Drawer Sheet */}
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
                      <span className="inline-flex items-center gap-2.5">
                        <HadarniBrandMark size={38} />
                        <span className={styles.brandRole}>{terms.workspaceBadge}</span>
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
                      {SIDEBAR_ITEMS.map((item) => {
                        const active = isItemActive(item.href, item.exact);
                        const hasBadge = item.icon === "security" && showSecurityBadge;
                        return (
                          <Link
                            key={item.href}
                            href={item.href}
                            onClick={() => setMobileOpen(false)}
                            className={`${styles.sideNavItem} ${
                              active ? styles.sideNavItemActive : ""
                            }`}
                            style={{ minHeight: "44px" }}
                          >
                            <span className={styles.sideNavInner}>
                              {renderNavIcon(item.icon)}
                              <span>{terms.nav[item.key]}</span>
                            </span>
                            <span style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
                              {hasBadge && (
                                <span
                                  className={`${styles.sideNavCount} ${
                                    securityBadgeTone === "red"
                                      ? styles.countRed
                                      : styles.countAmber
                                  }`}
                                >
                                  {securityBadgeCount}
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
                    <div
                      className={styles.popoverHeader}
                      style={{ borderBottom: 0, paddingBottom: 0, marginBottom: 0 }}
                    >
                      <span className={styles.popoverName}>{displayName}</span>
                      <span className={`${styles.popoverEmail} ${styles.bidiLtr}`}>
                        {email}
                      </span>
                    </div>
                    <div>
                      <label
                        htmlFor="mobile-professional-title"
                        className="mb-1 block text-[11px] font-bold text-[var(--hd-ink-muted)]"
                      >
                        الصفة المهنية (للعرض فقط)
                      </label>
                      <select
                        id="mobile-professional-title"
                        value={professionalTitle}
                        onChange={(e) =>
                          setProfessionalTitle(e.target.value as ProfessionalTitle)
                        }
                        className="hd-input h-10 w-full rounded-[10px] px-2.5 text-xs font-semibold"
                      >
                        {PROFESSIONAL_TITLE_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setMobileOpen(false);
                        setPasswordModalOpen(true);
                      }}
                      className="inline-flex w-full min-h-[44px] items-center justify-center gap-2 rounded-[10px] border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 px-3 py-2 text-sm font-bold text-slate-900 dark:text-slate-100 hover:bg-slate-200 dark:hover:bg-slate-700 transition"
                    >
                      <KeyRound className="h-4 w-4" aria-hidden="true" />
                      <span>تغيير كلمة المرور</span>
                    </button>
                    <div onSubmit={() => clearTerminology()}>{logoutForm}</div>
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
              onClose={() => setPasswordModalOpen(false)}
              closeOnBackdrop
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
    </TerminologyScopeProvider>
  );
}
