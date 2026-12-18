# قالب تسجيل نتائج Pre-Flight على Staging — R1 (`STAGING-PREFLIGHT-RESULTS-TEMPLATE`)

> **حالة التشغيل الحالية:** **`NOT RUN`** (مخصص لتوثيق نتائج تشغيل [staging-preflight-readonly.sql](file:///c:/Users/khali/Desktop/hadarny/docs/staging-readiness/staging-preflight-readonly.sql) على بيئة Staging فقط).
> **قاعدة إلزامية:** لا تكتب `PASS` لأي فحص قبل تشغيله فعلياً وإرفاق مخرجاته أو ملخصها الخالي من الأسرار.

---

## بيانات الجلسة المرجعية
- **البيئة المستهدفة:** `Staging` (يُمنع استخدام `Production`)
- **اسم المشروع / المرجع في Supabase:** `<STAGING_PROJECT_REF>`
- **تاريخ ووقت التشغيل (UTC):** `<YYYY-MM-DD HH:MM UTC>`
- **المنفذ / المراجع:** `<ENGINEER_NAME>`
- **تأكيد النسخة الاحتياطية المستقلة قبل أي خطوة تالية:** `NO / YES (<BACKUP_ID / SNAPSHOT_TIME>)`

---

## سجل نتائج الفحوصات (`A` – `F`)

| رمز الفحص | القسم | موضوع الفحص | النتيجة المسجلة / المرفق | الحالة (`PASS`/`FAIL`/`WARNING`/`NOT RUN`) | ملاحظات / قرار مطلوب |
| :--- | :---: | :--- | :--- | :---: | :--- |
| **A1** | A | إصدار PostgreSQL واسم القاعدة والدور الحالي و`search_path` | `<أرفق المخرج هنا>` | `NOT RUN` | — |
| **A2** | A | جرد Schemas والجداول في `public` و`auth` والأحجام | `<أرفق المخرج هنا>` | `NOT RUN` | — |
| **A3** | A | جرد الأعمدة والأنواع و`NULL` والافتراضيات | `<أرفق المخرج هنا>` | `NOT RUN` | — |
| **A4** | A | جرد جميع القيود (`p`, `f`, `u`, `c`, `x`) و`convalidated` | `<أرفق المخرج هنا>` | `NOT RUN` | — |
| **A5** | A | جرد الفهارس (`pg_index` / `pg_get_indexdef`) | `<أرفق المخرج هنا>` | `NOT RUN` | فحص أي فهرس فريد عالمي على `students.student_code`. |
| **A6** | A | جرد `pg_sequences` و`pg_extension` | `<أرفق المخرج هنا>` | `NOT RUN` | — |
| **A7** | A | جداول منشور `supabase_realtime` | `<أرفق المخرج هنا>` | `NOT RUN` | — |
| **B1** | B | حالة `RLS` و`FORCE ROW LEVEL SECURITY` لكل جدول | `<أرفق المخرج هنا>` | `NOT RUN` | — |
| **B2** | B | جرد جميع السياسات الحالية (`pg_policies`) | `<أرفق المخرج هنا>` | `NOT RUN` | كشف أي سياسات يدوية غير متوقعة. |
| **B3** | B | صلاحيات الجداول (`PUBLIC`, `anon`, `authenticated`, `service_role`) | `<أرفق المخرج هنا>` | `NOT RUN` | — |
| **B4** | B | صلاحيات الأعمدة و`pg_attribute.attacl` | `<أرفق المخرج هنا>` | `NOT RUN` | تحقق من `device_fingerprint` و`secret_key`. |
| **B5** | B | Views / Materialized Views واعتماديات `student_code` (`pg_depend`) | `<أرفق المخرج هنا>` | `NOT RUN` | أي اعتماد سيشغّل `MIGRATION_BLOCKED`. |
| **C1** | C | جميع الدوال في `public` (`SECURITY DEFINER`, `search_path`, `EXECUTE`) | `<أرفق المخرج هنا>` | `NOT RUN` | — |
| **C2** | C | جميع الـ Triggers غير الداخلية على `public.*` و`auth.users` | `<أرفق المخرج هنا>` | `NOT RUN` | التحقق من Triggers غير معروفة قبل تغيير PKs. |
| **D1** | D | أعداد الصفوف وحالة وجود الجداول الاختيارية | `<أرفق المخرج هنا>` | `NOT RUN` | — |
| **D2** | D | المقررات اليتيمة والفروقات بين `instructors` و`auth.users` | `<أرفق المخرج هنا>` | `NOT RUN` | أي رقم > 0 في `D2a` أو `D2b` مانع. |
| **D3** | D | تكرار `student_code` عالمياً/لكل محاضر + الطلاب بلا تسجيل + الطلاب المشتركون | `<أرفق المخرج هنا>` | `NOT RUN` | `D3c > 0` أو `D3d > 0` يوقف الترحيل. |
| **D4** | D | سلامة `course_enrollments` وحالة `students.notes` | `<أرفق المخرج هنا>` | `NOT RUN` | — |
| **D5** | D | سلامة `sessions` ومؤشرات تعارض `secret_key` (دون عرض أي أسرار) | `<أرفق المخرج هنا>` | `NOT RUN` | `D5a > 0` أو `D5c > 0` مانع. |
| **D6** | D | سلامة `attendance` والتسجيل بالمقرر والتكرار وقيم `status` | `<أرفق المخرج هنا>` | `NOT RUN` | `D6a > 0` أو `D6b > 0` أو `D6c > 0` مانع. |
| **D7** | D | حالة `attendance_challenges` (`student_id` مقابل `student_code`) و`attendance_attempts` | `<أرفق المخرج هنا>` | `NOT RUN` | `D7b > 0` أو `D7c > 0` أو `D7d > 0` مانع. |
| **E1** | E | مصفوفة توافق R6.1 (وجود `v01`/`phase1`/`posts`/`notes`) | `<أرفق المخرج هنا>` | `NOT RUN` | تحدد التوافق مع تطبيق TypeScript أيضاً. |
| **F1** | F | حجم قاعدة البيانات وعدد مستخدمي `auth.users` لتجهيز النسخة الاحتياطية | `<أرفق المخرج هنا>` | `NOT RUN` | — |

---

## ملخص المخرجات الخام (منزوعة الأسرار)
```text
-- ألصق هنا مخرجات الاستعلامات بعد إخفاء/عدم وجود أي بيانات شخصية أو أسرار.
```

---

## الحكم بعد مراجعة Pre-Flight (يُملأ بعد التشغيل فقط)
- **الحالة الإجمالية:** `NOT RUN` *(تُحدّث إلى `GO FOR STAGING MIGRATION` أو `NO-GO / REMEDIATION REQUIRED`)*
- **الموانع المكتشفة:** `<لا يوجد بعد التشغيل / قائمة الموانع>`
- **توقيع المراجع:** `<NAME / DATE>`
