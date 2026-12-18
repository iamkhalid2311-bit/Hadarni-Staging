# R2.3.6 — Independent Security Audit & Final Corrective Report

**Project:** حضّرني | Hadarni (Next.js 16.2.2 App Router + React 19 + TypeScript Strict + Supabase Auth / PostgreSQL)  
**Branch:** `fix-v01-student-isolation`  
**Audit Method:** Full repository-wide static audit of all application routes, Server Actions, security helpers, schema DDL, RLS/ACLs, chronological R2.3–R2.3.3 migrations, unit/integration tests, PostgreSQL verification suites, and build/dependency configuration.

---

## 1. Executive Security Verdict

**OVERALL VERDICT: `IMPLEMENTED — BLOCKED FOR FINAL VERIFICATION`**

All identified security, IP-canonicalization, and test-harness defects across TypeScript and PostgreSQL test suites have been corrected without modifying UI layouts, Model A tenant boundaries, open self-registration (`account_status = 'active'`), TOTP/QR cryptography, attendance rules, or previously deployed migrations (`supabase/schema/*`, `supabase/migrations/20261212_r2_3*`).

However, **`APPROVED` cannot be declared** because runtime build/test tooling (`node`, `npm`, `npx`, `node_modules`) and PostgreSQL (`psql` / Staging instance) are unavailable in this environment, and `package-lock.json` remains out of sync with `package.json` pending `npm` execution.

---

## 2. Confirmed Findings, Severity & Root Causes

