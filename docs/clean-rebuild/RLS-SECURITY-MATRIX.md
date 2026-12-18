# مصفوفة أمان PostgreSQL وRLS (`RLS-SECURITY-MATRIX`)

> **بوابة الجودة:** **Gate B — Security Matrix Complete**
> **المبدأ الأساسي:** الافتراضي مغلق (`Default Deny`)؛ RLS مفعّل على **جميع** الجداول الاثني عشر، مع سحب كل صلاحيات الجدول والأعمدة عن `PUBLIC` و`anon` و`authenticated` قبل المنح الانتقائي لأقل صلاحية ممكنة.

---

## 1. مصفوفة الصلاحيات وRLS لكل جدول

| الجدول | `PUBLIC` / `anon` | `authenticated` (Column Grants) | `SELECT` (`USING`) | `INSERT` (`WITH CHECK`) | `UPDATE` (`USING` & `WITH CHECK`) | `DELETE` (`USING`) | `service_role` |
| :--- | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| `platform_admins` | ❌ | ❌ ممنوع كلياً | ❌ (0 سياسات) | ❌ | ❌ | ❌ | كامل (خادمي موثق) |
| `platform_audit_logs` | ❌ | ❌ ممنوع كلياً | ❌ (0 سياسات) | ❌ | ❌ | ❌ | كامل (خادمي موثق) |
| `instructors` | ❌ | `SELECT(id,name,account_status,suspended_at,suspended_reason,created_at,updated_at)`, `UPDATE(name)` | `auth.uid() = id` | ❌ (Trigger على `auth.users` فقط) | `auth.uid() = id AND account_status = 'active'` | ❌ | كامل |
| `courses` | ❌ | `SELECT`, `INSERT(id,instructor_id,title,code)`, `UPDATE(title,code,archived_at)`, `DELETE` | `is_active_instructor() AND auth.uid() = instructor_id` | `is_active_instructor() AND auth.uid() = instructor_id` | `is_active_instructor() AND auth.uid() = instructor_id` | `is_active_instructor() AND auth.uid() = instructor_id` (مقيد بـ `RESTRICT`) | كامل |
| `students` | ❌ | `SELECT` (كل الأعمدة), `INSERT(id,instructor_id,student_code,name,academic_year,is_active)`, `UPDATE(student_code,name,academic_year,is_active)`, `DELETE` | `is_active_instructor() AND auth.uid() = instructor_id` | `is_active_instructor() AND auth.uid() = instructor_id` | `is_active_instructor() AND auth.uid() = instructor_id` | `is_active_instructor() AND auth.uid() = instructor_id` (مقيد بـ `RESTRICT`) | كامل |
| `course_enrollments` | ❌ | `SELECT`, `INSERT(course_id,student_id,instructor_id,serial_number,section_group,notes)`, `UPDATE(serial_number,section_group,notes)`, `DELETE` | `is_active_instructor() AND auth.uid() = instructor_id` | `is_active_instructor() AND auth.uid() = instructor_id` + ملكية المادة والطالب | `is_active_instructor() AND auth.uid() = instructor_id` | `is_active_instructor() AND auth.uid() = instructor_id` (مقيد بـ `RESTRICT` إن وُجد حضور) | كامل |
| `sessions` | ❌ | `SELECT`, `INSERT(id,course_id,instructor_id,is_active,opened_at,closed_at)`, `UPDATE(is_active,closed_at)` (❌ بلا `DELETE`) | `is_active_instructor() AND auth.uid() = instructor_id` | `is_active_instructor() AND auth.uid() = instructor_id` + ملكية المادة | `is_active_instructor() AND auth.uid() = instructor_id` | ❌ مسحوب | كامل |
| `session_secrets` | ❌ | ❌ ممنوع كلياً | ❌ (0 سياسات) | ❌ | ❌ | ❌ | كامل (خادمي فقط) |
| `attendance` | ❌ | `SELECT`, `INSERT(id,session_id,course_id,student_id,instructor_id,status,notes)`, `UPDATE(status,notes)` (❌ بلا `DELETE`) | `is_active_instructor() AND auth.uid() = instructor_id` | `is_active_instructor() AND auth.uid() = instructor_id` + تحقق وجود `sessions JOIN course_enrollments` | `is_active_instructor() AND auth.uid() = instructor_id` | ❌ مسحوب | كامل |
| `attendance_challenges` | ❌ | ❌ ممنوع كلياً | ❌ (0 سياسات) | ❌ | ❌ | ❌ | كامل (خادمي فقط) |
| `attendance_attempts` | ❌ | ❌ ممنوع كلياً | ❌ (0 سياسات) | ❌ | ❌ | ❌ | كامل (خادمي فقط) |
| `rate_limits` | ❌ | ❌ ممنوع كلياً | ❌ (0 سياسات) | ❌ | ❌ | ❌ | كامل (خادمي فقط) |

