import crypto from "node:crypto";
import * as OTPAuth from "otpauth";

// Attendance Engine Reference Specification:
// SHA-1 | 4 digits | 30s TOTP period | 4 options (1 correct + 3 decoys)
// 45s max challenge TTL (with <=15s post-boundary grace strictly bound to issued challenge)
// One-time consumption | 30s QR rotation
export const OTP_PERIOD = 30;
export const OTP_DIGITS = 4;
export const CHALLENGE_TTL_MS = 45 * 1000;
export const CHALLENGE_POST_BOUNDARY_GRACE_MS = 15 * 1000;
export const QR_PERIOD = 30;
export const QR_GRACE_WINDOWS = 1; // Accepts current + 1 immediately prior 30s window (<=60s transition grace)

export interface ServerTimingMetadata {
  serverNowMs: number;
  step: number;
  periodSeconds: number;
  stepStartedAtMs: number;
  stepEndsAtMs: number;
  remainingSeconds: number;
}

function ensureServer() {
  if (typeof window !== "undefined") {
    throw new Error("TOTP and QR token utilities must only execute on the server.");
  }
}

function buildTotp(secret: string) {
  return new OTPAuth.TOTP({
    issuer: "Hadarni",
    label: "Attendance",
    algorithm: "SHA1",
    digits: OTP_DIGITS,
    period: OTP_PERIOD,
    secret: OTPAuth.Secret.fromBase32(secret),
  });
}

export function generateSecret(): string {
  ensureServer();
  const secret = new OTPAuth.Secret({ size: 20 });
  return secret.base32;
}

export function getCurrentTimeStep(nowMs: number = Date.now()): number {
  return Math.floor(nowMs / (OTP_PERIOD * 1000));
}

export function getRemainingSecondsInStep(nowMs: number = Date.now()): number {
  const periodMs = OTP_PERIOD * 1000;
  const elapsedMs = nowMs % periodMs;
  return Math.max(1, Math.ceil((periodMs - elapsedMs) / 1000));
}

export function getServerTimingMetadata(nowMs: number = Date.now()): ServerTimingMetadata {
  const step = getCurrentTimeStep(nowMs);
  const periodMs = OTP_PERIOD * 1000;
  const stepStartedAtMs = step * periodMs;
  const stepEndsAtMs = (step + 1) * periodMs;
  return {
    serverNowMs: nowMs,
    step,
    periodSeconds: OTP_PERIOD,
    stepStartedAtMs,
    stepEndsAtMs,
    remainingSeconds: getRemainingSecondsInStep(nowMs),
  };
}

/**
 * Computes bounded expiration timestamp for a challenge issued at `issuedAtMs`:
 * at most CHALLENGE_TTL_MS (45s) total lifetime and at most
 * CHALLENGE_POST_BOUNDARY_GRACE_MS (15s) beyond the issued step boundary.
 */
export function computeChallengeExpiryMs(issuedAtMs: number = Date.now()): number {
  const step = getCurrentTimeStep(issuedAtMs);
  const stepEndMs = (step + 1) * OTP_PERIOD * 1000;
  return Math.min(
    issuedAtMs + CHALLENGE_TTL_MS,
    stepEndMs + CHALLENGE_POST_BOUNDARY_GRACE_MS
  );
}

export function generateTOTP(secret: string, timeStep?: number): string {
  ensureServer();
  const totp = buildTotp(secret);
  if (typeof timeStep === "number") {
    return totp.generate({ timestamp: timeStep * OTP_PERIOD * 1000 });
  }
  return totp.generate();
}

/**
 * Generates deterministic 4-option choices (1 correct + 3 decoys) using HMAC-SHA256
 * and Fisher-Yates shuffle keyed by (secret, timeStep, studentId).
 * Never uses Math.random().
 */
export function generateDeterministicOptions(
  secret: string,
  timeStep: number,
  studentId: string,
  fakeCount: number = 3
): string[] {
  ensureServer();
  const correctOTP = generateTOTP(secret, timeStep);
  const fakes = new Set<string>();

  let counter = 0;
  while (fakes.size < fakeCount) {
    const digest = crypto
      .createHmac("sha256", secret)
      .update(`fake:${timeStep}:${studentId}:${counter}`)
      .digest();
    const num = digest.readUInt32BE(0) % 10000;
    const candidate = num.toString().padStart(OTP_DIGITS, "0");
    if (candidate !== correctOTP) {
      fakes.add(candidate);
    }
    counter += 1;
  }

  const options = [correctOTP, ...Array.from(fakes)];

  const seedDigest = crypto
    .createHmac("sha256", secret)
    .update(`order:${timeStep}:${studentId}`)
    .digest();

  for (let i = options.length - 1; i > 0; i--) {
    const offset = (i * 4) % (seedDigest.length - 3);
    const j = seedDigest.readUInt32BE(offset) % (i + 1);
    const tmp = options[i];
    options[i] = options[j];
    options[j] = tmp;
  }

  return options;
}

