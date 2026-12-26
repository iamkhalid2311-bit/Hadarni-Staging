import crypto from "node:crypto";

export const WEBAUTHN_ALGORITHMS = [-7, -257] as const;
export type SupportedWebAuthnAlgorithm = (typeof WEBAUTHN_ALGORITHMS)[number];

export interface WebAuthnRegistrationResponsePayload {
  id: string;
  rawId: string;
  clientDataJSON: string;
  attestationObject: string;
  transports?: string[];
  authenticatorAttachment?: "platform" | "cross-platform" | null;
}

export interface WebAuthnAuthenticationResponsePayload {
  id: string;
  rawId: string;
  clientDataJSON: string;
  authenticatorData: string;
  signature: string;
}

export type AttestationAssuranceStatus =
  | "unavailable"
  | "not_requested"
  | "unsupported_format"
  | "validated"
  | "unverified"
  | "self_attested_x5c"
  | "hardware_backed"
  | "unknown";

export interface ParsedRegistrationResult {
  ok: true;
  credentialId: string;
  publicKeySpki: string;
  algorithm: SupportedWebAuthnAlgorithm;
  signCount: number;
  transports: string[];
  aaguid: string | null;
  userVerified: boolean;
  backupEligible: boolean;
  backupState: boolean;
  authenticatorAttachment: "platform" | "cross-platform" | null;
  attestationFormat: string;
  attestationStatus: AttestationAssuranceStatus;
  attestationMetadata: {
    fmt: string;
    aaguid: string | null;
    userVerified: boolean;
    backupEligible: boolean;
    backupState: boolean;
    hasX5c: boolean;
    selfAttested: boolean;
    validationNote: string;
  };
}

export interface ParsedAuthenticationResult {
  ok: true;
  credentialId: string;
  signCount: number;
  userVerified: boolean;
  backupEligible: boolean;
  backupState: boolean;
}

export interface WebAuthnVerifyError {
  ok: false;
  reason: string;
}

function toBase64Url(buf: Buffer | Uint8Array): string {
  return Buffer.from(buf).toString("base64url");
}

function fromBase64Url(value: string): Buffer {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]+$/.test(value)) {
    throw new Error("INVALID_BASE64URL");
  }
  return Buffer.from(value, "base64url");
}

function constantTimeStringEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/** Generates a 32-byte CSPRNG WebAuthn challenge encoded as base64url. */
export function generateWebAuthnChallenge(): string {
  return crypto.randomBytes(32).toString("base64url");
}

/** Derives an opaque, non-PII 16-byte WebAuthn user handle scoped to student UUID. */
export function computeWebAuthnUserHandle(studentId: string): string {
  return crypto
    .createHash("sha256")
    .update(`hadarni:webauthn:user:${studentId}`)
    .digest()
    .subarray(0, 16)
    .toString("base64url");
}

function isLocalhostHostname(hostname: string): boolean {
  const normalized = hostname.toLowerCase();
  return normalized === "localhost" || normalized === "127.0.0.1";
}

/**
 * Parses and validates an explicit WebAuthn origin URL.
 * Requires HTTPS for all non-local hostnames and rejects paths, query strings,
 * fragments, or embedded credentials.
 */
export function parseTrustedWebAuthnOrigin(rawOrigin: string): string | null {
  const trimmed = rawOrigin.trim().replace(/\/+$/, "");
  if (!trimmed) return null;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.username || parsed.password) return null;
  if (parsed.pathname !== "/" || parsed.search || parsed.hash) return null;

  const hostname = parsed.hostname.toLowerCase();
  if (!hostname || !/^[a-z0-9.-]+$/.test(hostname)) return null;

  if (parsed.protocol === "https:") {
    return parsed.origin.toLowerCase();
  }
  if (parsed.protocol === "http:" && isLocalhostHostname(hostname)) {
    return parsed.origin.toLowerCase();
  }
  return null;
}

/**
 * Resolves the authoritative set of trusted WebAuthn origins from server config:
 * 1. Explicit `WEBAUTHN_ALLOWED_ORIGINS` (comma-separated) if configured.
 * 2. Explicit `NEXT_PUBLIC_APP_URL` if configured (canonical Staging Preview URL).
 * 3. In `VERCEL_ENV === "preview"`, fails closed when no explicit origin is set so
 *    arbitrary Vercel deployment hashes or branch aliases are never trusted.
 * 4. In `VERCEL_ENV === "production"`, falls back strictly to `VERCEL_PROJECT_PRODUCTION_URL`.
 * 5. In local/test environments (`VERCEL_ENV` unset and no explicit config), allows
 *    header-derived host verification while still enforcing HTTPS on non-local hosts.
 */
