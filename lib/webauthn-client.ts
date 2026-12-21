"use client";

export interface ClientWebAuthnRegistrationOptions {
  challengeId: string;
  rp: { id: string; name: string };
  user: { id: string; name: string; displayName: string };
  challenge: string;
  pubKeyCredParams: Array<{ type: "public-key"; alg: number }>;
  timeoutMs: number;
}

export interface ClientWebAuthnAuthenticationOptions {
  challengeId: string;
  rpId: string;
  challenge: string;
  allowCredentials: Array<{
    id: string;
    type: "public-key";
    transports?: string[];
  }>;
  timeoutMs: number;
}

export interface ClientRegistrationCredentialPayload {
  id: string;
  rawId: string;
  clientDataJSON: string;
  attestationObject: string;
  transports?: string[];
  authenticatorAttachment?: "platform" | "cross-platform" | null;
}

export interface ClientAuthenticationCredentialPayload {
  id: string;
  rawId: string;
  clientDataJSON: string;
  authenticatorData: string;
  signature: string;
}

function base64UrlToBytes(b64u: string): Uint8Array<ArrayBuffer> {
  const padLen = (4 - (b64u.length % 4)) % 4;
  const b64 = (b64u + "=".repeat(padLen)).replace(/-/g, "+").replace(/_/g, "/");
  const bin = window.atob(b64);
  const buffer = new ArrayBuffer(bin.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

function bytesToBase64Url(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let bin = "";
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return window.btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export function isWebAuthnSupportedInBrowser(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.PublicKeyCredential !== "undefined" &&
    typeof navigator !== "undefined" &&
    typeof navigator.credentials !== "undefined" &&
    typeof navigator.credentials.create === "function" &&
    typeof navigator.credentials.get === "function"
  );
}

/** Triggers platform WebAuthn credential registration and returns serialized attestation payload. */
export async function performWebAuthnRegistration(
  options: ClientWebAuthnRegistrationOptions
): Promise<ClientRegistrationCredentialPayload> {
  const credential = (await navigator.credentials.create({
    publicKey: {
      rp: options.rp,
      user: {
        id: base64UrlToBytes(options.user.id),
        name: options.user.name,
        displayName: options.user.displayName,
      },
      challenge: base64UrlToBytes(options.challenge),
      pubKeyCredParams: options.pubKeyCredParams,
      timeout: options.timeoutMs,
      attestation: "indirect",
      authenticatorSelection: {
        authenticatorAttachment: "platform",
        residentKey: "discouraged",
        requireResidentKey: false,
        userVerification: "preferred",
      },
    },
  })) as PublicKeyCredential | null;

  if (!credential) {
    throw new Error("WEBAUTHN_EMPTY_CREDENTIAL");
  }

  const response = credential.response as AuthenticatorAttestationResponse;
  const transports =
    typeof response.getTransports === "function" ? response.getTransports() : undefined;
  const rawAttachment = (credential as { authenticatorAttachment?: unknown })
    .authenticatorAttachment;
  const authenticatorAttachment =
    rawAttachment === "platform" || rawAttachment === "cross-platform"
      ? rawAttachment
      : null;

  return {
    id: credential.id,
    rawId: bytesToBase64Url(credential.rawId),
    clientDataJSON: bytesToBase64Url(response.clientDataJSON),
    attestationObject: bytesToBase64Url(response.attestationObject),
    transports,
    authenticatorAttachment,
  };
}

/** Triggers WebAuthn assertion for bound credential and returns serialized signature payload. */
export async function performWebAuthnAuthentication(
  options: ClientWebAuthnAuthenticationOptions
): Promise<ClientAuthenticationCredentialPayload> {
  const credential = (await navigator.credentials.get({
    publicKey: {
      rpId: options.rpId,
      challenge: base64UrlToBytes(options.challenge),
      allowCredentials: options.allowCredentials.map((cred) => ({
        id: base64UrlToBytes(cred.id),
        type: "public-key",
        transports: cred.transports as AuthenticatorTransport[] | undefined,
      })),
      timeout: options.timeoutMs,
      userVerification: "preferred",
    },
  })) as PublicKeyCredential | null;

  if (!credential) {
    throw new Error("WEBAUTHN_EMPTY_ASSERTION");
  }

  const response = credential.response as AuthenticatorAssertionResponse;

  return {
    id: credential.id,
    rawId: bytesToBase64Url(credential.rawId),
    clientDataJSON: bytesToBase64Url(response.clientDataJSON),
    authenticatorData: bytesToBase64Url(response.authenticatorData),
    signature: bytesToBase64Url(response.signature),
  };
}
