"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { BrandedQr } from "@/components/admin/branded-qr";
import * as XLSX from "xlsx";
import {
  Maximize2,
  Minimize2,
  QrCode,
  Users,
  X,
  ArrowRight,
  Clock,
  CheckCircle2,
  AlertTriangle,
  Download,
  RefreshCw,
} from "lucide-react";
import { createBrowserSupabaseClient } from "@/lib/supabase/client";
import { buildAttendanceQrUrl, sanitizeSpreadsheetCell } from "@/lib/utils";
import {
  dedupeAttendeesByStudent,
  filterManualCandidates,
  mergeServerConfirmedAttendee,
  shouldApplyAttendanceSnapshot,
  type LiveAttendeeItem,
} from "@/lib/attendance-live";
import {
  closeSessionAction,
  getSessionsManagementInitAction,
  startSessionAction,
  type InstructorCourseOption,
  type InstructorSessionRecord,
  type ManualAttendanceCandidate,
} from "@/app/admin/attendance/actions";
import {
  decideFirstEnrollmentRequestAction,
  type InstructorEnrollmentRequestItem,
} from "@/app/admin/security/actions";
import {
  ModalDialog,
  MODAL_CANCEL_BUTTON_CLASS,
  MODAL_MUTED_TEXT_CLASS,
} from "@/components/ui/modal-dialog";
import {
  InlineLoadingBanner,
  LoadingSpinner,
  NavLinkStatusIndicator,
  PageLoadingSkeleton,
} from "@/components/ui/loading";
import type { ServerTimingMetadata } from "@/lib/totp";
import {
  DEFAULT_SESSION_DURATION_MINUTES,
  formatRemainingDuration,
  resolveSessionExpiresAtMs,
  type SessionExtensionMinutes,
} from "@/lib/session-lifecycle";

interface AttendeeItem {
  status: string;
  attendance_source?: string;
  manual_reason?: string | null;
  recorded_at: string;
  students: {
    id: string;
    name: string;
    student_code: string;
    academic_year: string | null;
  } | null;
}

