/**
 * Hadarni — Unit Tests for Fail-Closed Trusted Proxy Client IP Extraction (R2.3.2)
 * Covers all required vectors:
 * - Spoofed X-Forwarded-For & X-Real-IP
 * - IPv4 and IPv6 addresses (including compressed & IPv4-mapped forms)
 * - Missing or malformed IP headers
 * - Zero, negative, non-numeric, float, and oversized Proxy Hops
 * - Vercel, Cloudflare, Nginx, and Reverse-Proxy hops
 * - Absence of reverse proxy configuration (Fail Closed)
 *
 * Status: NOT RUN in sandbox (Node/npm/vitest absent locally).
 */

import { afterEach, describe, expect, it } from "vitest";
import { isStrictTrustedProxyEnabled, resolveTrustedClientIp } from "@/lib/security";

describe("resolveTrustedClientIp fail-closed security (R2.3.2)", () => {
  const origHeader = process.env.TRUSTED_PROXY_HEADER;
  const origProxyIps = process.env.TRUSTED_PROXY_IPS;
  const origHops = process.env.TRUSTED_PROXY_HOPS;
  const origVercel = process.env.VERCEL;
  const origStrict = process.env.STRICT_TRUSTED_PROXY;

  const restoreEnv = (key: string, orig: string | undefined) => {
    if (orig !== undefined) process.env[key] = orig;
    else delete process.env[key];
  };

  afterEach(() => {
    restoreEnv("TRUSTED_PROXY_HEADER", origHeader);
    restoreEnv("TRUSTED_PROXY_IPS", origProxyIps);
    restoreEnv("TRUSTED_PROXY_HOPS", origHops);
    restoreEnv("VERCEL", origVercel);
    restoreEnv("STRICT_TRUSTED_PROXY", origStrict);
  });

  it("fails closed when NO trusted proxy config exists (never trusts XFF or X-Real-IP)", () => {
    delete process.env.TRUSTED_PROXY_HEADER;
    delete process.env.TRUSTED_PROXY_IPS;
    delete process.env.TRUSTED_PROXY_HOPS;
    delete process.env.VERCEL;

    const result = resolveTrustedClientIp((name) => {
      if (name === "x-forwarded-for") return "9.9.9.9, 203.0.113.55";
      if (name === "x-real-ip") return "198.51.100.12";
      if (name === "cf-connecting-ip") return "192.0.2.99";
      return null;
    });

    expect(result.trusted).toBe(false);
    expect(result.ip).toBeNull();
  });

  it("supports Vercel (VERCEL=1) via x-vercel-forwarded-for for IPv4 & IPv6 and fails closed on missing/forged", () => {
    delete process.env.TRUSTED_PROXY_HEADER;
    delete process.env.TRUSTED_PROXY_HOPS;
    process.env.VERCEL = "1";

    const ipv4Res = resolveTrustedClientIp((name) => {
      if (name === "x-vercel-forwarded-for") return "203.0.113.44";
      if (name === "x-forwarded-for") return "1.2.3.4";
      if (name === "x-real-ip") return "5.6.7.8";
      return null;
    });
    expect(ipv4Res).toEqual({
      trusted: true,
      ip: "203.0.113.44",
      provider: "vercel",
      family: 4,
    });

    const ipv6Res = resolveTrustedClientIp((name) =>
      name === "x-vercel-forwarded-for" ? "2001:db8:85a3::8a2e:370:7334" : null
    );
    expect(ipv6Res).toEqual({
      trusted: true,
      ip: "2001:db8:85a3::8a2e:370:7334",
      provider: "vercel",
      family: 6,
    });

    // Missing or comma-injected x-vercel-forwarded-for MUST fail closed (no fallback to x-real-ip)
    expect(
      resolveTrustedClientIp((name) =>
        name === "x-real-ip" ? "5.6.7.8" : null
      ).trusted
    ).toBe(false);
    expect(
      resolveTrustedClientIp((name) =>
        name === "x-vercel-forwarded-for" ? "1.1.1.1, 203.0.113.44" : null
      ).trusted
    ).toBe(false);
  });

  it("supports Cloudflare and Nginx via explicit allowlisted TRUSTED_PROXY_HEADER only", () => {
    delete process.env.VERCEL;
    delete process.env.TRUSTED_PROXY_HOPS;

    process.env.TRUSTED_PROXY_HEADER = "cf-connecting-ip";
    expect(
      resolveTrustedClientIp((name) => {
        if (name === "cf-connecting-ip") return "192.0.2.77";
        if (name === "x-forwarded-for") return "8.8.8.8";
        return null;
      })
    ).toEqual({
      trusted: true,
      ip: "192.0.2.77",
      provider: "cloudflare",
      family: 4,
    });

    process.env.TRUSTED_PROXY_HEADER = "x-real-ip";
    expect(
      resolveTrustedClientIp((name) => {
        if (name === "x-real-ip") return "::ffff:198.51.100.10";
        if (name === "x-forwarded-for") return "9.9.9.9";
        return null;
      })
    ).toEqual({
      trusted: true,
      ip: "198.51.100.10",
      provider: "nginx",
      family: 4,
    });

    // Un-allowlisted or empty TRUSTED_PROXY_HEADER fails closed
    for (const badHeader of ["", "x-forwarded-for", "x-evil-header", "forwarded"]) {
      process.env.TRUSTED_PROXY_HEADER = badHeader;
      const res = resolveTrustedClientIp(() => "203.0.113.5");
      expect(res.trusted).toBe(false);
      expect(res.ip).toBeNull();
    }
  });

  it("extracts rightmost hop under TRUSTED_PROXY_HOPS while ignoring spoofed leftmost XFF entries", () => {
    delete process.env.TRUSTED_PROXY_HEADER;
    delete process.env.VERCEL;

    process.env.TRUSTED_PROXY_HOPS = "1";
    expect(
      resolveTrustedClientIp((name) =>
        name === "x-forwarded-for" ? "9.9.9.9, spoofed_garbage, 203.0.113.55" : null
      )
    ).toEqual({
      trusted: true,
      ip: "203.0.113.55",
      provider: "hops",
      family: 4,
    });

    process.env.TRUSTED_PROXY_HOPS = "2";
    expect(
      resolveTrustedClientIp((name) =>
        name === "x-forwarded-for" ? "1.1.1.1, 2001:db8::1, 10.0.0.5" : null
      )
    ).toEqual({
      trusted: true,
      ip: "2001:db8::1",
      provider: "hops",
      family: 6,
    });
  });

  it("fails closed for zero/negative/invalid TRUSTED_PROXY_HOPS and missing or malformed headers", () => {
    delete process.env.TRUSTED_PROXY_HEADER;
    delete process.env.VERCEL;

    for (const badHops of ["", "0", "-1", "-5", "abc", "1.5", "11", "999"]) {
      process.env.TRUSTED_PROXY_HOPS = badHops;
      const res = resolveTrustedClientIp((name) =>
        name === "x-forwarded-for" ? "203.0.113.10" : null
      );
      expect(res.trusted).toBe(false);
      expect(res.ip).toBeNull();
    }

    process.env.TRUSTED_PROXY_HOPS = "2";
    expect(
      resolveTrustedClientIp((name) =>
        name === "x-forwarded-for" ? "203.0.113.10, invalid_ip" : null
      ).trusted
    ).toBe(false);
    expect(
      resolveTrustedClientIp((name) =>
        name === "x-forwarded-for" ? "203.0.113.10" : null
      ).trusted
    ).toBe(false);
    expect(resolveTrustedClientIp(() => null).trusted).toBe(false);
  });

  it("rejects direct-to-origin spoofed Cloudflare/Vercel/Nginx headers and port/zone payloads", () => {
    // 1. Direct client hits Origin directly with all reverse-proxy headers forged (no proxy config enabled)
    delete process.env.TRUSTED_PROXY_HEADER;
    delete process.env.TRUSTED_PROXY_HOPS;
    delete process.env.VERCEL;

    const directAttack = resolveTrustedClientIp((name) => {
      switch (name) {
        case "cf-connecting-ip":
          return "198.51.100.77";
        case "x-vercel-forwarded-for":
          return "203.0.113.88";
        case "x-real-ip":
          return "192.0.2.5";
        case "x-forwarded-for":
          return "10.0.0.1, 198.51.100.99";
        default:
          return null;
      }
    });
    expect(directAttack.trusted).toBe(false);
    expect(directAttack.ip).toBeNull();

    // 2. Rejects port-suffixed, bracketed, or IPv6 zone-ID values even with TRUSTED_PROXY_HEADER configured
    process.env.TRUSTED_PROXY_HEADER = "x-real-ip";
    for (const badFormat of ["192.0.2.1:8080", "[2001:db8::1]", "fe80::1%eth0", "localhost", "999.999.999.999"]) {
      const res = resolveTrustedClientIp((name) =>
        name === "x-real-ip" ? badFormat : null
      );
      expect(res.trusted).toBe(false);
      expect(res.ip).toBeNull();
    }

    // 3. Missing configured edge headers fail closed
    for (const edgeHeader of ["cf-connecting-ip", "x-real-ip", "x-vercel-forwarded-for"]) {
      process.env.TRUSTED_PROXY_HEADER = edgeHeader;
      expect(resolveTrustedClientIp(() => null).trusted).toBe(false);
    }
  });

  it("strips trusted upstream proxies right-to-left with TRUSTED_PROXY_IPS and fails closed on untrusted/malformed chains", () => {
    delete process.env.TRUSTED_PROXY_HEADER;
    delete process.env.TRUSTED_PROXY_HOPS;
    delete process.env.VERCEL;

    // Preconditions: 203.0.113.55 is configured as trusted proxy
    // Attack Scenario: spoofed leftmost entry + real client + trusted proxy
    // Expected Result: extracts "9.9.9.9" (strips 203.0.113.55, stops before 1.2.3.4)
    process.env.TRUSTED_PROXY_IPS = "203.0.113.55";
    expect(
      resolveTrustedClientIp((name) =>
        name === "x-forwarded-for" ? "1.2.3.4, 9.9.9.9, 203.0.113.55" : null
      )
    ).toEqual({
      trusted: true,
      ip: "9.9.9.9",
      provider: "proxy-ips",
      family: 4,
    });

    // Multi-proxy IPv4 + compressed/expanded IPv6 canonical matching
    process.env.TRUSTED_PROXY_IPS = "10.0.0.5, 2001:0db8:0000::10";
    expect(
      resolveTrustedClientIp((name) =>
        name === "x-forwarded-for"
          ? "1.1.1.1, 198.51.100.42, 2001:db8::10, 10.0.0.5"
          : null
      )
    ).toEqual({
      trusted: true,
      ip: "198.51.100.42",
      provider: "proxy-ips",
      family: 4,
    });

    // Failure Condition: direct-to-origin bypass (last hop NOT in TRUSTED_PROXY_IPS) -> fail closed
    process.env.TRUSTED_PROXY_IPS = "203.0.113.55";
    expect(
      resolveTrustedClientIp((name) =>
        name === "x-forwarded-for" ? "9.9.9.9, 198.51.100.88" : null
      )
    ).toEqual({
      trusted: false,
      ip: null,
      reason: "UNTRUSTED_LAST_PROXY_HOP",
    });

    // Failure Condition: chain contains ONLY trusted proxies and no client IP -> fail closed
    expect(
      resolveTrustedClientIp((name) =>
        name === "x-forwarded-for" ? "203.0.113.55" : null
      )
    ).toEqual({
      trusted: false,
      ip: null,
      reason: "NO_CLIENT_IP_BEFORE_PROXIES",
    });

    // Failure Condition: invalid hop encountered while walking chain -> fail closed
    expect(
      resolveTrustedClientIp((name) =>
        name === "x-forwarded-for" ? "9.9.9.9, spoofed_garbage, 203.0.113.55" : null
      )
    ).toEqual({
      trusted: false,
      ip: null,
      reason: "MALFORMED_X_FORWARDED_FOR_CHAIN",
    });

    // Failure Condition: empty or malformed TRUSTED_PROXY_IPS -> fail closed
    for (const badAllowlist of ["", "not-an-ip", "203.0.113.55, , 10.0.0.1"]) {
      process.env.TRUSTED_PROXY_IPS = badAllowlist;
      expect(
        resolveTrustedClientIp((name) =>
          name === "x-forwarded-for" ? "9.9.9.9, 203.0.113.55" : null
        )
      ).toEqual({
        trusted: false,
        ip: null,
        reason: "INVALID_TRUSTED_PROXY_IPS",
      });
    }
  });

  it("normalizes IPv6, unwraps IPv4-mapped IPv6 consistently, and rejects duplicated/unspecified/leading-zero headers", () => {
    delete process.env.TRUSTED_PROXY_HEADER;
    delete process.env.TRUSTED_PROXY_IPS;
    delete process.env.TRUSTED_PROXY_HOPS;
    delete process.env.VERCEL;

    // 1. IPv4-mapped IPv6 proxy in TRUSTED_PROXY_IPS matches canonical IPv4 allowlist
    process.env.TRUSTED_PROXY_IPS = "203.0.113.55";
    expect(
      resolveTrustedClientIp((name) =>
        name === "x-forwarded-for" ? "::ffff:198.51.100.10, ::ffff:cb00:7137" : null
      )
    ).toEqual({
      trusted: true,
      ip: "198.51.100.10",
      provider: "proxy-ips",
      family: 4,
    });

    // 2. Consistent rate-limit canonical IP across uppercase/expanded IPv6 vs compressed IPv6
    delete process.env.TRUSTED_PROXY_IPS;
    process.env.TRUSTED_PROXY_HEADER = "cf-connecting-ip";
    const v6Expanded = resolveTrustedClientIp((name) =>
      name === "cf-connecting-ip" ? "2001:0DB8:0000:0000:0000:0000:0000:0001" : null
    );
    const v6Compressed = resolveTrustedClientIp((name) =>
      name === "cf-connecting-ip" ? "2001:db8::1" : null
    );
    expect(v6Expanded).toEqual(v6Compressed);
    expect(v6Expanded).toEqual({
      trusted: true,
      ip: "2001:db8::1",
      provider: "cloudflare",
      family: 6,
    });

    // 3. Rejects duplicated edge headers, unspecified (0.0.0.0 / ::), leading-zero IPv4, and empty chains
    for (const invalidSingle of ["192.0.2.1, 192.0.2.2", "0.0.0.0", "::", "::ffff:0.0.0.0", "010.0.0.1"]) {
      expect(
        resolveTrustedClientIp((name) => (name === "cf-connecting-ip" ? invalidSingle : null)).trusted
      ).toBe(false);
    }

    delete process.env.TRUSTED_PROXY_HEADER;
    process.env.TRUSTED_PROXY_IPS = "203.0.113.55";
    for (const emptyOrMalformedXff of ["", "   ", ", 203.0.113.55", "9.9.9.9, 203.0.113.55,"]) {
      expect(
        resolveTrustedClientIp((name) =>
          name === "x-forwarded-for" ? emptyOrMalformedXff : null
        ).trusted
      ).toBe(false);
    }
  });

  it("evaluates STRICT_TRUSTED_PROXY deterministically", () => {
    delete process.env.STRICT_TRUSTED_PROXY;
    expect(isStrictTrustedProxyEnabled()).toBe(false);
    process.env.STRICT_TRUSTED_PROXY = "false";
    expect(isStrictTrustedProxyEnabled()).toBe(false);
    process.env.STRICT_TRUSTED_PROXY = " TRUE ";
    expect(isStrictTrustedProxyEnabled()).toBe(true);
  });
});
