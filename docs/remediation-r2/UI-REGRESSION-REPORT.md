# HADARNI — UI REGRESSION REPORT (R2)

## 1. Visual & UX Preservation Verification
No existing colors, fonts, Tailwind theme variables, glass-panel components, RTL directionality, QR renderer settings, or instructor dashboard layouts were redesigned or simplified.

| Page / Component | Visual Impact | Functional / Integration Change Only |
|---|---|---|
| `app/attend/[session_id]/page.tsx` | **Zero layout/CSS changes.** Keeps exact RTL card, `glass-panel`, error banner, student code input, OTP 2x2 grid buttons, and countdown view. | Checks `qt` query parameter on mount (`hasCheckedUrl`), refuses option loading when `qt` is missing/empty, passes `qrToken` into `submitAttendance`, and removes dead `isBlocked` full-screen branch since failures now use temporary auto-expiring cooldown countdowns already rendered by lines 262-268. |
| `app/admin/layout.tsx` | **Zero diff for regular instructors.** Regular instructors see identical navbar links (`الرئيسية`, `المواد الدراسية`, `الطلاب`, `الجلسات (التحضير)`, `التحليلات`). | Evaluates `requirePlatformAdmin()` and conditionally renders `إدارة المنصة` (`/admin/platform`) exclusively for active, unrevoked `platform_admins`. |
| `app/admin/platform/page.tsx` & `components/admin/platform-instructors-panel.tsx` | **New route only.** Built strictly using existing `glass-panel`, RTL grid, typography, Tailwind tokens, and `Button` UI component. | Implements Platform Owner management table, search/filter, in-page confirmation modal with mandatory suspension reason, and `platform_audit_logs` display. |
| All other `app/*` & `components/*` pages | **Untouched.** | None. |

## 2. Visual Runtime Note
Because Node/Next.js dev server is not installed in the sandbox, automated browser screenshot capture could not execute here. Code inspection confirms Tailwind classes and markup across all existing instructor/student routes remain preserved.
