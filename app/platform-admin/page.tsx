import { redirect } from "next/navigation";
import { requirePlatformAdmin } from "@/lib/auth";
import { getPlatformWorkspaceDataAction } from "@/app/admin/platform/actions";
import { PlatformInstructorsPanel } from "@/components/admin/platform-instructors-panel";
import { buildLoginRedirectUrl, ROUTES } from "@/lib/routes";

export default async function PlatformAdminPage() {
  const auth = await requirePlatformAdmin();
  if (!auth.ok) {
    redirect(buildLoginRedirectUrl(ROUTES.platformAdmin));
  }

  const data = await getPlatformWorkspaceDataAction();

  return (
    <main className="mx-auto w-full max-w-6xl px-4 py-10 sm:px-6 lg:px-8 space-y-8">
      <section className="glass-panel rounded-3xl p-6 md:p-8 border border-amber-500/20">
        <h1 className="text-3xl font-heading font-extrabold tracking-tight text-amber-600 dark:text-amber-400">
          لوحة إدارة المنصة
        </h1>
        <p className="mt-2 text-sm opacity-75 font-semibold">
          إشراف مركزي على المحاضرين، المقررات، الطلاب، مراقبة الجلسات، وسجلات التدقيق الإداري.
        </p>
      </section>

      {!data.ok ? (
        <div role="alert" className="glass-panel rounded-2xl p-6 text-red-600 font-bold">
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
