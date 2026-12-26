import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildServerAuthCallbackUrl, resolveCanonicalAppOrigin } from "@/lib/auth-origin";

const mockAuthState = vi.hoisted(() => ({
  signUpArgs: null as null | { email: string; options?: Record<string, unknown> },
  signUpResult: {
    data: { user: { id: "inst-new" } as { id: string } | null, session: null as unknown },
    error: null as { message: string } | null,
  },
  exchangeResult: {
    data: { user: null as { id: string } | null, session: null as unknown },
    error: null as { message: string } | null,
  },
  verifyOtpResult: {
    data: { user: null as { id: string } | null, session: null as unknown },
    error: null as { message: string } | null,
  },
  signOutCalled: false,
  instructor: { id: "inst-new", account_status: "active" as "active" | "suspended" } as {
    id: string;
    account_status: "active" | "suspended";
  } | null,
  platformAdmin: null as { user_id: string; is_active: boolean; revoked_at: string | null } | null,
  requestHost: "hadarni-staging-preview.vercel.app",
}));

vi.mock("next/headers", () => ({
  headers: async () => ({
    get: (name: string) => {
      const n = name.toLowerCase();
      if (n === "x-forwarded-host" || n === "host") return mockAuthState.requestHost;
      if (n === "x-forwarded-proto") return "https";
      return null;
    },
  }),
}));

vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    const err = new Error(`REDIRECT:${url}`) as Error & { digest?: string };
    err.digest = `NEXT_REDIRECT;replace;${url};307;`;
    throw err;
  },
}));

vi.mock("@/lib/supabase/server", () => ({
  createServerSupabaseClient: async () => ({
    auth: {
      signUp: async (payload: { email: string; password: string; options?: Record<string, unknown> }) => {
        mockAuthState.signUpArgs = { email: payload.email, options: payload.options };
        return mockAuthState.signUpResult;
      },
      exchangeCodeForSession: async () => mockAuthState.exchangeResult,
      verifyOtp: async () => mockAuthState.verifyOtpResult,
      signOut: async () => {
        mockAuthState.signOutCalled = true;
        return { error: null };
      },
    },
    from: (table: string) => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () =>
            table === "instructors"
              ? { data: mockAuthState.instructor, error: null }
              : { data: null, error: null },
        }),
      }),
    }),
  }),
}));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminSupabaseClient: () => ({
    from: (table: string) => ({
      select: () => ({
        eq: () => ({
          eq: () => ({
            is: () => ({
              maybeSingle: async () =>
                table === "platform_admins"
                  ? { data: mockAuthState.platformAdmin, error: null }
                  : { data: null, error: null },
            }),
          }),
        }),
      }),
    }),
  }),
}));

