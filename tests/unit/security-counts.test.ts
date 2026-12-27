import { describe, expect, it, vi } from "vitest";
import { getExactUnreviewedHighSecurityCount } from "@/lib/security-counts";

interface FakeSecurityEvent {
  id: string;
  instructor_id: string;
  risk_level: "LOW" | "MEDIUM" | "HIGH";
}

interface FakeSecurityReview {
  id: string;
  event_id: string;
  instructor_id: string;
}

/**
 * In-memory PostgREST-faithful simulator for the anti-join query:
 *   .from("security_events")
 *   .select("id, security_event_reviews!left(id)", { count: "exact", head: true })
 *   .eq("instructor_id", ...)
 *   .eq("risk_level", "HIGH")
 *   .is("security_event_reviews", null)
 */
function createMockSupabase(
  events: FakeSecurityEvent[],
  reviews: FakeSecurityReview[],
  options?: { error?: { message: string } | null; forceCount?: number | null }
) {
  const calls: Array<{ method: string; args: unknown[] }> = [];

  const builder = {
    eq(col: string, val: unknown) {
      calls.push({ method: "eq", args: [col, val] });
      filters.push({ op: "eq", col, val });
      return builder;
    },
    is(col: string, val: unknown) {
      calls.push({ method: "is", args: [col, val] });
      filters.push({ op: "is", col, val });
      return builder;
    },
    limit(n: number) {
      calls.push({ method: "limit", args: [n] });
      return builder;
    },
    then(
      onFulfilled?: (val: { count: number | null; error: { message: string } | null }) => unknown
    ) {
      if (options?.error) {
        return Promise.resolve({ count: null, error: options.error }).then(onFulfilled);
      }
      if (options && "forceCount" in options) {
        return Promise.resolve({ count: options.forceCount ?? null, error: null }).then(
          onFulfilled
        );
      }

      const matched = events.filter((ev) => {
        for (const f of filters) {
          if (f.op === "eq") {
            if ((ev as unknown as Record<string, unknown>)[f.col] !== f.val) return false;
          } else if (f.op === "is" && f.col === "security_event_reviews" && f.val === null) {
            const hasReview = reviews.some((r) => r.event_id === ev.id);
            if (hasReview) return false;
          }
        }
        return true;
      });

      return Promise.resolve({ count: matched.length, error: null }).then(onFulfilled);
    },
  };

  const filters: Array<{ op: "eq" | "is"; col: string; val: unknown }> = [];

  const supabase = {
    from(table: string) {
      calls.push({ method: "from", args: [table] });
      return {
        select(columns: string, opts?: { count?: string; head?: boolean }) {
          calls.push({ method: "select", args: [columns, opts] });
          return builder;
        },
      };
    },
  };

  return {
    supabase: supabase as unknown as Parameters<typeof getExactUnreviewedHighSecurityCount>[0],
    calls,
  };
}

