# HADARNI — R2.2 CONCURRENCY TESTING REPORT (S1–S7)

## 1. Execution Status
- **Environment State:** `psql` and live Staging/local PostgreSQL are unavailable in this sandbox (`psql => False`). Therefore **none of S1–S7 executed against live PostgreSQL**, and mocked TypeScript unit/integration tests are explicitly **NOT** claimed as proof of PostgreSQL concurrency or row locking.

## 2. Test Coverage Defined (S1–S7)

| Scenario | Suite / File | Mechanics Verified | Execution Status |
|---|---|---|---|
| **S1 — Start while active** | [tests/database/session-start-rls.sql](file:///c:/Users/khali/Desktop/hadarny/tests/database/session-start-rls.sql) | Active `authenticated` instructor starts session on owned course; validates `sessions` row returned, `authenticated` blocked from `session_secrets`, and valid `^[A-Z2-7]{32}$` secret persisted. | **NOT RUN** (no PostgreSQL) |
| **S2 — Start while suspended** | [tests/database/session-start-rls.sql](file:///c:/Users/khali/Desktop/hadarny/tests/database/session-start-rls.sql) | Suspended instructor calling `start_session_atomic` raises `INSTRUCTOR_SUSPENDED`; asserts 0 `sessions` created. | **NOT RUN** (no PostgreSQL) |
| **S3 — Other instructor's course** | [tests/database/session-start-rls.sql](file:///c:/Users/khali/Desktop/hadarny/tests/database/session-start-rls.sql) | Instructor A calling `start_session_atomic(Course B)` raises `UNAUTHORIZED_COURSE`; asserts 0 `sessions` created on Course B. | **NOT RUN** (no PostgreSQL) |
| **S4 — Suspend wins lock** | [tests/concurrency-race.md](file:///c:/Users/khali/Desktop/hadarny/tests/concurrency-race.md) (Dual `psql`) | Terminal 1 suspends (holds Level 1 lock); Terminal 2 blocks at `FOR SHARE`; on Terminal 1 `COMMIT`, Terminal 2 aborts with `INSTRUCTOR_SUSPENDED` and 0 sessions created. | **NOT RUN** (no PostgreSQL) |
| **S5 — Session start wins lock** | [tests/concurrency-race.md](file:///c:/Users/khali/Desktop/hadarny/tests/concurrency-race.md) (Dual `psql`) | Terminal 1 acquires `FOR SHARE` & inserts session; Terminal 2 blocks at `UPDATE instructors`; on Terminal 1 `COMMIT`, Terminal 2 suspends & closes newly created session (`remaining_active = 0`). | **NOT RUN** (no PostgreSQL) |
| **S6 — Atomic failure rollback** | [tests/database/session-start-rls.sql](file:///c:/Users/khali/Desktop/hadarny/tests/database/session-start-rls.sql) | Test-only `BEFORE INSERT` trigger on `session_secrets` raises `SIMULATED_SECRET_WRITE_FAILURE`; verifies transaction rollback leaves 0 secret-less `sessions`. | **NOT RUN** (no PostgreSQL) |
| **S7 — Concurrent duplicate starts** | [tests/concurrency-race.md](file:///c:/Users/khali/Desktop/hadarny/tests/concurrency-race.md) (Dual `psql`) | Simultaneous `start_session_atomic` calls on same course acquire compatible `FOR SHARE` locks cleanly; both create independent sessions + distinct secrets without artificial unique constraint. | **NOT RUN** (no PostgreSQL) |
