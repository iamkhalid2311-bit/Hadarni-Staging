import { redirect } from "next/navigation";
import { requirePlatformAdmin } from "@/lib/auth";
import { getPlatformWorkspaceDataAction } from "@/app/admin/platform/actions";
import { PlatformInstructorsPanel } from "@/components/admin/platform-instructors-panel";
import {
  CoreBentoCard,
  CorePageHeader,
  CoreStatusBadge,
} from "@/components/ui/core-bento";
import { buildLoginRedirectUrl, ROUTES } from "@/lib/routes";

export default async function PlatformAdminPage() {
  const auth = await requirePlatformAdmin();
  if (!auth.ok) {
    redirect(buildLoginRedirectUrl(ROUTES.platformAdmin));
  }

  const data = await getPlatformWorkspaceDataAction();

  return (
    <main className="mx-auto w-full max-w-[1320px] px-4 py-6 sm:px-6 lg:px-8 space-y-5">
      <CoreBentoCard>
        <CorePageHeader
          title="لوحة إدارة المنصة"
          description="إشراف مركزي على المحاضرين، المقررات، الطلاب، مراقبة الجلسات، وسجلات التدقيق الإداري."
          actions={<CoreStatusBadge tone="amber">صلاحية عليا</CoreStatusBadge>}
        />
      </CoreBentoCard>

      {!data.ok ? (
        <div
          role="alert"
          className="hd-surface rounded-[22px] p-6 border-rose-500/35 text-rose-700 dark:text-rose-300 font-bold"
        >
          {data.error}
        </div>
      ) : (
        <PlatformInstructorsPanel
          currentAdminUserId={data.currentAdminUserId}
          initialInstructors={data.instructors}
          initialCourses={data.courses}
          initialStudents={data.students}
          initialSessions={data.sessions}
          initialAuditLogs={data.auditLogs}
          stats={data.stats}
          systemSettings={data.systemSettings}
        />
      )}
    </main>
  );
}
