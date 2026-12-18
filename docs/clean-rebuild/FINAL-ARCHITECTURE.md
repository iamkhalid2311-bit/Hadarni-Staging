# المعمارية النهائية — Clean Rebuild (`FINAL-ARCHITECTURE`)

> **بوابة الجودة:** **Gate B — Architecture Complete**
> **الهدف:** منصة SaaS متعددة المحاضرين معزولة البيانات بالكامل (Model A)، مع الحفاظ التام على الواجهة الحالية وتجربة الطالب والمحاضر.

---

## 1. نموذج المستأجرين والصلاحيات (Multi-Tenant Model A)

1. **المحاضر (`Instructor`):**
   - التسجيل الذاتي مفتوح عبر `/signup`، ويُنشأ سجل `public.instructors` تلقائياً عبر Trigger على `auth.users` بحالة `account_status = 'active'` (دون أي موافقة يدوية مسبقة أو `is_approved`).
   - يمتلك كل محاضر مساحة عمل مستقلة تماماً: `courses`, `students`, `course_enrollments`, `sessions`, `session_secrets`, `attendance`, `attendance_challenges`, `attendance_attempts`.
   - `students.student_code` خاص بنطاق المحاضر (`UNIQUE (instructor_id, student_code)`) وليس معرفاً عالمياً؛ يجوز تكرار الكود الجامعي بين محاضرين مختلفين دون أي ارتباط أو تسرب.
   - لا يستطيع المحاضر المعلّق (`account_status = 'suspended'`) تسجيل الدخول أو استخدام لوحة التحكم أو قراءة/تعديل البيانات عبر Supabase Data API.
2. **مالك المنصة (`Platform Owner`):**
   - مُعرَّف حصرياً في جدول معزول `public.platform_admins` (يُنشأ أول مالك يدوياً بصلاحيات DB Owner).
   - يملك صلاحية تعليق وإعادة تفعيل المحاضرين عبر دالة `platform_set_instructor_status(...)` المحصورة بـ `service_role` مع توثيق إلزامي في `public.platform_audit_logs` وتحقق JWT مسبق في الطبقة الخادمية (`supabase.auth.getUser()`).
3. **دور `Support Staff`:** غير منشأ وغير مفعل في الإصدار الحالي؛ موثق فقط كقابلية توسع مستقبلية إذا طُلبت لاحقاً.

---

## 2. طبقة المصادقة والـ SSR (Next.js 16.2.2 + Supabase SSR)

- **`proxy.ts` + `lib/supabase/proxy.ts`:** تحديث رموز جلسة Supabase SSR على طلبات التطبيق وحماية `/admin` عبر إعادة توجيه المستخدم غير المسجل إلى `/login` (حماية مبدئية للتوجيه فقط وليست بديلاً عن الخادم).
- **`lib/auth.ts`:**
  - `requireActiveInstructor()`: يتحقق من المستخدم عبر `supabase.auth.getUser()` (لا `getSession()`)، ثم يقرأ `public.instructors` ويتحقق من `account_status === 'active'`. يشتق `instructorId` من `user.id` الموثق حصراً.
  - `requirePlatformAdmin()`: يتحقق من `getUser()` ثم يفحص `public.platform_admins` (`is_active = TRUE` و`revoked_at IS NULL`) عبر عميل الخادم `createAdminSupabaseClient()`.
  - `assertInstructorOwnsCourse(supabase, courseId, instructorId)`: يتحقق من ملكية المادة قبل أي عملية إدارية.
- **ممنوعات مطلقة:** عدم تمرير `SUPABASE_SERVICE_ROLE_KEY` للمتصفح، عدم الثقة بأي `instructor_id` قادم من العميل، وعدم الاكتفاء بحماية Layout أو إخفاء الأزرار.

---

## 3. خريطة Server Actions وAPI

