# Hadarni R3.1.2 — Manual Staging SQL Execution Package

> **STRICT TARGET RULE**
> - **ALLOWED STAGING PROJECT:** `cgkykcofefumexvulbjn` (`hadarni-staging-r312` — `https://cgkykcofefumexvulbjn.supabase.co`)
> - **FORBIDDEN PRODUCTION PROJECT:** `wbyowihgqhxgyhjkuiwk` (`Hadarni-Staging`) — **NEVER** run any packet or test against this project.

---

## 1. Pre-Execution Target Verification (Mandatory Before Every Packet)

Before running **any** SQL file below:
1. Open the **Supabase Dashboard** and look at the top project switcher and browser URL.
2. Confirm the URL contains `/project/cgkykcofefumexvulbjn` and the project name reads **`hadarni-staging-r312`**.
3. Confirm the SQL Editor banner does **not** point to `wbyowihgqhxgyhjkuiwk`.

To verify **Production was NOT modified** at any time (read-only check on `wbyowihgqhxgyhjkuiwk`):
- `supabase_migrations.schema_migrations` remains empty (`[]` migrations) and `course_enrollments` still has no `removed_at` column (`0` rows returned from `information_schema.columns WHERE table_name='course_enrollments' AND column_name='removed_at'`).

---

## 2. Live Baseline Dependency Graph

Already applied on `cgkykcofefumexvulbjn` (7 recorded bootstrap migrations):
- `20261220214635` `00_extensions`
- `20261220214648` `01_tables` (12 core tables)
- `20261220215537` `02a_helpers_and_public_triggers`
- `20261220215547` `02b_auth_instructor_trigger`
- `20261220220009` `02c_instructor_and_session_rpcs`
- `20261220220024` `02d_attendance_rpcs`
- `20261220221202` `03a_rls_and_revokes` (`ENABLE ROW LEVEL SECURITY` on all 12 tables, `REVOKE ALL`, `SELECT`/`INSERT`/`UPDATE` policies & grants, `supabase_realtime` publication)

Pending dependency chain (must execute strictly in order):

```text
01_complete_bootstrap_02e_03b.sql
  └─> 02_r2_3_security_hardening.sql
        └─> 03_r2_3_1_security_review_fixes.sql
              └─> 04_r2_3_2_final_security_corrections.sql
                    └─> 05_r2_3_3_final_security_closure.sql
                          └─> 06_r2_3_9_supabase_cloud_grants_and_claims.sql
                                └─> 07_r3_1_course_enrollment_soft_removal.sql
                                      └─> verify_01 .. verify_04
```

