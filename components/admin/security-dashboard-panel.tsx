"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Eye,
  FileWarning,
  History,
  KeyRound,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  X,
} from "lucide-react";
import {
  decideFirstEnrollmentRequestAction,
  decideRecoveryRequestAction,
  getInstructorEnrollmentRequestsAction,
  getInstructorSecurityDashboardAction,
  getSessionSecurityReportAction,
  getStudentTrustHistoryAction,
  reviewSecurityAlertAction,
  type GroupedSecurityAlertItem,
  type InstructorEnrollmentRequestItem,
  type InstructorRecoveryRequestItem,
  type InstructorSecurityEventItem,
  type SecurityDashboardFilters,
  type SessionSecurityReportData,
  type StudentTrustHistoryDetail,
  type StudentTrustOverviewItem,
} from "@/app/admin/security/actions";
import {
  ModalDialog,
  MODAL_CANCEL_BUTTON_CLASS,
  MODAL_INPUT_CLASS,
  MODAL_MUTED_TEXT_CLASS,
} from "@/components/ui/modal-dialog";
import { LoadingSpinner } from "@/components/ui/loading";
import type { SecurityEventType, SecurityRiskLevel } from "@/lib/database.types";

interface InitialDashboardData {
  error?: string;
  metrics: {
    totalEvents: number;
    unreviewedAlerts: number;
    highRiskEvents: number;
    mediumRiskEvents: number;
    lowRiskEvents: number;
    pendingRecoveries: number;
    pendingEnrollments: number;
    revokedOrReboundCount: number;
    boundStudentsCount: number;
  };
  events: InstructorSecurityEventItem[];
  groupedAlerts: GroupedSecurityAlertItem[];
  recoveryRequests: InstructorRecoveryRequestItem[];
  enrollmentRequests: InstructorEnrollmentRequestItem[];
  studentTrustList: StudentTrustOverviewItem[];
  sessions: Array<{
    id: string;
    course_id: string;
    course_title: string;
    opened_at: string;
    is_active: boolean;
  }>;
}

const EVENT_TYPE_LABELS: Record<SecurityEventType, string> = {
  CREDENTIAL_REGISTERED: "تسجيل مفتاح جهاز",
  CREDENTIAL_AUTHENTICATED: "توثيق ناجح",
  CREDENTIAL_AUTHENTICATION_FAILED: "فشل توثيق",
  CREDENTIAL_IDENTITY_MISMATCH: "عدم تطابق هوية المفتاح",
  MULTI_IDENTITY_ATTEMPT: "محاولة تعدد هويات بمفتاح واحد",
  CHALLENGE_REPLAY_ATTEMPT: "إعادة استخدام / تلاعب بتحدي",
  SESSION_LOCK_VIOLATION: "محاولة تجاوز قفل الجلسة",
  CREDENTIAL_REVOKED: "إلغاء مفتاح جهاز",
  RECOVERY_REQUESTED: "طلب استعادة مفتاح",
  RECOVERY_APPROVED: "اعتماد استعادة مفتاح",
  RECOVERY_REJECTED: "رفض استعادة مفتاح",
  CREDENTIAL_REBOUND: "إعادة ربط مفتاح جديد",
  RATE_LIMIT_TRIGGERED: "تجاوز حد المحاولات",
  SUSPICIOUS_ATTENDANCE_ACTIVITY: "نشاط حضور مريب",
  ATTESTATION_UNAVAILABLE: "غياب شهادة العتاد",
  ATTESTATION_VALIDATION_FAILED: "فشل فحص شهادة العتاد",
  QR_ADMISSION_GRANTED: "قبول دخول عبر QR",
  QR_ADMISSION_DENIED: "رفض دخول QR",
  CONTINUATION_ISSUED: "إصدار تفويض متابعة",
  CONTINUATION_DENIED: "رفض تفويض متابعة",
  CONTINUATION_REVOKED: "إلغاء تفويض متابعة",
  CHALLENGE_CREATED: "إنشاء تحدي حضور",
  CHALLENGE_CONSUMED: "استهلاك تحدي حضور",
  CHALLENGE_EXPIRED: "انتهاء صلاحية تحدي",
  CHALLENGE_CONFLICT: "حماية من تعارض تحدي متزامن",
  ENROLLMENT_REQUESTED: "طلب تسجيل جهاز أول",
  ENROLLMENT_APPROVED: "اعتماد تسجيل جهاز أول",
  ENROLLMENT_REJECTED: "رفض تسجيل جهاز أول",
  ENROLLMENT_EXPIRED: "انتهاء مهلة تسجيل أول",
  ENROLLMENT_DENIED: "منع تسجيل غير مصرح به",
};

const RECOVERY_CATEGORY_LABELS: Record<string, string> = {
  browser_data_cleared: "مسح بيانات المتصفح",
  passkey_deleted: "حذف مفتاح المرور (Passkey)",
  phone_changed: "تغيير الهاتف",
  synced_account_lost: "فقدان حساب المزامنة السحابي",
  other: "سبب آخر",
};

const ATTESTATION_LABELS: Record<string, string> = {
  hardware_backed: "شهادة عتاد موثقة بسلسلة ثقة",
  validated: "توقيع مصادقة ذاتية متحقق منه",
  unverified: "سلسلة شهادة غير موثقة بجذر FIDO MDS",
  self_attested_x5c: "شهادة X.509 موقعة ذاتياً (غير موثقة بجذر)",
  unavailable: "بدون شهادة عتاد (none)",
  unsupported_format: "صيغة جهاز غير مدعومة للفحص الكامل",
  not_requested: "لم تُطلب شهادة",
  unknown: "مستوى ضمان غير معروف",
};

