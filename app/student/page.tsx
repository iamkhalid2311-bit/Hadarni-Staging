import { redirect } from "next/navigation";
import { isValidUuid } from "@/lib/security";
import { ROUTES } from "@/lib/routes";
import { StudentPortalClient } from "@/components/student/student-portal-client";

export default async function StudentPortalPage({
  searchParams,
}: {
  searchParams: Promise<{ sessionId?: string; qt?: string }>;
}) {
  const sp = await searchParams;
  const sessionId = typeof sp?.sessionId === "string" ? sp.sessionId.trim() : "";
  const qt = typeof sp?.qt === "string" ? sp.qt.trim() : "";

  if (sessionId && isValidUuid(sessionId)) {
    const base = ROUTES.attendSession(sessionId);
    redirect(qt ? `${base}?qt=${encodeURIComponent(qt)}` : base);
  }

  return <StudentPortalClient />;
}
