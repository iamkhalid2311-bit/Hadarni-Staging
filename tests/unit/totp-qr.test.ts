/**
 * Hadarni — Unit Tests for TOTP & Rotating QR Token Cryptography
 * Status: NOT RUN in sandbox (Node/npm/vitest absent locally).
 */

import { describe, expect, it, vi } from "vitest";
import { buildAttendanceQrUrl } from "@/lib/utils";
import {
  generateDeterministicOptions,
  generateQrToken,
  generateSecret,
  generateTOTP,
  getCurrentQrStep,
  getCurrentTimeStep,
  OTP_DIGITS,
  OTP_PERIOD,
  parseQrTokenStep,
  QR_GRACE_WINDOWS,
  QR_PERIOD,
  validateTOTPForChallenge,
  verifyQrToken,
} from "@/lib/totp";

describe("TOTP & Rotating QR Specification", () => {
  it("enforces approved cryptographic constants", () => {
    expect(OTP_PERIOD).toBe(20);
    expect(OTP_DIGITS).toBe(4);
    expect(QR_PERIOD).toBe(30);
    expect(QR_GRACE_WINDOWS).toBe(1);
  });

  it("generates deterministic 4-choice options without Math.random()", () => {
    const secret = generateSecret();
    const nowMs = 1_750_000_000_000;
    const step = getCurrentTimeStep(nowMs);
    const correctOtp = generateTOTP(secret, step);

    const optsA1 = generateDeterministicOptions(secret, step, "stu-a");
    const optsA2 = generateDeterministicOptions(secret, step, "stu-a");
    const optsB = generateDeterministicOptions(secret, step, "stu-b");

    expect(optsA1).toHaveLength(4);
    expect(new Set(optsA1).size).toBe(4);
    expect(optsA1).toContain(correctOtp);
    expect(optsA1).toEqual(optsA2);
    expect(optsB).toContain(correctOtp);
    expect(optsA1).not.toEqual(optsB);
  });

  it("validates TOTP within active challenge window and rejects stale steps", () => {
    const secret = generateSecret();
    const t0 = 1_750_000_000_000;
    const step0 = getCurrentTimeStep(t0);
    const otp0 = generateTOTP(secret, step0);

    expect(validateTOTPForChallenge(secret, otp0, step0, t0)).toBe(true);
    expect(validateTOTPForChallenge(secret, otp0, step0, t0 + OTP_PERIOD * 1000)).toBe(true);
    expect(
      validateTOTPForChallenge(secret, otp0, step0, t0 + OTP_PERIOD * 2 * 1000)
    ).toBe(false);
    expect(validateTOTPForChallenge(secret, "abcd", step0, t0)).toBe(false);
  });

  it("validates rotating 30s QR tokens with 1-window grace and rejects invalid/expired/cross-session", () => {
    const secret1 = generateSecret();
    const secret2 = generateSecret();
    const sessionA = "30000000-0000-4000-8000-000000000001";
    const sessionB = "30000000-0000-4000-8000-000000000002";
    const t0 = 1_750_000_010_000;

    const token = generateQrToken(secret1, sessionA, t0);
    expect(parseQrTokenStep(token)).toBe(getCurrentQrStep(t0));

    // Current window & +1 grace window pass
    expect(verifyQrToken(secret1, sessionA, token, t0)).toBe(true);
    expect(verifyQrToken(secret1, sessionA, token, t0 + QR_PERIOD * 1000)).toBe(true);

    // >= 2 windows later (expired) rejected
    expect(verifyQrToken(secret1, sessionA, token, t0 + QR_PERIOD * 2 * 1000)).toBe(
      false
    );

    // Future window rejected
    expect(verifyQrToken(secret1, sessionA, token, t0 - QR_PERIOD * 1000)).toBe(
      false
    );

    // Cross-session, wrong secret, tampered signature, invalid syntax all rejected
    expect(verifyQrToken(secret1, sessionB, token, t0)).toBe(false);
    expect(verifyQrToken(secret2, sessionA, token, t0)).toBe(false);
    expect(verifyQrToken(secret1, sessionA, `${token.split(".")[0]}.0000000000000000`, t0)).toBe(false);
    expect(verifyQrToken(secret1, sessionA, "invalid-token", t0)).toBe(false);
    expect(parseQrTokenStep("bad.token")).toBeNull();
  });

  it("builds public QR attendance URLs preferring NEXT_PUBLIC_APP_URL over ephemeral window origins", () => {
    const sessionId = "30000000-0000-4000-8000-000000000001";
    const token = "123456.abcdef0123456789";

    vi.stubEnv(
      "NEXT_PUBLIC_APP_URL",
      "https://hadarni-staging-git-feat-ph-22a923-iamkhalid2311-4510s-projects.vercel.app/"
    );
    expect(
      buildAttendanceQrUrl(
        sessionId,
        token,
        "https://hadarni-staging-ew3r7546s-iamkhalid2311-4510s-projects.vercel.app"
      )
    ).toBe(
      `https://hadarni-staging-git-feat-ph-22a923-iamkhalid2311-4510s-projects.vercel.app/attend/${sessionId}?qt=${encodeURIComponent(token)}`
    );

    vi.stubEnv("NEXT_PUBLIC_APP_URL", "");
    expect(buildAttendanceQrUrl(sessionId, token, "https://hadarni-staging.vercel.app")).toBe(
      `https://hadarni-staging.vercel.app/attend/${sessionId}?qt=${encodeURIComponent(token)}`
    );

    vi.unstubAllEnvs();
  });
});