**Why `01_complete_bootstrap_02e_03b.sql` only adds missing objects:**
- Replaying [03_rls_grants.sql](file:///c:/Users/khali/Desktop/hadarny/supabase/schema/03_rls_grants.sql) verbatim would fail with `42710` because `03a_rls_and_revokes` already created the 13 `SELECT`/`INSERT`/`UPDATE` policies.
- Packet 01 adds **only** the missing `delete_instructor_student_safe(UUID)` function, `GRANT DELETE` on `courses`/`students`/`course_enrollments`, the 3 `DELETE` policies, and function ACLs on `delete_instructor_student_safe`.
- The 4 legacy direct-write policies on `sessions` and `attendance` (`sessions_insert_own`, `sessions_update_own`, `attendance_insert_own`, `attendance_update_own`) are intentionally omitted because Packet 02 immediately drops/revokes them.

---

## 3. Exact Execution Order & Verification Gates

For **each** packet `01` through `07`, **do NOT run all packets blindly**:
1. Highlight and run **`[STEP A] PREFLIGHT VERIFICATION`** — confirm expected preflight output.
2. Highlight and run **`[STEP B] MIGRATION TRANSACTION`** (`BEGIN; ... COMMIT;`).
   - If Supabase SQL Editor warns that a packet contains destructive operations (`DROP POLICY`, `DELETE FROM` inside function bodies, `REVOKE`), confirm ONLY after checking the packet's Destructive Summary and verifying project ref = `cgkykcofefumexvulbjn`.
3. Highlight and run **`[STEP C] POSTFLIGHT VERIFICATION`** — **proceed to the next packet ONLY if every postflight assertion matches**.

| Step | File | Expected Postflight Result | Safe to Retry Directly? |
|---|---|---|---|
| 1 | [01_complete_bootstrap_02e_03b.sql](file:///c:/Users/khali/Desktop/hadarny/docs/staging/r3.1.2-execution/01_complete_bootstrap_02e_03b.sql) | `delete_instructor_student_safe` (`auth_exec=true`), 3 `DELETE` policies, `authenticated` `DELETE` on 3 tables | Yes if Step B rolled back; if partially exists outside tx, inspect Step A first |
| 2 | [02_r2_3_security_hardening.sql](file:///c:/Users/khali/Desktop/hadarny/docs/staging/r3.1.2-execution/02_r2_3_security_hardening.sql) | `attendance_audit_logs` (`relrowsecurity=true`), `has_device_bound`, `sessions_one_active_per_instructor_uidx`, `close_session_atomic` + `instructor_record_manual_attendance`, zero write policies on `sessions`/`attendance` | Yes after `ROLLBACK;` (entire packet is atomic) |
| 3 | [03_r2_3_1_security_review_fixes.sql](file:///c:/Users/khali/Desktop/hadarny/docs/staging/r3.1.2-execution/03_r2_3_1_security_review_fixes.sql) | `auth_sel_fp = false`, `auth_sel_bound = true`, `auth_ins_att/upd_att/ins_sess/upd_sess = false` | Yes (idempotent ACL statements inside `BEGIN; ... COMMIT;`) |
| 4 | [04_r2_3_2_final_security_corrections.sql](file:///c:/Users/khali/Desktop/hadarny/docs/staging/r3.1.2-execution/04_r2_3_2_final_security_corrections.sql) | `0` functions with NULL `proacl` or `PUBLIC`/`anon` EXECUTE; `0` tables with `PUBLIC`/`anon` ACL | Yes (idempotent ACLs inside `BEGIN; ... COMMIT;`) |
| 5 | [05_r2_3_3_final_security_closure.sql](file:///c:/Users/khali/Desktop/hadarny/docs/staging/r3.1.2-execution/05_r2_3_3_final_security_closure.sql) | `postgres` global & `public` `pg_default_acl` exclude `anon`; inspect `supabase_admin` rows separately if present | Yes (idempotent `DO` blocks & ACLs inside `BEGIN; ... COMMIT;`) |
| 6 | [06_r2_3_9_supabase_cloud_grants_and_claims.sql](file:///c:/Users/khali/Desktop/hadarny/docs/staging/r3.1.2-execution/06_r2_3_9_supabase_cloud_grants_and_claims.sql) | All 13 tables show `svc_priv_count = 4` (`SELECT, INSERT, UPDATE, DELETE` for `service_role`); `0` `PUBLIC`/`anon` rows | Yes (idempotent inside `BEGIN; ... COMMIT;`) |
| 7 | [07_r3_1_course_enrollment_soft_removal.sql](file:///c:/Users/khali/Desktop/hadarny/docs/staging/r3.1.2-execution/07_r3_1_course_enrollment_soft_removal.sql) | `removed_at` exists (`is_nullable=YES`), `enrollments_active_course_idx` exists, `auth_sel_removed_at=true`, `auth_ins/upd_removed_at=false`, 2 new RPCs granted strictly to `authenticated` | Yes (idempotent DDL/RPCs inside `BEGIN; ... COMMIT;`) |

> **Note on `supabase_migrations.schema_migrations`:** Manual SQL Editor execution updates the live PostgreSQL catalog (`pg_class`, `pg_proc`, `pg_policies`, etc.) without inserting rows into `supabase_migrations.schema_migrations`. Rely on the Step C and `verify_01`–`verify_04` catalog checks rather than `schema_migrations` row counts unless you later record versions with `supabase migration repair`.

---

## 4. Verification Scripts (Run Strictly After Packet 07 Passes)

Run in order on `cgkykcofefumexvulbjn`:
1. [verify_01_bootstrap_and_schema.sql](file:///c:/Users/khali/Desktop/hadarny/docs/staging/r3.1.2-execution/verify_01_bootstrap_and_schema.sql) — 13 tables with RLS enabled, `0` illegal client privileges (`04_verify_bootstrap.sql`), R2/R2.3/R3.1.2 columns, constraints, indexes, 4 triggers.
2. [verify_02_functions_and_signatures.sql](file:///c:/Users/khali/Desktop/hadarny/docs/staging/r3.1.2-execution/verify_02_functions_and_signatures.sql) — 18 `public` functions, `SECURITY DEFINER`, `search_path=""`, exact `PUBLIC`/`anon`/`authenticated`/`service_role` `EXECUTE` ACLs.
3. [verify_03_rls_acls_and_privileges.sql](file:///c:/Users/khali/Desktop/hadarny/docs/staging/r3.1.2-execution/verify_03_rls_acls_and_privileges.sql) — RLS policies, `aclexplode` (`grantee = 0::oid`) `PUBLIC` ACL audit, `device_fingerprint` (`false` for `anon`/`authenticated`), `removed_at` read-only for `authenticated`, `pg_default_acl`.
4. [verify_04_r3_1_enrollment_and_isolation_tests.sql](file:///c:/Users/khali/Desktop/hadarny/docs/staging/r3.1.2-execution/verify_04_r3_1_enrollment_and_isolation_tests.sql) — Full R3.1.2 transactional suite (`BEGIN; ... ROLLBACK;`): `anon` denials, direct `UPDATE(removed_at)` denial (`42501`), direct `DELETE` FK check (`23503`/`attendance_enrollment_fk`), atomic soft vs physical removal, Course B continuity, archived-course rejection, cross-instructor RLS isolation, suspended denial, reactivation & re-enrollment without duplicates. Expected SQL Editor output: `Success. No rows returned` with `ROLLBACK` clearing all synthetic test rows.

*(Dual-session concurrency tests `C1`–`C3` in [tests/concurrency-race.md](file:///c:/Users/khali/Desktop/hadarny/tests/concurrency-race.md) still require two concurrent `psql` connections after Packets `01`–`07` complete.)*

---

## 5. Error Recovery Procedure

If **any** packet fails during `[STEP B]`:
1. **STOP immediately.** Do not execute subsequent packets.
2. Run `ROLLBACK;` in the SQL Editor (each `[STEP B]` and `verify_04` runs inside an explicit `BEGIN;` transaction; in PostgreSQL, any error aborts the transaction until `ROLLBACK;` is issued, rolling back all changes in that packet).
3. Copy the exact `SQLSTATE` and error message.
4. Re-run `[STEP A] PREFLIGHT VERIFICATION` of the failed packet to confirm clean pre-packet state before correcting and retrying.
