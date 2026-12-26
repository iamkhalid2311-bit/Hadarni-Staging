import { redirect } from "next/navigation";
import { requireActiveInstructor } from "@/lib/auth";
import {
  getInstructorSecurityDashboardAction,
  getSessionSecurityReportAction,
} from "@/app/admin/security/actions";
import { SecurityDashboardPanel } from "@/components/admin/security-dashboard-panel";
import { isValidUuid } from "@/lib/security";
import { buildLoginRedirectUrl, ROUTES } from "@/lib/routes";

export default async function InstructorSecurityPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string; sessionId?: string }>;
}) {
  const sp = await searchParams;
  const rawTab = sp?.tab;
  const initialTab =
    rawTab === "recovery" ||
    rawTab === "enrollment" ||
    rawTab === "trust" ||
    rawTab === "report"
      ? rawTab
      : "alerts";
  const initialSessionId = sp?.sessionId && isValidUuid(sp.sessionId) ? sp.sessionId : "";

  const auth = await requireActiveInstructor();
  if (!auth.ok) {
    const query = new URLSearchParams();
    if (rawTab) query.set("tab", rawTab);
    if (initialSessionId) query.set("sessionId", initialSessionId);
    redirect(buildLoginRedirectUrl(ROUTES.instructorSecurity, query));
  }

  const [initialData, sessionReportResult] = await Promise.all([
    getInstructorSecurityDashboardAction({
      dateRange: "30d",
      sessionId: initialSessionId || undefined,
    }),
    initialSessionId ? getSessionSecurityReportAction(initialSessionId) : Promise.resolve(null),
  ]);

  return (
    <main className="mx-auto w-full max-w-6xl px-4 py-8 sm:px-6 lg:px-8">
      <SecurityDashboardPanel
        initialData={initialData}
        initialTab={initialTab}
        initialSessionId={initialSessionId}
        initialSessionReport={
          sessionReportResult && sessionReportResult.ok ? sessionReportResult.report : null
        }
      />
    </main>
  );
}
