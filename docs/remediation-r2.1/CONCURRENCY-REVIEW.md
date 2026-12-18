# HADARNI — R2.1 LOCKING & CONCURRENCY REVIEW

## 1. End-to-End Attendance & Suspension Sequence
```text
[1] Student enters /attend/[session_id]?qt=...
       └─ getSessionMetadata(sessionId) -> checks active session & instructors.account_status = 'active'
[2] Student enters studentCode -> getSessionOptions(sessionId, studentCode, qrToken)
       ├─ Validates qrToken (HMAC-SHA256, 30s rotation, QR_GRACE_WINDOWS = 1)
       ├─ Checks cooldown on attendance_attempts (actorKey = HMAC(ip:device) + student_cap)
       └─ Calls RPC create_attendance_challenge_atomic(...)
             ├─ Lock [1] instructors FOR SHARE -> rejects INSTRUCTOR_SUSPENDED
             ├─ Lock [2] sessions FOR SHARE -> rejects SESSION_CLOSED
             ├─ Checks student active + rejects replayed finalized qr_token_hash
             └─ Lock [3] marks old open challenges used_at=v_now + inserts 40s challenge
[3] Student selects 1 of 4 deterministic options -> submitAttendance(sessionId, code, otp, challengeId, qrToken)
       ├─ Re-validates qrToken, cooldowns, session open & instructor active
       ├─ Calls RPC consume_attendance_challenge(challengeId, sessionId, studentId)
             ├─ Lock [1] instructors FOR SHARE -> stops cleanly if suspended
             ├─ Lock [2] sessions FOR SHARE -> stops cleanly if closed
             └─ Lock [3] UPDATE attendance_challenges SET used_at = v_now WHERE used_at IS NULL AND finalized_at IS NULL AND expires_at > v_now
       ├─ Verifies SHA-1 TOTP matches consumed.time_step (+1 grace) & consumed.qr_step === qrStep
       │     └─ On failure -> RPC record_attendance_attempt_failure(...) with GREATEST lock extension
       └─ On TOTP match -> RPC finalize_student_attendance_atomic(...)
             ├─ Lock [1] instructors FOR SHARE -> returns 'INSTRUCTOR_SUSPENDED' if suspended
             ├─ Lock [2] sessions FOR SHARE -> returns 'SESSION_CLOSED' if closed
             ├─ Lock [3] attendance_challenges FOR UPDATE -> verifies used_at IS NOT NULL, finalized_at IS NULL, unexpired
             ├─ Lock [4] students FOR UPDATE -> binds device_fingerprint if NULL or returns 'DEVICE_MISMATCH'
             └─ Lock [5] marks challenge finalized_at = v_now & INSERT INTO attendance ON CONFLICT DO NOTHING
[4] Concurrent Platform Owner Suspension -> RPC platform_set_instructor_status(..., 'suspended', reason)
       ├─ Lock [1] UPDATE public.instructors (exclusive row lock)
       ├─ Lock [2] UPDATE public.sessions SET is_active=FALSE, closed_at=COALESCE(closed_at, v_now)
       ├─ Lock [3] UPDATE public.attendance_challenges SET used_at=v_now WHERE used_at IS NULL
       └─ Inserts audit entry into platform_audit_logs
```

## 2. Canonical Lock Hierarchy & Deadlock Analysis
Every security-critical RPC acquires locks strictly along one acyclic total order:

| Level | Table | `platform_set_instructor_status` | `create_attendance_challenge_atomic` | `consume_attendance_challenge` | `finalize_student_attendance_atomic` |
|---|---|---|---|---|---|
| **1** | `public.instructors` | `UPDATE` (Exclusive) | `FOR SHARE` | `FOR SHARE` | `FOR SHARE` |
| **2** | `public.sessions` | `UPDATE` (Exclusive) | `FOR SHARE` | `FOR SHARE` | `FOR SHARE` |
| **3** | `public.attendance_challenges` | `UPDATE` (Exclusive) | `UPDATE` + `INSERT` | `UPDATE` | `FOR UPDATE` + `UPDATE` |
| **4** | `public.students` | — | *(unlocked `SELECT` after L2)* | — | `FOR UPDATE` + `UPDATE` |
| **5** | `public.attendance` | — | — | — | `INSERT ... ON CONFLICT` |

**Deadlock Proof:**
- All four functions acquire locks in monotonically increasing hierarchy `(1 -> 2 -> 3 -> 4 -> 5)`.
- Wait cycles across tables (`A` holds Level 3 waiting on Level 1 while `B` holds Level 1 waiting on Level 3) are impossible.
- Concurrent student submissions hold compatible `FOR SHARE` locks at Levels 1 and 2, so 900-3000 students submitting concurrently serialize only on their own student row (`Level 4`) and own challenge (`Level 3`) without blocking each other on `instructors` or `sessions`.

## 3. R2.1 Concurrency Findings Resolved
1. **Challenge Creation Race Closed:** Previously `getSessionOptions()` updated and inserted into `attendance_challenges` via uncoordinated PostgREST queries, allowing an open challenge row to be inserted milliseconds after a suspension committed. Replacing that with `create_attendance_challenge_atomic` closes the window permanently.
2. **`consume_attendance_challenge` Serialization Fixed:** Upgraded from unlocked `UPDATE ... FROM` join to explicit `FOR SHARE` on `instructors` -> `sessions` -> `UPDATE attendance_challenges`, eliminating both snapshot skew under `READ COMMITTED` and lock inversion risk.
3. **Documentation Aligned:** Updated `docs/remediation-r2/SECURITY-FIXES.md` so documentation matches exact SQL locking behavior.

## 4. Suspension & Challenge Guarantees
- **Finalize commits before Suspension acquires Level 1:** `RECORDED` persists cleanly; suspension proceeds immediately afterward and blocks all future sessions.
- **Suspension commits before Create/Consume/Finalize:** Every path sees `account_status = 'suspended'` at Level 1 and aborts before creating challenges, consuming challenges, binding `device_fingerprint`, or inserting `attendance`.
- **Suspension between Consume and Finalize:** `finalize_student_attendance_atomic` re-checks `instructors` (`FOR SHARE`), returns `'INSTRUCTOR_SUSPENDED'`, and writes zero `students` or `attendance` mutations.
- **One-Time Challenge & Zero Replay:** Atomic `UPDATE ... WHERE used_at IS NULL AND finalized_at IS NULL` + `finalized_at` verification ensures one challenge succeeds at most once for one `(session_id, student_id, instructor_id)` triple.
