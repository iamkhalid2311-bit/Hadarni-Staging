# HADARNI — R2.1 BOOTSTRAP DOCUMENTATION REPORT

## 1. Inconsistency Discovered & Fixed
- **Broken Reference:** `docs/remediation-r2/FINAL-REMEDIATION-REPORT.md` line 40 previously instructed operators to apply `supabase/schema/00_preflight_cleanup.sql`. That file does not exist in `supabase/schema/`.
- **Fix Applied:** Updated line 40 of `docs/remediation-r2/FINAL-REMEDIATION-REPORT.md` to reference the real file sequence starting at `supabase/schema/00_extensions.sql`.
- **Global Search Confirmation:** Repository-wide search across `docs/`, `supabase/`, and `tests/` confirms zero remaining references to `00_preflight_cleanup.sql`.

## 2. Canonical Schema Bootstrap Sequence (Verified Against Files on Disk)
Execute strictly in numeric order on an empty **Local** or **Staging** PostgreSQL/Supabase instance:

1. `supabase/schema/00_extensions.sql` — Schema DDL (`pgcrypto` extension). *(Automated/SQL execution)*
2. `supabase/schema/01_tables.sql` — 12 Model A tables, composite FKs, and indexes. *(Automated/SQL execution)*
3. `supabase/schema/02_functions_triggers.sql` — Triggers, `SECURITY DEFINER` helpers, atomic attendance/challenge/suspension RPCs. *(Automated/SQL execution)*
4. `supabase/schema/03_rls_grants.sql` — Row Level Security enablement, `REVOKE/GRANT` privilege hardening, Realtime setup. *(Automated/SQL execution)*
5. `supabase/schema/04_verify_bootstrap.sql` — Read-only catalog verification queries checking tables, RLS, column grants, `search_path`, function `EXECUTE` permissions, and R2 columns. *(Verification only — no schema mutations)*

## 3. Manual Post-Bootstrap Steps
1. Sign up the Platform Owner account through Supabase Auth (`/signup` or Auth Dashboard) to obtain their `auth.users(id)` UUID.
2. Insert the first `public.platform_admins` row manually as database owner (`postgres` role in SQL Editor; client roles have zero privileges on `platform_admins`).
3. Configure `.env.local` (`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `ATTENDANCE_HMAC_SECRET`).
4. Execute `psql "$STAGING_DATABASE_URL" -v ON_ERROR_STOP=1 -f tests/database/clean-rebuild-rls.sql`.
