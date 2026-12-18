import { redirect } from "next/navigation";
import { requirePlatformAdmin } from "@/lib/auth";
import { listPlatformInstructorsAction } from "@/app/admin/platform/actions";
import { PlatformInstructorsPanel } from "@/components/admin/platform-instructors-panel";

export default async function PlatformOwnerPage() {
  const auth = await requirePlatformAdmin();
  if (!auth.ok) {
    redirect("/admin");
  }

  const data = await listPlatformInstructorsAction();

  return (
    <main className="mx-auto w-full max-w-6xl px-4 py-10 sm:px-6 lg:px-8 space-y-8">
      <section className="glass-panel rounded-3xl p-6 md:p-8">
        <h1 className="text-3xl font-heading font-extrabold tracking-tight text-blue-600 dark:text-blue-400">
          إدارة المنصة والمحاضرين
        </h1>
        <p className="mt-2 text-sm opacity-70 font-semibold">
          لوحة مالك المنصة لمراجعة حسابات المحاضرين، التعليق الفوري للجلسات، وسجل التدقيق الإداري.
        </p>
      </section>

      {!data.ok ? (
        <div className="glass-panel rounded-2xl p-6 text-red-600 font-bold">
          {data.error}
        </div>
      ) : (
        <PlatformInstructorsPanel
          currentAdminUserId={data.currentAdminUserId}
          initialInstructors={data.instructors}
          initialAuditLogs={data.auditLogs}
        />
      )}
    </main>
  );
}
