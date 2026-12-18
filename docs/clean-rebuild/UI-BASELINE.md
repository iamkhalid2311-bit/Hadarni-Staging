# المرجع البصري للواجهة (`UI-BASELINE`)

> **بوابة الجودة:** **Gate A — UI Baseline Documented**
> **تنبيه بيئي مهم:** تعذّر تشغيل خادم التطوير (`next dev`) أو التقاط لقطات شاشة بصرية (`Screenshots / Visual Regression`) لأن `node_modules` غير مثبتة و`node`/`npm` غير متاحين في بيئة التنفيذ. لا يُدّعى تشغيل اختبارات بصرية. تم توثيق كل صفحة ومكون وحالة مرئية مباشرة من ملفات `.tsx` و`.css`.

---

## 1. ثوابت التصميم والهوية البصرية المحمية (Protected Visual System)

- **اللغة والاتجاه:** `lang="ar"`, `dir="rtl"` في [app/layout.tsx](file:///c:/Users/khali/Desktop/hadarny/app/layout.tsx#L31-L32).
- **الخطوط:** Google Fonts `Tajawal` (`--font-sans`) و`Amiri` (`--font-amiri`)، و`font-heading` مربوطة بـ `--font-sans` في [app/globals.css](file:///c:/Users/khali/Desktop/hadarny/app/globals.css#L10-L12).
- **نظام الألوان والثيم (`next-themes` `class`):**
  - الوضع الفاتح (`Soul`): خلفية `#fdfbf7` (`--soul-bg`)، نص `#2c1e16` (`--soul-fg`)، أساسي `#2563eb` (`--primary`)، تدمير `#dc2626`.
  - الوضع الداكن (`Machine`) + تدرج الخلفية الثابت (`radial-gradient`) في `RootLayout` + فئة `.glass-panel` (`backdrop-blur`, `--shadow-glass`).
- **الأصول والمكونات المشتركة المستخدمة فعلياً:**
  - [components/theme-provider.tsx](file:///c:/Users/khali/Desktop/hadarny/components/theme-provider.tsx) و[components/theme-toggle.tsx](file:///c:/Users/khali/Desktop/hadarny/components/theme-toggle.tsx).
  - [components/ui/button.tsx](file:///c:/Users/khali/Desktop/hadarny/components/ui/button.tsx), [card.tsx](file:///c:/Users/khali/Desktop/hadarny/components/ui/card.tsx), [input.tsx](file:///c:/Users/khali/Desktop/hadarny/components/ui/input.tsx), [label.tsx](file:///c:/Users/khali/Desktop/hadarny/components/ui/label.tsx).
  - [components/auth/login-form.tsx](file:///c:/Users/khali/Desktop/hadarny/components/auth/login-form.tsx), [components/auth/signup-form.tsx](file:///c:/Users/khali/Desktop/hadarny/components/auth/signup-form.tsx), [components/admin/create-course-form.tsx](file:///c:/Users/khali/Desktop/hadarny/components/admin/create-course-form.tsx).

---

## 2. جرد الصفحات وحالات الواجهة ومسارات الاستخدام

| المسار (`Route`) | الملف | المظهر والبنية المحمية | حالات الواجهة الموثقة (`UI States`) |
| :--- | :--- | :--- | :--- |
| `/` | [app/page.tsx](file:///c:/Users/khali/Desktop/hadarny/app/page.tsx) | عنوان `حضّرني` (`text-6xl sm:text-8xl font-heading text-blue-600`)، وصف مختصر، زرّا `تسجيل الدخول` (`/login`) و`إنشاء حساب جديد` (`/signup`)، و`ThemeToggle` في أعلى اليسار. | افتراضي فاتح / داكن + تجاوب شاشات الهاتف والحاسوب. |
| `/login` | [app/login/page.tsx](file:///c:/Users/khali/Desktop/hadarny/app/login/page.tsx) + [login-form.tsx](file:///c:/Users/khali/Desktop/hadarny/components/auth/login-form.tsx) | بطاقة زجاجية `max-w-md`، حقلا `email` و`password`، زر `دخول`، ورابط `/signup`. | (1) نقص متغيرات Supabase، (2) عادي، (3) جاري الإرسال (`جارِ تسجيل الدخول...`)، (4) رسالة خطأ (`state.error` باللون الوردي/الأحمر). |
| `/signup` | [app/signup/page.tsx](file:///c:/Users/khali/Desktop/hadarny/app/signup/page.tsx) + [signup-form.tsx](file:///c:/Users/khali/Desktop/hadarny/components/auth/signup-form.tsx) | بطاقة زجاجية `max-w-md`، حقول `name` و`email` و`password`، زر `إنشاء حساب`، ورابط `/login`. | (1) نقص متغيرات البيئة، (2) عادي، (3) جاري الإرسال (`جاري إنشاء الحساب...`)، (4) رسالة خطأ أو تفعيل البريد. |
| `/admin` (Layout) | [app/admin/layout.tsx](file:///c:/Users/khali/Desktop/hadarny/app/admin/layout.tsx) | شريط علوي ثابت (`h-16 max-w-6xl backdrop-blur-xl`)، شعار `حضّرني | لوحة التحكم`، روابط `الرئيسية`, `المواد الدراسية`, `الطلاب`, `الجلسات (التحضير)`, `التحليلات`, و`ThemeToggle`. | محاضر مسجل نشط (عرض لوحة التحكم) / غير مصرح أو معلّق (تحويل `/login`). |
| `/admin` | [app/admin/page.tsx](file:///c:/Users/khali/Desktop/hadarny/app/admin/page.tsx) | ترحيب `مرحباً، {name}` + زر `تسجيل الخروج` (`variant="destructive"`) + بطاقتان: `بيانات الحساب` و`نظام حضّرني مفعل`. | عرض بيانات المحاضر وحالة الخروج. |
| `/admin/courses` | [app/admin/courses/page.tsx](file:///c:/Users/khali/Desktop/hadarny/app/admin/courses/page.tsx) + [create-course-form.tsx](file:///c:/Users/khali/Desktop/hadarny/components/admin/create-course-form.tsx) | تخطيط `lg:grid-cols-3`: نموذج إضافة مادة (`اسم المادة`, `كود المادة`) + شبكة بطاقات المواد مع عداد الطلاب ورابط `إدارة الجلسات ->`. | (1) قائمة فارغة (`لا يوجد مواد حالياً...`)، (2) عرض البطاقات، (3) نجاح/خطأ إنشاء مادة. |
| `/admin/students` | [app/admin/students/page.tsx](file:///c:/Users/khali/Desktop/hadarny/app/admin/students/page.tsx) | ترويسة `إدارة الطلاب`، قسم رفع Excel (اختيار مادة + حقل ملف `.xlsx/.xls/.csv`)، شريط البحث + زر `تصدير Excel`، جدول 7 أعمدة (`#`, `الكود الجامعي`, `اسم الطالب`, `الفرقة`, `بصمة الجهاز`, `ملاحظات`, `إجراءات`: `ريست`/`حذف`) + عداد سفلي. | (1) جاري التحميل، (2) قائمة فارغة / نتائج بحث فارغة، (3) تعديل الملاحظات المباشر، (4) رفع/خطأ/نجاح Excel، (5) شارة `مسجل`/`غير مسجل` للبصمة. |
| `/admin/attendance` | [app/admin/attendance/page.tsx](file:///c:/Users/khali/Desktop/hadarny/app/admin/attendance/page.tsx) | **قبل البدء:** بطاقة اختيار المادة + زر `بدء الجلسة وعرض QR`. **أثناء التشغيل:** `grid-cols-2` يحوي بطاقة Projector (`الجلسة قيد التشغيل`، `QRCodeSVG` 300px، `otp` بخط monospace `text-6xl`، زر `إنهاء الجلسة وإغلاق التحضير`) + بطاقة `المحضر اللحظي` (عداد + قائمة خضراء Realtime). | (1) بدون جلسة نشطة، (2) جلسة نشطة بدون حضور، (3) تحديثات Realtime للحاضرين وتدوير OTP كل 20 ثانية (استطلاع خادمي كل 5 ثوانٍ). |
| `/admin/analytics` | [app/admin/analytics/page.tsx](file:///c:/Users/khali/Desktop/hadarny/app/admin/analytics/page.tsx) | 3 بطاقات زجاجية (`إجمالي الطلاب` أزرق، `إجمالي المواد` أخضر، `الجلسات المكتملة` بنفسجي). | عرض الأعداد الإحصائية الخاصة بالمحاضر فقط. |
| `/attend/[session_id]` | [app/attend/[session_id]/page.tsx](file:///c:/Users/khali/Desktop/hadarny/app/attend/[session_id]/page.tsx) | بطاقة `max-w-md` وسط الشاشة: إدخال `الكود الجامعي` ثم عرض 4 أزرار خيارات OTP (`grid-cols-2`) مع زر `تغيير`. | (1) إدخال الكود، (2) 4 خيارات OTP، (3) تجميد مؤقت مع عد تنازلي بالثواني، (4) نجاح أخضر (`تم تسجيل الحضور بنجاح`)، (5) حظر أحمر (`تم الحظر من الجلسة`)، (6) خطأ جلسة مغلقة/غير مسجل. |

---

## 3. مسارات الاستخدام الأساسية المحمية (Core User Flows)
1. **مسار المحاضر:** `/` ← `/signup` (إنشاء حساب `active`) أو `/login` ← `/admin/courses` (إنشاء مادة) ← `/admin/students` (رفع كشف Excel، بحث، ملاحظات، ريست بصمة، حذف) ← `/admin/attendance` (فتح جلسة، عرض QR + OTP، متابعة المحضر اللحظي، إغلاق الجلسة) ← `/admin/analytics`.
2. **مسار الطالب:** مسح QR (`/attend/[session_id]`) ← إدخال الكود الجامعي ← اختيار الرقم المطابق لشاشة المدرج من 4 خيارات ← تأكيد خادمي ذري ← شاشة النجاح الخضراء (أو عداد التجميد / الحظر عند المحاولات الخاطئة).

> **قيد التعديل المسموح:** أي تعديل في ملفات `.tsx` خلال Clean Rebuild يقتصر حصراً على ربط البيانات/المعرفات (مثل تمرير `student.id` بدلاً من `student.student_code` للأفعال الخادمية في `app/admin/students/page.tsx` وتحديث استعلام `analytics/page.tsx` واسم دالة `requireActiveInstructor` في `admin/layout.tsx`) مع إبقاء الـ JSX، فئات Tailwind، الألوان، النصوص، والترتيب متطابقة تماماً.
