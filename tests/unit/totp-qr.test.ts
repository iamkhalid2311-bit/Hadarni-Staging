/**
 * Hadarni — Unit Tests for 30s TOTP, Bounded Challenge Grace, Rotating QR & Continuation Helpers
 */

import { describe, expect, it, vi } from "vitest";
import { buildAttendanceQrUrl } from "@/lib/utils";
import {
  buildContinuationCookieName,
  generateContinuationToken,
  hashContinuationToken,
} from "@/lib/security";
import {
  CHALLENGE_POST_BOUNDARY_GRACE_MS,
  CHALLENGE_TTL_MS,
  computeChallengeExpiryMs,
  generateDeterministicOptions,
  generateQrToken,
  generateSecret,
  generateTOTP,
  getCurrentQrStep,
  getCurrentTimeStep,
  getServerTimingMetadata,
  OTP_DIGITS,
  OTP_PERIOD,
  parseQrTokenStep,
  QR_GRACE_WINDOWS,
  QR_PERIOD,
  validateTOTPForChallenge,
  verifyQrToken,
  verifyQrTokenSignature,
} from "@/lib/totp";

process.env.ATTENDANCE_HMAC_SECRET = "unit-test-hmac-secret-64-chars-minimum";

describe("30s TOTP, Bounded Challenge Grace & Rotating QR Specification", () => {
  it("enforces approved 30s TOTP and bounded challenge constants", () => {
    expect(OTP_PERIOD).toBe(30);
    expect(OTP_DIGITS).toBe(4);
    expect(CHALLENGE_TTL_MS).toBe(45_000);
    expect(CHALLENGE_POST_BOUNDARY_GRACE_MS).toBe(15_000);
    expect(QR_PERIOD).toBe(30);
    expect(QR_GRACE_WINDOWS).toBe(1);
  });

  it("computes server-aligned timing boundaries and bounded challenge expirations", () => {
    const stepStart = 60_000_000 * 30_000; // exact 30s boundary
    const metaStart = getServerTimingMetadata(stepStart + 1_000);
    expect(metaStart.periodSeconds).toBe(30);
    expect(metaStart.stepEndsAtMs - metaStart.stepStartedAtMs).toBe(30_000);
    expect(metaStart.remainingSeconds).toBe(29);

    // Issued 1s into step -> min(1s + 45s = 46s, 30s + 15s = 45s) => expires 15s past boundary
    expect(computeChallengeExpiryMs(stepStart + 1_000)).toBe(stepStart + 45_000);

    // Issued 27s into step (3s left) -> min(27s + 45s = 72s, 30s + 15s = 45s) => 15s grace only
    expect(computeChallengeExpiryMs(stepStart + 27_000)).toBe(stepStart + 45_000);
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

  it("accepts ONLY exact challenge time_step within bounded 15s grace and rejects arbitrary ±1 steps", () => {
    const secret = generateSecret();
    const step0 = 58_333_340;
    const stepStartMs = step0 * OTP_PERIOD * 1000;
    const stepEndMs = (step0 + 1) * OTP_PERIOD * 1000;
    const issuedAtMs = stepStartMs + 20_000; // 10s left before boundary
    const expiresAtMs = computeChallengeExpiryMs(issuedAtMs); // stepEndMs + 15_000

    const otpStep0 = generateTOTP(secret, step0);
    const otpPrev = generateTOTP(secret, step0 - 1);
    const otpNext = generateTOTP(secret, step0 + 1);

    // Valid during issued step
    expect(validateTOTPForChallenge(secret, otpStep0, step0, stepStartMs + 25_000, expiresAtMs)).toBe(true);
    // Valid inside <= 15s bounded post-boundary grace ONLY for issued challenge step0
    expect(validateTOTPForChallenge(secret, otpStep0, step0, stepEndMs + 14_000, expiresAtMs)).toBe(true);
    // Rejected past 15s post-boundary grace / challenge expiration
    expect(validateTOTPForChallenge(secret, otpStep0, step0, stepEndMs + 15_001, expiresAtMs)).toBe(false);
    // Broad ±1 step codes NEVER accepted against step0 challenge
    if (otpNext !== otpStep0) {
      expect(validateTOTPForChallenge(secret, otpNext, step0, stepEndMs + 5_000, expiresAtMs)).toBe(false);
    }
    if (otpPrev !== otpStep0) {
      expect(validateTOTPForChallenge(secret, otpPrev, step0, stepStartMs + 5_000, expiresAtMs)).toBe(false);
    }
    expect(validateTOTPForChallenge(secret, "abcd", step0, stepStartMs + 5_000, expiresAtMs)).toBe(false);
  });

  it("validates rotating 30s QR tokens with 1-window grace and distinguishes expired authentic vs forged", () => {
    const secret1 = generateSecret();
    const secret2 = generateSecret();
    const sessionA = "30000000-0000-4000-8000-000000000001";
    const sessionB = "30000000-0000-4000-8000-000000000002";
    const t0 = 1_750_000_010_000;

    const token = generateQrToken(secret1, sessionA, t0);
    expect(parseQrTokenStep(token)).toBe(getCurrentQrStep(t0));

    expect(verifyQrToken(secret1, sessionA, token, t0)).toBe(true);
    expect(verifyQrToken(secret1, sessionA, token, t0 + QR_PERIOD * 1000)).toBe(true);

    // Expired authentic token fails verifyQrToken, yet verifyQrTokenSignature recognizes authentic origin
    expect(verifyQrToken(secret1, sessionA, token, t0 + QR_PERIOD * 2 * 1000)).toBe(false);
    expect(verifyQrTokenSignature(secret1, sessionA, token)).toBe(true);

    // Forged signature fails both verifyQrToken and verifyQrTokenSignature
    const forged = `${token.split(".")[0]}.0000000000000000`;
    expect(verifyQrToken(secret1, sessionA, forged, t0)).toBe(false);
    expect(verifyQrTokenSignature(secret1, sessionA, forged)).toBe(false);

    // Future / cross-session / wrong secret rejected
    expect(verifyQrToken(secret1, sessionA, token, t0 - QR_PERIOD * 1000)).toBe(false);
    expect(verifyQrToken(secret1, sessionB, token, t0)).toBe(false);
    expect(verifyQrToken(secret2, sessionA, token, t0)).toBe(false);
    expect(parseQrTokenStep("bad.token")).toBeNull();
  });

  it("isolates continuation cookie names per (sessionId, studentId) and hashes tokens fail-closed", () => {
    const s1 = "30000000-0000-4000-8000-000000000001";
    const s2 = "30000000-0000-4000-8000-000000000002";
    const stuA = "20000000-0000-4000-8000-000000000001";
    const stuB = "20000000-0000-4000-8000-000000000002";

    expect(buildContinuationCookieName(s1, stuA)).not.toBe(
      buildContinuationCookieName(s1, stuB)
    );
    expect(buildContinuationCookieName(s1, stuA)).not.toBe(
      buildContinuationCookieName(s2, stuA)
    );

    const { rawToken, tokenHash } = generateContinuationToken();
    expect(hashContinuationToken(rawToken)).toBe(tokenHash);
    expect(hashContinuationToken("too-short")).toBeNull();
    expect(hashContinuationToken("invalid!token$chars")).toBeNull();
  });

  it("builds public QR attendance URLs preferring canonical NEXT_PUBLIC_APP_URL and rejects insecure origins", () => {
    const sessionId = "30000000-0000-4000-8000-000000000001";
    const token = "123456.abcdef0123456789";

    vi.stubEnv(
      "NEXT_PUBLIC_APP_URL",
      "https://hadarni-staging-preview.vercel.app/"
    );
    expect(
      buildAttendanceQrUrl(
        sessionId,
        token,
        "https://hadarni-staging-ew3r7546s-iamkhalid2311-4510s-projects.vercel.app"
      )
    ).toBe(
      `https://hadarni-staging-preview.vercel.app/attend/${sessionId}?qt=${encodeURIComponent(token)}`
    );

    // Rejects insecure non-local HTTP NEXT_PUBLIC_APP_URL rather than falling back
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "http://hadarni-staging-preview.vercel.app");
    expect(() =>
      buildAttendanceQrUrl(sessionId, token, "https://hadarni-staging-preview.vercel.app")
    ).toThrow("INVALID_NEXT_PUBLIC_APP_URL");

    vi.stubEnv("NEXT_PUBLIC_APP_URL", "");
    expect(buildAttendanceQrUrl(sessionId, token, "https://hadarni-staging.vercel.app")).toBe(
      `https://hadarni-staging.vercel.app/attend/${sessionId}?qt=${encodeURIComponent(token)}`
    );

    // Allows localhost http in local development, rejects non-local http fallback
    expect(buildAttendanceQrUrl(sessionId, token, "http://localhost:3000")).toBe(
      `http://localhost:3000/attend/${sessionId}?qt=${encodeURIComponent(token)}`
    );
    expect(() => buildAttendanceQrUrl(sessionId, token, "http://evil.example")).toThrow(
      "INVALID_QR_RUNTIME_ORIGIN"
    );

    vi.unstubAllEnvs();
  });
});
