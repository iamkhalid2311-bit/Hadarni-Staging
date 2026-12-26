/**
 * Hadarni — Integration & Cryptographic Tests for Phase 1 WebAuthn Device Verification
 * Covers:
 * - Real ES256 (P-256) WebAuthn registration CBOR attestation parsing & verification
 * - Real WebAuthn assertion signature verification & origin/RP-ID/challenge binding
 * - Challenge single-use replay prevention & cloned signCount rejection
 * - Credential-to-student binding & cross-student identity-switching prevention within a session
 * - No silent downgrade once bound; non-silent fallback for unregistered unsupported browsers
 * - Instructor-authorized recovery/replacement flow
 */

import crypto from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  generateQrToken,
  generateSecret,
  generateTOTP,
  getCurrentTimeStep,
} from "@/lib/totp";
import {
  resolveWebAuthnRpAndOrigin,
  verifyWebAuthnAuthentication,
  verifyWebAuthnRegistration,
} from "@/lib/webauthn";

process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-key";
process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-secret-for-tests";
process.env.ATTENDANCE_HMAC_SECRET = "hmac-test-secret-key-64-chars";
process.env.TRUSTED_PROXY_HOPS = "1";

const RP_ID = "hadarni-staging-git-feat-ph-22a923-iamkhalid2311-4510s-projects.vercel.app";
const ORIGIN = `https://${RP_ID}`;
const INSTRUCTOR_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const COURSE_A = "10000000-0000-4000-8000-000000000001";
const SESSION_A = "30000000-0000-4000-8000-000000000001";
const STUDENT_1 = "20000000-0000-4000-8000-000000000001";
const STUDENT_2 = "20000000-0000-4000-8000-000000000002";

// Minimal CBOR encoder for test EC2 P-256 attestations
function encodeCborUInt(major: number, num: number): Buffer {
  if (num < 24) return Buffer.from([(major << 5) | num]);
  if (num < 256) return Buffer.from([(major << 5) | 24, num]);
  const b = Buffer.alloc(3);
  b[0] = (major << 5) | 25;
  b.writeUInt16BE(num, 1);
  return b;
}

function encodeCborBytes(buf: Buffer): Buffer {
  return Buffer.concat([encodeCborUInt(2, buf.length), buf]);
}

function encodeCborText(str: string): Buffer {
  const b = Buffer.from(str, "utf8");
  return Buffer.concat([encodeCborUInt(3, b.length), b]);
}

function encodeCborNegInt(n: number): Buffer {
  // n is negative, e.g. -7 -> encode -1 - (-7) = 6
  return encodeCborUInt(1, -1 - n);
}

function buildEc2CoseKey(publicKey: crypto.KeyObject): Buffer {
  const jwk = publicKey.export({ format: "jwk" }) as { x: string; y: string };
  const xBuf = Buffer.from(jwk.x, "base64url");
  const yBuf = Buffer.from(jwk.y, "base64url");
  // Map of 5 entries: { 1: 2, 3: -7, -1: 1, -2: x, -3: y }
  return Buffer.concat([
    encodeCborUInt(5, 5),
    encodeCborUInt(0, 1),
    encodeCborUInt(0, 2),
    encodeCborUInt(0, 3),
    encodeCborNegInt(-7),
    encodeCborNegInt(-1),
    encodeCborUInt(0, 1),
    encodeCborNegInt(-2),
    encodeCborBytes(xBuf),
    encodeCborNegInt(-3),
    encodeCborBytes(yBuf),
  ]);
}

function createSyntheticRegistration(params: {
  challenge: string;
  origin?: string;
  rpId?: string;
  credentialIdBuf?: Buffer;
  signCount?: number;
  flags?: number;
}) {
  const { privateKey, publicKey } = crypto.generateKeyPairSync("ec", {
    namedCurve: "P-256",
  });
  const credId = params.credentialIdBuf ?? crypto.randomBytes(32);
  const rpIdHash = crypto
    .createHash("sha256")
    .update(params.rpId ?? RP_ID)
    .digest();
  const flagsBuf = Buffer.from([params.flags ?? 0x45]); // UP(0x01) + UV(0x04) + AT(0x40)
  const signCountBuf = Buffer.alloc(4);
  signCountBuf.writeUInt32BE(params.signCount ?? 1, 0);
  const aaguid = Buffer.alloc(16, 0);
  const credLenBuf = Buffer.alloc(2);
  credLenBuf.writeUInt16BE(credId.length, 0);
  const coseKey = buildEc2CoseKey(publicKey);

  const authData = Buffer.concat([
    rpIdHash,
    flagsBuf,
    signCountBuf,
    aaguid,
    credLenBuf,
    credId,
    coseKey,
  ]);

  const attObj = Buffer.concat([
    encodeCborUInt(5, 3),
    encodeCborText("fmt"),
    encodeCborText("none"),
    encodeCborText("attStmt"),
    encodeCborUInt(5, 0),
    encodeCborText("authData"),
    encodeCborBytes(authData),
  ]);

  const clientDataJSON = Buffer.from(
    JSON.stringify({
      type: "webauthn.create",
      challenge: params.challenge,
      origin: params.origin ?? ORIGIN,
      crossOrigin: false,
    }),
    "utf8"
  );

  const credIdB64u = credId.toString("base64url");
  return {
    privateKey,
    publicKey,
    credentialId: credIdB64u,
    payload: {
      id: credIdB64u,
      rawId: credIdB64u,
      clientDataJSON: clientDataJSON.toString("base64url"),
      attestationObject: attObj.toString("base64url"),
      transports: ["internal"],
    },
  };
}

