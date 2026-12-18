# HADARNI — R2.1 TESTING REPORT

## 1. Execution Status in Sandbox
| Suite / Check | Location | Execution Status | Reason |
|---|---|---|---|
| Static Regex / Reference Audit | Workspace recursive scan | **EXECUTED** | Verified `0` `pg_catalog.(greatest|least|coalesce|nullif)`, `0` `00_preflight_cleanup.sql`, `0` `WHEN OTHERS` swallows, `0` `is_blocked` columns/usages in app & schema. |
| Unit Tests (`Vitest`) | `tests/unit/totp-qr.test.ts` | **NOT RUN** | `node`, `npm`, `npx`, and `node_modules` unavailable in sandbox. |
| Integration Tests (`Vitest` Mocked) | `tests/integration/attendance-engine.test.ts`, `auth-and-actions.test.ts` | **NOT RUN** | `node`, `npm`, `npx`, and `node_modules` unavailable in sandbox. |
| TypeScript / ESLint / Next Build | Root project | **NOT RUN** | `node` / `npm` unavailable in sandbox. |
| Single-Session SQL / RLS Suite | `tests/database/clean-rebuild-rls.sql` | **NOT RUN** | `psql` and Staging PostgreSQL unavailable in sandbox. |
| Two-Connection Concurrency Suite | `tests/database/concurrency-race.md` | **NOT RUN** | Requires two parallel `psql` connections against Staging PostgreSQL. |

## 2. New & Expanded R2.1 Tests
### A. PostgreSQL Single-Session Tests (`tests/database/clean-rebuild-rls.sql`)
- `S2h_create_challenge_rpc`: Confirms `authenticated` cannot invoke `create_attendance_challenge_atomic`.
- `S3b_create_while_suspended`: Confirms `create_attendance_challenge_atomic` raises `INSTRUCTOR_SUSPENDED` when instructor is suspended.
- `S4c_greatest`: Explicitly calls `record_attendance_attempt_failure` twice (120s lock then short 5s argument) verifying PostgreSQL `GREATEST` parses validly under `SET search_path = ''` and preserves the longer `~120s` lock.
- `S4c_nat_isolation`: Verifies independent peer actor (`actor_nat_peer_2`) behind the same NAT remains unaffected at `fail_count = 1`.
- Existing assertions retained: steps `1..4` (`30s`), step `5` (`120s`), `600s` idle decay reset, suspension closing sessions & invalidating challenges, reactivation leaving old sessions closed, and zero `WHEN OTHERS THEN NULL`.

### B. Multi-Connection Concurrency Harness (`tests/database/concurrency-race.md`)
- Defines explicit dual-terminal `psql` race tests for overlapping cooldown updates on identical `actor_key` vs distinct NAT peers, suspension racing `create_attendance_challenge_atomic` / `consume_attendance_challenge` / `finalize_student_attendance_atomic`, and reverse lock ordering. *(Mocked Vitest tests do NOT substitute for running these real PostgreSQL connections on Staging.)*

### C. Integration Tests (`tests/integration/attendance-engine.test.ts`)
- Updated Supabase mock to execute `create_attendance_challenge_atomic`.
- Added explicit mid-flight suspension race test between `consume_attendance_challenge` and `finalize_student_attendance_atomic` confirming `'INSTRUCTOR_SUSPENDED'` abort with zero `device_fingerprint` write and zero `attendance` row, plus `INSTRUCTOR_SUSPENDED` rejection on `create_attendance_challenge_atomic`.
