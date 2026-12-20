# Hadarni Multi-Connection PostgreSQL Concurrency Runbook (`psql`)

> Single-connection SQL transactions (`clean-rebuild-rls.sql`, `session-start-rls.sql`) cannot interleave two open transactions simultaneously. Execute these scenarios using **two independent `psql` terminals** connected to a dedicated **Staging** PostgreSQL/Supabase instance (never Production).
> **Status:** `NOT RUN` (no local or Staging PostgreSQL / `psql` available in this sandbox).

---

## Part A — R2.2 Atomic Session Creation Races (`S4`, `S5`, `S7`)

### S4 — Suspend Wins the Lock (`platform_set_instructor_status` before `start_session_atomic`)
- **Terminal 1 (Platform Owner suspending):**
  ```sql
  BEGIN;
  SELECT set_config('request.jwt.claim.role', 'service_role', true);
  SET LOCAL ROLE service_role;
  -- Acquires exclusive row lock on public.instructors (Level 1)
  SELECT public.platform_set_instructor_status('<OWNER_UUID>', '<INSTRUCTOR_UUID>', 'suspended', 'S4 race');
  -- Hold transaction OPEN while Terminal 2 executes below...
  ```
- **Terminal 2 (Instructor attempting session start):**
  ```sql
  BEGIN;
  SELECT set_config('request.jwt.claim.sub', '<INSTRUCTOR_UUID>', true),
         set_config('request.jwt.claim.role', 'authenticated', true),
         set_config('request.jwt.claims', '{"sub":"<INSTRUCTOR_UUID>","role":"authenticated"}', true);
  SET LOCAL ROLE authenticated;
  -- Blocks cleanly at SELECT ... FOR SHARE ON public.instructors
  SELECT * FROM public.start_session_atomic('<COURSE_UUID>');
  ```
- **Resume Terminal 1:** `COMMIT;`
- **Expected in Terminal 2:** Resumes immediately, re-reads `account_status = 'suspended'` under `READ COMMITTED`, raises **`ERROR: INSTRUCTOR_SUSPENDED`**, inserts **0** `sessions` and **0** `session_secrets` rows. Roll back Terminal 2 (`ROLLBACK;`).

### S5 — Session Creation Wins the Lock (`start_session_atomic` before `platform_set_instructor_status`)
- **Terminal 1 (Instructor creating session):**
  ```sql
  BEGIN;
  SELECT set_config('request.jwt.claim.sub', '<INSTRUCTOR_UUID>', true),
         set_config('request.jwt.claim.role', 'authenticated', true),
         set_config('request.jwt.claims', '{"sub":"<INSTRUCTOR_UUID>","role":"authenticated"}', true);
  SET LOCAL ROLE authenticated;
  -- Acquires FOR SHARE on instructors (Level 1), inserts session + secret_key (Level 2)
  SELECT * FROM public.start_session_atomic('<COURSE_UUID>');
  -- Hold transaction OPEN while Terminal 2 executes below...
  ```
- **Terminal 2 (Platform Owner suspending):**
  ```sql
  BEGIN;
  SELECT set_config('request.jwt.claim.role', 'service_role', true);
  SET LOCAL ROLE service_role;
  -- Blocks cleanly at UPDATE public.instructors (Level 1) waiting on FOR SHARE
  SELECT public.platform_set_instructor_status('<OWNER_UUID>', '<INSTRUCTOR_UUID>', 'suspended', 'S5 race');
  ```
- **Resume Terminal 1:** `COMMIT;`
- **Resume Terminal 2:** Completes suspension AND executes `UPDATE public.sessions SET is_active = FALSE, closed_at = COALESCE(closed_at, v_now) WHERE instructor_id = ... AND is_active = TRUE;`, then `COMMIT;`.
- **Verification Query:**
  ```sql
  SELECT COUNT(*) AS remaining_active
  FROM public.sessions
  WHERE instructor_id = '<INSTRUCTOR_UUID>' AND is_active = TRUE;
  -- MUST equal 0
  ```

### S7 — Concurrent Duplicate Session Starts for Same Instructor (R2.3 Single-Active-Session Rule)
- **Precondition:** Instructor is `active` with 0 currently active sessions, and owns unarchived `<COURSE_UUID>`.
- **Terminal 1 & Terminal 2 simultaneously:**
  ```sql
  BEGIN;
  SELECT set_config('request.jwt.claim.sub', '<INSTRUCTOR_UUID>', true),
         set_config('request.jwt.claim.role', 'authenticated', true);
  SET LOCAL ROLE authenticated;
  SELECT * FROM public.start_session_atomic('<COURSE_UUID>');
  COMMIT;
  ```
