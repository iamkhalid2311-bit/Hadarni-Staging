# Hadarni — Real-Device Acceptance Test Plan (Staging)

**Staging Public URL:** `https://hadarni-staging-git-feat-ph-22a923-iamkhalid2311-4510s-projects.vercel.app`  
**Target Environments:**
- **Android Chrome** (Latest Chrome on Android with Screen Lock / Fingerprint enrolled)
- **iPhone Safari** (iOS Safari with Face ID / Touch ID / Passcode enrolled)

> **Scope Honesty:** Automated Vitest + Node.js cryptography integration tests verify challenge binding, ES256/RS256 signatures, packed self-attestation, single-use replay prevention, cross-student mismatch detection, recovery concurrency, and Model A workspace isolation. However, real browser UI ceremonies (`navigator.credentials.create` / `.get`), OS password-manager behavior (iCloud Keychain / Google Password Manager passkey syncing), and biometric UX **cannot** be proven by desktop tests and require execution of this checklist on actual phones.

---

## Pre-Test Setup (Instructor Laptop)
1. Sign in to Staging Preview `/login` as an active Instructor.
2. Ensure two enrolled students exist in an active test course (e.g., **Student A** and **Student B**).
3. Open **الجلسات والحضور** (`/admin/attendance`), start a live session, and display the dynamic QR + OTP screen.
4. Keep `/admin/security` open in a second tab for real-time verification.

---

## Part 1 — Android Chrome End-to-End Acceptance Checklist

1. **First-time Passkey Registration:**
   - Scan live QR on Android Chrome, enter Student A's code.
   - Verify registration prompt **"توثيق وربط الجهاز (مرة واحدة)"** appears with synced-passkey disclosure.
   - Tap **"ربط هذا الجهاز والمتابعة"**, complete Android biometric/PIN prompt, select live OTP.
   - **Expected:** Attendance recorded (`تم تسجيل الحضور بنجاح`). On `/admin/security` -> **سجل ثقة أجهزة الطلاب**, Student A shows `WebAuthn نشط`, attestation status, and `created_at`.
2. **Successful Attendance (Existing Passkey):**
   - Start next session (or inspect subsequent prompt flow) -> Student A selects OTP -> Android prompts WebAuthn assertion (no re-registration step).
   - **Expected:** Attendance recorded; `last_used_at` and `sign_count` (if incremented by authenticator) update; `CREDENTIAL_AUTHENTICATED` (`LOW`) logged.
3. **Browser / Site Data Clearing (Passkey Preserved in Google Password Manager / OS):**
   - Open Chrome Settings -> Site settings -> Clear data for Staging URL.
   - Re-scan live QR on the same Android phone and enter Student A's code.
   - **Expected:** Student A is **still required** to sign with the registered WebAuthn passkey (NOT prompted to re-register from scratch). Completing Google Password Manager / Android Passkey verification succeeds cleanly.
4. **Proxy Attendance Attempt (Student A Phone + Student B Code):**
   - On the same cleared Android Chrome, enter Student B's code.
   - If Student B already has a passkey -> OS cannot provide Student B's credential, or any mismatched assertion is rejected; verify Student B cannot borrow Student A's passkey (`CREDENTIAL_IDENTITY_MISMATCH` / `SESSION_LOCK_VIOLATION` -> `HIGH` alert on `/admin/security`).
5. **Passkey Deletion / Unavailability & Recovery Request:**
   - Delete Student A's Staging passkey in Google Password Manager (or simulate unavailability).
   - Attempt attendance as Student A -> cancel/fail prompt -> open **"فقدت مفتاح الجهاز أو غيّرت هاتفك؟ طلب استعادة"**, select `"passkey_deleted"`, submit explanation (`>= 5` chars).
   - **Expected:** Request enters `pending`; Student A **cannot** bypass via device fingerprint or approve their own request.
6. **Instructor Verification, Approval & New Passkey Registration:**
   - On `/admin/security` -> **طلبات الاستعادة**, verify Student A's physical ID, enter `verification_note`, click **"تحقق وموافقة"**.
   - Student A scans QR again on Android Chrome -> prompted to bind a **new** passkey -> completes registration + OTP.
   - **Expected:** Old credential shows `revoked_at` + `revocation_reason = recovery_approved`; recovery request status becomes `تمت إعادة الربط بنجاح` (`completed`); `CREDENTIAL_REVOKED`, `RECOVERY_APPROVED`, and `CREDENTIAL_REBOUND` events appear in `/admin/security`.

---

## Part 2 — iPhone Safari End-to-End Acceptance Checklist

Repeat Steps 1–6 above using **iPhone Safari** with Face ID / Touch ID & iCloud Keychain enabled:
- Specifically observe Step 3 (**Clear History and Website Data** in Safari Settings vs deleting passkey in **Passwords** app): verify clearing Safari cookies/cache leaves the Face ID passkey intact in iCloud Passwords and server ownership enforced.
- Note expected Apple behavior: iOS Face ID passkeys created under `iCloud Keychain` typically report `backup_eligible = true` (`BE=1`) and `fmt = none` (handled as `attestation_status = 'unavailable'` without breaking iPhone attendance). Verify this status is accurately displayed in Student Trust History rather than falsely claiming single-device hardware binding.
- Inspect `/admin/security` -> **تقرير أمان الجلسة** after ending the lecture to confirm confirmed violations vs human-review events match every test step performed.
