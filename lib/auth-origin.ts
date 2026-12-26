import { ROUTES } from "@/lib/routes";

export function isLocalhostHostname(hostname: string): boolean {
  const normalized = hostname.toLowerCase();
  return normalized === "localhost" || normalized === "127.0.0.1";
}

/**
 * Validates and normalizes an origin URL (`scheme://host[:port]`).
 * Rejects embedded credentials, paths, query strings, fragments, and non-HTTPS
 * protocols on non-local hostnames.
 */
export function parseSafeOrigin(
  rawOrigin: string,
  options: { allowLocalhostHttp?: boolean; disallowLocalhost?: boolean } = {}
): string | null {
  const allowLocalhostHttp = options.allowLocalhostHttp ?? true;
  const disallowLocalhost = options.disallowLocalhost ?? false;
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

  const isLocal = isLocalhostHostname(hostname);
  if (disallowLocalhost && isLocal) {
    return null;
  }

  if (parsed.protocol === "https:") {
    return parsed.origin.toLowerCase();
  }
  if (parsed.protocol === "http:" && allowLocalhostHttp && isLocal) {
    return parsed.origin.toLowerCase();
  }
  return null;
}

/**
 * Resolves the canonical public application origin on the server without ever
 * falling back to `localhost` or Production in Staging Preview.
 */
export function resolveCanonicalAppOrigin(
  requestHeaders?: { get(name: string): string | null } | null,
  env: Record<string, string | undefined> = process.env
): string | null {
  const vercelEnv = env.VERCEL_ENV?.trim().toLowerCase();
  const isHostedVercel = vercelEnv === "preview" || vercelEnv === "production";

  const configuredRaw = env.NEXT_PUBLIC_APP_URL?.trim();
  if (configuredRaw) {
    return parseSafeOrigin(configuredRaw, {
      allowLocalhostHttp: !isHostedVercel,
      disallowLocalhost: isHostedVercel,
    });
  }

  if (vercelEnv === "preview") {
    return null;
  }

  if (vercelEnv === "production") {
    const prodHost = env.VERCEL_PROJECT_PRODUCTION_URL?.trim().replace(/\/+$/, "");
    if (!prodHost || /[\s/@\\?#]/.test(prodHost)) {
      return null;
    }
    return parseSafeOrigin(`https://${prodHost}`, {
      allowLocalhostHttp: false,
      disallowLocalhost: true,
    });
  }

  if (!requestHeaders) {
    return null;
  }

  const rawHost =
    requestHeaders.get("x-forwarded-host")?.split(",")[0]?.trim() ||
    requestHeaders.get("host")?.split(",")[0]?.trim() ||
    "";
  if (!rawHost || /[\s/@\\?#]/.test(rawHost)) {
    return null;
  }

  const hostLower = rawHost.toLowerCase();
  const hostname = hostLower.replace(/:\d+$/, "");
  if (!hostname || !/^[a-z0-9.-]+$/.test(hostname)) {
    return null;
  }

  const rawProto = requestHeaders.get("x-forwarded-proto")?.split(",")[0]?.trim().toLowerCase();
  const proto = rawProto === "http" && isLocalhostHostname(hostname) ? "http" : "https";
  return parseSafeOrigin(`${proto}://${hostLower}`, { allowLocalhostHttp: true });
}

/**
 * Builds the canonical HTTPS Supabase Auth callback URL (`/auth/callback`).
 */
export function buildServerAuthCallbackUrl(
  requestHeaders?: { get(name: string): string | null } | null,
  env: Record<string, string | undefined> = process.env
): string | null {
  const origin = resolveCanonicalAppOrigin(requestHeaders, env);
  if (!origin) return null;
  return `${origin}${ROUTES.authCallback}`;
}