- **Expected:** Enforced by both `start_session_atomic` and partial unique index `sessions_one_active_per_instructor_uidx`: **exactly one** transaction succeeds (`is_active = TRUE` with 1 `session_secrets` row), while the concurrent transaction either hits `ACTIVE_SESSION_ALREADY_EXISTS` pre-check or catches `unique_violation` on `sessions_one_active_per_instructor_uidx` and raises `ACTIVE_SESSION_ALREADY_EXISTS`. Zero duplicate active sessions survive.

### S8 — Student Deletion vs Concurrent Attendance Finalization / Manual Marking (R2.3)
- **Terminal 1 (`finalize_student_attendance_atomic` or `instructor_record_manual_attendance`):** Locks `instructors` (L1) -> `sessions` (L2) -> [`attendance_challenges` (L3)] -> `students FOR UPDATE` (L4); holds transaction open before `COMMIT`.
- **Terminal 2 (`delete_instructor_student_safe`):** Acquires L1 -> L3 (if challenges exist) -> waits cleanly on `students FOR UPDATE` (L4) without deadlock; once Terminal 1 commits attendance, Terminal 2 reads newly committed `public.attendance` row inside L4 protection and raises **`STUDENT_HAS_ATTENDANCE_HISTORY`**, leaving enrollments, student row, and attendance record completely intact.

---

## Part B — R2.1 Cooldown & Attendance Races

### Case A — Concurrent `record_attendance_attempt_failure` on Same `actor_key` vs Distinct NAT Peers
- **Terminal 1:**
  ```sql
  BEGIN;
  SELECT set_config('request.jwt.claim.role', 'service_role', true);
  SET LOCAL ROLE service_role;
  SELECT * FROM public.record_attendance_attempt_failure('<SESSION_UUID>', 'shared_actor_key', 120, 5, 120, 600);
  -- Hold open while Terminal 2 runs:
  ```
- **Terminal 2:**
  ```sql
  BEGIN;
  SELECT set_config('request.jwt.claim.role', 'service_role', true);
  SET LOCAL ROLE service_role;
  SELECT * FROM public.record_attendance_attempt_failure('<SESSION_UUID>', 'nat_peer_key', 30, 5, 120, 600);
  SELECT * FROM public.record_attendance_attempt_failure('<SESSION_UUID>', 'shared_actor_key', 30, 5, 120, 600);
  COMMIT;
  ```
- **Expected after Terminal 1 `COMMIT`:** `nat_peer_key` finishes without waiting; `shared_actor_key` updates `fail_count = 2`, and `GREATEST(...)` preserves `~120s` `locked_until`.

### Case B — Instructor Suspension Racing `create_attendance_challenge_atomic`, `consume_attendance_challenge`, and `finalize_student_attendance_atomic`
- **Terminal 1:** Holds `platform_set_instructor_status(..., 'suspended')` open before `COMMIT`.
- **Terminal 2:** Calls `create_attendance_challenge_atomic(...)` / `consume_attendance_challenge(...)` / `finalize_student_attendance_atomic(...)`.
- **Expected after Terminal 1 `COMMIT`:** All 3 reject cleanly (`INSTRUCTOR_SUSPENDED` / `0` rows / `'INSTRUCTOR_SUSPENDED'`) without deadlock or partial writes.

---

## Part C — R3.1.2 Enrollment Removal, Challenge Creation, & Course Archival Races

Canonical lock order enforced across all 6 RPCs:
`(L1) instructors -> (L2) courses -> (L3a) sessions -> (L3b) attendance_challenges -> (L4a) students -> (L4b) course_enrollments -> (L5) attendance`

### R3.1.2-C1 — Challenge Creation vs. Concurrent Enrollment Removal (`create_attendance_challenge_atomic` vs `instructor_remove_course_enrollment`)
- **Precondition:** Student `<STU_UUID>` is actively enrolled (`removed_at IS NULL`) in `<COURSE_UUID>`, and `<SESSION_UUID>` is open for `<INSTRUCTOR_UUID>`.
- **Scenario 1 (Removal wins `L4b` lock):**
  - **Terminal 1 (Instructor removing student):**
    ```sql
    BEGIN;
    SELECT set_config('request.jwt.claim.sub', '<INSTRUCTOR_UUID>', true),
           set_config('request.jwt.claim.role', 'authenticated', true);
    SET LOCAL ROLE authenticated;
    -- Acquires L1 -> L2 -> L4a (students FOR SHARE) -> L4b (course_enrollments FOR UPDATE)
    SELECT public.instructor_remove_course_enrollment('<COURSE_UUID>', '<STU_UUID>');
    -- Hold transaction OPEN before COMMIT...
    ```
  - **Terminal 2 (Student QR scan issuing challenge):**
    ```sql
    BEGIN;
    SELECT set_config('request.jwt.claim.role', 'service_role', true);
    SET LOCAL ROLE service_role;
    -- Acquires L1 -> L3a -> L3b -> L4a (students FOR SHARE, compatible with T1)
    -- Blocks cleanly at L4b (course_enrollments FOR SHARE) waiting on T1's FOR UPDATE lock
    SELECT public.create_attendance_challenge_atomic(
      '<SESSION_UUID>', '<STU_UUID>', '<INSTRUCTOR_UUID>', 2000, 2000, 'hash_c1', NOW() + INTERVAL '40 seconds'
    );
    ```
  - **Resume Terminal 1:** `COMMIT;`
  - **Expected in Terminal 2:** Resumes under `READ COMMITTED`, re-evaluates `ce.removed_at IS NULL` against committed row, raises **`ERROR: NOT_ENROLLED`**, and issues **0** challenges. Zero deadlocks. (`ROLLBACK;` T2.)
