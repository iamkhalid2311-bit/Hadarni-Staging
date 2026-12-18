# دليل تنفيذ Migration على Staging — R1 (`STAGING-MIGRATION-RUNBOOK`)

> **تنبيه تشغيلي:** هذا الدليل **إجراء موثق فقط (Not Executed)**. لا تبدأ التنفيذ قبل اجتياز Pre-Flight وصدور قرار `GO` صريح.

---

## 1. شروط بدء التنفيذ
- موافقة صريحة من المالك/المراجع التقني على حزمة `R1` وتجميد أي تعديلات موازية على مخطط قاعدة Staging.
- التأكد من أن البيئة المستهدفة هي **Staging فقط** (التحقق من Project Ref وHostname قبل تشغيل أي أمر).
- عدم تطبيق الهجرة على Production بأي ظرف في هذه المرحلة.

## 2. تجهيز بيئة Staging
1. التحقق من مطابقة نسخة الكود المرجعي ([phase-1-database-security-proposal.sql](file:///c:/Users/khali/Desktop/hadarny/supabase/migrations/phase-1-database-security-proposal.sql) — Revision 6.1).
2. إيقاف أي وظائف خلفية أو مهام مزامنة آلية قد تكتب إلى `public.sessions`, `public.attendance`, أو `public.students` أثناء نافذة الصيانة في Staging.
3. تجهيز جلسة `psql` أو Supabase SQL Editor بصلاحيات مالك قاعدة البيانات (`postgres`).

## 3. التحقق من النسخ الاحتياطي (Backup & Restore Drill)
1. أخذ Snapshot/PITR Checkpoint للمشروع على Staging.
2. تنفيذ نسخة مستقلة كاملة (`pg_dump --format=custom` تشمل `public` و`auth`) وحفظ متغيرات البيئة وإعدادات GoTrue خارج الخادم المستهدف.
3. **إلزامي:** عدم الاكتفاء بوجود الملف — إجراء تحقق استعادة (`pg_restore --list` + اختبار استرجاع فعلي في قاعدة معزولة ومطابقة أعداد الصفوف مع `D1` و`F1`) وتوثيق ذلك في قالب النتائج.

## 4. تشغيل Pre-Flight (Read-Only)
1. تنفيذ [staging-preflight-readonly.sql](file:///c:/Users/khali/Desktop/hadarny/docs/staging-readiness/staging-preflight-readonly.sql) بالكامل على قاعدة Staging.
2. التأكد من عدم ظهور أي خطأ تشغيلي أو كشف أسرار (`secret_key` يجب ألا يظهر في أي مخرج).

## 5. مراجعة نتائج الفحص
1. تعبئة [STAGING-PREFLIGHT-RESULTS-TEMPLATE.md](file:///c:/Users/khali/Desktop/hadarny/docs/staging-readiness/STAGING-PREFLIGHT-RESULTS-TEMPLATE.md) بكل مخرجات `A1–F1` وتحديث الحالة من `NOT RUN` إلى `PASS` / `WARNING` / `FAIL` وفق المخرجات الفعلية.
2. مراجعة أي حالات من شأنها إطلاق `MIGRATION_BLOCKED` (`D2a/b`, `D3c/d`, `D5a/c`, `D6a/b/c`, `D7b/c/d`, `B5`, `C2`).

## 6. بوابة القرار (`Go / No-Go Gate`)
- **قرار `GO FOR STAGING MIGRATION` يصدر فقط إذا تحققت جميع البنود:**
  - تأكيد نجاح اختبار استعادة النسخة الاحتياطية.
  - عدم وجود أي تعارض بيانات غير محلول (`D2a=0`, `D3c=0`, `D3d=0`, `D5a=0`, `D5c=0`, `D6a=0`, `D6b=0`, `D6c=0`, `D7b=0`, `D7c=0`, `D7d=0`).
  - عدم وجود `Views`/`Triggers` غير معالجة (`B5` و`C2` نظيفة).
  - حسم قرارات [STAGING-READINESS-DECISIONS.md](file:///c:/Users/khali/Desktop/hadarny/docs/staging-readiness/STAGING-READINESS-DECISIONS.md) المطلوبة قبل Staging.
- **قرار `NO-GO` فوري:** إذا ظهر أي `FAIL` أو قيمة `> 0` في تعارضات البيانات، تتوقف العملية وتُعالَج البيانات المسببة أولاً بخطة مخصصة قبل إعادة Pre-Flight.

## 7. تنفيذ R6.1 على Staging (بعد موافقة `GO` فقط)
1. تشغيل [phase-1-database-security-proposal.sql](file:///c:/Users/khali/Desktop/hadarny/supabase/migrations/phase-1-database-security-proposal.sql) كما هو دون تعديل صامت.
2. حفظ جميع رسائل `NOTICE` الصادرة من `Step 0k` و`Step 5` (`INVENTORY_*` و`DROPPING_*`).
3. إذا توقفت الهجرة برسالة `MIGRATION_BLOCKED: ...`: فهذا يعني تراجع المعاملة `BEGIN; ... COMMIT;` تلقائياً بنسبة 100% دون أي أثر جزئي؛ يُوثَّق السبب ولا يُحذف أي صف لتجاوزها.

## 8. فحص نتائج Migration
1. إعادة تشغيل استعلامات Sections `A`, `B`, `C`, و`E` من [staging-preflight-readonly.sql](file:///c:/Users/khali/Desktop/hadarny/docs/staging-readiness/staging-preflight-readonly.sql) بعد الترحيل.
2. التحقق من:
   - تفعيل `RLS` على كل الجداول الاثني عشر + `public.posts` (إن وُجد).
   - عدم بقاء أي صلاحية على `students.device_fingerprint` (`I/U/R`) أو `sessions.secret_key` (`S/I/U`) أو `session_secrets`.
   - وجود `attendance_status_check` بحالة `convalidated = TRUE`.
   - صحة `SET search_path = ''` و`EXECUTE` لجميع الدوال.

## 9. تشغيل اختبارات القبول `T1` – `T17`
1. اتباع [STAGING-TEST-EXECUTION-PLAN.md](file:///c:/Users/khali/Desktop/hadarny/docs/staging-readiness/STAGING-TEST-EXECUTION-PLAN.md) وتنفيذ سكربت الاختبارات الـ 17 الموجود في [PHASE-1-DATABASE-SECURITY-PLAN.md](file:///c:/Users/khali/Desktop/hadarny/PHASE-1-DATABASE-SECURITY-PLAN.md#L254-L636) داخل `BEGIN; ... ROLLBACK;`.
2. التأكد من عدم بقاء أي بيانات تجريبية بعد `ROLLBACK;`.

## 10. مراجعة النتائج
- يجب أن تجتاز **جميع** الاختبارات الـ 17 (`T1`–`T17`) بلا أي استثناء أو تعديل مخفّف للتحققات.
- أي فشل في اختبار واحد يُعد فشلاً لمرحلة Staging ويتطلب تشخيص السبب قبل أي خطوة تالية.

## 11. إجراءات Rollback عند الحاجة
1. **الفشل أثناء تنفيذ الهجرة:** تتراجع PostgreSQL تلقائياً عن كل شيء بسبب تغليف السكربت بـ `BEGIN; ... COMMIT;`.
2. **الحاجة للتراجع بعد `COMMIT` في Staging:**
   - **المسار المعتمد:** استعادة Snapshot / PITR أو الـ `pg_dump` المأخوذ في الخطوة `3` وإعادة التحقق من الصفوف والصلاحيات.
   - **قيود التراجع اليدوي دون Snapshot:** إذا تم إدخال بيانات جديدة بعد الهجرة تحتوي `student_code` متكرراً عند محاضرين مختلفين، **لا يمكن** عكس النموذج إلى مفتاح `student_code` العالمي تلقائياً دون دمج/حسم الأكواد المكررة يدوياً أو قبول فقد بيانات ما بعد وقت الـ Snapshot.

## 12. شروط اعتبار مرحلة Staging ناجحة
- اجتياز Pre-Flight (`GO`) + إتمام R6.1 دون أخطاء + نجاح فحوصات ما بعد الترحيل + نجاح **جميع** اختبارات `T1`–`T17` فعلياً.
- **ملاحظة الإنتاج:** نجاح قاعدة Staging **لا يجعل المشروع جاهزاً للإنتاج بعد**؛ يجب بعدها تحديث طبقة تطبيق TypeScript (Phase 2) لتتوافق مع `account_status`, `student_id`, `instructor_id`, وتوقيع `consume_attendance_challenge`, ثم اجتياز اختبارات التطبيق و`build` على Staging قبل أي مراجعة إنتاجية.