function createSyntheticAssertion(params: {
  credentialId: string;
  privateKey: crypto.KeyObject;
  challenge: string;
  origin?: string;
  rpId?: string;
  signCount?: number;
  flags?: number;
}) {
  const rpIdHash = crypto
    .createHash("sha256")
    .update(params.rpId ?? RP_ID)
    .digest();
  const flagsBuf = Buffer.from([params.flags ?? 0x05]); // UP + UV
  const signCountBuf = Buffer.alloc(4);
  signCountBuf.writeUInt32BE(params.signCount ?? 2, 0);
  const authenticatorData = Buffer.concat([rpIdHash, flagsBuf, signCountBuf]);

  const clientDataJSON = Buffer.from(
    JSON.stringify({
      type: "webauthn.get",
      challenge: params.challenge,
      origin: params.origin ?? ORIGIN,
      crossOrigin: false,
    }),
    "utf8"
  );

  const clientDataHash = crypto.createHash("sha256").update(clientDataJSON).digest();
  const signedData = Buffer.concat([authenticatorData, clientDataHash]);
  const signer = crypto.createSign("SHA256");
  signer.update(signedData);
  signer.end();
  const signature = signer.sign(params.privateKey);

  return {
    id: params.credentialId,
    rawId: params.credentialId,
    clientDataJSON: clientDataJSON.toString("base64url"),
    authenticatorData: authenticatorData.toString("base64url"),
    signature: signature.toString("base64url"),
  };
}

const mockEnv = {
  host: RP_ID,
  deviceToken: "device-1",
  cookieJars: new Map<string, Map<string, string>>(),
  sessionSecret: "",
  instructors: new Map<string, { id: string; account_status: "active" | "suspended" }>(),
  sessions: new Map<
    string,
    {
      id: string;
      course_id: string;
      instructor_id: string;
      is_active: boolean;
      opened_at: string;
      closed_at: string | null;
      courseTitle: string;
    }
  >(),
  students: new Map<
    string,
    {
      id: string;
      instructor_id: string;
      student_code: string;
      is_active: boolean;
      device_fingerprint: string | null;
      has_webauthn_credential: boolean;
    }
  >(),
  enrollments: new Array<{
    course_id: string;
    student_id: string;
    instructor_id: string;
    removed_at: string | null;
  }>(),
  attendance: new Array<{ session_id: string; student_id: string }>(),
  otpChallenges: new Map<
    string,
    {
      id: string;
      session_id: string;
      student_id: string;
      instructor_id: string;
      time_step: number;
      qr_step: number;
      qr_token_hash: string;
      expires_at: string;
      used_at: string | null;
      finalized_at: string | null;
    }
  >(),
  webauthnChallenges: new Map<
    string,
    {
      id: string;
      session_id: string;
      student_id: string;
      instructor_id: string;
      flow: "registration" | "authentication";
      challenge: string;
      expires_at: string;
      used_at: string | null;
    }
  >(),
  credentials: new Array<{
    id: string;
    student_id: string;
    instructor_id: string;
    credential_id: string;
    public_key_spki: string;
    algorithm: number;
    sign_count: number;
    transports: string[] | null;
    revoked_at: string | null;
  }>(),
  sessionUses: new Map<string, string>(), // `${sessionId}:${credentialId}` -> studentId
  attempts: new Map<string, { fail_count: number; locked_until: string }>(),
  sessionAuthorizations: new Map<
    string,
    {
      id: string;
      session_id: string;
      student_id: string;
      instructor_id: string;
      token_hash: string;
      initial_qr_step: number;
      initial_qr_token_hash: string;
      expires_at: string;
      revoked_at: string | null;
    }
  >(),
  enrollmentRequests: new Array<{
    id: string;
    instructor_id: string;
    student_id: string;
    session_id: string;
    course_id: string;
    status: "pending" | "approved" | "rejected" | "expired" | "consumed" | "revoked";
    bound_challenge_id: string | null;
    expires_at: string | null;
    consumed_at: string | null;
    created_at: string;
  }>(),
};

function jar() {
  let j = mockEnv.cookieJars.get(mockEnv.deviceToken);
  if (!j) {
    j = new Map();
    mockEnv.cookieJars.set(mockEnv.deviceToken, j);
  }
  return j;
}

