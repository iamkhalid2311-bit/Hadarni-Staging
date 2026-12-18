# HADARNI — PLATFORM OWNER MANAGEMENT (R2)

## 1. Access Control Model
All Platform Owner routes and actions follow dual independent verification:
1. **Authentication & Authorization (`lib/auth.ts` -> `requirePlatformAdmin()`):**
   - Calls `supabase.auth.getUser()` against Supabase Auth server (never trusting session cookies locally or client IDs).
   - Queries `public.platform_admins` with server-only `createAdminSupabaseClient()` (`service_role`), requiring `is_active = TRUE` and `revoked_at IS NULL`.
2. **Database Execution Layer (`platform_set_instructor_status` RPC):**
   - `EXECUTE` revoked from `PUBLIC`, `anon`, and `authenticated`; granted exclusively to `service_role`.
   - Rejects `request.jwt.claim.role IN ('anon', 'authenticated')`, verifies `p_admin_user_id` against active `public.platform_admins`, updates `public.instructors`, closes active sessions/challenges upon suspension, and writes an immutable entry to `public.platform_audit_logs`.

## 2. Implemented Files
- **`app/admin/platform/actions.ts`:**
  - `listPlatformInstructorsAction()`: Lists all instructors (`instructors`), auth emails (`admin.auth.admin.listUsers`), active courses/sessions counts, and recent `platform_audit_logs`.
  - `setPlatformInstructorStatusAction(instructorId, nextStatus, reason)`: Validates UUIDs and status enum (`active` | `suspended`), blocks self-suspension of the logged-in Platform Owner, requires a >= 3 character reason for suspensions, invokes `platform_set_instructor_status`, and revalidates `/admin/platform` and `/admin`.
- **`app/admin/platform/page.tsx`:**
  - Server Component gated at entry by `requirePlatformAdmin()` (`redirect("/admin")` for non-owners).
- **`components/admin/platform-instructors-panel.tsx`:**
  - Client panel matching Hadarni's `glass-panel` RTL Tailwind design with summary counters, search/status filtering, in-page confirmation modal (no `window.confirm`), reason field, and audit log history table.
- **`app/admin/layout.tsx`:**
  - Evaluates `requirePlatformAdmin()` alongside `requireActiveInstructor()` and renders the `إدارة المنصة` navigation link **only** when `platformAuth.ok === true`.