- **Scenario 2 (Challenge wins `L4b` lock, removal wins before finalization):**
  - Run `create_attendance_challenge_atomic` first in T1 and hold open; run `instructor_remove_course_enrollment` in T2 (blocks cleanly on `L4b` until T1 commits). Once T1 commits and T2 commits removal, run `finalize_student_attendance_atomic` with T1's challenge ID -> returns **`NOT_ENROLLED`** (`0` attendance rows).

### R3.1.2-C2 — Manual Attendance vs. Concurrent Course Archival (`instructor_record_manual_attendance` vs `UPDATE public.courses`)
- **Precondition:** Course `<COURSE_UUID>` has `archived_at IS NULL` and an open session `<SESSION_UUID>`.
- **Terminal 1 (Archival transaction):**
  ```sql
  BEGIN;
  SELECT set_config('request.jwt.claim.sub', '<INSTRUCTOR_UUID>', true),
         set_config('request.jwt.claim.role', 'authenticated', true);
  SET LOCAL ROLE authenticated;
  -- Acquires exclusive row lock on L2 (courses)
  UPDATE public.courses SET archived_at = NOW()
  WHERE id = '<COURSE_UUID>' AND instructor_id = '<INSTRUCTOR_UUID>';
  -- Hold OPEN...
  ```
- **Terminal 2 (Concurrent manual attendance RPC):**
  ```sql
  BEGIN;
  SELECT set_config('request.jwt.claim.sub', '<INSTRUCTOR_UUID>', true),
         set_config('request.jwt.claim.role', 'authenticated', true);
  SET LOCAL ROLE authenticated;
  -- Acquires L1 -> blocks cleanly at L2 (courses FOR SHARE) waiting on T1
  SELECT * FROM public.instructor_record_manual_attendance(
    '<SESSION_UUID>', '<STU_UUID>', 'Concurrent archival race', 'manual', NULL
  );
  ```
- **Resume Terminal 1:** `COMMIT;`
- **Expected in Terminal 2:** Resumes, reads committed `archived_at IS NOT NULL`, raises **`ERROR: COURSE_ARCHIVED`**, inserts **0** `attendance` or `attendance_audit_logs` rows, zero deadlocks. (`ROLLBACK;` T2.)

### R3.1.2-C3 — Enrollment/Reactivation vs. Concurrent Removal (`enroll_course_students_model_a` vs `instructor_remove_course_enrollment`)
- **Precondition:** Student `<STU_CODE>` / `<STU_UUID>` has historical attendance in `<COURSE_UUID>`.
- **Terminal 1 (`enroll_course_students_model_a`):**
  ```sql
  BEGIN;
  SELECT set_config('request.jwt.claim.sub', '<INSTRUCTOR_UUID>', true),
         set_config('request.jwt.claim.role', 'authenticated', true);
  SET LOCAL ROLE authenticated;
  -- Locks L1 -> L2 -> L4a (students) -> L4b (course_enrollments)
  SELECT public.enroll_course_students_model_a(
    '<COURSE_UUID>',
    '[{"student_code":"<STU_CODE>","name":"Student X","academic_year":"3"}]'::jsonb,
    '[{"student_code":"<STU_CODE>","serial_number":"12","section_group":"A"}]'::jsonb
  );
  -- Hold OPEN...
  ```
- **Terminal 2 (`instructor_remove_course_enrollment`):**
  ```sql
  BEGIN;
  SELECT set_config('request.jwt.claim.sub', '<INSTRUCTOR_UUID>', true),
         set_config('request.jwt.claim.role', 'authenticated', true);
  SET LOCAL ROLE authenticated;
  -- Acquires L1 -> L2 -> waits cleanly on L4a/L4b in exact ascending order (zero deadlock)
  SELECT public.instructor_remove_course_enrollment('<COURSE_UUID>', '<STU_UUID>');
  ```
- **Resume Terminal 1:** `COMMIT;`
- **Expected in Terminal 2:** Proceeds cleanly after T1, sets `removed_at = now()`, `COMMIT;`. Re-running `enroll_course_students_model_a` sets `removed_at = NULL` on the exact single row (`COUNT(*) = 1`, zero duplicates, historical attendance intact).