export default function InstructorSessionsPage() {
  const [loading, setLoading] = useState(true);
  const [courses, setCourses] = useState<InstructorCourseOption[]>([]);
  const [sessions, setSessions] = useState<InstructorSessionRecord[]>([]);
  const [selectedCourseId, setSelectedCourseId] = useState("");
  const [pageBanner, setPageBanner] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  // Full-screen QR Presentation state (never auto-opened without course selection or valid deep-link)
  const [presentingSession, setPresentingSession] = useState<InstructorSessionRecord | null>(null);
  const [otp, setOtp] = useState("");
  const [qrToken, setQrToken] = useState("");
  const [projectorTiming, setProjectorTiming] = useState<ServerTimingMetadata | null>(null);
  const [projectorCountdownSec, setProjectorCountdownSec] = useState<number | null>(null);
  const projectorClockOffsetMsRef = useRef(0);
  const [showLivePanel, setShowLivePanel] = useState(false);
  const [isBrowserFullscreen, setIsBrowserFullscreen] = useState(false);
  const [isDistractionFreeFullscreen, setIsDistractionFreeFullscreen] = useState(false);
  const presentationRef = useRef<HTMLDivElement>(null);

  // First-time WebAuthn enrollment approval queue for presenting session
  const [enrollmentRequests, setEnrollmentRequests] = useState<
    InstructorEnrollmentRequestItem[]
  >([]);
  const [enrollmentDecisionBusyId, setEnrollmentDecisionBusyId] = useState<string | null>(null);
  const [enrollmentPanelError, setEnrollmentPanelError] = useState("");
  const [enrollmentPanelSuccess, setEnrollmentPanelSuccess] = useState("");
  const enrollmentPollEpochRef = useRef(0);

  // Attendees & Manual fallback state (shared between live drawer & historical session viewer)
  const [viewingHistorySession, setViewingHistorySession] =
    useState<InstructorSessionRecord | null>(null);
  const [attendees, setAttendees] = useState<AttendeeItem[]>([]);
  const [loadingAttendees, setLoadingAttendees] = useState(false);
  const [refreshingAttendees, setRefreshingAttendees] = useState(false);
  const [realtimeStatus, setRealtimeStatus] = useState<
    "connecting" | "subscribed" | "reconnecting"
  >("connecting");
  const attendanceSeqRef = useRef(0);
  const latestAppliedSeqRef = useRef(0);
  const [showManualForm, setShowManualForm] = useState(false);
  const [manualCandidates, setManualCandidates] = useState<ManualAttendanceCandidate[]>([]);
  const [manualSearchQuery, setManualSearchQuery] = useState("");
  const [manualStudentId, setManualStudentId] = useState("");
  const [manualReason, setManualReason] = useState("");
  const [manualError, setManualError] = useState("");
  const [manualSuccess, setManualSuccess] = useState("");
  const [manualBusy, setManualBusy] = useState(false);

  // Action busy / inline confirmation states (no blocking alert()/confirm())
  const [startingBusy, setStartingBusy] = useState(false);
  const [openingQrSessionId, setOpeningQrSessionId] = useState<string | null>(null);
  const [exitingPresentationBusy, setExitingPresentationBusy] = useState(false);
  const [loadingManualCandidates, setLoadingManualCandidates] = useState(false);
  const [confirmCloseTarget, setConfirmCloseTarget] = useState<InstructorSessionRecord | null>(null);
  const [closingBusy, setClosingBusy] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [extendingState, setExtendingState] = useState<{
    sessionId: string;
    minutes: SessionExtensionMinutes;
  } | null>(null);
  const [extensionBanner, setExtensionBanner] = useState<{
    type: "ok" | "err";
    text: string;
  } | null>(null);
  const [sessionClockOffsetMs, setSessionClockOffsetMs] = useState(0);
  const [sessionNowTickMs, setSessionNowTickMs] = useState(() => Date.now());
  const autoCloseReconciledRef = useRef<string | null>(null);

  const supabase = useMemo(() => createBrowserSupabaseClient(), []);

  const reloadManagementData = useCallback(
    async (keepCourseId?: string, deepSessionId?: string) => {
      try {
        setLoadError(null);
        const res = await getSessionsManagementInitAction(keepCourseId, deepSessionId);
        if (res.error) {
          setPageBanner({ type: "err", text: res.error });
        }
        setCourses(res.courses);
        setSessions(res.sessions);
        if (keepCourseId !== undefined) {
          setSelectedCourseId(keepCourseId);
        } else if (res.initialCourseId) {
          setSelectedCourseId(res.initialCourseId);
        }
        if (res.initialPresentSession) {
          setPresentingSession(res.initialPresentSession);
          setOtp(res.otp);
          setQrToken(res.qrToken);
          if (res.timing) {
            projectorClockOffsetMsRef.current = res.timing.serverNowMs - Date.now();
            setProjectorTiming(res.timing);
            setProjectorCountdownSec(res.timing.remainingSeconds);
          }
        }
        if (res.initialHistorySession) {
          setViewingHistorySession(res.initialHistorySession);
        }
      } catch {
        const msg = "تعذر الاتصال بالخادم لتحميل المواد والجلسات. يرجى المحاولة مرة أخرى.";
        setLoadError(msg);
        setPageBanner({ type: "err", text: msg });
      } finally {
        setLoading(false);
      }
    },
    []
  );

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const courseParam = params.get("courseId")?.trim() || undefined;
    const sessionParam = params.get("sessionId")?.trim() || undefined;
    reloadManagementData(courseParam, sessionParam);
  }, [reloadManagementData]);

  // Keep fullscreen indicator synced with ESC key / native fullscreen changes
  useEffect(() => {
    const onFsChange = () => {
      const active = Boolean(document.fullscreenElement);
      setIsBrowserFullscreen(active);
      if (!active) {
        setIsDistractionFreeFullscreen(false);
      }
    };
    const onEscExit = (event: KeyboardEvent) => {
      if (event.key === "Escape" && isDistractionFreeFullscreen && !showLivePanel && !confirmCloseTarget) {
        setIsDistractionFreeFullscreen(false);
      }
    };
    document.addEventListener("fullscreenchange", onFsChange);
    document.addEventListener("keydown", onEscExit);
    return () => {
      document.removeEventListener("fullscreenchange", onFsChange);
      document.removeEventListener("keydown", onEscExit);
    };
  }, [isDistractionFreeFullscreen, showLivePanel, confirmCloseTarget]);

  // Dismiss only the slide-over live attendance drawer on Escape without closing QR presentation
  useEffect(() => {
    if (!showLivePanel || confirmCloseTarget) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setShowLivePanel(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [showLivePanel, confirmCloseTarget]);

  const observedSessionId = presentingSession?.id ?? viewingHistorySession?.id ?? null;
  const presentingSessionId = presentingSession?.id ?? null;

  const applyAttendanceSnapshot = useCallback(
    (targetSessionId: string, list: AttendeeItem[], seq: number) => {
      if (!shouldApplyAttendanceSnapshot(seq, latestAppliedSeqRef.current)) {
        return;
      }
      latestAppliedSeqRef.current = seq;
      const deduped = dedupeAttendeesByStudent(list as LiveAttendeeItem[]) as AttendeeItem[];
      setAttendees(deduped);
      setSessions((prev) =>
        prev.map((s) =>
          s.id === targetSessionId ? { ...s, attendance_count: deduped.length } : s
        )
      );
    },
    []
  );

  const applyServerLifecycleUpdate = useCallback(
    (
      targetSessionId: string,
      meta: {
        serverNowMs?: number;
        sessionExpiresAt?: string | null;
        sessionClosedAt?: string | null;
        sessionClosed?: boolean;
        sessionExpired?: boolean;
        closeReason?: string | null;
      }
    ) => {
      if (typeof meta.serverNowMs === "number") {
        setSessionClockOffsetMs(meta.serverNowMs - Date.now());
      }

      const closedFlag = Boolean(meta.sessionClosed);
      const nextLifecycle = closedFlag
        ? meta.sessionExpired || meta.closeReason === "expired"
          ? ("expired" as const)
          : ("ended" as const)
        : undefined;

      setSessions((prev) =>
        prev.map((s) => {
          if (s.id !== targetSessionId) return s;
          return {
            ...s,
            expires_at: meta.sessionExpiresAt ?? s.expires_at,
            closed_at: closedFlag
              ? (meta.sessionClosedAt ?? s.closed_at ?? new Date(meta.serverNowMs ?? Date.now()).toISOString())
              : s.closed_at,
            close_reason: closedFlag
              ? (meta.closeReason ?? s.close_reason ?? (meta.sessionExpired ? "expired" : "manual"))
              : s.close_reason,
            is_active: closedFlag ? false : s.is_active,
            lifecycle_status: nextLifecycle ?? s.lifecycle_status,
          };
        })
      );

      setPresentingSession((prev) => {
        if (!prev || prev.id !== targetSessionId) return prev;
        if (closedFlag) {
          const closedRecord: InstructorSessionRecord = {
            ...prev,
            expires_at: meta.sessionExpiresAt ?? prev.expires_at,
            closed_at:
              meta.sessionClosedAt ??
              prev.closed_at ??
              new Date(meta.serverNowMs ?? Date.now()).toISOString(),
            close_reason:
              meta.closeReason ??
              prev.close_reason ??
              (meta.sessionExpired ? "expired" : "manual"),
            is_active: false,
            lifecycle_status: meta.sessionExpired ? "expired" : "ended",
          };
          setViewingHistorySession(closedRecord);
          setShowLivePanel(false);
          setShowManualForm(false);
          setOtp("");
          setQrToken("");
          setProjectorTiming(null);
          setProjectorCountdownSec(null);
          setExtensionBanner(null);
          setPageBanner({
            type: "err",
            text: meta.sessionExpired
              ? "انتهت مدة الجلسة وتم إغلاقها تلقائياً مع حفظ جميع سجلات الحضور."
              : "تم إغلاق الجلسة وتوقف استقبال الحضور مع حفظ جميع السجلات.",
          });
          if (document.fullscreenElement) {
            document.exitFullscreen?.().catch(() => {});
          }
          return null;
        }
        if (meta.sessionExpiresAt && meta.sessionExpiresAt !== prev.expires_at) {
          return { ...prev, expires_at: meta.sessionExpiresAt };
        }
        return prev;
      });
    },
    []
  );

  const fetchLiveSlice = useCallback(
    async (
      sessionId: string,
      include: string,
      options?: { updateAttendees?: boolean; updateEnrollment?: boolean; updateOtp?: boolean }
    ) => {
      const seq = options?.updateAttendees ? ++attendanceSeqRef.current : 0;
      const enrollEpoch = enrollmentPollEpochRef.current;
      const res = await fetch(
        `/api/instructor/attendance/live?sessionId=${encodeURIComponent(sessionId)}&include=${encodeURIComponent(include)}`,
        { method: "GET", cache: "no-store" }
      );
      const data = (await res.json()) as {
        ok?: boolean;
        error?: string;
        otp?: string;
        qrToken?: string;
        timing?: ServerTimingMetadata | null;
        attendees?: AttendeeItem[];
        enrollmentRequests?: InstructorEnrollmentRequestItem[];
        serverNowMs?: number;
        sessionExpiresAt?: string | null;
        sessionClosedAt?: string | null;
        sessionClosed?: boolean;
        sessionExpired?: boolean;
        closeReason?: string | null;
      };

      applyServerLifecycleUpdate(sessionId, data);

      if (!res.ok) {
        return data;
      }

      if (options?.updateOtp) {
        if (data.otp) setOtp(data.otp);
        if (data.qrToken) setQrToken(data.qrToken);
        if (data.timing) {
          projectorClockOffsetMsRef.current = data.timing.serverNowMs - Date.now();
          setSessionClockOffsetMs(data.timing.serverNowMs - Date.now());
          setProjectorTiming(data.timing);
          setProjectorCountdownSec(data.timing.remainingSeconds);
        }
      }

      if (options?.updateAttendees && Array.isArray(data.attendees)) {
        applyAttendanceSnapshot(sessionId, data.attendees, seq);
      }

      if (
        options?.updateEnrollment &&
        Array.isArray(data.enrollmentRequests) &&
        enrollmentPollEpochRef.current === enrollEpoch
      ) {
        setEnrollmentRequests(data.enrollmentRequests);
        setEnrollmentPanelError("");
      }

      return data;
    },
    [applyAttendanceSnapshot, applyServerLifecycleUpdate]
  );

  // Load attendees on session inspect/present & keep live list synchronized via authenticated Realtime + safe reconciliation
  useEffect(() => {
    if (!observedSessionId) return;

    let cancelled = false;
    attendanceSeqRef.current = 0;
    latestAppliedSeqRef.current = 0;

    const loadInitial = async () => {
      setLoadingAttendees(true);
      try {
        const seq = ++attendanceSeqRef.current;
        const res = await fetch(
          `/api/instructor/attendance/live?sessionId=${encodeURIComponent(observedSessionId)}&include=attendees`,
          { method: "GET", cache: "no-store" }
        );
        if (!cancelled && res.ok) {
          const data = (await res.json()) as {
            attendees?: AttendeeItem[];
            serverNowMs?: number;
            sessionExpiresAt?: string | null;
            sessionClosedAt?: string | null;
            sessionClosed?: boolean;
            sessionExpired?: boolean;
            closeReason?: string | null;
          };
          applyServerLifecycleUpdate(observedSessionId, data);
          if (Array.isArray(data.attendees)) {
            applyAttendanceSnapshot(observedSessionId, data.attendees, seq);
          }
        }
      } finally {
        if (!cancelled) {
          setLoadingAttendees(false);
        }
      }
    };
    loadInitial();

    if (!presentingSessionId) {
      return () => {
        cancelled = true;
      };
    }

    setRealtimeStatus("connecting");
    let activeChannel: ReturnType<typeof supabase.channel> | null = null;
    let reconcileTimer: ReturnType<typeof setInterval> | null = null;
    let authSub: { unsubscribe: () => void } | null = null;

    const reconcile = async () => {
      if (cancelled) return;
      try {
        await fetchLiveSlice(presentingSessionId, "attendees,enrollment", {
          updateAttendees: true,
          updateEnrollment: true,
        });
      } catch {
        // Keep interval alive on transient network drops
      }
    };

    const startRealtime = async () => {
      try {
        const {
          data: { session },
        } = await supabase.auth.getSession();
        if (session?.access_token) {
          supabase.realtime.setAuth(session.access_token);
        }
      } catch {
        // Fallback polling continues safely
      }

      if (cancelled) return;

      const {
        data: { subscription },
      } = supabase.auth.onAuthStateChange(
        (_event: string, nextSession: { access_token?: string } | null) => {
          if (nextSession?.access_token) {
            supabase.realtime.setAuth(nextSession.access_token);
          }
        }
      );
      authSub = subscription;

      activeChannel = supabase
        .channel(`attendance_changes_${presentingSessionId}`)
        .on(
          "postgres_changes",
          {
            event: "INSERT",
            schema: "public",
            table: "attendance",
            filter: `session_id=eq.${presentingSessionId}`,
          },
          async () => {
            if (cancelled) return;
            try {
              await fetchLiveSlice(presentingSessionId, "attendees", {
                updateAttendees: true,
              });
            } catch {
              // Reconciliation timer handles missed refreshes
            }
          }
        )
        .subscribe((status: string) => {
          if (cancelled) return;
          if (status === "SUBSCRIBED") {
            setRealtimeStatus("subscribed");
            reconcile();
          } else if (
            status === "CHANNEL_ERROR" ||
            status === "TIMED_OUT" ||
            status === "CLOSED"
          ) {
            setRealtimeStatus("reconnecting");
            reconcile();
          }
        });
    };

    startRealtime();
    reconcileTimer = setInterval(reconcile, 3000);

    const onVisibilityOrOnline = () => {
      if (document.visibilityState === "visible") {
        reconcile();
      }
    };
    window.addEventListener("online", onVisibilityOrOnline);
    window.addEventListener("focus", onVisibilityOrOnline);
    document.addEventListener("visibilitychange", onVisibilityOrOnline);

    return () => {
      cancelled = true;
      if (reconcileTimer) clearInterval(reconcileTimer);
      window.removeEventListener("online", onVisibilityOrOnline);
      window.removeEventListener("focus", onVisibilityOrOnline);
      document.removeEventListener("visibilitychange", onVisibilityOrOnline);
      authSub?.unsubscribe();
      if (activeChannel) supabase.removeChannel(activeChannel);
    };
  }, [observedSessionId, presentingSessionId, supabase, applyAttendanceSnapshot, applyServerLifecycleUpdate, fetchLiveSlice]);

  // Synchronized server-aligned OTP polling + boundary refresh (non-queued route handler)
  useEffect(() => {
    if (!presentingSessionId) return;

    let cancelled = false;
    let boundaryTimer: ReturnType<typeof setTimeout> | null = null;

    const refreshOtp = async () => {
      try {
        const res = await fetchLiveSlice(presentingSessionId, "otp", {
          updateOtp: true,
        });
        if (cancelled) return;
        if (res?.timing) {
          if (boundaryTimer) clearTimeout(boundaryTimer);
          const msUntilNextBoundary = Math.max(
            250,
            res.timing.stepEndsAtMs - res.timing.serverNowMs + 150
          );
          boundaryTimer = setTimeout(refreshOtp, msUntilNextBoundary);
        }
      } catch {
        // Retry on next 2s interval
      }
    };

    refreshOtp();
    const interval = setInterval(refreshOtp, 2000);
    return () => {
      cancelled = true;
      clearInterval(interval);
      if (boundaryTimer) clearTimeout(boundaryTimer);
    };
  }, [presentingSessionId, fetchLiveSlice]);

  // Smooth server-aligned countdown display on projector
  useEffect(() => {
    if (!presentingSessionId || !projectorTiming) return;
    const tick = setInterval(() => {
      const serverNow = Date.now() + projectorClockOffsetMsRef.current;
      const remSec = Math.max(
        0,
        Math.ceil((projectorTiming.stepEndsAtMs - serverNow) / 1000)
      );
      setProjectorCountdownSec(remSec);
    }, 250);
    return () => clearInterval(tick);
  }, [presentingSessionId, projectorTiming]);

  const activeCountdownSession = useMemo(
    () => presentingSession ?? sessions.find((s) => s.is_active && s.closed_at === null) ?? null,
    [presentingSession, sessions]
  );

  // Server-synchronized 1s lifecycle countdown & automatic closure reconciliation at deadline
  useEffect(() => {
    if (!activeCountdownSession) return;
    const tick = setInterval(() => {
      const nowMs = Date.now();
      setSessionNowTickMs(nowMs);
      const serverNowMs = nowMs + sessionClockOffsetMs;
      const expiresMs = resolveSessionExpiresAtMs(activeCountdownSession);
      if (
        !Number.isNaN(expiresMs) &&
        serverNowMs >= expiresMs &&
        autoCloseReconciledRef.current !== activeCountdownSession.id
      ) {
        autoCloseReconciledRef.current = activeCountdownSession.id;
        void fetchLiveSlice(activeCountdownSession.id, "attendees", {
          updateAttendees: true,
        });
      }
    }, 1000);
    return () => clearInterval(tick);
  }, [activeCountdownSession, sessionClockOffsetMs, fetchLiveSlice]);

  const loadEnrollmentRequests = useCallback(
    async (sessionId: string) => {
      await fetchLiveSlice(sessionId, "enrollment", { updateEnrollment: true });
    },
    [fetchLiveSlice]
  );

  useEffect(() => {
    if (!presentingSessionId) {
      setEnrollmentRequests([]);
      setEnrollmentPanelSuccess("");
      setEnrollmentPanelError("");
      return;
    }
    loadEnrollmentRequests(presentingSessionId);
  }, [presentingSessionId, loadEnrollmentRequests]);

  const handleDecideSessionEnrollment = async (
    requestId: string,
    decision: "approved" | "rejected"
  ) => {
    if (!presentingSession || enrollmentDecisionBusyId) return;
    enrollmentPollEpochRef.current += 1;
    setEnrollmentDecisionBusyId(requestId);
    setEnrollmentPanelError("");
    setEnrollmentPanelSuccess("");
    try {
      const res = await decideFirstEnrollmentRequestAction(requestId, decision);
      if ("error" in res) {
        setEnrollmentPanelError(res.error);
        await loadEnrollmentRequests(presentingSession.id);
        return;
      }

      const nextStatus =
        res.outcome === "APPROVED"
          ? "approved"
          : res.outcome === "EXPIRED"
            ? "expired"
            : "rejected";

      setEnrollmentRequests((prev) =>
        prev.map((item) =>
          item.id === requestId
            ? {
                ...item,
                status: nextStatus,
                expires_at: res.expiresAt ?? item.expires_at,
                reviewed_at: new Date().toISOString(),
              }
            : item
        )
      );
      setEnrollmentPanelSuccess(
        res.outcome === "APPROVED"
          ? "تمت الموافقة — بانتظار إتمام الطالب لتسجيل الجهاز (صالحة 3 دقائق)."
          : res.outcome === "EXPIRED"
            ? "انتهت مهلة هذا الطلب قبل الاعتماد."
            : "تم رفض طلب التسجيل الأول وتوثيقه."
      );
      await loadEnrollmentRequests(presentingSession.id);
    } finally {
      setEnrollmentDecisionBusyId(null);
    }
  };

  const globalOpenSession = useMemo(
    () => sessions.find((s) => s.is_active) ?? null,
    [sessions]
  );

  const selectedCourse = useMemo(
    () => courses.find((c) => c.id === selectedCourseId) ?? null,
    [courses, selectedCourseId]
  );

  const courseSessions = useMemo(
    () => sessions.filter((s) => s.course_id === selectedCourseId),
    [sessions, selectedCourseId]
  );

  const handleStartSession = async () => {
    if (!selectedCourseId || startingBusy) {
      if (!selectedCourseId) {
        setPageBanner({ type: "err", text: "يرجى اختيار المادة أولاً قبل بدء الجلسة." });
      }
      return;
    }

    setStartingBusy(true);
    setPageBanner(null);
    try {
      const res = await startSessionAction(selectedCourseId);
      if (res.error || !res.session) {
        setPageBanner({ type: "err", text: res.error || "تعذر بدء الجلسة." });
        return;
      }

      const openedMs = new Date(res.session.opened_at).getTime();
      const fallbackExpiresAt = Number.isNaN(openedMs)
        ? new Date(Date.now() + DEFAULT_SESSION_DURATION_MINUTES * 60_000).toISOString()
        : new Date(openedMs + DEFAULT_SESSION_DURATION_MINUTES * 60_000).toISOString();

      const createdRecord: InstructorSessionRecord = {
        id: res.session.id,
        course_id: res.session.course_id,
        course_title: selectedCourse?.title ?? "مادة دراسية",
        course_code: selectedCourse?.code ?? null,
        is_active: res.session.is_active,
        opened_at: res.session.opened_at,
        closed_at: null,
        expires_at: res.session.expires_at ?? fallbackExpiresAt,
        close_reason: null,
        lifecycle_status: "active",
        attendance_count: 0,
      };

      autoCloseReconciledRef.current = null;
      setExtensionBanner(null);
      setSessions((prev) => [createdRecord, ...prev]);
      setViewingHistorySession(null);
      setShowLivePanel(false);
      setShowManualForm(false);
      setAttendees([]);
      setOtp(res.otp || "");
      setQrToken(res.qrToken || "");
      if (res.timing) {
        projectorClockOffsetMsRef.current = res.timing.serverNowMs - Date.now();
        setProjectorTiming(res.timing);
        setProjectorCountdownSec(res.timing.remainingSeconds);
      }
      setPresentingSession(createdRecord);
    } catch {
      setPageBanner({ type: "err", text: "تعذر الاتصال بالخادم لبدء الجلسة. حاول مرة أخرى." });
    } finally {
      setStartingBusy(false);
    }
  };

  const handleOpenQrPresentation = async (sessionRecord: InstructorSessionRecord) => {
    if (sessionRecord.lifecycle_status !== "active" || openingQrSessionId) return;
    setOpeningQrSessionId(sessionRecord.id);
    setPageBanner(null);
    setViewingHistorySession(null);
    setShowLivePanel(false);
    setShowManualForm(false);
    try {
      const data = await fetchLiveSlice(sessionRecord.id, "otp", { updateOtp: true });
      if (data.error) {
        setPageBanner({ type: "err", text: data.error });
        setPresentingSession(null);
        return;
      }
      setPresentingSession(sessionRecord);
    } catch {
      setPageBanner({ type: "err", text: "تعذر الاتصال بالخادم لفتح شاشة QR. حاول مرة أخرى." });
      setPresentingSession(null);
    } finally {
      setOpeningQrSessionId(null);
    }
  };

  const handleExtendSession = async (
    sessionRecord: InstructorSessionRecord,
    minutes: SessionExtensionMinutes
  ) => {
    if (extendingState || !sessionRecord.is_active || sessionRecord.closed_at !== null) {
      return;
    }

    setExtendingState({ sessionId: sessionRecord.id, minutes });
    setExtensionBanner(null);
    setPageBanner(null);

    try {
      const res = await fetch("/api/instructor/attendance/extend", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({
          sessionId: sessionRecord.id,
          extensionMinutes: minutes,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        error?: string;
        newExpiresAt?: string;
        extensionMinutes?: number;
        serverNowMs?: number;
      };

      if (typeof data.serverNowMs === "number") {
        setSessionClockOffsetMs(data.serverNowMs - Date.now());
      }

      if (!res.ok || !data.newExpiresAt) {
        const msg = data.error || "تعذر تمديد مدة الجلسة.";
        setExtensionBanner({ type: "err", text: msg });
        setPageBanner({ type: "err", text: msg });
        if (res.status === 409) {
          await reloadManagementData(selectedCourseId || undefined);
        }
        return;
      }

      const nextExpiresAt = data.newExpiresAt;
      autoCloseReconciledRef.current = null;

      setSessions((prev) =>
        prev.map((s) =>
          s.id === sessionRecord.id
            ? { ...s, expires_at: nextExpiresAt, lifecycle_status: "active" }
            : s
        )
      );
      setPresentingSession((prev) =>
        prev && prev.id === sessionRecord.id
          ? { ...prev, expires_at: nextExpiresAt, lifecycle_status: "active" }
          : prev
      );

      const formattedNewDeadline = new Date(nextExpiresAt).toLocaleTimeString("ar-EG", {
        hour: "2-digit",
        minute: "2-digit",
      });
      const okMsg = `تم تمديد الجلسة +${minutes} دقيقة. موعد الإغلاق الجديد: ${formattedNewDeadline}`;
      setExtensionBanner({ type: "ok", text: okMsg });
      setPageBanner({ type: "ok", text: okMsg });
    } catch {
      const msg = "تعذر الاتصال بالخادم لتمديد الجلسة. حاول مرة أخرى.";
      setExtensionBanner({ type: "err", text: msg });
      setPageBanner({ type: "err", text: msg });
    } finally {
      setExtendingState(null);
    }
  };

  const handleToggleBrowserFullscreen = async () => {
    const nextState = !(isBrowserFullscreen || isDistractionFreeFullscreen);
    if (nextState) {
      setShowLivePanel(false);
      setIsDistractionFreeFullscreen(true);
      try {
        if (!document.fullscreenElement) {
          await (presentationRef.current ?? document.documentElement).requestFullscreen?.();
        }
      } catch {
        // Browser Fullscreen API unavailable or blocked; distraction-free fullscreen fallback stays active.
      }
    } else {
      setIsDistractionFreeFullscreen(false);
      try {
        if (document.fullscreenElement) {
          await document.exitFullscreen?.();
        }
      } catch {
        // ignore
      }
    }
  };

  const handleExitPresentation = async () => {
    if (exitingPresentationBusy) return;
    setExitingPresentationBusy(true);
    try {
      setIsDistractionFreeFullscreen(false);
      if (document.fullscreenElement) {
        try {
          await document.exitFullscreen();
        } catch {
          // ignore
        }
      }
      setPresentingSession(null);
      setShowLivePanel(false);
      setShowManualForm(false);
      setOtp("");
      setQrToken("");
      setProjectorTiming(null);
      setProjectorCountdownSec(null);
      await reloadManagementData(selectedCourseId);
    } finally {
      setExitingPresentationBusy(false);
    }
  };

  const handleConfirmCloseSession = async () => {
    if (!confirmCloseTarget || closingBusy) return;
    setClosingBusy(true);
    try {
      const targetId = confirmCloseTarget.id;
      const res = await closeSessionAction(targetId);
      if (res.error) {
        setPageBanner({ type: "err", text: res.error });
        setConfirmCloseTarget(null);
        return;
      }

      if (document.fullscreenElement) {
        try {
          await document.exitFullscreen();
        } catch {
          // ignore
        }
      }

      if (presentingSession?.id === targetId) {
        setPresentingSession(null);
        setShowLivePanel(false);
        setOtp("");
        setQrToken("");
        setProjectorTiming(null);
        setProjectorCountdownSec(null);
      }
      setConfirmCloseTarget(null);
      setPageBanner({ type: "ok", text: "تم إنهاء الجلسة وإغلاق استقبال الحضور بنجاح." });
      await reloadManagementData(selectedCourseId);
    } finally {
      setClosingBusy(false);
    }
  };

  const handleRefreshAttendeesNow = async () => {
    if (!presentingSession || refreshingAttendees) return;
    setRefreshingAttendees(true);
    try {
      await fetchLiveSlice(presentingSession.id, "attendees,enrollment", {
        updateAttendees: true,
        updateEnrollment: true,
      });
    } finally {
      setRefreshingAttendees(false);
    }
  };

  const openManualFallback = async () => {
    if (!presentingSession || loadingManualCandidates) return;
    if (showManualForm) {
      setShowManualForm(false);
      return;
    }
    setLoadingManualCandidates(true);
    setManualError("");
    setManualSuccess("");
    try {
      const res = await fetch(
        `/api/instructor/attendance/manual?sessionId=${encodeURIComponent(presentingSession.id)}`,
        { method: "GET", cache: "no-store" }
      );
      const data = (await res.json()) as {
        candidates?: ManualAttendanceCandidate[];
        error?: string;
      };
      if (!res.ok || data.error) {
        setManualError(data.error || "تعذر تحميل قائمة الطلاب المسجلين.");
      }
      setManualCandidates(data.candidates ?? []);
      setManualSearchQuery("");
      setManualStudentId("");
      setManualReason("");
      setShowManualForm(true);
    } catch {
      setManualError("تعذر تحميل قائمة الطلاب المسجلين. حاول مرة أخرى.");
    } finally {
      setLoadingManualCandidates(false);
    }
  };

  const submitManualFallback = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!presentingSession || manualBusy) return;
    if (!manualStudentId) {
      setManualError("يرجى اختيار الطالب أولاً.");
      return;
    }

    setManualBusy(true);
    setManualError("");
    setManualSuccess("");
    try {
      const res = await fetch("/api/instructor/attendance/manual", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId: presentingSession.id,
          studentId: manualStudentId,
          reason: manualReason,
          status: "manual",
        }),
      });
      const data = (await res.json()) as {
        success?: boolean;
        attendee?: AttendeeItem | null;
        error?: string;
      };
      if (!res.ok || data.error) {
        setManualError(data.error || "تعذر تسجيل الحضور اليدوي.");
        return;
      }

      if (data.attendee) {
        const nextSeq = ++attendanceSeqRef.current;
        latestAppliedSeqRef.current = nextSeq;
        const nextMerged = mergeServerConfirmedAttendee(
          attendees as LiveAttendeeItem[],
          data.attendee as LiveAttendeeItem
        ) as AttendeeItem[];
        setAttendees(nextMerged);
        setSessions((curr) =>
          curr.map((s) =>
            s.id === presentingSession.id
              ? { ...s, attendance_count: nextMerged.length }
              : s
          )
        );
      } else {
        await fetchLiveSlice(presentingSession.id, "attendees", {
          updateAttendees: true,
        });
      }

      setManualCandidates((prev) => prev.filter((c) => c.id !== manualStudentId));
      setManualSearchQuery("");
      setManualStudentId("");
      setManualReason("");
      setManualSuccess("تم تسجيل الحضور اليدوي بنجاح.");
      setShowManualForm(false);
    } catch {
      setManualError("تعذر الاتصال بالخادم لتسجيل الحضور اليدوي. حاول مرة أخرى.");
    } finally {
      setManualBusy(false);
    }
  };

  const handleExportSessionAttendance = (sessionRecord: InstructorSessionRecord) => {
    if (attendees.length === 0) return;
    const rows = attendees.map((a, idx) => ({
      "م": idx + 1,
      "الكود الجامعي": sanitizeSpreadsheetCell(a.students?.student_code ?? ""),
      "اسم الطالب": sanitizeSpreadsheetCell(a.students?.name ?? ""),
      "الفرقة": sanitizeSpreadsheetCell(a.students?.academic_year ?? ""),
      "طريقة التسجيل": a.attendance_source === "manual" ? "يدوي" : "إلكتروني (QR)",
      "الحالة": a.status === "absent" ? "غياب" : "حاضر",
      "السبب": sanitizeSpreadsheetCell(a.manual_reason ?? ""),
      "وقت التسجيل": new Date(a.recorded_at).toLocaleString("ar-EG"),
    }));
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "الحضور");
    XLSX.writeFile(
      wb,
      `hadarni_session_${sessionRecord.id.slice(0, 8)}_${new Date().toISOString().slice(0, 10)}.xlsx`
    );
  };

  const statusBadge = (status: InstructorSessionRecord["lifecycle_status"]) => {
    if (status === "active") {
      return (
        <span className="inline-flex items-center gap-1 rounded-md bg-emerald-500/15 px-2.5 py-0.5 text-xs font-bold text-emerald-600 dark:text-emerald-300">
          <span className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse" />
          نشطة الآن
        </span>
      );
    }
    if (status === "expired") {
      return (
        <span className="inline-flex items-center gap-1 rounded-md bg-amber-500/15 px-2.5 py-0.5 text-xs font-bold text-amber-700 dark:text-amber-300">
          <AlertTriangle className="h-3.5 w-3.5" />
          منتهية الصلاحية (12+ ساعة)
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 rounded-md bg-slate-500/15 px-2.5 py-0.5 text-xs font-bold text-slate-600 dark:text-slate-300">
        <CheckCircle2 className="h-3.5 w-3.5" />
        منتهية
      </span>
    );
  };

  const memoizedQrValue = useMemo(() => {
    if (!presentingSession) return "";
    return buildAttendanceQrUrl(presentingSession.id, qrToken);
  }, [presentingSession, qrToken]);

  // ── Full-Viewport QR Presentation Mode (F-03) ──
  if (presentingSession) {
    const qrValue = memoizedQrValue;
    const isFullscreenDisplay = isBrowserFullscreen || isDistractionFreeFullscreen;
    const syncedNowMs = sessionNowTickMs + sessionClockOffsetMs;
    const sessionExpiresMs = resolveSessionExpiresAtMs(presentingSession);
    const sessionRemainingMs = Number.isNaN(sessionExpiresMs)
      ? 0
      : Math.max(0, sessionExpiresMs - syncedNowMs);
    const isEndingSoon = sessionRemainingMs > 0 && sessionRemainingMs <= 15 * 60_000;
    const isCriticalSoon = sessionRemainingMs > 0 && sessionRemainingMs <= 5 * 60_000;
    const isExtendingThis = extendingState?.sessionId === presentingSession.id;
    const pendingEnrollmentRequests = enrollmentRequests.filter((r) => r.status === "pending");
    const statusPriority: Record<string, number> = {
      pending: 0,
      approved: 1,
      consumed: 2,
      expired: 3,
      rejected: 4,
      revoked: 5,
    };
    const visibleEnrollmentRequests = [...enrollmentRequests].sort(
      (a, b) => (statusPriority[a.status] ?? 9) - (statusPriority[b.status] ?? 9)
    );

    return (
      <div
        ref={presentationRef}
        className="fixed inset-0 z-50 flex flex-col bg-background text-foreground overflow-x-hidden overflow-y-auto"
      >
        {/* Minimal Presentation Header (auto-compact in dedicated Full-Screen Mode) */}
        {isFullscreenDisplay ? (
          <div className="w-full border-b border-slate-200/80 dark:border-white/10 bg-white/90 dark:bg-slate-950/90 px-4 sm:px-6 py-2 backdrop-blur-md">
            <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2.5 min-w-0">
                <span className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 dark:bg-white px-2.5 py-1 font-heading text-xs font-extrabold text-white dark:text-slate-900">
                  حضّرني
                </span>
                <span className="text-sm sm:text-base font-bold text-slate-900 dark:text-slate-100 truncate">
                  {presentingSession.course_title}
                  {presentingSession.course_code ? ` (${presentingSession.course_code})` : ""}
                </span>
                <span
                  className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-bold tabular-nums ${
                    isCriticalSoon
                      ? "bg-red-500/15 text-red-700 dark:text-red-300"
                      : isEndingSoon
                        ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                        : "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                  }`}
                >
                  <Clock className="h-3.5 w-3.5" />
                  متبقي: {formatRemainingDuration(sessionRemainingMs)}
                </span>
              </div>
              <button
                type="button"
                onClick={handleToggleBrowserFullscreen}
                className="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-white dark:hover:bg-slate-200 text-white dark:text-slate-900 px-3.5 text-xs sm:text-sm font-bold transition shadow-xs"
              >
                <Minimize2 className="h-4 w-4" />
                <span>خروج من ملء الشاشة</span>
              </button>
            </div>
          </div>
        ) : (
        <header className="w-full border-b border-[var(--hd-border)] bg-[var(--hd-surface)] px-3 sm:px-6 py-3">
          <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-2 sm:gap-3 min-w-0">
              <span className="inline-flex items-center gap-1.5 rounded-md bg-emerald-500/15 px-2.5 py-1 text-xs font-bold text-emerald-700 dark:text-emerald-300 shrink-0">
                <span className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse" />
                تستقبل الحضور
              </span>
              <h1 className="text-base sm:text-lg font-heading font-extrabold text-slate-900 dark:text-slate-100 truncate max-w-full">
                {presentingSession.course_title}
                {presentingSession.course_code ? ` (${presentingSession.course_code})` : ""}
              </h1>
              <span
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-bold tabular-nums shrink-0 ${
                  isCriticalSoon
                    ? "bg-red-500/15 text-red-700 dark:text-red-300"
                    : isEndingSoon
                      ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                      : "bg-slate-500/10 text-slate-700 dark:text-slate-200"
                }`}
                title={`تنتهي تلقائياً في ${new Date(sessionExpiresMs).toLocaleTimeString("ar-EG")}`}
              >
                <Clock className="h-3.5 w-3.5" />
                <span>متبقي: {formatRemainingDuration(sessionRemainingMs)}</span>
                <span className="hidden sm:inline opacity-70">
                  (حتى{" "}
                  {new Date(sessionExpiresMs).toLocaleTimeString("ar-EG", {
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                  )
                </span>
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
              <div className="inline-flex items-center gap-1 rounded-xl bg-amber-500/10 p-0.5">
                <button
                  type="button"
                  disabled={Boolean(extendingState) || sessionRemainingMs <= 0}
                  aria-busy={isExtendingThis && extendingState?.minutes === 15}
                  onClick={() => handleExtendSession(presentingSession, 15)}
                  className="inline-flex h-8 items-center justify-center gap-1 rounded-lg hover:bg-amber-500/20 text-amber-800 dark:text-amber-200 px-2.5 text-xs font-bold transition disabled:opacity-50"
                >
                  {isExtendingThis && extendingState?.minutes === 15 && <LoadingSpinner size="sm" />}
                  <span>+15 دقيقة</span>
                </button>
                <button
                  type="button"
                  disabled={Boolean(extendingState) || sessionRemainingMs <= 0}
                  aria-busy={isExtendingThis && extendingState?.minutes === 30}
                  onClick={() => handleExtendSession(presentingSession, 30)}
                  className="inline-flex h-8 items-center justify-center gap-1 rounded-lg hover:bg-amber-500/20 text-amber-800 dark:text-amber-200 px-2.5 text-xs font-bold transition disabled:opacity-50"
                >
                  {isExtendingThis && extendingState?.minutes === 30 && <LoadingSpinner size="sm" />}
                  <span>+30 دقيقة</span>
                </button>
              </div>

              <button
                type="button"
                onClick={() => setShowLivePanel((v) => !v)}
                className="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl border border-blue-200 dark:border-blue-500/30 bg-blue-600/10 hover:bg-blue-600/20 text-blue-700 dark:text-blue-300 px-3 text-xs font-bold transition"
              >
                <Users className="h-3.5 w-3.5" />
                <span>الحضور اللحظي ({attendees.length})</span>
                {pendingEnrollmentRequests.length > 0 && (
                  <span className="rounded-full bg-amber-500 text-white px-1.5 py-0.5 text-[10px] font-extrabold animate-pulse">
                    {pendingEnrollmentRequests.length} ربط جهاز
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={handleToggleBrowserFullscreen}
                className="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl hd-btn-primary px-3 text-xs font-bold transition shadow-xs"
                title="تفعيل وضع ملء الشاشة للعرض"
              >
                <Maximize2 className="h-3.5 w-3.5" />
                <span>ملء الشاشة</span>
              </button>

              <button
                type="button"
                disabled={exitingPresentationBusy}
                aria-busy={exitingPresentationBusy}
                onClick={handleExitPresentation}
                className="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl border border-slate-200 dark:border-white/15 bg-black/5 hover:bg-black/10 dark:bg-white/10 dark:hover:bg-white/20 px-3 text-xs font-bold transition disabled:opacity-50"
              >
                {exitingPresentationBusy ? (
                  <LoadingSpinner size="sm" />
                ) : (
                  <ArrowRight className="h-3.5 w-3.5" />
                )}
                <span>{exitingPresentationBusy ? "جاري العودة..." : "إدارة الجلسات"}</span>
              </button>

              <button
                type="button"
                onClick={() => setConfirmCloseTarget(presentingSession)}
                className="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl bg-red-600 hover:bg-red-700 text-white px-3.5 text-xs font-bold transition shadow-xs"
              >
                إنهاء الجلسة
              </button>
            </div>
          </div>
        </header>
        )}

        {extensionBanner && !isFullscreenDisplay && (
          <div
            role="status"
            className={`mx-4 sm:mx-6 mt-2.5 rounded-xl border px-4 py-2 text-xs sm:text-sm font-bold flex items-center justify-between gap-2 ${
              extensionBanner.type === "ok"
                ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                : "border-red-500/30 bg-red-500/10 text-red-700 dark:text-red-300"
            }`}
          >
            <span>{extensionBanner.text}</span>
            <button
              type="button"
              onClick={() => setExtensionBanner(null)}
              className="opacity-70 hover:opacity-100"
              aria-label="إخفاء التنبيه"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        {/* Unified Lecture-Hall Presentation Stage: physical LEFT = TOTP on Desktop/Landscape, QR Top + TOTP Bottom on Portrait/Mobile */}
        <main
          dir="ltr"
          data-testid="qr-presentation-stage"
          className={`flex-1 w-full min-w-0 mx-auto flex flex-col-reverse lg:flex-row items-center justify-center ${
            isFullscreenDisplay
              ? "max-w-[1680px] gap-3 sm:gap-5 lg:gap-8 xl:gap-10 px-3 sm:px-6 py-2 sm:py-3"
              : "max-w-[1680px] gap-3 sm:gap-5 lg:gap-7 xl:gap-10 px-3 sm:px-6 py-2.5 sm:py-4"
          }`}
        >
          {/* Physical LEFT panel on Desktop/Landscape (below QR on Portrait Tablet & Mobile via flex-col-reverse) */}
          <section
            dir="rtl"
            aria-label="رمز التحقق السريع"
            data-testid="qr-totp-left-panel"
            className={`w-full max-w-[366px] sm:max-w-[540px] lg:max-w-none shrink-0 flex flex-col items-center justify-center rounded-[24px] border border-[var(--hd-border)] bg-[var(--hd-surface)] shadow-sm text-center ${
              isFullscreenDisplay
                ? "lg:w-[260px] xl:w-[300px] px-4 py-4 sm:px-5 sm:py-5 space-y-3"
                : "lg:w-[248px] xl:w-[290px] px-3.5 py-3.5 sm:px-5 sm:py-5 space-y-2.5 sm:space-y-3.5"
            }`}
          >
            <div className="space-y-0.5">
              <h2 className="text-sm sm:text-base font-heading font-extrabold text-slate-900 dark:text-slate-100">
                رمز التحقق السريع
              </h2>
              <p className="text-[11px] sm:text-xs font-semibold text-slate-500 dark:text-slate-400">
                يتجدد تلقائياً كل 30 ثانية
              </p>
            </div>

            <div
              dir="ltr"
              className="grid grid-cols-4 gap-1.5 sm:gap-2 w-full rounded-[18px] bg-[var(--hd-surface-muted)] border border-[var(--hd-border)] p-2 sm:p-2.5"
            >
              {(otp || "----")
                .slice(0, 4)
                .padEnd(4, "-")
                .split("")
                .map((digit, index) => (
                  <span
                    key={index}
                    className="flex items-center justify-center rounded-[14px] bg-[var(--hd-surface)] border border-[var(--hd-border)] py-2 sm:py-2.5 lg:py-3 font-mono text-3xl sm:text-4xl lg:text-[2.15rem] xl:text-5xl font-black text-[var(--hd-accent)] tabular-nums shadow-2xs"
                  >
                    {digit}
                  </span>
                ))}
            </div>

            {projectorCountdownSec !== null && (
              <div className="w-full space-y-1.5 pt-0.5">
                <p className="text-xs sm:text-sm font-bold text-[var(--hd-accent)]">
                  يتجدد الرمز خلال{" "}
                  <span dir="ltr" className="font-mono font-black tabular-nums">
                    {projectorCountdownSec}s
                  </span>
                </p>
                <div
                  className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--hd-surface-muted)]"
                  aria-hidden="true"
                >
                  <div
                    className="h-full rounded-full bg-[var(--hd-accent)] transition-[width] duration-700 ease-linear"
                    style={{
                      width: `${Math.min(100, Math.max(0, Math.round((projectorCountdownSec / 30) * 100)))}%`,
                    }}
                  />
                </div>
              </div>
            )}
          </section>

          {/* Dominant Standard-Square QR Frame (Top on Portrait/Mobile, Right in Unified Desktop Stage) */}
          <section
            dir="rtl"
            aria-label="رمز QR للحضور"
            data-testid="qr-code-primary-stage"
            className="w-full lg:w-auto min-w-0 flex items-center justify-center"
          >
            {qrToken ? (
              <BrandedQr
                value={qrValue}
                variant="standard-square"
                sizeMode={isFullscreenDisplay ? "fullscreen" : "standard"}
              />
            ) : (
              <div className="bg-[var(--hd-surface)] p-8 rounded-[24px] shadow-sm border border-[var(--hd-border)] flex items-center justify-center min-h-[280px] min-w-[280px]">
                <InlineLoadingBanner label="جاري تجهيز رمز QR..." />
              </div>
            )}
          </section>
        </main>

        {/* Collapsible Live Attendance Drawer (never permanently shrinks the QR) */}
        {showLivePanel && (
          <aside
            aria-label="سجل الحضور اللحظي"
            className="fixed inset-y-0 left-0 z-50 w-full max-w-md border-r border-[var(--hd-border)] bg-[var(--hd-surface)] text-[var(--hd-text-primary)] shadow-2xl flex flex-col"
          >
            <div className="flex items-center justify-between border-b border-[var(--hd-border)] px-5 py-4">
              <div>
                <h2 className="text-lg font-extrabold">المحضر اللحظي</h2>
                <div className="flex items-center gap-2 mt-0.5">
                  <p className="text-xs text-[var(--hd-text-secondary)]">{attendees.length} طالب مسجل</p>
                  <span
                    className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-bold ${
                      realtimeStatus === "subscribed"
                        ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                        : "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                    }`}
                  >
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${
                        realtimeStatus === "subscribed" ? "bg-emerald-500" : "bg-amber-500 animate-pulse"
                      }`}
                    />
                    {realtimeStatus === "subscribed" ? "مزامنة فورية" : "مزامنة تلقائية"}
                  </span>
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={refreshingAttendees}
                  aria-busy={refreshingAttendees}
                  aria-label="تحديث سجل الحضور"
                  onClick={handleRefreshAttendeesNow}
                  className="rounded-full p-2 border border-[var(--hd-border)] bg-[var(--hd-surface-muted)] hover:bg-black/5 dark:hover:bg-white/10 disabled:opacity-50 transition"
                >
                  <RefreshCw className={`h-4 w-4 ${refreshingAttendees ? "animate-spin" : ""}`} />
                </button>
                <button
                  type="button"
                  disabled={loadingManualCandidates}
                  aria-busy={loadingManualCandidates}
                  onClick={openManualFallback}
                  className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/15 hover:bg-amber-500/25 text-amber-700 dark:text-amber-300 px-3.5 py-1.5 text-xs font-bold transition disabled:opacity-50"
                >
                  {loadingManualCandidates && <LoadingSpinner size="xs" />}
                  <span>
                    {loadingManualCandidates
                      ? "جاري التجهيز..."
                      : showManualForm
                        ? "إخفاء اليدوي"
                        : "تسجيل يدوي"}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowLivePanel(false)}
                  aria-label="إغلاق لوحة الحضور"
                  className="rounded-full p-2 border border-[var(--hd-border)] bg-[var(--hd-surface-muted)] hover:bg-black/5 dark:hover:bg-white/10 transition"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-4">
              {visibleEnrollmentRequests.length > 0 && (
                <div className="p-4 rounded-[22px] bg-amber-500/10 border border-amber-500/30 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-extrabold text-amber-800 dark:text-amber-300">
                      طلبات ربط الجهاز لأول مرة (معلّق: {pendingEnrollmentRequests.length})
                    </span>
                  </div>
                  {enrollmentPanelSuccess && (
                    <p
                      role="status"
                      className="rounded-xl bg-emerald-500/15 border border-emerald-500/30 px-3 py-2 text-xs font-bold text-emerald-700 dark:text-emerald-300"
                    >
                      {enrollmentPanelSuccess}
                    </p>
                  )}
                  {enrollmentPanelError && (
                    <p
                      role="alert"
                      className="rounded-xl bg-red-500/15 border border-red-500/30 px-3 py-2 text-xs font-bold text-red-600 dark:text-red-400"
                    >
                      {enrollmentPanelError}
                    </p>
                  )}
                  <div className="space-y-2">
                    {visibleEnrollmentRequests.map((req) => (
                      <div
                        key={req.id}
                        className="rounded-2xl bg-[var(--hd-surface)] border border-[var(--hd-border)] p-3.5 space-y-2.5"
                      >
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="font-extrabold">{req.student_name}</span>
                          <span className="font-mono font-bold text-[var(--hd-accent)]">
                            {req.student_code}
                          </span>
                        </div>
                        <div className="flex items-center justify-between text-[11px]">
                          <span
                            className={`rounded-full px-2.5 py-0.5 font-bold ${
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
                              ? "بانتظار الموافقة"
                              : req.status === "approved"
                                ? "تمت الموافقة — بانتظار تسجيل الطالب"
                                : req.status === "consumed"
                                  ? "تم تسجيل الجهاز بنجاح"
                                  : req.status === "expired"
                                    ? "منتهي الصلاحية"
                                    : req.status === "revoked"
                                      ? "ملغى"
                                      : "مرفوض"}
                          </span>
                        </div>
                        {req.status === "pending" && (
                          <div className="flex gap-2">
                            <button
                              type="button"
                              disabled={enrollmentDecisionBusyId === req.id}
                              onClick={() => handleDecideSessionEnrollment(req.id, "approved")}
                              className="flex-1 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white py-1.5 text-xs font-bold disabled:opacity-50 transition"
                            >
                              {enrollmentDecisionBusyId === req.id ? "جاري الاعتماد..." : "موافقة"}
                            </button>
                            <button
                              type="button"
                              disabled={enrollmentDecisionBusyId === req.id}
                              onClick={() => handleDecideSessionEnrollment(req.id, "rejected")}
                              className="flex-1 rounded-full bg-red-600 hover:bg-red-700 text-white py-1.5 text-xs font-bold disabled:opacity-50 transition"
                            >
                              {enrollmentDecisionBusyId === req.id ? "..." : "رفض"}
                            </button>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {manualSuccess && (
                <p
                  role="status"
                  className="rounded-2xl bg-emerald-500/15 border border-emerald-500/30 px-3.5 py-2.5 text-xs font-bold text-emerald-700 dark:text-emerald-300"
                >
                  {manualSuccess}
                </p>
              )}

              {showManualForm && (
                <form
                  onSubmit={submitManualFallback}
                  className="p-4 rounded-[22px] bg-[var(--hd-surface-muted)] border border-[var(--hd-border)] space-y-3"
                >
                  <div className="text-xs font-bold text-[var(--hd-text-secondary)]">
                    تسجيل حضور يدوي موثق (يتطلب سبباً واضحاً)
                  </div>
                  {manualError && (
                    <p role="alert" className="text-xs font-bold text-red-600 dark:text-red-400">
                      {manualError}
                    </p>
                  )}
                  <div>
                    <label htmlFor="manual-student-search" className="sr-only">
                      بحث باسم الطالب أو الكود الجامعي
                    </label>
                    <input
                      id="manual-student-search"
                      type="search"
                      value={manualSearchQuery}
                      onChange={(e) => setManualSearchQuery(e.target.value)}
                      placeholder="ابحث بالاسم أو الكود الجامعي..."
                      className="w-full rounded-full border border-[var(--hd-border)] bg-[var(--hd-surface)] text-[var(--hd-text-primary)] placeholder:text-[var(--hd-text-muted)] px-4 py-2 text-xs mb-2"
                    />
                    <label htmlFor="manual-student-select" className="sr-only">
                      اختيار الطالب
                    </label>
                    <select
                      id="manual-student-select"
                      value={manualStudentId}
                      onChange={(e) => setManualStudentId(e.target.value)}
                      className="w-full rounded-2xl border border-[var(--hd-border)] bg-[var(--hd-surface)] text-[var(--hd-text-primary)] px-3.5 py-2.5 text-sm"
                      required
                    >
                      <option value="">-- اختر الطالب المقيد بالمادة --</option>
                      {filterManualCandidates(manualCandidates, manualSearchQuery).map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name} ({c.student_code})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="manual-reason-input" className="sr-only">
                      سبب التسجيل اليدوي
                    </label>
                    <input
                      id="manual-reason-input"
                      type="text"
                      value={manualReason}
                      onChange={(e) => setManualReason(e.target.value)}
                      placeholder="السبب (مثال: تعطل هاتف الطالب)"
                      minLength={3}
                      maxLength={300}
                      required
                      className="w-full rounded-2xl border border-[var(--hd-border)] bg-[var(--hd-surface)] text-[var(--hd-text-primary)] placeholder:text-[var(--hd-text-muted)] px-3.5 py-2.5 text-sm"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={manualBusy}
                    aria-busy={manualBusy}
                    className="w-full inline-flex items-center justify-center gap-2 bg-amber-600 hover:bg-amber-700 text-white rounded-full py-2.5 text-sm font-bold transition disabled:opacity-50"
                  >
                    {manualBusy && <LoadingSpinner size="sm" />}
                    <span>{manualBusy ? "جاري التسجيل..." : "تأكيد التسجيل اليدوي"}</span>
                  </button>
                </form>
              )}

              {loadingAttendees ? (
                <div className="flex justify-center py-8">
                  <InlineLoadingBanner label="جاري تحميل سجل الحضور..." />
                </div>
              ) : attendees.length === 0 ? (
                <p className="text-center text-[var(--hd-text-muted)] py-10 italic text-sm">
                  في انتظار مسح الطلاب للرمز...
                </p>
              ) : (
                <div className="space-y-2.5">
                  {attendees.map((att, i) => {
                    const stName = att.students?.name || "طالب غير معروف";
                    const initial = stName.trim().charAt(0) || "ط";
                    const isManual = att.attendance_source === "manual";
                    return (
                      <div
                        key={att.students?.id || i}
                        className="flex items-center justify-between gap-3 p-3.5 rounded-2xl bg-[var(--hd-surface-muted)] border border-[var(--hd-border)]"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--hd-accent-soft)] text-[var(--hd-accent)] text-xs font-extrabold">
                            {initial}
                          </div>
                          <div className="min-w-0">
                            <p className="font-bold text-sm truncate">{stName}</p>
                            <p className="text-xs text-[var(--hd-text-secondary)]">
                              <span className="font-mono">{att.students?.student_code}</span>
                              {att.students?.academic_year ? ` • ${att.students.academic_year}` : ""}
                            </p>
                            {isManual && att.manual_reason && (
                              <p className="text-xs text-amber-600 dark:text-amber-400 mt-1">
                                السبب: {att.manual_reason}
                              </p>
                            )}
                          </div>
                        </div>
                        <span
                          className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-bold ${
                            isManual
                              ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                              : "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                          }`}
                        >
                          {isManual
                            ? att.status === "absent"
                              ? "غياب (يدوي)"
                              : "يدوي"
                            : "حاضر"}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </aside>
        )}

        {/* Inline End Session Confirmation Modal */}
        {confirmCloseTarget && (
          <ModalDialog zIndexClass="z-[60]" className="space-y-4">
            <h3 className="text-lg font-extrabold">تأكيد إنهاء الجلسة</h3>
            <p className={`text-sm leading-relaxed ${MODAL_MUTED_TEXT_CLASS}`}>
              هل تريد إنهاء جلسة مادة <strong className="text-slate-900 dark:text-white">{confirmCloseTarget.course_title}</strong>؟ سيتوقف استقبال حضور جديد فوراً مع حفظ السجلات المسجلة ({attendees.length} طالب).
            </p>
            <div className="flex justify-end gap-3 pt-2">
              <button
                type="button"
                disabled={closingBusy}
                onClick={() => setConfirmCloseTarget(null)}
                className={MODAL_CANCEL_BUTTON_CLASS}
              >
                إلغاء
              </button>
              <button
                type="button"
                disabled={closingBusy}
                aria-busy={closingBusy}
                onClick={handleConfirmCloseSession}
                className="inline-flex items-center justify-center gap-2 rounded-full bg-red-600 hover:bg-red-700 text-white px-5 py-2 text-sm font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500 disabled:opacity-50"
              >
                {closingBusy && <LoadingSpinner size="sm" />}
                <span>{closingBusy ? "جاري الإغلاق..." : "تأكيد الإنهاء"}</span>
              </button>
            </div>
          </ModalDialog>
        )}
      </div>
    );
  }

  // ── Default Sessions Management Console (F-02) ──
  return (
    <div className="w-full space-y-5">
      {/* Core 2.0 Top Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1
            className="tracking-tight"
            style={{ fontSize: "27px", fontWeight: 700, color: "var(--hd-ink)" }}
          >
            إدارة الجلسات والتحضير
          </h1>
          <p className="text-[13px] mt-0.5 text-[var(--hd-ink-muted)]">
            اختر المادة أولاً لاستعراض جلساتها السابقة أو بدء جلسة جديدة وعرض QR على كامل الشاشة.
          </p>
        </div>

        <Link
          href="/instructor/courses"
          className="hd-btn-secondary inline-flex min-h-[40px] items-center justify-center rounded-full px-4 py-2 text-xs font-semibold"
        >
          المواد الدراسية
        </Link>
      </div>

      {pageBanner && (
        <div
          role="alert"
          className={`p-4 rounded-2xl border text-sm font-bold ${
            pageBanner.type === "ok"
              ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300"
              : "bg-red-500/10 border-red-500/30 text-red-600 dark:text-red-400"
          }`}
        >
          {pageBanner.text}
        </div>
      )}

      {loading ? (
        <PageLoadingSkeleton variant="attendance" label="جاري تحميل المواد والجلسات..." />
      ) : loadError && courses.length === 0 ? (
        <div className="hd-surface rounded-[22px] p-6 sm:p-8 text-center space-y-4">
          <p className="text-sm font-bold text-red-600 dark:text-red-400">{loadError}</p>
          <button
            type="button"
            onClick={() => reloadManagementData(selectedCourseId || undefined)}
            className="inline-flex items-center gap-2 rounded-full hd-btn-primary px-5 py-2.5 text-xs font-semibold transition"
          >
            إعادة المحاولة
          </button>
        </div>
      ) : courses.length === 0 ? (
        <div className="hd-surface rounded-[22px] p-6 sm:p-8 text-center space-y-3">
          <p className="text-base sm:text-lg font-bold">لا توجد مواد دراسية نشطة حالياً</p>
          <p className="text-[13px] text-[var(--hd-ink-muted)]">
            أضف مادتك الأولى وارفع قائمة الطلاب لتتمكن من بدء جلسات الحضور.
          </p>
          <Link
            href="/instructor/courses"
            className="inline-block rounded-full hd-btn-primary px-5 py-2.5 text-xs font-semibold transition"
          >
            الانتقال إلى المواد الدراسية
          </Link>
        </div>
      ) : (
        <>
          {/* Global Open Session Notice (single-active-session constraint awareness) */}
          {globalOpenSession && (() => {
            const globalSyncedNowMs = sessionNowTickMs + sessionClockOffsetMs;
            const globalExpiresMs = resolveSessionExpiresAtMs(globalOpenSession);
            const globalRemainingMs = Number.isNaN(globalExpiresMs)
              ? 0
              : Math.max(0, globalExpiresMs - globalSyncedNowMs);
            const globalActive =
              globalOpenSession.lifecycle_status === "active" && globalRemainingMs > 0;
            const globalExtending = extendingState?.sessionId === globalOpenSession.id;
            return (
              <div className="hd-surface rounded-[22px] p-5 border border-emerald-500/30 bg-emerald-500/10 flex flex-col md:flex-row md:items-center md:justify-between gap-4">
                <div className="space-y-1">
                  <p className="text-sm font-bold text-emerald-700 dark:text-emerald-300">
                    {globalActive
                      ? `توجد جلسة نشطة حالياً لمادة: ${globalOpenSession.course_title}`
                      : `توجد جلسة منتهية الصلاحية لم تُغلق بعد لمادة: ${globalOpenSession.course_title}`}
                  </p>
                  <p className="text-xs opacity-80">
                    بدأت: {new Date(globalOpenSession.opened_at).toLocaleTimeString("ar-EG", { hour: "2-digit", minute: "2-digit" })}
                    {" • "}
                    الإغلاق المحدد: {new Date(globalExpiresMs).toLocaleTimeString("ar-EG", { hour: "2-digit", minute: "2-digit" })}
                    {globalActive && (
                      <span className="font-bold tabular-nums">
                        {" • "}متبقي: {formatRemainingDuration(globalRemainingMs)}
                      </span>
                    )}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {globalActive && (
                    <>
                      <button
                        type="button"
                        disabled={Boolean(extendingState)}
                        aria-busy={globalExtending && extendingState?.minutes === 15}
                        onClick={() => handleExtendSession(globalOpenSession, 15)}
                        className="inline-flex min-h-[38px] items-center gap-1 rounded-full bg-amber-500/20 hover:bg-amber-500/30 text-amber-800 dark:text-amber-200 px-3.5 py-2 text-xs font-bold transition disabled:opacity-50"
                      >
                        {globalExtending && extendingState?.minutes === 15 && <LoadingSpinner size="sm" />}
                        <span>+15 دقيقة</span>
                      </button>
                      <button
                        type="button"
                        disabled={Boolean(extendingState)}
                        aria-busy={globalExtending && extendingState?.minutes === 30}
                        onClick={() => handleExtendSession(globalOpenSession, 30)}
                        className="inline-flex min-h-[38px] items-center gap-1 rounded-full bg-amber-500/20 hover:bg-amber-500/30 text-amber-800 dark:text-amber-200 px-3.5 py-2 text-xs font-bold transition disabled:opacity-50"
                      >
                        {globalExtending && extendingState?.minutes === 30 && <LoadingSpinner size="sm" />}
                        <span>+30 دقيقة</span>
                      </button>
                      <button
                        type="button"
                        disabled={openingQrSessionId === globalOpenSession.id}
                        aria-busy={openingQrSessionId === globalOpenSession.id}
                        onClick={() => handleOpenQrPresentation(globalOpenSession)}
                        className="inline-flex items-center gap-1.5 rounded-full hd-btn-primary px-4 py-2 text-xs font-semibold transition disabled:opacity-50"
                      >
                        {openingQrSessionId === globalOpenSession.id ? (
                          <LoadingSpinner size="sm" />
                        ) : (
                          <QrCode className="h-4 w-4" />
                        )}
                        <span>
                          {openingQrSessionId === globalOpenSession.id
                            ? "جاري الفتح..."
                            : "عرض شاشة QR"}
                        </span>
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => setConfirmCloseTarget(globalOpenSession)}
                    className="rounded-full bg-red-600 hover:bg-red-700 text-white px-4 py-2 text-xs font-semibold transition"
                  >
                    إنهاء الجلسة
                  </button>
                </div>
              </div>
            );
          })()}

          {/* Course Selection Card */}
          <section className="hd-surface rounded-[22px] p-5 sm:p-6 space-y-4 text-start">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-end">
              <div className="md:col-span-2 space-y-2">
                <label htmlFor="session-course-select" className="block text-sm font-bold">
                  اختر المادة الدراسية
                </label>
                <select
                  id="session-course-select"
                  value={selectedCourseId}
                  onChange={(e) => {
                    setSelectedCourseId(e.target.value);
                    setViewingHistorySession(null);
                    setPageBanner(null);
                  }}
                  className="hd-input w-full min-h-[42px] rounded-full px-4 py-2 text-xs sm:text-sm font-semibold"
                >
                  <option value="">-- اختر المادة لعرض جلساتها --</option>
                  {courses.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.title}
                      {c.code ? ` (${c.code})` : ""}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <button
                  type="button"
                  onClick={handleStartSession}
                  disabled={!selectedCourseId || startingBusy || Boolean(globalOpenSession)}
                  aria-busy={startingBusy}
                  className="w-full min-h-[42px] inline-flex items-center justify-center gap-2 rounded-full hd-btn-primary disabled:opacity-50 py-2.5 px-5 text-xs sm:text-sm font-semibold transition"
                >
                  {startingBusy ? <LoadingSpinner size="sm" /> : <QrCode className="h-4 w-4" />}
                  <span>{startingBusy ? "جاري إنشاء الجلسة..." : "بدء جلسة جديدة"}</span>
                </button>
              </div>
            </div>

            {selectedCourse && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--hd-border)] pt-4 text-xs">
                <span className="text-[var(--hd-ink-muted)]">
                  المادة المحددة: <strong className="text-[var(--hd-ink)]">{selectedCourse.title}</strong> ({courseSessions.length} جلسة مسجلة)
                </span>
                <Link
                  href={`/instructor/courses/${selectedCourse.id}`}
                  className="text-[var(--hd-ink)] font-semibold hover:underline"
                >
                  إدارة طلاب وإعدادات المادة &larr;
                </Link>
              </div>
            )}
          </section>

          {/* Selected Course Sessions List (Core 2.0 Bento) */}
          {selectedCourseId ? (
            <section className="hd-surface rounded-[22px] p-5 sm:p-6 space-y-4 text-start">
              <div className="flex items-center justify-between gap-3">
                <h2 className="text-[16px] font-semibold">جلسات المادة</h2>
                <span className="rounded-full bg-[var(--hd-surface-subtle)] px-3 py-1 text-xs font-semibold tabular-nums text-[var(--hd-ink-muted)]">
                  {courseSessions.length} جلسة
                </span>
              </div>

              {courseSessions.length === 0 ? (
                <div className="py-10 text-center text-[var(--hd-ink-muted)] text-sm">
                  لا توجد جلسات مسجلة لهذه المادة حتى الآن. اضغط على &quot;بدء جلسة جديدة&quot; للبدء.
                </div>
              ) : (
                <div className="space-y-2.5">
                  {courseSessions.map((sess) => {
                    const sessSyncedNowMs = sessionNowTickMs + sessionClockOffsetMs;
                    const sessExpiresMs = resolveSessionExpiresAtMs(sess);
                    const sessRemainingMs = Number.isNaN(sessExpiresMs)
                      ? 0
                      : Math.max(0, sessExpiresMs - sessSyncedNowMs);
                    const effectiveStatus =
                      sess.lifecycle_status === "active" && sessRemainingMs <= 0
                        ? "expired"
                        : sess.lifecycle_status;
                    const sessExtending = extendingState?.sessionId === sess.id;
                    return (
                    <div
                      key={sess.id}
                      className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-4 rounded-2xl border border-[var(--hd-border)] bg-[var(--hd-surface)] hover:shadow-xs transition"
                    >
                      <div className="space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2">
                          {statusBadge(effectiveStatus)}
                          <span className="text-xs font-semibold text-[var(--hd-ink)] tabular-nums">
                            الحضور المسجل: {sess.attendance_count}
                          </span>
                          {effectiveStatus === "active" && (
                            <span className="rounded-full bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 px-2.5 py-0.5 text-[11px] font-bold tabular-nums">
                              متبقي: {formatRemainingDuration(sessRemainingMs)}
                            </span>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-4 text-[11.5px] text-[var(--hd-ink-muted)]">
                          <span className="inline-flex items-center gap-1">
                            <Clock className="h-3.5 w-3.5" />
                            بدأت: {new Date(sess.opened_at).toLocaleString("ar-EG")}
                          </span>
                          {!Number.isNaN(sessExpiresMs) && (
                            <span>
                              الإغلاق المحدد: {new Date(sessExpiresMs).toLocaleString("ar-EG")}
                            </span>
                          )}
                          {sess.closed_at && (
                            <span>
                              أُغلقت: {new Date(sess.closed_at).toLocaleString("ar-EG")}
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {effectiveStatus === "active" && (
                          <>
                            <button
                              type="button"
                              disabled={Boolean(extendingState)}
                              aria-busy={sessExtending && extendingState?.minutes === 15}
                              onClick={() => handleExtendSession(sess, 15)}
                              className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 hover:bg-amber-500/25 text-amber-800 dark:text-amber-200 px-3.5 py-2 text-xs font-semibold transition disabled:opacity-50"
                            >
                              {sessExtending && extendingState?.minutes === 15 && <LoadingSpinner size="sm" />}
                              <span>+15 دقيقة</span>
                            </button>
                            <button
                              type="button"
                              disabled={Boolean(extendingState)}
                              aria-busy={sessExtending && extendingState?.minutes === 30}
                              onClick={() => handleExtendSession(sess, 30)}
                              className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 hover:bg-amber-500/25 text-amber-800 dark:text-amber-200 px-3.5 py-2 text-xs font-semibold transition disabled:opacity-50"
                            >
                              {sessExtending && extendingState?.minutes === 30 && <LoadingSpinner size="sm" />}
                              <span>+30 دقيقة</span>
                            </button>
                            <button
                              type="button"
                              disabled={openingQrSessionId === sess.id}
                              aria-busy={openingQrSessionId === sess.id}
                              onClick={() => handleOpenQrPresentation(sess)}
                              className="inline-flex items-center gap-1.5 rounded-full hd-btn-primary px-4 py-2 text-xs font-semibold transition disabled:opacity-50"
                            >
                              {openingQrSessionId === sess.id ? (
                                <LoadingSpinner size="sm" />
                              ) : (
                                <QrCode className="h-4 w-4" />
                              )}
                              <span>
                                {openingQrSessionId === sess.id ? "جاري الفتح..." : "عرض QR"}
                              </span>
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          onClick={() => setViewingHistorySession(sess)}
                          className="rounded-full border border-[var(--hd-border)] bg-[var(--hd-surface-muted)] hover:bg-black/5 dark:hover:bg-white/10 px-4 py-2 text-xs font-bold transition"
                        >
                          سجل الحضور
                        </button>
                        <Link
                          href={`/instructor/security?tab=report&sessionId=${sess.id}`}
                          className="inline-flex items-center gap-1.5 rounded-full border border-blue-500/30 bg-blue-500/10 hover:bg-blue-500/20 text-blue-600 dark:text-blue-300 px-4 py-2 text-xs font-bold transition"
                        >
                          <span>تقرير الأمان</span>
                          <NavLinkStatusIndicator />
                        </Link>
                        {sess.is_active && (
                          <button
                            type="button"
                            onClick={() => setConfirmCloseTarget(sess)}
                            className="rounded-full bg-red-600/15 hover:bg-red-600/25 text-red-600 dark:text-red-400 px-4 py-2 text-xs font-bold transition"
                          >
                            {effectiveStatus === "expired" ? "إغلاق المنتهية" : "إنهاء"}
                          </button>
                        )}
                      </div>
                    </div>
                    );
                  })}
                </div>
              )}
            </section>
          ) : (
            <div className="rounded-[22px] border border-dashed border-[var(--hd-border)] bg-[var(--hd-surface)] p-6 text-center text-sm text-[var(--hd-text-secondary)]">
              اختر مادة دراسية من القائمة أعلاه لاستعراض جلساتها السابقة أو بدء جلسة جديدة.
            </div>
          )}

          {/* Session Attendance Records Inspector (for any ended/expired/active session) */}
          {viewingHistorySession && (
            <section className="rounded-[22px] border border-[var(--hd-border)] bg-[var(--hd-surface)] p-5 sm:p-6 space-y-4 text-start shadow-xs">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--hd-border)] pb-4">
                <div>
                  <h2 className="text-lg font-extrabold">
                    سجل حضور الجلسة — {viewingHistorySession.course_title}
                  </h2>
                  <p className="text-xs text-[var(--hd-text-secondary)] mt-0.5">
                    {new Date(viewingHistorySession.opened_at).toLocaleString("ar-EG")} • {attendees.length} سجل
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={attendees.length === 0}
                    onClick={() => handleExportSessionAttendance(viewingHistorySession)}
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full border border-[var(--hd-border)] bg-[var(--hd-surface-muted)] hover:bg-black/5 dark:hover:bg-white/10 disabled:opacity-45 px-4 py-1.5 text-xs font-bold transition"
                  >
                    <Download className="h-3.5 w-3.5" />
                    تصدير Excel
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewingHistorySession(null)}
                    aria-label="إغلاق سجل الجلسة"
                    className="rounded-full p-2 border border-[var(--hd-border)] bg-[var(--hd-surface-muted)] hover:bg-black/5 dark:hover:bg-white/10 transition"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>

              {loadingAttendees ? (
                <div className="flex justify-center py-6">
                  <InlineLoadingBanner label="جاري تحميل السجلات..." />
                </div>
              ) : attendees.length === 0 ? (
                <p className="py-8 text-center text-sm text-[var(--hd-text-muted)]">
                  لا توجد سجلات حضور مسجلة في هذه الجلسة.
                </p>
              ) : (
                <div className="grid grid-cols-1 gap-2.5">
                  {attendees.map((att, idx) => {
                    const stName = att.students?.name || "طالب غير معروف";
                    const initial = stName.trim().charAt(0) || "ط";
                    const isAbsent = att.status === "absent";
                    const isManual = att.attendance_source === "manual";
                    return (
                      <div
                        key={att.students?.id || idx}
                        className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl border border-[var(--hd-border)] bg-[var(--hd-surface-muted)] p-3.5 transition hover:border-[var(--hd-accent)]/30"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[var(--hd-accent-soft)] text-[var(--hd-accent)] text-sm font-extrabold">
                            {initial}
                          </div>
                          <div className="min-w-0">
                            <p className="font-bold text-sm truncate">{stName}</p>
                            <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--hd-text-secondary)] mt-0.5">
                              <span className="font-mono font-bold">
                                {att.students?.student_code || "-"}
                              </span>
                              <span>•</span>
                              <span>{new Date(att.recorded_at).toLocaleString("ar-EG")}</span>
                            </div>
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          <span
                            className={`rounded-full px-3 py-1 text-xs font-bold ${
                              isManual
                                ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                                : "bg-[var(--hd-surface)] border border-[var(--hd-border)] text-[var(--hd-text-secondary)]"
                            }`}
                          >
                            {isManual
                              ? `يدوي${att.manual_reason ? ` (${att.manual_reason})` : ""}`
                              : "إلكتروني"}
                          </span>
                          <span
                            className={`rounded-full px-3 py-1 text-xs font-bold ${
                              isAbsent
                                ? "bg-red-500/15 text-red-700 dark:text-red-300"
                                : "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                            }`}
                          >
                            {isAbsent ? "غياب" : "حاضر"}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          )}
        </>
      )}

      {/* Confirm End Session Modal */}
      {confirmCloseTarget && (
        <ModalDialog className="space-y-4">
          <h3 className="text-lg font-extrabold">تأكيد إنهاء الجلسة</h3>
          <p className={`text-sm leading-relaxed ${MODAL_MUTED_TEXT_CLASS}`}>
            هل أنت متأكد من إغلاق جلسة مادة <strong className="text-slate-900 dark:text-white">{confirmCloseTarget.course_title}</strong>؟
            لا يمكن إعادة فتح الجلسة بعد إغلاقها، وستبقى جميع سجلات الحضور محفوظة.
          </p>
          <div className="flex justify-end gap-3 pt-2">
            <button
              type="button"
              disabled={closingBusy}
              onClick={() => setConfirmCloseTarget(null)}
              className={MODAL_CANCEL_BUTTON_CLASS}
            >
              إلغاء
            </button>
            <button
              type="button"
              disabled={closingBusy}
              onClick={handleConfirmCloseSession}
              className="rounded-full bg-red-600 hover:bg-red-700 text-white px-5 py-2 text-sm font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500 disabled:opacity-50"
            >
              {closingBusy ? "جاري الإغلاق..." : "تأكيد الإنهاء"}
            </button>
          </div>
        </ModalDialog>
      )}
    </div>
  );
}
