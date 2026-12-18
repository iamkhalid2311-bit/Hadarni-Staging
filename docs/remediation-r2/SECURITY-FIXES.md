# HADARNI — SECURITY FIXES SPECIFICATION (R2)

## 1. Mandatory Rotating QR Token Verification
- **`lib/totp.ts`:**
  - `QR_GRACE_WINDOWS` tightened from `2` (<=90s) to `1` (current + immediately prior 30s window, <=60s boundary grace).
  - Added `parseQrTokenStep(token)` with strict format validation (`/^\d{1,12}$/` step + 16-char hex HMAC signature).
- **`supabase/schema/01_tables.sql` & `02_functions_triggers.sql`:**
  - `public.attendance_challenges` now records `qr_step BIGINT NOT NULL`, `qr_token_hash TEXT NOT NULL`, and `finalized_at TIMESTAMPTZ` (indexed via `challenges_qr_replay_idx`).
  - `consume_attendance_challenge(...)` returns `(time_step, qr_step, expires_at)`.
  - `finalize_student_attendance_atomic(...)` requires `p_challenge_id UUID`, locks `attendance_challenges` `FOR UPDATE`, verifies `used_at IS NOT NULL`, `finalized_at IS NULL`, and unexpired TTL, then marks `finalized_at = v_now` atomically with attendance insertion.
- **`app/actions/attendance.ts` & `app/attend/[session_id]/page.tsx`:**
  - Both `getSessionOptions()` and `submitAttendance()` reject missing, whitespace, malformed, wrong-session, tampered, or expired `qrToken`.
  - `getSessionOptions()` additionally checks `finalized_at IS NOT NULL` on matching `qr_token_hash` for `(session_id, student_id)` so a finalized QR token cannot be replayed by the same student.
  - `app/attend/[session_id]/page.tsx` checks URL parameter `qt` immediately on mount, prevents option fetching without `qt`, and passes `qrToken` to both `getSessionOptions` and `submitAttendance`.

## 2. Temporary Auto-Expiring Cooldowns & NAT Safety
- **Eliminated Permanent Lockout (`is_blocked` removed):**
  - `public.attendance_attempts` no longer has an `is_blocked` column; replaced with `locked_started_at TIMESTAMPTZ` and `locked_until TIMESTAMPTZ`.
  - `record_attendance_attempt_failure(p_session_id, p_actor_key, p_cooldown_seconds, p_extended_after, p_extended_seconds, p_decay_seconds)` returns `(fail_count, locked_started_at, locked_until, is_locked)`.
  - Fails `1..4` trigger a `30s` temporary cooldown matching the student UI countdown timer; failure `>=5` escalates to a `120s` temporary cooldown; idle periods `>= 600s` automatically decay `fail_count` back to `1`.
  - Uses PostgreSQL `pg_catalog.now()` and `GREATEST(...)` conditional expression inside single atomic `INSERT ... ON CONFLICT DO UPDATE` so concurrent requests never shorten an active lock.
- **NAT & Shared-Wi-Fi Safety:**
  - `actorKey` derives from `HMAC(ipHash:deviceHash)`, isolating failures to the specific `(IP, signed device token)` actor rather than an entire campus NAT gateway.
  - Auxiliary `student_cap:${student.id}` tracking applies only `1s` cooldowns on failures `1..4` and temporary `60s` protection at `>=5` cross-device failures, avoiding permanent cross-student denial of service.

## 3. Atomic Instructor Suspension & Reactivation Semantics
- **`platform_set_instructor_status(...)` (`supabase/schema/02_functions_triggers.sql`):**
  - When `p_status = 'suspended'`, sets `instructors.account_status = 'suspended'`, `suspended_at = v_now`, and atomically closes all active instructor sessions (`is_active = FALSE, closed_at = COALESCE(closed_at, v_now)`) and invalidates open challenges (`used_at = v_now`).
  - When `p_status = 'active'`, restores `account_status = 'active'` and logs `REACTIVATE_INSTRUCTOR` without reopening previously closed sessions or challenges.
- **Concurrency & Path Enforcement:**
  - `create_attendance_challenge_atomic`, `consume_attendance_challenge`, and `finalize_student_attendance_atomic` all acquire row locks in strict canonical order (`instructors FOR SHARE` -> `sessions FOR SHARE` -> `attendance_challenges` [-> `students FOR UPDATE`]), matching `platform_set_instructor_status` (`instructors` -> `sessions` -> `attendance_challenges`) to eliminate deadlocks and mid-suspension races.
  - `getSessionMetadata`, `getSessionOptions`, and `submitAttendance` also check `instructors!inner(account_status)` in Server Actions before touching challenge/session workflows.