describe("PG-05: getExactUnreviewedHighSecurityCount", () => {
  it("uses server-side exact head anti-join with no .limit() cap", async () => {
    const { supabase, calls } = createMockSupabase([], []);
    const res = await getExactUnreviewedHighSecurityCount(supabase, "inst-a");

    expect(res).toEqual({ ok: true, count: 0 });
    expect(calls.some((c) => c.method === "from" && c.args[0] === "security_events")).toBe(true);
    expect(
      calls.some(
        (c) =>
          c.method === "select" &&
          String(c.args[0]).includes("security_event_reviews!left(id)") &&
          (c.args[1] as { count?: string; head?: boolean })?.count === "exact" &&
          (c.args[1] as { count?: string; head?: boolean })?.head === true
      )
    ).toBe(true);
    expect(calls.some((c) => c.method === "limit")).toBe(false);
    expect(calls.some((c) => c.method === "eq" && c.args[0] === "instructor_id" && c.args[1] === "inst-a")).toBe(true);
    expect(calls.some((c) => c.method === "eq" && c.args[0] === "risk_level" && c.args[1] === "HIGH")).toBe(true);
    expect(calls.some((c) => c.method === "is" && c.args[0] === "security_event_reviews" && c.args[1] === null)).toBe(true);
  });

  it("isolates Instructor A events from Instructor B", async () => {
    const events: FakeSecurityEvent[] = [
      { id: "e1", instructor_id: "inst-a", risk_level: "HIGH" },
      { id: "e2", instructor_id: "inst-a", risk_level: "HIGH" },
      { id: "e3", instructor_id: "inst-b", risk_level: "HIGH" },
    ];
    const { supabase } = createMockSupabase(events, []);

    const resA = await getExactUnreviewedHighSecurityCount(supabase, "inst-a");
    expect(resA).toEqual({ ok: true, count: 2 });

    const { supabase: sbB } = createMockSupabase(events, []);
    const resB = await getExactUnreviewedHighSecurityCount(sbB, "inst-b");
    expect(resB).toEqual({ ok: true, count: 1 });
  });

  it("excludes reviewed HIGH events and non-HIGH events", async () => {
    const events: FakeSecurityEvent[] = [
      { id: "h1", instructor_id: "inst-a", risk_level: "HIGH" },
      { id: "h2", instructor_id: "inst-a", risk_level: "HIGH" },
      { id: "m1", instructor_id: "inst-a", risk_level: "MEDIUM" },
      { id: "l1", instructor_id: "inst-a", risk_level: "LOW" },
    ];
    const reviews: FakeSecurityReview[] = [
      { id: "r1", event_id: "h1", instructor_id: "inst-a" },
      { id: "r2", event_id: "m1", instructor_id: "inst-a" },
    ];
    const { supabase } = createMockSupabase(events, reviews);

    const res = await getExactUnreviewedHighSecurityCount(supabase, "inst-a");
    expect(res).toEqual({ ok: true, count: 1 });
  });

  it("handles multiple review records for a single event safely without subtracting or duplicating", async () => {
    const events: FakeSecurityEvent[] = [
      { id: "h1", instructor_id: "inst-a", risk_level: "HIGH" },
      { id: "h2", instructor_id: "inst-a", risk_level: "HIGH" },
      { id: "h3", instructor_id: "inst-a", risk_level: "HIGH" },
    ];
    // Suppose hypothetically 3 review rows exist for h1 (even though DB also enforces UNIQUE(event_id))
    const reviews: FakeSecurityReview[] = [
      { id: "r1", event_id: "h1", instructor_id: "inst-a" },
      { id: "r2", event_id: "h1", instructor_id: "inst-a" },
      { id: "r3", event_id: "h1", instructor_id: "inst-a" },
    ];
    const { supabase } = createMockSupabase(events, reviews);

    const res = await getExactUnreviewedHighSecurityCount(supabase, "inst-a");
    expect(res).toEqual({ ok: true, count: 2 });
  });

  it("counts more than 200 HIGH events and handles more than 500 reviews without truncation", async () => {
    const events: FakeSecurityEvent[] = [];
    const reviews: FakeSecurityReview[] = [];

    // 760 HIGH events for inst-a: first 520 reviewed, remaining 240 unreviewed
    for (let i = 0; i < 760; i += 1) {
      const id = `h-${i}`;
      events.push({ id, instructor_id: "inst-a", risk_level: "HIGH" });
      if (i < 520) {
        reviews.push({ id: `r-${i}`, event_id: id, instructor_id: "inst-a" });
      }
    }
    // Plus 50 unreviewed LOW events and 100 unreviewed HIGH events for another instructor
    for (let i = 0; i < 50; i += 1) {
      events.push({ id: `l-${i}`, instructor_id: "inst-a", risk_level: "LOW" });
    }
    for (let i = 0; i < 100; i += 1) {
      events.push({ id: `b-${i}`, instructor_id: "inst-b", risk_level: "HIGH" });
    }

    const { supabase } = createMockSupabase(events, reviews);
    const res = await getExactUnreviewedHighSecurityCount(supabase, "inst-a");
    expect(res).toEqual({ ok: true, count: 240 });
  });

  it("fails closed on empty instructorId, query errors, or null count", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const { supabase: sbEmpty } = createMockSupabase([], []);
      expect(await getExactUnreviewedHighSecurityCount(sbEmpty, "   ")).toMatchObject({
        ok: false,
        count: null,
      });

      const { supabase: sbErr } = createMockSupabase([], [], {
        error: { message: "db error" },
      });
      expect(await getExactUnreviewedHighSecurityCount(sbErr, "inst-a")).toMatchObject({
        ok: false,
        count: null,
      });

      const { supabase: sbNull } = createMockSupabase([], [], { forceCount: null });
      expect(await getExactUnreviewedHighSecurityCount(sbNull, "inst-a")).toMatchObject({
        ok: false,
        count: null,
      });
    } finally {
      errSpy.mockRestore();
    }
  });
});
