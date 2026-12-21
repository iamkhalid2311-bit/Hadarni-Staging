# Hadarni R3.1.2 — Final Preview Readiness Report

**Final Verdict:** `DEPLOYED & HTTP-VERIFIED — PENDING PHYSICAL PHONE QR SCAN SIGN-OFF`

**Date:** 2026-12-21  
**Target Vercel Project:** `hadarni-staging` (`prj_mpku2YE9WtuUAMpsUwGOuVmmm78S`)  
**Target Staging Supabase Project:** `hadarni-staging-r312` (`cgkykcofefumexvulbjn`, `ACTIVE_HEALTHY`, Postgres `17.12.0.010`)  
**Forbidden Production Supabase Project:** `wbyowihgqhxgyhjkuiwk` (completely untouched)

---

## 1. Git Branch, HEAD & Working Tree Status

- **Current Branch:** `feat/phase3-role-separation-and-ux` (tracking `staging/feat/phase3-role-separation-and-ux`)
- **HEAD Commit (Latest Preview Release):** `5c1b6aa5622f51aa0a245dad9c70f74b46bf2856` (`Hadarni R3.1.2: Use public Staging Preview origin in attendance QR URLs`)
- **Previous Preview Commit:** `63a13d0eb4c322c6b82d96d5eb06cc2988fa404b`
- **Production Base Commit:** `047b7354e565a2340682048efca2510166770626` (`main` untouched on `origin` and `staging`)

---

## 2. Student QR Redirect Root Cause & Fix

### Root Cause
1. **Vercel Authentication on Preview Deployment URLs:** Project `hadarni-staging` has `ssoProtection` set to `all_except_custom_domains`. Unauthenticated mobile requests to Staging Preview `.vercel.app` deployment URLs returned:
   - **Status:** `HTTP 302 Found`
   - **Redirect `Location`:** `https://vercel.com/sso-api?url=https://<preview-host>.vercel.app/attend/<session_id>&nonce=<nonce>` (`Protected by Vercel Authentication`)
   Because Vercel edge intercepted the request before Next.js ran, students scanning QR codes on their phones saw a Vercel login screen instead of Hadarni's `/attend/[session_id]` page.
2. **Ephemeral Origin in QR URL Generation:** `app/admin/attendance/page.tsx` previously built `qrValue` directly from `window.location.origin`. Even if one Preview alias were made public, instructors opening an ephemeral hashed deployment URL (`hadarni-staging-<hash>-...vercel.app`) would still generate QR codes pointing to the SSO-gated deployment hash URL.

### Exact Minimal Fix Applied
- **Files Changed (commit `5c1b6aa5622f51aa0a245dad9c70f74b46bf2856`):**
  - `lib/utils.ts` — Added `buildAttendanceQrUrl(sessionId, qrToken?, runtimeOrigin?)`, which prefers validated `NEXT_PUBLIC_APP_URL` when set and falls back to `window.location.origin` otherwise (preserving Production & localhost unchanged).
  - `app/admin/attendance/page.tsx` — Switched QR generation from `window.location.origin` to `buildAttendanceQrUrl(presentingSession.id, qrToken)`.
  - `tests/unit/totp-qr.test.ts` — Added regression unit test for `buildAttendanceQrUrl`.
- **Vercel Staging Preview-Only Configuration (`hadarni-staging`):**
  - Added `NEXT_PUBLIC_APP_URL` (`LzhJiTYVbVBxBV8x`) scoped **strictly to `["preview"]`** with value `https://hadarni-staging-git-feat-ph-22a923-iamkhalid2311-4510s-projects.vercel.app`.
  - Enabled `alias-protection-override` via `patch_url_protection_bypass` exclusively on the Staging Preview branch alias `hadarni-staging-git-feat-ph-22a923-iamkhalid2311-4510s-projects.vercel.app` (and experimental branch alias `hadarni-staging-preview.vercel.app`).
  - **Production Protection Preserved:** `ssoProtection = "all_except_custom_domains"` remains enabled at the project level; raw deployment hash URLs (including `hadarni-staging-7nwzez4pu-...vercel.app`) still return `302 -> vercel.com/sso-api`, and Production (`hadarni-staging.vercel.app`, `wbyowihgqhxgyhjkuiwk`, `dpl_NrGQVkPZeEsKDiQPLJbyiWburdsM`) was untouched.

---

## 3. Local Verification Results (After Code Fix)

| Check | Command | Exit Code | Summary |
|---|---|---|---|
| TypeScript | `npx tsc --noEmit` | `0` | Passed cleanly. |
| ESLint | `npm run lint` | `0` | Passed cleanly. |
| Unit & Integration Tests | `npx vitest run` | `0` | `5` test files, `29/29` tests passed (including `buildAttendanceQrUrl`). |
| Vercel Production Build | Vercel remote build (`5c1b6aa`) | `READY` | Built cleanly on Vercel Preview `dpl_GFuad9oryEduVZnVNuYQA1GtpwBM`. |

---

## 4. Vercel Preview Environment Scope Verification (`hadarni-staging`)