export function getTrustedWebAuthnOrigins(
  env: Record<string, string | undefined> = process.env
): { enforced: boolean; origins: Set<string> } {
  const explicitListRaw = env.WEBAUTHN_ALLOWED_ORIGINS?.trim();
  if (explicitListRaw) {
    const origins = new Set<string>();
    for (const entry of explicitListRaw.split(",")) {
      const normalized = parseTrustedWebAuthnOrigin(entry);
      if (normalized) origins.add(normalized);
    }
    return { enforced: true, origins };
  }

  const appUrlRaw = env.NEXT_PUBLIC_APP_URL?.trim();
  if (appUrlRaw) {
    const normalized = parseTrustedWebAuthnOrigin(appUrlRaw);
    return {
      enforced: true,
      origins: normalized ? new Set([normalized]) : new Set(),
    };
  }

  const vercelEnv = env.VERCEL_ENV?.trim().toLowerCase();
  if (vercelEnv === "preview") {
    return { enforced: true, origins: new Set() };
  }

  if (vercelEnv === "production") {
    const prodHost = env.VERCEL_PROJECT_PRODUCTION_URL?.trim().replace(/\/+$/, "");
    const normalized = prodHost ? parseTrustedWebAuthnOrigin(`https://${prodHost}`) : null;
    return {
      enforced: true,
      origins: normalized ? new Set([normalized]) : new Set(),
    };
  }

  return { enforced: false, origins: new Set() };
}

/**
 * Resolves the authoritative RP ID and allowed Origin from server headers
 * (never from untrusted client body inputs) and enforces trusted-origin policy
 * whenever explicit origin configuration or Vercel runtime env is active.
 */
