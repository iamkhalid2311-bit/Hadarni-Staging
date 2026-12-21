import crypto from "node:crypto";

export const WEBAUTHN_ALGORITHMS = [-7, -257] as const;
export type SupportedWebAuthnAlgorithm = (typeof WEBAUTHN_ALGORITHMS)[number];

export interface WebAuthnRegistrationResponsePayload {
  id: string;
  rawId: string;
  clientDataJSON: string;
  attestationObject: string;
  transports?: string[];
}

export interface WebAuthnAuthenticationResponsePayload {
  id: string;
  rawId: string;
  clientDataJSON: string;
  authenticatorData: string;
  signature: string;
}

export interface ParsedRegistrationResult {
  ok: true;
  credentialId: string;
  publicKeySpki: string;
  algorithm: SupportedWebAuthnAlgorithm;
  signCount: number;
  transports: string[];
}

export interface ParsedAuthenticationResult {
  ok: true;
  credentialId: string;
  signCount: number;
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

/**
 * Resolves the authoritative RP ID and allowed Origin from server headers
 * (never from untrusted client body inputs).
 */
export function resolveWebAuthnRpAndOrigin(requestHeaders: {
  get(name: string): string | null;
}): { rpId: string; expectedOrigin: string } | null {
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
  const isLocal = rpId === "localhost" || rpId === "127.0.0.1";
  const proto = rawProto === "http" && isLocal ? "http" : "https";

  return {
    rpId,
    expectedOrigin: `${proto}://${hostLower}`,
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

/** Verifies a WebAuthn registration attestation response and extracts the SPKI public key. */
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
    const attestedCredentialIncluded = (flags & 0x40) !== 0;
    if (!userPresent || !attestedCredentialIncluded || authBuf.length < 55) {
      return { ok: false, reason: "MISSING_ATTESTED_CREDENTIAL" };
    }

    const signCount = authBuf.readUInt32BE(33);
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

    return {
      ok: true,
      credentialId: toBase64Url(credIdBuf),
      publicKeySpki: spkiPem,
      algorithm,
      signCount,
      transports: safeTransports,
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
    };
  } catch (err) {
    return {
      ok: false,
      reason: err instanceof Error ? err.message : "AUTHENTICATION_VERIFICATION_FAILED",
    };
  }
}
