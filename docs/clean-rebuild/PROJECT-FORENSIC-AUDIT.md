# التدقيق الجنائي للمشروع وخريطة الاعتماديات (`PROJECT-FORENSIC-AUDIT`)

> **بوابة الجودة:** **Gate A — Audit Complete**
> **الحالة البيئية المرصودة عند البدء:**
> - **الفرع الحالي:** `fix-v01-student-isolation` (الأساس: `22f11da`). تعذّر إنشاء فرع جديد (`git checkout -b clean-rebuild`) داخل الـ sandbox بسبب قيد الصلاحيات على `.git/refs/heads/*.lock`.
> - **الأدوات:** `node_modules` غير موجود (`False`)، وأدوات `node` / `npm` / `pnpm` غير متوفرة في البيئة، ومجلد `node_modules/next/dist/docs/` غير موجود محلياً لعدم تثبيت الحزم؛ كما لا يوجد اتصال بقاعدة Supabase.
> - **تعديلات سابقة غير مدمجة في مسار العمل:** وُجدت تعديلات المرحلة الأمنية السابقة (`V-01` في `app/`, `lib/`, `tests/`, وملفات `PHASE-1-DATABASE-SECURITY-PLAN.md` و`phase-1-database-security-proposal.sql` و`docs/staging-readiness/`).

---

## 1. جرد المتغيرات البيئية والاعتماديات (`package.json` & `.env`)

