# تقرير التنظيف والأرشفة (`LEGACY-CLEANUP-REPORT`)

> **بوابة الجودة:** **Gate D — Legacy Cleanup Complete**
> **قاعدة السلامة:** لم يُحذف أي ملف إلا بعد التحقق في Gate A من وجود البديل النظيف أو ثبوت عدم وجود أي استيراد له في `app/`, `components/`, `lib/`.

---

## 1. الملفات التي تمت أرشفتها في `docs/archive/` (لم تُحذف)
| الملف الأصلي | المسار الجديد | السبب |
| :--- | :--- | :--- |
| `PHASE-1-DATABASE-SECURITY-PLAN.md` | [docs/archive/r6.1/PHASE-1-DATABASE-SECURITY-PLAN.md](file:///c:/Users/khali/Desktop/hadarny/docs/archive/r6.1/PHASE-1-DATABASE-SECURITY-PLAN.md) | حفظ مرجع Revision 6.1 المعتمد طبقاً للقاعدة 11 #1 |
| `supabase/migrations/phase-1-database-security-proposal.sql` | [docs/archive/r6.1/phase-1-database-security-proposal.sql](file:///c:/Users/khali/Desktop/hadarny/docs/archive/r6.1/phase-1-database-security-proposal.sql) | حفظ SQL Revision 6.1 المرجعي |
| `docs/staging-readiness/` | `docs/archive/r1-staging-readiness/` | حفظ حزمة R1 السابقة دون فقدان وثائق |

---

## 2. الملفات القديمة وغير المستخدمة التي حُذفت بالكامل
1. **مخططات ومسودات SQL المتعارضة (تم استبدالها بمسار `supabase/schema/` الموحد):**
   - `supabase/hadarni_schema.sql`
   - `supabase/migrate_add_notes.sql`
   - `supabase/step5_posts_schema.sql`
   - `supabase/phase1_security_hardening.sql`
   - `supabase/v01_student_isolation_fix.sql`
   - مجلد `supabase/migrations/` (بعد أرشفة مقترح R6.1).
2. **مكونات قالب قديم غير مستوردة من أي مسار (`0` مراجع نشطة):**
   - `components/art-carousel.tsx`
   - `components/back-button.tsx`
   - `components/home-content.tsx`
   - `components/reading-shell.tsx`
   - `components/site-footer.tsx`
   - `components/site-nav.tsx`
   - `components/tiptap-editor.tsx`
3. **اختبارات V-01 القديمة (مبنية على Global Student Identity و`is_approved` — استُبدلت باختبارات `Clean Rebuild`):**
   - `tests/security/rls-postgres.sql`
   - `tests/security/v01-isolation.test.ts`
   - `tests/security/server-actions.test.ts`

---

## 3. فحص المراجع المتبقية
- أُزيلت جميع مراجع `is_approved`, `requireApprovedInstructor`, `canInstructorReadStudent`, `canModifySensitiveStudentField`, `enroll_course_students_atomic`, و`reset_student_fingerprint` من كود التطبيق النشط وملفات SQL النشطة (ولا توجد إلا في الوثائق التاريخية تحت `docs/archive/` أو تقارير التدقيق).
- **تنبيه الحزم والأصول المتبقية:** حزم القالب القديم في `package.json` (`@tiptap/*`, `@dnd-kit/*`, `swiper`, `sanitize-html`) وأيقونات `public/*.svg` الافتراضية لم تُحذف قسراً لتجنب كسر تزامن `package-lock.json` في غياب `npm`.
