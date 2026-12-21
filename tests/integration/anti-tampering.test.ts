/**
 * Hadarni — Adversarial Anti-Tampering & Security Intelligence Test Suite
 *
 * Covers every boundary required by Section 15:
 * 1. Credential ownership & cross-student mismatch detection + HIGH alert logging
 * 2. Browser data clearing while keeping authenticator credential
 * 3. Credential deletion / no silent fallback bypass -> recovery workflow required
 * 4. Recovery workflow (student request, self-approval rejection, instructor approval,
 *    revocation, rebinding, complete history, concurrent double-approval race safety)
 * 5. Challenge protection (expired, replayed, student switch after challenge, bad origin/RP ID)
 * 6. Multi-identity abuse (behavioral correlation, risk classification, rate limits,
 *    alert grouping/dedup, strictly NO cross-instructor correlation)
 * 7. Workspace isolation (events, trust history, session report, recovery approval, review)
 * 8. Append-only audit integrity (no direct mutation/delete; review preserves original)
 * 9. Concurrency / rate limits + packed attestation assurance verification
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
  verifyWebAuthnRegistration,
  type WebAuthnRegistrationResponsePayload,
} from "@/lib/webauthn";
import { buildCredentialReference } from "@/lib/security-engine";

process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-key";
process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-secret-for-tests";
process.env.ATTENDANCE_HMAC_SECRET = "adversarial-test-hmac-secret-64";
process.env.TRUSTED_PROXY_HOPS = "1";

const RP_ID = "hadarni-staging-git-feat-ph-22a923-iamkhalid2311-4510s-projects.vercel.app";
const ORIGIN = `https://${RP_ID}`;
const INSTRUCTOR_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const INSTRUCTOR_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const COURSE_A = "10000000-0000-4000-8000-000000000001";
const COURSE_B = "10000000-0000-4000-8000-000000000002";
const SESSION_A = "30000000-0000-4000-8000-000000000001";
const SESSION_B = "30000000-0000-4000-8000-000000000002";
const STUDENT_A1 = "20000000-0000-4000-8000-000000000001";
const STUDENT_A2 = "20000000-0000-4000-8000-000000000002";
const STUDENT_B1 = "20000000-0000-4000-8000-000000000003";

// Minimal CBOR builder for ES256 registrations & packed self-attestations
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

function makeRegistration(params: {
  challenge: string;
  origin?: string;
  rpId?: string;
  credentialIdBuf?: Buffer;
  signCount?: number;
  fmt?: "none" | "packed";
  tamperPackedSig?: boolean;
  backupEligible?: boolean;
}) {
  const { privateKey, publicKey } = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
  const credId = params.credentialIdBuf ?? crypto.randomBytes(32);
  const rpHash = crypto.createHash("sha256").update(params.rpId ?? RP_ID).digest();
  let flags = 0x45; // UP + UV + AT
  if (params.backupEligible) flags |= 0x18; // BE + BS
  const signCountBuf = Buffer.alloc(4);
  signCountBuf.writeUInt32BE(params.signCount ?? 1, 0);
  const aaguid = Buffer.from("00112233445566778899aabbccddeeff", "hex");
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
      origin: params.origin ?? ORIGIN,
      crossOrigin: false,
    }),
    "utf8"
  );

  let attStmtBuf = cborUInt(5, 0);
  const fmt = params.fmt ?? "none";
  if (fmt === "packed") {
    const clientDataHash = crypto.createHash("sha256").update(clientDataJSON).digest();
    const signer = crypto.createSign("SHA256");
    signer.update(Buffer.concat([authData, clientDataHash]));
    signer.end();
    const sig = signer.sign(privateKey);
    if (params.tamperPackedSig) sig[sig.length - 1] ^= 0xff;
    attStmtBuf = Buffer.concat([
      cborUInt(5, 2),
      cborText("alg"),
      cborNeg(-7),
      cborText("sig"),
      cborBytes(sig),
    ]);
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
  const payload: WebAuthnRegistrationResponsePayload = {
    id: credIdB64u,
    rawId: credIdB64u,
    clientDataJSON: clientDataJSON.toString("base64url"),
    attestationObject: attObj.toString("base64url"),
    transports: ["internal"],
    authenticatorAttachment: "platform",
  };
  return { privateKey, publicKey, credentialId: credIdB64u, payload };
}

function makeAssertion(params: {
  credentialId: string;
  privateKey: crypto.KeyObject;
  challenge: string;
  origin?: string;
  rpId?: string;
  signCount?: number;
}) {
  const rpHash = crypto.createHash("sha256").update(params.rpId ?? RP_ID).digest();
  const signCountBuf = Buffer.alloc(4);
  signCountBuf.writeUInt32BE(params.signCount ?? 2, 0);
  const authData = Buffer.concat([rpHash, Buffer.from([0x05]), signCountBuf]);
  const clientDataJSON = Buffer.from(
    JSON.stringify({
      type: "webauthn.get",
      challenge: params.challenge,
      origin: params.origin ?? ORIGIN,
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

const state = {
  currentAuthUserId: INSTRUCTOR_A,
  currentAuthRole: "authenticated" as "authenticated" | "anon",
  host: RP_ID,
  deviceToken: "browser-cookie-1",
  cookieJars: new Map<string, Map<string, string>>(),
  rateBuckets: new Map<string, number>(),
  instructors: new Map<string, { id: string; account_status: "active" | "suspended"; name: string }>(),
  courses: new Map<string, { id: string; instructor_id: string; title: string; code: string | null }>(),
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
      academic_year: string | null;
      is_active: boolean;
      device_fingerprint: string | null;
      has_device_bound: boolean;
      has_webauthn_credential: boolean;
    }
  >(),
  enrollments: new Array<{
    course_id: string;
    student_id: string;
    instructor_id: string;
    removed_at: string | null;
  }>(),
  attendance: new Array<{
    id: string;
    session_id: string;
    course_id: string;
    student_id: string;
    instructor_id: string;
    status: string;
    attendance_source: string;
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
    aaguid: string | null;
    authenticator_attachment: string | null;
    attestation_format: string;
    attestation_status: string;
    attestation_metadata: Record<string, unknown>;
    backup_eligible: boolean | null;
    backup_state: boolean | null;
    user_verified: boolean;
    created_at: string;
    last_used_at: string | null;
    last_failed_at: string | null;
    revoked_at: string | null;
    revoked_by: string | null;
    revocation_reason: string | null;
    replaces_credential_row_id: string | null;
    recovery_request_id: string | null;
  }>(),
  sessionUses: new Array<{
    session_id: string;
    credential_id: string;
    student_id: string;
    instructor_id: string;
    used_at: string;
  }>(),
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
    verification_note: string | null;
    reviewed_by: string | null;
    reviewed_at: string | null;
    completed_credential_row_id: string | null;
    completed_at: string | null;
    created_at: string;
    updated_at: string;
  }>(),
  securityEvents: new Array<{
    id: string;
    instructor_id: string;
    student_id: string | null;
    credential_row_id: string | null;
    credential_ref: string | null;
    session_id: string | null;
    course_id: string | null;
    recovery_request_id: string | null;
    event_type: string;
    risk_level: string;
    dedupe_key: string | null;
    summary: string;
    recommended_action: string | null;
    context: Record<string, unknown>;
    created_at: string;
  }>(),
  securityReviews: new Array<{
    id: string;
    event_id: string;
    instructor_id: string;
    reviewed_by: string;
    review_note: string | null;
    created_at: string;
  }>(),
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
    reviewed_by: string | null;
    reviewed_at: string | null;
    review_note: string | null;
    expires_at: string | null;
    consumed_at: string | null;
    created_at: string;
  }>(),
};

function getJar() {
  let j = state.cookieJars.get(state.deviceToken);
  if (!j) {
    j = new Map();
    state.cookieJars.set(state.deviceToken, j);
  }
  return j;
}

function makeQueryClient(scopedInstructorId: string | null) {
  const from = (table: string) => {
    const filters: Array<{ op: string; col: string; val: unknown }> = [];
    let isHead = false;
    let isCount = false;

    const getSourceRows = (): Array<Record<string, unknown>> => {
      if (table === "sessions") {
        return Array.from(state.sessions.values()).map((s) => ({
          ...s,
          courses: {
            title: state.courses.get(s.course_id)?.title ?? "",
            code: state.courses.get(s.course_id)?.code ?? null,
          },
        }));
      }
      if (table === "courses") return Array.from(state.courses.values());
      if (table === "instructors") return Array.from(state.instructors.values());
      if (table === "session_secrets") {
        return Array.from(state.sessions.values()).map((s) => ({
          session_id: s.id,
          instructor_id: s.instructor_id,
          secret_key: s.secret_key,
        }));
      }
      if (table === "students") return Array.from(state.students.values());
      if (table === "course_enrollments") return state.enrollments;
      if (table === "attendance") return state.attendance;
      if (table === "attendance_challenges") return Array.from(state.otpChallenges.values());
      if (table === "student_webauthn_credentials") return state.credentials;
      if (table === "webauthn_session_uses") return state.sessionUses;
      if (table === "passkey_recovery_requests") return state.recoveryRequests;
      if (table === "security_events") return state.securityEvents;
      if (table === "security_event_reviews") return state.securityReviews;
      if (table === "webauthn_enrollment_requests") return state.enrollmentRequests;
      return [];
    };

    const run = () => {
      let rows = getSourceRows();
      if (scopedInstructorId) {
        rows = rows.filter((r) =>
          table === "instructors" ? r.id === scopedInstructorId : r.instructor_id === scopedInstructorId
        );
      }
      rows = rows.filter((r) =>
        filters.every((f) => {
          const v = r[f.col];
          if (f.op === "eq") return v === f.val;
          if (f.op === "is") return v === f.val;
          if (f.op === "not" && f.val === null) return v !== null && v !== undefined;
          if (f.op === "gte") return String(v ?? "") >= String(f.val ?? "");
          return true;
        })
      );
      return rows;
    };

    const builder: Record<string, unknown> = {
      select: (_cols?: string, opts?: { count?: string; head?: boolean }) => {
        if (opts?.count) isCount = true;
        if (opts?.head) isHead = true;
        return builder;
      },
      order: () => builder,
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
      gte: (col: string, val: unknown) => {
        filters.push({ op: "gte", col, val });
        return builder;
      },
      update: async () => ({
        data: null,
        error: { message: "APPEND_ONLY_SECURITY_AUDIT_LOG: RLS denied direct update" },
      }),
      delete: async () => ({
        data: null,
        error: { message: "APPEND_ONLY_SECURITY_AUDIT_LOG: RLS denied direct delete" },
      }),
      insert: async () => ({
        data: null,
        error: { message: "RLS denied direct client insert" },
      }),
      maybeSingle: async () => ({ data: run()[0] ?? null, error: null }),
      single: async () => {
        const first = run()[0] ?? null;
        return { data: first, error: first ? null : { message: "NOT_FOUND" } };
      },
      then: (resolve: (val: unknown) => void) => {
        const rows = run();
        resolve({
          data: isHead ? null : rows,
          count: isCount ? rows.length : undefined,
          error: null,
        });
      },
    };
    return builder;
  };

  const rpc = async (fn: string, args: Record<string, unknown>) => {
    const callerRole = scopedInstructorId ? state.currentAuthRole : "service_role";

    if (fn === "check_and_increment_rate_limit") {
      const key = String(args.p_bucket_key);
      const max = Number(args.p_max_requests);
      const next = (state.rateBuckets.get(key) ?? 0) + 1;
      state.rateBuckets.set(key, next);
      return { data: next <= max, error: null };
    }

    if (fn === "log_security_event_internal") {
      if (callerRole !== "service_role") {
        return { data: null, error: { message: "UNAUTHORIZED_CALLER_ROLE" } };
      }
      const id = crypto.randomUUID();
      state.securityEvents.unshift({
        id,
        instructor_id: String(args.p_instructor_id),
        student_id: (args.p_student_id as string | null) ?? null,
        credential_row_id: (args.p_credential_row_id as string | null) ?? null,
        credential_ref: (args.p_credential_ref as string | null) ?? null,
        session_id: (args.p_session_id as string | null) ?? null,
        course_id: (args.p_course_id as string | null) ?? null,
        recovery_request_id: (args.p_recovery_request_id as string | null) ?? null,
        event_type: String(args.p_event_type),
        risk_level: String(args.p_risk_level),
        dedupe_key: (args.p_dedupe_key as string | null) ?? null,
        summary: String(args.p_summary),
        recommended_action: (args.p_recommended_action as string | null) ?? null,
        context: (args.p_context as Record<string, unknown>) ?? {},
        created_at: new Date().toISOString(),
      });
      return { data: id, error: null };
    }

    if (fn === "issue_student_session_authorization_atomic") {
      const id = crypto.randomUUID();
      state.sessionAuthorizations.set(id, {
        id,
        session_id: String(args.p_session_id),
        student_id: String(args.p_student_id),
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
      const sa = Array.from(state.sessionAuthorizations.values()).find(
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
      for (const sa of state.sessionAuthorizations.values()) {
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
      const hasPrior = state.credentials.some((c) => c.student_id === stid && c.instructor_id === instId);
      const hasRec = state.recoveryRequests.some((r) => r.student_id === stid && r.instructor_id === instId && r.status === "approved");
      if (hasPrior && !hasRec) return { data: null, error: { message: "RECOVERY_REQUIRED" } };
      const existing = state.enrollmentRequests.find(
        (r) => r.session_id === sid && r.student_id === stid && (r.status === "pending" || r.status === "approved")
      );
      if (existing) {
        return {
          data: [{ request_id: existing.id, outcome: existing.status === "approved" ? "ALREADY_APPROVED" : "ALREADY_PENDING", expires_at: existing.expires_at }],
          error: null,
        };
      }
      const id = crypto.randomUUID();
      const exp = new Date(Date.now() + 600_000).toISOString();
      const sess = state.sessions.get(sid);
      state.enrollmentRequests.unshift({
        id,
        instructor_id: instId,
        student_id: stid,
        session_id: sid,
        course_id: sess?.course_id ?? COURSE_A,
        status: "pending",
        bound_challenge_id: null,
        reviewed_by: null,
        reviewed_at: null,
        review_note: null,
        expires_at: exp,
        consumed_at: null,
        created_at: new Date().toISOString(),
      });
      return { data: [{ request_id: id, outcome: "CREATED", expires_at: exp }], error: null };
    }

    if (fn === "instructor_decide_enrollment_request") {
      if (!scopedInstructorId || state.currentAuthRole !== "authenticated") {
        return { data: null, error: { message: "UNAUTHORIZED_INSTRUCTOR" } };
      }
      const req = state.enrollmentRequests.find(
        (r) => r.id === args.p_request_id && r.instructor_id === scopedInstructorId
      );
      if (!req) return { data: null, error: { message: "ENROLLMENT_REQUEST_NOT_FOUND" } };
      if (req.status !== "pending") return { data: null, error: { message: "ENROLLMENT_ALREADY_DECIDED" } };
      const now = new Date().toISOString();
      const exp = new Date(Date.now() + Number(args.p_ttl_seconds ?? 180) * 1000).toISOString();
      req.reviewed_by = scopedInstructorId;
      req.reviewed_at = now;
      req.review_note = (args.p_note as string | null) ?? null;
      if (args.p_decision === "approved") {
        req.status = "approved";
        req.expires_at = exp;
        state.securityEvents.unshift({
          id: crypto.randomUUID(),
          instructor_id: scopedInstructorId,
          student_id: req.student_id,
          credential_row_id: null,
          credential_ref: null,
          session_id: req.session_id,
          course_id: req.course_id,
          recovery_request_id: null,
          event_type: "ENROLLMENT_APPROVED",
          risk_level: "LOW",
          dedupe_key: null,
          summary: "وافق المحاضر على طلب التسجيل الأول لمفتاح WebAuthn.",
          recommended_action: null,
          context: {},
          created_at: now,
        });
        return { data: [{ outcome: "APPROVED", student_id: req.student_id, session_id: req.session_id, course_id: req.course_id, expires_at: exp }], error: null };
      }
      req.status = "rejected";
      return { data: [{ outcome: "REJECTED", student_id: req.student_id, session_id: req.session_id, course_id: req.course_id, expires_at: req.expires_at }], error: null };
    }

    if (fn === "get_or_create_webauthn_challenge_atomic") {
      const stuId = String(args.p_student_id);
      const sessId = String(args.p_session_id);
      const instId = String(args.p_instructor_id);
      const flow = String(args.p_flow) as "registration" | "authentication";
      const hasCred = state.credentials.some((c) => c.student_id === stuId && !c.revoked_at);
      if (flow === "registration" && hasCred) {
        return { data: null, error: { message: "CREDENTIAL_ALREADY_BOUND" } };
      }
      if (flow === "authentication" && !hasCred) {
        return { data: null, error: { message: "CREDENTIAL_NOT_FOUND" } };
      }
      const hasRec = state.recoveryRequests.some(
        (r) => r.student_id === stuId && r.instructor_id === instId && r.status === "approved"
      );
      const hasPrior = state.credentials.some((c) => c.student_id === stuId && c.instructor_id === instId);
      let enrollReqId: string | null = null;
      if (flow === "registration") {
        if (hasPrior && !hasRec) return { data: null, error: { message: "RECOVERY_REQUIRED" } };
        if (!hasRec) {
          const req = state.enrollmentRequests.find(
            (r) => r.session_id === sessId && r.student_id === stuId && r.status === "approved" && !r.consumed_at
          );
          if (!req) return { data: null, error: { message: "ENROLLMENT_APPROVAL_REQUIRED" } };
          enrollReqId = req.id;
        }
      }
      const id = crypto.randomUUID();
      const ch = String(args.p_challenge);
      const exp = String(args.p_expires_at);
      state.webauthnChallenges.set(id, {
        id,
        session_id: sessId,
        student_id: stuId,
        instructor_id: instId,
        flow,
        challenge: ch,
        expires_at: exp,
        used_at: null,
      });
      if (enrollReqId) {
        const req = state.enrollmentRequests.find((r) => r.id === enrollReqId)!;
        req.bound_challenge_id = id;
      }
      return {
        data: [{ challenge_id: id, challenge: ch, expires_at: exp, reused: false, enrollment_request_id: enrollReqId }],
        error: null,
      };
    }

    if (fn === "create_webauthn_challenge_atomic") {
      const stuId = String(args.p_student_id);
      const flow = String(args.p_flow) as "registration" | "authentication";
      const hasCred = state.credentials.some((c) => c.student_id === stuId && !c.revoked_at);
      if (flow === "registration" && hasCred) {
        return { data: null, error: { message: "CREDENTIAL_ALREADY_BOUND" } };
      }
      if (flow === "authentication" && !hasCred) {
        return { data: null, error: { message: "CREDENTIAL_NOT_FOUND" } };
      }
      const id = crypto.randomUUID();
      state.webauthnChallenges.set(id, {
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
      const ch = state.webauthnChallenges.get(String(args.p_challenge_id));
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
          ? state.enrollmentRequests.find((r) => r.bound_challenge_id === ch.id) ?? null
          : null;
      ch.used_at = new Date().toISOString();
      return {
        data: [{ challenge: ch.challenge, expires_at: ch.expires_at, enrollment_request_id: boundReq?.id ?? null }],
        error: null,
      };
    }

    if (fn === "mark_webauthn_credential_auth_failed") {
      const cred = state.credentials.find(
        (c) =>
          c.student_id === args.p_student_id &&
          c.instructor_id === args.p_instructor_id &&
          !c.revoked_at
      );
      if (cred) cred.last_failed_at = new Date().toISOString();
      return { data: null, error: null };
    }

    if (fn === "register_student_webauthn_credential_atomic") {
      const sessionId = String(args.p_session_id);
      const studentId = String(args.p_student_id);
      const instId = String(args.p_instructor_id);
      const credId = String(args.p_credential_id);

      const sessionUse = state.sessionUses.find(
        (u) => u.session_id === sessionId && u.credential_id === credId
      );
      if (sessionUse && sessionUse.student_id !== studentId) {
        return { data: null, error: { message: "CREDENTIAL_SESSION_CONFLICT" } };
      }
      if (state.credentials.some((c) => c.student_id === studentId && !c.revoked_at)) {
        return { data: null, error: { message: "CREDENTIAL_ALREADY_BOUND" } };
      }
      if (state.credentials.some((c) => c.credential_id === credId && !c.revoked_at)) {
        return { data: null, error: { message: "CREDENTIAL_ID_CONFLICT" } };
      }

      const approvedRec = state.recoveryRequests.find(
        (r) => r.student_id === studentId && r.instructor_id === instId && r.status === "approved"
      );
      const enrollReq = args.p_enrollment_request_id
        ? state.enrollmentRequests.find((r) => r.id === args.p_enrollment_request_id)
        : null;
      if (!approvedRec) {
        if (!enrollReq || enrollReq.status !== "approved" || enrollReq.consumed_at || enrollReq.bound_challenge_id !== args.p_webauthn_challenge_id) {
          return { data: null, error: { message: "ENROLLMENT_APPROVAL_REQUIRED" } };
        }
        enrollReq.status = "consumed";
        enrollReq.consumed_at = new Date().toISOString();
      }
      const prevRevoked = state.credentials.find(
        (c) => c.student_id === studentId && c.instructor_id === instId && c.revoked_at
      );

      const rowId = crypto.randomUUID();
      const now = new Date().toISOString();
      state.credentials.push({
        id: rowId,
        student_id: studentId,
        instructor_id: instId,
        credential_id: credId,
        public_key_spki: String(args.p_public_key_spki),
        algorithm: Number(args.p_algorithm),
        sign_count: Number(args.p_sign_count),
        transports: (args.p_transports as string[] | null) ?? null,
        aaguid: (args.p_aaguid as string | null) ?? null,
        authenticator_attachment: (args.p_authenticator_attachment as string | null) ?? null,
        attestation_format: String(args.p_attestation_format ?? "none"),
        attestation_status: String(args.p_attestation_status ?? "unavailable"),
        attestation_metadata: (args.p_attestation_metadata as Record<string, unknown>) ?? {},
        backup_eligible:
          typeof args.p_backup_eligible === "boolean" ? args.p_backup_eligible : null,
        backup_state: typeof args.p_backup_state === "boolean" ? args.p_backup_state : null,
        user_verified: Boolean(args.p_user_verified),
        created_at: now,
        last_used_at: null,
        last_failed_at: null,
        revoked_at: null,
        revoked_by: null,
        revocation_reason: null,
        replaces_credential_row_id: approvedRec?.previous_credential_row_id ?? prevRevoked?.id ?? null,
        recovery_request_id: approvedRec?.id ?? null,
      });

      if (approvedRec) {
        approvedRec.status = "completed";
        approvedRec.completed_credential_row_id = rowId;
        approvedRec.completed_at = now;
      }

      const stu = state.students.get(studentId);
      if (stu) stu.has_webauthn_credential = true;

      if (!sessionUse) {
        state.sessionUses.push({
          session_id: sessionId,
          credential_id: credId,
          student_id: studentId,
          instructor_id: instId,
          used_at: now,
        });
      }
      return { data: rowId, error: null };
    }

    if (fn === "verify_webauthn_sign_count_and_session_lock") {
      const sessionId = String(args.p_session_id);
      const studentId = String(args.p_student_id);
      const instId = String(args.p_instructor_id);
      const credId = String(args.p_credential_id);
      const newCount = Number(args.p_new_sign_count);

      const cred = state.credentials.find(
        (c) =>
          c.student_id === studentId &&
          c.instructor_id === instId &&
          c.credential_id === credId &&
          !c.revoked_at
      );
      if (!cred) return { data: "CREDENTIAL_MISMATCH", error: null };

      const existingUse = state.sessionUses.find(
        (u) => u.session_id === sessionId && u.credential_id === credId
      );
      if (existingUse && existingUse.student_id !== studentId) {
        return { data: "CREDENTIAL_SESSION_MISMATCH", error: null };
      }
      if ((cred.sign_count > 0 || newCount > 0) && newCount <= cred.sign_count) {
        return { data: "CLONED_CREDENTIAL_SUSPECTED", error: null };
      }
      const now = new Date().toISOString();
      cred.sign_count = Math.max(cred.sign_count, newCount);
      cred.last_used_at = now;
      if (!existingUse) {
        state.sessionUses.push({
          session_id: sessionId,
          credential_id: credId,
          student_id: studentId,
          instructor_id: instId,
          used_at: now,
        });
      }
      return { data: "VERIFIED", error: null };
    }

    if (fn === "get_or_create_attendance_challenge_atomic") {
      const id = crypto.randomUUID();
      state.otpChallenges.set(id, {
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
      state.otpChallenges.set(id, {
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
      const ch = state.otpChallenges.get(String(args.p_challenge_id));
      if (
        !ch ||
        ch.used_at !== null ||
        ch.student_id !== args.p_student_id ||
        ch.session_id !== args.p_session_id ||
        new Date(ch.expires_at).getTime() <= Date.now()
      ) {
        return { data: [], error: null };
      }
      ch.used_at = new Date().toISOString();
      return {
        data: [{ time_step: ch.time_step, qr_step: ch.qr_step, expires_at: ch.expires_at }],
        error: null,
      };
    }

    if (fn === "record_attendance_attempt_failure") {
      return {
        data: [{ fail_count: 1, locked_until: new Date(Date.now() + 30_000).toISOString() }],
        error: null,
      };
    }

    if (fn === "finalize_student_attendance_atomic") {
      const stu = state.students.get(String(args.p_student_id));
      if (!stu || !stu.is_active) return { data: "STUDENT_INACTIVE", error: null };
      if (!stu.device_fingerprint) {
        stu.device_fingerprint = String(args.p_device_hash);
        stu.has_device_bound = true;
      } else if (stu.device_fingerprint !== args.p_device_hash && !stu.has_webauthn_credential) {
        return { data: "DEVICE_MISMATCH", error: null };
      }
      const sess = state.sessions.get(String(args.p_session_id));
      if (
        state.attendance.some(
          (a) => a.session_id === args.p_session_id && a.student_id === stu.id
        )
      ) {
        return { data: "ALREADY_ATTENDED", error: null };
      }
      const id = crypto.randomUUID();
      state.attendance.push({
        id,
        session_id: String(args.p_session_id),
        course_id: sess?.course_id ?? COURSE_A,
        student_id: stu.id,
        instructor_id: String(args.p_instructor_id),
        status: "present",
        attendance_source: "electronic",
      });
      return { data: "RECORDED", error: null };
    }

    if (fn === "create_passkey_recovery_request_atomic") {
      const studentId = String(args.p_student_id);
      const instId = String(args.p_instructor_id);
      if (
        state.recoveryRequests.some(
          (r) => r.student_id === studentId && r.instructor_id === instId && r.status === "pending"
        )
      ) {
        return { data: null, error: { message: "RECOVERY_REQUEST_ALREADY_PENDING" } };
      }
      const sess = state.sessions.get(String(args.p_session_id));
      const activeCred = state.credentials.find(
        (c) => c.student_id === studentId && c.instructor_id === instId && !c.revoked_at
      );
      const id = crypto.randomUUID();
      const now = new Date().toISOString();
      state.recoveryRequests.unshift({
        id,
        instructor_id: instId,
        student_id: studentId,
        session_id: String(args.p_session_id),
        course_id: sess?.course_id ?? null,
        previous_credential_row_id: activeCred?.id ?? null,
        recovery_category: String(args.p_category),
        student_reason: String(args.p_reason),
        status: "pending",
        verification_note: null,
        reviewed_by: null,
        reviewed_at: null,
        completed_credential_row_id: null,
        completed_at: null,
        created_at: now,
        updated_at: now,
      });
      return { data: id, error: null };
    }

    if (fn === "instructor_decide_recovery_request") {
      if (!scopedInstructorId || state.currentAuthRole !== "authenticated") {
        return { data: null, error: { message: "UNAUTHORIZED_INSTRUCTOR" } };
      }
      const req = state.recoveryRequests.find(
        (r) => r.id === args.p_request_id && r.instructor_id === scopedInstructorId
      );
      if (!req) return { data: null, error: { message: "RECOVERY_REQUEST_NOT_FOUND" } };
      if (req.status !== "pending") {
        return { data: null, error: { message: "RECOVERY_ALREADY_DECIDED" } };
      }

      const now = new Date().toISOString();
      const decision = String(args.p_decision);
      req.verification_note = (args.p_verification_note as string | null) ?? null;
      req.reviewed_by = scopedInstructorId;
      req.reviewed_at = now;
      req.updated_at = now;

      if (decision === "approved") {
        req.status = "approved";
        const activeCred = state.credentials.find(
          (c) =>
            c.student_id === req.student_id &&
            c.instructor_id === scopedInstructorId &&
            !c.revoked_at
        );
        if (activeCred) {
          activeCred.revoked_at = now;
          activeCred.revoked_by = scopedInstructorId;
          activeCred.revocation_reason = "recovery_approved";
          state.securityEvents.unshift({
            id: crypto.randomUUID(),
            instructor_id: scopedInstructorId,
            student_id: req.student_id,
            credential_row_id: activeCred.id,
            credential_ref: buildCredentialReference(activeCred.credential_id),
            session_id: req.session_id,
            course_id: req.course_id,
            recovery_request_id: req.id,
            event_type: "CREDENTIAL_REVOKED",
            risk_level: "LOW",
            dedupe_key: null,
            summary: "تم إلغاء مفتاح الجهاز السابق بناءً على موافقة الاستعادة.",
            recommended_action: null,
            context: { reason: "recovery_approved" },
            created_at: now,
          });
        }
        const stu = state.students.get(req.student_id);
        if (stu) {
          stu.has_webauthn_credential = false;
          stu.device_fingerprint = null;
          stu.has_device_bound = false;
        }
        state.securityEvents.unshift({
          id: crypto.randomUUID(),
          instructor_id: scopedInstructorId,
          student_id: req.student_id,
          credential_row_id: activeCred?.id ?? null,
          credential_ref: null,
          session_id: req.session_id,
          course_id: req.course_id,
          recovery_request_id: req.id,
          event_type: "RECOVERY_APPROVED",
          risk_level: "LOW",
          dedupe_key: null,
          summary: "وافق المحاضر على طلب استعادة وإعادة ربط مفتاح الجهاز.",
          recommended_action: null,
          context: { category: req.recovery_category },
          created_at: now,
        });
        return { data: "APPROVED", error: null };
      } else {
        req.status = "rejected";
        state.securityEvents.unshift({
          id: crypto.randomUUID(),
          instructor_id: scopedInstructorId,
          student_id: req.student_id,
          credential_row_id: null,
          credential_ref: null,
          session_id: req.session_id,
          course_id: req.course_id,
          recovery_request_id: req.id,
          event_type: "RECOVERY_REJECTED",
          risk_level: "MEDIUM",
          dedupe_key: null,
          summary: "تم رفض طلب الاستعادة من المحاضر.",
          recommended_action: null,
          context: {},
          created_at: now,
        });
        return { data: "REJECTED", error: null };
      }
    }

    if (fn === "instructor_review_security_event") {
      if (!scopedInstructorId || state.currentAuthRole !== "authenticated") {
        return { data: null, error: { message: "UNAUTHORIZED_INSTRUCTOR" } };
      }
      const ev = state.securityEvents.find(
        (e) => e.id === args.p_event_id && e.instructor_id === scopedInstructorId
      );
      if (!ev) return { data: null, error: { message: "SECURITY_EVENT_NOT_FOUND" } };

      const targets =
        args.p_mark_group && ev.dedupe_key
          ? state.securityEvents.filter(
              (e) => e.instructor_id === scopedInstructorId && e.dedupe_key === ev.dedupe_key
            )
          : [ev];
      let added = 0;
      for (const t of targets) {
        if (!state.securityReviews.some((r) => r.event_id === t.id)) {
          state.securityReviews.push({
            id: crypto.randomUUID(),
            event_id: t.id,
            instructor_id: scopedInstructorId,
            reviewed_by: scopedInstructorId,
            review_note: (args.p_review_note as string | null) ?? null,
            created_at: new Date().toISOString(),
          });
          added++;
        }
      }
      return { data: added, error: null };
    }

    return { data: null, error: null };
  };

  return { from, rpc };
}

vi.mock("next/cache", () => ({
  revalidatePath: () => undefined,
}));

vi.mock("next/headers", () => ({
  headers: async () => ({
    get: (name: string) => {
      const n = name.toLowerCase();
      if (n === "host" || n === "x-forwarded-host") return state.host;
      if (n === "x-forwarded-proto") return "https";
      if (n === "x-forwarded-for") return "198.51.100.88";
      return null;
    },
  }),
  cookies: async () => ({
    get: (name: string) => {
      const v = getJar().get(name);
      return v !== undefined ? { value: v } : undefined;
    },
    set: (name: string, value: string) => {
      getJar().set(name, value);
    },
  }),
}));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminSupabaseClient: () => makeQueryClient(null),
}));

vi.mock("@/lib/supabase/server", () => ({
  createServerSupabaseClient: async () => {
    const client = makeQueryClient(state.currentAuthUserId);
    return {
      ...client,
      auth: {
        getUser: async () => {
          if (state.currentAuthRole !== "authenticated") {
            return { data: { user: null }, error: { message: "NOT_AUTH" } };
          }
          return {
            data: { user: { id: state.currentAuthUserId, email: "inst@hadarni.edu" } },
            error: null,
          };
        },
      },
    };
  },
}));

import {
  getSessionOptions,
  registerStudentWebAuthnAction,
  requestFirstEnrollmentApprovalAction,
  requestStudentRecoveryAction,
  submitAttendance,
} from "@/app/actions/attendance";
import {
  decideFirstEnrollmentRequestAction,
  decideRecoveryRequestAction,
  getInstructorSecurityDashboardAction,
  getSessionSecurityReportAction,
  getStudentTrustHistoryAction,
  reviewSecurityAlertAction,
} from "@/app/admin/security/actions";

describe("Hadarni Adversarial Anti-Tampering & Security Intelligence Suite", () => {
  beforeEach(() => {
    state.currentAuthUserId = INSTRUCTOR_A;
    state.currentAuthRole = "authenticated";
    state.host = RP_ID;
    state.deviceToken = "browser-cookie-1";
    state.cookieJars.clear();
    state.rateBuckets.clear();
    state.instructors.clear();
    state.courses.clear();
    state.sessions.clear();
    state.students.clear();
    state.enrollments = [];
    state.attendance = [];
    state.otpChallenges.clear();
    state.webauthnChallenges.clear();
    state.credentials = [];
    state.sessionUses = [];
    state.recoveryRequests = [];
    state.securityEvents = [];
    state.securityReviews = [];
    state.sessionAuthorizations.clear();
    state.enrollmentRequests = [];

    state.instructors.set(INSTRUCTOR_A, {
      id: INSTRUCTOR_A,
      account_status: "active",
      name: "Dr. Alice",
    });
    state.instructors.set(INSTRUCTOR_B, {
      id: INSTRUCTOR_B,
      account_status: "active",
      name: "Dr. Bob",
    });
    state.courses.set(COURSE_A, {
      id: COURSE_A,
      instructor_id: INSTRUCTOR_A,
      title: "Security 101",
      code: "SEC101",
    });
    state.courses.set(COURSE_B, {
      id: COURSE_B,
      instructor_id: INSTRUCTOR_B,
      title: "Networks 202",
      code: "NET202",
    });
    state.sessions.set(SESSION_A, {
      id: SESSION_A,
      course_id: COURSE_A,
      instructor_id: INSTRUCTOR_A,
      is_active: true,
      opened_at: new Date().toISOString(),
      closed_at: null,
      secret_key: generateSecret(),
    });
    state.sessions.set(SESSION_B, {
      id: SESSION_B,
      course_id: COURSE_B,
      instructor_id: INSTRUCTOR_B,
      is_active: true,
      opened_at: new Date().toISOString(),
      closed_at: null,
      secret_key: generateSecret(),
    });

    // Note: Same student_code "STU100" exists independently under Instructor A and Instructor B (Model A)
    state.students.set(STUDENT_A1, {
      id: STUDENT_A1,
      instructor_id: INSTRUCTOR_A,
      student_code: "STU100",
      name: "Ahmed A1",
      academic_year: "4",
      is_active: true,
      device_fingerprint: null,
      has_device_bound: false,
      has_webauthn_credential: false,
    });
    state.students.set(STUDENT_A2, {
      id: STUDENT_A2,
      instructor_id: INSTRUCTOR_A,
      student_code: "STU200",
      name: "Sara A2",
      academic_year: "4",
      is_active: true,
      device_fingerprint: null,
      has_device_bound: false,
      has_webauthn_credential: false,
    });
    state.students.set(STUDENT_B1, {
      id: STUDENT_B1,
      instructor_id: INSTRUCTOR_B,
      student_code: "STU100",
      name: "Mona B1",
      academic_year: "4",
      is_active: true,
      device_fingerprint: null,
      has_device_bound: false,
      has_webauthn_credential: false,
    });

    state.enrollments.push(
      { course_id: COURSE_A, student_id: STUDENT_A1, instructor_id: INSTRUCTOR_A, removed_at: null },
      { course_id: COURSE_A, student_id: STUDENT_A2, instructor_id: INSTRUCTOR_A, removed_at: null },
      { course_id: COURSE_B, student_id: STUDENT_B1, instructor_id: INSTRUCTOR_B, removed_at: null }
    );
  });

  async function registerStudent(sessionId: string, studentCode: string, fmt: "none" | "packed" = "none") {
    const sess = state.sessions.get(sessionId)!;
    const qrToken = generateQrToken(sess.secret_key, sessionId);
    const stu = Array.from(state.students.values()).find(
      (s) => s.instructor_id === sess.instructor_id && s.student_code === studentCode
    )!;
    const hasRec = state.recoveryRequests.some(
      (r) => r.student_id === stu.id && r.instructor_id === sess.instructor_id && r.status === "approved"
    );
    if (!hasRec) {
      const reqRes = await requestFirstEnrollmentApprovalAction(sessionId, studentCode, qrToken);
      expect("success" in reqRes && reqRes.success).toBe(true);
      if ("success" in reqRes && reqRes.requestId) {
        const prevInst = state.currentAuthUserId;
        state.currentAuthUserId = sess.instructor_id;
        await decideFirstEnrollmentRequestAction(reqRes.requestId, "approved");
        state.currentAuthUserId = prevInst;
      }
    }
    const opts = await getSessionOptions(sessionId, studentCode, qrToken, { webAuthnSupported: true });
    expect(opts.requiresWebAuthnRegistration).toBe(true);
    const reg = makeRegistration({ challenge: opts.webauthnRegistrationOptions!.challenge, fmt });
    const regRes = await registerStudentWebAuthnAction(
      sessionId,
      studentCode,
      qrToken,
      opts.webauthnRegistrationOptions!.challengeId,
      reg.payload
    );
    expect(regRes).toEqual({ success: true });
    return { qrToken, reg };
  }

  it("1. Enforces credential ownership and logs HIGH CREDENTIAL_IDENTITY_MISMATCH + instructor alert when using A's credential for B", async () => {
    const { qrToken, reg: regA } = await registerStudent(SESSION_A, "STU100");
    await registerStudent(SESSION_A, "STU200");

    // Student A1 authenticates successfully
    const optsA = await getSessionOptions(SESSION_A, "STU100", qrToken, { webAuthnSupported: true });
    const otp = generateTOTP(state.sessions.get(SESSION_A)!.secret_key, getCurrentTimeStep());
    const okA = await submitAttendance(SESSION_A, "STU100", otp, optsA.challengeId!, qrToken, {
      challengeId: optsA.webauthnAuthOptions!.challengeId,
      response: makeAssertion({
        credentialId: regA.credentialId,
        privateKey: regA.privateKey,
        challenge: optsA.webauthnAuthOptions!.challenge,
        signCount: 2,
      }),
    });
    expect(okA).toEqual({ success: true, status: "RECORDED" });

    // Clear browser cookie and try submitting Student A2 ("STU200") using Student A1's credential
    state.deviceToken = "cleared-browser-cookie";
    const optsB = await getSessionOptions(SESSION_A, "STU200", qrToken, { webAuthnSupported: true });
    const mismatchAttempt = await submitAttendance(
      SESSION_A,
      "STU200",
      otp,
      optsB.challengeId!,
      qrToken,
      {
        challengeId: optsB.webauthnAuthOptions!.challengeId,
        response: makeAssertion({
          credentialId: regA.credentialId,
          privateKey: regA.privateKey,
          challenge: optsB.webauthnAuthOptions!.challenge,
          signCount: 3,
        }),
      }
    );
    expect(mismatchAttempt.success).toBe(false);

    const dash = await getInstructorSecurityDashboardAction({ riskLevel: "HIGH" });
    expect(dash.events.some((e) => e.event_type === "CREDENTIAL_IDENTITY_MISMATCH")).toBe(true);
    expect(
      dash.events.some((e) => e.event_type === "MULTI_IDENTITY_ATTEMPT")
    ).toBe(true);
    expect(dash.metrics.unreviewedAlerts).toBeGreaterThanOrEqual(1);
  });

  it("2. Keeps server-side credential ownership enforced even after clearing browser cookies/storage", async () => {
    const { qrToken, reg } = await registerStudent(SESSION_A, "STU100");

    // Wipe browser cookies completely (simulating clearing Chrome/Safari site data)
    state.cookieJars.clear();
    state.deviceToken = "fresh-wiped-browser";

    // Fetching options still requires Student A1's bound WebAuthn credential (no re-registration allowed)
    const opts = await getSessionOptions(SESSION_A, "STU100", qrToken, { webAuthnSupported: true });
    expect(opts.requiresWebAuthnRegistration).toBeUndefined();
    expect(opts.webauthnAuthOptions?.allowCredentials[0]?.id).toBe(reg.credentialId);

    const otp = generateTOTP(state.sessions.get(SESSION_A)!.secret_key, getCurrentTimeStep());
    const authRes = await submitAttendance(SESSION_A, "STU100", otp, opts.challengeId!, qrToken, {
      challengeId: opts.webauthnAuthOptions!.challengeId,
      response: makeAssertion({
        credentialId: reg.credentialId,
        privateKey: reg.privateKey,
        challenge: opts.webauthnAuthOptions!.challenge,
        signCount: 2,
      }),
    });
    expect(authRes).toEqual({ success: true, status: "RECORDED" });
  });

  it("3. Blocks downgrade/fingerprint bypass when credential is unavailable and requires recovery", async () => {
    const { qrToken } = await registerStudent(SESSION_A, "STU100");

    // Simulate deleted passkey / browser claiming WebAuthn unsupported
    const downgrade = await getSessionOptions(SESSION_A, "STU100", qrToken, {
      webAuthnSupported: false,
    });
    expect(downgrade.options).toBeUndefined();
    expect(downgrade.error).toContain("استعادة");

    expect(
      state.securityEvents.some(
        (e) =>
          e.event_type === "SUSPICIOUS_ATTENDANCE_ACTIVITY" &&
          e.context.reason === "WEBAUTHN_DOWNGRADE_BLOCKED"
      )
    ).toBe(true);
  });

  it("4. Runs full recovery workflow: student request, self-approval blocked, instructor approval, concurrent approval safety, rebinding & history", async () => {
    const { qrToken, reg: oldReg } = await registerStudent(SESSION_A, "STU100");

    // Student submits recovery request (never auto-approves)
    const reqRes = await requestStudentRecoveryAction(
      SESSION_A,
      "STU100",
      qrToken,
      "passkey_deleted",
      "تم حذف مفتاح المرور بعد تحديث الهاتف"
    );
    expect("success" in reqRes && reqRes.success).toBe(true);
    if (!("success" in reqRes)) return;

    // Duplicate concurrent pending request is blocked
    const dupReq = await requestStudentRecoveryAction(
      SESSION_A,
      "STU100",
      qrToken,
      "phone_changed",
      "طلب مكرر لنفس الطالب"
    );
    expect("error" in dupReq).toBe(true);

    // Unauthenticated student cannot approve their own recovery request
    state.currentAuthRole = "anon";
    const selfApprove = await decideRecoveryRequestAction(
      reqRes.requestId,
      "approved",
      "محاولة ذاتية"
    );
    expect("error" in selfApprove).toBe(true);

    // Active Instructor approves after independent check (concurrent second approval must fail)
    state.currentAuthRole = "authenticated";
    state.currentAuthUserId = INSTRUCTOR_A;
    const [dec1, dec2] = await Promise.all([
      decideRecoveryRequestAction(reqRes.requestId, "approved", "تم التحقق من البطاقة الجامعية"),
      decideRecoveryRequestAction(reqRes.requestId, "approved", "موافقة متزامنة"),
    ]);
    const results = [dec1, dec2];
    expect(results.filter((r) => "success" in r)).toHaveLength(1);
    expect(results.filter((r) => "error" in r)).toHaveLength(1);

    // Old credential revoked in DB; student now prompted to register new credential
    expect(state.credentials.find((c) => c.credential_id === oldReg.credentialId)?.revoked_at).toBeTruthy();
    const { reg: newReg } = await registerStudent(SESSION_A, "STU100", "packed");
    expect(newReg.credentialId).not.toBe(oldReg.credentialId);

    // Trust history & audit log record recovery, revocation, and CREDENTIAL_REBOUND
    const trust = await getStudentTrustHistoryAction(STUDENT_A1);
    expect(trust.ok).toBe(true);
    if (!trust.ok) return;
    expect(trust.data.credentials).toHaveLength(2);
    expect(trust.data.recoveryRequests[0]?.status).toBe("completed");
    expect(trust.data.securityEvents.some((e) => e.event_type === "CREDENTIAL_REBOUND")).toBe(true);
    expect(trust.data.securityEvents.some((e) => e.event_type === "CREDENTIAL_REVOKED")).toBe(true);
  });

  it("5. Rejects expired/replayed challenges, post-challenge identity switch, and wrong origin/RP ID", async () => {
    const { qrToken, reg } = await registerStudent(SESSION_A, "STU100");
    await registerStudent(SESSION_A, "STU200");

    const opts = await getSessionOptions(SESSION_A, "STU100", qrToken, { webAuthnSupported: true });
    const otp = generateTOTP(state.sessions.get(SESSION_A)!.secret_key, getCurrentTimeStep());

    // Wrong origin on assertion
    const wrongOriginAssertion = makeAssertion({
      credentialId: reg.credentialId,
      privateKey: reg.privateKey,
      challenge: opts.webauthnAuthOptions!.challenge,
      origin: "https://phishing.example.com",
    });
    const badOriginRes = await submitAttendance(
      SESSION_A,
      "STU100",
      otp,
      opts.challengeId!,
      qrToken,
      {
        challengeId: opts.webauthnAuthOptions!.challengeId,
        response: wrongOriginAssertion,
      }
    );
    expect(badOriginRes.success).toBe(false);

    // Replaying already-consumed challenge (identity swap or retry) fails & logs CHALLENGE_REPLAY_ATTEMPT
    const replayRes = await submitAttendance(SESSION_A, "STU200", otp, opts.challengeId!, qrToken, {
      challengeId: opts.webauthnAuthOptions!.challengeId,
      response: wrongOriginAssertion,
    });
    expect(replayRes.success).toBe(false);

    // Expired challenge rejected
    const optsFresh = await getSessionOptions(SESSION_A, "STU100", qrToken, {
      webAuthnSupported: true,
    });
    const storedCh = state.webauthnChallenges.get(optsFresh.webauthnAuthOptions!.challengeId)!;
    storedCh.expires_at = new Date(Date.now() - 5000).toISOString();
    const expiredRes = await submitAttendance(
      SESSION_A,
      "STU100",
      otp,
      optsFresh.challengeId!,
      qrToken,
      {
        challengeId: optsFresh.webauthnAuthOptions!.challengeId,
        response: makeAssertion({
          credentialId: reg.credentialId,
          privateKey: reg.privateKey,
          challenge: storedCh.challenge,
        }),
      }
    );
    expect(expiredRes.success).toBe(false);

    const replayEvents = state.securityEvents.filter(
      (e) => e.event_type === "CHALLENGE_REPLAY_ATTEMPT"
    );
    expect(replayEvents.length).toBeGreaterThanOrEqual(2);
    expect(replayEvents.every((e) => e.risk_level === "HIGH")).toBe(true);
  });

  it("6. Prevents cross-instructor correlation (Model A) and detects multi-identity abuse + rate limits within workspace", async () => {
    // Student A1 under Instructor A registers cred_shared
    const { qrToken: qrA, reg: regA } = await registerStudent(SESSION_A, "STU100");
    // Under Instructor B, Student B1 also has student_code "STU100" cleanly isolated
    const { qrToken: qrB, reg: regB } = await registerStudent(SESSION_B, "STU100");
    expect(regA.credentialId).not.toBe(regB.credentialId);

    // Under Instructor A, trying to register regA for STUDENT_A2 (even if enrollment is approved)
    // is blocked & triggers MULTI_IDENTITY_ATTEMPT
    state.deviceToken = "attacker-cookie";
    const reqA2 = await requestFirstEnrollmentApprovalAction(SESSION_A, "STU200", qrA);
    if ("success" in reqA2 && reqA2.requestId) {
      state.currentAuthUserId = INSTRUCTOR_A;
      await decideFirstEnrollmentRequestAction(reqA2.requestId, "approved");
    }
    const initA2 = await getSessionOptions(SESSION_A, "STU200", qrA, { webAuthnSupported: true });
    const cloneAttempt = makeRegistration({
      challenge: initA2.webauthnRegistrationOptions!.challenge,
      credentialIdBuf: Buffer.from(regA.credentialId, "base64url"),
    });
    const stealRes = await registerStudentWebAuthnAction(
      SESSION_A,
      "STU200",
      qrA,
      initA2.webauthnRegistrationOptions!.challengeId,
      cloneAttempt.payload
    );
    expect("error" in stealRes).toBe(true);

    // Instructor B dashboard must NOT see any events from Instructor A or STU100 under Instructor A
    state.currentAuthUserId = INSTRUCTOR_B;
    const dashB = await getInstructorSecurityDashboardAction({});
    expect(dashB.events.every((e) => e.session_id !== SESSION_A)).toBe(true);
    expect(dashB.studentTrustList.map((s) => s.student_id)).toEqual([STUDENT_B1]);

    // Trigger student rate limit cleanly under Instructor A
    for (let i = 0; i < 31; i++) {
      await getSessionOptions(SESSION_A, "STU100", qrA, { webAuthnSupported: true });
    }
    state.currentAuthUserId = INSTRUCTOR_A;
    const dashA = await getInstructorSecurityDashboardAction({});
    expect(dashA.events.some((e) => e.event_type === "RATE_LIMIT_TRIGGERED")).toBe(true);
    expect(dashA.groupedAlerts.length).toBeGreaterThan(0);

    // Verify Instructor B session B unaffected
    const otpB = generateTOTP(state.sessions.get(SESSION_B)!.secret_key, getCurrentTimeStep());
    const optsB = await getSessionOptions(SESSION_B, "STU100", qrB, { webAuthnSupported: true });
    const okB = await submitAttendance(SESSION_B, "STU100", otpB, optsB.challengeId!, qrB, {
      challengeId: optsB.webauthnAuthOptions!.challengeId,
      response: makeAssertion({
        credentialId: regB.credentialId,
        privateKey: regB.privateKey,
        challenge: optsB.webauthnAuthOptions!.challenge,
        signCount: 2,
      }),
    });
    expect(okB).toEqual({ success: true, status: "RECORDED" });
  });

  it("7 & 8. Enforces strict workspace isolation and append-only audit integrity", async () => {
    const { qrToken } = await registerStudent(SESSION_A, "STU100");
    const rec = await requestStudentRecoveryAction(
      SESSION_A,
      "STU100",
      qrToken,
      "phone_changed",
      "جوال جديد"
    );
    expect("success" in rec && rec.success).toBe(true);
    if (!("success" in rec)) return;

    const eventId = state.securityEvents[0]!.id;

    // Instructor B tries to access Instructor A's student trust history, report, review alert, or decide recovery
    state.currentAuthUserId = INSTRUCTOR_B;
    const crossTrust = await getStudentTrustHistoryAction(STUDENT_A1);
    expect(crossTrust.ok).toBe(false);
    const crossReport = await getSessionSecurityReportAction(SESSION_A);
    expect(crossReport.ok).toBe(false);
    const crossReview = await reviewSecurityAlertAction(eventId, "hacked", false);
    expect("error" in crossReview).toBe(true);
    const crossApprove = await decideRecoveryRequestAction(rec.requestId, "approved", "hijack");
    expect("error" in crossApprove).toBe(true);

    // Instructor A reviews alert -> review recorded separately without mutating original event
    state.currentAuthUserId = INSTRUCTOR_A;
    const snapshotBefore = { ...state.securityEvents.find((e) => e.id === eventId)! };
    const revOk = await reviewSecurityAlertAction(eventId, "تمت المراجعة والأرشفة", false);
    expect("success" in revOk && revOk.success).toBe(true);
    const snapshotAfter = state.securityEvents.find((e) => e.id === eventId)!;
    expect(snapshotAfter.summary).toBe(snapshotBefore.summary);
    expect(snapshotAfter.risk_level).toBe(snapshotBefore.risk_level);
    expect(snapshotAfter.created_at).toBe(snapshotBefore.created_at);
    expect(state.securityReviews.some((r) => r.event_id === eventId)).toBe(true);

    // Verify Post-Lecture Session Security Report counts & separation
    const report = await getSessionSecurityReportAction(SESSION_A);
    expect(report.ok).toBe(true);
    if (report.ok) {
      expect(report.report.recoveryActivityCount).toBeGreaterThanOrEqual(1);
    }
  });

  it("9. Evaluates packed self-attestation vs tampered attestation signature honestly", async () => {
    const challenge = crypto.randomBytes(32).toString("base64url");
    const validPacked = makeRegistration({ challenge, fmt: "packed", backupEligible: false });
    const parsedOk = verifyWebAuthnRegistration({
      payload: validPacked.payload,
      expectedChallenge: challenge,
      expectedOrigin: ORIGIN,
      expectedRpId: RP_ID,
    });
    expect(parsedOk.ok).toBe(true);
    if (parsedOk.ok) {
      expect(parsedOk.attestationStatus).toBe("validated");
      expect(parsedOk.attestationMetadata.selfAttested).toBe(true);
      expect(parsedOk.backupEligible).toBe(false);
    }

    const tamperedPacked = makeRegistration({
      challenge,
      fmt: "packed",
      tamperPackedSig: true,
    });
    const parsedBad = verifyWebAuthnRegistration({
      payload: tamperedPacked.payload,
      expectedChallenge: challenge,
      expectedOrigin: ORIGIN,
      expectedRpId: RP_ID,
    });
    expect(parsedBad).toEqual({ ok: false, reason: "ATTESTATION_VALIDATION_FAILED" });
  });
});
