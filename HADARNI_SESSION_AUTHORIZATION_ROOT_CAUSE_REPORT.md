# HADARNI — SESSION AUTHORIZATION AUDIT & LIVE START FAILURE REPORT

**Status:** `FIXED — RUNTIME VERIFICATION PENDING`  
**Target Environment:** `https://wbyowihgqhxgyhjkuiwk.supabase.co`  
**Application Stack:** Next.js 16.2.2 App Router, React 19, TypeScript (strict), Supabase SSR / PostgREST, PostgreSQL RLS + `SECURITY DEFINER` RPCs

---

## 1. Executive Summary

Attempting to start an attendance session from the live instructor dashboard failed with the authorization alert `"غير مصرح لك. يرجى تسجيل الدخول."` (mapped from RPC error `UNAUTHORIZED_INSTRUCTOR`), even though the instructor (`iamkhalid2311@gmail.com`) was cleanly authenticated, active in `public.instructors`, owned the course (`برمجة متقدمة`), and had already uploaded 23 students.

Live probing against the connected Supabase Cloud project identified **two database authorization bugs** caused by modern Supabase Cloud (`PostgREST v12+` / `sb_publishable_*` and `sb_secret_*` opaque keys) and SQL Editor bootstrap grants:

1. **Primary Root Cause (`UNAUTHORIZED_INSTRUCTOR` / `UNAUTHORIZED_CALLER_ROLE`):** All 10 role-checked `SECURITY DEFINER` RPCs from `20261212_r2_3_security_hardening.sql` read only the legacy GUC `pg_catalog.current_setting('request.jwt.claim.role', true)`. Modern Supabase Cloud PostgREST populates `request.jwt.claims` (JSON) instead, leaving `request.jwt.claim.role` `NULL` and rejecting valid authenticated and `service_role` calls.
2. **Secondary Root Cause (`403 / 42501 permission denied for table ...`):** Tables created via the SQL Editor bootstrap script lacked explicit `GRANT SELECT, INSERT, UPDATE, DELETE ... TO service_role`, blocking server-side admin/secret lookups (including reading `session_secrets` inside `startSessionAction` right after session creation and rate-limit / attendance engine queries).

