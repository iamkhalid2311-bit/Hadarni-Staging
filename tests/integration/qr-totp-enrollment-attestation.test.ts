/**
 * Hadarni — Unified Security Regression Suite:
 * 1. QR Admission vs. Continuation Authorization (Tests #1-#10)
 * 2. 30s TOTP, Bounded Grace, Server Alignment & Race Prevention (Tests #11-#21)
 * 3. First-Time WebAuthn Enrollment Governance & Recovery (Tests #22-#32)
 * 4. Honest Attestation Classification (Tests #33-#36)
 * 5. Workspace Isolation & Audit Trail (Tests #37-#40)
 */

import crypto from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildContinuationCookieName,
} from "@/lib/security";
import {
  CHALLENGE_POST_BOUNDARY_GRACE_MS,
  CHALLENGE_TTL_MS,
  generateQrToken,
  generateSecret,
  generateTOTP,
  getCurrentTimeStep,
  OTP_PERIOD,
  validateTOTPForChallenge,
} from "@/lib/totp";
import {
  verifyWebAuthnRegistration,
  type WebAuthnRegistrationResponsePayload,
} from "@/lib/webauthn";

process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-key";
process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-secret-for-tests";
process.env.ATTENDANCE_HMAC_SECRET = "unified-regression-hmac-secret-64";
process.env.TRUSTED_PROXY_HOPS = "1";

const RP_ID = "hadarni-staging-git-feat-ph-22a923-iamkhalid2311-4510s-projects.vercel.app";
const ORIGIN = `https://${RP_ID}`;
const INSTRUCTOR_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const INSTRUCTOR_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const COURSE_A = "10000000-0000-4000-8000-000000000001";
const COURSE_B = "10000000-0000-4000-8000-000000000002";
const SESSION_A1 = "30000000-0000-4000-8000-000000000001";
const SESSION_A2 = "30000000-0000-4000-8000-000000000002";
const SESSION_B1 = "30000000-0000-4000-8000-000000000003";
const STUDENT_A1 = "20000000-0000-4000-8000-000000000001";
const STUDENT_A2 = "20000000-0000-4000-8000-000000000002";
const STUDENT_B1 = "20000000-0000-4000-8000-000000000003";

// Minimal CBOR builder for ES256 registrations (packed self, packed x5c, android-key, none)
function cborUInt(major: number, num: number): Buffer {
  if (num < 24) return Buffer.from([(major << 5) | num]);
  if (num < 256) return Buffer.from([(major << 5) | 24, num]);
  const b = Buffer.alloc(3);
  b[0] = (major << 5) | 25;
  b.writeUInt16BE(num, 1);
  return b;
}
function cborBytes(buf: Buffer): Buffer {
  return Buffer.concat([cborUInt(2, buf.length), buf]);
}
function cborText(str: string): Buffer {
  const b = Buffer.from(str, "utf8");
  return Buffer.concat([cborUInt(3, b.length), b]);
}
function cborNeg(n: number): Buffer {
  return cborUInt(1, -1 - n);
}
function ec2Cose(publicKey: crypto.KeyObject): Buffer {
  const jwk = publicKey.export({ format: "jwk" }) as { x: string; y: string };
  return Buffer.concat([
    cborUInt(5, 5),
    cborUInt(0, 1),
    cborUInt(0, 2),
    cborUInt(0, 3),
    cborNeg(-7),
    cborNeg(-1),
    cborUInt(0, 1),
    cborNeg(-2),
    cborBytes(Buffer.from(jwk.x, "base64url")),
    cborNeg(-3),
    cborBytes(Buffer.from(jwk.y, "base64url")),
  ]);
}

function buildRegistrationPayload(params: {
  challenge: string;
  fmt?: "none" | "packed" | "android-key";
  x5cDer?: Buffer[];
  signWith?: crypto.KeyObject;
  backupEligible?: boolean;
  aaguidHex?: string;
}): {
  privateKey: crypto.KeyObject;
  credentialId: string;
  payload: WebAuthnRegistrationResponsePayload;
} {
  const { privateKey, publicKey } = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
  const credId = crypto.randomBytes(32);
  const rpHash = crypto.createHash("sha256").update(RP_ID).digest();
  let flags = 0x45; // UP + UV + AT (BE=0 unless backupEligible)
  if (params.backupEligible) flags |= 0x18;
  const signCountBuf = Buffer.alloc(4);
  signCountBuf.writeUInt32BE(1, 0);
  const aaguid = Buffer.from(params.aaguidHex ?? "b93fd961f2e6462fb12282002247de78", "hex");
  const credLen = Buffer.alloc(2);
  credLen.writeUInt16BE(credId.length, 0);
  const authData = Buffer.concat([
    rpHash,
    Buffer.from([flags]),
    signCountBuf,
    aaguid,
    credLen,
    credId,
    ec2Cose(publicKey),
  ]);
  const clientDataJSON = Buffer.from(
    JSON.stringify({
      type: "webauthn.create",
      challenge: params.challenge,
      origin: ORIGIN,
      crossOrigin: false,
    }),
    "utf8"
  );

  const fmt = params.fmt ?? "none";
  let attStmtBuf = cborUInt(5, 0);
  if (fmt === "packed") {
    const cHash = crypto.createHash("sha256").update(clientDataJSON).digest();
    const signer = crypto.createSign("SHA256");
    signer.update(Buffer.concat([authData, cHash]));
    signer.end();
    const sig = signer.sign(params.signWith ?? privateKey);
    if (params.x5cDer && params.x5cDer.length > 0) {
      attStmtBuf = Buffer.concat([
        cborUInt(5, 3),
        cborText("alg"),
        cborNeg(-7),
        cborText("sig"),
        cborBytes(sig),
        cborText("x5c"),
        cborUInt(4, params.x5cDer.length),
        ...params.x5cDer.map((der) => cborBytes(der)),
      ]);
    } else {
      attStmtBuf = Buffer.concat([
        cborUInt(5, 2),
        cborText("alg"),
        cborNeg(-7),
        cborText("sig"),
        cborBytes(sig),
      ]);
    }
  }

  const attObj = Buffer.concat([
    cborUInt(5, 3),
    cborText("fmt"),
    cborText(fmt),
    cborText("attStmt"),
    attStmtBuf,
    cborText("authData"),
    cborBytes(authData),
  ]);
  const credIdB64u = credId.toString("base64url");
  return {
    privateKey,
    credentialId: credIdB64u,
    payload: {
      id: credIdB64u,
      rawId: credIdB64u,
      clientDataJSON: clientDataJSON.toString("base64url"),
      attestationObject: attObj.toString("base64url"),
      transports: ["hybrid", "internal"],
      authenticatorAttachment: "platform",
    },
  };
}

function buildAssertion(params: {
  credentialId: string;
  privateKey: crypto.KeyObject;
  challenge: string;
  signCount?: number;
}) {
  const rpHash = crypto.createHash("sha256").update(RP_ID).digest();
  const signCountBuf = Buffer.alloc(4);
  signCountBuf.writeUInt32BE(params.signCount ?? 2, 0);
  const authData = Buffer.concat([rpHash, Buffer.from([0x05]), signCountBuf]);
  const clientDataJSON = Buffer.from(
    JSON.stringify({
      type: "webauthn.get",
      challenge: params.challenge,
      origin: ORIGIN,
      crossOrigin: false,
    }),
    "utf8"
  );
  const cHash = crypto.createHash("sha256").update(clientDataJSON).digest();
  const signer = crypto.createSign("SHA256");
  signer.update(Buffer.concat([authData, cHash]));
  signer.end();
  return {
    id: params.credentialId,
    rawId: params.credentialId,
    clientDataJSON: clientDataJSON.toString("base64url"),
    authenticatorData: authData.toString("base64url"),
    signature: signer.sign(params.privateKey).toString("base64url"),
  };
}

/**
 * Generates an unanchored self-signed X.509 certificate in DER format using Node.js 26
 * or returns a synthetic DER certificate test fixture if keytool/openssl not used.
 * Uses pure Node ASN.1 DER builder for an EC P-256 X.509v3 certificate signed by its own key.
 */
