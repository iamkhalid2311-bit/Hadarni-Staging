import { redirect } from "next/navigation";
import { requireActiveInstructor, requirePlatformAdmin } from "@/lib/auth";
import { buildLoginRedirectUrl, ROUTES, serializeSearchParams } from "@/lib/routes";

export default async function LegacyAdminSecurityRedirectPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [sp, auth, platformAuth] = await Promise.all([
    searchParams,
    requireActiveInstructor(),
    requirePlatformAdmin(),
  ]);

  const qs = serializeSearchParams(sp);

  if (!auth.ok) {
    if (platformAuth.ok) {
      redirect(ROUTES.platformAdmin);
    }
    redirect(buildLoginRedirectUrl(ROUTES.instructorSecurity, qs));
  }

  redirect(qs ? `${ROUTES.instructorSecurity}?${qs}` : ROUTES.instructorSecurity);
}
