import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  mockHeaders,
  mockCreateServerSupabaseClient,
  mockResolvePostAuthDestination,
  mockRequireActiveInstructor,
  mockBuildServerAuthCallbackUrl,
} = vi.hoisted(() => ({
  mockHeaders: vi.fn(),
  mockCreateServerSupabaseClient: vi.fn(),
  mockResolvePostAuthDestination: vi.fn(),
  mockRequireActiveInstructor: vi.fn(),
  mockBuildServerAuthCallbackUrl: vi.fn(),
}));

vi.mock("next/headers", () => ({
  headers: mockHeaders,
}));

vi.mock("@/lib/supabase/server", () => ({
  createServerSupabaseClient: mockCreateServerSupabaseClient,
}));

vi.mock("@/lib/auth-destination", () => ({
  resolvePostAuthDestination: mockResolvePostAuthDestination,
}));

vi.mock("@/lib/auth", () => ({
  requireActiveInstructor: mockRequireActiveInstructor,
}));

vi.mock("@/lib/auth-origin", () => ({
  buildServerAuthCallbackUrl: mockBuildServerAuthCallbackUrl,
}));

import {
  changePasswordAction,
  requestPasswordResetAction,
  resetPasswordAction,
} from "@/app/login/actions";

function makeFormData(entries: Record<string, string>): FormData {
  const fd = new FormData();
  for (const [k, v] of Object.entries(entries)) {
    fd.set(k, v);
  }
  return fd;
}

