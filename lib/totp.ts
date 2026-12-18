import crypto from "node:crypto";
import * as OTPAuth from "otpauth";

// Attendance Engine Reference Specification:
// SHA-1 | 4 digits | 20s TOTP period | 4 options (1 correct + 3 decoys)
// 40s challenge TTL | One-time consumption | 30s QR rotation
export const OTP_PERIOD = 20;
export const OTP_DIGITS = 4;
export const QR_PERIOD = 30;
export const QR_GRACE_WINDOWS = 1; // Accepts current + 1 immediately prior 30s window (<=60s transition grace)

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

export function validateTOTPForChallenge(
  secret: string,
  token: string,
  challengeTimeStep: number,
  nowMs: number = Date.now()
): boolean {
  ensureServer();
  if (!/^\d{4}$/.test(token)) return false;

  const currentStep = getCurrentTimeStep(nowMs);
  if (currentStep < challengeTimeStep || currentStep - challengeTimeStep > 1) {
    return false;
  }

  const expectedForChallenge = generateTOTP(secret, challengeTimeStep);
  const a = Buffer.from(token, "utf8");
  const b = Buffer.from(expectedForChallenge, "utf8");
  if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
    return true;
  }

  if (currentStep !== challengeTimeStep) {
    const expectedForCurrent = generateTOTP(secret, currentStep);
    const c = Buffer.from(expectedForCurrent, "utf8");
    if (a.length === c.length && crypto.timingSafeEqual(a, c)) {
      return true;
    }
  }

  return false;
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

export function verifyQrToken(
  secret: string,
  sessionId: string,
  token: string,
  nowMs: number = Date.now()
): boolean {
  ensureServer();
  const tokenStep = parseQrTokenStep(token);
  if (tokenStep === null) return false;

  const trimmed = token.trim();
  const sig = trimmed.slice(trimmed.indexOf(".") + 1);

  const currentStep = getCurrentQrStep(nowMs);
  if (currentStep < tokenStep || currentStep - tokenStep > QR_GRACE_WINDOWS) {
    return false;
  }

  const expectedSig = crypto
    .createHmac("sha256", secret)
    .update(`qr:${sessionId}:${tokenStep}`)
    .digest("hex")
    .slice(0, 16);

  const a = Buffer.from(sig.toLowerCase(), "utf8");
  const b = Buffer.from(expectedSig.toLowerCase(), "utf8");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