Both issues are fixed in forward-only migration [20261218_r2_3_9_supabase_cloud_grants_and_claims.sql](file:///c:/Users/khali/Desktop/hadarny/supabase/migrations/20261218_r2_3_9_supabase_cloud_grants_and_claims.sql), alongside diagnostics logging in [actions.ts](file:///c:/Users/khali/Desktop/hadarny/app/admin/attendance/actions.ts#L117-L135), documentation updates in [DATABASE-SETUP.md](file:///c:/Users/khali/Desktop/hadarny/supabase/DATABASE-SETUP.md), and SQL regression coverage in [r2_3_9_supabase_cloud_claims.sql](file:///c:/Users/khali/Desktop/hadarny/tests/database/r2_3_9_supabase_cloud_claims.sql). Application typecheck, lint, unit/integration tests, and production build all pass. **Runtime database verification remains pending** because local environment credentials only authenticate HTTPS PostgREST/Auth and cannot execute PostgreSQL DDL against Supabase Cloud.

---

## 2. Observed Failure Trace

From Next.js dev server trace logs and live Supabase API calls prior to remediation:

1. Instructor logged in and opened `/admin` (`GET /admin 200`).
2. Instructor created course `"برمجة متقدمة"` (`BA-01`, `archived_at: null`, ID `65527f93-6801-45f4-b35f-38d3b7ac0aba`) owned by `64c5693e-2afb-4a4a-a6e0-f72a27b08cfc`.
3. Instructor uploaded 23 students via `uploadStudentsAction` (`enroll_course_students_model_a` succeeded because it relies on `auth.uid()` / `is_active_instructor()` without reading `request.jwt.claim.role`).
4. Instructor clicked Start Session, invoking `startSessionAction("65527f93-6801-45f4-b35f-38d3b7ac0aba")` 3 times.
5. `startSessionAction` called `supabase.rpc("start_session_atomic", { p_course_id })`.
6. PostgreSQL rejected the RPC with HTTP `400`, error code `P0001`, message `UNAUTHORIZED_INSTRUCTOR`.
7. [startSessionAction](file:///c:/Users/khali/Desktop/hadarny/app/admin/attendance/actions.ts#L128-L130) matched `errMsg.includes("UNAUTHORIZED_INSTRUCTOR")` and returned `{ error: "غير مصرح لك. يرجى تسجيل الدخول." }`.

---

## 3. Live Database Identity & State Inspection

Direct verification against `https://wbyowihgqhxgyhjkuiwk.supabase.co` confirmed there was **no missing profile, UUID mismatch, suspension, or RLS ownership failure**:

| Check | Observed Live Result |
| --- | --- |
| `auth.users` & `public.instructors` UUID match | Matched (`64c5693e-2afb-4a4a-a6e0-f72a27b08cfc`, `iamkhalid2311@gmail.com`, `confirmed: true`) |
| Instructor profile & status | `name: "د. خالد مصطفى أنور"`, `account_status: "active"` (`200 OK`) |
| Course ownership | `65527f93-6801-45f4-b35f-38d3b7ac0aba` (`برمجة متقدمة`, `BA-01`, `archived_at: null`) owned by `64c5693e-2afb-4a4a-a6e0-f72a27b08cfc` (`200 OK`) |
| Enrolled student records | `23` students visible to instructor (`200 OK`) |
| `is_active_instructor()` RPC | `true` (`200 OK`) |
| JWT claims present in session | `claims.role === "authenticated"`, `claims.sub === "64c5693e-2afb-4a4a-a6e0-f72a27b08cfc"` |
| `start_session_atomic` RPC call | `400`, `P0001`, `UNAUTHORIZED_INSTRUCTOR` |
| `check_and_increment_rate_limit` (`service_role` RPC) | `400`, `P0001`, `UNAUTHORIZED_CALLER_ROLE` |
| `service_role` (`sb_secret_*`) table queries | `403`, `42501`, `permission denied for table <table_name>` across tested `public` tables |

---

## 4. Exact Root Causes

### Root Cause 1 — Legacy `request.jwt.claim.role` GUC Check in `SECURITY DEFINER` RPCs
In `20261212_r2_3_security_hardening.sql`, all 10 role-checked `SECURITY DEFINER` RPCs checked caller role strictly via:
```sql
pg_catalog.current_setting('request.jwt.claim.role', true)
```
Modern Supabase Cloud PostgREST (`v12+` with `sb_publishable_*` / `sb_secret_*` keys) passes JWT claims via the JSON GUC `request.jwt.claims` rather than the deprecated `request.jwt.claim.role` setting. As a result, `v_claim_role` evaluated to `NULL`, causing:
- Instructor RPCs (`start_session_atomic`, `close_session_atomic`, `instructor_record_manual_attendance`, `delete_instructor_student_safe`) to raise `UNAUTHORIZED_INSTRUCTOR`.
- Server-only `service_role` RPCs (including `check_and_increment_rate_limit` and the remaining 5 `service_role` RPCs) to raise `UNAUTHORIZED_CALLER_ROLE`.

### Root Cause 2 — Missing Explicit `service_role` Table Privileges
Bootstrapping the schema via Supabase SQL Editor (`hadarny_staging_bootstrap.sql`, consolidating `00..03` + `R2.3`–`R2.3.8`) did not grant `SELECT, INSERT, UPDATE, DELETE` on `public` tables to `service_role` (`03_rls_grants.sql` and prior hardening migrations explicitly targeted `authenticated`, `anon`, and `PUBLIC`). Consequently, server-side `service_role` PostgREST queries failed with `403 42501 permission denied` on `instructors`, `courses`, `students`, `course_enrollments`, `sessions`, `session_secrets`, `attendance`, `attendance_audit_logs`, `platform_admins`, `rate_limits`, and related tables—which would immediately break `getSessionDisplayTokensInternal()` after `start_session_atomic` succeeds.

---

## 5. Implemented Changes

1. **Forward-Only Database Migration:** [20261218_r2_3_9_supabase_cloud_grants_and_claims.sql](file:///c:/Users/khali/Desktop/hadarny/supabase/migrations/20261218_r2_3_9_supabase_cloud_grants_and_claims.sql)
   - Grants `SELECT, INSERT, UPDATE, DELETE` on all 13 `public` tables to `service_role`, leaving `PUBLIC`, `anon`, and `authenticated` strictly least-privilege.
   - Updates all 10 role-checked `SECURITY DEFINER` RPCs to resolve the caller role compatibly:
     ```sql
     COALESCE(
       NULLIF(pg_catalog.current_setting('request.jwt.claim.role', true), ''),
       NULLIF(pg_catalog.current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'
     )
     ```
   - Re-asserts the existing `REVOKE` / `GRANT` privilege matrix without weakening Model A isolation, RLS, or TOTP/QR validation.
2. **Server Action Diagnostic Logging:** [actions.ts](file:///c:/Users/khali/Desktop/hadarny/app/admin/attendance/actions.ts#L117-L135)
   - Added `console.error("[startSessionAction] Atomic RPC rejected:", errMsg || "NO_SESSION_RETURNED");` on RPC failure so backend rejection codes (`UNAUTHORIZED_INSTRUCTOR`, `UNAUTHORIZED_COURSE`, `ACTIVE_SESSION_ALREADY_EXISTS`, `INSTRUCTOR_SUSPENDED`) are visible in server logs without exposing secrets or altering user-facing messages.
3. **Database Regression Tests:** [r2_3_9_supabase_cloud_claims.sql](file:///c:/Users/khali/Desktop/hadarny/tests/database/r2_3_9_supabase_cloud_claims.sql)
   - Added a non-destructive (`BEGIN ... ROLLBACK`) SQL test suite verifying `service_role` table grants, `request.jwt.claims` JSON role resolution with empty `request.jwt.claim.role`, duplicate active session rejection, cross-instructor `close_session_atomic` rejection, electronic attendance, and clean rejection when both claim GUCs are empty.
4. **Setup Documentation:** [DATABASE-SETUP.md](file:///c:/Users/khali/Desktop/hadarny/supabase/DATABASE-SETUP.md)
   - Added `20261218_r2_3_9_supabase_cloud_grants_and_claims.sql` and `tests/database/r2_3_9_supabase_cloud_claims.sql` to the canonical setup and verification order.

---

## 6. Security Invariants Preserved

- **Model A Multi-Tenant Isolation:** `students.instructor_id`, composite foreign keys, and instructor ownership checks remain enforced at the database layer.
- **Self-Registration & Account Model:** Open signup with `account_status = 'active'` is unchanged; suspended instructors remain blocked by `is_active_instructor()` and atomic RPC checks.
- **No RLS Bypass & No Secret Exposure:** RLS remains enabled on all tenant tables; `SUPABASE_SERVICE_ROLE_KEY` remains strictly server-only; `students.device_fingerprint` and `session_secrets` remain shielded from `anon` and `authenticated`.
- **No Rewritten History:** Previously applied migrations were not modified; remediation was delivered cleanly in `20261218_r2_3_9_supabase_cloud_grants_and_claims.sql`.

---

## 7. Verification Results

### Executed Application Checks (After Final Edit)

| Check | Command | Outcome | Scope / Notes |
| --- | --- | --- | --- |
| Clean dependency install | `npm.cmd ci` | **PASS** (`Exit 0`) | 810 packages installed cleanly |
| TypeScript check | `npx.cmd tsc --noEmit` | **PASS** (`Exit 0`) | 0 errors |
| Linter | `npm.cmd run lint` | **PASS** (`Exit 0`) | 0 errors, 0 warnings |
| Automated test suite | `npx.cmd vitest run` | **PASS** (`Exit 0`) | 4 files, 21 / 21 tests passed (`totp-qr`, `security-ip`, `attendance-engine`, `auth-and-actions`) |
| Production build | `npm.cmd run build` | **PASS** (`Exit 0`) | 12/12 routes + Proxy Middleware built cleanly |

### Pending Runtime / Database Verification (`BLOCKED` Locally)

- **Why Pending:** Local workspace `.env.local` contains HTTPS Supabase API keys only (`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`). Direct PostgreSQL DDL execution (`SUPABASE_DB_URL`, `SUPABASE_ACCESS_TOKEN`, Supabase CLI login, `psql`) is unavailable in this environment, so `20261218_r2_3_9_supabase_cloud_grants_and_claims.sql` and `tests/database/*.sql` have **not** yet been executed against `wbyowihgqhxgyhjkuiwk.supabase.co`.

---

## 8. Final Steps Required to Complete Runtime Verification

1. Open the **Supabase SQL Editor** for project `wbyowihgqhxgyhjkuiwk`.
2. Execute the full contents of [20261218_r2_3_9_supabase_cloud_grants_and_claims.sql](file:///c:/Users/khali/Desktop/hadarny/supabase/migrations/20261218_r2_3_9_supabase_cloud_grants_and_claims.sql).
3. Run [r2_3_9_supabase_cloud_claims.sql](file:///c:/Users/khali/Desktop/hadarny/tests/database/r2_3_9_supabase_cloud_claims.sql) in the SQL Editor (or via `psql -v ON_ERROR_STOP=1` against staging) to confirm `service_role` grants and `request.jwt.claims` role checks pass.
4. In the live web app (`http://localhost:3000/admin/attendance`), sign in as `iamkhalid2311@gmail.com`, select course `"برمجة متقدمة"`, and click **Start Session** to confirm live QR + 4-digit TOTP rotation starts cleanly and student check-in succeeds.
