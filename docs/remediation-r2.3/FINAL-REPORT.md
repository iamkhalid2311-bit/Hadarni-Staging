# HADARNI — R2.3 SECURITY HARDENING REPORT

## 1. Status & Scope
- **Classification:** `R2.3 COMPLETE — PARTIALLY VERIFIED` *(all SQL migration, application, and test edits completed cleanly; runtime `npm ci` / `vitest` / `tsc` / `eslint` / `next build` / live PostgreSQL `psql` suites could not run in this sandbox because `node`, `npm`, `npx`, `psql`, and `node_modules` are absent).*

## 2. New Incremental Migration
- **`supabase/migrations/20261212_r2_3_security_hardening.sql`** (non-destructive forward migration applied cleanly on top of `supabase/schema/00..03`):
  1. **Preflight checks:** Blocks cleanly (`PREFLIGHT_BLOCKED`) if legacy multiple active sessions per instructor or unattributed manual attendance rows exist.
  2. **Attendance provenance + immutable audit table:** Adds `attendance_source` (`'electronic' | 'manual'`, default `'electronic'`), `recorded_by`, `manual_reason`, and consistency constraint `attendance_source_provenance_chk` on `public.attendance`, plus `public.attendance_audit_logs` (`MANUAL_MARK_PRESENT` / `MANUAL_MARK_ABSENT`, zero client writes).
  3. **Direct write lockdown on `attendance` and `sessions`:** Drops `attendance_insert_own`, `attendance_update_own`, `sessions_insert_own`, `sessions_update_own`; revokes ALL `INSERT`/`UPDATE`/`DELETE`/`TRUNCATE` from `PUBLIC, anon, authenticated` on `attendance` and `sessions` (retaining `SELECT` via `attendance_select_own` and `sessions_select_own` for dashboard & Realtime).
  4. **Hardened RPCs:**
     - `public.instructor_record_manual_attendance(p_session_id, p_student_id, p_reason, p_status, p_notes)` (`authenticated` only)
     - `public.close_session_atomic(p_session_id)` (`authenticated` only; closes active owned session + invalidates open challenges; prevents reopening closed sessions)
     - Updated `public.start_session_atomic(p_course_id)` + partial unique index `sessions_one_active_per_instructor_uidx` (enforces 1 active session per instructor)
     - Updated `public.delete_instructor_student_safe(p_student_id)` along canonical lock order `(1) instructors -> (3) attendance_challenges -> (4) students FOR UPDATE -> (5) attendance check`
     - Hardened all 6 `service_role`-only RPCs (`platform_set_instructor_status`, `check_and_increment_rate_limit`, `create_attendance_challenge_atomic`, `consume_attendance_challenge`, `record_attendance_attempt_failure`, `finalize_student_attendance_atomic`) to require `NULLIF(current_setting('request.jwt.claim.role', true), '') IS NOT DISTINCT FROM 'service_role'` (strictly rejecting `NULL`).
  5. **Device Fingerprint Privacy:** Revokes `SELECT(device_fingerprint)` on `public.students` from `PUBLIC, anon, authenticated`, adds generated boolean column `has_device_bound` (`device_fingerprint IS NOT NULL`), and grants `SELECT` on `has_device_bound` instead.

## 3. Application & Documentation Changes
- `lib/database.types.ts` — Updated `StudentRow` (`has_device_bound`), `AttendanceRow` (`attendance_source`, `recorded_by`, `manual_reason`), added `AttendanceAuditLogRow`.
- `lib/security.ts` — Added `resolveTrustedClientIp()` validating IP syntax via `node:net`, supporting `TRUSTED_PROXY_HEADER`, Vercel (`x-vercel-forwarded-for`), and rightmost `TRUSTED_PROXY_HOPS` in `x-forwarded-for` (ignoring spoofable leftmost entries).
- `app/admin/students/actions.ts` & `app/admin/students/page.tsx` — Switched student queries and UI checks from raw `device_fingerprint` to boolean `has_device_bound`.
- `app/admin/attendance/actions.ts` & `app/admin/attendance/page.tsx` — Mapped `ACTIVE_SESSION_ALREADY_EXISTS`; switched `closeSessionAction` to `close_session_atomic`; added `getSessionManualCandidatesAction` and `recordManualAttendanceAction`; exposed a compact inline manual attendance fallback drawer inside `المحضر اللحظي` and source badges (`حضور يدوي` vs `تم التحضير ✔️`).
- `supabase/DATABASE-SETUP.md` & `supabase/schema/04_verify_bootstrap.sql` — Integrated `20261212_r2_3_security_hardening.sql` into bootstrap & verification checks.
- Tests added/updated: `tests/database/r2_3_hardening_rls.sql`, `tests/unit/security-ip.test.ts`, `tests/integration/auth-and-actions.test.ts`, `tests/concurrency-race.md`, `tests/README.md`.

## 4. Verification & Pending External Gates
- **Executed:** Recursive static checks across codebase, migration, and SQL tests (`0` client writes to `attendance`/`sessions` in `app/`, `0` `device_fingerprint` selects in `app/admin/students/`, `0` `WHEN OTHERS` swallows in SQL tests).
- **NOT RUN (requires Node `>=20.9.0` + npm registry + Staging PostgreSQL):**
  - `npm install` (required once to sync `package-lock.json` for `vitest` + `@vitest/coverage-v8`), `npm ci`, `npx tsc --noEmit`, `npx eslint .`, `npx vitest run`, `npm run build`
  - Applying `supabase/schema/00..03` -> `supabase/migrations/20261212_r2_3_security_hardening.sql` -> `supabase/schema/04_verify_bootstrap.sql` on Staging PostgreSQL
  - Running `tests/database/clean-rebuild-rls.sql`, `tests/database/session-start-rls.sql`, `tests/database/r2_3_hardening_rls.sql`, and dual-connection race scenarios in `tests/concurrency-race.md`.
