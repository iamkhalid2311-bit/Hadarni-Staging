# تقرير جاهزية Staging — حزمة R1 (`STAGING-READINESS-REPORT`)

> **المرجع الأساسي:** خطة Revision 6.1 ([PHASE-1-DATABASE-SECURITY-PLAN.md](file:///c:/Users/khali/Desktop/hadarny/PHASE-1-DATABASE-SECURITY-PLAN.md)) وملف الهجرة المقترح ([phase-1-database-security-proposal.sql](file:///c:/Users/khali/Desktop/hadarny/supabase/migrations/phase-1-database-security-proposal.sql)).
> **حالة التقييم الحالية:** **`READY FOR STAGING PREFLIGHT`** — *لم يتم الاتصال بأي قاعدة بيانات حية، ولم يُنفذ أي SQL أو اختبار فعلي، والحزمة غير جاهزة للإنتاج بعد.*

---

## 1. ملخص الحالة (Executive Summary)

1. **جاهزية التصميم الساكن لـ R6.1:** أُغلقت جميع الملاحظات المعمارية والأمنية السابقة (Model A — عزل تام لكل محاضر، فصل `session_secrets`، حماية السجلات التاريخية بـ `ON DELETE RESTRICT`، اشتراط `course_enrollments` في الحضور، حوكمة `platform_admins`، التحقق الصارم لـ `attendance_challenges`، وفحص `attendance_status_check` مع `VALIDATE CONSTRAINT`).
2. **الحاجة الملحة لـ Pre-Flight قبل تنفيذ R6.1 على Staging:** المستودع يحتوي على أربعة ملفات/مسودات SQL تاريخية ([hadarni_schema.sql](file:///c:/Users/khali/Desktop/hadarny/supabase/hadarni_schema.sql)، [migrate_add_notes.sql](file:///c:/Users/khali/Desktop/hadarny/supabase/migrate_add_notes.sql)، [step5_posts_schema.sql](file:///c:/Users/khali/Desktop/hadarny/supabase/step5_posts_schema.sql)، ومسودتي [phase1_security_hardening.sql](file:///c:/Users/khali/Desktop/hadarny/supabase/phase1_security_hardening.sql) و[v01_student_isolation_fix.sql](file:///c:/Users/khali/Desktop/hadarny/supabase/v01_student_isolation_fix.sql))؛ ولا يمكن معرفة أيها طُبق فعلياً على Staging إلا بتشغيل [staging-preflight-readonly.sql](file:///c:/Users/khali/Desktop/hadarny/docs/staging-readiness/staging-preflight-readonly.sql).
3. **تعارض حرج مرصود بين R6.1 SQL وكود التطبيق الحالي (`TypeScript`):** تطبيق Next.js على الفرع الحالي ما زال مبنياً على مسودة `V-01` القديمة (يقرأ `instructors.is_approved`/`role` و`student_code` في `course_enrollments`/`attendance`/`attendance_challenges`، ويُدرج `sessions` دون `instructor_id`). **تنفيذ R6.1 على قاعدة البيانات دون تحديث كود التطبيق سيُعطّل مسارات التطبيق حتى إتمام Phase 2.**

---

## 2. خريطة الاعتماديات الفعلية (Observed Code & Schema Dependency Map)

### أ) الجداول الأساسية والتابعة والمفاتيح والعلاقات (مستخرجة من ملفات SQL الفعلية)
| الجدول | المصدر في المستودع | المفتاح الأساسي الحالي | المفاتيح الأجنبية والعلاقات الحالية | التصنيف الأمني | التغيير المتوقع في R6.1 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `auth.users` | Supabase Auth | `id (UUID)` | هدف مرجعي لـ `instructors(id)` | حساس (هويات المصادقة) | إضافة Trigger `on_auth_user_created_instructor` |
| `public.instructors` | [hadarni_schema.sql](file:///c:/Users/khali/Desktop/hadarny/supabase/hadarni_schema.sql#L4-L8) / [v01](file:///c:/Users/khali/Desktop/hadarny/supabase/v01_student_isolation_fix.sql#L8-L28) | `id (UUID)` | `id -> auth.users(id)` | حسابات المحاضرين | `account_status ('active'/'suspended')`, `suspended_at/reason` |
| `public.courses` | [hadarni_schema.sql](file:///c:/Users/khali/Desktop/hadarny/supabase/hadarni_schema.sql#L11-L17) | `id (UUID)` | `instructor_id -> instructors(id)` | بيانات محاضر | `archived_at` + `UNIQUE(id, instructor_id)` + `RESTRICT` |
| `public.students` | [hadarni_schema.sql](file:///c:/Users/khali/Desktop/hadarny/supabase/hadarni_schema.sql#L20-L29) + [migrate_add_notes.sql](file:///c:/Users/khali/Desktop/hadarny/supabase/migrate_add_notes.sql) | `student_code (TEXT)` | لا توجد FKs صادرة | **حساس** (`device_fingerprint`, بيانات الطالب) | `id UUID PK`, `instructor_id`, `UNIQUE(instructor_id, student_code)` |
| `public.course_enrollments` | [hadarni_schema.sql](file:///c:/Users/khali/Desktop/hadarny/supabase/hadarni_schema.sql#L32-L39) | `(course_id, student_code)` | `course_id -> courses(id) CASCADE`, `student_code -> students CASCADE` | ربط ملكية وملاحظات | `PK(course_id, student_id)` + Composite FKs (`RESTRICT`) + إسقاط `student_code` |
| `public.sessions` | [hadarni_schema.sql](file:///c:/Users/khali/Desktop/hadarny/supabase/hadarni_schema.sql#L42-L49) | `id (UUID)` | `course_id (nullable) -> courses(id) CASCADE` | **حرج** (يحوي `secret_key` قديماً) | `course_id/instructor_id NOT NULL`, تفريغ `secret_key`, `RESTRICT` |
| `public.attendance` | [hadarni_schema.sql](file:///c:/Users/khali/Desktop/hadarny/supabase/hadarni_schema.sql#L52-L60) | `id (UUID)` + `UNIQUE(session_id, student_code)` | `session_id -> sessions CASCADE`, `student_code -> students CASCADE` | **سجل تاريخي رسمي** + Realtime | `course_id/student_id/instructor_id NOT NULL`, `attendance_enrollment_fk` (`RESTRICT`), `VALIDATE CHECK` |
| `public.session_secrets` | [phase1](file:///c:/Users/khali/Desktop/hadarny/supabase/phase1_security_hardening.sql#L9-L13) | `session_id (UUID)` | `session_id -> sessions(id) CASCADE` | **سري للغاية** (`secret_key` TOTP) | إضافة `instructor_id` + Composite FK + عزل تام عن العملاء |
| `public.attendance_challenges` | [phase1](file:///c:/Users/khali/Desktop/hadarny/supabase/phase1_security_hardening.sql#L29-L37) | `id (UUID)` | `session_id -> sessions`, `student_code -> students` | تشغيلي أمني | `student_id`, `instructor_id` + تحقق تطابق قبل `NOT NULL` |
| `public.attendance_attempts` | [phase1](file:///c:/Users/khali/Desktop/hadarny/supabase/phase1_security_hardening.sql#L43-L51) | `(session_id, actor_key)` | `session_id -> sessions(id) CASCADE` | تشغيلي أمني (Rate/Lockout) | إضافة `instructor_id` + Composite FK |
| `public.rate_limits` | [phase1](file:///c:/Users/khali/Desktop/hadarny/supabase/phase1_security_hardening.sql#L57-L61) | `bucket_key (TEXT)` | لا توجد | تشغيلي أمني | معزول لـ `service_role` فقط |
| `public.platform_admins` & `platform_audit_logs` | غير موجودين في المخطط الحالي (جديدان في R6.1) | `user_id` / `id` | `auth.users` / `platform_admins` / `instructors` | **أعلى حساسية** (حوكمة المنصة) | تُنشأ معزولة كلياً عن `anon`/`authenticated` |
| `public.posts` | [step5_posts_schema.sql](file:///c:/Users/khali/Desktop/hadarny/supabase/step5_posts_schema.sql#L6-L48) | `id (UUID)` | لا توجد | غير مستخدم (0 مراجع بالتطبيق) | إغلاق غير مدمر (RLS + `REVOKE ALL`) دون حذف |

### ب) السياسات والدوال والـ Triggers الحالية vs R6.1
- **السياسات في [hadarni_schema.sql](file:///c:/Users/khali/Desktop/hadarny/supabase/hadarni_schema.sql#L73-L86) و[migrate_add_notes.sql](file:///c:/Users/khali/Desktop/hadarny/supabase/migrate_add_notes.sql#L6-L9):** تحتوي سياسات `USING (true)` و`WITH CHECK (true)` مفتوحة على `attendance`, `sessions`, `students` (و`students` و`course_enrollments` بلا RLS أصلاً في الأساسي). R6.1 تسقط كل سياسات `pg_policies` ديناميكياً في الخطوة `6`.
- **الدوال/الـ Triggers في `phase1` و`v01`:**
  - `check_and_increment_rate_limit`, `consume_attendance_challenge` *(كان معاملها `p_student_code TEXT` في `phase1`، وأصبح `p_student_id UUID` في R6.1!)*, `record_attendance_attempt_failure`, `set_students_updated_at`.
  - من `v01` (إن طُبقت): `handle_new_instructor_user()` *(كان يضبط `is_approved = FALSE`)*, `is_approved_instructor()`, `is_platform_admin()`, `enroll_course_students_atomic()`, `reset_student_fingerprint()`. R6.1 تستبدل `handle_new_instructor_user()` بحالة `'active'` وتسحب `EXECUTE` من دوال `v01` غير المستخدمة.

### ج) اعتماديات كود التطبيق المتأثرة بالترحيل (Critical App Coupling)
| الملف التطبيقي | الاعتماد الفعلي المرصود | أثر تنفيذ R6.1 عليه قبل تحديث التطبيق |
| :--- | :--- | :--- |
| [lib/auth.ts](file:///c:/Users/khali/Desktop/hadarny/lib/auth.ts#L36-L54) | يستعلم عن `is_approved, role` في `instructors` ويمنع غير المعتمد؛ ويستخدم `student_code` في `canInstructorReadStudent`. | **تعطل المصادقة** (`account_status` بدلاً من `is_approved`) + غياب `student_code` في `course_enrollments`. |
| [app/login/actions.ts](file:///c:/Users/khali/Desktop/hadarny/app/login/actions.ts#L26-L98) | يفحص `instructors.is_approved` في `loginAction` و`signupAction`. | **تعطل تسجيل الدخول/التسجيل** ما لم يُحدّث لقراءة `account_status = 'active'`. |
| [app/admin/attendance/actions.ts](file:///c:/Users/khali/Desktop/hadarny/app/admin/attendance/actions.ts#L97-L113) | يُدرج `sessions` و`session_secrets` دون تمرير `instructor_id`، ويقرأ `attendance` عبر `student_code`. | **فشل `NOT NULL` لـ `instructor_id`** وتعطل عرض الحضور اليدوي. |
| [app/admin/students/actions.ts](file:///c:/Users/khali/Desktop/hadarny/app/admin/students/actions.ts#L70-L108) | يحذف من `attendance` بـ `student_code`، ويُصفّر `device_fingerprint` بـ `UPDATE` مباشر، ويربط `course_enrollments` بـ `student_code`. | **ممنوع/يفشل** (سُحب `DELETE` على `attendance`، سُحب `UPDATE(device_fingerprint)`، وأُسقط `ce.student_code`). |
| [app/admin/analytics/page.tsx](file:///c:/Users/khali/Desktop/hadarny/app/admin/analytics/page.tsx#L27-L37) | يستعلم `course_enrollments.select("student_code")`. | **خطأ استعلام عمود غير موجود** (`student_code` أُسقط من `course_enrollments`). |
| [app/actions/attendance.ts](file:///c:/Users/khali/Desktop/hadarny/app/actions/attendance.ts#L25-L498) | يستعلم `students`/`course_enrollments`/`attendance`/`attendance_challenges` بـ `student_code` ويستدعي `consume_attendance_challenge` بتوقيع `p_student_code`. | **تعطل مسار الحضور الطلابي** حتى تحديثه لاستخدام `student_id` و`instructor_id`. |
| [tests/security/](file:///c:/Users/khali/Desktop/hadarny/tests/README.md) | مبني على نموذج `v01` (`is_approved = FALSE`, `enroll_course_students_atomic`). | غير متوافق مع Model A (`R6.1`)؛ يُحدّث بعد اعتماد الهجرة. |

---

## 3. تدقيق التوافق خطوةً بخطوة (Migration Compatibility Audit: R6.1 vs الواقع)

| خطوة R6.1 | ما تتوقعه R6.1 | ما يوجد في ملفات المستودع (والفجوة المحتملة في Staging) | التنفيذ الآمن؟ | بيانات مانعة محتملة | اعتماد على هجرة سابقة | خطر فقد/تغيير غير مقصود | الإجراء المطلوب قبل التنفيذ |
| :--- | :--- | :--- | :---: | :--- | :--- | :--- | :--- |
| **Step 0 (Pre-Flight)** | وجود الجداول الستة الأساسية + خلوها من تعارضات `MIGRATION_BLOCKED`. | أسماء الجداول مطابقة لـ `hadarni_schema.sql`. | نعم (تتوقف آلياً) | طلاب بلا تسجيل، `student_code` مشترك بين محاضرين، `status` شاذ، FK خارجية. | لا (تعتمد على الجداول الستة الأساسية). | **صفر** (قراءة وفحص وإيقاف فقط). | تشغيل `staging-preflight-readonly.sql` ومراجعة النتائج. |
| **Step 1 (`platform_admins` + `instructors`)** | تهيئة `platform_admins` و`account_status = 'active'` وTrigger التسجيل. | `instructors` لا يحوي `account_status`؛ قد يحوي `is_approved`/`role` إذا طُبقت `v01`. | نعم | عدم تطابق صفوف `instructors` مع `auth.users`. | قد توجد Trigger من `v01`؛ تُستبدل بـ `DROP TRIGGER IF EXISTS`. | سيفعّل حسابات جديدة بـ `active`؛ تطبيق TypeScript قديم يتعطل إذا بقي يطلب `is_approved`. | فحص `D2b/D2c` + تنسيق تحديث التطبيق لمرحلة 2. |
| **Step 2 (`courses`)** | إضافة `archived_at` + `UNIQUE(id, instructor_id)` + `RESTRICT`. | `instructor_id NOT NULL` موجود بـ `hadarni_schema.sql`. | نعم | مقرر بـ `instructor_id IS NULL`. | لا. | تحويل `NO ACTION` إلى `RESTRICT` يمنع حذف محاضر لديه مقررات. | فحص `D2a` و`A4`. |
| **Step 3 (`students` Model A)** | إضافة `id UUID` و`instructor_id NOT NULL` دون فرض `notes`. | `student_code` هو PK في الأساسي (وربما `id`/`notes` من `v01`/`migrate_add_notes`). | **مشروط بنجاح `D3`** | طالب بلا enrollment، أو مشترك عند أكثر من محاضر. | يعتمد على `course_enrollments` في إسناد `instructor_id`. | تحوّل الملكية من عالمي إلى مستقل لكل محاضر. | التأكد من `D3c = 0` و`D3d = 0`. |
| **Step 4a–4d (`enrollments`, `sessions`, `secrets`, `attendance`)** | نقل `student_id`, `instructor_id`, `course_id`, والتحقق 100% من `secret_key` قبل تفريغه. | `sessions.secret_key` في الأساسي؛ `session_secrets` في `phase1` فقط. | **مشروط بنجاح `D4–D6`** | اختلاف `sessions.secret_key` عن `session_secrets`؛ حضور دون تسجيل بالمقرر؛ `status` شاذ. | نقل `notes` يتم ديناميكياً فقط إن وُجد `students.notes`. | إزالة `secret_key` من `sessions` يكسر أي كود قديم يقرؤه من `sessions`. | فحص `D5c = 0`, `D6a = 0`, `D6c = 0`. |
| **Step 4e–4g (`challenges`, `attempts`, `rate_limits`)** | تغطية جميع حالات `attendance_challenges` والتحقق الصارم من تطابق `student_id`/`student_code`. | قد لا تكون الجداول موجودة أصلاً أو تكون من `phase1`. | **مشروط بنجاح `D7`** | `student_id` لا يطابق `student_code`، أو تحديات يتيمة/ملتبسة. | إن كانت من `phase1` تحوي `student_code`. | **لا يوجد حذف صامت**؛ يتوقف إن وُجد أي تعارض. | فحص `D7a–D7d`. |
| **Step 5 (Constraints & `DROP student_code`)** | إسقاط PKs/FKs وفهارس `student_code` العالمية + `VALIDATE CONSTRAINT` على `status`. | `hadarni_schema.sql` يحوي `PK(student_code)` و`PK(course_id, student_code)`. | **مشروط بنجاح `A4/A5/B5`** | Views/Triggers معتمدة على `student_code`، أو فهارس/قيود غير متوقعة. | إسقاط `student_code` من `ce` و`attendance` غير قابل للعكس تلقائياً في التطبيق القديم. | تغيير `consume_attendance_challenge` و`ce` يتطلب تحديث التطبيق. | التأكد من `B5` (0 اعتماديات) و`D6c = 0`. |
| **Step 6–9 (RLS, `attacl`, `posts`, RPCs)** | سحب كل الصلاحيات والأعمدة + إغلاق `posts` + تفعيل RLS + RPCs محصنة. | `step5_posts_schema.sql` قد يكون مطبقاً؛ سياسات `USING (true)` مفتوحة حالياً. | نعم | سياسات/صلاحيات مخصصة قد تُزال بسحب `attacl`. | استبدال سياسات `hadarni`/`phase1`/`v01`. | مستخدمو `anon`/`authenticated` يفقدون `DELETE` على `attendance`/`sessions` والوصول لـ `posts`. | مراجعة `B1–B4` و`C1–C2` قبل وبعد التنفيذ. |

---

## 4. جاهزية النسخ الاحتياطي والاستعادة (Backup & Recovery Readiness Checklist)

> **تنبيه:** لم يتم تنفيذ أي Backup فعلياً، ولا يُعد مجرد وجود ملف `pg_dump` دليلاً على إمكانية استعادته دون تجربة استعادة عملية.

1. **ما يجب نسخه احتياطياً قبل لمس Staging:**
   - **قاعدة البيانات كاملة:** Schema + Data لكل من `public` و`auth` (`auth.users`, `auth.identities`) بصيغة `pg_dump --format=custom` بالإضافة إلى Snapshot / PITR Checkpoint على مستوى مشروع Supabase.
   - **بيانات الإعدادات والمنظومة (خارج PostgreSQL):** متغيرات البيئة (`.env` / Supabase Secrets: `SUPABASE_URL`, `ANON_KEY`, `SERVICE_ROLE_KEY`, `JWT_SECRET`, `TOTP/HMAC secrets`)، إعدادات Supabase Auth/GoTrue (Email confirmation, Redirect URLs)، وقائمة المطبّق من Realtime/Extensions.
2. **ما لا يضمنه SQL Dump وحده:**
   - استعادة `auth.users` مع تطابق `JWT_SECRET` وإعدادات GoTrue والمصادقة.
   - الاستمرارية الزمنية عبر PITR (`WAL`) إذا احتاج التراجع نقطة زمنية دقيقة قبل لحظة التنفيذ.
   - صلاحيات مستوى السحابة/المشروع وإعدادات Edge Functions / Storage خارج `pg_dump -n public`.
3. **شروط الحفظ المستقل واختبار الاستعادة قبل التنفيذ:**
   - حفظ نسخة `dump` مشفرة + مخرجات Pre-Flight في موقع مستقل عن قاعدة Staging المستهدفة، مع التحقق من وجود `Snapshot`/`Backup` مأخوذ في نفس اليوم.
   - **اختبار استعادة فعلي (Restore Verification):** استعادة الـ `dump` إلى قاعدة مؤقتة معزولة (أو التحقق من صحة `pg_restore --list` + استرجاع فعلي في Staging Clone) والتأكد من تطابق أعداد الصفوف في `instructors`, `courses`, `students`, `course_enrollments`, `sessions`, `attendance`, `auth.users` قبل اعتبار النسخة الاحتياطية صالحة.
