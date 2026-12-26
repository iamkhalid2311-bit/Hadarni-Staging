import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import type { createServerSupabaseClient } from "@/lib/supabase/server";
import { normalizeSafeRedirectPath, ROUTES } from "@/lib/routes";

type ServerSupabaseClient = Awaited<ReturnType<typeof createServerSupabaseClient>>;

export type PostAuthDestinationResult =
  | { ok: true; destination: string; role: "platform_admin" | "instructor" }
  | { ok: false; reason: "unregistered" | "suspended" };

/**
 * Resolves the post-authentication destination strictly from server-verified
 * Platform Administrator and Instructor records, enforcing suspension and role
 * isolation boundaries identically for password login and email confirmation.
 */
export async function resolvePostAuthDestination(params: {
  supabase: ServerSupabaseClient;
  userId: string;
  requestedNext?: string | null;
}): Promise<PostAuthDestinationResult> {
  const { supabase, userId, requestedNext } = params;
  const admin = createAdminSupabaseClient();

  const [{ data: platformAdmin }, { data: instructor }] = await Promise.all([
    admin
      .from("platform_admins")
      .select("user_id, is_active, revoked_at")
      .eq("user_id", userId)
      .eq("is_active", true)
      .is("revoked_at", null)
      .maybeSingle(),
    supabase
      .from("instructors")
      .select("id, account_status")
      .eq("id", userId)
      .maybeSingle(),
  ]);

  if (platformAdmin) {
    const allowed =
      instructor && instructor.account_status === "active"
        ? [ROUTES.platformAdmin, ROUTES.instructor]
        : [ROUTES.platformAdmin];
    const destination = normalizeSafeRedirectPath(
      requestedNext,
      allowed,
      ROUTES.platformAdmin
    );
    return { ok: true, destination, role: "platform_admin" };
  }

  if (!instructor) {
    await supabase.auth.signOut();
    return { ok: false, reason: "unregistered" };
  }

  if (instructor.account_status !== "active") {
    await supabase.auth.signOut();
    return { ok: false, reason: "suspended" };
  }

  const destination = normalizeSafeRedirectPath(
    requestedNext,
    [ROUTES.instructor],
    ROUTES.instructor
  );
  return { ok: true, destination, role: "instructor" };
}