/**
 * Validates submitted OTP strictly against the exact challenge's originally
 * issued `challengeTimeStep`, bounded to at most CHALLENGE_POST_BOUNDARY_GRACE_MS (15s)
 * after that step's end and never beyond explicit `challengeExpiresAtMs`.
 * Never accepts arbitrary ±1 unissued steps.
 */
export function validateTOTPForChallenge(
  secret: string,
  token: string,
  challengeTimeStep: number,
  nowMs: number = Date.now(),
  challengeExpiresAtMs?: number
): boolean {
  ensureServer();
  if (!/^\d{4}$/.test(token)) return false;
  if (!Number.isSafeInteger(challengeTimeStep) || challengeTimeStep < 0) return false;

  const periodMs = OTP_PERIOD * 1000;
  const stepStartMs = challengeTimeStep * periodMs;
  const stepEndMs = (challengeTimeStep + 1) * periodMs;
  const maxAllowedMs = stepEndMs + CHALLENGE_POST_BOUNDARY_GRACE_MS;

  if (nowMs < stepStartMs || nowMs > maxAllowedMs) {
    return false;
  }
  if (typeof challengeExpiresAtMs === "number" && nowMs > challengeExpiresAtMs) {
    return false;
  }

  const expectedForChallenge = generateTOTP(secret, challengeTimeStep);
  const a = Buffer.from(token, "utf8");
  const b = Buffer.from(expectedForChallenge, "utf8");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function getCurrentQrStep(nowMs: number = Date.now()): number {
  return Math.floor(nowMs / (QR_PERIOD * 1000));
}

export function generateQrToken(
  secret: string,
  sessionId: string,
  nowMs: number = Date.now()
): string {
  ensureServer();
  const qrStep = getCurrentQrStep(nowMs);
  const sig = crypto
    .createHmac("sha256", secret)
    .update(`qr:${sessionId}:${qrStep}`)
    .digest("hex")
    .slice(0, 16);
  return `${qrStep}.${sig}`;
}

export function parseQrTokenStep(token: string): number | null {
  if (typeof token !== "string") return null;
  const trimmed = token.trim();
  const dotIdx = trimmed.indexOf(".");
  if (dotIdx <= 0) return null;

  const stepStr = trimmed.slice(0, dotIdx);
  const sig = trimmed.slice(dotIdx + 1);
  if (!/^\d{1,12}$/.test(stepStr) || !/^[0-9a-f]{16}$/i.test(sig)) {
    return null;
  }

  const parsed = Number(stepStr);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

/**
 * Checks only the cryptographic HMAC signature of a QR token for a given session,
 * independent of time-window expiry (used solely to distinguish authentic expired
 * URL tokens from tampered/forged QR tokens during continuation checks).
 */
export function verifyQrTokenSignature(
  secret: string,
  sessionId: string,
  token: string
): boolean {
  ensureServer();
  const tokenStep = parseQrTokenStep(token);
  if (tokenStep === null) return false;

  const trimmed = token.trim();
  const sig = trimmed.slice(trimmed.indexOf(".") + 1);
  const expectedSig = crypto
    .createHmac("sha256", secret)
    .update(`qr:${sessionId}:${tokenStep}`)
    .digest("hex")
    .slice(0, 16);

  const a = Buffer.from(sig.toLowerCase(), "utf8");
  const b = Buffer.from(expectedSig.toLowerCase(), "utf8");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function verifyQrToken(
  secret: string,
  sessionId: string,
  token: string,
  nowMs: number = Date.now()
): boolean {
  ensureServer();
  const tokenStep = parseQrTokenStep(token);
  if (tokenStep === null) return false;

  const currentStep = getCurrentQrStep(nowMs);
  if (currentStep < tokenStep || currentStep - tokenStep > QR_GRACE_WINDOWS) {
    return false;
  }

  return verifyQrTokenSignature(secret, sessionId, token);
}
