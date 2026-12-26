import { redirect } from "next/navigation";
import { requireActiveInstructor, requirePlatformAdmin } from "@/lib/auth";
import { buildLoginRedirectUrl, ROUTES } from "@/lib/routes";

export default async function LegacyAdminAnalyticsRedirectPage() {
  const [auth, platformAuth] = await Promise.all([
    requireActiveInstructor(),
    requirePlatformAdmin(),
  ]);

  if (!auth.ok) {
    if (platformAuth.ok) {
      redirect(ROUTES.platformAdmin);
    }
    redirect(buildLoginRedirectUrl(ROUTES.instructorAnalytics));
  }

  redirect(ROUTES.instructorAnalytics);
}
