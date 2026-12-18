# Staging Multi-Connection Concurrency Verification Runbook (`psql`)

Canonical dual-connection `psql` race verification runbook has been consolidated in [tests/concurrency-race.md](file:///c:/Users/khali/Desktop/hadarny/tests/concurrency-race.md), covering:
- **R2.2 `S4`, `S5`, `S7`**: Atomic session start vs Platform Owner suspension races & concurrent duplicate starts (`start_session_atomic`).
- **R2.1 Cooldown & Attendance Races**: Overlapping `record_attendance_attempt_failure` (`GREATEST`), NAT peer isolation, and `create/consume/finalize` vs suspension races.

Single-connection SQL verification suites:
- [tests/database/clean-rebuild-rls.sql](file:///c:/Users/khali/Desktop/hadarny/tests/database/clean-rebuild-rls.sql)
- [tests/database/session-start-rls.sql](file:///c:/Users/khali/Desktop/hadarny/tests/database/session-start-rls.sql)
