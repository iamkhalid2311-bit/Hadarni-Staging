# تقرير الاختبارات والتحقق (`TESTING-REPORT`)

> **بوابة الجودة:** **Gate E — Verification (NOT RUN في هذه البيئة)**
> **التزام الصدق الهندسي:** لم يتم تشغيل `npm run build`، `tsc`، `eslint`، `vitest`، اختبارات PostgreSQL، اختبارات التحمل (`Load Testing`)، أو اختبارات الانحدار البصري (`Visual Regression`) لأن بيئة العمل الحالية لا تحتوي `node_modules` ولا `node`/`npm` ولا اتصال PostgreSQL/Supabase. لا يُدّعى أي نجاح لتشغيل لم يحدث.

---

## 1. سجل تغطية الاختبارات المُنشأة وحالة التنفيذ

| الفئة | الملف | التغطية المصممة | الحالة الفعلية | السبب |
| :--- | :--- | :--- | :---: | :--- |
| **Database & RLS & RPCs** | [tests/database/clean-rebuild-rls.sql](file:///c:/Users/khali/Desktop/hadarny/tests/database/clean-rebuild-rls.sql) | إنشاء الـ 12 جدولاً، RLS، `anon`، `authenticated`، `service_role`، Model A (تكرار `student_code` بين محاضرين ومنعه ضمن المحاضر نفسه)، تعليق الحساب وإعادة تفعيله، `session_secrets`، `instructor_reset_student_fingerprint`، `enroll_course_students_model_a`، `delete_instructor_student_safe`، `ON DELETE RESTRICT`، `finalize_student_attendance_atomic`، `attendance_enrollment_fk`. | `NOT RUN` | لا يوجد اتصال PostgreSQL/Supabase |
| **Attendance Engine & TOTP** | [tests/clean-rebuild/attendance-engine.test.ts](file:///c:/Users/khali/Desktop/hadarny/tests/clean-rebuild/attendance-engine.test.ts) | SHA-1 4 أرقام، فترة 20s، 4 خيارات حتمية بـ HMAC + Fisher-Yates، تدوير QR كل 30s، استهلاك تحدٍ أحادي الاستخدام، منع إعادة الاستخدام، طالب غير مسجل، رمز خاطئ، عزل `student_code` المشترك بين محاضرين، Idempotency. | `NOT RUN` | `node` / `vitest` غير متاحين |
| **Auth, Model A & Actions** | [tests/clean-rebuild/auth-and-actions.test.ts](file:///c:/Users/khali/Desktop/hadarny/tests/clean-rebuild/auth-and-actions.test.ts) | منع دخول الحساب المعلّق، السماح بتكرار `student_code` بين محاضرين، منع تعديل/حذف طالب محاضر آخر، حماية الحضور التاريخي عند الحذف، عزل `session_secrets` عند بدء الجلسة. | `NOT RUN` | `node` / `vitest` غير متاحين |
| **Build / TypeScript / Lint** | `next build`, `tsc --noEmit`, `eslint` | التحقق من البناء والأنواع وقواعد Next.js 16.2.2 | `NOT RUN` | `node_modules` و`node` غير مثبتين |
| **Visual Regression & Load Testing** | فحص المتصفح وهدف 900–3000 طالب | مطابقة لقطات UI قبل/بعد واختبار الضغط المتزامن | `NOT RUN` | يتطلب بيئة تشغيل حية وStaging |

---

## 2. خطوات التشغيل المطلوبة فور توفر البيئة (Checklist)
1. تشغيل `npm install` ثم `npx tsc --noEmit` و`npm run lint` و`npm run build`.
2. تشغيل اختبارات الوحدة والتكامل:
   `npx vitest run tests/clean-rebuild/attendance-engine.test.ts tests/clean-rebuild/auth-and-actions.test.ts`
3. إنشاء قاعدة محلية أو Staging نظيفة وفق [supabase/DATABASE-SETUP.md](file:///c:/Users/khali/Desktop/hadarny/supabase/DATABASE-SETUP.md)، ثم تشغيل [tests/database/clean-rebuild-rls.sql](file:///c:/Users/khali/Desktop/hadarny/tests/database/clean-rebuild-rls.sql).
4. تنفيذ معاينة بصرية لجميع المسارات (`/`, `/login`, `/signup`, `/admin`, `/admin/courses`, `/admin/students`, `/admin/attendance`, `/admin/analytics`, `/attend/[session_id]`) لمطابقة [UI-BASELINE.md](file:///c:/Users/khali/Desktop/hadarny/docs/clean-rebuild/UI-BASELINE.md)، ثم إجراء Load Test فعلي قبل اعتماد تحمل 900–3000 طالب.