function riskBadge(risk: SecurityRiskLevel) {
  if (risk === "HIGH") {
    return (
      <span className="inline-flex items-center gap-1 rounded-md bg-red-500/15 px-2.5 py-0.5 text-xs font-extrabold text-red-600 dark:text-red-300">
        عالي الخطورة (HIGH)
      </span>
    );
  }
  if (risk === "MEDIUM") {
    return (
      <span className="inline-flex items-center gap-1 rounded-md bg-amber-500/15 px-2.5 py-0.5 text-xs font-extrabold text-amber-700 dark:text-amber-300">
        متوسط (MEDIUM)
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-md bg-slate-500/15 px-2.5 py-0.5 text-xs font-bold text-slate-600 dark:text-slate-300">
      منخفض (LOW)
    </span>
  );
}

export function SecurityDashboardPanel({
  initialData,
  initialTab = "alerts",
  initialSessionReport = null,
  initialSessionId = "",
}: {
  initialData: InitialDashboardData;
  initialTab?: "alerts" | "recovery" | "enrollment" | "trust" | "report";
  initialSessionReport?: SessionSecurityReportData | null;
  initialSessionId?: string;
}) {
  const [data, setData] = useState<InitialDashboardData>(initialData);
  const [tab, setTab] = useState<"alerts" | "recovery" | "enrollment" | "trust" | "report">(
    initialTab
  );
  const [viewMode, setViewMode] = useState<"grouped" | "all">("grouped");
  const [filters, setFilters] = useState<SecurityDashboardFilters>({
    riskLevel: "ALL",
    eventType: "ALL",
    studentQuery: "",
    sessionId: initialSessionId || "",
    dateRange: "30d",
    reviewStatus: "all",
  });
  const [loading, setLoading] = useState(false);
  const [banner, setBanner] = useState<{ type: "ok" | "err"; text: string } | null>(
    initialData.error ? { type: "err", text: initialData.error } : null
  );

  // Event inspector & review modal
  const [selectedEvent, setSelectedEvent] = useState<InstructorSecurityEventItem | null>(null);
  const [reviewNote, setReviewNote] = useState("");
  const [reviewBusy, setReviewBusy] = useState(false);

  // Recovery decision modal
  const [decisionTarget, setDecisionTarget] = useState<{
    request: InstructorRecoveryRequestItem;
    decision: "approved" | "rejected";
  } | null>(null);
  const [verificationNote, setVerificationNote] = useState("");
  const [decisionBusy, setDecisionBusy] = useState(false);
  const [enrollmentDecisionBusyId, setEnrollmentDecisionBusyId] = useState<string | null>(null);
  const [enrollmentInlineFeedback, setEnrollmentInlineFeedback] = useState<{
    type: "ok" | "err";
    text: string;
  } | null>(null);

  // Student trust history modal
  const [trustDetail, setTrustDetail] = useState<StudentTrustHistoryDetail | null>(null);
  const [loadingTrustStudentId, setLoadingTrustStudentId] = useState<string | null>(null);

  // Session report
  const [reportSessionId, setReportSessionId] = useState(
    initialSessionId || initialData.sessions[0]?.id || ""
  );
  const [sessionReport, setSessionReport] = useState<SessionSecurityReportData | null>(
    initialSessionReport
  );
  const [loadingReport, setLoadingReport] = useState(false);
  const [filtersExpanded, setFiltersExpanded] = useState(false);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const secTabOrder = ["alerts", "recovery", "enrollment", "trust", "report"] as const;

  const handleSecTabKeyDown = (
    e: React.KeyboardEvent<HTMLButtonElement>,
    idx: number
  ) => {
    const isLtr = e.currentTarget.closest("[dir]")?.getAttribute("dir") === "ltr";
    let nextIdx: number | null = null;
    if (e.key === "ArrowLeft") {
      nextIdx = isLtr
        ? (idx - 1 + secTabOrder.length) % secTabOrder.length
        : (idx + 1) % secTabOrder.length;
    } else if (e.key === "ArrowRight") {
      nextIdx = isLtr
        ? (idx + 1) % secTabOrder.length
        : (idx - 1 + secTabOrder.length) % secTabOrder.length;
    } else if (e.key === "Home") {
      nextIdx = 0;
    } else if (e.key === "End") {
      nextIdx = secTabOrder.length - 1;
    }
    if (nextIdx !== null) {
      e.preventDefault();
      setTab(secTabOrder[nextIdx]);
      const nextBtn = tabRefs.current[nextIdx];
      nextBtn?.focus();
      nextBtn?.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "nearest" });
    }
  };

  const reloadDashboard = async (nextFilters: SecurityDashboardFilters = filters) => {
    setLoading(true);
    try {
      const res = await getInstructorSecurityDashboardAction(nextFilters);
      setData(res);
      if (res.error) setBanner({ type: "err", text: res.error });
    } catch {
      setBanner({ type: "err", text: "تعذر تحديث مركز الأمان. يرجى المحاولة مرة أخرى." });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (tab === "report" && reportSessionId && !sessionReport) {
      loadSessionReport(reportSessionId);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);

  // Auto-refresh enrollment tab while open requests are pending or waiting for student registration
  useEffect(() => {
    if (tab !== "enrollment") return;
    const hasOpen = data.enrollmentRequests.some(
      (r) => r.status === "pending" || r.status === "approved"
    );
    if (!hasOpen) return;

    let cancelled = false;
    const timer = setInterval(async () => {
      if (cancelled || enrollmentDecisionBusyId) return;
      const res = await getInstructorEnrollmentRequestsAction();
      if (!cancelled && res.ok) {
        const pendingCount = res.requests.filter((r) => r.status === "pending").length;
        setData((prev) => ({
          ...prev,
          enrollmentRequests: res.requests,
          metrics: { ...prev.metrics, pendingEnrollments: pendingCount },
        }));
      }
    }, 4000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [tab, data.enrollmentRequests, enrollmentDecisionBusyId]);

  const loadSessionReport = async (sessId: string) => {
    if (!sessId) return;
    setLoadingReport(true);
    try {
      const res = await getSessionSecurityReportAction(sessId);
      if (!res.ok) {
        setBanner({ type: "err", text: res.error });
        setSessionReport(null);
      } else {
        setSessionReport(res.report);
      }
    } catch {
      setBanner({ type: "err", text: "تعذر تحميل التقرير الأمني للجلسة. حاول مرة أخرى." });
    } finally {
      setLoadingReport(false);
    }
  };

  const openStudentTrustHistory = async (studentId: string) => {
    if (loadingTrustStudentId) return;
    setLoadingTrustStudentId(studentId);
    try {
      const res = await getStudentTrustHistoryAction(studentId);
      if (!res.ok) {
        setBanner({ type: "err", text: res.error });
      } else {
        setTrustDetail(res.data);
      }
    } catch {
      setBanner({ type: "err", text: "تعذر تحميل سجل ثقة الطالب. حاول مرة أخرى." });
    } finally {
      setLoadingTrustStudentId(null);
    }
  };

  const handleMarkReviewed = async (eventId: string, markGroup: boolean) => {
    if (reviewBusy) return;
    setReviewBusy(true);
    setBanner(null);
    try {
      const res = await reviewSecurityAlertAction(eventId, reviewNote, markGroup);
      if ("error" in res) {
        setBanner({ type: "err", text: res.error });
        return;
      }
      setSelectedEvent(null);
      setReviewNote("");
      setBanner({
        type: "ok",
        text: `تم تسجيل مراجعة التنبيه (${res.reviewedCount} سجل) مع بقاء السجل الأصلي محفوظاً.`,
      });
      await reloadDashboard();
    } catch {
      setBanner({ type: "err", text: "تعذر تسجيل المراجعة بسبب خطأ في الاتصال. حاول مرة أخرى." });
    } finally {
      setReviewBusy(false);
    }
  };

  const handleDecideEnrollment = async (
    requestId: string,
    decision: "approved" | "rejected"
  ) => {
    if (enrollmentDecisionBusyId) return;
    setEnrollmentDecisionBusyId(requestId);
    setBanner(null);
    setEnrollmentInlineFeedback(null);
    try {
      const res = await decideFirstEnrollmentRequestAction(requestId, decision);
      if ("error" in res) {
        setBanner({ type: "err", text: res.error });
        setEnrollmentInlineFeedback({ type: "err", text: res.error });
        return;
      }

      const nextStatus =
        res.outcome === "APPROVED"
          ? ("approved" as const)
          : res.outcome === "EXPIRED"
            ? ("expired" as const)
            : ("rejected" as const);

      setData((prev) => {
        const updated = prev.enrollmentRequests.map((item) =>
          item.id === requestId
            ? {
                ...item,
                status: nextStatus,
                expires_at: res.expiresAt ?? item.expires_at,
                reviewed_at: new Date().toISOString(),
              }
            : item
        );
        return {
          ...prev,
          enrollmentRequests: updated,
          metrics: {
            ...prev.metrics,
            pendingEnrollments: updated.filter((r) => r.status === "pending").length,
          },
        };
      });

      const okMsg =
        res.outcome === "APPROVED"
          ? "تمت الموافقة — بانتظار إتمام الطالب لتسجيل الجهاز (متاح لمدة 3 دقائق)."
          : res.outcome === "EXPIRED"
            ? "انتهت مهلة الطلب قبل الاعتماد."
            : "تم رفض طلب التسجيل الأول وتوثيق القرار في سجل التدقيق.";

      setBanner({ type: "ok", text: okMsg });
      setEnrollmentInlineFeedback({ type: "ok", text: okMsg });

      const fresh = await getInstructorEnrollmentRequestsAction();
      if (fresh.ok) {
        setData((prev) => ({
          ...prev,
          enrollmentRequests: fresh.requests,
          metrics: {
            ...prev.metrics,
            pendingEnrollments: fresh.requests.filter((r) => r.status === "pending").length,
          },
        }));
      }
    } finally {
      setEnrollmentDecisionBusyId(null);
    }
  };

  const handleDecideRecovery = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!decisionTarget || decisionBusy) return;
    setDecisionBusy(true);
    setBanner(null);
    try {
      const res = await decideRecoveryRequestAction(
        decisionTarget.request.id,
        decisionTarget.decision,
        verificationNote
      );
      if ("error" in res) {
        setBanner({ type: "err", text: res.error });
        return;
      }
      setDecisionTarget(null);
      setVerificationNote("");
      setBanner({
        type: "ok",
        text:
          res.status === "APPROVED"
            ? "تمت الموافقة على طلب الاستعادة وإلغاء المفتاح القديم بأمان."
            : "تم رفض طلب الاستعادة وتوثيق القرار في سجل التدقيق.",
      });
      await reloadDashboard();
    } finally {
      setDecisionBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Core 2.0 Top Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1
            className="tracking-tight"
            style={{ fontSize: "27px", fontWeight: 700, color: "var(--hd-ink)" }}
          >
            مركز الأمان ومكافحة التلاعب
          </h1>
          <p className="text-[13px] mt-0.5 text-[var(--hd-ink-muted)]">
            مراقبة أحداث WebAuthn، محاولات انتحال الهوية، سجل ثقة الأجهزة، وطلبات الاستعادة.
          </p>
        </div>

        <button
          type="button"
          onClick={() => reloadDashboard()}
          disabled={loading}
          className="hd-btn-secondary inline-flex min-h-[40px] items-center gap-2 rounded-full px-4 py-2 text-xs font-semibold disabled:opacity-50"
        >
          <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
          <span>تحديث السجل</span>
        </button>
      </div>

      {banner && (
        <div
          role="alert"
          className={`p-4 rounded-[22px] border text-sm font-bold ${
            banner.type === "ok"
              ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300"
              : "bg-red-500/10 border-red-500/30 text-red-600 dark:text-red-400"
          }`}
        >
          {banner.text}
        </div>
      )}

      {/* Core 2.0 Bento Security Overview */}
      <section className="hd-surface rounded-[22px] p-5 space-y-4 text-start">
        <div className="grid grid-cols-1 lg:grid-cols-[1.2fr_1fr] gap-4 items-stretch">
          <div className="hd-surface-subtle rounded-[18px] p-1.5 grid grid-cols-1 sm:grid-cols-2 gap-1.5">
            <div className="rounded-[14px] bg-[var(--hd-surface)] border border-[var(--hd-border)] p-4 shadow-sm">
              <span className="text-[12px] font-semibold text-[var(--hd-ink-muted)]">
                تنبيهات غير مراجعة
              </span>
              <p className="text-[34px] font-bold tabular-nums leading-tight mt-1 text-amber-600 dark:text-amber-300">
                {data.metrics.unreviewedAlerts}
              </p>
            </div>
            <div className="rounded-[14px] p-4">
              <span className="text-[12px] font-semibold text-[var(--hd-ink-muted)]">
                عالي الخطورة (HIGH)
              </span>
              <p className="text-[34px] font-bold tabular-nums leading-tight mt-1 text-red-600 dark:text-red-300">
                {data.metrics.highRiskEvents}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-2 gap-3">
            <div className="hd-surface-subtle rounded-2xl p-3.5">
              <span className="text-[11.5px] font-semibold text-[var(--hd-ink-muted)]">إجمالي الأحداث</span>
              <p className="text-xl font-bold tabular-nums mt-0.5">{data.metrics.totalEvents}</p>
            </div>
            <div className="hd-surface-subtle rounded-2xl p-3.5">
              <span className="text-[11.5px] font-semibold text-[var(--hd-ink-muted)]">متوسط (MEDIUM)</span>
              <p className="text-xl font-bold tabular-nums mt-0.5 text-amber-700 dark:text-amber-400">
                {data.metrics.mediumRiskEvents}
              </p>
            </div>
            <div className="hd-surface-subtle rounded-2xl p-3.5">
              <span className="text-[11.5px] font-semibold text-[var(--hd-ink-muted)]">طلبات استعادة</span>
              <p className="text-xl font-bold tabular-nums mt-0.5 text-blue-600 dark:text-blue-400">
                {data.metrics.pendingRecoveries}
              </p>
            </div>
            <div className="hd-surface-subtle rounded-2xl p-3.5">
              <span className="text-[11.5px] font-semibold text-[var(--hd-ink-muted)]">أجهزة مربوطة</span>
              <p className="text-xl font-bold tabular-nums mt-0.5 text-emerald-600 dark:text-emerald-400">
                {data.metrics.boundStudentsCount}
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Sub-navigation Tabs (Core 2.0 Pill Strip) */}
      <div
        role="tablist"
        aria-label="أقسام مركز الأمان"
        className="hd-surface-subtle inline-flex max-w-full items-center gap-1.5 overflow-x-auto rounded-full p-1.5 [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden"
      >
        <button
          ref={(el) => {
            tabRefs.current[0] = el;
          }}
          id="sec-tab-alerts"
          type="button"
          role="tab"
          aria-selected={tab === "alerts"}
          aria-controls="sec-panel-alerts"
          tabIndex={tab === "alerts" ? 0 : -1}
          onKeyDown={(e) => handleSecTabKeyDown(e, 0)}
          onClick={() => setTab("alerts")}
          className={`shrink-0 whitespace-nowrap inline-flex min-h-[40px] items-center gap-2 rounded-[10px] px-3.5 py-2 text-xs sm:text-sm font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
            tab === "alerts"
              ? "bg-[var(--hd-accent)] text-[var(--hd-accent-ink)] shadow-xs"
              : "hd-surface-subtle hover:bg-black/5 dark:hover:bg-white/10"
          }`}
        >
          <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>التنبيهات وسجل الأمان ({data.metrics.unreviewedAlerts})</span>
        </button>

        <button
          ref={(el) => {
            tabRefs.current[1] = el;
          }}
          id="sec-tab-recovery"
          type="button"
          role="tab"
          aria-selected={tab === "recovery"}
          aria-controls="sec-panel-recovery"
          tabIndex={tab === "recovery" ? 0 : -1}
          onKeyDown={(e) => handleSecTabKeyDown(e, 1)}
          onClick={() => setTab("recovery")}
          className={`shrink-0 whitespace-nowrap inline-flex min-h-[40px] items-center gap-2 rounded-[10px] px-3.5 py-2 text-xs sm:text-sm font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
            tab === "recovery"
              ? "bg-[var(--hd-accent)] text-[var(--hd-accent-ink)] shadow-xs"
              : "hd-surface-subtle hover:bg-black/5 dark:hover:bg-white/10"
          }`}
        >
          <KeyRound className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>طلبات الاستعادة ({data.metrics.pendingRecoveries})</span>
        </button>

        <button
          ref={(el) => {
            tabRefs.current[2] = el;
          }}
          id="sec-tab-enrollment"
          type="button"
          role="tab"
          aria-selected={tab === "enrollment"}
          aria-controls="sec-panel-enrollment"
          tabIndex={tab === "enrollment" ? 0 : -1}
          onKeyDown={(e) => handleSecTabKeyDown(e, 2)}
          onClick={() => setTab("enrollment")}
          className={`shrink-0 whitespace-nowrap inline-flex min-h-[38px] items-center gap-2 rounded-full px-4 py-1.5 text-xs font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--hd-accent)] ${
            tab === "enrollment"
              ? "bg-[var(--hd-surface)] text-[var(--hd-ink)] shadow-xs"
              : "text-[var(--hd-ink-muted)] hover:text-[var(--hd-ink)]"
          }`}
        >
          <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>طلبات التسجيل الأول ({data.metrics.pendingEnrollments})</span>
        </button>

        <button
          ref={(el) => {
            tabRefs.current[3] = el;
          }}
          id="sec-tab-trust"
          type="button"
          role="tab"
          aria-selected={tab === "trust"}
          aria-controls="sec-panel-trust"
          tabIndex={tab === "trust" ? 0 : -1}
          onKeyDown={(e) => handleSecTabKeyDown(e, 3)}
          onClick={() => setTab("trust")}
          className={`shrink-0 whitespace-nowrap inline-flex min-h-[38px] items-center gap-2 rounded-full px-4 py-1.5 text-xs font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--hd-accent)] ${
            tab === "trust"
              ? "bg-[var(--hd-surface)] text-[var(--hd-ink)] shadow-xs"
              : "text-[var(--hd-ink-muted)] hover:text-[var(--hd-ink)]"
          }`}
        >
          <History className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>سجل ثقة أجهزة الطلاب</span>
        </button>

        <button
          ref={(el) => {
            tabRefs.current[4] = el;
          }}
          id="sec-tab-report"
          type="button"
          role="tab"
          aria-selected={tab === "report"}
          aria-controls="sec-panel-report"
          tabIndex={tab === "report" ? 0 : -1}
          onKeyDown={(e) => handleSecTabKeyDown(e, 4)}
          onClick={() => setTab("report")}
          className={`shrink-0 whitespace-nowrap inline-flex min-h-[38px] items-center gap-2 rounded-full px-4 py-1.5 text-xs font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--hd-accent)] ${
            tab === "report"
              ? "bg-[var(--hd-surface)] text-[var(--hd-ink)] shadow-xs"
              : "text-[var(--hd-ink-muted)] hover:text-[var(--hd-ink)]"
          }`}
        >
          <FileWarning className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>تقرير أمان الجلسة</span>
        </button>
      </div>

      {/* TAB 1: ALERTS & APPEND-ONLY AUDIT LOG */}
      {tab === "alerts" && (
        <section
          id="sec-panel-alerts"
          role="tabpanel"
          aria-labelledby="sec-tab-alerts"
          className="space-y-4"
        >
          {(() => {
            const activeSecondaryCount =
              (filters.riskLevel && filters.riskLevel !== "ALL" ? 1 : 0) +
              (filters.eventType && filters.eventType !== "ALL" ? 1 : 0) +
              (filters.reviewStatus && filters.reviewStatus !== "all" ? 1 : 0) +
              (filters.dateRange && filters.dateRange !== "30d" ? 1 : 0) +
              (filters.sessionId ? 1 : 0);
            return (
              <div className="hd-surface rounded-[22px] p-4 sm:p-5 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
                  <input
                    id="security-alerts-search"
                    name="studentQuery"
                    type="search"
                    aria-label="بحث في التنبيهات"
                    placeholder="بحث بطالب / كود / مرجع مفتاح..."
                    value={filters.studentQuery ?? ""}
                    onChange={(e) => {
                      const updated = { ...filters, studentQuery: e.target.value };
                      setFilters(updated);
                    }}
                    className="hd-input flex-1 min-h-[40px] rounded-full px-4 py-2 text-xs sm:text-sm font-semibold"
                  />
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => setFiltersExpanded((v) => !v)}
                      aria-expanded={filtersExpanded}
                      className="hd-btn-secondary inline-flex min-h-[40px] items-center gap-1.5 rounded-full px-4 py-2 text-xs font-semibold transition"
                    >
                      <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>تصفية متقدمة</span>
                      {activeSecondaryCount > 0 && (
                        <span className="rounded-full bg-blue-600/15 px-2 py-0.5 text-[10px] font-bold text-blue-700 dark:text-blue-300 tabular-nums">
                          {activeSecondaryCount}
                        </span>
                      )}
                    </button>
                    <button
                      type="button"
                      disabled={loading}
                      aria-busy={loading}
                      onClick={() => reloadDashboard()}
                      className="inline-flex min-h-[40px] items-center gap-1.5 rounded-full hd-btn-primary px-5 py-2 text-xs font-semibold disabled:opacity-50 transition"
                    >
                      {loading && <LoadingSpinner size="xs" />}
                      <span>تطبيق</span>
                    </button>
                  </div>
                </div>

                {filtersExpanded && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 pt-2 border-t border-black/8 dark:border-white/10">
                    <select
                      id="security-filter-risk"
                      name="riskLevel"
                      aria-label="تصفية مستوى الخطورة"
                      value={filters.riskLevel ?? "ALL"}
                      onChange={(e) => {
                        const updated = {
                          ...filters,
                          riskLevel: e.target.value as "ALL" | SecurityRiskLevel,
                        };
                        setFilters(updated);
                        reloadDashboard(updated);
                      }}
                      className="hd-input min-h-[40px] rounded-[10px] px-3 py-2 text-xs font-semibold"
                    >
                      <option value="ALL">كل مستويات الخطورة</option>
                      <option value="HIGH">HIGH — خطورة عالية</option>
                      <option value="MEDIUM">MEDIUM — متوسطة</option>
                      <option value="LOW">LOW — منخفضة</option>
                    </select>

                    <select
                      id="security-filter-event"
                      name="eventType"
                      aria-label="تصفية نوع الحدث"
                      value={filters.eventType ?? "ALL"}
                      onChange={(e) => {
                        const updated = {
                          ...filters,
                          eventType: e.target.value as "ALL" | SecurityEventType,
                        };
                        setFilters(updated);
                        reloadDashboard(updated);
                      }}
                      className="hd-input min-h-[40px] rounded-[10px] px-3 py-2 text-xs font-semibold"
                    >
                      <option value="ALL">كل أنواع الأحداث</option>
                      {Object.entries(EVENT_TYPE_LABELS).map(([k, label]) => (
                        <option key={k} value={k}>
                          {label}
                        </option>
                      ))}
                    </select>

                    <select
                      id="security-filter-review"
                      name="reviewStatus"
                      aria-label="تصفية حالة المراجعة"
                      value={filters.reviewStatus ?? "all"}
                      onChange={(e) => {
                        const updated = {
                          ...filters,
                          reviewStatus: e.target.value as "all" | "unreviewed" | "reviewed",
                        };
                        setFilters(updated);
                        reloadDashboard(updated);
                      }}
                      className="hd-input min-h-[40px] rounded-[10px] px-3 py-2 text-xs font-semibold"
                    >
                      <option value="all">كل حالات المراجعة</option>
                      <option value="unreviewed">غير مراجع فقط</option>
                      <option value="reviewed">تمت مراجعته</option>
                    </select>

                    <select
                      id="security-filter-date"
                      name="dateRange"
                      aria-label="الفترة الزمنية"
                      value={filters.dateRange ?? "30d"}
                      onChange={(e) => {
                        const updated = {
                          ...filters,
                          dateRange: e.target.value as "24h" | "7d" | "30d" | "all",
                        };
                        setFilters(updated);
                        reloadDashboard(updated);
                      }}
                      className="hd-input min-h-[40px] rounded-[10px] px-3 py-2 text-xs font-semibold"
                    >
                      <option value="24h">آخر 24 ساعة</option>
                      <option value="7d">آخر 7 أيام</option>
                      <option value="30d">آخر 30 يوماً</option>
                      <option value="all">كل السجل</option>
                    </select>

                    <select
                      id="security-filter-session"
                      name="sessionId"
                      aria-label="تصفية حسب الجلسة"
                      value={filters.sessionId ?? ""}
                      onChange={(e) => {
                        const updated = { ...filters, sessionId: e.target.value };
                        setFilters(updated);
                        reloadDashboard(updated);
                      }}
                      className="hd-input min-h-[40px] rounded-[10px] px-3 py-2 text-xs font-semibold"
                    >
                      <option value="">كل الجلسات</option>
                      {data.sessions.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.course_title} — {new Date(s.opened_at).toLocaleDateString("ar-EG")}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <div className="inline-flex flex-wrap gap-1.5 rounded-full bg-[var(--hd-surface-muted)] p-1 text-xs font-bold border border-[var(--hd-border)]">
                    <button
                      type="button"
                      onClick={() => setViewMode("grouped")}
                      className={`min-h-[34px] rounded-full px-4 py-1.5 transition ${
                        viewMode === "grouped"
                          ? "bg-[var(--hd-surface)] text-[var(--hd-text-primary)] shadow-xs"
                          : "text-[var(--hd-text-secondary)] hover:text-[var(--hd-text-primary)]"
                      }`}
                    >
                      تنبيهات مجمّعة ({data.groupedAlerts.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setViewMode("all")}
                      className={`min-h-[34px] rounded-full px-4 py-1.5 transition ${
                        viewMode === "all"
                          ? "bg-[var(--hd-surface)] text-[var(--hd-text-primary)] shadow-xs"
                          : "text-[var(--hd-text-secondary)] hover:text-[var(--hd-text-primary)]"
                      }`}
                    >
                      السجل التفصيلي الكامل ({data.events.length})
                    </button>
                  </div>
                </div>
              </div>
            );
          })()}

          {viewMode === "grouped" ? (
            <div className="space-y-3">
              {data.groupedAlerts.length === 0 ? (
                <div className="rounded-[22px] bg-[var(--hd-surface)] border border-[var(--hd-border)] p-10 text-center text-[var(--hd-text-muted)] text-sm">
                  لا توجد أحداث أمنية مطابقة للتصفية الحالية.
                </div>
              ) : (
                data.groupedAlerts.map((grp) => {
                  const matchingEvent =
                    data.events.find((e) => e.id === grp.representativeEventId) ?? null;
                  return (
                    <div
                      key={grp.groupKey}
                      className={`rounded-[22px] bg-[var(--hd-surface)] p-4 sm:p-5 border flex flex-col md:flex-row md:items-center justify-between gap-4 transition ${
                        grp.risk_level === "HIGH" && !grp.allReviewed
                          ? "border-red-500/40 bg-red-500/5"
                          : "border-[var(--hd-border)]"
                      }`}
                    >
                      <div className="space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2">
                          {riskBadge(grp.risk_level)}
                          <span className="text-xs font-extrabold">
                            {EVENT_TYPE_LABELS[grp.event_type] ?? grp.event_type}
                          </span>
                          {grp.occurrenceCount > 1 && (
                            <span className="rounded-full bg-blue-500/15 px-2.5 py-0.5 text-[11px] font-bold text-blue-600 dark:text-blue-300">
                              مكرر ×{grp.occurrenceCount}
                            </span>
                          )}
                          {grp.allReviewed ? (
                            <span className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-bold text-emerald-700 dark:text-emerald-300">
                              تمت المراجعة
                            </span>
                          ) : (
                            <span className="rounded-full bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-bold text-amber-700 dark:text-amber-300">
                              بانتظار المراجعة ({grp.unreviewedCount})
                            </span>
                          )}
                        </div>
                        <p className="text-sm font-semibold">{grp.summary}</p>
                        <div className="flex flex-wrap gap-3 text-xs text-[var(--hd-text-secondary)]">
                          {grp.student_name && (
                            <span>
                              الطالب: <strong className="text-[var(--hd-text-primary)]">{grp.student_name}</strong> ({grp.student_code})
                            </span>
                          )}
                          {grp.course_title && <span>المادة: {grp.course_title}</span>}
                          {grp.credential_ref && (
                            <span className="font-mono">المرجع: {grp.credential_ref}</span>
                          )}
                          <span>
                            آخر حدث: {new Date(grp.latestCreatedAt).toLocaleString("ar-EG")}
                          </span>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {grp.student_id && (
                          <button
                            type="button"
                            disabled={loadingTrustStudentId !== null}
                            aria-busy={loadingTrustStudentId === grp.student_id}
                            onClick={() => openStudentTrustHistory(grp.student_id!)}
                            className="inline-flex items-center gap-1.5 rounded-full border border-[var(--hd-border)] bg-[var(--hd-surface-muted)] hover:bg-black/5 dark:hover:bg-white/10 px-4 py-2 text-xs font-bold disabled:opacity-50 transition"
                          >
                            {loadingTrustStudentId === grp.student_id && (
                              <LoadingSpinner size="xs" />
                            )}
                            <span>
                              {loadingTrustStudentId === grp.student_id
                                ? "جاري الفتح..."
                                : "سجل الطالب"}
                            </span>
                          </button>
                        )}
                        {matchingEvent && (
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedEvent(matchingEvent);
                              setReviewNote(matchingEvent.review_note ?? "");
                            }}
                            className="inline-flex items-center gap-1.5 rounded-full hd-btn-primary px-4 py-2 text-xs font-bold"
                          >
                            <Eye className="h-3.5 w-3.5" />
                            <span>{grp.allReviewed ? "التفاصيل" : "فتح ومراجعة"}</span>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          ) : (
            <div className="rounded-[22px] bg-[var(--hd-surface)] border border-[var(--hd-border)] p-4 sm:p-5 space-y-2.5">
              {data.events.length === 0 ? (
                <p className="px-4 py-10 text-center text-sm text-[var(--hd-text-muted)]">
                  لا توجد أحداث مسجلة.
                </p>
              ) : (
                data.events.map((ev) => (
                  <div
                    key={ev.id}
                    className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 rounded-2xl border border-[var(--hd-border)] bg-[var(--hd-surface-muted)] p-3.5 transition hover:border-[var(--hd-accent)]/30"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        {riskBadge(ev.risk_level)}
                        <span className="text-xs font-extrabold">
                          {EVENT_TYPE_LABELS[ev.event_type] ?? ev.event_type}
                        </span>
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                            ev.reviewed
                              ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                              : "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                          }`}
                        >
                          {ev.reviewed ? "تمت المراجعة" : "غير مراجع"}
                        </span>
                      </div>
                      <p className="text-sm font-semibold truncate" title={ev.summary}>
                        {ev.summary}
                      </p>
                      <div className="flex flex-wrap items-center gap-3 text-xs text-[var(--hd-text-secondary)]">
                        <span>
                          {ev.student_name ? `${ev.student_name} (${ev.student_code})` : "حدث نظامي عام"}
                        </span>
                        <span>•</span>
                        <span>{new Date(ev.created_at).toLocaleString("ar-EG")}</span>
                      </div>
                    </div>
                    <div className="shrink-0 flex items-center justify-end">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedEvent(ev);
                          setReviewNote(ev.review_note ?? "");
                        }}
                        className="inline-flex items-center gap-1.5 rounded-full border border-[var(--hd-border)] bg-[var(--hd-surface)] hover:bg-black/5 dark:hover:bg-white/10 px-4 py-1.5 text-xs font-bold text-[var(--hd-accent)] transition"
                      >
                        <Eye className="h-3.5 w-3.5" />
                        <span>تفاصيل</span>
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}
        </section>
      )}

      {/* TAB 2: RECOVERY REQUESTS */}
      {tab === "recovery" && (
        <section
          id="sec-panel-recovery"
          role="tabpanel"
          aria-labelledby="sec-tab-recovery"
          className="space-y-3"
        >
          {data.recoveryRequests.length === 0 ? (
            <div className="hd-surface rounded-[22px] p-10 text-center text-[var(--hd-ink-muted)] text-sm">
              لا توجد طلبات استعادة مفتاح جهاز حالياً.
            </div>
          ) : (
            data.recoveryRequests.map((req) => (
              <div
                key={req.id}
                className={`hd-surface rounded-[22px] p-5 border flex flex-col md:flex-row md:items-center justify-between gap-4 ${
                  req.status === "pending"
                    ? "border-amber-500/40 bg-amber-500/5"
                    : "border-[var(--hd-border)]"
                }`}
              >
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`rounded-md px-2.5 py-0.5 text-xs font-extrabold ${
                        req.status === "pending"
                          ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                          : req.status === "approved" || req.status === "completed"
                            ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                            : "bg-red-500/15 text-red-600 dark:text-red-300"
                      }`}
                    >
                      {req.status === "pending"
                        ? "بانتظار موافقة المحاضر"
                        : req.status === "approved"
                          ? "موافق عليه (بانتظار إعادة الربط)"
                          : req.status === "completed"
                            ? "تمت إعادة الربط بنجاح"
                            : "مرفوض"}
                    </span>
                    <span className="text-sm font-extrabold">
                      {req.student_name} ({req.student_code})
                    </span>
                    <span className="text-xs opacity-70">
                      • {RECOVERY_CATEGORY_LABELS[req.recovery_category] ?? req.recovery_category}
                    </span>
                  </div>
                  <p className="text-sm opacity-90">{req.student_reason}</p>
                  <div className="flex flex-wrap gap-3 text-xs opacity-70">
                    {req.course_title && <span>المادة: {req.course_title}</span>}
                    <span>تاريخ الطلب: {new Date(req.created_at).toLocaleString("ar-EG")}</span>
                    {req.verification_note && <span>ملاحظة التحقق: {req.verification_note}</span>}
                  </div>
                </div>

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => openStudentTrustHistory(req.student_id)}
                    className="rounded-xl bg-black/5 dark:bg-white/10 px-3 py-2 text-xs font-bold"
                  >
                    سجل الثقة
                  </button>
                  {req.status === "pending" && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          setDecisionTarget({ request: req, decision: "approved" });
                          setVerificationNote("");
                        }}
                        className="rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white px-4 py-2 text-xs font-bold"
                      >
                        تحقق وموافقة
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setDecisionTarget({ request: req, decision: "rejected" });
                          setVerificationNote("");
                        }}
                        className="rounded-xl bg-red-600 hover:bg-red-700 text-white px-4 py-2 text-xs font-bold"
                      >
                        رفض
                      </button>
                    </>
                  )}
                </div>
              </div>
            ))
          )}
        </section>
      )}

      {/* TAB 2B: FIRST WEBAUTHN ENROLLMENT APPROVAL REQUESTS */}
      {tab === "enrollment" && (
        <section
          id="sec-panel-enrollment"
          role="tabpanel"
          aria-labelledby="sec-tab-enrollment"
          className="space-y-4"
        >
          {enrollmentInlineFeedback && (
            <div
              role="alert"
              className={`p-4 rounded-2xl border text-sm font-bold ${
                enrollmentInlineFeedback.type === "ok"
                  ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300"
                  : "bg-red-500/10 border-red-500/30 text-red-600 dark:text-red-400"
              }`}
            >
              {enrollmentInlineFeedback.text}
            </div>
          )}
          {data.enrollmentRequests.length === 0 ? (
            <div className="hd-surface rounded-[22px] p-10 text-center text-[var(--hd-ink-muted)] text-sm">
              لا توجد طلبات تسجيل أولى لأجهزة الطلاب حالياً.
            </div>
          ) : (
            data.enrollmentRequests.map((req) => (
              <div
                key={req.id}
                className={`hd-surface rounded-[22px] p-5 border flex flex-col md:flex-row md:items-center justify-between gap-4 ${
                  req.status === "pending"
                    ? "border-amber-500/40 bg-amber-500/5"
                    : "border-[var(--hd-border)]"
                }`}
              >
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`rounded-md px-2.5 py-0.5 text-xs font-extrabold ${
                        req.status === "pending"
                          ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                          : req.status === "approved"
                            ? "bg-blue-500/15 text-blue-700 dark:text-blue-300"
                            : req.status === "consumed"
                              ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                              : "bg-red-500/15 text-red-600 dark:text-red-300"
                      }`}
                    >
                      {req.status === "pending"
                        ? "بانتظار موافقة المحاضر"
                        : req.status === "approved"
                          ? "تمت الموافقة — بانتظار تسجيل الطالب"
                          : req.status === "consumed"
                            ? "تم تسجيل الجهاز بنجاح واستهلاك الموافقة"
                            : req.status === "expired"
                              ? "منتهي الصلاحية"
                              : req.status === "revoked"
                                ? "ملغى"
                                : "مرفوض"}
                    </span>
                    <span className="text-sm font-extrabold">
                      {req.student_name} ({req.student_code})
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-3 text-xs opacity-70">
                    {req.course_title && <span>المادة: {req.course_title}</span>}
                    <span>الجلسة: {req.session_id.slice(0, 8)}</span>
                    <span>تاريخ الطلب: {new Date(req.created_at).toLocaleString("ar-EG")}</span>
                    {req.expires_at && (
                      <span>تنتهي المهلة: {new Date(req.expires_at).toLocaleTimeString("ar-EG")}</span>
                    )}
                  </div>
                </div>

                {req.status === "pending" && (
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={enrollmentDecisionBusyId === req.id}
                      onClick={() => handleDecideEnrollment(req.id, "approved")}
                      className="rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white px-4 py-2 text-xs font-bold disabled:opacity-50"
                    >
                      {enrollmentDecisionBusyId === req.id
                        ? "جاري الاعتماد..."
                        : "موافقة على التسجيل"}
                    </button>
                    <button
                      type="button"
                      disabled={enrollmentDecisionBusyId === req.id}
                      onClick={() => handleDecideEnrollment(req.id, "rejected")}
                      className="rounded-xl bg-red-600 hover:bg-red-700 text-white px-4 py-2 text-xs font-bold disabled:opacity-50"
                    >
                      {enrollmentDecisionBusyId === req.id ? "جاري الرفض..." : "رفض"}
                    </button>
                  </div>
                )}
              </div>
            ))
          )}
        </section>
      )}

      {/* TAB 3: STUDENT TRUST HISTORY */}
      {tab === "trust" && (
        <section
          id="sec-panel-trust"
          role="tabpanel"
          aria-labelledby="sec-tab-trust"
          className="hd-surface rounded-[22px] p-5 space-y-3"
        >
          <div className="flex items-center justify-between gap-2 pb-2 border-b border-[var(--hd-border)]">
            <h2 className="text-[16px] font-semibold">سجل ثقة أجهزة الطلاب</h2>
            <span className="rounded-full bg-[var(--hd-surface-subtle)] px-3 py-1 text-xs font-semibold tabular-nums text-[var(--hd-ink-muted)]">
              {data.studentTrustList.length} طالب
            </span>
          </div>

          {data.studentTrustList.length === 0 ? (
            <div className="py-10 text-center text-sm text-[var(--hd-ink-muted)]">
              لا توجد سجلات ثقة أجهزة بعد.
            </div>
          ) : (
            <div className="flex flex-col gap-2.5">
              {data.studentTrustList.map((stu) => (
                <div
                  key={stu.student_id}
                  className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 rounded-2xl border border-[var(--hd-border)] bg-[var(--hd-surface)] px-4 py-3.5 hover:shadow-xs transition text-start"
                >
                  {/* Student Avatar & Identity */}
                  <div className="flex items-center gap-3 min-w-[210px]">
                    <div className="w-10 h-10 rounded-full bg-[var(--hd-surface-subtle)] border border-[var(--hd-border)] flex items-center justify-center text-xs font-bold shrink-0">
                      {stu.name.trim().slice(0, 2) || "ط"}
                    </div>
                    <div className="min-w-0">
                      <div className="text-[13.5px] font-bold truncate">{stu.name}</div>
                      <div dir="ltr" className="text-[11.5px] font-mono font-semibold text-[var(--hd-ink-muted)]">
                        {stu.student_code}
                      </div>
                    </div>
                  </div>

                  {/* Trust & Credential Badges */}
                  <div className="flex flex-wrap items-center gap-2">
                    {stu.has_webauthn_credential ? (
                      <span className="rounded-md bg-emerald-500/12 px-2.5 py-0.5 text-[11.5px] font-semibold text-emerald-700 dark:text-emerald-300">
                        WebAuthn نشط
                      </span>
                    ) : stu.has_device_bound ? (
                      <span className="rounded-md bg-blue-500/12 px-2.5 py-0.5 text-[11.5px] font-semibold text-blue-600 dark:text-blue-300">
                        بصمة متصفح فقط
                      </span>
                    ) : (
                      <span className="rounded-md bg-[var(--hd-surface-subtle)] px-2.5 py-0.5 text-[11.5px] font-semibold text-[var(--hd-ink-muted)]">
                        غير مربوط
                      </span>
                    )}

                    {stu.active_credential && (
                      <span className="text-[11.5px] text-[var(--hd-ink-muted)]">
                        {ATTESTATION_LABELS[stu.active_credential.attestation_status] ??
                          stu.active_credential.attestation_status}
                      </span>
                    )}
                    {stu.pending_recovery_count > 0 && (
                      <span className="rounded-md bg-amber-500/15 px-2 py-0.5 text-[11px] font-bold text-amber-700 dark:text-amber-300">
                        استعادة معلقة
                      </span>
                    )}
                    {stu.recent_high_risk_count > 0 && (
                      <span className="rounded-md bg-red-500/15 px-2 py-0.5 text-[11px] font-bold text-red-600 dark:text-red-300">
                        {stu.recent_high_risk_count} HIGH
                      </span>
                    )}
                  </div>

                  {/* Usage & Action */}
                  <div className="flex flex-wrap items-center justify-between lg:justify-end gap-3 shrink-0">
                    <div className="text-[11px] text-[var(--hd-ink-muted)] tabular-nums">
                      ملغاة: {stu.revoked_count} · آخر نجاح:{" "}
                      {stu.active_credential?.last_used_at
                        ? new Date(stu.active_credential.last_used_at).toLocaleDateString("ar-EG")
                        : "—"}
                    </div>
                    <button
                      type="button"
                      disabled={loadingTrustStudentId !== null}
                      aria-busy={loadingTrustStudentId === stu.student_id}
                      onClick={() => openStudentTrustHistory(stu.student_id)}
                      className="hd-btn-secondary inline-flex min-h-[36px] items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold disabled:opacity-50"
                    >
                      {loadingTrustStudentId === stu.student_id && <LoadingSpinner size="xs" />}
                      <span>
                        {loadingTrustStudentId === stu.student_id
                          ? "جاري التحميل..."
                          : "سجل الثقة الكامل"}
                      </span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* TAB 4: POST-LECTURE SESSION SECURITY REPORT */}
      {tab === "report" && (
        <section
          id="sec-panel-report"
          role="tabpanel"
          aria-labelledby="sec-tab-report"
          className="space-y-5"
        >
          <div className="hd-surface rounded-[22px] p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <select
              aria-label="اختيار الجلسة للتقرير الأمني"
              value={reportSessionId}
              onChange={(e) => {
                setReportSessionId(e.target.value);
                loadSessionReport(e.target.value);
              }}
              className="hd-input flex-1 min-h-[42px] rounded-full px-4 py-2 text-xs sm:text-sm font-semibold"
            >
              <option value="">-- اختر الجلسة لعرض التقرير الأمني --</option>
              {data.sessions.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.course_title} — {new Date(s.opened_at).toLocaleString("ar-EG")} (
                  {s.is_active ? "نشطة" : "مكتملة"})
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={!reportSessionId || loadingReport}
              aria-busy={loadingReport}
              onClick={() => loadSessionReport(reportSessionId)}
              className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-full hd-btn-primary disabled:opacity-50 px-5 py-2 text-xs sm:text-sm font-semibold"
            >
              {loadingReport && <LoadingSpinner size="sm" />}
              <span>{loadingReport ? "جاري التحميل..." : "تحديث التقرير"}</span>
            </button>
          </div>

          {sessionReport ? (
            <div className="space-y-5">
              <div className="hd-surface rounded-2xl p-5 space-y-2">
                <h2 className="text-lg font-extrabold">
                  تقرير ما بعد المحاضرة — {sessionReport.session.course_title}
                </h2>
                <p className="text-xs opacity-75">
                  بدأت: {new Date(sessionReport.session.opened_at).toLocaleString("ar-EG")}
                  {sessionReport.session.closed_at
                    ? ` • أُغلقت: ${new Date(sessionReport.session.closed_at).toLocaleString("ar-EG")}`
                    : " • ما زالت مفتوحة"}
                </p>
              </div>

              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <div className="hd-surface rounded-2xl p-4">
                  <span className="text-xs opacity-70">إجمالي الحضور الناجح</span>
                  <p className="text-2xl font-black text-emerald-600 dark:text-emerald-400">
                    {sessionReport.totalSuccessfulAttendance}
                  </p>
                  <span className="text-[11px] opacity-65">
                    إلكتروني {sessionReport.electronicAttendanceCount} • يدوي{" "}
                    {sessionReport.manualAttendanceCount}
                  </span>
                </div>
                <div className="hd-surface rounded-2xl p-4">
                  <span className="text-xs opacity-70">محاولات انتحال / تعارض هوية</span>
                  <p className="text-2xl font-black text-red-600 dark:text-red-400">
                    {sessionReport.identityMismatchAttempts}
                  </p>
                </div>
                <div className="rounded-[22px] bg-[var(--hd-surface)] border border-[var(--hd-border)] p-4">
                  <span className="text-xs text-[var(--hd-text-secondary)]">تحديات معادة / قفل الجلسة</span>
                  <p className="text-2xl font-black text-red-600 dark:text-red-400 mt-1">
                    {sessionReport.challengeReplayAttempts +
                      sessionReport.suspiciousCredentialActivity}
                  </p>
                </div>
                <div className="rounded-[22px] bg-[var(--hd-surface)] border border-[var(--hd-border)] p-4">
                  <span className="text-xs text-[var(--hd-text-secondary)]">إخفاقات توثيق / حدود / استعادة</span>
                  <p className="text-2xl font-black text-amber-600 dark:text-amber-400 mt-1">
                    {sessionReport.authenticationFailures +
                      sessionReport.rateLimitEvents +
                      sessionReport.recoveryActivityCount}
                  </p>
                  <span className="text-[11px] text-[var(--hd-text-muted)]">
                    فشل {sessionReport.authenticationFailures} • حدود {sessionReport.rateLimitEvents} • استعادة{" "}
                    {sessionReport.recoveryActivityCount}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="rounded-[22px] bg-[var(--hd-surface)] border border-red-500/30 p-5 space-y-3">
                  <h3 className="text-sm font-extrabold text-red-600 dark:text-red-300">
                    انتهاكات تقنية وتشفيرية مؤكدة ({sessionReport.confirmedViolations.length})
                  </h3>
                  {sessionReport.confirmedViolations.length === 0 ? (
                    <p className="text-xs text-[var(--hd-text-muted)]">
                      لم تُرصد انتهاكات تشفيرية أو تعارضات ملكية مؤكدة في هذه الجلسة.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {sessionReport.confirmedViolations.map((ev) => (
                        <div
                          key={ev.id}
                          className="rounded-2xl border border-red-500/20 bg-red-500/5 p-3.5 text-xs space-y-1"
                        >
                          <div className="flex justify-between font-bold">
                            <span>{EVENT_TYPE_LABELS[ev.event_type] ?? ev.event_type}</span>
                            <span>{new Date(ev.created_at).toLocaleTimeString("ar-EG")}</span>
                          </div>
                          <p>{ev.summary}</p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="rounded-[22px] bg-[var(--hd-surface)] border border-amber-500/30 p-5 space-y-3">
                  <h3 className="text-sm font-extrabold text-amber-700 dark:text-amber-300">
                    سلوكيات أو إخفاقات للمراجعة البشرية ({sessionReport.suspiciousForReview.length})
                  </h3>
                  {sessionReport.suspiciousForReview.length === 0 ? (
                    <p className="text-xs text-[var(--hd-text-muted)]">
                      لا توجد أحداث سلوكية تتطلب مراجعة يدوية في هذه الجلسة.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {sessionReport.suspiciousForReview.map((ev) => (
                        <div
                          key={ev.id}
                          className="rounded-2xl border border-amber-500/20 bg-amber-500/5 p-3.5 text-xs space-y-1"
                        >
                          <div className="flex justify-between font-bold">
                            <span>{EVENT_TYPE_LABELS[ev.event_type] ?? ev.event_type}</span>
                            <span>{new Date(ev.created_at).toLocaleTimeString("ar-EG")}</span>
                          </div>
                          <p>{ev.summary}</p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          ) : (
            <div className="rounded-[22px] bg-[var(--hd-surface)] border border-[var(--hd-border)] p-10 text-center text-[var(--hd-text-muted)] text-sm">
              اختر جلسة لعرض تقرير ما بعد المحاضرة الأمني.
            </div>
          )}
        </section>
      )}

      {/* Honest Security Assurance Notice */}
      <footer className="hd-surface rounded-2xl p-4 text-xs opacity-75 space-y-1">
        <p className="font-bold flex items-center gap-1.5">
          <ShieldCheck className="h-4 w-4 text-blue-500" />
          ملاحظة الدقة الأمنية:
        </p>
        <p>
          يثبت توثيق WebAuthn حيازة مفتاح التشفير المسجل وقفل الجلسة الواحدة لكل مفتاح، لكنه لا يضمن جهازاً مادياً وحيداً عند تفعيل المزامنة السحابية (Synced Passkeys) أو عند تسليم الهاتف لشخص آخر؛ كما أن سجل التدقيق المحمي بـ Append-Only لا يمنع مالك قاعدة البيانات المخترق أو مفتاح service-role مسرب.
        </p>
      </footer>

      {/* Event Details & Review Modal */}
      {selectedEvent && (
        <ModalDialog
          maxWidthClass="max-w-lg"
          className="space-y-4 max-h-[90vh] overflow-y-auto"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-lg font-extrabold">تفاصيل التنبيه الأمني</h3>
            <button
              type="button"
              onClick={() => setSelectedEvent(null)}
              aria-label="إغلاق"
              className="rounded-lg p-1.5 text-slate-700 hover:bg-slate-200 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="space-y-2 text-xs">
            <div className="flex items-center gap-2">
              {riskBadge(selectedEvent.risk_level)}
              <span className="font-extrabold">
                {EVENT_TYPE_LABELS[selectedEvent.event_type] ?? selectedEvent.event_type}
              </span>
            </div>
            <p className="text-sm font-semibold">{selectedEvent.summary}</p>
            {selectedEvent.recommended_action && (
              <div className="rounded-xl bg-blue-50 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-800 p-3 text-slate-900 dark:text-slate-100">
                <strong>الإجراء الموصى به:</strong> {selectedEvent.recommended_action}
              </div>
            )}
            <div className={`grid grid-cols-2 gap-2 pt-2 ${MODAL_MUTED_TEXT_CLASS}`}>
              <div>الطالب: {selectedEvent.student_name ?? "—"}</div>
              <div>الكود: {selectedEvent.student_code ?? "—"}</div>
              <div>المادة: {selectedEvent.course_title ?? "—"}</div>
              <div>مرجع المفتاح: {selectedEvent.credential_ref ?? "—"}</div>
            </div>
            <pre
              dir="ltr"
              className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100 p-3 text-[11px] overflow-x-auto"
            >
              {JSON.stringify(selectedEvent.context, null, 2)}
            </pre>
          </div>

          {selectedEvent.reviewed ? (
            <div className="rounded-xl border border-emerald-500/40 bg-emerald-50 dark:bg-emerald-950/50 p-3 text-xs font-semibold text-emerald-800 dark:text-emerald-200">
              <CheckCircle2 className="inline h-4 w-4 ml-1" />
              تمت مراجعة هذا السجل في{" "}
              {selectedEvent.reviewed_at
                ? new Date(selectedEvent.reviewed_at).toLocaleString("ar-EG")
                : "—"}
              {selectedEvent.review_note ? ` — ملاحظة: ${selectedEvent.review_note}` : ""}
            </div>
          ) : (
            <div className="space-y-3 border-t border-slate-200 dark:border-slate-700 pt-3">
              <label htmlFor="review-note-input" className="block text-xs font-bold">
                ملاحظة المراجعة (تُسجّل دون تعديل الحدث الأصلي)
              </label>
              <textarea
                id="review-note-input"
                rows={2}
                maxLength={500}
                value={reviewNote}
                onChange={(e) => setReviewNote(e.target.value)}
                placeholder="مثال: تم التحقق من الطالب أثناء المحاضرة..."
                className={`${MODAL_INPUT_CLASS} text-xs p-2.5`}
              />
              <div className="flex flex-wrap justify-end gap-2">
                <button
                  type="button"
                  disabled={reviewBusy}
                  aria-busy={reviewBusy}
                  onClick={() => handleMarkReviewed(selectedEvent.id, false)}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-[10px] hd-btn-primary px-4 py-2 text-xs font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--hd-accent)] disabled:opacity-50"
                >
                  {reviewBusy && <LoadingSpinner size="xs" />}
                  <span>{reviewBusy ? "جاري الحفظ..." : "تسجيل مراجعة هذا السجل"}</span>
                </button>
                {selectedEvent.dedupe_key && (
                  <button
                    type="button"
                    disabled={reviewBusy}
                    aria-busy={reviewBusy}
                    onClick={() => handleMarkReviewed(selectedEvent.id, true)}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white px-4 py-2 text-xs font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 disabled:opacity-50"
                  >
                    {reviewBusy && <LoadingSpinner size="xs" />}
                    <span>{reviewBusy ? "جاري الحفظ..." : "مراجعة المجموعة المتكررة"}</span>
                  </button>
                )}
              </div>
            </div>
          )}
        </ModalDialog>
      )}

      {/* Recovery Decision Modal */}
      {decisionTarget && (
        <ModalDialog className="space-y-4">
          <form onSubmit={handleDecideRecovery} className="space-y-4">
            <h3 className="text-lg font-extrabold flex items-center gap-2">
              <AlertTriangle className="h-5 w-5 text-amber-500" />
              {decisionTarget.decision === "approved"
                ? `اعتماد استعادة "${decisionTarget.request.student_name}"`
                : `رفض طلب "${decisionTarget.request.student_name}"`}
            </h3>
            <p className={`text-xs leading-relaxed ${MODAL_MUTED_TEXT_CLASS}`}>
              {decisionTarget.decision === "approved"
                ? "بعد التحقق من هوية الطالب بشكل مستقل، ستؤدي الموافقة إلى إلغاء مفتاحه القديم ذرياً والسماح له بربط مفتاح جديد في الجلسة القادمة."
                : "سيتم رفض الطلب مع بقاء المفتاح الحالي سارياً وتسجيل القرار في سجل الأمان."}
            </p>
            <div>
              <label htmlFor="verification-note-input" className="block text-xs font-bold mb-1">
                ملاحظة التحقق المستقل {decisionTarget.decision === "approved" ? "(مطلوبة)" : "(اختيارية)"}
              </label>
              <textarea
                id="verification-note-input"
                rows={2}
                required={decisionTarget.decision === "approved"}
                minLength={decisionTarget.decision === "approved" ? 3 : 0}
                maxLength={500}
                value={verificationNote}
                onChange={(e) => setVerificationNote(e.target.value)}
                placeholder="مثال: تم التحقق من البطاقة الجامعية للطالب حضورياً..."
                className={`${MODAL_INPUT_CLASS} text-xs p-2.5`}
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={decisionBusy}
                onClick={() => setDecisionTarget(null)}
                className={`${MODAL_CANCEL_BUTTON_CLASS} text-xs`}
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={decisionBusy}
                aria-busy={decisionBusy}
                className={`inline-flex items-center gap-1.5 rounded-xl text-white px-4 py-2 text-xs font-bold focus-visible:outline-none focus-visible:ring-2 disabled:opacity-50 ${
                  decisionTarget.decision === "approved"
                    ? "bg-emerald-600 hover:bg-emerald-700 focus-visible:ring-emerald-500"
                    : "bg-red-600 hover:bg-red-700 focus-visible:ring-red-500"
                }`}
              >
                {decisionBusy && <LoadingSpinner size="xs" />}
                <span>{decisionBusy ? "جاري التنفيذ..." : "تأكيد القرار"}</span>
              </button>
            </div>
          </form>
        </ModalDialog>
      )}

      {/* Student Trust History Modal */}
      {trustDetail && (
        <ModalDialog
          maxWidthClass="max-w-2xl"
          className="space-y-5 max-h-[90vh] overflow-y-auto"
        >
          <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-700 pb-3">
            <div>
              <h3 className="text-lg font-extrabold">
                سجل ثقة الأجهزة — {trustDetail.student.name}
              </h3>
              <p className={`text-xs font-mono ${MODAL_MUTED_TEXT_CLASS}`}>
                الكود: {trustDetail.student.student_code}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setTrustDetail(null)}
              aria-label="إغلاق"
              className="rounded-lg p-1.5 text-slate-700 hover:bg-slate-200 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="space-y-3">
            <h4 className="text-sm font-extrabold">المفاتيح المسجلة والسابقة ({trustDetail.credentials.length})</h4>
            {trustDetail.credentials.length === 0 ? (
              <p className={`text-xs ${MODAL_MUTED_TEXT_CLASS}`}>لم يسجل الطالب مفتاح WebAuthn حتى الآن.</p>
            ) : (
              trustDetail.credentials.map((cred) => (
                <div
                  key={cred.id}
                  className={`rounded-2xl border p-3.5 text-xs space-y-1.5 ${
                    cred.revoked_at
                      ? "border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800/70"
                      : "border-emerald-500/40 bg-emerald-50 dark:bg-emerald-950/40"
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono font-bold">{cred.credential_ref}</span>
                    <span className="font-extrabold">
                      {cred.revoked_at ? `ملغى (${cred.revocation_reason ?? "revoked"})` : "نشط"}
                    </span>
                  </div>
                  <div className={`grid grid-cols-1 sm:grid-cols-2 gap-1 ${MODAL_MUTED_TEXT_CLASS}`}>
                    <div>التسجيل: {new Date(cred.created_at).toLocaleString("ar-EG")}</div>
                    <div>
                      آخر نجاح:{" "}
                      {cred.last_used_at
                        ? new Date(cred.last_used_at).toLocaleString("ar-EG")
                        : "—"}
                    </div>
                    <div>
                      آخر فشل:{" "}
                      {cred.last_failed_at
                        ? new Date(cred.last_failed_at).toLocaleString("ar-EG")
                        : "—"}
                    </div>
                    <div>عداد الأمان (SignCount): {cred.sign_count}</div>
                    <div>
                      الاعتماد:{" "}
                      {ATTESTATION_LABELS[cred.attestation_status] ?? cred.attestation_status}
                    </div>
                    <div>
                      المزامنة (BE/BS):{" "}
                      {cred.backup_eligible === null
                        ? "غير متاح"
                        : cred.backup_eligible
                          ? "قابل للمزامنة السحابية"
                          : "مرتبط بمصادق غير متزامن"}
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>

          <div className="space-y-2">
            <h4 className="text-sm font-extrabold">
              سجل الجلسات المستخدمة ({trustDetail.sessionUses.length})
            </h4>
            {trustDetail.sessionUses.length === 0 ? (
              <p className={`text-xs ${MODAL_MUTED_TEXT_CLASS}`}>لا توجد جلسات موثقة بالمفتاح بعد.</p>
            ) : (
              <div className="space-y-1 text-xs">
                {trustDetail.sessionUses.slice(0, 10).map((u, idx) => (
                  <div key={`${u.session_id}-${idx}`} className={`flex justify-between ${MODAL_MUTED_TEXT_CLASS}`}>
                    <span>
                      {u.course_title ?? "مادة"} • <span className="font-mono">{u.credential_ref}</span>
                    </span>
                    <span>{new Date(u.used_at).toLocaleString("ar-EG")}</span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="space-y-2">
            <h4 className="text-sm font-extrabold">
              أحدث الأحداث الأمنية المرتبطة ({trustDetail.securityEvents.length})
            </h4>
            {trustDetail.securityEvents.slice(0, 10).map((ev) => (
              <div key={ev.id} className="rounded-xl bg-slate-100 dark:bg-slate-800 p-2.5 text-xs flex justify-between gap-2">
                <span>
                  {riskBadge(ev.risk_level)} <span className="mr-1 font-semibold">{ev.summary}</span>
                </span>
                <span className={`${MODAL_MUTED_TEXT_CLASS} whitespace-nowrap`}>
                  {new Date(ev.created_at).toLocaleDateString("ar-EG")}
                </span>
              </div>
            ))}
          </div>
        </ModalDialog>
      )}
    </div>
  );
}
