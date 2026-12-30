"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { Camera, CheckCircle2, KeyRound, Mail, ShieldCheck, User } from "lucide-react";
import { createBrowserSupabaseClient } from "@/lib/supabase/client";
import { useTerminology } from "@/components/terminology-provider";
import { PROFESSIONAL_TITLE_OPTIONS, type ProfessionalTitle } from "@/lib/terminology";
import { ChangePasswordSection } from "@/components/auth/change-password-section";
import { ModalDialog } from "@/components/ui/modal-dialog";
import { CorePageHeader } from "@/components/ui/core-bento";

export function InstructorSettingsPanel({
  initialName,
  initialEmail,
  initialAvatarUrl = null,
  emailConfirmedAt,
}: {
  initialName: string;
  initialEmail: string;
  initialAvatarUrl?: string | null;
  emailConfirmedAt: string | null;
}) {
  const router = useRouter();
  const { professionalTitle, setProfessionalTitle } = useTerminology();

  const [name, setName] = useState(initialName);
  const [avatarPreview, setAvatarPreview] = useState<string | null>(initialAvatarUrl);
  const [profileBusy, setProfileBusy] = useState(false);
  const [profileMsg, setProfileMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  const [newEmail, setNewEmail] = useState(initialEmail);
  const [emailBusy, setEmailBusy] = useState(false);
  const [emailMsg, setEmailMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  const [passwordModalOpen, setPasswordModalOpen] = useState(false);

  const initial = (name.trim() || initialEmail.trim() || "م").charAt(0);

  const handleAvatarChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      setProfileMsg({ type: "err", text: "يرجى اختيار ملف صورة صالح." });
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== "string") return;
      const img = new Image();
      img.onload = () => {
        const size = 128;
        const canvas = document.createElement("canvas");
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          setAvatarPreview(reader.result as string);
          return;
        }
        const minDim = Math.min(img.width, img.height);
        const sx = (img.width - minDim) / 2;
        const sy = (img.height - minDim) / 2;
        ctx.drawImage(img, sx, sy, minDim, minDim, 0, 0, size, size);
        setAvatarPreview(canvas.toDataURL("image/jpeg", 0.82));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (trimmed.length < 2) {
      setProfileMsg({ type: "err", text: "يجب أن يكون الاسم حرفين على الأقل." });
      return;
    }
    setProfileBusy(true);
    setProfileMsg(null);
    try {
      const supabase = createBrowserSupabaseClient();
      const { error } = await supabase.auth.updateUser({
        data: {
          full_name: trimmed,
          name: trimmed,
          ...(avatarPreview ? { avatar_url: avatarPreview } : {}),
        },
      });
      if (error) {
        setProfileMsg({ type: "err", text: error.message || "تعذر تحديث البيانات." });
      } else {
        window.dispatchEvent(
          new CustomEvent("hadarni-profile-updated", {
            detail: { name: trimmed, avatarUrl: avatarPreview },
          })
        );
        setProfileMsg({ type: "ok", text: "تم حفظ بيانات الحساب بنجاح." });
        router.refresh();
      }
    } catch {
      setProfileMsg({ type: "err", text: "حدث خطأ غير متوقع أثناء الحفظ." });
    } finally {
      setProfileBusy(false);
    }
  };

  const handleUpdateEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newEmail.trim();
    if (!trimmed || trimmed === initialEmail) {
      setEmailMsg({ type: "err", text: "أدخل بريداً إلكترونياً جديداً مختلفاً عن الحالي." });
      return;
    }
    setEmailBusy(true);
    setEmailMsg(null);
    try {
      const supabase = createBrowserSupabaseClient();
      const { error } = await supabase.auth.updateUser({ email: trimmed });
      if (error) {
        setEmailMsg({ type: "err", text: error.message || "تعذر تحديث البريد الإلكتروني." });
      } else {
        setEmailMsg({
          type: "ok",
          text: "تم إرسال رابط تأكيد إلى بريدك الإلكتروني الجديد لإتمام التغيير.",
        });
      }
    } catch {
      setEmailMsg({ type: "err", text: "حدث خطأ غير متوقع أثناء تحديث البريد." });
    } finally {
      setEmailBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <CorePageHeader
        title="إعدادات الحساب"
        description="تعديل بياناتك الشخصية، البريد الإلكتروني، حالة التوثيق، وكلمة المرور."
      />

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Card 1: Avatar & Basic Info */}
        <form
          onSubmit={handleSaveProfile}
          className="rounded-[22px] border border-[var(--hd-border)] bg-[var(--hd-surface)] p-6 space-y-5 text-start"
        >
          <div className="flex items-center gap-2 text-base font-extrabold">
            <User className="h-4 w-4 text-[var(--hd-accent)]" aria-hidden="true" />
            <h2>البيانات الشخصية والصورة</h2>
          </div>

          <div className="flex items-center gap-4">
            <div className="relative h-16 w-16 shrink-0 overflow-hidden rounded-full border border-[var(--hd-border)] bg-[var(--hd-accent-soft)] flex items-center justify-center text-xl font-extrabold text-[var(--hd-accent)]">
              {avatarPreview ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={avatarPreview} alt="معاينة الصورة الشخصية" className="h-full w-full object-cover" />
              ) : (
                <span>{initial}</span>
              )}
            </div>
            <div className="space-y-1.5">
              <label
                htmlFor="settings-avatar-input"
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-[var(--hd-border)] bg-[var(--hd-surface-muted)] hover:bg-black/5 dark:hover:bg-white/10 px-4 py-2 text-xs font-bold transition"
              >
                <Camera className="h-3.5 w-3.5" aria-hidden="true" />
                <span>تغيير الصورة</span>
              </label>
              <input
                id="settings-avatar-input"
                type="file"
                accept="image/*"
                onChange={handleAvatarChange}
                className="sr-only"
              />
              <p className="text-[11px] text-[var(--hd-text-muted)]">
                PNG أو JPG بحد أقصى 2 ميجابايت
              </p>
            </div>
          </div>

          <div className="space-y-2">
            <label htmlFor="settings-full-name" className="block text-xs font-bold">
              الاسم الكامل
            </label>
            <input
              id="settings-full-name"
              type="text"
              required
              minLength={2}
              maxLength={120}
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="hd-input w-full min-h-[44px] rounded-2xl px-4 text-sm"
            />
          </div>

          <div className="space-y-2">
            <label htmlFor="settings-professional-title" className="block text-xs font-bold">
              المهنة <span className="font-normal text-[var(--hd-text-muted)]">(لتخصيص الواجهة)</span>
            </label>
            <select
              id="settings-professional-title"
              value={professionalTitle}
              onChange={(e) => setProfessionalTitle(e.target.value as ProfessionalTitle)}
              className="hd-input w-full min-h-[44px] rounded-2xl px-4 text-sm font-semibold"
            >
              {PROFESSIONAL_TITLE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label} — {opt.hint}
                </option>
              ))}
            </select>
          </div>

          {profileMsg && (
            <p
              role={profileMsg.type === "err" ? "alert" : "status"}
              className={`rounded-2xl px-4 py-2.5 text-xs font-bold ${
                profileMsg.type === "ok"
                  ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                  : "bg-red-500/15 text-red-600 dark:text-red-400"
              }`}
            >
              {profileMsg.text}
            </p>
          )}

          <button
            type="submit"
            disabled={profileBusy}
            className="w-full min-h-[44px] rounded-full hd-btn-primary text-sm font-bold disabled:opacity-50"
          >
            {profileBusy ? "جاري الحفظ..." : "حفظ التغييرات"}
          </button>
        </form>

        {/* Card 2: Email, Verification & Security */}
        <div className="space-y-6">
          <form
            onSubmit={handleUpdateEmail}
            className="rounded-[22px] border border-[var(--hd-border)] bg-[var(--hd-surface)] p-6 space-y-4 text-start"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-base font-extrabold">
                <Mail className="h-4 w-4 text-[var(--hd-accent)]" aria-hidden="true" />
                <h2>البريد الإلكتروني والتوثيق</h2>
              </div>
              <span
                className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-[11px] font-bold ${
                  emailConfirmedAt
                    ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                    : "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                }`}
              >
                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{emailConfirmedAt ? "حساب موثّق" : "بانتظار التوثيق"}</span>
              </span>
            </div>

            <div className="space-y-2">
              <label htmlFor="settings-email" className="block text-xs font-bold">
                البريد الإلكتروني
              </label>
              <input
                id="settings-email"
                type="email"
                dir="ltr"
                required
                value={newEmail}
                onChange={(e) => setNewEmail(e.target.value)}
                className="hd-input w-full min-h-[44px] rounded-2xl px-4 text-sm text-start"
              />
            </div>

            {emailMsg && (
              <p
                role={emailMsg.type === "err" ? "alert" : "status"}
                className={`rounded-2xl px-4 py-2.5 text-xs font-bold ${
                  emailMsg.type === "ok"
                    ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                    : "bg-red-500/15 text-red-600 dark:text-red-400"
                }`}
              >
                {emailMsg.text}
              </p>
            )}

            <button
              type="submit"
              disabled={emailBusy}
              className="w-full min-h-[44px] rounded-full border border-[var(--hd-border)] bg-[var(--hd-surface-muted)] hover:bg-black/5 dark:hover:bg-white/10 text-sm font-bold transition disabled:opacity-50"
            >
              {emailBusy ? "جاري التحديث..." : "تحديث البريد الإلكتروني"}
            </button>
          </form>

          <div className="rounded-[22px] border border-[var(--hd-border)] bg-[var(--hd-surface)] p-6 space-y-4 text-start">
            <div className="flex items-center gap-2 text-base font-extrabold">
              <ShieldCheck className="h-4 w-4 text-[var(--hd-accent)]" aria-hidden="true" />
              <h2>الأمان وكلمة المرور</h2>
            </div>
            <p className="text-xs text-[var(--hd-text-secondary)] leading-relaxed">
              يمكنك تغيير كلمة المرور الخاصة بحسابك مع إنهاء جميع الجلسات المفتوحة على الأجهزة الأخرى تلقائياً.
            </p>
            <button
              type="button"
              onClick={() => setPasswordModalOpen(true)}
              className="inline-flex w-full min-h-[44px] items-center justify-center gap-2 rounded-full border border-[var(--hd-border)] bg-[var(--hd-surface-muted)] hover:bg-black/5 dark:hover:bg-white/10 text-sm font-bold transition"
            >
              <KeyRound className="h-4 w-4" aria-hidden="true" />
              <span>تغيير كلمة المرور</span>
            </button>
          </div>
        </div>
      </div>

      {passwordModalOpen && (
        <ModalDialog
          ariaLabelledBy="settings-change-password-title"
          onClose={() => setPasswordModalOpen(false)}
          className="space-y-4"
        >
          <h2 id="settings-change-password-title" className="text-lg font-extrabold font-heading">
            تغيير كلمة المرور
          </h2>
          <ChangePasswordSection onCancel={() => setPasswordModalOpen(false)} />
        </ModalDialog>
      )}
    </div>
  );
}
