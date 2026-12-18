# تقرير إعادة بناء المصادقة والـ Backend (`BACKEND-REBUILD-REPORT`)

> **بوابة الجودة:** **Gate C — Backend Rebuild Complete**
> **نطاق التعديل:** إعادة بناء طبقة المصادقة وServer Actions ومحرك الحضور ومساعدات الأمان وفق Model A النظيف، مع تعديلات ربط ضيقة في الصفحات دون أي تغيير بصري أو تغيير لتجربة المستخدم.

---

## 1. ملخص ما أُعيد بناؤه في Backend

1. **الأنواع النظيفة ([lib/database.types.ts](file:///c:/Users/khali/Desktop/hadarny/lib/database.types.ts)):** تعريف هياكل `AccountStatus ('active' | 'suspended')`, `InstructorRow`, `CourseRow`, `StudentRow`, `CourseEnrollmentRow`, `SessionRow`, `AttendanceRow` الخالية من أي بقايا لـ `is_approved`, `role`, أو `student_code` في الجداول التابعة.
2. **طبقة المصادقة والتفويض ([lib/auth.ts](file:///c:/Users/khali/Desktop/hadarny/lib/auth.ts)):**
   - `requireActiveInstructor()`: يتحقق من الجلسة عبر `supabase.auth.getUser()` ثم يتحقق من `public.instructors.account_status === 'active'` ويشتق `userId` (`instructor_id`) من الخادم حصراً.
   - `requirePlatformAdmin()`: يتحقق من `getUser()` ثم يفحص `public.platform_admins` (`is_active = true`, `revoked_at IS NULL`) خادمياً.
   - `assertInstructorOwnsCourse`, `assertInstructorOwnsStudent`, `assertInstructorOwnsSession`: دوال ملكية صريحة بالمعرفات (`UUID`).
3. **مساعدات التشفير والحضور ([lib/totp.ts](file:///c:/Users/khali/Desktop/hadarny/lib/totp.ts) & [lib/security.ts](file:///c:/Users/khali/Desktop/hadarny/lib/security.ts)):**
   - إبقاء `SHA-1`، `4` أرقام، فترة `20` ثانية، `4` خيارات حتمية بـ HMAC-SHA256 + Fisher-Yates (دون `Math.random`)، وإضافة `generateSecret()`، و`generateQrToken()` / `verifyQrToken()` لتدوير QR كل `30` ثانية مع سماحية مسح `90` ثانية.
   - تهيئة حدود `enforceRateLimit` بمفاتيح مزدوجة (`ipHash` بحد سخي للمدرجات خلف NAT + حدود دقيقة لكل طالب داخل الجلسة).
4. **بوابة الدخول والتسجيل ([app/login/actions.ts](file:///c:/Users/khali/Desktop/hadarny/app/login/actions.ts)):**
   - التسجيل الذاتي المفتوح عبر `/signup` (ينشئ سجل المحاضر بحالة `active` تلقائياً via DB Trigger) مع منع دخول الحساب المعلّق (`account_status !== 'active'`).
5. **إدارة المواد والطلاب ([app/admin/actions.ts](file:///c:/Users/khali/Desktop/hadarny/app/admin/actions.ts) & [app/admin/students/actions.ts](file:///c:/Users/khali/Desktop/hadarny/app/admin/students/actions.ts)):**
   - العمل بالمعرّف `student.id` (`UUID`) داخل نطاق `instructor_id`.
   - رفع Excel ذرياً عبر `enroll_course_students_model_a`، إعادة ضبط بصمة الجهاز عبر `instructor_reset_student_fingerprint(uuid)`، وحذف آمن via `delete_instructor_student_safe(uuid)` يحمي سجلات الحضور التاريخية.
6. **إدارة الجلسات ومحرك الحضور ([app/admin/attendance/actions.ts](file:///c:/Users/khali/Desktop/hadarny/app/admin/attendance/actions.ts) & [app/actions/attendance.ts](file:///c:/Users/khali/Desktop/hadarny/app/actions/attendance.ts)):**
   - عزل أسرار TOTP في `session_secrets` (لا تُرسل للمتصفح إطلاقاً).
   - استخراج `instructor_id` في مسار الطالب من `sessions`، وتمرير `student.id` للتحدي أحادي الاستخدام (`40` ثانية)، وإنهاء التسجيل في خطوة ذرية واحدة `finalize_student_attendance_atomic` تدعم Idempotency وتقليل Round Trips.
7. **ربط الواجهات دون المساس بالتصميم:** تحديثات تكاملية فقط في [app/admin/layout.tsx](file:///c:/Users/khali/Desktop/hadarny/app/admin/layout.tsx), [app/admin/analytics/page.tsx](file:///c:/Users/khali/Desktop/hadarny/app/admin/analytics/page.tsx), [app/admin/students/page.tsx](file:///c:/Users/khali/Desktop/hadarny/app/admin/students/page.tsx), [app/admin/attendance/page.tsx](file:///c:/Users/khali/Desktop/hadarny/app/admin/attendance/page.tsx), و[app/attend/[session_id]/page.tsx](file:///c:/Users/khali/Desktop/hadarny/app/attend/[session_id]/page.tsx).