describe("Staging Email Confirmation Redirect & Auth Callback Flow", () => {
  beforeEach(() => {
    vi.unstubAllEnvs();
    mockAuthState.signUpArgs = null;
    mockAuthState.signUpResult = {
      data: { user: { id: "inst-new" }, session: null },
      error: null,
    };
    mockAuthState.exchangeResult = {
      data: { user: null, session: null },
      error: null,
    };
    mockAuthState.verifyOtpResult = {
      data: { user: null, session: null },
      error: null,
    };
    mockAuthState.signOutCalled = false;
    mockAuthState.instructor = { id: "inst-new", account_status: "active" };
    mockAuthState.platformAdmin = null;
    mockAuthState.requestHost = "hadarni-staging-preview.vercel.app";
  });

  it("resolves canonical HTTPS callback for Staging and refuses localhost or Production fallback in Preview", () => {
    const hdrs = (host: string, proto = "https") => ({
      get: (name: string) => {
        const lower = name.toLowerCase();
        if (lower === "x-forwarded-host" || lower === "host") return host;
        if (lower === "x-forwarded-proto") return proto;
        return null;
      },
    });

    expect(
      buildServerAuthCallbackUrl(hdrs("hadarni-staging-preview.vercel.app"), {
        VERCEL_ENV: "preview",
        NEXT_PUBLIC_APP_URL: "https://hadarni-staging-preview.vercel.app",
      })
    ).toBe("https://hadarni-staging-preview.vercel.app/auth/callback");

    // Even if a request arrives via another host or localhost header in Preview, never emit localhost
    expect(
      resolveCanonicalAppOrigin(hdrs("localhost:3000", "http"), {
        VERCEL_ENV: "preview",
        NEXT_PUBLIC_APP_URL: "https://hadarni-staging-preview.vercel.app",
      })
    ).toBe("https://hadarni-staging-preview.vercel.app");

    // Preview with missing NEXT_PUBLIC_APP_URL or localhost value MUST fail closed (null)
    expect(
      buildServerAuthCallbackUrl(hdrs("localhost:3000", "http"), {
        VERCEL_ENV: "preview",
        VERCEL_PROJECT_PRODUCTION_URL: "hadarni-staging.vercel.app",
      })
    ).toBeNull();
    expect(
      buildServerAuthCallbackUrl(hdrs("hadarni-staging-preview.vercel.app"), {
        VERCEL_ENV: "preview",
        NEXT_PUBLIC_APP_URL: "http://localhost:3000",
      })
    ).toBeNull();
  });

  it("passes canonical Staging emailRedirectTo in signupAction and does not auto-login unverified accounts", async () => {
    vi.stubEnv("VERCEL_ENV", "preview");
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://hadarni-staging-preview.vercel.app");

    const { signupAction } = await import("@/app/login/actions");
    const fd = new FormData();
    fd.set("name", "د. سارة أحمد");
    fd.set("email", "instructor.test@gmail.com");
    fd.set("password", "StrongPass123!");

    const res = await signupAction(undefined, fd);
    expect(mockAuthState.signUpArgs?.options?.emailRedirectTo).toBe(
      "https://hadarni-staging-preview.vercel.app/auth/callback"
    );
    expect(res?.success).toContain("تم إنشاء الحساب بنجاح");
    expect(res?.error).toBeUndefined();
  });

  it("exchanges valid PKCE code and token_hash links on Staging, sanitizes `next`, and redirects active instructors", async () => {
    vi.stubEnv("VERCEL_ENV", "preview");
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://hadarni-staging-preview.vercel.app");

    const { GET } = await import("@/app/auth/callback/route");

    // 1. Valid PKCE code + malicious external next -> safely clamped to /instructor?confirmed=1 on Staging
    mockAuthState.exchangeResult = {
      data: { user: { id: "inst-new" }, session: { access_token: "sess" } },
      error: null,
    };
    const resPkce = await GET(
      new NextRequest(
        "https://hadarni-staging-preview.vercel.app/auth/callback?code=valid-code&next=//evil.com"
      )
    );
    expect(resPkce.status).toBe(307);
    expect(resPkce.headers.get("location")).toBe(
      "https://hadarni-staging-preview.vercel.app/instructor?confirmed=1"
    );

    // 2. Valid token_hash + type=signup + instructor attempting /platform-admin next -> clamped to /instructor?confirmed=1
    mockAuthState.verifyOtpResult = {
      data: { user: { id: "inst-new" }, session: { access_token: "sess2" } },
      error: null,
    };
    const resOtp = await GET(
      new NextRequest(
        "https://hadarni-staging-preview.vercel.app/auth/callback?token_hash=th_123&type=signup&next=/platform-admin"
      )
    );
    expect(resOtp.status).toBe(307);
    expect(resOtp.headers.get("location")).toBe(
      "https://hadarni-staging-preview.vercel.app/instructor?confirmed=1"
    );
  });

  it("rejects expired, invalid, suspended, and external-PKCE callbacks without bypassing verification", async () => {
    vi.stubEnv("VERCEL_ENV", "preview");
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://hadarni-staging-preview.vercel.app");

    const { GET } = await import("@/app/auth/callback/route");

    // 1. Supabase error_code=otp_expired
    const expiredRes = await GET(
      new NextRequest(
        "https://hadarni-staging-preview.vercel.app/auth/callback?error=access_denied&error_code=otp_expired"
      )
    );
    expect(expiredRes.status).toBe(307);
    expect(expiredRes.headers.get("location")).toBe(
      "https://hadarni-staging-preview.vercel.app/login?authError=expired"
    );

    // 2. Invalid/unusable code -> /login?authError=invalid
    mockAuthState.exchangeResult = {
      data: { user: null, session: null },
      error: { message: "Invalid auth code" },
    };
    const invalidRes = await GET(
      new NextRequest(
        "https://hadarni-staging-preview.vercel.app/auth/callback?code=bad-code"
      )
    );
    expect(invalidRes.status).toBe(307);
    expect(invalidRes.headers.get("location")).toBe(
      "https://hadarni-staging-preview.vercel.app/login?authError=invalid"
    );

    // 3. External browser/device PKCE without code_verifier cookie -> prompts sign-in without session bypass
    mockAuthState.exchangeResult = {
      data: { user: null, session: null },
      error: { message: "both auth code and code verifier should be non-empty" },
    };
    const extRes = await GET(
      new NextRequest(
        "https://hadarni-staging-preview.vercel.app/auth/callback?code=pkce-from-other-device"
      )
    );
    expect(extRes.status).toBe(307);
    expect(extRes.headers.get("location")).toBe(
      "https://hadarni-staging-preview.vercel.app/login?confirmed=external_browser"
    );

    // 4. Suspended instructor signs out and redirects to /login?authError=suspended
    mockAuthState.exchangeResult = {
      data: { user: { id: "inst-susp" }, session: { access_token: "sess" } },
      error: null,
    };
    mockAuthState.instructor = { id: "inst-susp", account_status: "suspended" };
    const suspRes = await GET(
      new NextRequest(
        "https://hadarni-staging-preview.vercel.app/auth/callback?code=valid-code"
      )
    );
    expect(mockAuthState.signOutCalled).toBe(true);
    expect(suspRes.status).toBe(307);
    expect(suspRes.headers.get("location")).toBe(
      "https://hadarni-staging-preview.vercel.app/login?authError=suspended"
    );
  });
});
