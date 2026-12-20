# دليل إعداد وتشغيل قاعدة البيانات الجديدة من الصفر (`DATABASE-SETUP`)

هذا هو **المسار الرسمي الوحيد** لإنشاء قاعدة بيانات **حضّرني | Hadarni** النظيفة (Model A — Multi-Tenant SaaS) محلياً أو على بيئة Staging.

---

## 1. ترتيب التنفيذ الرسمي لملفات SQL

نفّذ الملفات الخمسة التالية بالترتيب الدقيق على مشروع Supabase نظيف (أو قاعدة PostgreSQL محلية مع Supabase Auth):

1. [supabase/schema/00_extensions.sql](file:///c:/Users/khali/Desktop/hadarny/supabase/schema/00_extensions.sql) — تفعيل الإضافات (`pgcrypto`).
2. [supabase/schema/01_tables.sql](file:///c:/Users/khali/Desktop/hadarny/supabase/schema/01_tables.sql) — الجداول الـ 12 والمفاتيح المركبة والفهارس.
3. [supabase/schema/02_functions_triggers.sql](file:///c:/Users/khali/Desktop/hadarny/supabase/schema/02_functions_triggers.sql) — الدوال المحصّنة والـ Triggers والـ Atomic RPCs.
4. [supabase/schema/03_rls_grants.sql](file:///c:/Users/khali/Desktop/hadarny/supabase/schema/03_rls_grants.sql) — تفعيل RLS، سحب الصلاحيات، المنح الدقيق للأعمدة، وإعداد Realtime.
5. [supabase/migrations/20261212_r2_3_security_hardening.sql](file:///c:/Users/khali/Desktop/hadarny/supabase/migrations/20261212_r2_3_security_hardening.sql) — ترقية R2.3 (إغلاق الكتابة المباشرة على `attendance` و`sessions`، الحضور اليدوي الموثق عبر `instructor_record_manual_attendance`، قيد جلسة نشطة واحدة لكل محاضر، إخفاء `device_fingerprint` الخام، واشتراط `service_role` الصريح).
6. [supabase/migrations/20261212_r2_3_1_security_review_fixes.sql](file:///c:/Users/khali/Desktop/hadarny/supabase/migrations/20261212_r2_3_1_security_review_fixes.sql) — ترقية R2.3.1 (سحب صلاحيات الأعمدة صراحةً على `students.device_fingerprint` وأعمدة الكتابة في `attendance` و`attendance_audit_logs` و`sessions`).
7. [supabase/migrations/20261212_r2_3_2_final_security_corrections.sql](file:///c:/Users/khali/Desktop/hadarny/supabase/migrations/20261212_r2_3_2_final_security_corrections.sql) — ترقية R2.3.2 (إلغاء جميع صلاحيات `PUBLIC` و`anon` على كافة الجداول والأعمدة وجميع دوال `public`، مع قفل الصلاحيات الافتراضية).
8. [supabase/migrations/20261212_r2_3_3_final_security_closure.sql](file:///c:/Users/khali/Desktop/hadarny/supabase/migrations/20261212_r2_3_3_final_security_closure.sql) — ترقية الإغلاق النهائي R2.3.3 (`ALTER DEFAULT PRIVILEGES` العالمية وعلى مستوى `public` لجميع الأدوار المالكة، وتنظيف صلاحيات الـ Views/Sequences/Functions غير التابعة للـ Extensions).
9. [supabase/migrations/20261218_r2_3_9_supabase_cloud_grants_and_claims.sql](file:///c:/Users/khali/Desktop/hadarny/supabase/migrations/20261218_r2_3_9_supabase_cloud_grants_and_claims.sql) — ترقية التوافق مع Supabase Cloud (`GRANT` صريح لـ `service_role` على الجداول الـ 13 ودعم `request.jwt.claims` الحديث في PostgREST v12+ ومفاتيح `sb_secret_*`).
10. [supabase/migrations/20261220_r3_1_course_enrollment_soft_removal.sql](file:///c:/Users/khali/Desktop/hadarny/supabase/migrations/20261220_r3_1_course_enrollment_soft_removal.sql) — ترقية R3.1 (إضافة `removed_at TIMESTAMPTZ NULL` على `course_enrollments`، إعادة التفعيل عند إعادة القيد، وحظر التسجيل للقيود المُزالة مع حفظ الحضور التاريخي).
11. [supabase/schema/04_verify_bootstrap.sql](file:///c:/Users/khali/Desktop/hadarny/supabase/schema/04_verify_bootstrap.sql) — فحص ما بعد الإنشاء (للقراءة فقط).

### مثال عبر `psql` (محلياً أو Staging)
```bash
psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f supabase/schema/00_extensions.sql
psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f supabase/schema/01_tables.sql
psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f supabase/schema/02_functions_triggers.sql
psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f supabase/schema/03_rls_grants.sql
psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f supabase/migrations/20261212_r2_3_security_hardening.sql
psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f supabase/migrations/20261212_r2_3_1_security_review_fixes.sql
psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f supabase/migrations/20261212_r2_3_2_final_security_corrections.sql
psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f supabase/migrations/20261212_r2_3_3_final_security_closure.sql
psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f supabase/migrations/20261218_r2_3_9_supabase_cloud_grants_and_claims.sql
psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f supabase/migrations/20261220_r3_1_course_enrollment_soft_removal.sql
psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f supabase/schema/04_verify_bootstrap.sql
```

*(في Supabase SQL Editor: انسخ المحتوى بالترتيب نفسه من `00` إلى `04` وشغّله داخل مشروع Staging/Local فقط، ولا تستعمل Production إلا بعد اجتياز اختبارات Gate E بالكامل.)*

---

## 2. تهيئة أول مالك للمنصة (`Platform Owner Bootstrap`)

1. ينشئ المالك حسابه أولاً عبر المصادقة (أو Supabase Auth Dashboard) للحصول على `user_id` من `auth.users`.
2. ينفّذ مالك قاعدة البيانات (`postgres` عبر SQL Editor) مرة واحدة فقط:
   ```sql
   INSERT INTO public.platform_admins (user_id, is_active, created_by)
   VALUES ('<OWNER_AUTH_USER_UUID>', TRUE, '<OWNER_AUTH_USER_UUID>');
   ```

---

## 3. متغيرات البيئة المطلوبة للتطبيق (`.env.local`)

```env
NEXT_PUBLIC_SUPABASE_URL=https://<your-staging-ref>.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=<your-anon-key>
SUPABASE_SERVICE_ROLE_KEY=<server-only-service-role-key>
ATTENDANCE_HMAC_SECRET=<strong-random-32-byte-hex-secret>

# Reverse Proxy / Trusted Client IP Configuration (Fail Closed by Default)
# - Vercel: sets VERCEL=1 automatically (reads x-vercel-forwarded-for)
# - Cloudflare: TRUSTED_PROXY_HEADER=cf-connecting-ip
# - Nginx (single header): TRUSTED_PROXY_HEADER=x-real-ip
# - Multi-hop Upstream Proxies Allowlist (X-Forwarded-For): TRUSTED_PROXY_IPS=203.0.113.55,10.0.0.5
# - Multi-hop Reverse Proxy Count (X-Forwarded-For): TRUSTED_PROXY_HOPS=1 (allowed: 1..10)
# - Strict Rejection when no trusted IP is resolved: STRICT_TRUSTED_PROXY=true
```

> **تنبيه أمان:** لا تضع `SUPABASE_SERVICE_ROLE_KEY` أو `ATTENDANCE_HMAC_SECRET` تحت بادئة `NEXT_PUBLIC_` ولا تستورد `lib/supabase/admin.ts` في أي Client Component.
>
> **متطلب بنية تحتية إلزامي (Origin Lockdown):** لا يستطيع التطبيق وحده ضمان صدق ترويسات الـ Proxy إذا أمكن الوصول إلى خادم التطبيق (Origin) مباشرةً متجاوزاً الـ Reverse Proxy. يجب تقييد جدار حماية الخادم/الشبكة ليقبل الطلبات **فقط** من عناوين/نفق Cloudflare أو Nginx أو Vercel المعتمد.

---

## 4. تشغيل اختبارات قاعدة البيانات (Staging / Local)

بعد إتمام الإنشاء والـ Migrations بالترتيب، شغّل حزم اختبارات PostgreSQL في معاملات اختبارية غير دائمة (`BEGIN; ... ROLLBACK;`):
- [tests/database/clean-rebuild-rls.sql](file:///c:/Users/khali/Desktop/hadarny/tests/database/clean-rebuild-rls.sql)
- [tests/database/session-start-rls.sql](file:///c:/Users/khali/Desktop/hadarny/tests/database/session-start-rls.sql)
- [tests/database/r2_3_hardening_rls.sql](file:///c:/Users/khali/Desktop/hadarny/tests/database/r2_3_hardening_rls.sql)
- [tests/database/r2_3_1_privileges_and_concurrency.sql](file:///c:/Users/khali/Desktop/hadarny/tests/database/r2_3_1_privileges_and_concurrency.sql)
- [tests/database/r2_3_2_public_and_acl_audit.sql](file:///c:/Users/khali/Desktop/hadarny/tests/database/r2_3_2_public_and_acl_audit.sql)
- [tests/database/r2_3_3_final_closure.sql](file:///c:/Users/khali/Desktop/hadarny/tests/database/r2_3_3_final_closure.sql)
- اختبارات التزامن ثنائية الاتصال: [tests/concurrency-race.md](file:///c:/Users/khali/Desktop/hadarny/tests/concurrency-race.md)

### تحقق مسؤول قاعدة البيانات على Staging من الصلاحيات الافتراضية (`pg_default_acl`)
في حال وجود أدوار إدارية عليا (مثل `supabase_admin` في بيئات Supabase المُدارة) لم يكن المنفّذ عضواً فيها أثناء تشغيل Migration `R2.3.3`، شغّل الاستعلام التالي للتحقق من تغطية كل دور ينشئ كائنات داخل `public`:
```sql
SELECT
  pg_catalog.pg_get_userbyid(d.defaclrole) AS creator_role,
  CASE d.defaclnamespace WHEN 0 THEN '<GLOBAL>' ELSE n.nspname::TEXT END AS schema_scope,
  d.defaclobjtype AS object_type,
  d.defaclacl AS default_acl
FROM pg_catalog.pg_default_acl d
LEFT JOIN pg_catalog.pg_namespace n ON n.oid = d.defaclnamespace
WHERE d.defaclnamespace = 0 OR n.nspname = 'public'
ORDER BY creator_role, schema_scope, object_type;
```