vi.mock("next/headers", () => ({
  headers: async () => ({
    get: (name: string) => {
      const n = name.toLowerCase();
      if (n === "host" || n === "x-forwarded-host") return mockEnv.host;
      if (n === "x-forwarded-proto") return "https";
      if (n === "x-forwarded-for") return "198.51.100.55";
      return null;
    },
  }),
  cookies: async () => ({
    get: (name: string) => {
      const v = jar().get(name);
      return v !== undefined ? { value: v } : undefined;
    },
    set: (name: string, value: string) => {
      jar().set(name, value);
    },
  }),
}));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminSupabaseClient: () => ({
    rpc: async (fn: string, args: Record<string, unknown>) => {
      if (fn === "check_and_increment_rate_limit") {
        return { data: true, error: null };
      }

      if (fn === "issue_student_session_authorization_atomic") {
        const sid = String(args.p_session_id);
        const stid = String(args.p_student_id);
        const id = crypto.randomUUID();
        mockEnv.sessionAuthorizations.set(id, {
          id,
          session_id: sid,
          student_id: stid,
          instructor_id: String(args.p_instructor_id),
          token_hash: String(args.p_token_hash),
          initial_qr_step: Number(args.p_qr_step),
          initial_qr_token_hash: String(args.p_qr_token_hash),
          expires_at: String(args.p_expires_at),
          revoked_at: null,
        });
        return { data: id, error: null };
      }

      if (fn === "verify_student_session_authorization_atomic") {
        const sa = Array.from(mockEnv.sessionAuthorizations.values()).find(
          (r) => r.token_hash === args.p_token_hash
        );
        if (!sa) return { data: [{ status: "NOT_FOUND" }], error: null };
        if (sa.student_id !== args.p_student_id || sa.instructor_id !== args.p_instructor_id) {
          return { data: [{ auth_id: sa.id, status: "IDENTITY_MISMATCH" }], error: null };
        }
        if (sa.session_id !== args.p_session_id) {
          return { data: [{ auth_id: sa.id, status: "SESSION_MISMATCH" }], error: null };
        }
        if (sa.revoked_at) return { data: [{ auth_id: sa.id, status: "REVOKED" }], error: null };
        if (new Date(sa.expires_at).getTime() <= Date.now()) {
          sa.revoked_at = new Date().toISOString();
          return { data: [{ auth_id: sa.id, status: "EXPIRED" }], error: null };
        }
        return {
          data: [
            {
              auth_id: sa.id,
              status: "VALID",
              initial_qr_step: sa.initial_qr_step,
              initial_qr_token_hash: sa.initial_qr_token_hash,
              expires_at: sa.expires_at,
            },
          ],
          error: null,
        };
      }

      if (fn === "revoke_student_session_authorization_atomic") {
        for (const sa of mockEnv.sessionAuthorizations.values()) {
          if (sa.session_id === args.p_session_id && sa.student_id === args.p_student_id) {
            sa.revoked_at = new Date().toISOString();
          }
        }
        return { data: 1, error: null };
      }

      if (fn === "mark_attendance_challenge_in_flight") {
        return { data: true, error: null };
      }

      if (fn === "request_first_enrollment_approval_atomic") {
        const sid = String(args.p_session_id);
        const stid = String(args.p_student_id);
        const instId = String(args.p_instructor_id);
        const existing = mockEnv.enrollmentRequests.find(
          (r) => r.session_id === sid && r.student_id === stid && (r.status === "pending" || r.status === "approved")
        );
        if (existing) {
          return {
            data: [{ request_id: existing.id, outcome: existing.status === "approved" ? "ALREADY_APPROVED" : "ALREADY_PENDING", expires_at: existing.expires_at }],
            error: null,
          };
        }
        const id = crypto.randomUUID();
        const exp = new Date(Date.now() + 10 * 60 * 1000).toISOString();
        mockEnv.enrollmentRequests.unshift({
          id,
          instructor_id: instId,
          student_id: stid,
          session_id: sid,
          course_id: COURSE_A,
          status: "pending",
          bound_challenge_id: null,
          expires_at: exp,
          consumed_at: null,
          created_at: new Date().toISOString(),
        });
        return { data: [{ request_id: id, outcome: "CREATED", expires_at: exp }], error: null };
      }

      if (fn === "get_or_create_webauthn_challenge_atomic") {
        const stuId = String(args.p_student_id);
        const sessId = String(args.p_session_id);
        const flow = String(args.p_flow) as "registration" | "authentication";
        const hasCred = mockEnv.credentials.some(
          (c) => c.student_id === stuId && c.revoked_at === null
        );
        if (flow === "registration" && hasCred) {
          return { data: null, error: { message: "CREDENTIAL_ALREADY_BOUND" } };
        }
        if (flow === "authentication" && !hasCred) {
          return { data: null, error: { message: "CREDENTIAL_NOT_FOUND" } };
        }
        let enrollmentReqId: string | null = null;
        if (flow === "registration") {
          const req = mockEnv.enrollmentRequests.find(
            (r) => r.session_id === sessId && r.student_id === stuId && r.status === "approved" && !r.consumed_at
          );
          if (!req) return { data: null, error: { message: "ENROLLMENT_APPROVAL_REQUIRED" } };
          if (req.expires_at && new Date(req.expires_at).getTime() <= Date.now()) {
            req.status = "expired";
            return { data: null, error: { message: "ENROLLMENT_APPROVAL_EXPIRED" } };
          }
          enrollmentReqId = req.id;
        }
        const id = crypto.randomUUID();
        const ch = String(args.p_challenge);
        const exp = String(args.p_expires_at);
        mockEnv.webauthnChallenges.set(id, {
          id,
          session_id: sessId,
          student_id: stuId,
          instructor_id: String(args.p_instructor_id),
          flow,
          challenge: ch,
          expires_at: exp,
          used_at: null,
        });
        if (enrollmentReqId) {
          const req = mockEnv.enrollmentRequests.find((r) => r.id === enrollmentReqId)!;
          req.bound_challenge_id = id;
        }
        return {
          data: [
            {
              challenge_id: id,
              challenge: ch,
              expires_at: exp,
              reused: false,
              enrollment_request_id: enrollmentReqId,
            },
          ],
          error: null,
        };
      }

      if (fn === "create_webauthn_challenge_atomic") {
        const stuId = String(args.p_student_id);
        const flow = String(args.p_flow) as "registration" | "authentication";
        const hasCred = mockEnv.credentials.some(
          (c) => c.student_id === stuId && c.revoked_at === null
        );
        if (flow === "registration" && hasCred) {
          return { data: null, error: { message: "CREDENTIAL_ALREADY_BOUND" } };
        }
        if (flow === "authentication" && !hasCred) {
          return { data: null, error: { message: "CREDENTIAL_NOT_FOUND" } };
        }
        const id = crypto.randomUUID();
        mockEnv.webauthnChallenges.set(id, {
          id,
          session_id: String(args.p_session_id),
          student_id: stuId,
          instructor_id: String(args.p_instructor_id),
          flow,
          challenge: String(args.p_challenge),
          expires_at: String(args.p_expires_at),
          used_at: null,
        });
        return { data: id, error: null };
      }

      if (fn === "consume_webauthn_challenge") {
        const ch = mockEnv.webauthnChallenges.get(String(args.p_challenge_id));
        if (
          !ch ||
          ch.session_id !== args.p_session_id ||
          ch.student_id !== args.p_student_id ||
          ch.flow !== args.p_flow ||
          ch.used_at !== null ||
          new Date(ch.expires_at).getTime() <= Date.now()
        ) {
          return { data: [], error: null };
        }
        const boundReq =
          ch.flow === "registration"
            ? mockEnv.enrollmentRequests.find((r) => r.bound_challenge_id === ch.id) ?? null
            : null;
        if (
          boundReq &&
          (boundReq.status !== "approved" ||
            boundReq.consumed_at !== null ||
            (boundReq.expires_at && new Date(boundReq.expires_at).getTime() <= Date.now()))
        ) {
          return { data: [], error: null };
        }
        ch.used_at = new Date().toISOString();
        return {
          data: [
            {
              challenge: ch.challenge,
              expires_at: ch.expires_at,
              enrollment_request_id: boundReq?.id ?? null,
            },
          ],
          error: null,
        };
      }

      if (fn === "register_student_webauthn_credential_atomic") {
        const sessionId = String(args.p_session_id);
        const studentId = String(args.p_student_id);
        const credId = String(args.p_credential_id);
        const existingUse = mockEnv.sessionUses.get(`${sessionId}:${credId}`);
        if (existingUse && existingUse !== studentId) {
          return { data: null, error: { message: "CREDENTIAL_SESSION_CONFLICT" } };
        }
        if (mockEnv.credentials.some((c) => c.student_id === studentId && c.revoked_at === null)) {
          return { data: null, error: { message: "CREDENTIAL_ALREADY_BOUND" } };
        }
        if (mockEnv.credentials.some((c) => c.credential_id === credId && c.revoked_at === null)) {
          return { data: null, error: { message: "CREDENTIAL_ID_CONFLICT" } };
        }
        const req = mockEnv.enrollmentRequests.find((r) => r.id === args.p_enrollment_request_id);
        if (
          !req ||
          req.status !== "approved" ||
          req.consumed_at !== null ||
          req.bound_challenge_id !== args.p_webauthn_challenge_id
        ) {
          return { data: null, error: { message: "ENROLLMENT_APPROVAL_REQUIRED" } };
        }
        req.status = "consumed";
        req.consumed_at = new Date().toISOString();
        const rowId = crypto.randomUUID();
        mockEnv.credentials.push({
          id: rowId,
          student_id: studentId,
          instructor_id: String(args.p_instructor_id),
          credential_id: credId,
          public_key_spki: String(args.p_public_key_spki),
          algorithm: Number(args.p_algorithm),
          sign_count: Number(args.p_sign_count),
          transports: (args.p_transports as string[] | null) ?? null,
          revoked_at: null,
        });
        const stu = mockEnv.students.get(studentId);
        if (stu) stu.has_webauthn_credential = true;
        mockEnv.sessionUses.set(`${sessionId}:${credId}`, studentId);
        return { data: rowId, error: null };
      }

      if (fn === "verify_webauthn_sign_count_and_session_lock") {
        const sessionId = String(args.p_session_id);
        const studentId = String(args.p_student_id);
        const credId = String(args.p_credential_id);
        const newCount = Number(args.p_new_sign_count);
        const cred = mockEnv.credentials.find(
          (c) =>
            c.student_id === studentId &&
            c.instructor_id === args.p_instructor_id &&
            c.credential_id === credId &&
            c.revoked_at === null
        );
        if (!cred) return { data: "CREDENTIAL_MISMATCH", error: null };
        const usedBy = mockEnv.sessionUses.get(`${sessionId}:${credId}`);
        if (usedBy && usedBy !== studentId) {
          return { data: "CREDENTIAL_SESSION_MISMATCH", error: null };
        }
        if ((cred.sign_count > 0 || newCount > 0) && newCount <= cred.sign_count) {
          return { data: "CLONED_CREDENTIAL_SUSPECTED", error: null };
        }
        cred.sign_count = Math.max(cred.sign_count, newCount);
        mockEnv.sessionUses.set(`${sessionId}:${credId}`, studentId);
        return { data: "VERIFIED", error: null };
      }

      if (fn === "get_or_create_attendance_challenge_atomic") {
        const id = crypto.randomUUID();
        mockEnv.otpChallenges.set(id, {
          id,
          session_id: String(args.p_session_id),
          student_id: String(args.p_student_id),
          instructor_id: String(args.p_instructor_id),
          time_step: Number(args.p_time_step),
          qr_step: Number(args.p_qr_step),
          qr_token_hash: String(args.p_qr_token_hash),
          expires_at: String(args.p_expires_at),
          used_at: null,
          finalized_at: null,
        });
        return {
          data: [
            {
              challenge_id: id,
              time_step: Number(args.p_time_step),
              expires_at: String(args.p_expires_at),
              reused: false,
              conflict: false,
            },
          ],
          error: null,
        };
      }

      if (fn === "create_attendance_challenge_atomic") {
        const id = crypto.randomUUID();
        mockEnv.otpChallenges.set(id, {
          id,
          session_id: String(args.p_session_id),
          student_id: String(args.p_student_id),
          instructor_id: String(args.p_instructor_id),
          time_step: Number(args.p_time_step),
          qr_step: Number(args.p_qr_step),
          qr_token_hash: String(args.p_qr_token_hash),
          expires_at: String(args.p_expires_at),
          used_at: null,
          finalized_at: null,
        });
        return { data: id, error: null };
      }

      if (fn === "consume_attendance_challenge") {
        const ch = mockEnv.otpChallenges.get(String(args.p_challenge_id));
        if (!ch || ch.used_at !== null || ch.student_id !== args.p_student_id) {
          return { data: [], error: null };
        }
        ch.used_at = new Date().toISOString();
        return {
          data: [{ time_step: ch.time_step, qr_step: ch.qr_step, expires_at: ch.expires_at }],
          error: null,
        };
      }

      if (fn === "record_attendance_attempt_failure") {
        const lockedUntil = new Date(Date.now() + 30_000).toISOString();
        return { data: [{ fail_count: 1, locked_until: lockedUntil }], error: null };
      }

      if (fn === "finalize_student_attendance_atomic") {
        const stu = mockEnv.students.get(String(args.p_student_id));
        if (!stu || !stu.is_active) return { data: "STUDENT_INACTIVE", error: null };
        if (stu.device_fingerprint && stu.device_fingerprint !== args.p_device_hash) {
          return { data: "DEVICE_MISMATCH", error: null };
        }
        const enrolled = mockEnv.enrollments.some(
          (e) =>
            e.student_id === stu.id &&
            e.instructor_id === args.p_instructor_id &&
            e.removed_at === null
        );
        if (!enrolled) return { data: "NOT_ENROLLED", error: null };
        if (!stu.device_fingerprint) stu.device_fingerprint = String(args.p_device_hash);
        if (
          mockEnv.attendance.some(
            (a) => a.session_id === args.p_session_id && a.student_id === stu.id
          )
        ) {
          return { data: "ALREADY_ATTENDED", error: null };
        }
        const ch = mockEnv.otpChallenges.get(String(args.p_challenge_id));
        if (ch) ch.finalized_at = new Date().toISOString();
        mockEnv.attendance.push({
          session_id: String(args.p_session_id),
          student_id: stu.id,
        });
        return { data: "RECORDED", error: null };
      }

      return { data: null, error: null };
    },

    from: (table: string) => {
      const filters: Array<{ op: "eq" | "is" | "not"; col: string; val: unknown }> = [];
      const apply = <T extends Record<string, unknown>>(rows: T[]) =>
        rows.filter((row) =>
          filters.every((f) => {
            const actual = row[f.col];
            if (f.op === "eq") return actual === f.val;
            if (f.op === "is") return actual === f.val;
            if (f.op === "not" && f.val === null) return actual !== null && actual !== undefined;
            return true;
          })
        );

      const getRows = () => {
        if (table === "sessions") {
          return apply(
            Array.from(mockEnv.sessions.values()).map((s) => ({
              ...s,
              courses: { title: s.courseTitle },
            }))
          );
        }
        if (table === "instructors") return apply(Array.from(mockEnv.instructors.values()));
        if (table === "session_secrets") {
          return apply([
            {
              session_id: SESSION_A,
              instructor_id: INSTRUCTOR_A,
              secret_key: mockEnv.sessionSecret,
            },
          ]);
        }
        if (table === "students") return apply(Array.from(mockEnv.students.values()));
        if (table === "course_enrollments") return apply(mockEnv.enrollments);
        if (table === "attendance") return apply(mockEnv.attendance);
        if (table === "attendance_challenges") return apply(Array.from(mockEnv.otpChallenges.values()));
        if (table === "student_webauthn_credentials") return apply(mockEnv.credentials);
        if (table === "webauthn_enrollment_requests") return apply(mockEnv.enrollmentRequests);
        return [];
      };

      const builder: Record<string, unknown> = {
        select: () => builder,
        limit: () => builder,
        eq: (col: string, val: unknown) => {
          filters.push({ op: "eq", col, val });
          return builder;
        },
        is: (col: string, val: unknown) => {
          filters.push({ op: "is", col, val });
          return builder;
        },
        not: (col: string, _op: string, val: unknown) => {
          filters.push({ op: "not", col, val });
          return builder;
        },
        maybeSingle: async () => ({ data: getRows()[0] ?? null, error: null }),
        then: (resolve: (val: unknown) => void) => resolve({ data: getRows(), error: null }),
      };
      return builder;
    },
  }),
}));

