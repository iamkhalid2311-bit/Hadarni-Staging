# Hadarni Test Suite

## Structure

- `tests/unit/` — Pure cryptographic, TOTP/QR, and trusted proxy IP unit tests (`totp-qr.test.ts`, `security-ip.test.ts`).
- `tests/integration/` — Server Action & business logic integration tests (`attendance-engine.test.ts`, `auth-and-actions.test.ts`) running via **Vitest** (`vitest.config.ts`).
- `tests/database/` — Live PostgreSQL / Supabase single-connection RLS & transaction verification suites (`clean-rebuild-rls.sql`, `session-start-rls.sql`, `r2_3_hardening_rls.sql`, `r2_3_1_privileges_and_concurrency.sql`, `r2_3_2_public_and_acl_audit.sql`, `r2_3_3_final_closure.sql`), wrapped in `BEGIN ... ROLLBACK` with strict SQLSTATE assertions and zero `WHEN OTHERS THEN NULL` swallowing.
- `tests/concurrency-race.md` — Dual-connection (`psql`) multi-session race test harness covering **R2.2 S4, S5, S7** (`start_session_atomic` vs suspension & duplicate starts) and R2.1 cooldown/attendance races.

## Commands

```bash
npm install   # Once on Node >=20.9.0 to sync package-lock.json after adding vitest
npm ci
npm run test:run
npm run test:coverage
```

> **Note:** `tests/database/clean-rebuild-rls.sql`, `tests/database/session-start-rls.sql`, and `tests/concurrency-race.md` must be executed directly against a fresh **Staging** PostgreSQL/Supabase instance populated with `supabase/schema/00..04` using `psql -v ON_ERROR_STOP=1`. Do **not** execute against Production.