describe("PG-01: password recovery & change actions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockHeaders.mockResolvedValue(new Headers({ host: "hadarni-staging-preview.vercel.app" }));
    mockBuildServerAuthCallbackUrl.mockReturnValue(
      "https://hadarni-staging-preview.vercel.app/auth/callback"
    );
    mockResolvePostAuthDestination.mockResolvedValue({
      ok: true,
      destination: "/instructor",
      role: "instructor",
    });
  });

  describe("requestPasswordResetAction", () => {
    it("rejects invalid email format without calling Supabase", async () => {
      const res = await requestPasswordResetAction(
        undefined,
        makeFormData({ email: "not-an-email" })
      );
      expect(res.error).toBeTruthy();
      expect(mockCreateServerSupabaseClient).not.toHaveBeenCalled();
    });

    it("fails closed when trusted callback origin cannot be resolved", async () => {
      mockBuildServerAuthCallbackUrl.mockReturnValue(null);
      const res = await requestPasswordResetAction(
        undefined,
        makeFormData({ email: "instructor@example.edu" })
      );
      expect(res.error).toBeTruthy();
      expect(mockCreateServerSupabaseClient).not.toHaveBeenCalled();
    });

    it("builds redirectTo from trusted callback origin and returns generic success", async () => {
      const resetPasswordForEmail = vi.fn().mockResolvedValue({ error: null });
      mockCreateServerSupabaseClient.mockResolvedValue({
        auth: { resetPasswordForEmail },
      });

      const knownRes = await requestPasswordResetAction(
        undefined,
        makeFormData({ email: "Known@Example.edu" })
      );
      expect(resetPasswordForEmail).toHaveBeenCalledWith("known@example.edu", {
        redirectTo:
          "https://hadarni-staging-preview.vercel.app/auth/callback?next=%2Freset-password",
      });

      // Unknown email returning provider user-not-found error must be indistinguishable
      resetPasswordForEmail.mockResolvedValueOnce({
        error: { message: "User not found", status: 400 },
      });
      const unknownRes = await requestPasswordResetAction(
        undefined,
        makeFormData({ email: "unknown@example.edu" })
      );

      expect(knownRes.success).toBeTruthy();
      expect(unknownRes).toEqual(knownRes);
    });

    it("handles rate limits and provider/network outages safely", async () => {
      const resetPasswordForEmail = vi
        .fn()
        .mockResolvedValueOnce({ error: { message: "Rate limit exceeded", status: 429 } })
        .mockResolvedValueOnce({ error: { message: "fetch failed", status: 503 } });
      mockCreateServerSupabaseClient.mockResolvedValue({
        auth: { resetPasswordForEmail },
      });

      const rateRes = await requestPasswordResetAction(
        undefined,
        makeFormData({ email: "instructor@example.edu" })
      );
      expect(rateRes.error).toContain("الحد المسموح");

      const netRes = await requestPasswordResetAction(
        undefined,
        makeFormData({ email: "instructor@example.edu" })
      );
      expect(netRes.error).toContain("تعذر الاتصال");
    });
  });

  describe("resetPasswordAction", () => {
    it("rejects password below minimum length and mismatched confirmation", async () => {
      const shortRes = await resetPasswordAction(
        undefined,
        makeFormData({ password: "short", confirmPassword: "short" })
      );
      expect(shortRes.error).toContain("8 أحرف");

      const mismatchRes = await resetPasswordAction(
        undefined,
        makeFormData({ password: "ValidPassword1", confirmPassword: "ValidPassword2" })
      );
      expect(mismatchRes.error).toContain("غير متطابقتين");
      expect(mockCreateServerSupabaseClient).not.toHaveBeenCalled();
    });

    it("rejects missing or expired recovery session", async () => {
      const updateUser = vi.fn();
      mockCreateServerSupabaseClient.mockResolvedValue({
        auth: {
          getUser: vi.fn().mockResolvedValue({ data: { user: null }, error: { message: "expired" } }),
          updateUser,
          signOut: vi.fn(),
        },
      });

      const res = await resetPasswordAction(
        undefined,
        makeFormData({ password: "NewPassword123", confirmPassword: "NewPassword123" })
      );
      expect(res.error).toContain("منتهية الصلاحية");
      expect(updateUser).not.toHaveBeenCalled();
    });

    it("updates password and signs out recovery session on success", async () => {
      const updateUser = vi.fn().mockResolvedValue({ error: null });
      const signOut = vi.fn().mockResolvedValue({ error: null });
      mockCreateServerSupabaseClient.mockResolvedValue({
        auth: {
          getUser: vi.fn().mockResolvedValue({ data: { user: { id: "u-1" } }, error: null }),
          updateUser,
          signOut,
        },
      });

      const res = await resetPasswordAction(
        undefined,
        makeFormData({ password: "NewPassword123", confirmPassword: "NewPassword123" })
      );
      expect(res.success).toBeTruthy();
      expect(updateUser).toHaveBeenCalledWith({ password: "NewPassword123" });
      expect(signOut).toHaveBeenCalledTimes(1);
      expect(signOut).toHaveBeenCalledWith({ scope: "global" });
    });

    it("does not fail completed password reset if global sign-out returns an error", async () => {
      const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        const updateUser = vi.fn().mockResolvedValue({ error: null });
        const signOut = vi.fn().mockResolvedValue({ error: { message: "network blip" } });
        mockCreateServerSupabaseClient.mockResolvedValue({
          auth: {
            getUser: vi.fn().mockResolvedValue({ data: { user: { id: "u-1" } }, error: null }),
            updateUser,
            signOut,
          },
        });

        const res = await resetPasswordAction(
          undefined,
          makeFormData({ password: "NewPassword123", confirmPassword: "NewPassword123" })
        );
        expect(res.success).toBeTruthy();
        expect(signOut).toHaveBeenCalledWith({ scope: "global" });
      } finally {
        errSpy.mockRestore();
      }
    });

    it("does not call signOut when password update fails", async () => {
      const updateUser = vi.fn().mockResolvedValue({ error: { message: "weak password" } });
      const signOut = vi.fn();
      mockCreateServerSupabaseClient.mockResolvedValue({
        auth: {
          getUser: vi.fn().mockResolvedValue({ data: { user: { id: "u-1" } }, error: null }),
          updateUser,
          signOut,
        },
      });

      const res = await resetPasswordAction(
        undefined,
        makeFormData({ password: "NewPassword123", confirmPassword: "NewPassword123" })
      );
      expect(res.error).toBeTruthy();
      expect(signOut).not.toHaveBeenCalled();
    });
  });

  describe("changePasswordAction", () => {
    it("rejects unauthorized callers", async () => {
      mockRequireActiveInstructor.mockResolvedValue({
        ok: false,
        error: "غير مصرح لك. يرجى تسجيل الدخول.",
      });
      const res = await changePasswordAction(
        undefined,
        makeFormData({
          currentPassword: "OldPassword1",
          newPassword: "NewPassword123",
          confirmPassword: "NewPassword123",
        })
      );
      expect(res.error).toContain("غير مصرح");
    });

    it("verifies current password and handles reauthentication error", async () => {
      const signInWithPassword = vi
        .fn()
        .mockResolvedValueOnce({
          data: { user: null },
          error: { message: "Invalid login credentials" },
        })
        .mockResolvedValueOnce({
          data: { user: { id: "inst-1" } },
          error: null,
        });
      const updateUser = vi.fn().mockResolvedValue({
        error: { code: "reauthentication_needed", message: "reauthentication required" },
      });

      mockRequireActiveInstructor.mockResolvedValue({
        ok: true,
        context: {
          supabase: { auth: { signInWithPassword, updateUser } },
          userId: "inst-1",
          email: "inst@example.edu",
          name: "د. سارة",
          accountStatus: "active",
        },
      });

      const wrongCurrent = await changePasswordAction(
        undefined,
        makeFormData({
          currentPassword: "WrongPassword",
          newPassword: "NewPassword123",
          confirmPassword: "NewPassword123",
        })
      );
      expect(wrongCurrent.error).toContain("غير صحيحة");
      expect(updateUser).not.toHaveBeenCalled();

      const reauthRes = await changePasswordAction(
        undefined,
        makeFormData({
          currentPassword: "CorrectPassword",
          newPassword: "NewPassword123",
          confirmPassword: "NewPassword123",
        })
      );
      expect(reauthRes.error).toContain("إعادة تسجيل الدخول");
    });

    it("succeeds for active authenticated instructor with valid credentials", async () => {
      const signInWithPassword = vi.fn().mockResolvedValue({
        data: { user: { id: "inst-1" } },
        error: null,
      });
      const updateUser = vi.fn().mockResolvedValue({ error: null });

      mockRequireActiveInstructor.mockResolvedValue({
        ok: true,
        context: {
          supabase: { auth: { signInWithPassword, updateUser } },
          userId: "inst-1",
          email: "inst@example.edu",
          name: "د. سارة",
          accountStatus: "active",
        },
      });

      const res = await changePasswordAction(
        undefined,
        makeFormData({
          currentPassword: "OldPassword123",
          newPassword: "NewPassword456",
          confirmPassword: "NewPassword456",
        })
      );
      expect(res.success).toBeTruthy();
      expect(signInWithPassword).toHaveBeenCalledWith({
        email: "inst@example.edu",
        password: "OldPassword123",
      });
      expect(updateUser).toHaveBeenCalledWith({ password: "NewPassword456" });
    });
  });
});