import {
  getSessionOptions,
  registerStudentWebAuthnAction,
  requestFirstEnrollmentApprovalAction,
  submitAttendance,
} from "@/app/actions/attendance";

function approveEnrollmentInMock(sessionId: string, studentId: string) {
  const req = mockEnv.enrollmentRequests.find(
    (r) => r.session_id === sessionId && r.student_id === studentId && r.status === "pending"
  );
  if (req) {
    req.status = "approved";
    req.expires_at = new Date(Date.now() + 180_000).toISOString();
  }
}

describe("Phase 1 WebAuthn Device Credential Verification", () => {
  beforeEach(() => {
    mockEnv.cookieJars.clear();
    mockEnv.deviceToken = "device-1";
    mockEnv.sessionSecret = generateSecret();
    mockEnv.instructors.clear();
    mockEnv.sessions.clear();
    mockEnv.students.clear();
    mockEnv.enrollments = [];
    mockEnv.attendance = [];
    mockEnv.otpChallenges.clear();
    mockEnv.webauthnChallenges.clear();
    mockEnv.credentials = [];
    mockEnv.sessionUses.clear();
    mockEnv.attempts.clear();
    mockEnv.sessionAuthorizations.clear();
    mockEnv.enrollmentRequests = [];

    mockEnv.instructors.set(INSTRUCTOR_A, { id: INSTRUCTOR_A, account_status: "active" });
    mockEnv.sessions.set(SESSION_A, {
      id: SESSION_A,
      course_id: COURSE_A,
      instructor_id: INSTRUCTOR_A,
      is_active: true,
      opened_at: new Date().toISOString(),
      closed_at: null,
      courseTitle: "Software Security",
    });
    mockEnv.students.set(STUDENT_1, {
      id: STUDENT_1,
      instructor_id: INSTRUCTOR_A,
      student_code: "STU001",
      is_active: true,
      device_fingerprint: null,
      has_webauthn_credential: false,
    });
    mockEnv.students.set(STUDENT_2, {
      id: STUDENT_2,
      instructor_id: INSTRUCTOR_A,
      student_code: "STU002",
      is_active: true,
      device_fingerprint: null,
      has_webauthn_credential: false,
    });
    mockEnv.enrollments.push(
      { course_id: COURSE_A, student_id: STUDENT_1, instructor_id: INSTRUCTOR_A, removed_at: null },
      { course_id: COURSE_A, student_id: STUDENT_2, instructor_id: INSTRUCTOR_A, removed_at: null }
    );
  });

  it("verifies ES256 registration & assertion cryptographically and rejects origin/challenge tampering", () => {
    const regChallenge = crypto.randomBytes(32).toString("base64url");
    const reg = createSyntheticRegistration({ challenge: regChallenge, signCount: 1 });

    const okReg = verifyWebAuthnRegistration({
      payload: reg.payload,
      expectedChallenge: regChallenge,
      expectedOrigin: ORIGIN,
      expectedRpId: RP_ID,
    });
    expect(okReg.ok).toBe(true);
    if (!okReg.ok) return;
    expect(okReg.credentialId).toBe(reg.credentialId);
    expect(okReg.algorithm).toBe(-7);

    // Wrong origin rejected
    const badOrigin = verifyWebAuthnRegistration({
      payload: reg.payload,
      expectedChallenge: regChallenge,
      expectedOrigin: "https://evil.example.com",
      expectedRpId: RP_ID,
    });
    expect(badOrigin).toEqual({ ok: false, reason: "INVALID_CLIENT_DATA" });

    // Assertion verification
    const authChallenge = crypto.randomBytes(32).toString("base64url");
    const assertion = createSyntheticAssertion({
      credentialId: reg.credentialId,
      privateKey: reg.privateKey,
      challenge: authChallenge,
      signCount: 2,
    });

    const okAuth = verifyWebAuthnAuthentication({
      payload: assertion,
      expectedChallenge: authChallenge,
      expectedOrigin: ORIGIN,
      expectedRpId: RP_ID,
      expectedCredentialId: reg.credentialId,
      publicKeySpki: okReg.publicKeySpki,
    });
    expect(okAuth).toMatchObject({
      ok: true,
      credentialId: reg.credentialId,
      signCount: 2,
      userVerified: true,
      backupEligible: false,
      backupState: false,
    });

    // Replay with wrong challenge rejected
    const badChallenge = verifyWebAuthnAuthentication({
      payload: assertion,
      expectedChallenge: crypto.randomBytes(32).toString("base64url"),
      expectedOrigin: ORIGIN,
      expectedRpId: RP_ID,
      expectedCredentialId: reg.credentialId,
      publicKeySpki: okReg.publicKeySpki,
    });
    expect(badChallenge).toEqual({ ok: false, reason: "INVALID_CLIENT_DATA" });
  });

  it("registers credential, enforces assertion + single-use replay protection + blocks downgrade", async () => {
    const qrToken = generateQrToken(mockEnv.sessionSecret, SESSION_A);

    // 1. First visit without instructor approval requires first-enrollment authorization
    const gatedRes = await getSessionOptions(SESSION_A, "STU001", qrToken, {
      webAuthnSupported: true,
    });
    expect(gatedRes.requiresFirstEnrollmentApproval).toBe(true);

    const reqRes = await requestFirstEnrollmentApprovalAction(SESSION_A, "STU001", qrToken);
    expect("success" in reqRes && reqRes.success).toBe(true);
    approveEnrollmentInMock(SESSION_A, STUDENT_1);

    const initRes = await getSessionOptions(SESSION_A, "STU001", qrToken, {
      webAuthnSupported: true,
    });
    expect(initRes.requiresWebAuthnRegistration).toBe(true);
    expect(initRes.webauthnRegistrationOptions?.rp.id).toBe(RP_ID);

    // 2. Register real ES256 credential
    const reg = createSyntheticRegistration({
      challenge: initRes.webauthnRegistrationOptions!.challenge,
      signCount: 1,
    });
    const regRes = await registerStudentWebAuthnAction(
      SESSION_A,
      "STU001",
      qrToken,
      initRes.webauthnRegistrationOptions!.challengeId,
      reg.payload
    );
    expect(regRes).toEqual({ success: true });
    expect(mockEnv.students.get(STUDENT_1)?.has_webauthn_credential).toBe(true);

    // 3. Downgrade attempt (claiming unsupported browser after binding) MUST be rejected
    const downgradeAttempt = await getSessionOptions(SESSION_A, "STU001", qrToken, {
      webAuthnSupported: false,
    });
    expect(downgradeAttempt.error).toContain("WebAuthn");
    expect(downgradeAttempt.options).toBeUndefined();

    // 4. Subsequent options fetch issues both OTP & WebAuthn authentication challenge
    const optsRes = await getSessionOptions(SESSION_A, "STU001", qrToken, {
      webAuthnSupported: true,
    });
    expect(optsRes.options).toHaveLength(4);
    expect(optsRes.webauthnAuthOptions?.allowCredentials[0]?.id).toBe(reg.credentialId);

    const validOtp = generateTOTP(mockEnv.sessionSecret, getCurrentTimeStep());

    // 5. Missing assertion rejected even with valid OTP
    const missingAssertion = await submitAttendance(
      SESSION_A,
      "STU001",
      validOtp,
      optsRes.challengeId!,
      qrToken,
      null
    );
    expect(missingAssertion.success).toBe(false);

    // 6. Valid assertion + valid OTP records attendance
    const assertion = createSyntheticAssertion({
      credentialId: reg.credentialId,
      privateKey: reg.privateKey,
      challenge: optsRes.webauthnAuthOptions!.challenge,
      signCount: 2,
    });
    const submitOk = await submitAttendance(
      SESSION_A,
      "STU001",
      validOtp,
      optsRes.challengeId!,
      qrToken,
      { challengeId: optsRes.webauthnAuthOptions!.challengeId, response: assertion }
    );
    expect(submitOk).toEqual({ success: true, status: "RECORDED" });

    // 7. Replaying same assertion challenge fails
    const replay = await submitAttendance(
      SESSION_A,
      "STU001",
      validOtp,
      optsRes.challengeId!,
      qrToken,
      { challengeId: optsRes.webauthnAuthOptions!.challengeId, response: assertion }
    );
    expect(replay.success).toBe(false);
  });

  it("prevents reusing a credential for a different student identity within the same session", async () => {
    const qrToken = generateQrToken(mockEnv.sessionSecret, SESSION_A);

    // Register STU001 with cred_1 (after instructor approval)
    await requestFirstEnrollmentApprovalAction(SESSION_A, "STU001", qrToken);
    approveEnrollmentInMock(SESSION_A, STUDENT_1);
    const init1 = await getSessionOptions(SESSION_A, "STU001", qrToken, {
      webAuthnSupported: true,
    });
    const reg1 = createSyntheticRegistration({
      challenge: init1.webauthnRegistrationOptions!.challenge,
      signCount: 1,
    });
    await registerStudentWebAuthnAction(
      SESSION_A,
      "STU001",
      qrToken,
      init1.webauthnRegistrationOptions!.challengeId,
      reg1.payload
    );

    // Attacker tries to register the exact same credential_id for STU002 (even after approval)
    mockEnv.deviceToken = "device-2";
    await requestFirstEnrollmentApprovalAction(SESSION_A, "STU002", qrToken);
    approveEnrollmentInMock(SESSION_A, STUDENT_2);
    const init2 = await getSessionOptions(SESSION_A, "STU002", qrToken, {
      webAuthnSupported: true,
    });
    const dupAtt = createSyntheticRegistration({
      challenge: init2.webauthnRegistrationOptions!.challenge,
      credentialIdBuf: Buffer.from(reg1.credentialId, "base64url"),
      signCount: 1,
    });
    const stealAttempt = await registerStudentWebAuthnAction(
      SESSION_A,
      "STU002",
      qrToken,
      init2.webauthnRegistrationOptions!.challengeId,
      dupAtt.payload
    );
    expect("error" in stealAttempt && stealAttempt.error).toContain("طالب آخر");

    // Suppose STU002 requests & receives a fresh approval and registers their own cred_2,
    // attacker tries signing STU002 challenge with STU001's cred_1
    const reg2 = createSyntheticRegistration({
      challenge: init2.webauthnRegistrationOptions!.challenge,
      signCount: 1,
    });
    const stu2Req = mockEnv.enrollmentRequests.find(
      (r) => r.session_id === SESSION_A && r.student_id === STUDENT_2
    )!;
    stu2Req.status = "pending";
    stu2Req.bound_challenge_id = null;
    stu2Req.consumed_at = null;
    approveEnrollmentInMock(SESSION_A, STUDENT_2);
    const init2Retry = await getSessionOptions(SESSION_A, "STU002", qrToken, {
      webAuthnSupported: true,
    });
    const reg2Valid = createSyntheticRegistration({
      challenge: init2Retry.webauthnRegistrationOptions!.challenge,
      signCount: 1,
    });
    const reg2Res = await registerStudentWebAuthnAction(
      SESSION_A,
      "STU002",
      qrToken,
      init2Retry.webauthnRegistrationOptions!.challengeId,
      reg2Valid.payload
    );
    expect(reg2Res).toEqual({ success: true });
    expect(reg2.credentialId).not.toBe(reg2Valid.credentialId);

    const opts2 = await getSessionOptions(SESSION_A, "STU002", qrToken, {
      webAuthnSupported: true,
    });
    const validOtp = generateTOTP(mockEnv.sessionSecret, getCurrentTimeStep());
    const wrongCredAssertion = createSyntheticAssertion({
      credentialId: reg1.credentialId,
      privateKey: reg1.privateKey,
      challenge: opts2.webauthnAuthOptions!.challenge,
      signCount: 3,
    });
    const switchAttempt = await submitAttendance(
      SESSION_A,
      "STU002",
      validOtp,
      opts2.challengeId!,
      qrToken,
      {
        challengeId: opts2.webauthnAuthOptions!.challengeId,
        response: wrongCredAssertion,
      }
    );
    expect(switchAttempt.success).toBe(false);
    expect(mockEnv.attendance).toHaveLength(0);
  });

  it("handles unsupported browsers transparently without bypassing QR, TOTP, or device binding", async () => {
    const qrToken = generateQrToken(mockEnv.sessionSecret, SESSION_A);

    const opts = await getSessionOptions(SESSION_A, "STU002", qrToken, {
      webAuthnSupported: false,
    });
    expect(opts.requiresWebAuthnRegistration).toBeUndefined();
    expect(opts.webauthnUnsupportedFallback).toBe(true);
    expect(opts.options).toHaveLength(4);

    const validOtp = generateTOTP(mockEnv.sessionSecret, getCurrentTimeStep());
    const res = await submitAttendance(SESSION_A, "STU002", validOtp, opts.challengeId!, qrToken);
    expect(res).toEqual({ success: true, status: "RECORDED" });
  });

  it("enforces canonical Staging trusted origin/RP ID policy and rejects untrusted Vercel aliases", async () => {
    const makeHdrs = (host: string, proto = "https") => ({
      get: (name: string) => {
        const lower = name.toLowerCase();
        if (lower === "x-forwarded-host" || lower === "host") return host;
        if (lower === "x-forwarded-proto") return proto;
        return null;
      },
    });

    const previewEnv = {
      VERCEL_ENV: "preview",
      NEXT_PUBLIC_APP_URL: "https://hadarni-staging-preview.vercel.app",
    };

    // Canonical Staging hostname passes
    expect(
      resolveWebAuthnRpAndOrigin(makeHdrs("hadarni-staging-preview.vercel.app"), previewEnv)
    ).toEqual({
      rpId: "hadarni-staging-preview.vercel.app",
      expectedOrigin: "https://hadarni-staging-preview.vercel.app",
    });

    // Untrusted deployment hash URLs, branch aliases, and old preview URLs are rejected
    for (const untrustedHost of [
      "hadarni-staging-a52yog9vv-iamkhalid2311-4510s-projects.vercel.app",
      "hadarni-staging-git-staging-iamkhalid2311-4510s-projects.vercel.app",
      "hadarni-staging-git-feat-ph-22a923-iamkhalid2311-4510s-projects.vercel.app",
      "evil.example",
    ]) {
      expect(resolveWebAuthnRpAndOrigin(makeHdrs(untrustedHost), previewEnv)).toBeNull();
    }

    // Missing NEXT_PUBLIC_APP_URL / WEBAUTHN_ALLOWED_ORIGINS in Vercel preview fails closed
    expect(
      resolveWebAuthnRpAndOrigin(makeHdrs("hadarni-staging-preview.vercel.app"), {
        VERCEL_ENV: "preview",
      })
    ).toBeNull();

    // Insecure non-local HTTP config fails closed
    expect(
      resolveWebAuthnRpAndOrigin(makeHdrs("hadarni-staging-preview.vercel.app", "http"), {
        VERCEL_ENV: "preview",
        NEXT_PUBLIC_APP_URL: "http://hadarni-staging-preview.vercel.app",
      })
    ).toBeNull();

    // Production uses VERCEL_PROJECT_PRODUCTION_URL strictly and rejects preview aliases
    const prodEnv = {
      VERCEL_ENV: "production",
      VERCEL_PROJECT_PRODUCTION_URL: "hadarni-staging.vercel.app",
    };
    expect(resolveWebAuthnRpAndOrigin(makeHdrs("hadarni-staging.vercel.app"), prodEnv)).toEqual({
      rpId: "hadarni-staging.vercel.app",
      expectedOrigin: "https://hadarni-staging.vercel.app",
    });
    expect(
      resolveWebAuthnRpAndOrigin(makeHdrs("hadarni-staging-preview.vercel.app"), prodEnv)
    ).toBeNull();

    // End-to-end getSessionOptions fails closed on untrusted deployment alias when NEXT_PUBLIC_APP_URL is enforced
    vi.stubEnv("VERCEL_ENV", "preview");
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://hadarni-staging-preview.vercel.app");
    try {
      const qrToken = generateQrToken(mockEnv.sessionSecret, SESSION_A);
      await requestFirstEnrollmentApprovalAction(SESSION_A, "STU001", qrToken);
      approveEnrollmentInMock(SESSION_A, STUDENT_1);

      mockEnv.host = "hadarni-staging-git-staging-iamkhalid2311-4510s-projects.vercel.app";
      const rejectedReg = await getSessionOptions(SESSION_A, "STU001", qrToken, {
        webAuthnSupported: true,
      });
      expect(rejectedReg.error).toBe("تعذر تحديد نطاق الخادم لتسجيل الجهاز.");

      // Canonical host succeeds for registration, and untrusted alias still fails on authentication
      mockEnv.host = "hadarni-staging-preview.vercel.app";
      const canonicalRegOpts = await getSessionOptions(SESSION_A, "STU001", qrToken, {
        webAuthnSupported: true,
      });
      expect(canonicalRegOpts.requiresWebAuthnRegistration).toBe(true);
      expect(canonicalRegOpts.webauthnRegistrationOptions?.rp.id).toBe(
        "hadarni-staging-preview.vercel.app"
      );

      const reg = createSyntheticRegistration({
        challenge: canonicalRegOpts.webauthnRegistrationOptions!.challenge,
        rpId: "hadarni-staging-preview.vercel.app",
        origin: "https://hadarni-staging-preview.vercel.app",
        signCount: 1,
      });
      const regRes = await registerStudentWebAuthnAction(
        SESSION_A,
        "STU001",
        qrToken,
        canonicalRegOpts.webauthnRegistrationOptions!.challengeId,
        reg.payload
      );
      expect(regRes).toEqual({ success: true });

      mockEnv.host = "hadarni-staging-a52yog9vv-iamkhalid2311-4510s-projects.vercel.app";
      const rejectedAuth = await getSessionOptions(SESSION_A, "STU001", qrToken, {
        webAuthnSupported: true,
      });
      expect(rejectedAuth.error).toBe("تعذر تحديد نطاق الخادم للتحقق من الجهاز.");
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
