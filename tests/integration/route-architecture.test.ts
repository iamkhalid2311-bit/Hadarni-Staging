import fs from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildLoginRedirectUrl,
  isSafeInternalPath,
  mapLegacyRouteToCanonical,
  normalizeSafeRedirectPath,
  ROUTES,
} from "@/lib/routes";
import { buildAttendanceQrUrl } from "@/lib/utils";

const ROOT = process.cwd();

// Hoisted mocks for testing layouts, proxy, login/logout, and legacy redirect pages
const mockState = vi.hoisted(() => ({
  user: null as { id: string; email?: string } | null,
  instructor: null as { id: string; name: string; account_status: "active" | "suspended" } | null,
  platformAdmin: null as { user_id: string; is_active: boolean; revoked_at: string | null } | null,
  signOutCalled: false,
}));

vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    const err = new Error(`REDIRECT:${url}`) as Error & { digest?: string };
    err.digest = `NEXT_REDIRECT;replace;${url};307;`;
    throw err;
  },
}));

vi.mock("next/cache", () => ({
  revalidatePath: vi.fn(),
}));

vi.mock("@/lib/supabase/config", () => ({
  supabaseUrl: "https://example.supabase.co",
  supabaseAnonKey: "anon-key",
  hasSupabaseEnv: () => true,
}));

vi.mock("@supabase/ssr", () => ({
  createServerClient: () => ({
    auth: {
      getUser: async () => ({
        data: { user: mockState.user },
        error: null,
      }),
    },
  }),
}));

vi.mock("@/lib/supabase/server", () => ({
  createServerSupabaseClient: async () => ({
    auth: {
      getUser: async () => ({ data: { user: mockState.user }, error: null }),
      signInWithPassword: async () =>
        mockState.user
          ? { data: { session: { access_token: "tok" }, user: mockState.user }, error: null }
          : { data: { session: null, user: null }, error: { message: "invalid" } },
      signOut: async () => {
        mockState.signOutCalled = true;
        return { error: null };
      },
    },
    from: (table: string) => {
      if (table === "instructors") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: mockState.instructor, error: null }),
              single: async () => ({
                data: mockState.instructor,
                error: mockState.instructor ? null : { message: "not found" },
              }),
            }),
          }),
        };
      }
      return {
        select: () => ({
          eq: () => ({
            is: () => ({ count: 0, data: [] }),
            eq: () => ({ count: 0, data: [] }),
            limit: async () => ({ data: [] }),
            order: () => ({
              limit: async () => ({ data: [] }),
            }),
            gte: () => ({
              limit: async () => ({ data: [] }),
            }),
            maybeSingle: async () => ({ data: null, error: null }),
          }),
        }),
      };
    },
  }),
}));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminSupabaseClient: () => ({
    from: (table: string) => {
      if (table === "platform_admins") {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                is: () => ({
                  maybeSingle: async () => ({
                    data:
                      mockState.platformAdmin &&
                      mockState.platformAdmin.is_active &&
                      mockState.platformAdmin.revoked_at === null
                        ? mockState.platformAdmin
                        : null,
                    error: null,
                  }),
                }),
              }),
            }),
          }),
        };
      }
      return {
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({ data: null, error: null }),
          }),
        }),
      };
    },
  }),
}));

vi.mock("@/lib/auth", () => ({
  requireActiveInstructor: async () => {
    if (mockState.user && mockState.instructor?.account_status === "active") {
      const chain = {
        select: () => chain,
        eq: () => chain,
        order: () => chain,
        gte: () => chain,
        is: async () => ({ count: 0, data: [] }),
        limit: async () => ({ data: [] }),
        then: (resolve: (val: { count: number; data: never[] }) => unknown) =>
          Promise.resolve({ count: 0, data: [] }).then(resolve),
      };
      return {
        ok: true,
        context: {
          supabase: { from: () => chain } as never,
          userId: mockState.user.id,
          email: mockState.user.email,
          name: mockState.instructor.name,
          accountStatus: "active" as const,
        },
      };
    }
    return { ok: false, error: "غير مصرح لك." };
  },
  requirePlatformAdmin: async () => {
    if (
      mockState.user &&
      mockState.platformAdmin &&
      mockState.platformAdmin.is_active &&
      mockState.platformAdmin.revoked_at === null
    ) {
      return { ok: true, adminUserId: mockState.user.id, admin: {} as never };
    }
    return { ok: false, error: "صلاحيات مالك المنصة غير متوفرة." };
  },
}));

