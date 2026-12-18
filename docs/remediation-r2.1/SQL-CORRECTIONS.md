# HADARNI — R2.1 SQL CORRECTIONS

## 1. Built-in `GREATEST` Conditional Expression Fix
- **File:** `supabase/schema/02_functions_triggers.sql` (`record_attendance_attempt_failure`)
- **Line Before:** `locked_until = pg_catalog.greatest(` (previously line 489 before adding `create_attendance_challenge_atomic`)
- **Line After:** `locked_until = GREATEST(` (currently line 620)
- **Technical Reason:** In PostgreSQL, `GREATEST`, `LEAST`, `COALESCE`, and `NULLIF` are SQL grammar keywords mapped directly to parser AST nodes (`MinMaxExpr` / `CoalesceExpr`), not callable functions registered in `pg_catalog.pg_proc`. Qualifying `greatest` with `pg_catalog.` fails execution in PostgreSQL even under `SET search_path = ''`. Leaving `GREATEST(...)` unqualified parses validly while keeping `search_path = ''` hardened for every table and function reference.

## 2. Full `pg_catalog.` Audit Across `supabase/schema/02_functions_triggers.sql`
Every remaining `pg_catalog.*` usage was verified against PostgreSQL `pg_proc`:
- Valid `pg_catalog` functions confirmed: `pg_catalog.now`, `pg_catalog.left`, `pg_catalog.btrim`, `pg_catalog.char_length`, `pg_catalog.current_setting`, `pg_catalog.jsonb_typeof`, `pg_catalog.jsonb_array_length`, `pg_catalog.jsonb_array_elements`, `pg_catalog.make_interval`.
- Invalid `pg_catalog.(greatest|least|coalesce|nullif)` count across all `.sql` files after R2.1: **0**.

## 3. Temporary Cooldown Semantics Preserved
- `COALESCE(public.attendance_attempts.locked_until, v_now)` protects against `NULL` `locked_until`.
- Failures `1..4` apply `30s` temporary cooldown; failure `>=5` applies `120s`; `600s` inactivity decays `fail_count` back to `1`.
- `GREATEST(existing_locked_until, new_locked_until)` ensures concurrent/overlapping failure writes never shorten an active lock.
- Verified structurally in `tests/database/clean-rebuild-rls.sql` (`S4c_step_*`, `S4c_greatest`, `S4c_nat_isolation`, `S4c_decay`).
