import { redirect } from "next/navigation";
import { requireActiveInstructor, requirePlatformAdmin } from "@/lib/auth";
import { isValidUuid } from "@/lib/security";
import { buildLoginRedirectUrl, ROUTES } from "@/lib/routes";

export default async function LegacyAdminCourseDetailsRedirectPage({
  params,
}: {
  params: Promise<{ courseId: string }>;
}) {
  const [{ courseId }, auth, platformAuth] = await Promise.all([
    params,
    requireActiveInstructor(),
    requirePlatformAdmin(),
  ]);

  const target = isValidUuid(courseId)
    ? ROUTES.instructorCourseDetail(courseId)
    : ROUTES.instructorCourses;

  if (!auth.ok) {
    if (platformAuth.ok) {
      redirect(ROUTES.platformAdmin);
    }
    redirect(buildLoginRedirectUrl(target));
  }

  redirect(target);
}
