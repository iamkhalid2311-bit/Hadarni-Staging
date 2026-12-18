# المرحلة الأولى (Revision 6.1): المراجعة الأمنية النهائية وجاهزية الترحيل (Model A — Multi-Tenant SaaS)

> **حالة المراجعة:** **REVISION 6.1 — STATIC REVIEW READY FOR STAGING (غير منفذة، غير مختبرة على DB حية، وليست جاهزة للإنتاج بعد)**
> **قيود التنفيذ:** لم يتم تنفيذ أي Migration، ولم يتم الاتصال بقاعدة بيانات خارجية، ولم يتم تعديل كود التطبيق (`TypeScript` / `UI`).

---

## 1. سجل التعديلات — Revision 6.1 (تعديلات مستهدفة مقابل Revision 6)

1. **التحقق الصارم من تطابق `student_id` مع `student_code` في `public.attendance_challenges` (`Step 0h` و`Step 4e`):**
   - إزالة استخدام `COALESCE(ac.student_id, s.id)` الذي كان يحافظ على `student_id` موجود دون فحص تطابقه مع `ac.student_code`.
   - عند وجود العمودين معاً (`student_code` و`student_id`): يتحقق [Step 0h](file:///c:/Users/khali/Desktop/hadarny/supabase/migrations/phase-1-database-security-proposal.sql#L205-L534) و[Step 4e](file:///c:/Users/khali/Desktop/hadarny/supabase/migrations/phase-1-database-security-proposal.sql#L1115-L1291) من أن كل `ac.student_id` غير فارغ يشير إلى سجل في `public.students` له `students.student_code = ac.student_code` ويطابق محاضر الجلسة والتسجيل في `course_enrollments`، ويوقف الهجرة فوراً بـ `MIGRATION_BLOCKED` عند أي تعارض دون تعديل أو حذف السجل.
   - قصر الإسناد التلقائي على الصفوف ذات `ac.student_id IS NULL` فقط بعد إثبات وجود تطابق واحد حتمي (1-to-1)، مع فحص نهائي للتطابق قبل `NOT NULL` وقبل إسقاط `student_code` في الخطوة `5`.
2. **إعادة تنظيم اختبار `T16` (`public.posts`) بفصل تبديل الأدوار خارج `DO`:**
   - استبدال `SET LOCAL ROLE` / `RESET ROLE` داخل كتلة `DO` بمقطعين صريحين مستقلين: مقطع `SET LOCAL ROLE anon` ... `RESET ROLE` ومقطع `SET LOCAL ROLE authenticated` ... `RESET ROLE`، مع التخطي الآمن عند غياب `public.posts` دون إخفاء أخطاء أخرى.
   - لم تتغير أي من الاختبارات `T1`–`T15` أو `T17`.

*(تحتفظ Revision 6.1 بكامل إصلاحات Revisions 4–6 دون أي تغيير على Model A أو التسجيل الذاتي المفتوح بحالة `active`.)*

---

## 2. مقارنة المخططات: `Current Schema` vs `Revision 6` vs `Revision 6.1`

> **مصدر المخطط الحالي:** مستخرج من [hadarni_schema.sql](file:///c:/Users/khali/Desktop/hadarny/supabase/hadarni_schema.sql) و[migrate_add_notes.sql](file:///c:/Users/khali/Desktop/hadarny/supabase/migrate_add_notes.sql) و[step5_posts_schema.sql](file:///c:/Users/khali/Desktop/hadarny/supabase/step5_posts_schema.sql). *تنبيه: لم يتوفر اتصال بقاعدة بيانات حية للتحقق من الفروق اليدوية المحتملة في الإنتاج.*

| الكيان / الجدول | `Current Schema` (الأساسي الفعلي) | `Revision 6 Schema` | `Revision 6.1 Target Schema` |
| :--- | :--- | :--- | :--- |
| `instructors` | `id UUID PK -> auth.users`, `name`, `created_at`. RLS مفعّل بلا سياسات. | `account_status`, `suspended_*`. `UPDATE(name)` فقط + Trigger. | نفس Rev 3 + تقييد الجرد على قيود `check` القديمة. |
| `platform_admins` & `platform_audit_logs` | غير موجودين. | معزولان + `is_active`, `created_by`, `revoked_at` + audit log. | نفس Rev 3 + توثيق دقيق للحد الأمني (`service_role` + Backend `getUser()`). |
| `courses` | `id PK`, `instructor_id NOT NULL -> instructors (NO ACTION)`. | `archived_at` + `ON DELETE RESTRICT` + `UNIQUE(id, instructor_id)`. | إزالة FKs القديمة ديناميكياً عبر `pg_constraint` قبل إعادة الربط بـ `RESTRICT`. |
| `students` | `student_code TEXT PK`، `device_fingerprint`, `is_active`, (`notes` في `migrate_add_notes.sql`). | كانت تضيف `notes` قسراً وتعتمد على `REVOKE ALL ON TABLE`. | إزالة كل `attacl` ديناميكياً + `REVOKE ALL(device_fingerprint)` + عدم إضافة `notes` قسراً (`SELECT` فقط إن وُجد). |
| `course_enrollments` | `PK(course_id, student_code)`, `ON DELETE CASCADE`. **بلا RLS**. | `PK(course_id, student_id)`, `ON DELETE RESTRICT`. | إضافة `UNIQUE(course_id, student_id, instructor_id)` + نقل ديناميكي آمن لـ `students.notes` عند وجوده فقط. |
| `sessions` | `id PK`, `course_id (nullable!)`, `secret_key NOT NULL`. | `UNIQUE(id, instructor_id)`, سحب `secret_key`, منع `DELETE`. | إضافة `UNIQUE(id, course_id, instructor_id)` + `REVOKE ALL(secret_key)` صريحاً وإزالة القيود القديمة عبر `pg_constraint`. |
| `session_secrets` | غير موجود (`secret_key` داخل `sessions`). | `(session_id PK, instructor_id, secret_key)` بـ `CASCADE`. | نفس Rev 3 + إزالة قيود قديمة ديناميكياً والتحقق التام قبل تفريغ `secret_key`. |
| `attendance` | `id PK`, `session_id (nullable!)`, `student_code (nullable!)`. | `ON DELETE RESTRICT` لكن لم تشترط تسجيل الطالب في مقرر الجلسة. | إضافة `course_id NOT NULL` + `attendance_enrollment_fk` (`RESTRICT`) + Trigger مزامنة + `WITH CHECK` يشترط `course_enrollments`. |
| `attendance_challenges` | غير موجود (في مسودة `phase1` فقط بـ `student_code` دون `instructor_id`). | `COALESCE(ac.student_id, s.id)` لم يمنع تضارب `student_id` قديم مع `student_code`. | تحقق صارم من تطابق `ac.student_id` مع `students.student_code` (إيقاف فوري عند التعارض) + فحص نهائي قبل `NOT NULL` وإسقاط `student_code`. |
| `attendance_attempts` | غير موجود (في مسودة `phase1` فقط). | إصلاح `record_attendance_attempt_failure` + Composite FK. | نفس Rev 3 + إسقاط FKs القديمة عبر `pg_constraint`. |
| `rate_limits` | غير موجود (في مسودة `phase1` فقط). | `(bucket_key PK, request_count, window_start)`. | نفس Rev 3. |
| `posts` | موجود في `step5_posts_schema.sql` بسياسات مفتوحة لـ `anon/authenticated`. | موثق فقط دون حماية في SQL. | **إغلاق غير مدمر (Lockdown):** تفعيل RLS، إسقاط كل السياسات المفتوحة، وسحب الصلاحيات عن العملاء دون حذف الجدول. |

---

## 3. نتائج مراجعة الملاحظات الست من تدقيق Revision 3

| الملاحظة | الخطر في Revision 3 | المعالجة الحتمية في Revision 4 |
| :--- | :--- | :--- |
| **1. صلاحيات الأعمدة القديمة** | الاعتماد على `REVOKE ALL ON TABLE` دون استهداف `pg_attribute.attacl` المستقلة. | مسح ديناميكي لـ `attacl` وسحب صريح لـ `students.device_fingerprint` و`sessions.secret_key` مع فحص `information_schema.column_privileges`. |
| **2. هوية المستدعي في `platform_set_instructor_status`** | وصف التصميم كان يوحي بـ "تحقق مزدوج مستقل" رغم أن `auth.uid()` غير موثوق/غائب تحت `service_role`. | توثيق الحد الأمني بصدق: التحقق من JWT عبر `getUser()` إلزامي في Backend؛ وPostgreSQL يرفض `anon/authenticated` ويفحص `platform_admins` ويسجل في `platform_audit_logs`. |
| **3. اشتراط التسجيل في نفس المقرر للحضور** | `attendance_insert_own` و`0f` وفحوص FK كانت تسمح بحضور طالب لمحاضر في جلسة مقرر آخر لنفس المحاضر. | ربط `attendance -> course_enrollments` بـ `attendance_enrollment_fk` + Trigger + سياسة `attendance_insert_own` + فحص `0f`/`0h` لنفس `course_id`. |
| **4. التعامل مع `students.notes`** | Rev 3 أضاف `students.notes` قسراً ثم قرأه دون فحص ديناميكي. | إزالة `ADD COLUMN notes` عن `students` واستخدام `EXECUTE` ديناميكي فقط عند ثبوت وجود `students.notes` في `information_schema.columns`. |
| **5. جدول `public.posts` المفتوح** | بقي خارج الحماية بسياسات `WITH CHECK (true)` لـ `authenticated`. | جرد الكود أثبت **0 استخدامات**؛ تم إغلاقه في SQL بتفعيل RLS وسحب الصلاحيات دون `DROP TABLE` لحين قرار المالك. |
| **6. أسماء القيود القديمة المفترضة** | `DROP CONSTRAINT IF EXISTS <guessed_name>` قد يفشل إذا اختلفت الأسماء في الإنتاج. | فحص `pg_constraint` و`pg_depend` و`pg_index` لإسقاط القيود الأساسية والأجنبية والفريدة المستهدفة ديناميكياً وتوثيق جدول الاستبدال. |

---

## 4. جرد الدوال والصلاحيات (PostgreSQL Catalogs)

### أ) استعلام الجرد المرجعي لتنفيذه على Staging قبل وبعد الترحيل
```sql
SELECT
  n.nspname AS schema_name,
  p.proname AS function_name,
  pg_get_function_identity_arguments(p.oid) AS args,
  l.lanname AS language,
  pg_get_userbyid(p.proowner) AS owner_role,
  p.prosecdef AS is_security_definer,
  p.proconfig AS function_config,
  has_function_privilege('public', p.oid, 'EXECUTE') AS exec_public,
  has_function_privilege('anon', p.oid, 'EXECUTE') AS exec_anon,
  has_function_privilege('authenticated', p.oid, 'EXECUTE') AS exec_authenticated,
  has_function_privilege('service_role', p.oid, 'EXECUTE') AS exec_service_role
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
JOIN pg_language l ON l.oid = p.prolang
WHERE n.nspname = 'public'
ORDER BY p.proname;
```

### ب) جدول جرد كل دالة في مخططات المشروع
| الدالة | المصدر | النوع | `search_path` المطلوب | الصلاحيات الحالية المتوقعة | الصلاحيات المطلوبة (Rev 3) | السبب |
| :--- | :--- | :--- | :---: | :--- | :--- | :--- |
| `public.is_active_instructor()` | Rev 2/3 | `SECURITY DEFINER` (`sql`) | `''` | متاحة للـ `authenticated` | `REVOKE PUBLIC, anon`; `GRANT authenticated` | تُستدعى داخل سياسات RLS لفحص `account_status = 'active'` دون كشف الجدول. |
| `public.handle_new_instructor_user()` | Rev 2/3 | `SECURITY DEFINER` Trigger | `''` | مسحوبة من العملاء | `REVOKE PUBLIC, anon, authenticated` | تُنفذ تلقائياً من Trigger على `auth.users` لإنشاء صف `active`؛ لا تُستدعى عبر RPC. |
| `public.platform_set_instructor_status(...)` | Rev 2/3 | `SECURITY DEFINER` RPC | `''` | `service_role` | `REVOKE PUBLIC, anon, authenticated`; `GRANT service_role` | تعليق/تفعيل المحاضر؛ محصورة في Backend موثق يتحقق من `platform_admins`. |
| `public.instructor_reset_student_fingerprint(uuid)` | **جديد Rev 3** | `SECURITY DEFINER` RPC | `''` | غير موجودة | `REVOKE PUBLIC, anon`; `GRANT authenticated` | تضبط `device_fingerprint = NULL` فقط للطالب المملوك لـ `auth.uid()` النشط. |
| `public.set_students_updated_at()` | `phase1` / Rev 4 | `SECURITY INVOKER` Trigger | `''` | غير مسحوبة في `phase1` | `REVOKE PUBLIC, anon, authenticated` | دالة Trigger لا تحتاج صلاحية `EXECUTE` للعملاء عبر RPC. |
| `public.sync_attendance_course_and_instructor()` | **جديد Rev 4** | `SECURITY INVOKER` Trigger | `''` | غير موجودة | `REVOKE PUBLIC, anon, authenticated` | تضبط/تتحقق من `attendance.course_id` و`instructor_id` مع `sessions`. |
| `public.check_and_increment_rate_limit(...)` | `phase1` / Rev 2/3 | `SECURITY DEFINER` RPC | `''` | `service_role` | `REVOKE PUBLIC, anon, authenticated`; `GRANT service_role` | عداد Rate Limit خادمي لمنع التلاعب بالحصص من العملاء. |
| `public.consume_attendance_challenge(...)` | `phase1` / Rev 2/3 | `SECURITY DEFINER` RPC | `''` | `service_role` | `REVOKE PUBLIC, anon, authenticated`; `GRANT service_role` | استهلاك ذري أحادي الاستخدام لتحديات OTP على الخادم. |
| `public.record_attendance_attempt_failure(...)` | `phase1` / **محدّثة Rev 3** | `SECURITY DEFINER` RPC | `''` | `service_role` (كانت معطلة بـ Rev 2) | `REVOKE PUBLIC, anon, authenticated`; `GRANT service_role` | تسجيل محاولات الفشل الخادمي مع ربط `instructor_id` من `sessions`. |
| `is_approved_instructor()`, `is_platform_admin()`, `enroll_course_students_atomic()`, `reset_student_fingerprint()` | مسودات `v01` السابقة (إن وُجدت) | `SECURITY DEFINER` | — | قد تكون لـ `authenticated` إن طُبقت `v01` | `REVOKE ALL FROM PUBLIC, anon, authenticated` | إغلاق أي دوال قديمة غير مستخدمة من نموذج الطالب العالمي منعاً لاستغلالها. |

---

## 5. حوكمة وفصل مالك المنصة (`platform_admins`)

1. **آلية إنشاء أول Platform Owner:** تُنفذ يدوياً مرة واحدة عبر SQL Editor بصلاحيات مالك قاعدة البيانات بعد تسجيل المستخدم في `auth.users`:
   ```sql
   INSERT INTO public.platform_admins (user_id, is_active, created_by)
   VALUES ('<OWNER_AUTH_USER_UUID>', TRUE, '<OWNER_AUTH_USER_UUID>');
   ```
   *(ملاحظة: لا توجد أي واجهة `/signup` أو RPC تتيح لمستخدم عادي إضافة نفسه إلى `platform_admins`.)*
2. **إضافة مالك آخر أو إلغاء صلاحياته:** تتم عبر SQL محكوم أو Endpoint خادمي موثق يستخدم `SUPABASE_SERVICE_ROLE_KEY` (بعد التحقق من أن المتصل الحالي هو `platform_admin` نشط)، مع ضبط `revoked_at = NOW(), is_active = FALSE` عند الإلغاء.
3. **تنفيذ التعليق من التطبيق (الحد الأمني الموثق — Trust Boundary):**
   - **قيد جوهري في PostgreSQL/Supabase:** دالة `platform_set_instructor_status(...)` مُحصّنة بـ `REVOKE ALL FROM PUBLIC, anon, authenticated` ومتاحة لـ `service_role` فقط؛ وبما أن `service_role` يتجاوز JWT (`auth.uid()` يكون `NULL`)، **فإن الدالة وحدها لا تثبت هوية المستدعي البشرية إذا استُدعيت من كود خادمي غير مصرح له يملك `SUPABASE_SERVICE_ROLE_KEY`** (رغم رفضها لأي استدعاء من `anon`/`authenticated` وتحققها من صلاحية صف `p_admin_user_id` في `platform_admins` وكتابة سجل `platform_audit_logs`).
   - **الإلزام التطبيقي الصارم:** يجب ألا تُستدعى هذه الدالة إلا من مسار مالك منصة مخصص وموثق في Next.js (أو Edge Function) يقوم بالآتي بالترتيب:
     1. التحقق من هوية المتصل عبر `supabase.auth.getUser()` (JWT حقيقي، وليس `getSession()`).
     2. التحقق باستخدام `service_role` من وجود `user.id` في `public.platform_admins` (`is_active = TRUE AND revoked_at IS NULL`).
     3. استدعاء `admin.rpc("platform_set_instructor_status", { p_admin_user_id: user.id, p_instructor_id, p_status, p_reason })`.
   - يُمنع منعاً باتاً إتاحة استدعاء هذه الدالة في أي Server Action خاص بالمحاضرين أو الطلاب، ولا يُضمَّن `SUPABASE_SERVICE_ROLE_KEY` في أي كود متصفح.

---

## 6. جرد الصلاحيات الفعلية (Tables, Columns, Sequences, Roles, Realtime)

### أ) جدول الصلاحيات ومصفوفة العزل (12 جدولاً + `posts`)

| الجدول | `PUBLIC` | `anon` | `authenticated` (Table/Column Grants) | `RLS` (`authenticated`) | `service_role` | العزل والوصول |
| :--- | :---: | :---: | :--- | :--- | :--- | :--- |
| `platform_admins` | ❌ | ❌ | ❌ (ممنوع كلياً) | مفعّل (0 سياسات) | كامل (خادمي فقط) | معزول كلياً عن العملاء والمحاضرين. |
| `platform_audit_logs` | ❌ | ❌ | ❌ (ممنوع كلياً) | مفعّل (0 سياسات) | كامل (خادمي فقط) | سجل تدقيق غير قابل للتعديل من العملاء. |
| `instructors` | ❌ | ❌ | `SELECT(id,name,account_status,suspended_at,suspended_reason,created_at)`, `UPDATE(name)` | `S`: `auth.uid()=id` / `U`: `active` فقط | كامل | المحاضر لا يرى غيره ولا يعدّل `account_status`. |
| `courses` | ❌ | ❌ | `SELECT`, `INSERT(id,instructor_id,title,code)`, `UPDATE(title,code,archived_at)`, `DELETE` | `is_active_instructor() AND auth.uid()=instructor_id` | كامل | المعاملات مقيدة بـ `RESTRICT` إذا وُجدت جلسات. |
| `students` | ❌ | ❌ | `SELECT`, `INSERT`, `UPDATE(student_code,name,academic_year,is_active)` (+ `SELECT(notes)` فقط إن وُجد عمود `notes` القديم) | `is_active_instructor() AND auth.uid()=instructor_id` | كامل | سحب `attacl` القديمة؛ `device_fingerprint` لا يُعدل مباشرة؛ `course_enrollments.notes` المرجع الوحيد للكتابة. |
| `course_enrollments` | ❌ | ❌ | `SELECT`, `INSERT`, `UPDATE(serial_number,section_group,notes)`, `DELETE` | `is_active_instructor() AND auth.uid()=instructor_id` + `EXISTS` | كامل | يحمل `UNIQUE(course_id, student_id, instructor_id)` لفرض قيد الحضور. |
| `sessions` | ❌ | ❌ | `SELECT/INSERT(id,course_id,instructor_id,is_active,opened_at,closed_at)`, `UPDATE(is_active,closed_at)` | `is_active_instructor() AND auth.uid()=instructor_id` + `EXISTS` | كامل | **`secret_key` مسحوب كلياً (`REVOKE ALL(secret_key)` + `attacl`)** + منع `DELETE`. |
| `session_secrets` | ❌ | ❌ | ❌ (ممنوع كلياً) | مفعّل (0 سياسات) | كامل (خادمي فقط) | لا يُقرأ من العميل مطلقاً. |
| `attendance` | ❌ | ❌ | `SELECT` (+`course_id`), `INSERT` (+`course_id` اختياري يملؤه Trigger), `UPDATE(status,notes)` | `is_active_instructor() AND auth.uid()=instructor_id` + `EXISTS(sessions JOIN course_enrollments)` | كامل | **`attendance_enrollment_fk` يمنع الحضور دون تسجيل بالمقرر حتى مع `service_role`** + منع `DELETE`. |
| `attendance_challenges` | ❌ | ❌ | ❌ (ممنوع كلياً) | مفعّل (0 سياسات) | كامل (خادمي فقط) | يُستهلك ذرياً عبر RPC خادمي فقط. |
| `attendance_attempts` | ❌ | ❌ | ❌ (ممنوع كلياً) | مفعّل (0 سياسات) | كامل (خادمي فقط) | محصّن بـ Composite FK إلى `sessions(id, instructor_id)`. |
| `rate_limits` | ❌ | ❌ | ❌ (ممنوع كلياً) | مفعّل (0 سياسات) | كامل (خادمي فقط) | يُحدث عبر `check_and_increment_rate_limit` فقط. |
| `posts` (قديم غير مستخدم) | ❌ | ❌ | ❌ (ممنوع كلياً؛ سُحب بعد ثبوت 0 استخدامات) | مفعّل (0 سياسات) | كامل | محجوب كلياً عن العملاء دون حذف الجدول لحين قرار المالك بإزالته. |

### ب) `Sequences` و`Realtime` و`service_role`
- **Sequences:** جميع الجداول تستخدم `UUID` (`gen_random_uuid()`) ولا تنشئ `SERIAL`/`IDENTITY`؛ ومع ذلك يجب التحقق في Staging عبر: `SELECT sequencename FROM pg_sequences WHERE schemaname = 'public';` للتأكد من عدم وجود Sequences مكشوفة.
- **Column Privileges (`pg_attribute.attacl` & `information_schema.column_privileges`):** تم سحب جميع صلاحيات الأعمدة السابقة عن `PUBLIC, anon, authenticated` قبل المنح الانتقائي، ولا تبقى أي صلاحيات تعديل لـ `device_fingerprint` أو قراءة/كتابة لـ `secret_key`.
- **Supabase Realtime:** منشور على `public.attendance` فقط ([hadarni_schema.sql](file:///c:/Users/khali/Desktop/hadarny/supabase/hadarni_schema.sql#L63)). بفضل RLS (`attendance_select_own`) لا يستلم المحاضر إلا إشعارات `attendance` الخاصة بـ `auth.uid()` النشط؛ ولا يحتوي `attendance` على أي أسرار.
- **`service_role`:** يتجاوز RLS بطبيعته في Supabase؛ لذا لا يجوز استخدامه إلا داخل Server Actions / Backend موثق بعد التحقق من الجلسة أو التوقيع، ولا يُسمح بتمرير استعلامات غير مفلترة عبره — بينما تظل قيود مثل `attendance_enrollment_fk` (`ON DELETE RESTRICT`) مفروضةً في محرك PostgreSQL حتى على `service_role`.

---

## 7. مراجعة `ON DELETE` والاحتفاظ بالبيانات وRollback

### أ) تأثير الحذف وسياسة الاحتفاظ (Data Retention Matrix)
| العملية | القيد في Revision 5 | الأثر الفعلي |
| :--- | :---: | :--- |
| حذف محاضر (`instructors`) | `ON DELETE RESTRICT` من `courses` و`students` | **يُرفض** ما دام للمحاضر أي مقرر أو طالب؛ يحمي السجلات الأكاديمية من المسح الجماعي. |
| حذف مقرر (`courses`) | `ON DELETE RESTRICT` من `sessions` و`course_enrollments` | **يُرفض** إن كانت للمقرر جلسات أو تسجيلات؛ البديل المعتمد هو الأرشفة (`archived_at = NOW()`). |
| حذف طالب (`students`) | `ON DELETE RESTRICT` من `attendance` و`course_enrollments` | **يُرفض** إن كان للطالب أي حضور مسجل؛ البديل تعطيله (`is_active = FALSE`). |
| حذف جلسة (`sessions`) | `ON DELETE RESTRICT` من `attendance` + سحب `DELETE` | لا يمكن حذف جلسة لها سجل حضور؛ بينما تُحذف `session_secrets`, `attendance_challenges`, `attendance_attempts` بـ `CASCADE` فقط للجلسات الفارغة. |

### ب) خطة Rollback الواقعية
1. **الخيار الأساسي للإنتاج/Staging:** **Snapshot / PITR** المأخوذ قبل الترحيل مباشرة.
2. **ما يمكن التراجع عنه تلقائياً عبر SQL:**
   - فشل أي فحص داخل `BEGIN; ... COMMIT;` يُرجع قاعدة البيانات 100% تلقائياً دون أي أثر جزئي.
3. **ما يتطلب إعادة بناء أو يتعذر عكسه يدوياً بعد التشغيل الفعلي:**
   - إذا تم تشغيل النظام وأدخل محاضران **نفس `student_code`**، **لا يمكن** إعادة `students(student_code)` كمفتاح أساسي عالمي دون معالجة الأكواد المتكررة يدوياً أو استعادة Snapshot (وهذا يفقد البيانات بعد وقت Snapshot).
   - إعادة `student_code` إلى `course_enrollments` و`attendance` قبل ذلك ممكنة عبر `JOIN public.students` على `student_id`.
   - استعادة الصلاحيات والسياسات القديمة تتطلب الرجوع لمخرجات استعلامات الجرد المأخوذة قبل الترحيل مباشرة.

---

## 8. استعلامات الجرد المسبق واختبارات Staging الإلزامية

### أ) استعلامات الجرد المسبق (Read-Only Pre-Flight Inspection قبل التنفيذ)
> يجب تشغيل هذه الاستعلامات على قاعدة Staging / الإنتاج كـ Read-Only وحفظ مخرجاتها قبل أخذ الموافقة أو تنفيذ الترحيل:

```sql
-- 1. السياسات الحالية على جداول المشروع
SELECT schemaname, tablename, policyname, permissive, roles, cmd, qual, with_check
FROM pg_policies
WHERE schemaname = 'public'
ORDER BY tablename, policyname;

-- 2. جميع القيود والمفاتيح الأجنبية الحالية (للكشف عن أي قيود غير متوقعة قبل الاستبدال)
SELECT conrelid::regclass AS table_name, conname, contype, pg_get_constraintdef(oid) AS def
FROM pg_constraint
WHERE connamespace = 'public'::regnamespace
ORDER BY table_name, contype, conname;

-- 3. صلاحيات الأعمدة الحالية (attacl) والفهارس والـ Sequences
SELECT c.relname AS table_name, a.attname AS column_name, a.attacl
FROM pg_attribute a
JOIN pg_class c ON c.oid = a.attrelid
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND a.attnum > 0 AND NOT a.attisdropped AND a.attacl IS NOT NULL
ORDER BY c.relname, a.attname;

SELECT tablename, indexname, indexdef FROM pg_indexes WHERE schemaname = 'public' ORDER BY tablename, indexname;
SELECT sequencename FROM pg_sequences WHERE schemaname = 'public';

-- 4. فحص أولي لتعارضات البيانات المتوقعة قبل تطبيق الهجرة (بما فيها حضور دون تسجيل في مقرر الجلسة)
SELECT COUNT(*) AS orphan_courses FROM public.courses c
WHERE c.instructor_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.instructors i WHERE i.id = c.instructor_id);

SELECT ce.student_code, COUNT(DISTINCT c.instructor_id) AS instructor_count
FROM public.course_enrollments ce
JOIN public.courses c ON c.id = ce.course_id
GROUP BY ce.student_code
HAVING COUNT(DISTINCT c.instructor_id) > 1;

SELECT COUNT(*) AS attendance_without_course_enrollment
FROM public.attendance a
LEFT JOIN public.sessions s ON s.id = a.session_id
WHERE a.session_id IS NULL OR a.student_code IS NULL OR s.id IS NULL
   OR NOT EXISTS (
     SELECT 1 FROM public.course_enrollments ce
     WHERE ce.course_id = s.course_id AND ce.student_code = a.student_code
   );

-- 5. فحص القيم غير المتوافقة في attendance.status والقيود العالمية على students.student_code
SELECT COALESCE(status, '<NULL>') AS status_value, COUNT(*) AS row_count
FROM public.attendance
WHERE status IS NULL OR status NOT IN ('present', 'manual', 'absent')
GROUP BY 1;

SELECT conname, pg_get_constraintdef(oid) AS def
FROM pg_constraint
WHERE conrelid = 'public.students'::regclass AND contype IN ('p', 'u');
```

#### آلية معالجة مخالفات `attendance.status` وتوقيت `VALIDATE CONSTRAINT`
1. إذا أعاد الاستعلام رقم (5) أعلاه أو الخطوة `0f-2` أي صفوف غير متوافقة (`NULL` أو قيمة خارج `'present', 'manual', 'absent'`)، تتوقف الهجرة فوراً برسالة `MIGRATION_BLOCKED` دون أي تعديل صامت للبيانات التاريخية.
2. يُراجع المالك القيم غير المتوافقة يدوياً (مثلاً توحيد حالة الأحرف أو استبدال القيم الشاذة بعد التدقيق)، ثم يُعاد تشغيل الهجرة.
3. فور خلو `public.attendance` من المخالفات في `0f-2`، يُنشأ `attendance_status_check` في الخطوة `5` مع `CHECK (status IS NOT NULL AND status IN ('present', 'manual', 'absent')) NOT VALID` ويُنفّذ بعدها مباشرةً `ALTER TABLE public.attendance VALIDATE CONSTRAINT attendance_status_check;` ليصبح `convalidated = TRUE` قبل إغلاق المعاملة (`COMMIT`).

#### خريطة القيود التي تُزال أو تُستبدل مقابل التي تبقى (يجب مطابقتها مع مخرجات الجرد أعلاه)
| الجدول | القيود التي تُستبدل ديناميكياً عبر `pg_constraint` | القيود النهائية المعتمدة في Revision 5 |
| :--- | :--- | :--- |
| `courses` | أي FK سابق على `instructors` | `courses_instructor_fk` (`RESTRICT`)، `courses_id_instructor_uk` |
| `students` | أي PK سابق (`contype = 'p'`) + أي FK سابق + أي `UNIQUE`/فهرس فريد عالمي على `student_code` وحده (`5b-2`, `5b-3`) | `students_pkey (id)`، `students_instructor_fk` (`RESTRICT`)، `students_instructor_code_uk (instructor_id, student_code)`، `students_id_instructor_uk` |
| `course_enrollments` | أي PK/FKs سابقة + أي `UNIQUE`/فهارس على `student_code` | `course_enrollments_pkey (course_id, student_id)`، `enrollments_course_student_instructor_uk`، `course_enrollments_course_instructor_fk` (`RESTRICT`)، `course_enrollments_student_instructor_fk` (`RESTRICT`) |
| `sessions` | أي FK سابق على `courses` | `sessions_course_instructor_fk` (`RESTRICT`)، `sessions_id_instructor_uk`، `sessions_id_course_instructor_uk` |
| `attendance` | أي FK سابق + `UNIQUE`/فهارس على `student_code` + `CHECK` قديم على `status` | `attendance_session_course_instructor_fk` (`RESTRICT`)، `attendance_enrollment_fk` (`RESTRICT`)، `attendance_student_instructor_fk` (`RESTRICT`)، `attendance_session_student_uk`، `attendance_status_check` (مُتحقَّق بـ `VALIDATE CONSTRAINT`) |
| `session_secrets`, `attendance_challenges`, `attendance_attempts` | أي FKs سابقة + قيود `student_code` | Composite FKs بـ `CASCADE` على `sessions`/`students` كونها بيانات تشغيلية مؤقتة |

### ب) نصوص اختبارات Staging الإلزامية — 17 اختباراً (`T1` – `T17` — غير منفذة)

> **حالة التنفيذ:** **Not Run** — **لم يتم تشغيل أي اختبار فعلياً** لعدم توفر اتصال PostgreSQL/Supabase في بيئة الإعداد الحالية. تُنفذ على بيئة Staging فقط داخل `BEGIN; ... ROLLBACK;` بعد تطبيق الهجرة، وتُصفَّر فيها Claims الـ JWT صراحةً بين كل تبديل للأدوار (`anon` / `authenticated` / `service_role`).
> *(ملاحظة: إذا احتوى جدول `auth.users` في Staging على أعمدة إضافية إلزامية بدون قيمة افتراضية في إصدار GoTrue المستخدم، أضفها في جملة `INSERT INTO auth.users` أدناه دون المساس بمنطق الاختبارات.)*

```sql
BEGIN;

-- 1) إعداد مستخدمين مستقلين في auth.users (يُفعّل Trigger إنشاء instructors بحالة active)
INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
VALUES
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'authenticated', 'authenticated', 'inst_a@staging.local', '{"name":"Dr A"}'::jsonb),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'authenticated', 'authenticated', 'inst_b@staging.local', '{"name":"Dr B"}'::jsonb),
  ('cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'authenticated', 'authenticated', 'owner@staging.local', '{"name":"Platform Owner"}'::jsonb)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.platform_admins (user_id, is_active, created_by)
VALUES ('cccccccc-cccc-4ccc-8ccc-cccccccccccc', TRUE, 'cccccccc-cccc-4ccc-8ccc-cccccccccccc')
ON CONFLICT (user_id) DO NOTHING;

-- بيانات A و B (إنشاء مقررات وطلاب وجلسة وأسرار)
INSERT INTO public.courses (id, instructor_id, title) VALUES
  ('10000000-0000-4000-8000-000000000001', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Course A'),
  ('10000000-0000-4000-8000-000000000002', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'Course B');

INSERT INTO public.students (id, instructor_id, student_code, name) VALUES
  ('20000000-0000-4000-8000-000000000001', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '2025001', 'Student A'),
  ('20000000-0000-4000-8000-000000000002', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', '2025001', 'Student B (Same Code!)');

INSERT INTO public.course_enrollments (course_id, student_id, instructor_id) VALUES
  ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),
  ('10000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000002', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');

INSERT INTO public.sessions (id, course_id, instructor_id, is_active) VALUES
  ('30000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', TRUE);

INSERT INTO public.session_secrets (session_id, instructor_id, secret_key) VALUES
  ('30000000-0000-4000-8000-000000000001', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'JBSWY3DPEHPK3PXP');

INSERT INTO public.attendance (id, session_id, student_id, instructor_id, status) VALUES
  ('40000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'present');

INSERT INTO public.attendance_challenges (id, session_id, student_id, instructor_id, time_step, expires_at) VALUES
  ('50000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 1000, NOW() + INTERVAL '40 seconds');

-- [Test 6 & 8] anon cannot access any sensitive table or secret_key
SELECT set_config('request.jwt.claim.sub', '', true),
       set_config('request.jwt.claim.role', 'anon', true),
       set_config('request.jwt.claims', '{"role":"anon"}', true);
SET LOCAL ROLE anon;
DO $$
BEGIN
  BEGIN PERFORM * FROM public.students LIMIT 1; RAISE EXCEPTION 'FAIL T6a'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM * FROM public.sessions LIMIT 1; RAISE EXCEPTION 'FAIL T6b'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM * FROM public.session_secrets LIMIT 1; RAISE EXCEPTION 'FAIL T8a'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM * FROM public.platform_admins LIMIT 1; RAISE EXCEPTION 'FAIL T6c'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;

-- [Test 1,2,3,4,5,8,11] Instructor A isolated from B + Model A duplicate student_code across instructors allowed, same-instructor duplicate blocked
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true),
       set_config('request.jwt.claim.role', 'authenticated', true),
       set_config('request.jwt.claims', '{"sub":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","role":"authenticated"}', true);
DO $$
DECLARE v_cnt INT; v_upd INT; v_global_uk INT;
BEGIN
  -- T1: A sees only A's student despite B having same student_code '2025001'; duplicate within A fails; no global UNIQUE remains
  SELECT COUNT(*) INTO v_cnt FROM public.students;
  IF v_cnt <> 1 THEN RAISE EXCEPTION 'FAIL T1a: expected 1 student for A, got %', v_cnt; END IF;

  BEGIN
    INSERT INTO public.students (instructor_id, student_code, name)
    VALUES ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '2025001', 'Duplicate in Same Instructor');
    RAISE EXCEPTION 'FAIL T1b: duplicate student_code allowed for same instructor';
  EXCEPTION WHEN unique_violation THEN NULL; END;

  SELECT COUNT(*) INTO v_global_uk
  FROM pg_constraint con
  WHERE con.conrelid = 'public.students'::regclass
    AND con.contype IN ('p', 'u')
    AND EXISTS (
      SELECT 1 FROM pg_attribute a
      WHERE a.attrelid = con.conrelid AND a.attnum = ANY (con.conkey) AND a.attname = 'student_code'
    )
    AND NOT EXISTS (
      SELECT 1 FROM pg_attribute a
      WHERE a.attrelid = con.conrelid AND a.attnum = ANY (con.conkey) AND a.attname = 'instructor_id'
    );
  IF v_global_uk > 0 THEN RAISE EXCEPTION 'FAIL T1c: global UNIQUE constraint still exists on students.student_code'; END IF;

  SELECT COUNT(*) INTO v_global_uk
  FROM pg_index i
  WHERE i.indrelid = 'public.students'::regclass
    AND i.indisunique
    AND (
      EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = i.indrelid AND a.attnum = ANY (i.indkey) AND a.attname = 'student_code')
      OR pg_catalog.pg_get_indexdef(i.indexrelid) ILIKE '%student_code%'
    )
    AND NOT EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = i.indrelid AND a.attnum = ANY (i.indkey) AND a.attname = 'instructor_id')
    AND pg_catalog.pg_get_indexdef(i.indexrelid) NOT ILIKE '%instructor_id%';
  IF v_global_uk > 0 THEN RAISE EXCEPTION 'FAIL T1d: global UNIQUE index still exists on students.student_code'; END IF;

  -- T3: Cannot forge instructor_id on INSERT or UPDATE
  BEGIN
    INSERT INTO public.courses (instructor_id, title) VALUES ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'Forged');
    RAISE EXCEPTION 'FAIL T3a';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;

  BEGIN
    UPDATE public.courses SET instructor_id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    RAISE EXCEPTION 'FAIL T3b';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;

  -- T4: Cannot suspend or modify own account_status
  BEGIN
    UPDATE public.instructors SET account_status = 'suspended';
    RAISE EXCEPTION 'FAIL T4';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;

  -- T5: Cannot invoke platform owner RPC
  BEGIN
    PERFORM public.platform_set_instructor_status('cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'suspended', 'abuse');
    RAISE EXCEPTION 'FAIL T5';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;

  -- T8: Cannot read secret_key or session_secrets
  BEGIN PERFORM secret_key FROM public.sessions; RAISE EXCEPTION 'FAIL T8b'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM * FROM public.session_secrets; RAISE EXCEPTION 'FAIL T8c'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;

  -- T11: Cannot record attendance for B's student in A's session
  BEGIN
    INSERT INTO public.attendance (session_id, student_id, instructor_id, status)
    VALUES ('30000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000002', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'present');
    RAISE EXCEPTION 'FAIL T11';
  EXCEPTION WHEN insufficient_privilege OR foreign_key_violation THEN NULL; END;

  -- T2 (from A side): A cannot update/delete B's rows even knowing UUID
  UPDATE public.students SET name = 'Hacked' WHERE id = '20000000-0000-4000-8000-000000000002';
  GET DIAGNOSTICS v_upd = ROW_COUNT;
  IF v_upd <> 0 THEN RAISE EXCEPTION 'FAIL T2'; END IF;
END $$;

-- [Test 2] Instructor B isolated from A
SELECT set_config('request.jwt.claim.sub', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', true),
       set_config('request.jwt.claim.role', 'authenticated', true),
       set_config('request.jwt.claims', '{"sub":"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb","role":"authenticated"}', true);
DO $$
DECLARE v_cnt INT;
BEGIN
  SELECT COUNT(*) INTO v_cnt FROM public.courses WHERE id = '10000000-0000-4000-8000-000000000001';
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'FAIL T2b'; END IF;
  SELECT COUNT(*) INTO v_cnt FROM public.attendance;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'FAIL T2c'; END IF;
END $$;
RESET ROLE;

-- [Test 7] Suspend Instructor A via service_role; suspended instructor loses Data API access immediately
SELECT set_config('request.jwt.claim.sub', '', true),
       set_config('request.jwt.claim.role', 'service_role', true),
       set_config('request.jwt.claims', '{"role":"service_role"}', true);
SET LOCAL ROLE service_role;
SELECT public.platform_set_instructor_status(
  'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  'suspended',
  'Policy violation'
);
RESET ROLE;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true),
       set_config('request.jwt.claim.role', 'authenticated', true),
       set_config('request.jwt.claims', '{"sub":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","role":"authenticated"}', true);
DO $$
DECLARE v_cnt INT;
BEGIN
  SELECT COUNT(*) INTO v_cnt FROM public.courses;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'FAIL T7a: suspended instructor read courses'; END IF;

  BEGIN
    INSERT INTO public.courses (instructor_id, title) VALUES ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Blocked');
    RAISE EXCEPTION 'FAIL T7b: suspended instructor inserted course';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;

-- [Test 9 & 10] Challenge single-use & rate limit enforcement via service_role
SELECT set_config('request.jwt.claim.sub', '', true),
       set_config('request.jwt.claim.role', 'service_role', true),
       set_config('request.jwt.claims', '{"role":"service_role"}', true);
SET LOCAL ROLE service_role;
DO $$
DECLARE v_rows INT; v_ok BOOLEAN;
BEGIN
  -- T9: First consume succeeds (1 row), second consume returns 0 rows
  SELECT COUNT(*) INTO v_rows FROM public.consume_attendance_challenge(
    '50000000-0000-4000-8000-000000000001',
    '30000000-0000-4000-8000-000000000001',
    '20000000-0000-4000-8000-000000000001'
  );
  IF v_rows <> 1 THEN RAISE EXCEPTION 'FAIL T9a'; END IF;

  SELECT COUNT(*) INTO v_rows FROM public.consume_attendance_challenge(
    '50000000-0000-4000-8000-000000000001',
    '30000000-0000-4000-8000-000000000001',
    '20000000-0000-4000-8000-000000000001'
  );
  IF v_rows <> 0 THEN RAISE EXCEPTION 'FAIL T9b: challenge replayed'; END IF;

  -- T10: Rate limit rejects after max requests
  v_ok := public.check_and_increment_rate_limit('test:bucket', 2, 60);
  IF NOT v_ok THEN RAISE EXCEPTION 'FAIL T10a'; END IF;
  v_ok := public.check_and_increment_rate_limit('test:bucket', 2, 60);
  IF NOT v_ok THEN RAISE EXCEPTION 'FAIL T10b'; END IF;
  v_ok := public.check_and_increment_rate_limit('test:bucket', 2, 60);
  IF v_ok THEN RAISE EXCEPTION 'FAIL T10c: rate limit bypassed'; END IF;
END $$;
RESET ROLE;

-- [Test 12] Deleting student/course with historical attendance is blocked by ON DELETE RESTRICT
SELECT set_config('request.jwt.claim.sub', '', true),
       set_config('request.jwt.claim.role', '', true),
       set_config('request.jwt.claims', '{}', true);
DO $$
DECLARE v_exists INT;
BEGIN
  SELECT COUNT(*) INTO v_exists FROM public.students WHERE id = '20000000-0000-4000-8000-000000000001';
  IF v_exists <> 1 THEN RAISE EXCEPTION 'FAIL T12-setup-a: target student missing'; END IF;

  BEGIN
    DELETE FROM public.students WHERE id = '20000000-0000-4000-8000-000000000001';
    RAISE EXCEPTION 'FAIL T12a: deleted student with attendance history';
  EXCEPTION WHEN foreign_key_violation THEN NULL; END;

  SELECT COUNT(*) INTO v_exists FROM public.courses WHERE id = '10000000-0000-4000-8000-000000000001';
  IF v_exists <> 1 THEN RAISE EXCEPTION 'FAIL T12-setup-b: target course missing'; END IF;

  BEGIN
    DELETE FROM public.courses WHERE id = '10000000-0000-4000-8000-000000000001';
    RAISE EXCEPTION 'FAIL T12b: deleted course with sessions/attendance history';
  EXCEPTION WHEN foreign_key_violation THEN NULL; END;
END $$;

-- [Test 13] Even if an authenticated user row exists in platform_admins, direct RPC fails
INSERT INTO public.platform_admins (user_id, is_active, created_by)
VALUES ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', TRUE, 'cccccccc-cccc-4ccc-8ccc-cccccccccccc')
ON CONFLICT (user_id) DO NOTHING;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', true),
       set_config('request.jwt.claim.role', 'authenticated', true),
       set_config('request.jwt.claims', '{"sub":"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb","role":"authenticated"}', true);
DO $$
BEGIN
  BEGIN
    PERFORM public.platform_set_instructor_status('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'active', 'bypass');
    RAISE EXCEPTION 'FAIL T13: authenticated user executed platform_set_instructor_status';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;

-- Reactivate Instructor A via service_role for Test 14 & Test 17
SELECT set_config('request.jwt.claim.sub', '', true),
       set_config('request.jwt.claim.role', 'service_role', true),
       set_config('request.jwt.claims', '{"role":"service_role"}', true);
SET LOCAL ROLE service_role;
SELECT public.platform_set_instructor_status(
  'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  'active',
  'Reactivate for enrollment and status check'
);
RESET ROLE;

-- [Test 14] Same-instructor cross-course attendance MUST be rejected (RLS + Composite FK)
INSERT INTO public.courses (id, instructor_id, title) VALUES
  ('10000000-0000-4000-8000-000000000003', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Course A2 (Not Enrolled)');
INSERT INTO public.sessions (id, course_id, instructor_id, is_active) VALUES
  ('30000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000003', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', TRUE);

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true),
       set_config('request.jwt.claim.role', 'authenticated', true),
       set_config('request.jwt.claims', '{"sub":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","role":"authenticated"}', true);
DO $$
BEGIN
  BEGIN
    INSERT INTO public.attendance (session_id, student_id, instructor_id, status)
    VALUES ('30000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000001', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'present');
    RAISE EXCEPTION 'FAIL T14-rls: recorded attendance without enrollment in session course';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;

SELECT set_config('request.jwt.claim.sub', '', true),
       set_config('request.jwt.claim.role', 'service_role', true),
       set_config('request.jwt.claims', '{"role":"service_role"}', true);
SET LOCAL ROLE service_role;
DO $$
BEGIN
  BEGIN
    INSERT INTO public.attendance (session_id, student_id, instructor_id, status)
    VALUES ('30000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000001', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'present');
    RAISE EXCEPTION 'FAIL T14-fk: service_role bypassed course enrollment FK';
  EXCEPTION WHEN foreign_key_violation THEN NULL; END;
END $$;
RESET ROLE;

-- [Test 15] Catalog assertion: ZERO residual column grants on device_fingerprint (write) or secret_key (read/write)
DO $$
DECLARE v_bad_privs INT;
BEGIN
  SELECT COUNT(*) INTO v_bad_privs
  FROM information_schema.column_privileges
  WHERE table_schema = 'public'
    AND grantee IN ('PUBLIC', 'anon', 'authenticated')
    AND (
      (table_name = 'students' AND column_name = 'device_fingerprint' AND privilege_type IN ('INSERT', 'UPDATE', 'REFERENCES'))
      OR (table_name = 'sessions' AND column_name = 'secret_key')
      OR (table_name = 'session_secrets')
    );

  IF v_bad_privs > 0 THEN
    RAISE EXCEPTION 'FAIL T15: residual sensitive column privileges found (%)', v_bad_privs;
  END IF;
END $$;

-- [Test 16] Legacy `public.posts` (if present) is locked down from anon and authenticated (explicit role switches outside DO)
SELECT set_config('request.jwt.claim.sub', '', true),
       set_config('request.jwt.claim.role', 'anon', true),
       set_config('request.jwt.claims', '{"role":"anon"}', true);
SET LOCAL ROLE anon;
DO $$
BEGIN
  IF to_regclass('public.posts') IS NOT NULL THEN
    BEGIN
      EXECUTE 'SELECT 1 FROM public.posts LIMIT 1';
      RAISE EXCEPTION 'FAIL T16a: anon can read public.posts';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  END IF;
END $$;
RESET ROLE;

SELECT set_config('request.jwt.claim.sub', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true),
       set_config('request.jwt.claim.role', 'authenticated', true),
       set_config('request.jwt.claims', '{"sub":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
DO $$
BEGIN
  IF to_regclass('public.posts') IS NOT NULL THEN
    BEGIN
      EXECUTE 'SELECT 1 FROM public.posts LIMIT 1';
      RAISE EXCEPTION 'FAIL T16b: authenticated can read public.posts';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  END IF;
END $$;
RESET ROLE;

-- [Test 17] attendance_status_check is validated (convalidated=TRUE) and rejects invalid/NULL statuses even for owning instructor
DO $$
DECLARE v_validated BOOLEAN;
BEGIN
  SELECT convalidated INTO v_validated
  FROM pg_constraint
  WHERE conrelid = 'public.attendance'::regclass
    AND conname = 'attendance_status_check';

  IF v_validated IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'FAIL T17a: attendance_status_check is not validated';
  END IF;
END $$;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true),
       set_config('request.jwt.claim.role', 'authenticated', true),
       set_config('request.jwt.claims', '{"sub":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","role":"authenticated"}', true);
DO $$
BEGIN
  BEGIN
    UPDATE public.attendance
    SET status = 'invalid_status'
    WHERE id = '40000000-0000-4000-8000-000000000001';
    RAISE EXCEPTION 'FAIL T17b: invalid attendance.status accepted';
  EXCEPTION WHEN check_violation THEN NULL; END;

  BEGIN
    UPDATE public.attendance
    SET status = NULL
    WHERE id = '40000000-0000-4000-8000-000000000001';
    RAISE EXCEPTION 'FAIL T17c: NULL attendance.status accepted';
  EXCEPTION WHEN not_null_violation OR check_violation THEN NULL; END;
END $$;
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', '', true),
       set_config('request.jwt.claim.role', '', true),
       set_config('request.jwt.claims', '{}', true);

ROLLBACK;
```

---

## 9. المخاطر المتبقية وشروط السماح بالتنفيذ

### أ) المخاطر المتبقية (المطلوب معالجتها لاحقاً أو قبل الإنتاج)
1. **عدم اختبار التنفيذ على قاعدة Supabase حية:** قد تحتوي قاعدة البيانات الحية على قيود، سياسات، أو أعمدة في `auth.users` تختلف عن الملفات المحلية.
2. **الحد الأمني لـ `platform_set_instructor_status`:** يعتمد على أمان مسار Backend / Edge Function المخصص (`supabase.auth.getUser()` + عزل `SUPABASE_SERVICE_ROLE_KEY`)، لأن أي كود خادمي يملك مفتاح الخدمة ويُستغل في ثغرة ما يمكنه تمرير `p_admin_user_id`.
3. **التزامن مع تحديث كود التطبيق (`TypeScript`):** إسقاط `student_code` من `course_enrollments` و`attendance` وتغيير PK في `students` يتطلب تحديث `app/actions/attendance.ts`، `app/admin/students/actions.ts`، `app/admin/analytics/page.tsx`، `app/login/actions.ts`، و`lib/auth.ts` فور اعتماد الهجرة، وإلا ستتعطل استعلامات التطبيق.
4. **قرار الإزالة النهائي لجدول `public.posts`:** محجوب تماماً عن العملاء في Revision 6.1 دون حذفه؛ يتطلب موافقة صريحة لاحقاً لإصدار `DROP TABLE` إذا تأكد عدم حاجة الإنتاج لبياناته.
5. **ثغرات المرحلة الثانية المؤجلة (V-02 / V-03 في كود التطبيق):** مثل `actorKey` المعتمد على كوكي المتصفح وحدود NAT في `app/actions/attendance.ts` (خارج نطاق ملف SQL هذا).

### ب) شروط السماح بالتنفيذ (Staging & Production Gates)
1. **شرط Staging:** أخذ Snapshot + تشغيل استعلامات الجرد المسبق (القسم 4أ والقسم 8أ) ومراجعة جدول القيود + التأكد من خلو الإنتاج/Staging من تعارضات `MIGRATION_BLOCKED`.
2. **شرط Production:**
   - نجاح تنفيذ [phase-1-database-security-proposal.sql](file:///c:/Users/khali/Desktop/hadarny/supabase/migrations/phase-1-database-security-proposal.sql) على Staging دون أخطاء.
   - نجاح **جميع** اختبارات Staging الـ 17 (القسم 8ب، `T1` – `T17`) بأدوار `anon`/`authenticated`/`service_role`.
   - تحديث كود `TypeScript` ليتوافق مع `student_id`, `instructor_id`, و`account_status` ونجاح `tsc`, `lint`, `build`, واختبارات التكامل.

---

**تصنيف الجاهزية الحالي:** **`REVISION 6.1 — STATIC REVIEW READY FOR STAGING`** *(اجتازت Phase 1 المراجعة الساكنة النهائية وأصبحت جاهزة للانتقال إلى Staging بعد تشغيل استعلامات الجرد المسبق؛ وليست جاهزة للإنتاج بعد حتى اجتياز اختبارات Staging وتحديث طبقة التطبيق.)*
