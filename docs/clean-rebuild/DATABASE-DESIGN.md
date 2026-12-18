# تصميم قاعدة البيانات النظيفة (`DATABASE-DESIGN`)

> **بوابة الجودة:** **Gate B — Database Design Complete**
> **المسار الرسمي الوحيد لإنشاء قاعدة البيانات من الصفر:** `supabase/schema/00_extensions.sql` ← `01_tables.sql` ← `02_functions_triggers.sql` ← `03_rls_grants.sql` ← `04_verify_bootstrap.sql`.

---

## 1. قائمة الكيانات والعلاقات (12 جدولاً متناسقاً — بدون `student_code` في الجداول التابعة)

| الجدول | المفتاح الأساسي (`PK`) | المفاتيح الأجنبية (`FK`) وسلوك `ON DELETE` | القيود الفريدة (`UNIQUE`) وقواعد السلامة (`CHECK`) | الغرض |
| :--- | :--- | :--- | :--- | :--- |
| `platform_admins` | `user_id (UUID)` | `user_id -> auth.users(id) RESTRICT`<br>`created_by -> auth.users(id) RESTRICT` | `is_active NOT NULL` | مالكي المنصة الموثوقين فقط |
| `instructors` | `id (UUID)` | `id -> auth.users(id) RESTRICT` | `account_status IN ('active','suspended')` | حسابات المحاضرين (تُنشأ تلقائياً بحالة `active`) |
| `platform_audit_logs` | `id (UUID)` | `admin_user_id -> platform_admins(user_id) RESTRICT`<br>`target_instructor_id -> instructors(id) RESTRICT` | `action NOT NULL` | سجل تدقيق غير قابل للتعديل لقرارات الإدارة |
| `courses` | `id (UUID)` | `instructor_id -> instructors(id) RESTRICT` | `UNIQUE (id, instructor_id)` | مقررات كل محاضر مع دعم الأرشفة `archived_at` |
| `students` | `id (UUID)` | `instructor_id -> instructors(id) RESTRICT` | `UNIQUE (instructor_id, student_code)`<br>`UNIQUE (id, instructor_id)` | طلاب كل محاضر (Model A — عزل تام) |
| `course_enrollments` | `(course_id, student_id)` | `(course_id, instructor_id) -> courses(id, instructor_id) RESTRICT`<br>`(student_id, instructor_id) -> students(id, instructor_id) RESTRICT` | `UNIQUE (course_id, student_id, instructor_id)` | ربط الطالب بمادة نفس المحاضر + ملاحظات خاصة بالمقرر |
| `sessions` | `id (UUID)` | `(course_id, instructor_id) -> courses(id, instructor_id) RESTRICT` | `UNIQUE (id, instructor_id)`<br>`UNIQUE (id, course_id, instructor_id)` | جلسات الحضور (خالية تماماً من `secret_key`) |
| `session_secrets` | `session_id (UUID)` | `(session_id, instructor_id) -> sessions(id, instructor_id) CASCADE` | `secret_key NOT NULL` | أسرار TOTP المعزولة كلياً عن العملاء |
| `attendance` | `id (UUID)` | `(session_id, course_id, instructor_id) -> sessions(...) RESTRICT`<br>`(course_id, student_id, instructor_id) -> course_enrollments(...) RESTRICT`<br>`(student_id, instructor_id) -> students(...) RESTRICT` | `UNIQUE (session_id, student_id)`<br>`status IN ('present','manual','absent')` | السجل التاريخي الرسمي للحضور + Realtime |
| `attendance_challenges` | `id (UUID)` | `(session_id, instructor_id) -> sessions(...) CASCADE`<br>`(student_id, instructor_id) -> students(...) CASCADE` | `time_step NOT NULL`, `expires_at NOT NULL` | تحديات OTP أحادية الاستخدام (40 ثانية) |
| `attendance_attempts` | `(session_id, actor_key)` | `(session_id, instructor_id) -> sessions(...) CASCADE` | `fail_count >= 0` | تتبع المحاولات الفاشلة والحظر على الخادم |
| `rate_limits` | `bucket_key (TEXT)` | لا توجد | `request_count >= 1` | عدادات Rate Limit موزعة |

---

## 2. مبررات التصميم وسلامة البيانات

1. **التناسق الكامل بالمعرفات (`UUID`):** لا توجد أي علاقة مختلطة تستخدم `student_code` في جدول و`student_id` في آخر. `student_code` يُستخدم فقط كبيان عرض/بحث وتفرد داخل `students` بنطاق `(instructor_id, student_code)`.
2. **منع السجلات اليتيمة وتضارب الملكية (`Composite FKs`):** لا يمكن أبداً ربط طالب محاضر A بمادة محاضر B، ولا تسجيل حضور لطالب غير مقيد في مقرر الجلسة نفسه، حتى عبر `service_role`.
3. **حماية السجلات التاريخية (`ON DELETE RESTRICT`):** حذف محاضر أو مقرر أو طالب أو جلسة أو قيد له سجل حضور مرفوض في PostgreSQL؛ تُستخدم الأرشفة (`courses.archived_at`) والتعطيل (`students.is_active = FALSE`) بديلاً آمناً، ولا تُستخدم `CASCADE` إلا على البيانات التشغيلية المؤقتة (`session_secrets`, `attendance_challenges`, `attendance_attempts`).
4. **Trigger مزامنة تلقائي على `attendance`:** `sync_attendance_course_and_instructor()` يملأ `course_id` و`instructor_id` من `sessions` أو يرفض أي تضارب صريح، لضمان اشتراط القيد في `course_enrollments` في كل مسار كتابة.
5. **الفهارس المصممة للاستعلامات والكثافة العالية:** فهارس على `(instructor_id, student_code)`, `(instructor_id, course_id)`, `(session_id, student_id, used_at, expires_at)`, `(course_id, student_id, instructor_id)`, و`(window_start)` في `rate_limits`.
