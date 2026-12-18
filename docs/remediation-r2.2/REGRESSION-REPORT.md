# HADARNI — R2.2 REGRESSION REPORT

## 1. Execution Summary
| Check Command | Status | Observed Result |
|---|---|---|
| Static recursive code & schema verification (`Select-String`) | **EXECUTED** | Verified `start_session_atomic` signature, `SET search_path = ''`, zero `pg_catalog.greatest`, zero `WHEN OTHERS`, zero client secret leaks, `startSessionAction` caller compatibility (`app/admin/attendance/page.tsx`). |
| `npm ci` | **NOT RUN** | `npm` unavailable locally; lockfile also requires prior `npm install` on an online Node `>=20.9.0` host. |
| `npx tsc --noEmit` | **NOT RUN** | `npx` / `node_modules` unavailable locally. |
| `npx eslint .` | **NOT RUN** | `npx` / `node_modules` unavailable locally. |
| `npx vitest run` | **NOT RUN** | `npx` / `node_modules` unavailable locally. *(Added `startSessionAction` integration coverage in `tests/integration/auth-and-actions.test.ts`.)* |
| `npm run build` | **NOT RUN** | `npm` / `node_modules` unavailable locally. |
| PostgreSQL schema apply + RLS tests + dual-session S1–S7 | **NOT RUN** | `psql` / Staging PostgreSQL unavailable locally. |

## 2. Preserved Regression Invariants (Verified by Code Inspection)
- Self-service `/signup` defaults instructors to `active` (`handle_new_instructor_user`).
- Model A isolation (`students.instructor_id`, `(instructor_id, student_code)` uniqueness, composite FKs) intact.
- Suspension closes active `sessions` and invalidates open `attendance_challenges`; reactivation does not reopen old sessions/challenges.
- Rotating 30s QR token enforcement, SHA-1 4-digit 20s TOTP, 40s one-time challenge lifecycle, NAT-safe temporary cooldowns, and Platform Owner `/admin/platform` authorization remain completely intact.
- Existing UI design, RTL, Tailwind classes, QR projector layout, and `app/admin/attendance/page.tsx` behavior (`res.error`, `res.session`, `res.otp`, `res.qrToken`) remain 100% compatible.
