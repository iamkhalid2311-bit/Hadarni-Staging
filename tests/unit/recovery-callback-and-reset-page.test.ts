import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  mockCreateServerSupabaseClient,
  mockResolveCanonicalAppOrigin,
  mockResolvePostAuthDestination,
  mockRedirect,
} = vi.hoisted(() => ({
  mockCreateServerSupabaseClient: vi.fn(),
  mockResolveCanonicalAppOrigin: vi.fn(),
  mockResolvePostAuthDestination: vi.fn(),
  mockRedirect: vi.fn((url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  }),
}));

vi.mock("next/navigation", () => ({
  redirect: mockRedirect,
}));

vi.mock("@/lib/supabase/server", () => ({
  createServerSupabaseClient: mockCreateServerSupabaseClient,
}));

vi.mock("@/lib/auth-origin", () => ({
  resolveCanonicalAppOrigin: mockResolveCanonicalAppOrigin,
}));

vi.mock("@/lib/auth-destination", () => ({
  resolvePostAuthDestination: mockResolvePostAuthDestination,
}));

vi.mock("@/lib/supabase/config", () => ({
  hasSupabaseEnv: () => true,
}));

import { GET as authCallbackGet } from "@/app/auth/callback/route";
import ResetPasswordPage from "@/app/reset-password/page";
import { ResetPasswordForm } from "@/components/auth/reset-password-form";

function containsComponentType(node: unknown, target: unknown): boolean {
  if (!node || typeof node !== "object") return false;
  if (Array.isArray(node)) return node.some((item) => containsComponentType(item, target));
  const el = node as { type?: unknown; props?: { children?: unknown } };
  if (el.type === target) return true;
  return containsComponentType(el.props?.children, target);
}

function collectTextAndHrefs(node: unknown): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (!node || typeof node !== "object") return "";
  if (Array.isArray(node)) return node.map(collectTextAndHrefs).join(" ");
  const el = node as { props?: { children?: unknown; href?: unknown } };
  const href = typeof el.props?.href === "string" ? el.props.href : "";
  return `${href} ${collectTextAndHrefs(el.props?.children)}`;
}

const STAGING_ORIGIN = "https://hadarni-staging-preview.vercel.app";

