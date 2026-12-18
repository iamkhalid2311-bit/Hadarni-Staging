# R2.3.2 — FINAL SECURITY CORRECTIONS REPORT
## Hadarni | حضّرني

**Final Status:** `R2.3.2 IMPLEMENTED — PARTIALLY VERIFIED`

All targeted R2.3.2 code, SQL migration, and test-suite fixes are implemented on disk without altering the UI, Model A workspace isolation, self-service instructor signup (`active`), or TOTP/QR cryptographic rules. Final approval (`R2.3.2 COMPLETE — APPROVED`) cannot be declared yet because `node`, `npm`, `npx`, `psql`, and outbound registry/database network access are unavailable in this local sandbox, leaving `package-lock.json` sync (`npm install` / `npm ci`), TypeScript/ESLint/Vitest/Next build execution, and Staging PostgreSQL tests unexecuted.

---

## 1. Summary of Issues Discovered
1. **Untrusted Static IP Hashing Fallback (`lib/security.ts`, `app/actions/attendance.ts`):** When no trusted reverse proxy was configured (or headers failed validation), `resolveTrustedClientIp()` returned `"untrusted-client"`, causing `getClientIpHash()` to hash a static string and mix untrusted requests into `meta:*` / `opts_ip:*` / `sub_ip:*` buckets and `actorKey`.
2. **Invalid `PUBLIC` Pseudo-Role Privilege Checks in SQL (`tests/database/r2_3_1_privileges_and_concurrency.sql`, `tests/database/session-start-rls.sql`, `supabase/schema/04_verify_bootstrap.sql`):** Calling `pg_catalog.has_table_privilege('public', ...)`, `pg_catalog.has_column_privilege('public', ...)`, and `pg_catalog.has_function_privilege('public', ...)` fails on PostgreSQL because `'public'` is a pseudo-role (OID `0`), not an entry in `pg_roles` (`ERROR: role "public" does not exist`). In addition, `proacl IS NULL` on `pg_proc` allows implicit `PUBLIC` `EXECUTE` unless revoked explicitly.
3. **`package-lock.json` Out of Sync (`package.json` vs `package-lock.json`):** `vitest` (`^3.2.4`) and `@vitest/coverage-v8` (`^3.2.4`) exist in `package.json` (`devDependencies`) without corresponding dependency entries or transitive graph in `package-lock.json`.

---

## 2. Implemented Fixes
1. **Trusted Proxy Fail-Closed IP Extraction (`lib/security.ts`, `app/actions/attendance.ts`):**
   - Refactored `resolveTrustedClientIp()` to return `{ trusted: true, ip, provider, family } | { trusted: false, ip: null, reason }` (`4` or `6` via `node:net`).
   - Updated `getClientIpHash()` to return `Promise<string | null>`, returning `null` whenever client IP is untrusted/unconfigured (never hashing fake IPs or untrusted headers).
   - Supports Vercel (`VERCEL=1` via `x-vercel-forwarded-for`), Cloudflare (`TRUSTED_PROXY_HEADER=cf-connecting-ip`), Nginx (`TRUSTED_PROXY_HEADER=x-real-ip` / `fly-client-ip` or validated numeric `TRUSTED_PROXY_HOPS` `1..10` reading the rightmost trusted hops of `x-forwarded-for`), and fails closed (`null`) if no proxy trust setting exists or hops/headers are malformed.
   - Updated `app/actions/attendance.ts` (`getSessionMetadata`, `getSessionOptions`, `submitAttendance`) so when `ipHash === null`, untrusted headers are never used in IP rate-limit buckets or `actorKey` (`actorKey` binds strictly to `hadarni_did` signed cookie and device/student limits; `STRICT_TRUSTED_PROXY="true"` rejects requests outright when untrusted). Zero raw IP/cookie/secret logging.
2. **True `PUBLIC` & Role ACL Hardening Migration (`supabase/migrations/20261212_r2_3_2_final_security_corrections.sql`):**
   - Explicitly revoked table privileges on all 13 `public` tables from `PUBLIC` and `anon`, and from `authenticated` on the 6 server-only tables.
   - Re-asserted explicit column-level ACLs on `students` (hiding `device_fingerprint`, exposing `has_device_bound`), `attendance`, `attendance_audit_logs`, and `sessions` (zero client `INSERT`/`UPDATE`/`REFERENCES`).
   - Explicitly revoked `PUBLIC` and locked `EXECUTE` ACLs (`pg_proc.proacl`) across all 16 functions in `public` (`authenticated` vs `service_role` vs trigger-only internal functions).
   - Locked `ALTER DEFAULT PRIVILEGES IN SCHEMA public` against accidental future `PUBLIC`/`anon` table, function, and sequence grants.
3. **Corrected Catalog & Runtime PostgreSQL ACL Tests (`tests/database/r2_3_2_public_and_acl_audit.sql` + fixes in prior test scripts):**
   - Eliminated ALL invalid `has_*_privilege('public', ...)` calls across `tests/database/r2_3_1_privileges_and_concurrency.sql`, `tests/database/session-start-rls.sql`, and `supabase/schema/04_verify_bootstrap.sql`.
   - Built `tests/database/r2_3_2_public_and_acl_audit.sql` verifying `pg_class.relacl`, `pg_attribute.attacl`, `pg_proc.proacl` (`grantee = 0::oid` / `NULL proacl`), `information_schema` (`table_privileges`, `column_privileges`, `routine_privileges`), `has_*_privilege` for `anon`, `authenticated`, `service_role`, plus `SET LOCAL ROLE` probes.