---

## 2. مصفوفة الدوال والـ RPCs والـ Triggers (`SET search_path = ''`)

| الدالة | النمط | من يملك `EXECUTE` | الضمان الأمني |
| :--- | :--- | :--- | :--- |
| `public.is_active_instructor()` | `SECURITY DEFINER` (`STABLE`) | `authenticated` فقط | يفحص `auth.uid()` في `instructors` (`account_status = 'active'`). |
| `public.handle_new_instructor_user()` | `SECURITY DEFINER` Trigger | Trigger على `auth.users` فقط (`REVOKE PUBLIC, anon, authenticated`) | ينشئ صف `instructors` بحالة `active` مهما مرّر العميل في `user_metadata`. |
| `public.set_updated_at()` | `SECURITY INVOKER` Trigger | Trigger فقط (`REVOKE PUBLIC, anon, authenticated`) | يحدّث `updated_at = pg_catalog.now()`. |
| `public.sync_attendance_course_and_instructor()` | `SECURITY INVOKER` Trigger | Trigger فقط (`REVOKE PUBLIC, anon, authenticated`) | يفرض تطابق `attendance.course_id` و`instructor_id` مع `sessions`. |
| `public.platform_set_instructor_status(...)` | `SECURITY DEFINER` | `service_role` فقط (يرفض `anon`/`authenticated`) | يتحقق من `platform_admins` النشط، يحدّث الحالة، ويكتب في `platform_audit_logs`. *(تحقق JWT للمستدعي إلزامي في Backend).* |
| `public.instructor_reset_student_fingerprint(uuid)` | `SECURITY DEFINER` | `authenticated` فقط | يتحقق من `is_active_instructor()` و`instructor_id = auth.uid()` ويضبط `device_fingerprint = NULL` فقط. |
| `public.enroll_course_students_model_a(...)` | `SECURITY DEFINER` | `authenticated` فقط | يشتق `v_uid := auth.uid()`، يتحقق من `is_active_instructor()` وملكية المادة، ويرفع الطلاب والقيد في معاملة ذرية واحدة دون كسر `device_fingerprint` أو `notes`. |
| `public.delete_instructor_student_safe(uuid)` | `SECURITY DEFINER` | `authenticated` فقط | يتحقق من `is_active_instructor()` وملكية الطالب؛ يرفض حذف طالب له سجل حضور تاريخي ويسمح بالحذف النظيف فقط إذا خلا من الحضور. |
| `public.check_and_increment_rate_limit(...)` | `SECURITY DEFINER` | `service_role` فقط | عداد ذري لحماية نقاط الحضور. |
| `public.consume_attendance_challenge(...)` | `SECURITY DEFINER` | `service_role` فقط | استهلاك ذري أحادي الاستخدام للتحدي غير المنتهي. |
| `public.record_attendance_attempt_failure(...)` | `SECURITY DEFINER` | `service_role` فقط | يسجل الفشل والتجميد (30 ثانية) والحظر بعد المحاولة الثانية مع ربط `instructor_id`. |
| `public.finalize_student_attendance_atomic(...)` | `SECURITY DEFINER` | `service_role` فقط | يتحقق ذرياً في جولة DB واحدة من الجلسة النشطة والطالب النشط والقيد وبصمة الجهاز ويسجل الحضور بـ Idempotency. |
