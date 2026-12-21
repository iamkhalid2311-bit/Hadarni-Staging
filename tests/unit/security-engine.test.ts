import { describe, expect, it } from "vitest";
import {
  BEHAVIORAL_THRESHOLDS,
  buildCredentialReference,
  classifySecurityEventRisk,
  sanitizeRecoveryCategory,
} from "@/lib/security-engine";

process.env.ATTENDANCE_HMAC_SECRET = "unit-test-hmac-secret-value";

describe("Security Engine Deterministic Risk Classification", () => {
  it("keeps single benign failures LOW and does not automatically accuse students", () => {
    const singleFail = classifySecurityEventRisk({
      eventType: "CREDENTIAL_AUTHENTICATION_FAILED",
      recentFailureCount: 1,
    });
    expect(singleFail.riskLevel).toBe("LOW");

    const twoFails = classifySecurityEventRisk({
      eventType: "CREDENTIAL_AUTHENTICATION_FAILED",
      recentFailureCount: 2,
    });
    expect(twoFails.riskLevel).toBe("LOW");

    const threeFails = classifySecurityEventRisk({
      eventType: "CREDENTIAL_AUTHENTICATION_FAILED",
      recentFailureCount: BEHAVIORAL_THRESHOLDS.AUTH_FAIL_ESCALATE_MEDIUM_COUNT,
    });
    expect(threeFails.riskLevel).toBe("MEDIUM");
  });

  it("classifies identity substitution, replay, sign-count anomaly, and session lock violations as HIGH", () => {
    expect(
      classifySecurityEventRisk({
        eventType: "CREDENTIAL_IDENTITY_MISMATCH",
        confirmedCrossStudentMismatch: true,
      }).riskLevel
    ).toBe("HIGH");

    expect(
      classifySecurityEventRisk({
        eventType: "MULTI_IDENTITY_ATTEMPT",
        distinctStudentsForCredential: 2,
      }).riskLevel
    ).toBe("HIGH");

    expect(
      classifySecurityEventRisk({
        eventType: "CHALLENGE_REPLAY_ATTEMPT",
      }).riskLevel
    ).toBe("HIGH");

    expect(
      classifySecurityEventRisk({
        eventType: "SESSION_LOCK_VIOLATION",
      }).riskLevel
    ).toBe("HIGH");

    expect(
      classifySecurityEventRisk({
        eventType: "CREDENTIAL_AUTHENTICATION_FAILED",
        signCountAnomaly: true,
      }).riskLevel
    ).toBe("HIGH");
  });

  it("escalates repeated recovery requests and rate-limit bursts deterministically", () => {
    expect(
      classifySecurityEventRisk({
        eventType: "RECOVERY_REQUESTED",
        recentRecoveryCount: 1,
      }).riskLevel
    ).toBe("LOW");

    expect(
      classifySecurityEventRisk({
        eventType: "RECOVERY_REQUESTED",
        recentRecoveryCount: 2,
      }).riskLevel
    ).toBe("MEDIUM");

    expect(
      classifySecurityEventRisk({
        eventType: "RATE_LIMIT_TRIGGERED",
        recentRateLimitCount: 1,
      }).riskLevel
    ).toBe("MEDIUM");

    expect(
      classifySecurityEventRisk({
        eventType: "RATE_LIMIT_TRIGGERED",
        recentRateLimitCount: 3,
      }).riskLevel
    ).toBe("HIGH");
  });

  it("derives non-reversible opaque credential references without leaking raw credential IDs", () => {
    const rawId = "super-sensitive-raw-credential-id-xyz-123456";
    const refA = buildCredentialReference(rawId);
    const refB = buildCredentialReference(rawId);
    expect(refA).toBe(refB);
    expect(refA.startsWith("cred_")).toBe(true);
    expect(refA).not.toContain("super-sensitive");
  });

  it("sanitizes recovery categories safely", () => {
    expect(sanitizeRecoveryCategory("browser_data_cleared")).toBe("browser_data_cleared");
    expect(sanitizeRecoveryCategory("passkey_deleted")).toBe("passkey_deleted");
    expect(sanitizeRecoveryCategory("phone_changed")).toBe("phone_changed");
    expect(sanitizeRecoveryCategory("synced_account_lost")).toBe("synced_account_lost");
    expect(sanitizeRecoveryCategory("arbitrary_sql")).toBeNull();
  });
});