---

## 3. Modified & Created Files
- **Created:**
  - `supabase/migrations/20261212_r2_3_2_final_security_corrections.sql`
  - `tests/database/r2_3_2_public_and_acl_audit.sql`
  - `R2_3_2_FINAL_REPORT.md`
- **Modified:**
  - `lib/security.ts`
  - `app/actions/attendance.ts`
  - `supabase/schema/04_verify_bootstrap.sql`
  - `supabase/DATABASE-SETUP.md`
  - `tests/unit/security-ip.test.ts`
  - `tests/integration/attendance-engine.test.ts`
  - `tests/database/r2_3_1_privileges_and_concurrency.sql`
  - `tests/database/session-start-rls.sql`
  - `tests/README.md`

---

## 4. Migration Details (`20261212_r2_3_2_final_security_corrections.sql`)
- Non-destructive incremental migration applied strictly after:
  `00_extensions.sql` -> `01_tables.sql` -> `02_functions_triggers.sql` -> `03_rls_grants.sql` -> `20261212_r2_3_security_hardening.sql` -> `20261212_r2_3_1_security_review_fixes.sql`.
- Leaves all previous migrations untouched (`00..03`, `20261212_r2_3_*`, `20261212_r2_3_1_*`).

---

## 5. IP Extraction & Spoofing Test Status
- **Classification:** `NOT RUN` (Vitest unit & integration suites written in `tests/unit/security-ip.test.ts` and `tests/integration/attendance-engine.test.ts`; `node`/`npm`/`npx` absent locally).
- **Static Audit:** `PASS` — verified all callers of `getClientIpHash()` and `resolveTrustedClientIp()` handle `{ trusted: false, ip: null }` / `null` fail-closed cleanly.

---

## 6. `PUBLIC` Pseudo-Role & ACL Audit Status
- **Classification:** `NOT RUN` (live PostgreSQL/`psql` absent locally).
- **Static Audit:** `PASS` — verified `0` remaining invalid `has_*_privilege('public', ...)` calls across `supabase/` and `tests/`, and `0` `WHEN OTHERS` handlers in `tests/database/*.sql`.

---

## 7. `package-lock.json` Sync Status
- **Classification:** `BLOCKED`
- **Details:** `package.json` requires `"vitest": "^3.2.4"` and `"@vitest/coverage-v8": "^3.2.4"`, while `package-lock.json` (`lockfileVersion: 3`) lacks them. Because `node` (`>=20.9.0`), `npm`, and registry network access are unavailable in the sandbox, `npm install` could not run and no hashes/lock entries were fabricated manually.

---

## 8. TypeScript, ESLint, Vitest & Build Status
| Command | Status | Notes |
|---|---|---|
| `npm ci` | `BLOCKED` | `npm` missing locally AND requires prior `npm install` lockfile sync. |
| `npx tsc --noEmit` | `NOT RUN` | `npx` / `node_modules` unavailable locally. |
| `npx eslint .` | `NOT RUN` | `npx` / `node_modules` unavailable locally. |
| `npx vitest run` | `NOT RUN` | `npx` / `node_modules` unavailable locally. |
| `npm run build` | `NOT RUN` | `npm` / `node_modules` unavailable locally. |

---

## 9. PostgreSQL & Staging Status
- **Classification:** `NOT RUN`
- All schema files (`00..04`), incremental migrations (`R2.3`, `R2.3.1`, `R2.3.2`), SQL verification suites (`clean-rebuild-rls.sql`, `session-start-rls.sql`, `r2_3_hardening_rls.sql`, `r2_3_1_privileges_and_concurrency.sql`, `r2_3_2_public_and_acl_audit.sql`), and dual-connection race scenarios (`tests/concurrency-race.md`) are prepared for Staging execution under `psql -v ON_ERROR_STOP=1`.

---

## 10. Remaining Risks
1. `package-lock.json` will cause `npm ci` to fail until regenerated via `npm install` on an online Node `>=20.9.0` environment.
2. Live PostgreSQL compilation and runtime behavior of all migrations, RLS policies, ACL checks, and concurrent row locks remain unverified until executed on a Staging database.
3. Without configuring a reverse proxy trust env var in production, `getClientIpHash()` safely fails closed to `null` (falling back to device-cookie limits rather than IP limits unless `STRICT_TRUSTED_PROXY="true"` rejects untrusted proxy connections).

---

## 11. Required Deployment Environment Settings
- **Runtime:** Node.js `>=20.9.0` (matches `next@16.2.2`).
- **Required Reverse Proxy Configuration (choose matching platform):**
  - **Vercel:** Automatic (`VERCEL=1` trusts `x-vercel-forwarded-for`).
  - **Cloudflare:** Set `TRUSTED_PROXY_HEADER=cf-connecting-ip` (and restrict origin ingress strictly to Cloudflare IPs / tunnel).
  - **Nginx / Custom Reverse Proxy:** Set `TRUSTED_PROXY_HEADER=x-real-ip` (with `proxy_set_header X-Real-IP $remote_addr;`) **or** set `TRUSTED_PROXY_HOPS=<exact_proxy_count_1_to_10>` when using `X-Forwarded-For`.
  - **Strict Mode (Optional):** Set `STRICT_TRUSTED_PROXY=true` to reject attendance requests if a trusted client IP cannot be established.
- **Core Supabase / Security Env Vars:** `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `ATTENDANCE_HMAC_SECRET`.