### أ) متغيرات البيئة المستخدمة في الكود الفعلي
| المتغير | الاستخدام الفعلي | الموقع | السرية |
| :--- | :--- | :--- | :--- |
| `NEXT_PUBLIC_SUPABASE_URL` | عنوان مشروع Supabase للعميل والخادم | [lib/supabase/config.ts](file:///c:/Users/khali/Desktop/hadarny/lib/supabase/config.ts) | عام (Public) |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | مفتاح Anon للعميل وSSR | [lib/supabase/config.ts](file:///c:/Users/khali/Desktop/hadarny/lib/supabase/config.ts) | عام (Public) |
| `SUPABASE_SERVICE_ROLE_KEY` | عميل الإدارة الخادمي الحصري + احتياطي HMAC | [lib/supabase/admin.ts](file:///c:/Users/khali/Desktop/hadarny/lib/supabase/admin.ts), [lib/security.ts](file:///c:/Users/khali/Desktop/hadarny/lib/security.ts) | **سري للغاية — خادم فقط** |
| `ATTENDANCE_HMAC_SECRET` | مفتاح توقيع كوكي الجهاز وبصمات IP/Actor | [lib/security.ts](file:///c:/Users/khali/Desktop/hadarny/lib/security.ts#L33) | **سري للغاية — خادم فقط** |

### ب) اعتماديات `package.json` (Next.js `16.2.2`, React `19.2.4`, TypeScript `^5`)
- **أساسية مستخدمة في حضّرني:** `next` (`16.2.2`), `react`, `react-dom`, `@supabase/ssr`, `@supabase/supabase-js`, `otpauth`, `qrcode.react`, `xlsx`, `next-themes`, `lucide-react`, `clsx`, `tailwind-merge`, `class-variance-authority`, `@base-ui/react`, `tw-animate-css`, `shadcn`.
- **اعتماديات متبقية من قالب قديم (مربوطة بمكونات غير مستخدمة حالياً):** `@tiptap/*`, `@dnd-kit/*`, `swiper`, `sanitize-html`, `@types/sanitize-html`, `framer-motion`, `date-fns`. *(تنبيه: لم تُعدل في `package.json` لأن `npm`/`node` غير متاحين لإعادة توليد `package-lock.json` دون كسر التزامن؛ موثقة للمراجعة عند التثبيت).*

---

## 2. التصنيف الجنائي الشامل لجميع ملفات المستودع

### الفئة 1: ملفات يُحافظ عليها كما هي (UI / Assets / Config الأساسية — محمية التصميم)
| الملف | الوظيفة | المراجع / الارتباطات | سبب الحفاظ |
| :--- | :--- | :--- | :--- |
| [AGENTS.md](file:///c:/Users/khali/Desktop/hadarny/AGENTS.md), [CLAUDE.md](file:///c:/Users/khali/Desktop/hadarny/CLAUDE.md) | تعليمات Next.js للمشروع | قواعد بيئة العمل | إلزامية |
| [next.config.ts](file:///c:/Users/khali/Desktop/hadarny/next.config.ts), [tsconfig.json](file:///c:/Users/khali/Desktop/hadarny/tsconfig.json), [postcss.config.mjs](file:///c:/Users/khali/Desktop/hadarny/postcss.config.mjs), [tailwind.config.ts](file:///c:/Users/khali/Desktop/hadarny/tailwind.config.ts), [eslint.config.mjs](file:///c:/Users/khali/Desktop/hadarny/eslint.config.mjs), [components.json](file:///c:/Users/khali/Desktop/hadarny/components.json) | إعدادات البناء وTailwind وTypeScript | الإعدادات العامة للمشروع | الحفاظ على الثيم والبناء |
| [app/globals.css](file:///c:/Users/khali/Desktop/hadarny/app/globals.css), [app/layout.tsx](file:///c:/Users/khali/Desktop/hadarny/app/layout.tsx), [app/favicon.ico](file:///c:/Users/khali/Desktop/hadarny/app/favicon.ico) | خطوط `Tajawal` / `Amiri` وRTL والثيم | كل الصفحات | حماية التصميم الأساسي |
| [app/page.tsx](file:///c:/Users/khali/Desktop/hadarny/app/page.tsx), [app/login/page.tsx](file:///c:/Users/khali/Desktop/hadarny/app/login/page.tsx), [app/signup/page.tsx](file:///c:/Users/khali/Desktop/hadarny/app/signup/page.tsx) | الصفحة الرئيسية وصفحتا الدخول والتسجيل | المستخدمين | تصميم محمي 100% |
| [app/admin/page.tsx](file:///c:/Users/khali/Desktop/hadarny/app/admin/page.tsx), [app/admin/courses/page.tsx](file:///c:/Users/khali/Desktop/hadarny/app/admin/courses/page.tsx) | نظرة عامة وإدارة المواد | `createCourseAction`, `adminLogoutAction` | تصميم محمي 100% |
| [components/theme-provider.tsx](file:///c:/Users/khali/Desktop/hadarny/components/theme-provider.tsx), [components/theme-toggle.tsx](file:///c:/Users/khali/Desktop/hadarny/components/theme-toggle.tsx) | تبديل الوضع الداكن/الفاتح | `layout.tsx`, `page.tsx`, `admin/layout.tsx` | محمي |
| [components/auth/login-form.tsx](file:///c:/Users/khali/Desktop/hadarny/components/auth/login-form.tsx), [components/auth/signup-form.tsx](file:///c:/Users/khali/Desktop/hadarny/components/auth/signup-form.tsx), [components/admin/create-course-form.tsx](file:///c:/Users/khali/Desktop/hadarny/components/admin/create-course-form.tsx) | نماذج المصادقة وإنشاء المادة | `loginAction`, `signupAction`, `createCourseAction` | تصميم محمي |
| [components/ui/*](file:///c:/Users/khali/Desktop/hadarny/components/ui/button.tsx) (`button`, `card`, `input`, `label`, `select`, `textarea`) | مكونات shadcn/ui الأساسية | النماذج والواجهات | مكتبة UI قياسية |
| [lib/supabase/config.ts](file:///c:/Users/khali/Desktop/hadarny/lib/supabase/config.ts), [lib/supabase/client.ts](file:///c:/Users/khali/Desktop/hadarny/lib/supabase/client.ts), [lib/supabase/server.ts](file:///c:/Users/khali/Desktop/hadarny/lib/supabase/server.ts), [lib/supabase/admin.ts](file:///c:/Users/khali/Desktop/hadarny/lib/supabase/admin.ts), [lib/utils.ts](file:///c:/Users/khali/Desktop/hadarny/lib/utils.ts) | عملاء Supabase و`cn` | كل المشروع | سليمة ونظيفة (تحسن بالأنواع) |
| [proxy.ts](file:///c:/Users/khali/Desktop/hadarny/proxy.ts), [lib/supabase/proxy.ts](file:///c:/Users/khali/Desktop/hadarny/lib/supabase/proxy.ts) | Next.js 16 Proxy لتحديث جلسة Supabase وحماية `/admin` | طلبات SSR | متوافقة مبدئياً (تتحقق أيضاً من المسار) |

### الفئة 2: ملفات تحتاج تعديلاً تكاملياً فقط (مع الحفاظ التام على الواجهة/التجربة)
| الملف | الخلل / التبعية القديمة المرصودة | التعديل المطلوب |
| :--- | :--- | :--- |
| [app/admin/layout.tsx](file:///c:/Users/khali/Desktop/hadarny/app/admin/layout.tsx) | يستدعي `requireApprovedInstructor` (اسم قديم يرمز لـ `is_approved`). | تحديث الاستدعاء إلى `requireActiveInstructor()` فقط دون أي تعديل على JSX أو CSS. |
| [app/admin/analytics/page.tsx](file:///c:/Users/khali/Desktop/hadarny/app/admin/analytics/page.tsx) | يستدعي `requireApprovedInstructor` ويستعلم `course_enrollments.select("student_code")`. | استبدالها بـ `requireActiveInstructor()` و`select("student_id")` مع الحفاظ على نفس JSX والبطاقات. |
| [app/admin/students/page.tsx](file:///c:/Users/khali/Desktop/hadarny/app/admin/students/page.tsx) | يمرر `student_code` إلى `deleteStudentAction`, `resetFingerprintAction`, `updateStudentNotesAction`، ويربط صفوف React بـ `student_code`؛ لا يمرر `student.id`. | إضافة `id: string` لنوع `Student` وتمرير `s.id` لـ `delete`/`reset`/`notes` (مع استمرار عرض `s.student_code` في الجدول والتصدير والبحث كما هو 100%). |
| [app/admin/attendance/page.tsx](file:///c:/Users/khali/Desktop/hadarny/app/admin/attendance/page.tsx) | تعرض القائمة اللحظية وOTP (استطلاع كل 5 ثوانٍ لدوران TOTP كل 20 ثانية، وQR للجلسة). | الحفاظ التام على الواجهة والشكل؛ التأكد من توافق `AttendeeItem` وتحديث QR دوري إذا لزم دون تغيير شكل البطاقة أو الزر. |
| [app/attend/[session_id]/page.tsx](file:///c:/Users/khali/Desktop/hadarny/app/attend/[session_id]/page.tsx) | تجربة الطالب ذات الخيارات الـ 4؛ لا يُغيّر مظهرها ولا تدفقها. | الحفاظ على الواجهة 100%؛ مراجعة تطابق توقيع `getSessionOptions` و`submitAttendance` مع محرك الحضور المعاد بناؤه. |
| [lib/security.ts](file:///c:/Users/khali/Desktop/hadarny/lib/security.ts), [lib/totp.ts](file:///c:/Users/khali/Desktop/hadarny/lib/totp.ts) | تستقبل `studentCode` في التوقيع أو تعيد استخدام `hmacHash`؛ يجب عزل `studentId` و`instructorId` وإضافة `student_id` لربط التحدي والترتيب الحتمي. | تحديث بسيط لإضافة دوال/تحققات نظيفة لـ Model A مع الإبقاء على `SHA-1`، 4 أرقام، 20 ثانية. |

### الفئة 3: ملفات يجب إعادة بنائها بالكامل (Backend / Auth / Attendance / DB Schema)
| الملف | سبب إعادة البناء الكامل |
| :--- | :--- |
| [lib/auth.ts](file:///c:/Users/khali/Desktop/hadarny/lib/auth.ts) | مبني على نموذج `V-01` القديم (`is_approved`, `role`, `canInstructorReadStudent` بـ `studentCode`, استخدام `service_role` للموافقة). يُعاد بناؤه لـ Model A + `account_status ('active' \| 'suspended')` + `requireActiveInstructor()` + `requirePlatformAdmin()` + استخراج `instructor_id` من الجلسة حصراً. |
| [app/login/actions.ts](file:///c:/Users/khali/Desktop/hadarny/app/login/actions.ts) | يتحقق من `is_approved` ويمنع التسجيل الجديد. يُعاد بناؤه ليحقق التسجيل الذاتي المفتوح بحالة `active` ومنع المعلّق (`suspended`). |
| [app/admin/actions.ts](file:///c:/Users/khali/Desktop/hadarny/app/admin/actions.ts) | يستخدم `requireApprovedInstructor`؛ يُحدّث لاستخدام `requireActiveInstructor` وضمان العزل والمدخلات. |
| [app/admin/students/actions.ts](file:///c:/Users/khali/Desktop/hadarny/app/admin/students/actions.ts) | يعتمد كلياً على `student_code` عالمياً، `enroll_course_students_atomic` القديم، `reset_student_fingerprint(text)`، وحذف `attendance` المباشر (ممنوع). يُعاد بناؤه بالكامل حول `student.id` و`instructor_id` و`upload_course_students_model_a` و`instructor_reset_student_fingerprint(uuid)` وحماية سجلات الحضور التاريخية (`ON DELETE RESTRICT` + تعطيل `is_active = FALSE` أو حذف آمن فقط دون حضور). |
| [app/admin/attendance/actions.ts](file:///c:/Users/khali/Desktop/hadarny/app/admin/attendance/actions.ts) | يدرج `sessions` و`session_secrets` دون `instructor_id`. يُعاد بناؤه لتمرير `instructor_id` الموثق وحماية كل العمليات بحالة المحاضر النشط. |
| [app/actions/attendance.ts](file:///c:/Users/khali/Desktop/hadarny/app/actions/attendance.ts) | يعتمد على `student_code` في `students`, `course_enrollments`, `attendance`, `attendance_challenges` ولا يتحقق من `instructor_id` في ربط الجلسة بالطالب. يُعاد بناؤه بالكامل ليعمل عبر `session -> course_id & instructor_id -> students(instructor_id, student_code) -> student_id` ومع التحدي والـ Idempotency والحدود الموزعة. |
| **ملف/مسار SQL الرسمي الجديد** | إنشاء مسار موحد نظيف لإعادة إنشاء قاعدة البيانات من الصفر في `supabase/schema/` (مع توحيد الأنواع `lib/database.types.ts`). |

### الفئة 4: ملفات مرجعية يجب أرشفتها في `docs/archive/` (لا تُحذف!)
| الملف | سبب الأرشفة | الوجهة |
| :--- | :--- | :--- |
| [PHASE-1-DATABASE-SECURITY-PLAN.md](file:///c:/Users/khali/Desktop/hadarny/PHASE-1-DATABASE-SECURITY-PLAN.md) | وثيقة Revision 6.1 المرجعية | `docs/archive/r6.1/PHASE-1-DATABASE-SECURITY-PLAN.md` |
| [phase-1-database-security-proposal.sql](file:///c:/Users/khali/Desktop/hadarny/supabase/migrations/phase-1-database-security-proposal.sql) | SQL Revision 6.1 المرجعي | `docs/archive/r6.1/phase-1-database-security-proposal.sql` |

### الفئة 5: ملفات قديمة / غير مستخدمة جاهزة للحذف بعد بناء البديل (Legacy Elimination)
*(تم التحقق عبر البحث في كامل `app/`, `components/`, `lib/`, `tests/` من وجود **0 مراجع نشطة** لهذه الملفات قبل جدولة حذفها في Gate D)*:
1. **مخططات ومسوّدات SQL المتعارضة:**
   - [supabase/hadarni_schema.sql](file:///c:/Users/khali/Desktop/hadarny/supabase/hadarni_schema.sql) (النموذج القديم بلا عزل والسياسات المفتوحة `USING (true)` — يستبدله المخطط النظيف الموحد)
   - [supabase/migrate_add_notes.sql](file:///c:/Users/khali/Desktop/hadarny/supabase/migrate_add_notes.sql) (سياسة عامة قديمة على `students.notes`)
   - [supabase/step5_posts_schema.sql](file:///c:/Users/khali/Desktop/hadarny/supabase/step5_posts_schema.sql) (جدول `posts` من قالب غير مستخدم)
   - [supabase/phase1_security_hardening.sql](file:///c:/Users/khali/Desktop/hadarny/supabase/phase1_security_hardening.sql) (مسودة قديمة للـ Global `student_code`)
   - [supabase/v01_student_isolation_fix.sql](file:///c:/Users/khali/Desktop/hadarny/supabase/v01_student_isolation_fix.sql) (مسودة V-01 المرفوضة معمارياً لـ `is_approved` وGlobal Student Identity)
2. **مكونات قالب غير مستخدمة (`0` استيرادات من أي مسار في `app/`):**
   - [components/art-carousel.tsx](file:///c:/Users/khali/Desktop/hadarny/components/art-carousel.tsx)
   - [components/back-button.tsx](file:///c:/Users/khali/Desktop/hadarny/components/back-button.tsx) (مرتبط فقط بـ `reading-shell.tsx` غير المستخدم)
   - [components/home-content.tsx](file:///c:/Users/khali/Desktop/hadarny/components/home-content.tsx) (مسودة صفحة رئيسية قديمة لم يعد يستوردها `app/page.tsx`)
   - [components/reading-shell.tsx](file:///c:/Users/khali/Desktop/hadarny/components/reading-shell.tsx)
   - [components/site-footer.tsx](file:///c:/Users/khali/Desktop/hadarny/components/site-footer.tsx)
   - [components/site-nav.tsx](file:///c:/Users/khali/Desktop/hadarny/components/site-nav.tsx)
   - [components/tiptap-editor.tsx](file:///c:/Users/khali/Desktop/hadarny/components/tiptap-editor.tsx)
3. **اختبارات V-01 القديمة (تستبدل باختبارات Clean Rebuild في Gate E):**
   - [tests/security/rls-postgres.sql](file:///c:/Users/khali/Desktop/hadarny/tests/security/rls-postgres.sql)
   - [tests/security/v01-isolation.test.ts](file:///c:/Users/khali/Desktop/hadarny/tests/security/v01-isolation.test.ts)
   - [tests/security/server-actions.test.ts](file:///c:/Users/khali/Desktop/hadarny/tests/security/server-actions.test.ts)
4. **أصول غير مستخدمة من قالب `create-next-app` (`0` مراجع في الكود):**
   - `public/file.svg`, `public/globe.svg`, `public/next.svg`, `public/vercel.svg`, `public/window.svg` *(يُفضل الاحتفاظ أو التنظيف فقط بعد التأكد — تُراجع بحذر أو تُحذف بعد تأكيد 0 مراجع في `app/`, `components/`, `globals.css`)*.
5. **وثائق Staging R1 السابقة:** [docs/staging-readiness/](file:///c:/Users/khali/Desktop/hadarny/docs/staging-readiness/STAGING-READINESS-REPORT.md) — كانت مخصصة لخطة ترحيل `R6.1`؛ يمكن الإبقاء عليها مؤرشفة في `docs/archive/r1-staging-readiness/` أو توضيح أنها أُرشفت لصالح Clean Rebuild، وسنؤرشفها في `docs/archive/` بدلاً من حذف وثائق سابقة (طبقاً للقاعدة 11 #2: لا تحذف وثائق مهمة دون أرشفتها).

### الفئة 6: عناصر غير قابلة للتحقق الكامل دون بيئة تشغيل
- اختبارات التشغيل الفعلية على `Next.js 16.2.2` (`npm run build`, `tsc`, `eslint`, `vitest`) واختبارات لقطات المتصفح البصرية (`Playwright`) واختبارات PostgreSQL/Supabase الحية — متوقفة لغياب `node`/`npm` واتصال Supabase في بيئة العمل الحالية.