| المسار / الملف | الدوال | التحقق الإلزامي |
| :--- | :--- | :--- |
| `app/login/actions.ts` | `loginAction`, `signupAction` | التحقق من صحة المدخلات، فحص `account_status` عند الدخول والتسجيل الذاتي، منع الحساب المعلّق. |
| `app/admin/actions.ts` | `adminLogoutAction`, `createCourseAction` | `requireActiveInstructor()` + تحقق طول العنوان/الكود + اشتقاق `instructor_id` من الجلسة. |
| `app/admin/students/actions.ts` | `fetchStudentsData`, `uploadStudentsAction`, `updateStudentNotesAction`, `resetFingerprintAction`, `deleteStudentAction`, `setStudentActiveAction` | `requireActiveInstructor()` + التحقق بالمعرّف `student.id` داخل نطاق `instructor_id` + رفع ذري عبر `enroll_course_students_model_a` + ريست البصمة عبر `instructor_reset_student_fingerprint(uuid)` + حماية السجلات التاريخية بـ `delete_instructor_student_safe(uuid)`. |
| `app/admin/attendance/actions.ts` | `getInstructorAttendanceInitAction`, `startSessionAction`, `getSessionOtpAction`, `closeSessionAction`, `getSessionAttendeesAction` | `requireActiveInstructor()` + ملكية المادة/الجلسة + توليد `secret_key` وحفظه في `session_secrets` فقط + تدوير رمز OTP كل 20 ثانية وتدوير رمز QR موقّع كل 30 ثانية (`?qt=`) دون كشف السر. |
| `app/actions/attendance.ts` | `getSessionMetadata`, `getSessionOptions`, `submitAttendance` | اشتقاق `instructor_id` و`course_id` من `sessions` على الخادم + كشف الطالب في `(instructor_id, student_code)` + فحص `is_active` و`course_enrollments` + توليد 4 خيارات حتمية (1 صحيح + 3 وهمية) بـ HMAC وFisher-Yates + تحدٍ أحادي الاستخدام (40 ثانية) + دالة ذرية `finalize_student_attendance_atomic` + Rate Limiting وLockout في PostgreSQL. |

---

## 4. محرك الحضور والأداء والتحمل

- **المعايير المعتمدة:** `SHA-1`، `4` أرقام، فترة TOTP `20` ثانية، `4` خيارات (`1` صحيح + `3` وهمية)، صلاحية التحدي `40` ثانية، استهلاك ذري لمرة واحدة، تدوير QR كل `30` ثانية (مع سماحية زمنية على الخادم عند المسح)، التحقق النهائي على الخادم بالكامل.
- **تحمل الكثافة العالية (هدف 900 ← 1500 ← 3000 طالب):**
  - **تقليل Round Trips:** دمج التحقق من أهلية الطالب/القيد، ربط بصمة الجهاز ذرياً، وتسجيل الحضور في RPC واحدة (`finalize_student_attendance_atomic`) بعد استهلاك التحدي الذري.
  - **Idempotency:** إذا أُعيد إرسال الطلب بسبب ضعف الشبكة أو ضغطة مزدوجة بعد التسجيل الفعلي، يعيد الخادم `alreadyAttended: true` بسلاسة من قيد `UNIQUE (session_id, student_id)`.
  - **Rate Limiting عادل خلف NAT:** الجمع بين مفتاح الجلسة والطالب (`sub_stu`, `opts_stu`, `student_cap`) ومفتاح الجهاز الموقّع (`actorKey = HMAC(ipHash:deviceHash)`) مع فحص `ipHash` بحدود عالية لا تحجب مدرجاً مشترك IP، وتجنب اشتراكات Realtime على صفحة الطالب (Realtime محصور في لوحة المحاضر فقط لصفحة `attendance` الخاصة بجلسته).
  - **ملاحظة الصدق الهندسي:** دعم 900–3000 طالب مصمم معمارياً بتقليل Round Trips والفهارس المناسبة، ولا يُدّعى إثبات التحمل رقمياً قبل إجراء Load Testing فعلي.