function derLen(len: number): Buffer {
  if (len < 128) return Buffer.from([len]);
  if (len < 256) return Buffer.from([0x81, len]);
  return Buffer.from([0x82, (len >> 8) & 0xff, len & 0xff]);
}
function derTag(tag: number, content: Buffer): Buffer {
  return Buffer.concat([Buffer.from([tag]), derLen(content.length), content]);
}
function buildSelfSignedEcCertDer(): {
  certDer: Buffer;
  keyPair: crypto.KeyPairKeyObjectResult;
} {
  const keyPair = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
  const spkiDer = keyPair.publicKey.export({ type: "spki", format: "der" }) as Buffer;
  const serial = derTag(0x02, Buffer.from([0x01, 0x02, 0x03]));
  // ecdsa-with-SHA256 OID: 1.2.840.10045.4.3.2
  const sigAlg = derTag(
    0x30,
    derTag(0x06, Buffer.from("2a8648ce3d040302", "hex"))
  );
  // CN=Untrusted-FIDO-Test
  const cnVal = derTag(0x0c, Buffer.from("Untrusted-FIDO-Test", "utf8"));
  const attrType = derTag(0x06, Buffer.from("550403", "hex"));
  const rdn = derTag(0x31, derTag(0x30, Buffer.concat([attrType, cnVal])));
  const name = derTag(0x30, rdn);
  // UTCTime: 2020-01-01 to 2035-01-01
  const validity = derTag(
    0x30,
    Buffer.concat([
      derTag(0x17, Buffer.from("200101000000Z", "ascii")),
      derTag(0x17, Buffer.from("350101000000Z", "ascii")),
    ])
  );
  const version = derTag(0xa0, derTag(0x02, Buffer.from([0x02]))); // v3
  const tbs = derTag(
    0x30,
    Buffer.concat([version, serial, sigAlg, name, validity, name, spkiDer])
  );
  const signer = crypto.createSign("SHA256");
  signer.update(tbs);
  signer.end();
  const sigBytes = signer.sign(keyPair.privateKey);
  const bitString = derTag(0x03, Buffer.concat([Buffer.from([0x00]), sigBytes]));
  const certDer = derTag(0x30, Buffer.concat([tbs, sigAlg, bitString]));
  return { certDer, keyPair };
}

const envState = {
  authUserId: INSTRUCTOR_A,
  authRole: "authenticated" as "authenticated" | "anon",
  cookieOwner: "browser-1",
  cookieJars: new Map<string, Map<string, { value: string; opts?: Record<string, unknown> }>>(),
  rateBuckets: new Map<string, number>(),
  instructors: new Map<string, { id: string; account_status: "active" | "suspended"; name: string }>(),
  courses: new Map<string, { id: string; instructor_id: string; title: string; archived_at: string | null }>(),
  sessions: new Map<
    string,
    {
      id: string;
      course_id: string;
      instructor_id: string;
      is_active: boolean;
      opened_at: string;
      closed_at: string | null;
      secret_key: string;
    }
  >(),
  students: new Map<
    string,
    {
      id: string;
      instructor_id: string;
      student_code: string;
      name: string;
      is_active: boolean;
      device_fingerprint: string | null;
      has_webauthn_credential: boolean;
    }
  >(),
  enrollments: new Array<{ course_id: string; student_id: string; instructor_id: string; removed_at: string | null }>(),
  attendance: new Array<{ id: string; session_id: string; student_id: string; instructor_id: string }>(),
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
      revocation_reason: string | null;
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
    reviewed_by: string | null;
    reviewed_at: string | null;
    review_note: string | null;
    expires_at: string | null;
    consumed_at: string | null;
    completed_credential_row_id: string | null;
    created_at: string;
  }>(),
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
      in_flight_at: string | null;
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
      enrollment_request_id: string | null;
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
    attestation_status: string;
    revoked_at: string | null;
  }>(),
  sessionUses: new Map<string, string>(),
  recoveryRequests: new Array<{
    id: string;
    instructor_id: string;
    student_id: string;
    session_id: string | null;
    course_id: string | null;
    previous_credential_row_id: string | null;
    recovery_category: string;
    student_reason: string;
    status: string;
    created_at: string;
  }>(),
  securityEvents: new Array<{
    id: string;
    instructor_id: string;
    student_id: string | null;
    event_type: string;
    risk_level: string;
    summary: string;
    context: Record<string, unknown>;
    created_at: string;
  }>(),
};

function getJar() {
  let jar = envState.cookieJars.get(envState.cookieOwner);
  if (!jar) {
    jar = new Map();
    envState.cookieJars.set(envState.cookieOwner, jar);
  }
  return jar;
}

