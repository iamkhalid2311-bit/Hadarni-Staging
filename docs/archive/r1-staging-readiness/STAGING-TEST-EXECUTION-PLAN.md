# خطة تنفيذ اختبارات ما بعد Migration على Staging — R1 (`STAGING-TEST-EXECUTION-PLAN`)

> **حالة الاختبارات الحالية:** **`NOT RUN`** — تم تحويل الاختبارات السبعة عشر (`T1` – `T17`) من خطة Revision 6.1 إلى حزمة تنفيذ عملية، ولم يُشغّل أي منها فعلياً لعدم توفر اتصال PostgreSQL/Supabase.
> **مبدأ العزل والتنظيف:** جميع الاختبارات تستخدم UUIDs تجريبية خاصة بـ Staging فقط (لا بيانات Production)، وتعمل داخل معاملة واحدة تبدأ بـ `BEGIN;` وتنتهي بـ `ROLLBACK;` لضمان التنظيف التلقائي الكامل دون أي أثر دائم.

---

## 1. المتطلبات المسبقة وتجهيز البيانات التجريبية (Staging Fixtures)

1. **الشروط المسبقة:**
   - نجاح تنفيذ `staging-preflight-readonly.sql` وأخذ Snapshot قابل للاستعادة.
   - تطبيق [phase-1-database-security-proposal.sql](file:///c:/Users/khali/Desktop/hadarny/supabase/migrations/phase-1-database-security-proposal.sql) (R6.1) بنجاح على Staging.
   - الاتصال بـ Staging SQL Client بصلاحيات تسمح بـ `SET LOCAL ROLE anon`, `SET LOCAL ROLE authenticated`, `SET LOCAL ROLE service_role`.
2. **معرّفات البيانات التجريبية المستقلة (داخل `BEGIN; ... ROLLBACK;` فقط):**
   - **المحاضر A (`active`):** `aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa` (`inst_a@staging.local`)
   - **المحاضر B (`active`):** `bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb` (`inst_b@staging.local`)
   - **مالك المنصة C (`platform_admins`):** `cccccccc-cccc-4ccc-8ccc-cccccccccccc` (`owner@staging.local`)
   - **Course A1:** `10000000-0000-4000-8000-000000000001` (ملك A) | **Course B:** `10000000-0000-4000-8000-000000000002` (ملك B) | **Course A2:** `10000000-0000-4000-8000-000000000003` (ملك A، غير مسجل فيها Student A)
   - **Student A (`code='2025001'`):** `20000000-0000-4000-8000-000000000001` | **Student B (`code='2025001'`):** `20000000-0000-4000-8000-000000000002` *(نفس `student_code` لإثبات Model A!)*
   - **Session A1 / A2:** `30000000-0000-4000-8000-000000000001` / `...0002` | **Attendance A1:** `40000000-0000-4000-8000-000000000001` | **Challenge A1:** `50000000-0000-4000-8000-000000000001`
3. **ملاحظة تصميمية حول `Support Staff`:** تم فحص [PHASE-1-DATABASE-SECURITY-PLAN.md](file:///c:/Users/khali/Desktop/hadarny/PHASE-1-DATABASE-SECURITY-PLAN.md) وكامل SQL R6.1؛ **لا يوجد دور `Support Staff` في التصميم الحالي أو المرحلة الأولى** (الأدوار الحصرية هي `instructors` بحالة `active`/`suspended` و`platform_admins`). لذا يُوثَّق فحص Support Staff كـ `N/A — غير موجود في التصميم` ويُطرح في سجل القرارات (`DEC-05`) إن تقرر إضافته مستقبلاً.

---

## 2. مصفوفة تنفيذ اختبارات القبول (`T1` – `T17`)

| المعرّف | الهدف الأمني / المعماري | الدور وJWT Claims | المتطلبات المسبقة | خطوات التنفيذ الفعلية | النتيجة المتوقعة (`SQLSTATE` / قيمة) | طريقة التحقق والتنظيف |
| :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| **T1** | عزل بيانات المحاضرين + تكرار `student_code` بين A وB ومنعه داخل A + خلو `students` من التفرد العالمي. | `authenticated` (JWT = A) | إدراج Student A وStudent B بنفس الكود `'2025001'`. | (1) `SELECT COUNT(*) FROM students`. (2) محاولة إدراج `'2025001'` ثانيةً تحت A. (3) فحص `pg_constraint` و`pg_index`. | `COUNT = 1`؛ الإدراج المكرر يرفع `23505 (unique_violation)`؛ `0` قيود/فهارس عالمية على `student_code` وحده. | التحقق من `FAIL T1a..d` لم يُطلق + `ROLLBACK`. |
| **T2** | منع الوصول أو تعديل بيانات محاضر آخر حتى بمعرفة UUID. | `authenticated` (A ثم B) | وجود سجلات A وB. | (1) كـ A: `UPDATE students SET name='Hacked' WHERE id = B_student_id`. (2) كـ B: `SELECT COUNT(*) FROM courses WHERE id = Course_A` و`FROM attendance`. | `ROW_COUNT = 0` لتعديل A؛ و`0` صفوف لقراءة B. | تأكيد `v_upd = 0` و`v_cnt = 0` + `ROLLBACK`. |
| **T3** | منع تزوير `instructor_id` على `INSERT` أو `UPDATE`. | `authenticated` (JWT = A) | A محاضر `active`. | محاولة `INSERT` و`UPDATE` في `courses` مع تمرير `instructor_id = B`. | رفض العمليتين بـ `42501 (insufficient_privilege)`. | التقاط `insufficient_privilege` في الكتلتين + `ROLLBACK`. |
| **T4** | منع المحاضر من تعديل `account_status` أو ترقية حسابه. | `authenticated` (JWT = A) | سحب `UPDATE(account_status)` + RLS. | `UPDATE public.instructors SET account_status = 'suspended'`. | رفض بـ `42501 (insufficient_privilege)`. | التقاط `insufficient_privilege` + `ROLLBACK`. |
| **T5** | منع المحاضر العادي من استدعاء `platform_set_instructor_status`. | `authenticated` (JWT = A) | `REVOKE EXECUTE` من `authenticated`. | `PERFORM platform_set_instructor_status(C, B, 'suspended', 'abuse')`. | رفض بـ `42501 (insufficient_privilege)`. | التقاط `insufficient_privilege` + `ROLLBACK`. |
| **T6** | حجب دور `anon` عن جميع الجداول الحساسة. | `anon` (JWT claims فارغة/`anon`) | سحب صلاحيات `anon`. | محاولة `SELECT` على `students`, `sessions`, `platform_admins`. | رفض الجميع بـ `42501 (insufficient_privilege)`. | التقاط `insufficient_privilege` لكل جدول + `RESET ROLE`. |
| **T7** | سلوك تعليق المحاضر: `service_role` يعلّق A، ويفقد A وصول Data API فوراً. | `service_role` ثم `authenticated` (JWT = A) | A `active` ثم تعليقه عبر `platform_set_instructor_status`. | (1) كـ `service_role`: تعليق A. (2) كـ `authenticated` (A): قراءة `courses` ثم محاولة `INSERT INTO courses`. | قراءة `courses` تعيد `0` صف؛ و`INSERT` يرفع `42501 (insufficient_privilege)`. | تحقق `v_cnt = 0` + التقاط `42501` + `RESET ROLE`. |
| **T8** | عزل أسرار الجلسات (`sessions.secret_key` و`session_secrets`) عن `anon` و`authenticated`. | `anon` ثم `authenticated` (JWT = A) | وجود Session A1 وسرّه في `session_secrets`. | محاولة `SELECT * FROM session_secrets` و`SELECT secret_key FROM sessions`. | رفض بـ `42501 (insufficient_privilege)` لكلا الدورين. | التقاط `insufficient_privilege` + فحص `T15`. |
| **T9** | أحادية استهلاك تحديات OTP (`consume_attendance_challenge`). | `service_role` (JWT claims ممسوحة) | وجود Challenge A1 صالح وغير مستخدم. | استدعاء `consume_attendance_challenge` مرتين متتاليتين بنفس المعاملات. | الأولى تعيد `1` صف؛ الثانية تعيد `0` صفوف (منع Replay). | تحقق `v_rows = 1` ثم `0` + `RESET ROLE`. |
| **T10** | إنفاذ حد المحاولات الموزع (`check_and_increment_rate_limit`). | `service_role` | لا توجد. | 3 استدعاءات متتالية على `'test:bucket'` بحد أقصى `2` خلال `60` ثانية. | `TRUE`, `TRUE`, ثم `FALSE`. | تحقق القيم الثلاث + `RESET ROLE`. |
| **T11** | منع تسجيل حضور طالب محاضر آخر في جلسة المحاضر الحالي. | `authenticated` (JWT = A) | وجود Session A1 وStudent B. | محاولة `INSERT INTO attendance` بـ `session_id = A1` و`student_id = B`. | رفض بـ `42501 (insufficient_privilege)` أو `23503 (foreign_key_violation)`. | التقاط أحد الاستثناءين + `ROLLBACK`. |
| **T12** | حماية السجلات التاريخية بـ `ON DELETE RESTRICT`. | مالك القاعدة / بدون تصفية RLS | تحقق وجود Student A وCourse A أولاً (`v_exists = 1`). | محاولة `DELETE FROM students WHERE id=A_stu` و`DELETE FROM courses WHERE id=Course_A`. | رفض العمليتين بـ `23503 (foreign_key_violation)`. | التأكد من `v_exists = 1` أولاً لمنع النجاح الشكلي + التقاط `23503`. |
| **T13** | حدود `platform_admins`: مستخدم `authenticated` مُدرج في `platform_admins` يُمنع من استدعاء RPC مباشرة. | `authenticated` (JWT = B) | إدراج B في `platform_admins`. | محاولة استدعاء `platform_set_instructor_status` كـ `authenticated`. | رفض بـ `42501 (insufficient_privilege)`. | التقاط `insufficient_privilege` + `RESET ROLE`. |
| **T14** | إعادة تفعيل A via `service_role` + اشتراط `course_enrollments` للحضور (سلامة العلاقات المركبة). | `service_role` ثم `authenticated` (A) ثم `service_role` | إعادة تفعيل A وإنشاء Course A2 / Session A2 دون تسجيل Student A فيها. | (1) `service_role` يفعل A. (2) كـ A: إدراج حضور Student A في Session A2. (3) كـ `service_role`: نفس الإدراج. | (2) يفشل بـ `42501` (RLS)؛ و(3) يفشل بـ `23503` (`attendance_enrollment_fk`). | التحقق من فشل المسارين + `RESET ROLE`. |
| **T15** | التحقق من الصلاحيات الفعلية للأعمدة في Catalog (`information_schema.column_privileges`). | مالك القاعدة / القارئ | تنفيذ Step 7 (`attacl` + `REVOKE ALL`). | عدّ أي منح لـ `PUBLIC/anon/authenticated` على `device_fingerprint (I/U/R)` أو `secret_key` أو `session_secrets`. | `COUNT = 0`. | `IF v_bad_privs > 0 RAISE EXCEPTION` + `ROLLBACK`. |
| **T16** | إغلاق جدول `public.posts` غير المستخدم (إن وُجد) خارج كتل `DO`. | `anon` ثم `authenticated` (A) | تخطي آمن إذا `to_regclass('public.posts') IS NULL`. | مقطع مستقل لـ `anon` (`SET LOCAL ROLE anon` ... `RESET ROLE`) ومقطع مستقل لـ `authenticated`. | `42501 (insufficient_privilege)` عند وجود الجدول، أو تخطٍ نظيف عند غيابه. | عدم وجود `SET ROLE` داخل `DO` + `RESET ROLE`. |
| **T17** | التحقق من `attendance_status_check` (`convalidated = TRUE`) ورفض القيم الشاذة/`NULL`. | `authenticated` (JWT = A بعد إعادة تفعيله) | A مفعّل في `T14`، وAttendance A1 موجود. | (1) فحص `pg_constraint.convalidated`. (2) `UPDATE attendance SET status = 'invalid_status'`. (3) `SET status = NULL`. | `convalidated = TRUE`؛ التحديثان يرفعان `23514 (check_violation)` و`23502 (not_null_violation)`. | التقاط الاستثناءين الدقيقين + `RESET ROLE` + `ROLLBACK`. |

---

## 3. نص التنفيذ الكامل وسياسة التنظيف

- السكربت التنفيذي الكامل للاختبارات السبعة عشر موجود في القسم 8ب من [PHASE-1-DATABASE-SECURITY-PLAN.md](file:///c:/Users/khali/Desktop/hadarny/PHASE-1-DATABASE-SECURITY-PLAN.md#L254-L636).
- **التنظيف (Zero-Residue Cleanup):** لا يحتاج حذف صفوف فردية؛ لأن السكربت كله مغلف في معاملة `BEGIN; ... ROLLBACK;`، مما يعيد `auth.users`, `platform_admins`, `platform_audit_logs`, `instructors`, `courses`, `students`, `course_enrollments`, `sessions`, `session_secrets`, `attendance`, `attendance_challenges`, `rate_limits` إلى حالتها السابقة 100% بمجرد انتهاء الجلسة.
- **ملاحظة خاصة على `auth.users`:** إذا فرض إصدار GoTrue في Staging قيوداً على الأعمدة أو Triggers على `auth.users` ترفض البيانات التجريبية، يُوثَّق الخطأ فوراً دون تعديل منطق الأمان، وتُستكمل الحقول المطلوبة في سطر `INSERT INTO auth.users` فقط.
