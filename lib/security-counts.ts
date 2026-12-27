import type { createServerSupabaseClient } from "@/lib/supabase/server";

type ServerSupabaseClient = Awaited<ReturnType<typeof createServerSupabaseClient>>;

export type UnreviewedHighSecurityCountResult =
  | { ok: true; count: number }
  | { ok: false; count: null; error: string };

/**
 * Computes the exact count of unreviewed HIGH-severity security events for a
 * single authenticated instructor using a server-side LEFT anti-join count query.
 *
 * Correctness guarantees:
 * - Restricts rows strictly to `instructor_id` and `risk_level = 'HIGH'`.
 * - Filters `security_event_reviews IS NULL` on a `!left` embed so only events
 *   with zero review records match (handles 0, 1, or N review rows safely without
 *   subtraction or duplication).
 * - Uses `{ count: "exact", head: true }` so zero event rows are downloaded into
 *   Node/JS and no arbitrary `.limit(200)` / `.limit(500)` cap can truncate results.
 * - Fails closed on query errors instead of returning a misleading `0`.
 */
export async function getExactUnreviewedHighSecurityCount(
  supabase: ServerSupabaseClient,
  instructorId: string
): Promise<UnreviewedHighSecurityCountResult> {
  const normalizedId = typeof instructorId === "string" ? instructorId.trim() : "";
  if (!normalizedId) {
    return { ok: false, count: null, error: "معرف المحاضر غير صالح." };
  }

  try {
    const { count, error } = await supabase
      .from("security_events")
      .select("id, security_event_reviews!left(id)", { count: "exact", head: true })
      .eq("instructor_id", normalizedId)
      .eq("risk_level", "HIGH")
      .is("security_event_reviews", null);

    if (error || typeof count !== "number" || !Number.isInteger(count) || count < 0) {
      if (error) {
        console.error(
          "[getExactUnreviewedHighSecurityCount] Query failed:",
          error.message
        );
      }
      return {
        ok: false,
        count: null,
        error: "تعذر حساب عدد الأحداث الأمنية غير المراجعة.",
      };
    }

    return { ok: true, count };
  } catch (err) {
    console.error("[getExactUnreviewedHighSecurityCount] Unexpected error:", err);
    return {
      ok: false,
      count: null,
      error: "تعذر حساب عدد الأحداث الأمنية غير المراجعة.",
    };
  }
}