describe("Phase 1.1: recovery callback routing & reset-page account validation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockResolveCanonicalAppOrigin.mockReturnValue(STAGING_ORIGIN);
    mockResolvePostAuthDestination.mockResolvedValue({
      ok: true,
      destination: "/instructor",
      role: "instructor",
    });
  });

  describe("GET /auth/callback (Correction A)", () => {
    it("redirects expired recovery link with encoded next=/reset-password to /reset-password?error=expired", async () => {
      const req = new NextRequest(
        `${STAGING_ORIGIN}/auth/callback?error=access_denied&error_code=otp_expired&next=%2Freset-password`
      );
      const res = await authCallbackGet(req);
      expect(res.headers.get("location")).toBe(`${STAGING_ORIGIN}/reset-password?error=expired`);
    });

    it("redirects invalid recovery error to /reset-password?error=invalid", async () => {
      const req = new NextRequest(
        `${STAGING_ORIGIN}/auth/callback?error=access_denied&type=recovery`
      );
      const res = await authCallbackGet(req);
      expect(res.headers.get("location")).toBe(`${STAGING_ORIGIN}/reset-password?error=invalid`);
    });

    it("preserves /login?authError=expired for normal non-recovery errors", async () => {
      const req = new NextRequest(
        `${STAGING_ORIGIN}/auth/callback?error=access_denied&error_code=otp_expired`
      );
      const res = await authCallbackGet(req);
      expect(res.headers.get("location")).toBe(`${STAGING_ORIGIN}/login?authError=expired`);
    });

    it("redirects successful recovery callback to /reset-password", async () => {
      mockCreateServerSupabaseClient.mockResolvedValue({
        auth: {
          exchangeCodeForSession: vi.fn().mockResolvedValue({
            data: { session: { access_token: "tok" }, user: { id: "u-1" } },
            error: null,
          }),
        },
      });

      const req = new NextRequest(
        `${STAGING_ORIGIN}/auth/callback?code=valid-code&next=%2Freset-password`
      );
      const res = await authCallbackGet(req);
      expect(res.headers.get("location")).toBe(`${STAGING_ORIGIN}/reset-password`);
    });

    it("never redirects to malicious external next URL", async () => {
      mockCreateServerSupabaseClient.mockResolvedValue({
        auth: {
          exchangeCodeForSession: vi.fn().mockResolvedValue({
            data: { session: { access_token: "tok" }, user: { id: "u-1" } },
            error: null,
          }),
        },
      });
      mockResolvePostAuthDestination.mockResolvedValue({
        ok: true,
        destination: "/instructor",
        role: "instructor",
      });

      const req = new NextRequest(
        `${STAGING_ORIGIN}/auth/callback?code=valid-code&next=https://evil.example/steal`
      );
      const res = await authCallbackGet(req);
      expect(res.headers.get("location")).toBe(`${STAGING_ORIGIN}/instructor?confirmed=1`);
    });

    it("handles missing or malformed recovery params safely", async () => {
      mockCreateServerSupabaseClient.mockResolvedValue({
        auth: {
          exchangeCodeForSession: vi.fn(),
          verifyOtp: vi.fn(),
        },
      });

      const reqRecovery = new NextRequest(
        `${STAGING_ORIGIN}/auth/callback?type=recovery`
      );
      const resRecovery = await authCallbackGet(reqRecovery);
      expect(resRecovery.headers.get("location")).toBe(
        `${STAGING_ORIGIN}/reset-password?error=invalid`
      );

      const reqNormal = new NextRequest(`${STAGING_ORIGIN}/auth/callback`);
      const resNormal = await authCallbackGet(reqNormal);
      expect(resNormal.headers.get("location")).toBe(`${STAGING_ORIGIN}/login?authError=invalid`);
    });
  });

  describe("ResetPasswordPage (Correction B)", () => {
    it("renders ResetPasswordForm for active instructor recovery session", async () => {
      mockCreateServerSupabaseClient.mockResolvedValue({
        auth: {
          getUser: vi.fn().mockResolvedValue({ data: { user: { id: "inst-1" } }, error: null }),
        },
      });
      mockResolvePostAuthDestination.mockResolvedValue({
        ok: true,
        destination: "/instructor",
        role: "instructor",
      });

      const element = await ResetPasswordPage();
      expect(containsComponentType(element, ResetPasswordForm)).toBe(true);
    });

    it("renders ResetPasswordForm for active Platform Administrator recovery session", async () => {
      mockCreateServerSupabaseClient.mockResolvedValue({
        auth: {
          getUser: vi.fn().mockResolvedValue({ data: { user: { id: "admin-1" } }, error: null }),
        },
      });
      mockResolvePostAuthDestination.mockResolvedValue({
        ok: true,
        destination: "/platform-admin",
        role: "platform_admin",
      });

      const element = await ResetPasswordPage();
      expect(containsComponentType(element, ResetPasswordForm)).toBe(true);
    });

    it("redirects suspended instructor to /login?authError=suspended without rendering form", async () => {
      mockCreateServerSupabaseClient.mockResolvedValue({
        auth: {
          getUser: vi.fn().mockResolvedValue({ data: { user: { id: "inst-sus" } }, error: null }),
        },
      });
      mockResolvePostAuthDestination.mockResolvedValue({
        ok: false,
        reason: "suspended",
      });

      await expect(ResetPasswordPage()).rejects.toThrow(
        "NEXT_REDIRECT:/login?authError=suspended"
      );
    });

    it("redirects unregistered account to /login?authError=unregistered without rendering form", async () => {
      mockCreateServerSupabaseClient.mockResolvedValue({
        auth: {
          getUser: vi.fn().mockResolvedValue({ data: { user: { id: "unknown" } }, error: null }),
        },
      });
      mockResolvePostAuthDestination.mockResolvedValue({
        ok: false,
        reason: "unregistered",
      });

      await expect(ResetPasswordPage()).rejects.toThrow(
        "NEXT_REDIRECT:/login?authError=unregistered"
      );
    });

    it("does not render ResetPasswordForm on missing, expired, or failed getUser()", async () => {
      mockCreateServerSupabaseClient.mockResolvedValue({
        auth: {
          getUser: vi.fn().mockResolvedValue({ data: { user: null }, error: { message: "expired" } }),
        },
      });
      const elMissing = await ResetPasswordPage();
      expect(containsComponentType(elMissing, ResetPasswordForm)).toBe(false);
      expect(collectTextAndHrefs(elMissing)).toContain("/forgot-password");

      const elExpired = await ResetPasswordPage({
        searchParams: Promise.resolve({ error: "expired" }),
      });
      expect(containsComponentType(elExpired, ResetPasswordForm)).toBe(false);
      expect(collectTextAndHrefs(elExpired)).toContain("انتهت صلاحية");
    });
  });
});