export function resolveWebAuthnRpAndOrigin(
  requestHeaders: {
    get(name: string): string | null;
  },
  env: Record<string, string | undefined> = process.env
): { rpId: string; expectedOrigin: string } | null {
  const rawHost =
    requestHeaders.get("x-forwarded-host")?.split(",")[0]?.trim() ||
    requestHeaders.get("host")?.split(",")[0]?.trim() ||
    "";
  if (!rawHost || /[\s/@\\?#]/.test(rawHost)) {
    return null;
  }

  const hostLower = rawHost.toLowerCase();
  const rpId = hostLower.replace(/:\d+$/, "");
  if (!rpId || !/^[a-z0-9.-]+$/.test(rpId)) {
    return null;
  }

  const rawProto = requestHeaders.get("x-forwarded-proto")?.split(",")[0]?.trim().toLowerCase();
  const isLocal = isLocalhostHostname(rpId);
  const proto = rawProto === "http" && isLocal ? "http" : "https";
  const expectedOrigin = `${proto}://${hostLower}`;

  const trusted = getTrustedWebAuthnOrigins(env);
  if (trusted.enforced && !trusted.origins.has(expectedOrigin)) {
    return null;
  }

  return {
    rpId,
    expectedOrigin,
  };
}

// ----------------------------------------------------------------------------
// Minimal Deterministic CBOR Decoder (RFC 8949 subset for WebAuthn)
// ----------------------------------------------------------------------------
type CborValue =
  | number
  | string
  | Uint8Array
  | CborValue[]
  | Map<number | string, CborValue>
  | boolean
  | null;

function readCborLength(buf: Buffer, offset: number, additional: number): [number, number] {
  if (additional < 24) return [additional, offset];
  if (additional === 24) {
    if (offset + 1 > buf.length) throw new Error("CBOR_EOF");
    return [buf.readUInt8(offset), offset + 1];
  }
  if (additional === 25) {
    if (offset + 2 > buf.length) throw new Error("CBOR_EOF");
    return [buf.readUInt16BE(offset), offset + 2];
  }
  if (additional === 26) {
    if (offset + 4 > buf.length) throw new Error("CBOR_EOF");
    return [buf.readUInt32BE(offset), offset + 4];
  }
  throw new Error("CBOR_UNSUPPORTED_LENGTH");
}

function decodeCborAt(buf: Buffer, startOffset: number, depth = 0): [CborValue, number] {
  if (depth > 8) throw new Error("CBOR_MAX_DEPTH");
  if (startOffset >= buf.length) throw new Error("CBOR_EOF");

  const initial = buf.readUInt8(startOffset);
  const major = initial >> 5;
  const additional = initial & 0x1f;
  const [val, next] = readCborLength(buf, startOffset + 1, additional);

  switch (major) {
    case 0: // unsigned int
      return [val, next];
    case 1: // negative int (-1 - val)
      return [-1 - val, next];
    case 2: {
      if (next + val > buf.length) throw new Error("CBOR_EOF");
      return [buf.subarray(next, next + val), next + val];
    }
    case 3: {
      if (next + val > buf.length) throw new Error("CBOR_EOF");
      return [buf.subarray(next, next + val).toString("utf8"), next + val];
    }
    case 4: {
      const arr: CborValue[] = [];
      let cursor = next;
      for (let i = 0; i < val; i++) {
        const [item, after] = decodeCborAt(buf, cursor, depth + 1);
        arr.push(item);
        cursor = after;
      }
      return [arr, cursor];
    }
    case 5: {
      const map = new Map<number | string, CborValue>();
      let cursor = next;
      for (let i = 0; i < val; i++) {
        const [k, afterKey] = decodeCborAt(buf, cursor, depth + 1);
        const [v, afterVal] = decodeCborAt(buf, afterKey, depth + 1);
        if (typeof k !== "number" && typeof k !== "string") {
          throw new Error("CBOR_INVALID_MAP_KEY");
        }
        map.set(k, v);
        cursor = afterVal;
      }
      return [map, cursor];
    }
    case 7: {
      if (additional === 20) return [false, next];
      if (additional === 21) return [true, next];
      if (additional === 22) return [null, next];
      throw new Error("CBOR_UNSUPPORTED_SIMPLE");
    }
    default:
      throw new Error("CBOR_UNSUPPORTED_MAJOR");
  }
}

function coseMapToSpkiPem(coseMap: Map<number | string, CborValue>): {
  spkiPem: string;
  algorithm: SupportedWebAuthnAlgorithm;
} {
  const kty = coseMap.get(1);
  const alg = coseMap.get(3);

  if (kty === 2 && alg === -7) {
    const crv = coseMap.get(-1);
    const x = coseMap.get(-2);
    const y = coseMap.get(-3);
    if (
      crv !== 1 ||
      !(x instanceof Uint8Array) ||
      !(y instanceof Uint8Array) ||
      x.length !== 32 ||
      y.length !== 32
    ) {
      throw new Error("INVALID_EC2_COSE_KEY");
    }
    const keyObj = crypto.createPublicKey({
      key: {
        kty: "EC",
        crv: "P-256",
        x: Buffer.from(x).toString("base64url"),
        y: Buffer.from(y).toString("base64url"),
      },
      format: "jwk",
    });
    return {
      spkiPem: keyObj.export({ type: "spki", format: "pem" }).toString(),
      algorithm: -7,
    };
  }

  if (kty === 3 && alg === -257) {
    const n = coseMap.get(-1);
    const e = coseMap.get(-2);
    if (!(n instanceof Uint8Array) || !(e instanceof Uint8Array) || n.length < 128) {
      throw new Error("INVALID_RSA_COSE_KEY");
    }
    const keyObj = crypto.createPublicKey({
      key: {
        kty: "RSA",
        n: Buffer.from(n).toString("base64url"),
        e: Buffer.from(e).toString("base64url"),
      },
      format: "jwk",
    });
    return {
      spkiPem: keyObj.export({ type: "spki", format: "pem" }).toString(),
      algorithm: -257,
    };
  }

  throw new Error("UNSUPPORTED_COSE_ALGORITHM");
}

function verifyClientData(
  clientDataJsonBuf: Buffer,
  expectedType: "webauthn.create" | "webauthn.get",
  expectedChallenge: string,
  expectedOrigin: string
): boolean {
  let parsed: { type?: unknown; challenge?: unknown; origin?: unknown; crossOrigin?: unknown };
  try {
    parsed = JSON.parse(clientDataJsonBuf.toString("utf8"));
  } catch {
    return false;
  }
  if (parsed.type !== expectedType) return false;
  if (parsed.crossOrigin === true) return false;
  if (typeof parsed.challenge !== "string" || !constantTimeStringEqual(parsed.challenge, expectedChallenge)) {
    return false;
  }
  if (typeof parsed.origin !== "string" || !constantTimeStringEqual(parsed.origin, expectedOrigin)) {
    return false;
  }
  return true;
}

function verifyRpIdHash(authData: Buffer, expectedRpId: string): boolean {
  if (authData.length < 37) return false;
  const actualHash = authData.subarray(0, 32);
  const expectedHash = crypto.createHash("sha256").update(expectedRpId).digest();
  return crypto.timingSafeEqual(actualHash, expectedHash);
}

function formatAaguid(authBuf: Buffer): string | null {
  if (authBuf.length < 53) return null;
  const hex = authBuf.subarray(37, 53).toString("hex");
  if (hex.length !== 32) return null;
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function evaluatePackedAttestation(params: {
  attStmt: unknown;
  authBuf: Buffer;
  clientDataHash: Buffer;
  credentialSpkiPem: string;
  credentialAlg: SupportedWebAuthnAlgorithm;
  backupEligible: boolean;
  aaguid: string | null;
}):
  | {
      ok: true;
      attestationStatus: AttestationAssuranceStatus;
      hasX5c: boolean;
      selfAttested: boolean;
      validationNote: string;
    }
  | { ok: false; reason: string } {
  const { attStmt, authBuf, clientDataHash, credentialSpkiPem, credentialAlg } =
    params;

  if (!(attStmt instanceof Map)) {
    return { ok: false, reason: "ATTESTATION_VALIDATION_FAILED" };
  }

  const alg = attStmt.get("alg");
  const sig = attStmt.get("sig");
  if (typeof alg !== "number" || !(sig instanceof Uint8Array) || sig.length === 0) {
    return { ok: false, reason: "ATTESTATION_VALIDATION_FAILED" };
  }

  if (alg !== -7 && alg !== -257) {
    return {
      ok: true,
      attestationStatus: "unsupported_format",
      hasX5c: false,
      selfAttested: false,
      validationNote: `PACKED_UNSUPPORTED_ALG_${alg}`,
    };
  }

  const signedData = Buffer.concat([authBuf, clientDataHash]);
  const x5c = attStmt.get("x5c");

  if (Array.isArray(x5c) && x5c.length > 0 && x5c[0] instanceof Uint8Array) {
    try {
      const leafCert = new crypto.X509Certificate(Buffer.from(x5c[0]));
      const nowMs = Date.now();
      const validFromMs = Date.parse(leafCert.validFrom);
      const validToMs = Date.parse(leafCert.validTo);
      if (
        Number.isNaN(validFromMs) ||
        Number.isNaN(validToMs) ||
        nowMs < validFromMs ||
        nowMs > validToMs
      ) {
        return { ok: false, reason: "ATTESTATION_VALIDATION_FAILED" };
      }

      const verifier = crypto.createVerify("SHA256");
      verifier.update(signedData);
      verifier.end();
      if (!verifier.verify(leafCert.publicKey, Buffer.from(sig))) {
        return { ok: false, reason: "ATTESTATION_VALIDATION_FAILED" };
      }

      // Endpoint signature verification NEVER establishes trusted hardware roots or AAGUID metadata.
      // Without full FIDO Metadata Service (MDS) root-CA chain verification, classify honestly.
      let isSelfSignedLeaf = false;
      try {
        isSelfSignedLeaf =
          leafCert.subject === leafCert.issuer && leafCert.verify(leafCert.publicKey);
      } catch {
        isSelfSignedLeaf = false;
      }

      return {
        ok: true,
        attestationStatus: isSelfSignedLeaf ? "self_attested_x5c" : "unverified",
        hasX5c: true,
        selfAttested: isSelfSignedLeaf,
        validationNote: isSelfSignedLeaf
          ? "PACKED_X5C_SELF_ATTESTED_NO_FIDO_MDS_TRUST"
          : "PACKED_X5C_UNVERIFIED_NO_FIDO_MDS_ROOT",
      };
    } catch {
      return { ok: false, reason: "ATTESTATION_VALIDATION_FAILED" };
    }
  }

  if (alg !== credentialAlg) {
    return { ok: false, reason: "ATTESTATION_VALIDATION_FAILED" };
  }

  try {
    const verifier = crypto.createVerify("SHA256");
    verifier.update(signedData);
    verifier.end();
    if (!verifier.verify(credentialSpkiPem, Buffer.from(sig))) {
      return { ok: false, reason: "ATTESTATION_VALIDATION_FAILED" };
    }
    return {
      ok: true,
      attestationStatus: "validated",
      hasX5c: false,
      selfAttested: true,
      validationNote: "PACKED_SELF_ATTESTATION_VERIFIED",
    };
  } catch {
    return { ok: false, reason: "ATTESTATION_VALIDATION_FAILED" };
  }
}

/** Verifies a WebAuthn registration attestation response and extracts the SPKI public key + assurance metadata. */
export function verifyWebAuthnRegistration(params: {
  payload: WebAuthnRegistrationResponsePayload;
  expectedChallenge: string;
  expectedOrigin: string;
  expectedRpId: string;
}): ParsedRegistrationResult | WebAuthnVerifyError {
  try {
    const { payload, expectedChallenge, expectedOrigin, expectedRpId } = params;
    if (!payload?.id || !payload?.rawId || !payload?.clientDataJSON || !payload?.attestationObject) {
      return { ok: false, reason: "INVALID_REGISTRATION_PAYLOAD" };
    }

    const rawIdBuf = fromBase64Url(payload.rawId);
    if (toBase64Url(rawIdBuf) !== payload.id) {
      return { ok: false, reason: "CREDENTIAL_ID_MISMATCH" };
    }

    const clientDataBuf = fromBase64Url(payload.clientDataJSON);
    if (!verifyClientData(clientDataBuf, "webauthn.create", expectedChallenge, expectedOrigin)) {
      return { ok: false, reason: "INVALID_CLIENT_DATA" };
    }

    const attBuf = fromBase64Url(payload.attestationObject);
    const [decodedAtt] = decodeCborAt(attBuf, 0);
    if (!(decodedAtt instanceof Map)) {
      return { ok: false, reason: "INVALID_ATTESTATION_OBJECT" };
    }

    const authData = decodedAtt.get("authData");
    if (!(authData instanceof Uint8Array)) {
      return { ok: false, reason: "MISSING_AUTH_DATA" };
    }
    const authBuf = Buffer.from(authData);
    if (!verifyRpIdHash(authBuf, expectedRpId)) {
      return { ok: false, reason: "RP_ID_MISMATCH" };
    }

    const flags = authBuf.readUInt8(32);
    const userPresent = (flags & 0x01) !== 0;
    const userVerified = (flags & 0x04) !== 0;
    const backupEligible = (flags & 0x08) !== 0;
    const backupState = (flags & 0x10) !== 0;
    const attestedCredentialIncluded = (flags & 0x40) !== 0;
    if (!userPresent || !attestedCredentialIncluded || authBuf.length < 55) {
      return { ok: false, reason: "MISSING_ATTESTED_CREDENTIAL" };
    }

    const signCount = authBuf.readUInt32BE(33);
    const aaguid = formatAaguid(authBuf);
    const credIdLen = authBuf.readUInt16BE(53);
    if (credIdLen < 12 || credIdLen > 1023 || 55 + credIdLen >= authBuf.length) {
      return { ok: false, reason: "INVALID_CREDENTIAL_ID_LENGTH" };
    }

    const credIdBuf = authBuf.subarray(55, 55 + credIdLen);
    if (!crypto.timingSafeEqual(credIdBuf, rawIdBuf)) {
      return { ok: false, reason: "CREDENTIAL_ID_MISMATCH" };
    }

    const coseSlice = authBuf.subarray(55 + credIdLen);
    const [coseVal] = decodeCborAt(coseSlice, 0);
    if (!(coseVal instanceof Map)) {
      return { ok: false, reason: "INVALID_COSE_PUBLIC_KEY" };
    }

    const { spkiPem, algorithm } = coseMapToSpkiPem(coseVal);
    const safeTransports = Array.isArray(payload.transports)
      ? payload.transports
          .filter((t): t is string => typeof t === "string" && /^[a-z-]{2,32}$/.test(t))
          .slice(0, 6)
      : [];
    const safeAttachment =
      payload.authenticatorAttachment === "platform" ||
      payload.authenticatorAttachment === "cross-platform"
        ? payload.authenticatorAttachment
        : null;

    const rawFmt = decodedAtt.get("fmt");
    const fmt = typeof rawFmt === "string" && rawFmt.trim() ? rawFmt.trim().slice(0, 40) : "none";
    const attStmt = decodedAtt.get("attStmt");
    const clientDataHash = crypto.createHash("sha256").update(clientDataBuf).digest();

    let attestationStatus: AttestationAssuranceStatus = "unavailable";
    let hasX5c = false;
    let selfAttested = false;
    let validationNote = "NONE_ATTESTATION";

    if (fmt === "packed") {
      const packedCheck = evaluatePackedAttestation({
        attStmt,
        authBuf,
        clientDataHash,
        credentialSpkiPem: spkiPem,
        credentialAlg: algorithm,
        backupEligible,
        aaguid,
      });
      if (!packedCheck.ok) {
        return packedCheck;
      }
      attestationStatus = packedCheck.attestationStatus;
      hasX5c = packedCheck.hasX5c;
      selfAttested = packedCheck.selfAttested;
      validationNote = packedCheck.validationNote;
    } else if (fmt === "none") {
      attestationStatus = "unavailable";
      validationNote = "NONE_FORMAT_PROVIDED";
    } else if (["apple", "android-key", "android-safetynet", "tpm", "fido-u2f"].includes(fmt)) {
      attestationStatus = "unsupported_format";
      validationNote = `FORMAT_${fmt.toUpperCase()}_UNVERIFIED_IN_PHASE1`;
    } else {
      attestationStatus = "unknown";
      validationNote = `UNRECOGNIZED_FORMAT_${fmt.toUpperCase()}`;
    }

    return {
      ok: true,
      credentialId: toBase64Url(credIdBuf),
      publicKeySpki: spkiPem,
      algorithm,
      signCount,
      transports: safeTransports,
      aaguid,
      userVerified,
      backupEligible,
      backupState,
      authenticatorAttachment: safeAttachment,
      attestationFormat: fmt,
      attestationStatus,
      attestationMetadata: {
        fmt,
        aaguid,
        userVerified,
        backupEligible,
        backupState,
        hasX5c,
        selfAttested,
        validationNote,
      },
    };
  } catch (err) {
    return {
      ok: false,
      reason: err instanceof Error ? err.message : "REGISTRATION_VERIFICATION_FAILED",
    };
  }
}

/** Verifies a WebAuthn authentication assertion signature against a stored public key. */
export function verifyWebAuthnAuthentication(params: {
  payload: WebAuthnAuthenticationResponsePayload;
  expectedChallenge: string;
  expectedOrigin: string;
  expectedRpId: string;
  expectedCredentialId: string;
  publicKeySpki: string;
}): ParsedAuthenticationResult | WebAuthnVerifyError {
  try {
    const {
      payload,
      expectedChallenge,
      expectedOrigin,
      expectedRpId,
      expectedCredentialId,
      publicKeySpki,
    } = params;

    if (
      !payload?.id ||
      !payload?.rawId ||
      !payload?.clientDataJSON ||
      !payload?.authenticatorData ||
      !payload?.signature
    ) {
      return { ok: false, reason: "INVALID_AUTHENTICATION_PAYLOAD" };
    }

    const rawIdBuf = fromBase64Url(payload.rawId);
    const presentedId = toBase64Url(rawIdBuf);
    if (presentedId !== payload.id || !constantTimeStringEqual(presentedId, expectedCredentialId)) {
      return { ok: false, reason: "CREDENTIAL_MISMATCH" };
    }

    const clientDataBuf = fromBase64Url(payload.clientDataJSON);
    if (!verifyClientData(clientDataBuf, "webauthn.get", expectedChallenge, expectedOrigin)) {
      return { ok: false, reason: "INVALID_CLIENT_DATA" };
    }

    const authBuf = fromBase64Url(payload.authenticatorData);
    if (!verifyRpIdHash(authBuf, expectedRpId)) {
      return { ok: false, reason: "RP_ID_MISMATCH" };
    }

    const flags = authBuf.readUInt8(32);
    if ((flags & 0x01) === 0) {
      return { ok: false, reason: "USER_PRESENCE_REQUIRED" };
    }
    const userVerified = (flags & 0x04) !== 0;
    const backupEligible = (flags & 0x08) !== 0;
    const backupState = (flags & 0x10) !== 0;

    const signCount = authBuf.readUInt32BE(33);
    const clientDataHash = crypto.createHash("sha256").update(clientDataBuf).digest();
    const signedData = Buffer.concat([authBuf, clientDataHash]);
    const sigBuf = fromBase64Url(payload.signature);

    const verifier = crypto.createVerify("SHA256");
    verifier.update(signedData);
    verifier.end();

    if (!verifier.verify(publicKeySpki, sigBuf)) {
      return { ok: false, reason: "INVALID_SIGNATURE" };
    }

    return {
      ok: true,
      credentialId: presentedId,
      signCount,
      userVerified,
      backupEligible,
      backupState,
    };
  } catch (err) {
    return {
      ok: false,
      reason: err instanceof Error ? err.message : "AUTHENTICATION_VERIFICATION_FAILED",
    };
  }
}