### Finding 1 (`HIGH`) — Broken Server Action Call Signatures & Silent Failures in `tests/integration/auth-and-actions.test.ts`
- **Location:** [tests/integration/auth-and-actions.test.ts](file:///c:/Users/khali/Desktop/hadarny/tests/integration/auth-and-actions.test.ts#L533-L553), [auth-and-actions.test.ts](file:///c:/Users/khali/Desktop/hadarny/tests/integration/auth-and-actions.test.ts#L641-L650)
- **Root Cause:** `uploadStudentsAction(courseId, studentsData, enrollmentsData)` in [app/admin/students/actions.ts](file:///c:/Users/khali/Desktop/hadarny/app/admin/students/actions.ts#L145-L173) requires a 3rd `enrollmentsData` array argument (`!Array.isArray(enrollmentsData)` returns `{ error: "صيغة البيانات المرسلة غير صالحة." }`). Previous releases left 2-argument calls on lines 534, 541, and 633, which would fail both `tsc --noEmit` and `vitest run` (`upA.success === undefined`, `stuA === undefined`).
- **Fix:** Updated all `uploadStudentsAction` calls to pass valid matching `enrollmentsData` arrays and added a negative regression check confirming missing `enrollmentsData` rejects cleanly.

### Finding 2 (`HIGH`) — Non-Canonical IPv6 & Unhandled IPv4-Mapped IPv6 in Trusted Client IP Resolution & Rate-Limit Identity
- **Location:** [lib/security.ts](file:///c:/Users/khali/Desktop/hadarny/lib/security.ts#L103-L189), [lib/security.ts](file:///c:/Users/khali/Desktop/hadarny/lib/security.ts#L350-L366), [tests/unit/security-ip.test.ts](file:///c:/Users/khali/Desktop/hadarny/tests/unit/security-ip.test.ts#L105-L120), [security-ip.test.ts](file:///c:/Users/khali/Desktop/hadarny/tests/unit/security-ip.test.ts#L311-L365)
- **Root Cause:**
  1. `resolveTrustedClientIp()` returned raw uncanonicalized IP strings (`2001:0DB8::1`, `::ffff:198.51.100.10`) instead of normalizing them before `getClientIpHash()` hashed `ip:${resolved.ip}`, splitting rate-limit buckets across semantically identical IP representations.
  2. `canonicalizeIpForComparison()` converted `::ffff:203.0.113.55` to `::ffff:cb00:7137` instead of unwrapping IPv4-mapped IPv6 to `203.0.113.55`, preventing dual-stack proxy IPs from matching bare IPv4 entries in `TRUSTED_PROXY_IPS`.
  3. Unspecified (`0.0.0.0`, `::`, `::ffff:0.0.0.0`) and leading-zero IPv4 octet forms were not uniformly guarded inside canonicalization.
- **Fix:** Implemented `unwrapAndCanonicalizeIp()` inside [lib/security.ts](file:///c:/Users/khali/Desktop/hadarny/lib/security.ts#L106-L170) to unwrap `::ffff:a.b.c.d` / `::ffff:xxxx:yyyy` to canonical IPv4 (`family: 4`), canonicalize IPv6 to lowercase compressed RFC 5952 form (`family: 6`), enforce strict decimal IPv4 octets, and reject unspecified addresses (`0.0.0.0`, `::`). Added regression vectors in [tests/unit/security-ip.test.ts](file:///c:/Users/khali/Desktop/hadarny/tests/unit/security-ip.test.ts#L311-L365).

### Finding 3 (`MEDIUM`) — Unexercised Vercel Proxy Path & Leaked Env Vars in `tests/integration/attendance-engine.test.ts`
- **Location:** [tests/integration/attendance-engine.test.ts](file:///c:/Users/khali/Desktop/hadarny/tests/integration/attendance-engine.test.ts#L103-L110), [attendance-engine.test.ts](file:///c:/Users/khali/Desktop/hadarny/tests/integration/attendance-engine.test.ts#L753-L810)
- **Root Cause:** The `next/headers` mock omitted `x-vercel-forwarded-for`, causing the test to delete `VERCEL` and silently fall back to `TRUSTED_PROXY_HOPS="1"`, while `finally` failed to restore `STRICT_TRUSTED_PROXY`, `VERCEL`, `TRUSTED_PROXY_HEADER`, and `TRUSTED_PROXY_IPS`.
- **Fix:** Extended the `next/headers` mock with `clientState.vercelIp` for `x-vercel-forwarded-for`, verified `VERCEL=1` under `STRICT_TRUSTED_PROXY=true`, and restored all 5 proxy env vars in `finally`.

### Finding 4 (`LOW`) — Stale `authenticated` JWT Claims Retained During `service_role` Test Sections in SQL Suites
- **Location:** [tests/database/r2_3_hardening_rls.sql](file:///c:/Users/khali/Desktop/hadarny/tests/database/r2_3_hardening_rls.sql#L61-L65), [tests/database/r2_3_1_privileges_and_concurrency.sql](file:///c:/Users/khali/Desktop/hadarny/tests/database/r2_3_1_privileges_and_concurrency.sql#L234-L239), [tests/database/r2_3_3_final_closure.sql](file:///c:/Users/khali/Desktop/hadarny/tests/database/r2_3_3_final_closure.sql#L291-L295), [tests/database/session-start-rls.sql](file:///c:/Users/khali/Desktop/hadarny/tests/database/session-start-rls.sql#L28-L32)
- **Root Cause:** Switching to `SET LOCAL ROLE service_role` only updated `request.jwt.claim.role` without clearing prior `request.jwt.claim.sub` / `request.jwt.claims` JSON GUCs set during preceding `authenticated` blocks.
- **Fix:** Explicitly reset `request.jwt.claim.sub = ''` and `request.jwt.claims = '{"role":"service_role"}'` before `service_role` execution blocks (and empty `''` claims for NULL-role checks).

### Finding 5 (`ENVIRONMENT BLOCKER`) — `package-lock.json` Dependency Mismatch & Absent Node/PostgreSQL Toolchains
- **Location:** [package.json](file:///c:/Users/khali/Desktop/hadarny/package.json#L53-L54), [package-lock.json](file:///c:/Users/khali/Desktop/hadarny/package-lock.json)
- **Root Cause:** `package.json` declares `"vitest": "^3.2.4"` and `"@vitest/coverage-v8": "^3.2.4"`, while `package-lock.json` contains zero `vitest` entries. Additionally, `node`, `npm`, `node_modules/`, and `psql` are absent in this environment.
- **Fix:** Documented as `BLOCKED`; lockfile hashes were intentionally NOT hand-fabricated per policy. Must be regenerated via `npm install --package-lock-only --ignore-scripts`.

---

## 3. Exact Files Changed & Migrations Created

### Modified Files in R2.3.6
1. [lib/security.ts](file:///c:/Users/khali/Desktop/hadarny/lib/security.ts) — IPv4-mapped IPv6 unwrapping, RFC 5952 IPv6 canonicalization, unspecified/leading-zero rejection, consistent rate-limit IP hashing.
2. [tests/unit/security-ip.test.ts](file:///c:/Users/khali/Desktop/hadarny/tests/unit/security-ip.test.ts) — Canonical `::ffff:` unwrapping expectation & regression tests for dual-stack proxy allowlists, canonical IPv6 equality, duplicated headers, unspecified IPs, leading-zero IPv4, and empty chains.
3. [tests/integration/auth-and-actions.test.ts](file:///c:/Users/khali/Desktop/hadarny/tests/integration/auth-and-actions.test.ts) — Corrected `uploadStudentsAction` 3-argument signatures + negative test for missing `enrollmentsData`.
4. [tests/integration/attendance-engine.test.ts](file:///c:/Users/khali/Desktop/hadarny/tests/integration/attendance-engine.test.ts) — Realistic `x-vercel-forwarded-for` mock support & complete env cleanup in `finally`.
5. [tests/database/r2_3_hardening_rls.sql](file:///c:/Users/khali/Desktop/hadarny/tests/database/r2_3_hardening_rls.sql), [tests/database/r2_3_1_privileges_and_concurrency.sql](file:///c:/Users/khali/Desktop/hadarny/tests/database/r2_3_1_privileges_and_concurrency.sql), [tests/database/r2_3_3_final_closure.sql](file:///c:/Users/khali/Desktop/hadarny/tests/database/r2_3_3_final_closure.sql), [tests/database/session-start-rls.sql](file:///c:/Users/khali/Desktop/hadarny/tests/database/session-start-rls.sql) — Clean JWT GUC resets between role contexts.

### Migrations Created
- **None.** Independent audit of [supabase/schema/00..04](file:///c:/Users/khali/Desktop/hadarny/supabase/schema/03_rls_grants.sql) and chronological migrations `20261212_r2_3` through `20261212_r2_3_3` confirmed no new schema/ACL defects requiring `20261212_r2_3_6_independent_security_audit.sql`:
  - All 13 `public` tables enable RLS and revoke `PUBLIC`/`anon` privileges.
  - `students.device_fingerprint` column ACLs remain revoked from client roles (`PUBLIC`, `anon`, `authenticated`), with `has_device_bound` boolean generated column and `instructor_reset_student_fingerprint(UUID)` RPC intact.
  - Direct client writes to `attendance`, `attendance_audit_logs`, and `sessions` remain revoked; writes route exclusively through `finalize_student_attendance_atomic`, `instructor_record_manual_attendance`, `start_session_atomic`, and `close_session_atomic`.
  - Lock acquisition across `platform_set_instructor_status`, `start_session_atomic`, `close_session_atomic`, `create_attendance_challenge_atomic`, `consume_attendance_challenge`, `finalize_student_attendance_atomic`, `instructor_record_manual_attendance`, and `delete_instructor_student_safe` follows strict ascending order `L1 (instructors) -> L2 (sessions) -> L3 (attendance_challenges) -> L4 (students) -> L5 (attendance)`.
  - Zero SQL files invoke invalid `has_*_privilege('public', ...)`; all `PUBLIC` checks query `0::oid` / `aclexplode` / `information_schema` with `grantee = 'PUBLIC'`.

---

## 4. Executed Commands & Verification Results

| Check / Command | Status | Observed Evidence |
|---|---|---|
| `git diff --stat -- app/ components/ supabase/ lib/ tests/` | `PASS` | Executed; confirmed UI/crypto/previously deployed schema & migrations unchanged while targeting fixes. |
| `Select-String -Path package.json,package-lock.json -Pattern 'vitest'` | `FAIL` | `package.json` lines 10–12, 53–54 declare `vitest` & `@vitest/coverage-v8` (`^3.2.4`); `package-lock.json` returned zero matches. |
| `Select-String` scan for `has_*_privilege('public'` across all SQL | `PASS` | Executed; zero invalid `'public'` pseudo-role privilege calls found across `supabase/` and `tests/database/`. |
| `node -v` / `npm -v` / `psql --version` / `Test-Path node_modules` | `BLOCKED` | `node`, `npm`, and `psql` not recognized on `PATH`; `node_modules/` = `False`. |
| `npm install --package-lock-only --ignore-scripts` | `BLOCKED` | Cannot run without `npm`. |
| `npm ci --ignore-scripts` | `BLOCKED` | Cannot run without `npm` and synced `package-lock.json`. |
| `npx tsc --noEmit` | `BLOCKED` | Cannot run without `node`/`node_modules`. |
| `npm run lint` | `BLOCKED` | Cannot run without `npm`/`node_modules`. |
| `npx vitest run` | `BLOCKED` | Cannot run without `node`/`node_modules`. |
| `npm run build` | `BLOCKED` | Cannot run without `npm`/`node_modules`. |
| Staging SQL schema + migrations + `tests/database/*.sql` (`ON_ERROR_STOP=1`) | `BLOCKED` | Cannot run without `psql` and an isolated Supabase/PostgreSQL Staging database. |
| Dual-connection `psql` race tests ([tests/concurrency-race.md](file:///c:/Users/khali/Desktop/hadarny/tests/concurrency-race.md)) | `BLOCKED` | Cannot run without `psql` and Staging PostgreSQL connections. |

---

## 5. Remaining Deployment Requirements (Mandatory Before Sign-Off)

1. **Dependency & Build Verification (Node.js `>=20.9.0`):**
   ```bash
   npm install --package-lock-only --ignore-scripts
   npm ci --ignore-scripts
   npx tsc --noEmit
   npm run lint
   npx vitest run
   npm run build
   ```
2. **PostgreSQL Staging Verification (`ON_ERROR_STOP=1`):**
   - Execute `supabase/schema/00_extensions.sql` through `supabase/schema/03_rls_grants.sql`, then migrations `20261212_r2_3` through `20261212_r2_3_3`, then [supabase/schema/04_verify_bootstrap.sql](file:///c:/Users/khali/Desktop/hadarny/supabase/schema/04_verify_bootstrap.sql) as documented in [supabase/DATABASE-SETUP.md](file:///c:/Users/khali/Desktop/hadarny/supabase/DATABASE-SETUP.md).
   - Execute all 6 single-connection test suites in [tests/database/](file:///c:/Users/khali/Desktop/hadarny/tests/database/clean-rebuild-rls.sql) (`BEGIN; ... ROLLBACK;`).
   - Execute the dual-connection concurrency scenarios in [tests/concurrency-race.md](file:///c:/Users/khali/Desktop/hadarny/tests/concurrency-race.md).
3. **Production Proxy & Origin Lockdown:**
   - Configure firewall/network ingress so direct-to-origin traffic bypassing the reverse proxy is blocked.
   - Set exact production environment variables (`VERCEL=1`, or `TRUSTED_PROXY_HEADER`, or `TRUSTED_PROXY_IPS`, or `TRUSTED_PROXY_HOPS`) and enable `STRICT_TRUSTED_PROXY=true`.