function createClient(scopedInstructorId: string | null) {
  const from = (table: string) => {
    const filters: Array<{ op: string; col: string; val: unknown }> = [];
    const rowsFor = (): Array<Record<string, unknown>> => {
      if (table === "sessions") {
        return Array.from(envState.sessions.values()).map((s) => ({
          ...s,
          courses: { title: envState.courses.get(s.course_id)?.title ?? "" },
        }));
      }
      if (table === "courses") return Array.from(envState.courses.values());
      if (table === "instructors") return Array.from(envState.instructors.values());
      if (table === "session_secrets") {
        return Array.from(envState.sessions.values()).map((s) => ({
          session_id: s.id,
          instructor_id: s.instructor_id,
          secret_key: s.secret_key,
        }));
      }
      if (table === "students") return Array.from(envState.students.values());
      if (table === "course_enrollments") return envState.enrollments;
      if (table === "attendance") return envState.attendance;
      if (table === "student_webauthn_credentials") return envState.credentials;
      if (table === "webauthn_enrollment_requests") return envState.enrollmentRequests;
      if (table === "passkey_recovery_requests") return envState.recoveryRequests;
      if (table === "security_events") return envState.securityEvents;
      return [];
    };
    const run = () => {
      let r = rowsFor();
      if (scopedInstructorId) {
        r = r.filter((row) =>
          table === "instructors" ? row.id === scopedInstructorId : row.instructor_id === scopedInstructorId
        );
      }
      return r.filter((row) =>
        filters.every((f) => {
          const val = row[f.col];
          if (f.op === "eq") return val === f.val;
          if (f.op === "is") return val === f.val;
          if (f.op === "gte") return String(val ?? "") >= String(f.val ?? "");
          return true;
        })
      );
    };
    const b: Record<string, unknown> = {
      select: () => b,
      order: () => b,
      limit: () => b,
      eq: (col: string, val: unknown) => {
        filters.push({ op: "eq", col, val });
        return b;
      },
      is: (col: string, val: unknown) => {
        filters.push({ op: "is", col, val });
        return b;
      },
      gte: (col: string, val: unknown) => {
        filters.push({ op: "gte", col, val });
        return b;
      },
      maybeSingle: async () => ({ data: run()[0] ?? null, error: null }),
      single: async () => ({ data: run()[0] ?? null, error: null }),
      then: (res: (v: unknown) => void) => res({ data: run(), error: null }),
    };
    return b;
  };

  const rpc = async (fn: string, args: Record<string, unknown>) => {
    const role = scopedInstructorId ? envState.authRole : "service_role";
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();

    if (fn === "check_and_increment_rate_limit") {
      const k = String(args.p_bucket_key);
      const next = (envState.rateBuckets.get(k) ?? 0) + 1;
      envState.rateBuckets.set(k, next);
      return { data: next <= Number(args.p_max_requests), error: null };
    }

    if (fn === "log_security_event_internal") {
      const id = crypto.randomUUID();
      envState.securityEvents.unshift({
        id,
        instructor_id: String(args.p_instructor_id),
        student_id: (args.p_student_id as string | null) ?? null,
        event_type: String(args.p_event_type),
        risk_level: String(args.p_risk_level),
        summary: String(args.p_summary),
        context: (args.p_context as Record<string, unknown>) ?? {},
        created_at: nowIso,
      });
      return { data: id, error: null };
    }

    if (fn === "issue_student_session_authorization_atomic") {
      const sid = String(args.p_session_id);
      const stid = String(args.p_student_id);
      if (envState.attendance.some((a) => a.session_id === sid && a.student_id === stid)) {
        return { data: null, error: { message: "ALREADY_ATTENDED" } };
      }
      for (const sa of envState.sessionAuthorizations.values()) {
        if (sa.session_id === sid && sa.student_id === stid && !sa.revoked_at) {
          sa.revoked_at = nowIso;
          sa.revocation_reason = "superseded";
        }
      }
      const id = crypto.randomUUID();
      envState.sessionAuthorizations.set(id, {
        id,
        session_id: sid,
        student_id: stid,
        instructor_id: String(args.p_instructor_id),
        token_hash: String(args.p_token_hash),
        initial_qr_step: Number(args.p_qr_step),
        initial_qr_token_hash: String(args.p_qr_token_hash),
        expires_at: String(args.p_expires_at),
        revoked_at: null,
        revocation_reason: null,
      });
      return { data: id, error: null };
    }

    if (fn === "verify_student_session_authorization_atomic") {
      const sa = Array.from(envState.sessionAuthorizations.values()).find(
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
      if (new Date(sa.expires_at).getTime() <= nowMs) {
        sa.revoked_at = nowIso;
        sa.revocation_reason = "expired";
        return { data: [{ auth_id: sa.id, status: "EXPIRED" }], error: null };
      }
      const sess = envState.sessions.get(sa.session_id);
      if (!sess || !sess.is_active || sess.closed_at !== null) {
        sa.revoked_at = nowIso;
        return { data: [{ auth_id: sa.id, status: "SESSION_CLOSED" }], error: null };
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
      for (const sa of envState.sessionAuthorizations.values()) {
        if (sa.session_id === args.p_session_id && sa.student_id === args.p_student_id && !sa.revoked_at) {
          sa.revoked_at = nowIso;
          sa.revocation_reason = String(args.p_reason ?? "revoked");
        }
      }
      return { data: 1, error: null };
    }

    if (fn === "request_first_enrollment_approval_atomic") {
      const sid = String(args.p_session_id);
      const stid = String(args.p_student_id);
      const instId = String(args.p_instructor_id);
      const hasActive = envState.credentials.some((c) => c.student_id === stid && !c.revoked_at);
      if (hasActive) return { data: null, error: { message: "CREDENTIAL_ALREADY_BOUND" } };
      const hasPrior = envState.credentials.some((c) => c.student_id === stid && c.instructor_id === instId);
      const hasRec = envState.recoveryRequests.some(
        (r) => r.student_id === stid && r.instructor_id === instId && r.status === "approved"
      );
      if (hasPrior && !hasRec) return { data: null, error: { message: "RECOVERY_REQUIRED" } };
      if (hasRec) return { data: null, error: { message: "RECOVERY_ALREADY_APPROVED" } };

      for (const er of envState.enrollmentRequests) {
        if (er.session_id === sid && er.student_id === stid && (er.status === "pending" || er.status === "approved") && er.expires_at && new Date(er.expires_at).getTime() <= nowMs) {
          er.status = "expired";
        }
      }
      const open = envState.enrollmentRequests.find(
        (er) => er.session_id === sid && er.student_id === stid && (er.status === "pending" || er.status === "approved")
      );
      if (open) {
        return {
          data: [{ request_id: open.id, outcome: open.status === "approved" ? "ALREADY_APPROVED" : "ALREADY_PENDING", expires_at: open.expires_at }],
          error: null,
        };
      }
      const id = crypto.randomUUID();
      const exp = new Date(nowMs + 600_000).toISOString();
      const sess = envState.sessions.get(sid)!;
      envState.enrollmentRequests.unshift({
        id,
        instructor_id: instId,
        student_id: stid,
        session_id: sid,
        course_id: sess.course_id,
        status: "pending",
        bound_challenge_id: null,
        reviewed_by: null,
        reviewed_at: null,
        review_note: null,
        expires_at: exp,
        consumed_at: null,
        completed_credential_row_id: null,
        created_at: nowIso,
      });
      return { data: [{ request_id: id, outcome: "CREATED", expires_at: exp }], error: null };
    }

    if (fn === "instructor_decide_enrollment_request") {
      if (!scopedInstructorId || role !== "authenticated") {
        return { data: null, error: { message: "UNAUTHORIZED_INSTRUCTOR" } };
      }
      const req = envState.enrollmentRequests.find(
        (r) => r.id === args.p_request_id && r.instructor_id === scopedInstructorId
      );
      if (!req) return { data: null, error: { message: "ENROLLMENT_REQUEST_NOT_FOUND" } };
      if (req.status === "pending" && req.expires_at && new Date(req.expires_at).getTime() <= nowMs) {
        req.status = "expired";
        return { data: [{ outcome: "EXPIRED", student_id: req.student_id, session_id: req.session_id, course_id: req.course_id, expires_at: req.expires_at }], error: null };
      }
      if (req.status !== "pending") return { data: null, error: { message: "ENROLLMENT_ALREADY_DECIDED" } };
      const ttl = Math.min(300, Math.max(60, Number(args.p_ttl_seconds ?? 180)));
      const exp = new Date(nowMs + ttl * 1000).toISOString();
      req.reviewed_by = scopedInstructorId;
      req.reviewed_at = nowIso;
      if (args.p_decision === "approved") {
        req.status = "approved";
        req.expires_at = exp;
        envState.securityEvents.unshift({
          id: crypto.randomUUID(),
          instructor_id: scopedInstructorId,
          student_id: req.student_id,
          event_type: "ENROLLMENT_APPROVED",
          risk_level: "LOW",
          summary: "وافق المحاضر على التسجيل الأول.",
          context: {},
          created_at: nowIso,
        });
        return { data: [{ outcome: "APPROVED", student_id: req.student_id, session_id: req.session_id, course_id: req.course_id, expires_at: exp }], error: null };
      }
      req.status = "rejected";
      return { data: [{ outcome: "REJECTED", student_id: req.student_id, session_id: req.session_id, course_id: req.course_id, expires_at: req.expires_at }], error: null };
    }

    if (fn === "get_or_create_webauthn_challenge_atomic") {
      const sid = String(args.p_session_id);
      const stid = String(args.p_student_id);
      const instId = String(args.p_instructor_id);
      const flow = String(args.p_flow) as "registration" | "authentication";
      const hasActive = envState.credentials.some((c) => c.student_id === stid && !c.revoked_at);
      if (flow === "registration" && hasActive) {
        return { data: null, error: { message: "CREDENTIAL_ALREADY_BOUND" } };
      }
      if (flow === "authentication" && !hasActive) {
        return { data: null, error: { message: "CREDENTIAL_NOT_FOUND" } };
      }
      const hasPrior = envState.credentials.some((c) => c.student_id === stid && c.instructor_id === instId);
      const hasRec = envState.recoveryRequests.some(
        (r) => r.student_id === stid && r.instructor_id === instId && r.status === "approved"
      );
      let enrollReqId: string | null = null;
      if (flow === "registration") {
        if (hasPrior && !hasRec) return { data: null, error: { message: "RECOVERY_REQUIRED" } };
        if (!hasRec) {
          const req = envState.enrollmentRequests.find(
            (r) => r.session_id === sid && r.student_id === stid && r.instructor_id === instId && r.status === "approved"
          );
          if (!req) return { data: null, error: { message: "ENROLLMENT_APPROVAL_REQUIRED" } };
          if (req.consumed_at) return { data: null, error: { message: "ENROLLMENT_APPROVAL_ALREADY_USED" } };
          if (req.expires_at && new Date(req.expires_at).getTime() <= nowMs) {
            req.status = "expired";
            return { data: null, error: { message: "ENROLLMENT_APPROVAL_EXPIRED" } };
          }
          if (req.bound_challenge_id) {
            const boundCh = envState.webauthnChallenges.get(req.bound_challenge_id);
            if (boundCh && !boundCh.used_at && new Date(boundCh.expires_at).getTime() > nowMs + 15000 && !args.p_force_new) {
              return {
                data: [{ challenge_id: boundCh.id, challenge: boundCh.challenge, expires_at: boundCh.expires_at, reused: true, enrollment_request_id: req.id }],
                error: null,
              };
            }
            if (boundCh?.used_at) {
              return { data: null, error: { message: "ENROLLMENT_APPROVAL_ALREADY_USED" } };
            }
          }
          enrollReqId = req.id;
        }
      } else {
        const existingAuth = Array.from(envState.webauthnChallenges.values()).find(
          (wc) => wc.session_id === sid && wc.student_id === stid && wc.flow === "authentication" && !wc.used_at && new Date(wc.expires_at).getTime() > nowMs + 20_000
        );
        if (existingAuth && !args.p_force_new) {
          return {
            data: [{ challenge_id: existingAuth.id, challenge: existingAuth.challenge, expires_at: existingAuth.expires_at, reused: true, enrollment_request_id: null }],
            error: null,
          };
        }
      }

      const id = crypto.randomUUID();
      const ch = String(args.p_challenge);
      const exp = String(args.p_expires_at);
      envState.webauthnChallenges.set(id, {
        id,
        session_id: sid,
        student_id: stid,
        instructor_id: instId,
        flow,
        challenge: ch,
        expires_at: exp,
        used_at: null,
        enrollment_request_id: enrollReqId,
      });
      if (enrollReqId) {
        envState.enrollmentRequests.find((r) => r.id === enrollReqId)!.bound_challenge_id = id;
      }
      return {
        data: [{ challenge_id: id, challenge: ch, expires_at: exp, reused: false, enrollment_request_id: enrollReqId }],
        error: null,
      };
    }

    if (fn === "consume_webauthn_challenge") {
      const ch = envState.webauthnChallenges.get(String(args.p_challenge_id));
      if (
        !ch ||
        ch.session_id !== args.p_session_id ||
        ch.student_id !== args.p_student_id ||
        ch.flow !== args.p_flow ||
        ch.used_at !== null ||
        new Date(ch.expires_at).getTime() <= nowMs
      ) {
        return { data: [], error: null };
      }
      if (ch.flow === "registration" && ch.enrollment_request_id) {
        const req = envState.enrollmentRequests.find((r) => r.id === ch.enrollment_request_id);
        if (
          !req ||
          req.status !== "approved" ||
          req.consumed_at !== null ||
          req.bound_challenge_id !== ch.id ||
          (req.expires_at && new Date(req.expires_at).getTime() <= nowMs)
        ) {
          return { data: [], error: null };
        }
      }
      ch.used_at = nowIso;
      return {
        data: [{ challenge: ch.challenge, expires_at: ch.expires_at, enrollment_request_id: ch.enrollment_request_id }],
        error: null,
      };
    }

    if (fn === "register_student_webauthn_credential_atomic") {
      const sid = String(args.p_session_id);
      const stid = String(args.p_student_id);
      const instId = String(args.p_instructor_id);
      const credId = String(args.p_credential_id);
      const hasRec = envState.recoveryRequests.find(
        (r) => r.student_id === stid && r.instructor_id === instId && r.status === "approved"
      );
      const hasPrior = envState.credentials.some((c) => c.student_id === stid && c.instructor_id === instId);
      if (!hasRec) {
        if (hasPrior) return { data: null, error: { message: "RECOVERY_REQUIRED" } };
        const req = envState.enrollmentRequests.find((r) => r.id === args.p_enrollment_request_id);
        if (
          !req ||
          req.session_id !== sid ||
          req.student_id !== stid ||
          req.instructor_id !== instId ||
          req.bound_challenge_id !== args.p_webauthn_challenge_id
        ) {
          return { data: null, error: { message: "ENROLLMENT_APPROVAL_MISMATCH" } };
        }
        if (req.consumed_at || req.status === "consumed") {
          return { data: null, error: { message: "ENROLLMENT_APPROVAL_ALREADY_USED" } };
        }
        if (req.status !== "approved") {
          return { data: null, error: { message: "ENROLLMENT_APPROVAL_REQUIRED" } };
        }
        if (req.expires_at && new Date(req.expires_at).getTime() <= nowMs) {
          req.status = "expired";
          return { data: null, error: { message: "ENROLLMENT_APPROVAL_EXPIRED" } };
        }
        req.status = "consumed";
        req.consumed_at = nowIso;
      } else {
        hasRec.status = "completed";
      }

      if (envState.credentials.some((c) => c.credential_id === credId && !c.revoked_at)) {
        return { data: null, error: { message: "CREDENTIAL_ID_CONFLICT" } };
      }
      const rowId = crypto.randomUUID();
      envState.credentials.push({
        id: rowId,
        student_id: stid,
        instructor_id: instId,
        credential_id: credId,
        public_key_spki: String(args.p_public_key_spki),
        algorithm: Number(args.p_algorithm),
        sign_count: Number(args.p_sign_count),
        transports: (args.p_transports as string[] | null) ?? null,
        attestation_status: String(args.p_attestation_status),
        revoked_at: null,
      });
      envState.students.get(stid)!.has_webauthn_credential = true;
      envState.sessionUses.set(`${sid}:${credId}`, stid);
      return { data: rowId, error: null };
    }

    if (fn === "verify_webauthn_sign_count_and_session_lock") {
      const sid = String(args.p_session_id);
      const stid = String(args.p_student_id);
      const credId = String(args.p_credential_id);
      const newCount = Number(args.p_new_sign_count);
      const cred = envState.credentials.find(
        (c) => c.student_id === stid && c.credential_id === credId && !c.revoked_at
      );
      if (!cred) return { data: "CREDENTIAL_MISMATCH", error: null };
      const usedBy = envState.sessionUses.get(`${sid}:${credId}`);
      if (usedBy && usedBy !== stid) return { data: "CREDENTIAL_SESSION_MISMATCH", error: null };
      if ((cred.sign_count > 0 || newCount > 0) && newCount <= cred.sign_count) {
        return { data: "CLONED_CREDENTIAL_SUSPECTED", error: null };
      }
      cred.sign_count = Math.max(cred.sign_count, newCount);
      envState.sessionUses.set(`${sid}:${credId}`, stid);
      return { data: "VERIFIED", error: null };
    }

    if (fn === "get_or_create_attendance_challenge_atomic") {
      const sid = String(args.p_session_id);
      const stid = String(args.p_student_id);
      const existing = Array.from(envState.otpChallenges.values()).find(
        (c) => c.session_id === sid && c.student_id === stid && !c.used_at && !c.finalized_at
      );
      if (
        existing &&
        existing.in_flight_at &&
        new Date(existing.in_flight_at).getTime() > nowMs - 30_000 &&
        new Date(existing.expires_at).getTime() > nowMs
      ) {
        return {
          data: [{ challenge_id: existing.id, time_step: existing.time_step, expires_at: existing.expires_at, reused: true, conflict: true }],
          error: null,
        };
      }
      if (
        existing &&
        !args.p_force_new &&
        existing.time_step === Number(args.p_time_step) &&
        new Date(existing.expires_at).getTime() > nowMs + 5000
      ) {
        return {
          data: [{ challenge_id: existing.id, time_step: existing.time_step, expires_at: existing.expires_at, reused: true, conflict: false }],
          error: null,
        };
      }
      for (const c of envState.otpChallenges.values()) {
        if (c.session_id === sid && c.student_id === stid && !c.used_at) {
          c.used_at = nowIso;
        }
      }
      const id = crypto.randomUUID();
      envState.otpChallenges.set(id, {
        id,
        session_id: sid,
        student_id: stid,
        instructor_id: String(args.p_instructor_id),
        time_step: Number(args.p_time_step),
        qr_step: Number(args.p_qr_step),
        qr_token_hash: String(args.p_qr_token_hash),
        expires_at: String(args.p_expires_at),
        used_at: null,
        finalized_at: null,
        in_flight_at: null,
      });
      return {
        data: [{ challenge_id: id, time_step: Number(args.p_time_step), expires_at: String(args.p_expires_at), reused: false, conflict: false }],
        error: null,
      };
    }

    if (fn === "mark_attendance_challenge_in_flight") {
      const ch = envState.otpChallenges.get(String(args.p_challenge_id));
      if (!ch || ch.used_at || ch.finalized_at) return { data: false, error: null };
      ch.in_flight_at = args.p_in_flight ? nowIso : null;
      return { data: true, error: null };
    }

    if (fn === "consume_attendance_challenge") {
      const ch = envState.otpChallenges.get(String(args.p_challenge_id));
      if (
        !ch ||
        ch.session_id !== args.p_session_id ||
        ch.student_id !== args.p_student_id ||
        ch.used_at !== null ||
        ch.finalized_at !== null ||
        new Date(ch.expires_at).getTime() <= nowMs
      ) {
        return { data: [], error: null };
      }
      ch.used_at = nowIso;
      return {
        data: [{ time_step: ch.time_step, qr_step: ch.qr_step, expires_at: ch.expires_at }],
        error: null,
      };
    }

    if (fn === "finalize_student_attendance_atomic") {
      const sid = String(args.p_session_id);
      const stid = String(args.p_student_id);
      if (envState.attendance.some((a) => a.session_id === sid && a.student_id === stid)) {
        return { data: "ALREADY_ATTENDED", error: null };
      }
      const ch = envState.otpChallenges.get(String(args.p_challenge_id));
      if (!ch || !ch.used_at || ch.finalized_at) return { data: "CHALLENGE_INVALID", error: null };
      ch.finalized_at = nowIso;
      envState.attendance.push({
        id: crypto.randomUUID(),
        session_id: sid,
        student_id: stid,
        instructor_id: String(args.p_instructor_id),
      });
      return { data: "RECORDED", error: null };
    }

    if (fn === "record_attendance_attempt_failure") {
      return { data: [{ fail_count: 1, locked_until: new Date(nowMs + 30_000).toISOString() }], error: null };
    }

    if (fn === "instructor_reset_student_fingerprint") {
      if (!scopedInstructorId || role !== "authenticated") {
        return { data: null, error: { message: "UNAUTHORIZED_INSTRUCTOR" } };
      }
      const stu = envState.students.get(String(args.p_student_id));
      if (!stu || stu.instructor_id !== scopedInstructorId) {
        return { data: null, error: { message: "STUDENT_NOT_OWNED" } };
      }
      stu.device_fingerprint = null;
      stu.has_webauthn_credential = false;
      for (const c of envState.credentials) {
        if (c.student_id === stu.id && !c.revoked_at) c.revoked_at = nowIso;
      }
      for (const rr of envState.recoveryRequests) {
        if (rr.student_id === stu.id && rr.status === "pending") {
          rr.status = "approved";
          envState.securityEvents.unshift({
            id: crypto.randomUUID(),
            instructor_id: scopedInstructorId,
            student_id: stu.id,
            event_type: "RECOVERY_APPROVED",
            risk_level: "LOW",
            summary: "اعتمد المحاضر طلب الاستعادة أثناء إعادة الضبط اليدوي.",
            context: {},
            created_at: nowIso,
          });
        }
      }
      return { data: null, error: null };
    }

    return { data: null, error: null };
  };

  return { from, rpc };
}

vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("next/headers", () => ({
  headers: async () => ({
    get: (name: string) => {
      const n = name.toLowerCase();
      if (n === "host" || n === "x-forwarded-host") return RP_ID;
      if (n === "x-forwarded-proto") return "https";
      if (n === "x-forwarded-for") return "198.51.100.123";
      return null;
    },
  }),
  cookies: async () => ({
    get: (name: string) => {
      const entry = getJar().get(name);
      return entry !== undefined ? { value: entry.value } : undefined;
    },
    set: (name: string, value: string, opts?: Record<string, unknown>) => {
      getJar().set(name, { value, opts });
    },
  }),
}));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminSupabaseClient: () => createClient(null),
}));