| Variable Name | Scope(s) | Record ID | Verification / Project Ref |
|---|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | `preview` | `C83hrU8C0KIQLJtm` | `https://cgkykcofefumexvulbjn.supabase.co` (`cgkykcofefumexvulbjn`). |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | `preview` | `nYW2YR4xjywWYh2w` | Active publishable key for `cgkykcofefumexvulbjn`. |
| `SUPABASE_SERVICE_ROLE_KEY` | `preview` | `MrKKEUQDwmjIGDGT` | Encrypted Staging secret for `cgkykcofefumexvulbjn`. |
| `ATTENDANCE_HMAC_SECRET` | `preview` | `y8sVO7ULyzjNDAnU` | Isolated encrypted 32-byte CSPRNG server HMAC secret (`preview` only). |
| `NEXT_PUBLIC_APP_URL` | `preview` | `LzhJiTYVbVBxBV8x` | `https://hadarni-staging-git-feat-ph-22a923-iamkhalid2311-4510s-projects.vercel.app` (`preview` only). |
| `NEXT_PUBLIC_SUPABASE_URL`, `_ANON_KEY`, `_SERVICE_ROLE_KEY`, `ATTENDANCE_HMAC_SECRET` | `production`, `development` | `dT7Rern9IUhm7nok`, `JToXbJR8BhbjJJQF`, `G2zuokU0G8Hlv6Fz`, `6KC5b6zESzjoj5ZL` | Preserved untouched (`wbyowihgqhxgyhjkuiwk`). |

---

## 5. New Preview Deployment & QR Destination Details

- **Deployment ID:** `dpl_GFuad9oryEduVZnVNuYQA1GtpwBM`
- **Deployment Hash URL:** `https://hadarni-staging-7nwzez4pu-iamkhalid2311-4510s-projects.vercel.app` *(still SSO-protected)*
- **Public Staging Preview URL (QR Host):** `https://hadarni-staging-git-feat-ph-22a923-iamkhalid2311-4510s-projects.vercel.app`
- **QR Destination Route Pattern:** `/attend/<session_id>?qt=<qrToken>`
- **Commit SHA:** `5c1b6aa5622f51aa0a245dad9c70f74b46bf2856`
- **Branch:** `feat/phase3-role-separation-and-ux`
- **Target:** Preview (`target: null`)
- **State:** `READY`
- **Production Deployment Untouched:** `dpl_NrGQVkPZeEsKDiQPLJbyiWburdsM` (`hadarni-staging.vercel.app`, `production`, commit `047b7354e565a2340682048efca2510166770626`) remains intact.

---

## 6. Online Mobile / Unauthenticated Verification Results

Tested directly against live Preview `dpl_GFuad9oryEduVZnVNuYQA1GtpwBM` using an unauthenticated iPhone Safari HTTP client (`Mozilla/5.0 (iPhone; CPU iPhone OS 17_0...)`) and real active Staging session `9178d45d-8e08-43fa-9618-9cb76fed5dcf`:

| Test | Target | Result | Evidence |
|---|---|---|---|
| Public Preview `/attend/<real_session_id>` (unauthenticated mobile UA) | `https://hadarni-staging-git-feat-ph-22a923-iamkhalid2311-4510s-projects.vercel.app/attend/9178d45d-8e08-43fa-9618-9cb76fed5dcf` | **PASS** | `HTTP 200`, `11264` bytes, renders Hadarni attendance page (`attendUI=True`), zero Vercel SSO redirect (`vercelSSO=False`). |
| Public Preview `/attend/<real_session_id>?qt=...` (unauthenticated mobile UA) | `.../attend/9178d45d-8e08-43fa-9618-9cb76fed5dcf?qt=999999.0000000000000000` | **PASS** | `HTTP 200`, `11397` bytes, `attendUI=True`, `vercelSSO=False`. |
| Static JS/CSS/Font Assets on `/attend` (unauthenticated mobile UA) | All `20` `/_next/static/*` assets referenced in `/attend` HTML | **PASS** | `20/20` returned `HTTP 200` (`NON_200=0`), zero Production refs (`PROD_REF=False`), zero secrets (`SECRET_LEAK=False`). |
| Raw Deployment Hash URL Still Protected | `https://hadarni-staging-7nwzez4pu-iamkhalid2311-4510s-projects.vercel.app/attend/9178d45d-8e08-43fa-9618-9cb76fed5dcf` | **PASS** | Returned `HTTP 302` -> `https://vercel.com/sso-api?...` (`vercelSSO=True`), confirming Deployment Protection was NOT globally disabled. |
| Production Root Safety Check | `https://hadarni-staging.vercel.app/` | **PASS** | `HTTP 200`, untouched Production build (`dpl_NrGQVkPZeEsKDiQPLJbyiWburdsM`). |
| Vercel Runtime Logs & Errors | `dpl_GFuad9oryEduVZnVNuYQA1GtpwBM` | **PASS** | Zero runtime errors reported. |
| Interactive Headless Chrome / Physical Phone Camera Scan | `/admin/attendance` QR -> Physical Mobile Scan | **PENDING OPERATOR SCAN** | `chrome_devtools` MCP failed to load (`"npx" is not installed or not on PATH`), and a physical mobile phone camera scan requires the operator on a phone with the live instructor session QR. |

---

## 7. Confirmation & Final Operator Check

- **Production Untouched:** Confirmed (`wbyowihgqhxgyhjkuiwk`, Production env vars, `main` branch, and `dpl_NrGQVkPZeEsKDiQPLJbyiWburdsM` untouched).
- **Operator Final Step:** Open `https://hadarni-staging-git-feat-ph-22a923-iamkhalid2311-4510s-projects.vercel.app/admin/attendance`, display the active session QR code, and scan it once with a physical mobile phone to confirm end-to-end completion.