describe("Hadarni Role-Based Route Architecture, Redirect Safety & QR Compatibility", () => {
  beforeEach(() => {
    mockState.user = null;
    mockState.instructor = null;
    mockState.platformAdmin = null;
    mockState.signOutCalled = false;
  });

  it("blocks open redirects, protocol-relative URLs, dot/encoded traversal, redirect loops, and cross-role targets", () => {
    expect(isSafeInternalPath("/instructor/courses")).toBe(true);
    expect(isSafeInternalPath("/instructor/courses/30000000-0000-4000-8000-000000000001")).toBe(true);
    expect(isSafeInternalPath("https://evil.example/steal")).toBe(false);
    expect(isSafeInternalPath("//evil.example")).toBe(false);
    expect(isSafeInternalPath("///evil.example")).toBe(false);
    expect(isSafeInternalPath("/\\evil.example")).toBe(false);
    expect(isSafeInternalPath("/%2f/evil.example")).toBe(false);
    expect(isSafeInternalPath("javascript:alert(1)")).toBe(false);
    expect(isSafeInternalPath("/instructor@evil.com")).toBe(false);

    // M1: Strict canonicalization rejects literal, single-encoded, mixed-case, double-encoded, & malformed traversals
    for (const badPath of [
      "/instructor/../platform-admin",
      "/instructor/%2e%2e/platform-admin",
      "/admin/../platform-admin",
      "/instructor/%2E%2e/platform-admin",
      "/instructor/.%2E/platform-admin",
      "/instructor/%252e%252e/platform-admin",
      "/admin/%252e%252e/platform-admin",
      "/%252f/evil.example",
      "/instructor/%2f../platform-admin",
      "/instructor/%5c../platform-admin",
      "/instructor/%zz",
      "/instructor/%2",
      "/instructor/../login",
    ]) {
      expect(isSafeInternalPath(badPath), `Expected rejection for ${badPath}`).toBe(false);
      expect(
        normalizeSafeRedirectPath(badPath, [ROUTES.instructor], ROUTES.instructor),
        `Expected fallback for ${badPath}`
      ).toBe("/instructor");
    }

    expect(
      normalizeSafeRedirectPath(
        "/platform-admin/../instructor",
        [ROUTES.platformAdmin],
        ROUTES.platformAdmin
      )
    ).toBe("/platform-admin");
    expect(
      normalizeSafeRedirectPath(
        "/platform-admin/%2e%2e/instructor",
        [ROUTES.platformAdmin],
        ROUTES.platformAdmin
      )
    ).toBe("/platform-admin");

    // Legitimate nested Instructor routes & query parameters remain intact
    expect(
      normalizeSafeRedirectPath(
        "/instructor/courses/30000000-0000-4000-8000-000000000001",
        [ROUTES.instructor],
        ROUTES.instructor
      )
    ).toBe("/instructor/courses/30000000-0000-4000-8000-000000000001");
    expect(
      normalizeSafeRedirectPath(
        "/instructor/attendance?courseId=c1&sessionId=s1",
        [ROUTES.instructor],
        ROUTES.instructor
      )
    ).toBe("/instructor/attendance?courseId=c1&sessionId=s1");

    // Maps legacy paths to canonical role paths while keeping query parameters
    expect(mapLegacyRouteToCanonical("/admin")).toBe("/instructor");
    expect(mapLegacyRouteToCanonical("/admin/courses/abc?tab=sessions")).toBe(
      "/instructor/courses/abc?tab=sessions"
    );
    expect(mapLegacyRouteToCanonical("/admin/platform")).toBe("/platform-admin");
    expect(mapLegacyRouteToCanonical("/platform")).toBe("/platform-admin");
    expect(mapLegacyRouteToCanonical("/admin/../platform-admin")).toBe("/");

    // Prevents cross-role escalation & auth redirect loops
    expect(
      normalizeSafeRedirectPath("/platform-admin", [ROUTES.instructor], ROUTES.instructor)
    ).toBe("/instructor");
    expect(
      normalizeSafeRedirectPath("/login?next=/instructor", [ROUTES.instructor], ROUTES.instructor)
    ).toBe("/instructor");
    expect(
      normalizeSafeRedirectPath("/signup", [ROUTES.instructor], ROUTES.instructor)
    ).toBe("/instructor");
    expect(
      normalizeSafeRedirectPath("/admin/attendance?courseId=123", [ROUTES.instructor], ROUTES.instructor)
    ).toBe("/instructor/attendance?courseId=123");

    // Preserves intended path safely when building login redirect without looping
    expect(buildLoginRedirectUrl("/admin/attendance", "courseId=c1&sessionId=s1")).toBe(
      "/login?next=%2Finstructor%2Fattendance%3FcourseId%3Dc1%26sessionId%3Ds1"
    );
    expect(buildLoginRedirectUrl("/login")).toBe("/login");
    expect(buildLoginRedirectUrl("/signup")).toBe("/login");
    expect(buildLoginRedirectUrl("/instructor/../platform-admin")).toBe("/login");
    expect(buildLoginRedirectUrl("https://evil.example")).toBe("/login");
  });

  it("M2: enforces direct requireActiveInstructor() inside InstructorOverviewPage even without outer layout", async () => {
    const InstructorOverviewPage = (await import("@/app/instructor/page")).default;

    // 1. Unauthenticated direct invocation -> redirects to login
    mockState.user = null;
    mockState.instructor = null;
    await expect(InstructorOverviewPage()).rejects.toThrow("REDIRECT:/login?next=%2Finstructor");

    // 2. Suspended instructor direct invocation -> blocked & redirected even if layout bypassed
    mockState.user = { id: "inst-susp", email: "susp@uni.local" };
    mockState.instructor = { id: "inst-susp", name: "Suspended", account_status: "suspended" };
    await expect(InstructorOverviewPage()).rejects.toThrow("REDIRECT:/login?next=%2Finstructor");

    // 3. Active instructor -> renders dashboard element
    mockState.user = { id: "inst-ok", email: "ok@uni.local" };
    mockState.instructor = { id: "inst-ok", name: "Dr. Active", account_status: "active" };
    const rendered = await InstructorOverviewPage();
    expect(rendered).toBeTruthy();
  }, 15000);

  it("enforces Proxy authentication on /platform-admin, /instructor, /admin, /platform while allowing /attend", async () => {
    const { updateSession } = await import("@/lib/supabase/proxy");

    // Unauthenticated access to protected routes redirects cleanly with canonical `next`
    for (const [reqUrl, expectedPathPrefix] of [
      ["https://hadarni.local/platform-admin", "/login?next=%2Fplatform-admin"],
      [
        "https://hadarni.local/instructor/attendance?courseId=c1&sessionId=s1",
        "/login?next=%2Finstructor%2Fattendance%3FcourseId%3Dc1%26sessionId%3Ds1",
      ],
      ["https://hadarni.local/admin/courses", "/login?next=%2Finstructor%2Fcourses"],
      ["https://hadarni.local/platform", "/login?next=%2Fplatform-admin"],
    ] as const) {
      const res = await updateSession(new NextRequest(reqUrl));
      expect(res.status).toBe(307);
      const loc = new URL(res.headers.get("location") ?? "");
      expect(`${loc.pathname}${loc.search}`).toBe(expectedPathPrefix);
    }

    // Direct QR attendance links with ?qt= and /auth/callback pass through untouched
    const attendRes = await updateSession(
      new NextRequest(
        "https://hadarni.local/attend/30000000-0000-4000-8000-000000000001?qt=59943600.abcdef0123456789"
      )
    );
    expect(attendRes.status).toBe(200);
    expect(attendRes.headers.get("location")).toBeNull();

    const callbackRes = await updateSession(
      new NextRequest("https://hadarni.local/auth/callback?code=abc123")
    );
    expect(callbackRes.status).toBe(200);
    expect(callbackRes.headers.get("location")).toBeNull();
  });

  it(
    "enforces server-side role boundaries in PlatformAdminLayout, InstructorLayout, and legacy compatibility routes",
    async () => {
    const PlatformAdminLayout = (await import("@/app/platform-admin/layout")).default;
    const InstructorLayout = (await import("@/app/instructor/layout")).default;
    const LegacyAdminAttendance = (await import("@/app/admin/attendance/page")).default;
    const LegacyAdminPlatform = (await import("@/app/admin/platform/page")).default;
    const LegacyPlatform = (await import("@/app/platform/page")).default;

    // 1. Unauthenticated caller cannot access /platform-admin or /instructor or legacy /admin/*
    await expect(PlatformAdminLayout({ children: null })).rejects.toThrow(
      "REDIRECT:/login?next=%2Fplatform-admin"
    );
    await expect(InstructorLayout({ children: null })).rejects.toThrow(
      "REDIRECT:/login?next=%2Finstructor"
    );
    await expect(
      LegacyAdminAttendance({
        searchParams: Promise.resolve({ courseId: "c1", sessionId: "s1" }),
      })
    ).rejects.toThrow("REDIRECT:/login?next=%2Finstructor%2Fattendance%3FcourseId%3Dc1%26sessionId%3Ds1");

    // 2. Instructor cannot access /platform-admin or legacy /platform or /admin/platform
    mockState.user = { id: "inst-1", email: "inst@uni.local" };
    mockState.instructor = { id: "inst-1", name: "Dr. Ali", account_status: "active" };
    mockState.platformAdmin = null;

    await expect(PlatformAdminLayout({ children: null })).rejects.toThrow("REDIRECT:/instructor");
    await expect(LegacyPlatform()).rejects.toThrow("REDIRECT:/instructor");
    await expect(LegacyAdminPlatform()).rejects.toThrow("REDIRECT:/instructor");

    // Instructor CAN access /instructor and legacy /admin/attendance preserves query string
    const instLayoutEl = await InstructorLayout({ children: "ok" });
    expect(instLayoutEl).toBeTruthy();
    await expect(
      LegacyAdminAttendance({
        searchParams: Promise.resolve({ courseId: "c1", sessionId: "s1" }),
      })
    ).rejects.toThrow("REDIRECT:/instructor/attendance?courseId=c1&sessionId=s1");

    // 3. Pure Platform Admin can access /platform-admin and CANNOT access Instructor routes
    mockState.user = { id: "admin-1", email: "owner@uni.local" };
    mockState.instructor = null;
    mockState.platformAdmin = { user_id: "admin-1", is_active: true, revoked_at: null };

    const adminLayoutEl = await PlatformAdminLayout({ children: "ok" });
    expect(adminLayoutEl).toBeTruthy();
    await expect(InstructorLayout({ children: null })).rejects.toThrow(
      "REDIRECT:/platform-admin"
    );
    await expect(LegacyPlatform()).rejects.toThrow("REDIRECT:/platform-admin");
    await expect(LegacyAdminPlatform()).rejects.toThrow("REDIRECT:/platform-admin");
  },
  15000
  );

  it(
    "removes standalone /student portal while preserving /attend/[session_id]?qt=... QR attendance",
    () => {
      const SESSION_ID = "30000000-0000-4000-8000-000000000001";

      expect(fs.existsSync(path.join(ROOT, "app/student/page.tsx"))).toBe(false);
      expect(fs.existsSync(path.join(ROOT, "app/student/loading.tsx"))).toBe(false);
      expect(fs.existsSync(path.join(ROOT, "components/student/student-portal-client.tsx"))).toBe(false);
      expect("student" in ROUTES).toBe(false);

      const homeSrc = fs.readFileSync(path.join(ROOT, "app/page.tsx"), "utf8");
      expect(homeSrc).not.toContain("/student");
      expect(homeSrc).not.toContain("/platform-admin");

      expect(
        normalizeSafeRedirectPath(
          "/student",
          [ROUTES.platformAdmin, ROUTES.instructor, "/attend"],
          ""
        )
      ).toBe("");

      // QR generation contract remains under /attend/[session_id]?qt=...
      expect(
        buildAttendanceQrUrl(SESSION_ID, "59943600.deadbeef12345678", "https://hadarni-staging-preview.vercel.app")
      ).toBe(
        `https://hadarni-staging-preview.vercel.app/attend/${SESSION_ID}?qt=59943600.deadbeef12345678`
      );
    }
  );

  it("routes login (preserving safe role-matched next) and logout cleanly without open redirects", async () => {
    const { loginAction } = await import("@/app/login/actions");
    const { adminLogoutAction } = await import("@/app/admin/actions");

    const buildForm = (email: string, nextVal = "") => {
      const fd = new FormData();
      fd.set("email", email);
      fd.set("password", "secret123");
      if (nextVal) fd.set("next", nextVal);
      return fd;
    };

    // Pure Platform Admin with malicious or instructor-only next still lands strictly on /platform-admin
    mockState.user = { id: "admin-1", email: "owner@uni.local" };
    mockState.instructor = null;
    mockState.platformAdmin = { user_id: "admin-1", is_active: true, revoked_at: null };
    await expect(loginAction(undefined, buildForm("owner@uni.local", "//evil.com"))).rejects.toThrow(
      "REDIRECT:/platform-admin"
    );
    await expect(
      loginAction(undefined, buildForm("owner@uni.local", "/instructor/courses"))
    ).rejects.toThrow("REDIRECT:/platform-admin");

    // Instructor with valid deep-link lands there; with /platform-admin next gets clamped to /instructor
    mockState.user = { id: "inst-1", email: "inst@uni.local" };
    mockState.instructor = { id: "inst-1", name: "Dr. Ali", account_status: "active" };
    mockState.platformAdmin = null;
    await expect(
      loginAction(undefined, buildForm("inst@uni.local", "/instructor/attendance?courseId=c1"))
    ).rejects.toThrow("REDIRECT:/instructor/attendance?courseId=c1");
    await expect(
      loginAction(undefined, buildForm("inst@uni.local", "/platform-admin"))
    ).rejects.toThrow("REDIRECT:/instructor");

    // Logout clears session and returns to /login
    await expect(adminLogoutAction()).rejects.toThrow("REDIRECT:/login");
    expect(mockState.signOutCalled).toBe(true);
  });

  it("confirms zero stale /admin or /platform UI navigation links remain inside instructor, platform-admin, or shared UI components", () => {
    const uiFilesToAudit = [
      "app/instructor/page.tsx",
      "app/instructor/layout.tsx",
      "app/instructor/courses/page.tsx",
      "app/instructor/courses/[courseId]/page.tsx",
      "app/instructor/students/page.tsx",
      "app/instructor/attendance/page.tsx",
      "app/instructor/security/page.tsx",
      "app/instructor/analytics/page.tsx",
      "app/platform-admin/layout.tsx",
      "app/platform-admin/page.tsx",
      "components/admin/instructor-navbar.tsx",
      "components/admin/course-details-panel.tsx",
      "components/admin/courses-manager.tsx",
    ];

    for (const rel of uiFilesToAudit) {
      const src = fs.readFileSync(path.join(ROOT, rel), "utf8");
      // Ignore "@/app/admin/..." TypeScript module imports; verify no URL route paths `/admin` or `/platform"` remain
      const withoutTsImports = src.replace(/@\/app\/admin\/[^\s"']+/g, "");
      expect(withoutTsImports, `Stale /admin URL found in ${rel}`).not.toMatch(/["'`]\/admin(?:\/|["'`?])/);
      expect(withoutTsImports, `Stale /api/admin URL found in ${rel}`).not.toContain("/api/admin/");
      expect(withoutTsImports, `Stale /platform URL found in ${rel}`).not.toMatch(/["'`]\/platform(?:\/|["'`?])/);
    }

    // Verify all Instructor Overview & Details pages maintain Model A `instructor_id` scoping
    for (const rel of [
      "app/instructor/page.tsx",
      "app/instructor/courses/page.tsx",
      "app/instructor/courses/[courseId]/page.tsx",
      "app/instructor/analytics/page.tsx",
    ]) {
      const src = fs.readFileSync(path.join(ROOT, rel), "utf8");
      expect(src, `Expected instructor_id ownership filter in ${rel}`).toContain("instructor_id");
    }
  });

  it("removes visible /platform-admin navigation from Instructor UI and auth/public views while preserving /platform-admin role protection", async () => {
    for (const rel of [
      "app/page.tsx",
      "app/instructor/layout.tsx",
      "components/admin/instructor-navbar.tsx",
      "components/auth/login-form.tsx",
      "components/auth/signup-form.tsx",
      "app/attend/[session_id]/page.tsx",
    ]) {
      const src = fs.readFileSync(path.join(ROOT, rel), "utf8");
      expect(src, `Unexpected /platform-admin reference in ${rel}`).not.toContain("/platform-admin");
      expect(src, `Obsolete canAccessPlatformAdmin reference in ${rel}`).not.toContain(
        "canAccessPlatformAdmin"
      );
    }

    // Dual-role account preserves authorized Instructor functionality without showing admin link,
    // and retains instructor switch link inside /platform-admin
    const InstructorLayout = (await import("@/app/instructor/layout")).default;
    const PlatformAdminLayout = (await import("@/app/platform-admin/layout")).default;
    mockState.user = { id: "dual-1", email: "dual@uni.local" };
    mockState.instructor = { id: "dual-1", name: "Dr. Dual", account_status: "active" };
    mockState.platformAdmin = { user_id: "dual-1", is_active: true, revoked_at: null };

    expect(await InstructorLayout({ children: "ok" })).toBeTruthy();
    expect(await PlatformAdminLayout({ children: "ok" })).toBeTruthy();
    const platformLayoutSrc = fs.readFileSync(path.join(ROOT, "app/platform-admin/layout.tsx"), "utf8");
    expect(platformLayoutSrc).toContain("instructorAuth.ok");
    expect(platformLayoutSrc).toContain("بوابة المحاضر");
  });
});
