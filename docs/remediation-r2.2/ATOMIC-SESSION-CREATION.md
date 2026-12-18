# HADARNI — R2.2 ATOMIC SESSION CREATION SPECIFICATION

## 1. Overview of `public.start_session_atomic(p_course_id UUID)`
Implemented in [02_functions_triggers.sql](file:///c:/Users/khali/Desktop/hadarny/supabase/schema/02_functions_triggers.sql#L348-L430) with grants in [03_rls_grants.sql](file:///c:/Users/khali/Desktop/hadarny/supabase/schema/03_rls_grants.sql#L222-L223).

- **Signature:** `public.start_session_atomic(p_course_id UUID) RETURNS TABLE(id UUID, course_id UUID, is_active BOOLEAN, opened_at TIMESTAMPTZ)`
- **Privileges & Hardening:**
  - `SECURITY DEFINER` (required because client roles have `REVOKE ALL` on `public.session_secrets` — keeping `session_secrets` 100% isolated without weakening RLS).
  - `SET search_path = ''` with every object explicitly schema-qualified (`public.*`, `extensions.gen_random_bytes`, `pg_catalog.*`).
  - `REVOKE ALL ON FUNCTION public.start_session_atomic(UUID) FROM PUBLIC, anon, service_role;`
  - `GRANT EXECUTE ON FUNCTION public.start_session_atomic(UUID) TO authenticated;`
  - Inside function: enforces `v_uid := auth.uid()` non-null AND `request.jwt.claim.role = 'authenticated'` (rejects any non-authenticated or unauthenticated call; never accepts `instructor_id` or `secret_key` parameters).

## 2. Canonical Lock Order & Race Resolution
Follows the exact R2.1 canonical hierarchy: `instructors (Level 1) -> sessions (Level 2)`.

1. **Level 1 (`SELECT ... FOR SHARE` on `public.instructors`):**
   - Checks `FOUND` -> raises `UNAUTHORIZED_INSTRUCTOR` if missing.
   - Checks `account_status = 'active'` -> raises `INSTRUCTOR_SUSPENDED` if suspended.
2. **Ownership Check:** Verifies `public.courses` contains `p_course_id` owned by `v_uid` with `archived_at IS NULL` -> raises `UNAUTHORIZED_COURSE` otherwise.
3. **CSPRNG Secret Generation Inside PostgreSQL:** Generates 20 cryptographic bytes (`extensions.gen_random_bytes(20)`) and encodes them to 32-character RFC 4648 uppercase Base32 (`[A-Z2-7]{32}`) in PostgreSQL (zero `Math.random()`, no client-chosen secret).
4. **Atomic Inserts (`sessions` + `session_secrets`):**
   - Inserts `sessions (course_id, instructor_id, is_active = TRUE)` returning `(id, is_active, opened_at)`.
   - Inserts `session_secrets (session_id, instructor_id, secret_key)`.
   - Returns ONLY `(id, course_id, is_active, opened_at)`; **`secret_key` is never returned**.

### Race Interleavings With `platform_set_instructor_status`
- **Suspension wins Level 1:** `platform_set_instructor_status` locks `instructors` exclusively; `start_session_atomic` waits on `FOR SHARE`. When suspension commits, `start_session_atomic` sees `account_status = 'suspended'` under `READ COMMITTED` and aborts (`INSTRUCTOR_SUSPENDED`) with zero session created.
- **Session start wins Level 1:** `start_session_atomic` holds `FOR SHARE`, inserts both `sessions` and `session_secrets`, and commits. `platform_set_instructor_status` then acquires exclusive lock on `instructors`, runs `UPDATE public.sessions SET is_active = FALSE, closed_at = COALESCE(closed_at, v_now)`, and closes the newly created session atomically. Zero active session survives suspension.

## 3. Error Handling & Next.js Integration (`app/admin/attendance/actions.ts`)
- Calls `supabase.rpc("start_session_atomic", { p_course_id: courseId })` via authenticated SSR client (`requireActiveInstructor()`).
- Contains zero fallback `INSERT` paths into `sessions` or `session_secrets`.
- On any database exception during `sessions` or `session_secrets` write, PostgreSQL automatically rolls back the entire transaction — zero orphaned session without secret.
- Maps known PostgreSQL exceptions (`INSTRUCTOR_SUSPENDED`, `UNAUTHORIZED_COURSE`, `UNAUTHORIZED_INSTRUCTOR`) to clean Arabic user messages without leaking internal schema details or secrets.
- Calls `getSessionDisplayTokensInternal(session.id, userId)` server-side (`service_role` reading `session_secrets` internally to compute rotating 4-digit `otp` and `qrToken`) and executes `revalidatePath("/admin/attendance")` **only after** both RPC and display token generation succeed.