vi.mock("@/lib/supabase/server", () => ({
  createServerSupabaseClient: async () => {
    const c = createClient(envState.authUserId);
    return {
      ...c,
      auth: {
        getUser: async () =>
          envState.authRole === "authenticated"
            ? { data: { user: { id: envState.authUserId, email: "inst@hadarni.edu" } }, error: null }
            : { data: { user: null }, error: { message: "NO_AUTH" } },
      },
    };
  },
}));

import {
  checkFirstEnrollmentStatusAction,
  getSessionOptions,
  registerStudentWebAuthnAction,
  requestFirstEnrollmentApprovalAction,
  submitAttendance,
} from "@/app/actions/attendance";
import { getSessionOtpAction } from "@/app/admin/attendance/actions";
import {
  decideFirstEnrollmentRequestAction,
  getInstructorEnrollmentRequestsAction,
} from "@/app/admin/security/actions";
import { resetFingerprintAction } from "@/app/admin/students/actions";

describe("Hadarni Unified QR/TOTP, Challenge Race, Enrollment Governance & Attestation Suite", () => {
  beforeEach(() => {
    vi.useRealTimers();
    envState.authUserId = INSTRUCTOR_A;
    envState.authRole = "authenticated";
    envState.cookieOwner = "browser-1";
    envState.cookieJars.clear();
    envState.rateBuckets.clear();
    envState.instructors.clear();
    envState.courses.clear();
    envState.sessions.clear();
    envState.students.clear();
    envState.enrollments = [];
    envState.attendance = [];
    envState.sessionAuthorizations.clear();
    envState.enrollmentRequests = [];
    envState.otpChallenges.clear();
    envState.webauthnChallenges.clear();
    envState.credentials = [];
    envState.sessionUses.clear();
    envState.recoveryRequests = [];
    envState.securityEvents = [];

    envState.instructors.set(INSTRUCTOR_A, { id: INSTRUCTOR_A, account_status: "active", name: "Dr. A" });
    envState.instructors.set(INSTRUCTOR_B, { id: INSTRUCTOR_B, account_status: "active", name: "Dr. B" });
    envState.courses.set(COURSE_A, { id: COURSE_A, instructor_id: INSTRUCTOR_A, title: "Course A", archived_at: null });
    envState.courses.set(COURSE_B, { id: COURSE_B, instructor_id: INSTRUCTOR_B, title: "Course B", archived_at: null });

    const sA1 = generateSecret();
    const sA2 = generateSecret();
    const sB1 = generateSecret();
    envState.sessions.set(SESSION_A1, { id: SESSION_A1, course_id: COURSE_A, instructor_id: INSTRUCTOR_A, is_active: true, opened_at: new Date().toISOString(), closed_at: null, secret_key: sA1 });
    envState.sessions.set(SESSION_A2, { id: SESSION_A2, course_id: COURSE_A, instructor_id: INSTRUCTOR_A, is_active: true, opened_at: new Date().toISOString(), closed_at: null, secret_key: sA2 });
    envState.sessions.set(SESSION_B1, { id: SESSION_B1, course_id: COURSE_B, instructor_id: INSTRUCTOR_B, is_active: true, opened_at: new Date().toISOString(), closed_at: null, secret_key: sB1 });

    envState.students.set(STUDENT_A1, { id: STUDENT_A1, instructor_id: INSTRUCTOR_A, student_code: "A001", name: "Student A1", is_active: true, device_fingerprint: null, has_webauthn_credential: false });
    envState.students.set(STUDENT_A2, { id: STUDENT_A2, instructor_id: INSTRUCTOR_A, student_code: "A002", name: "Student A2", is_active: true, device_fingerprint: null, has_webauthn_credential: false });
    envState.students.set(STUDENT_B1, { id: STUDENT_B1, instructor_id: INSTRUCTOR_B, student_code: "A001", name: "Student B1", is_active: true, device_fingerprint: null, has_webauthn_credential: false });

    envState.enrollments.push(
      { course_id: COURSE_A, student_id: STUDENT_A1, instructor_id: INSTRUCTOR_A, removed_at: null },
      { course_id: COURSE_A, student_id: STUDENT_A2, instructor_id: INSTRUCTOR_A, removed_at: null },
      { course_id: COURSE_B, student_id: STUDENT_B1, instructor_id: INSTRUCTOR_B, removed_at: null }
    );
  });

  it("QR & Continuation (#1-#10): allows renewal & submission after original QR expires, prevents identity/session/workspace switching", async () => {
    const t0 = 60_000_000 * 30_000 + 5_000;
    vi.useFakeTimers();
    vi.setSystemTime(t0);
    for (const sid of [SESSION_A1, SESSION_A2, SESSION_B1]) {
      envState.sessions.get(sid)!.opened_at = new Date(t0).toISOString();
    }

    const secretA1 = envState.sessions.get(SESSION_A1)!.secret_key;
    const validQr = generateQrToken(secretA1, SESSION_A1, t0);

    // 1. Initial admission succeeds & sets HttpOnly scoped cookie
    const initA1 = await getSessionOptions(SESSION_A1, "A001", validQr, { webAuthnSupported: false });
    expect(initA1.options).toHaveLength(4);
    expect(initA1.continuationExpiresAtMs).toBeGreaterThan(t0);

    const cookieNameA1 = buildContinuationCookieName(SESSION_A1, STUDENT_A1);
    const cookieEntry = getJar().get(cookieNameA1);
    expect(cookieEntry?.value).toBeTruthy();
    expect(cookieEntry?.opts?.httpOnly).toBe(true);
    expect(cookieEntry?.opts?.sameSite).toBe("lax");
    expect(cookieEntry?.opts?.path).toBe(`/attend/${SESSION_A1}`);

    // 5. Advance 125 seconds (>60s QR expiry!) -> A001 still renews options with null qt (or expired authentic qt)
    vi.setSystemTime(t0 + 125_000);
    const renewedA1 = await getSessionOptions(SESSION_A1, "A001", null, { webAuthnSupported: false });
    expect(renewedA1.options).toHaveLength(4);
    expect(renewedA1.timing?.periodSeconds).toBe(30);

    // 4. Forged HMAC rejected even when valid continuation cookie exists in jar!
    const forgedAttempt = await getSessionOptions(SESSION_A1, "A001", `${validQr.split(".")[0]}.0000000000000000`, {
      webAuthnSupported: false,
    });
    expect(forgedAttempt.requiresQrRescan).toBe(true);

    // 6. Same browser switching to Student A2 with expired validQr (or null) CANNOT use A1's continuation
    const switchToA2 = await getSessionOptions(SESSION_A1, "A002", validQr, { webAuthnSupported: false });
    expect(switchToA2.requiresQrRescan).toBe(true);

    // 7. Even copying A1's raw cookie into A2's cookie name fails IDENTITY_MISMATCH on DB!
    getJar().set(buildContinuationCookieName(SESSION_A1, STUDENT_A2), { value: cookieEntry!.value });
    const stolenCookieSwitch = await getSessionOptions(SESSION_A1, "A002", null, { webAuthnSupported: false });
    expect(stolenCookieSwitch.requiresQrRescan).toBe(true);
    expect(envState.securityEvents.some((e) => e.event_type === "CONTINUATION_DENIED")).toBe(true);

    // 8. Cannot cross sessions or workspaces
    const crossSession = await getSessionOptions(SESSION_A2, "A001", null, { webAuthnSupported: false });
    expect(crossSession.requiresQrRescan).toBe(true);
    const crossWorkspace = await getSessionOptions(SESSION_B1, "A001", null, { webAuthnSupported: false });
    expect(crossWorkspace.requiresQrRescan).toBe(true);

    // 9 & 10. Revoking continuation causes clean requiresQrRescan rejection (never accepts stale qt)
    const authRec = Array.from(envState.sessionAuthorizations.values()).find((r) => r.student_id === STUDENT_A1)!;
    authRec.revoked_at = new Date().toISOString();
    const afterRevoke = await getSessionOptions(SESSION_A1, "A001", validQr, { webAuthnSupported: false });
    expect(afterRevoke.requiresQrRescan).toBe(true);

    // Re-enter with fresh QR, submit cleanly after QR expires
    const freshQr = generateQrToken(secretA1, SESSION_A1, Date.now());
    const reAdmit = await getSessionOptions(SESSION_A1, "A001", freshQr, { webAuthnSupported: false });
    vi.setSystemTime(Date.now() + 90_000); // >60s -> QR expired
    const postExpireOpts = await getSessionOptions(SESSION_A1, "A001", null, { webAuthnSupported: false, forceRefresh: true });
    const otpNow = generateTOTP(secretA1, getCurrentTimeStep(Date.now()));
    const submitOk = await submitAttendance(SESSION_A1, "A001", otpNow, postExpireOpts.challengeId!, null);
    expect(submitOk).toEqual({ success: true, status: "RECORDED" });
    expect(reAdmit.options).toHaveLength(4);
  });

  it("TOTP, Races & Projector (#11-#21): enforces 30s period, bounded 15s grace, in-flight lock, and replay safety", async () => {
    expect(OTP_PERIOD).toBe(30);
    expect(CHALLENGE_TTL_MS).toBe(45_000);
    expect(CHALLENGE_POST_BOUNDARY_GRACE_MS).toBe(15_000);

    const step = 60_000_000;
    const stepStart = step * 30_000;
    const tIssued = stepStart + 25_000; // 5s before boundary
    vi.useFakeTimers();
    vi.setSystemTime(tIssued);
    for (const sid of [SESSION_A1, SESSION_A2, SESSION_B1]) {
      envState.sessions.get(sid)!.opened_at = new Date(tIssued).toISOString();
    }

    const secretA1 = envState.sessions.get(SESSION_A1)!.secret_key;
    const qr = generateQrToken(secretA1, SESSION_A1, tIssued);
    const opts1 = await getSessionOptions(SESSION_A1, "A001", qr, { webAuthnSupported: false });
    expect(opts1.timing?.remainingSeconds).toBe(5);
    expect(opts1.timing?.challengeExpiresAtMs).toBe(stepStart + 45_000);

    // #16 Routine poll in same step reuses exact active challengeId without clobbering it
    const optsPoll = await getSessionOptions(SESSION_A1, "A001", null, { webAuthnSupported: false });
    expect(optsPoll.challengeId).toBe(opts1.challengeId);

    // #17 While active challenge is marked in-flight (e.g. WebAuthn prompt / submit),
    // even forceRefresh across boundary returns existing in-flight challenge + logs CHALLENGE_CONFLICT!
    envState.otpChallenges.get(opts1.challengeId!)!.in_flight_at = new Date(tIssued).toISOString();
    vi.setSystemTime(stepStart + 32_000); // crossed 30s boundary (2s into grace!)
    const duringInFlight = await getSessionOptions(SESSION_A1, "A001", null, { webAuthnSupported: false, forceRefresh: true });
    expect(duringInFlight.challengeId).toBe(opts1.challengeId);
    expect(envState.securityEvents.some((e) => e.event_type === "CHALLENGE_CONFLICT")).toBe(true);

    // Clear in-flight and verify #14 bounded 15s grace works for original step's OTP,
    // while #15 wrong/next-step OTP is rejected
    envState.otpChallenges.get(opts1.challengeId!)!.in_flight_at = null;
    const otpStep0 = generateTOTP(secretA1, step);
    const otpStep1 = generateTOTP(secretA1, step + 1);
    expect(validateTOTPForChallenge(secretA1, otpStep0, step, stepStart + 44_000, stepStart + 45_000)).toBe(true);
    if (otpStep1 !== otpStep0) {
      expect(validateTOTPForChallenge(secretA1, otpStep1, step, stepStart + 32_000, stepStart + 45_000)).toBe(false);
    }

    // #18 & #19 & #20 Concurrent submissions on same challengeId: only 1 records; second is idempotent ALREADY_ATTENDED
    const [r1, r2] = await Promise.all([
      submitAttendance(SESSION_A1, "A001", otpStep0, opts1.challengeId!, null),
      submitAttendance(SESSION_A1, "A001", otpStep0, opts1.challengeId!, null),
    ]);
    expect([r1.success, r2.success].filter(Boolean)).toHaveLength(1);
    expect(envState.attendance.filter((a) => a.student_id === STUDENT_A1)).toHaveLength(1);

    // #21 Instructor projector reflects current 30s step & server timing
    const proj = await getSessionOtpAction(SESSION_A1);
    expect("otp" in proj).toBe(true);
    if ("otp" in proj && proj.otp) {
      expect(proj.otp).toBe(otpStep1);
      expect(proj.timing?.periodSeconds).toBe(30);
      expect(proj.remainingSeconds).toBeGreaterThanOrEqual(1);
    }
  });

  it("First Enrollment Governance & Recovery (#22-#32): requires exact instructor approval, single-use, workspace isolation & recovery audit", async () => {
    const secretA1 = envState.sessions.get(SESSION_A1)!.secret_key;
    const qrA1 = generateQrToken(secretA1, SESSION_A1);

    // #22 Without approval, getSessionOptions gates registration & direct RPC registration fails
    const gated = await getSessionOptions(SESSION_A1, "A001", qrA1, { webAuthnSupported: true });
    expect(gated.requiresFirstEnrollmentApproval).toBe(true);
    expect(gated.requiresWebAuthnRegistration).toBeUndefined();

    const directRegFail = await registerStudentWebAuthnAction(
      SESSION_A1,
      "A001",
      qrA1,
      crypto.randomUUID(),
      buildRegistrationPayload({ challenge: crypto.randomBytes(32).toString("base64url") }).payload
    );
    expect("error" in directRegFail).toBe(true);

    // Student requests first enrollment
    const reqRes = await requestFirstEnrollmentApprovalAction(SESSION_A1, "A001", qrA1);
    expect("success" in reqRes && reqRes.success).toBe(true);
    if (!("success" in reqRes)) return;

    // #37 & #38 Instructor B & anon CANNOT read or approve Instructor A's request
    envState.authRole = "anon";
    const anonList = await getInstructorEnrollmentRequestsAction();
    expect(anonList.ok).toBe(false);
    const anonApprove = await decideFirstEnrollmentRequestAction(reqRes.requestId, "approved");
    expect("error" in anonApprove).toBe(true);

    envState.authRole = "authenticated";
    envState.authUserId = INSTRUCTOR_B;
    const instBList = await getInstructorEnrollmentRequestsAction();
    expect(instBList.ok && instBList.requests).toEqual([]);
    const crossApprove = await decideFirstEnrollmentRequestAction(reqRes.requestId, "approved");
    expect("error" in crossApprove).toBe(true);

    // #23 Instructor A approves exact request -> registration unlocks
    envState.authUserId = INSTRUCTOR_A;
    const approveRes = await decideFirstEnrollmentRequestAction(reqRes.requestId, "approved");
    expect(approveRes).toMatchObject({ success: true, outcome: "APPROVED" });

    // #25 Student A2 CANNOT hijack Student A1's approval
    envState.cookieOwner = "browser-2";
    const a2Gated = await getSessionOptions(SESSION_A1, "A002", qrA1, { webAuthnSupported: true });
    expect(a2Gated.requiresFirstEnrollmentApproval).toBe(true);

    // #23 & #24 Student A1 completes registration; approval becomes consumed
    envState.cookieOwner = "browser-1";
    const regOpts = await getSessionOptions(SESSION_A1, "A001", null, { webAuthnSupported: true });
    expect(regOpts.requiresWebAuthnRegistration).toBe(true);
    const credA1 = buildRegistrationPayload({ challenge: regOpts.webauthnRegistrationOptions!.challenge });
    const regOk = await registerStudentWebAuthnAction(
      SESSION_A1,
      "A001",
      null,
      regOpts.webauthnRegistrationOptions!.challengeId,
      credA1.payload
    );
    expect(regOk).toEqual({ success: true });
    expect(envState.enrollmentRequests.find((r) => r.id === reqRes.requestId)?.status).toBe("consumed");

    // #28 Bound credential authenticates normally
    const authOpts = await getSessionOptions(SESSION_A1, "A001", null, { webAuthnSupported: true });
    expect(authOpts.webauthnAuthOptions?.allowCredentials[0]?.id).toBe(credA1.credentialId);
    const otpNow = generateTOTP(secretA1, getCurrentTimeStep(Date.now()));
    const attendOk = await submitAttendance(SESSION_A1, "A001", otpNow, authOpts.challengeId!, null, {
      challengeId: authOpts.webauthnAuthOptions!.challengeId,
      response: buildAssertion({
        credentialId: credA1.credentialId,
        privateKey: credA1.privateKey,
        challenge: authOpts.webauthnAuthOptions!.challenge,
        signCount: 2,
      }),
    });
    expect(attendOk).toEqual({ success: true, status: "RECORDED" });

    // #27 Expired enrollment approval rejected
    envState.cookieOwner = "browser-2";
    const reqA2 = await requestFirstEnrollmentApprovalAction(SESSION_A1, "A002", qrA1);
    if ("success" in reqA2 && reqA2.requestId) {
      await decideFirstEnrollmentRequestAction(reqA2.requestId, "approved");
      envState.enrollmentRequests.find((r) => r.id === reqA2.requestId)!.expires_at = new Date(Date.now() - 1000).toISOString();
      const expiredGate = await getSessionOptions(SESSION_A1, "A002", null, { webAuthnSupported: true });
      expect(expiredGate.requiresFirstEnrollmentApproval).toBe(true);
      expect(expiredGate.enrollmentStatus).toBe("expired");
    }

    // #30 & #31 & #32 Revoked credential via manual reset CANNOT use first-enrollment bypass;
    // when pending recovery exists, reset emits RECOVERY_APPROVED.
    envState.recoveryRequests.push({
      id: crypto.randomUUID(),
      instructor_id: INSTRUCTOR_A,
      student_id: STUDENT_A1,
      session_id: SESSION_A2,
      course_id: COURSE_A,
      previous_credential_row_id: envState.credentials[0]!.id,
      recovery_category: "phone_changed",
      student_reason: "تبديل الهاتف",
      status: "pending",
      created_at: new Date().toISOString(),
    });
    await resetFingerprintAction(STUDENT_A1);
    expect(envState.securityEvents.some((e) => e.event_type === "RECOVERY_APPROVED")).toBe(true);

    // Even if recovery were NOT approved (revoked only), first-enrollment request is denied with RECOVERY_REQUIRED!
    envState.recoveryRequests.forEach((r) => (r.status = "rejected"));
    envState.cookieOwner = "browser-1";
    const qrA2 = generateQrToken(envState.sessions.get(SESSION_A2)!.secret_key, SESSION_A2);
    const blockedFirstEnrollAfterRevoke = await requestFirstEnrollmentApprovalAction(SESSION_A2, "A001", qrA2);
    expect("error" in blockedFirstEnrollAfterRevoke && blockedFirstEnrollAfterRevoke.requiresRecoveryAuthorization).toBe(true);
  });

  it("Attestation (#33-#36): never marks untrusted x5c, BE=false, or android-key as hardware_backed; keeps auth working", () => {
    const ch = crypto.randomBytes(32).toString("base64url");
    const { certDer, keyPair } = buildSelfSignedEcCertDer();

    // #33 & #34 Self-signed x5c + BE=false + non-zero AAGUID -> self_attested_x5c (NEVER hardware_backed)
    const packedX5c = buildRegistrationPayload({
      challenge: ch,
      fmt: "packed",
      x5cDer: [certDer],
      signWith: keyPair.privateKey,
      backupEligible: false,
      aaguidHex: "b93fd961f2e6462fb12282002247de78",
    });
    const parsedX5c = verifyWebAuthnRegistration({
      payload: packedX5c.payload,
      expectedChallenge: ch,
      expectedOrigin: ORIGIN,
      expectedRpId: RP_ID,
    });
    expect(parsedX5c.ok).toBe(true);
    if (parsedX5c.ok) {
      expect(parsedX5c.attestationStatus).not.toBe("hardware_backed");
      expect(["self_attested_x5c", "unverified"]).toContain(parsedX5c.attestationStatus);
      expect(parsedX5c.backupEligible).toBe(false);
    }

    // #35 android-key remains unsupported_format (never hardware_backed)
    const androidReg = buildRegistrationPayload({
      challenge: ch,
      fmt: "android-key",
      backupEligible: false,
    });
    const parsedAndroid = verifyWebAuthnRegistration({
      payload: androidReg.payload,
      expectedChallenge: ch,
      expectedOrigin: ORIGIN,
      expectedRpId: RP_ID,
    });
    expect(parsedAndroid.ok).toBe(true);
    if (parsedAndroid.ok) {
      expect(parsedAndroid.attestationStatus).toBe("unsupported_format");
    }
  });

  it("Enrollment Polling, Duplicate Approval Clicks & Post-QR Expiry Flow (#41-#46): handles polling without rate-limit exhaustion, duplicate clicks, rejection, and attendance challenge after registration", async () => {
    const t0 = 60_000_000 * 30_000 + 5_000;
    vi.useFakeTimers();
    vi.setSystemTime(t0);
    for (const sid of [SESSION_A1, SESSION_A2, SESSION_B1]) {
      envState.sessions.get(sid)!.opened_at = new Date(t0).toISOString();
    }

    const secretA1 = envState.sessions.get(SESSION_A1)!.secret_key;
    const qrA1 = generateQrToken(secretA1, SESSION_A1, t0);

    // 1. Student enters with valid QR -> continuation issued -> requests enrollment
    const init = await getSessionOptions(SESSION_A1, "A001", qrA1, { webAuthnSupported: true });
    expect(init.requiresFirstEnrollmentApproval).toBe(true);
    const reqRes = await requestFirstEnrollmentApprovalAction(SESSION_A1, "A001", null);
    expect("success" in reqRes && reqRes.success).toBe(true);
    if (!("success" in reqRes)) return;

    // 2. Advance past 60s QR expiry and poll status 25 times -> must NOT hit opts_stu rate limit
    vi.setSystemTime(t0 + 80_000);
    for (let i = 0; i < 25; i++) {
      const poll = await checkFirstEnrollmentStatusAction(SESSION_A1, "A001", null);
      expect(poll.ok).toBe(true);
      if (poll.ok) {
        expect(poll.status).toBe("pending");
      }
    }

    // 3. Instructor sees pending request and approves once; duplicate click returns clear error
    envState.authRole = "authenticated";
    envState.authUserId = INSTRUCTOR_A;
    const listBefore = await getInstructorEnrollmentRequestsAction(SESSION_A1);
    expect(listBefore.ok && listBefore.requests.some((r) => r.id === reqRes.requestId && r.status === "pending")).toBe(true);

    const firstClick = await decideFirstEnrollmentRequestAction(reqRes.requestId, "approved");
    expect(firstClick).toMatchObject({ success: true, outcome: "APPROVED" });

    const duplicateClick = await decideFirstEnrollmentRequestAction(reqRes.requestId, "approved");
    expect("error" in duplicateClick).toBe(true);

    // 4. Student poll immediately detects approved without page reload or QR rescan
    const pollApproved = await checkFirstEnrollmentStatusAction(SESSION_A1, "A001", null);
    expect(pollApproved.ok && pollApproved.status).toBe("approved");

    // 5. Student fetches registration challenge (bound 1-to-1) and completes registration
    const regOpts = await getSessionOptions(SESSION_A1, "A001", null, { webAuthnSupported: true });
    expect(regOpts.requiresWebAuthnRegistration).toBe(true);
    expect(regOpts.enrollmentRequestId).toBe(reqRes.requestId);

    const cred = buildRegistrationPayload({ challenge: regOpts.webauthnRegistrationOptions!.challenge });
    const regRes = await registerStudentWebAuthnAction(
      SESSION_A1,
      "A001",
      null,
      regOpts.webauthnRegistrationOptions!.challengeId,
      cred.payload
    );
    expect(regRes).toEqual({ success: true });

    // 6. Immediately fetches OTP + auth challenge + completes attendance submission
    const postRegOpts = await getSessionOptions(SESSION_A1, "A001", null, { webAuthnSupported: true, forceRefresh: true });
    expect(postRegOpts.options).toHaveLength(4);
    expect(postRegOpts.challengeId).toBeTruthy();
    expect(postRegOpts.webauthnAuthOptions?.allowCredentials[0]?.id).toBe(cred.credentialId);

    const otpNow = generateTOTP(secretA1, getCurrentTimeStep(Date.now()));
    const attendRes = await submitAttendance(SESSION_A1, "A001", otpNow, postRegOpts.challengeId!, null, {
      challengeId: postRegOpts.webauthnAuthOptions!.challengeId,
      response: buildAssertion({
        credentialId: cred.credentialId,
        privateKey: cred.privateKey,
        challenge: postRegOpts.webauthnAuthOptions!.challenge,
        signCount: 2,
      }),
    });
    expect(attendRes).toEqual({ success: true, status: "RECORDED" });

    // 7. Rejected request for Student A2 cannot register
    envState.cookieOwner = "browser-2";
    const freshQrA2 = generateQrToken(secretA1, SESSION_A1, Date.now());
    const initA2 = await getSessionOptions(SESSION_A1, "A002", freshQrA2, { webAuthnSupported: true });
    expect(initA2.requiresFirstEnrollmentApproval).toBe(true);
    const reqA2 = await requestFirstEnrollmentApprovalAction(SESSION_A1, "A002", null);
    if ("success" in reqA2 && reqA2.requestId) {
      const rejRes = await decideFirstEnrollmentRequestAction(reqA2.requestId, "rejected");
      expect(rejRes).toMatchObject({ success: true, outcome: "REJECTED" });
      const pollRejected = await checkFirstEnrollmentStatusAction(SESSION_A1, "A002", null);
      expect(pollRejected.ok && pollRejected.status).toBe("rejected");
      const blockedOpts = await getSessionOptions(SESSION_A1, "A002", null, { webAuthnSupported: true });
      expect(blockedOpts.requiresFirstEnrollmentApproval).toBe(true);
      expect(blockedOpts.requiresWebAuthnRegistration).toBeUndefined();
    }
  });

  it("Duplicate Attendance Feedback (#47-#53): returns ALREADY_RECORDED distinctly on repeat/refresh/concurrent submits while scoping strictly to (student, session)", async () => {
    const t0 = 60_000_000 * 30_000 + 5_000;
    vi.useFakeTimers();
    vi.setSystemTime(t0);
    for (const sid of [SESSION_A1, SESSION_A2, SESSION_B1]) {
      envState.sessions.get(sid)!.opened_at = new Date(t0).toISOString();
    }

    const secretA1 = envState.sessions.get(SESSION_A1)!.secret_key;
    const secretA2 = envState.sessions.get(SESSION_A2)!.secret_key;
    const qrA1 = generateQrToken(secretA1, SESSION_A1, t0);

    // First valid submission by Student A1 in SESSION_A1 -> RECORDED
    const opts1 = await getSessionOptions(SESSION_A1, "A001", qrA1, { webAuthnSupported: false });
    expect(opts1.options).toHaveLength(4);
    const otp1 = generateTOTP(secretA1, getCurrentTimeStep(t0));
    const firstSubmit = await submitAttendance(SESSION_A1, "A001", otp1, opts1.challengeId!, null);
    expect(firstSubmit).toEqual({ success: true, status: "RECORDED" });
    expect(envState.attendance.filter((a) => a.session_id === SESSION_A1 && a.student_id === STUDENT_A1)).toHaveLength(1);

    // Second submission by same student in same session -> ALREADY_RECORDED & friendly Arabic message
    const dupSubmit = await submitAttendance(SESSION_A1, "A001", otp1, opts1.challengeId!, null);
    expect(dupSubmit).toEqual({
      success: false,
      status: "ALREADY_RECORDED",
      alreadyAttended: true,
      error: "تم تسجيل حضورك مسبقًا لهذه الجلسة.",
    });

    // Refresh / repeated getSessionOptions -> ALREADY_RECORDED & friendly Arabic message
    const refreshOpts = await getSessionOptions(SESSION_A1, "A001", qrA1, { webAuthnSupported: false });
    expect(refreshOpts).toEqual({
      status: "ALREADY_RECORDED",
      alreadyAttended: true,
      message: "تم تسجيل حضورك مسبقًا لهذه الجلسة.",
    });

    // Same student in a DIFFERENT session (SESSION_A2) -> normal attendance flow (RECORDED)
    const qrA2 = generateQrToken(secretA2, SESSION_A2, t0);
    const optsA2 = await getSessionOptions(SESSION_A2, "A001", qrA2, { webAuthnSupported: false });
    expect(optsA2.options).toHaveLength(4);
    const otpA2 = generateTOTP(secretA2, getCurrentTimeStep(t0));
    const otherSessionRes = await submitAttendance(SESSION_A2, "A001", otpA2, optsA2.challengeId!, null);
    expect(otherSessionRes).toEqual({ success: true, status: "RECORDED" });

    // Different student (A002) in SESSION_A1 -> concurrent double-submit yields 1 RECORDED + 1 ALREADY_RECORDED
    envState.cookieOwner = "browser-2";
    const optsStu2 = await getSessionOptions(SESSION_A1, "A002", qrA1, { webAuthnSupported: false });
    expect(optsStu2.options).toHaveLength(4);
    const [resOne, resTwo] = await Promise.all([
      submitAttendance(SESSION_A1, "A002", otp1, optsStu2.challengeId!, null),
      submitAttendance(SESSION_A1, "A002", otp1, optsStu2.challengeId!, null),
    ]);
    const outcomes = [resOne, resTwo];
    expect(outcomes.filter((r) => r.success)).toHaveLength(1);
    expect(outcomes.filter((r) => r.status === "ALREADY_RECORDED" && r.error === "تم تسجيل حضورك مسبقًا لهذه الجلسة.")).toHaveLength(1);
    expect(envState.attendance.filter((a) => a.session_id === SESSION_A1 && a.student_id === STUDENT_A2)).toHaveLength(1);

    // Invalid challenge (for someone who has NOT attended, e.g. B001 or after closing session) preserves distinct errors
    envState.sessions.get(SESSION_A1)!.is_active = false;
    const closedOpts = await getSessionOptions(SESSION_A1, "A001", qrA1, { webAuthnSupported: false });
    expect(closedOpts.alreadyAttended).toBeUndefined();
    expect(closedOpts.error).toContain("إغلاق هذه الجلسة");
  });
});
