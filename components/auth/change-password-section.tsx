"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { LoadingSpinner } from "@/components/ui/loading";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  MODAL_CANCEL_BUTTON_CLASS,
  MODAL_INPUT_CLASS,
} from "@/components/ui/modal-dialog";
import { changePasswordAction } from "@/app/login/actions";

export function ChangePasswordSection({
  onCancel,
}: {
  onCancel?: () => void;
}) {
  const [state, action, isPending] = useActionState(changePasswordAction, undefined);

  return (
    <form action={action} className="mt-4 space-y-3">
      <div className="space-y-1.5">
        <Label htmlFor="currentPassword">كلمة المرور الحالية</Label>
        <Input
          id="currentPassword"
          name="currentPassword"
          type="password"
          autoComplete="current-password"
          required
          className={MODAL_INPUT_CLASS}
        />
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="newPassword">كلمة المرور الجديدة</Label>
        <Input
          id="newPassword"
          name="newPassword"
          type="password"
          autoComplete="new-password"
          minLength={8}
          required
          className={MODAL_INPUT_CLASS}
        />
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="confirmNewPassword">تأكيد كلمة المرور الجديدة</Label>
        <Input
          id="confirmNewPassword"
          name="confirmPassword"
          type="password"
          autoComplete="new-password"
          minLength={8}
          required
          className={MODAL_INPUT_CLASS}
        />
      </div>

      {state?.success ? (
        <div
          role="status"
          className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-3 py-2 text-xs font-semibold text-emerald-800 dark:text-emerald-200"
        >
          {state.success}
        </div>
      ) : null}

      {state?.error ? (
        <div
          role="alert"
          className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs font-semibold text-rose-700 dark:text-rose-200"
        >
          {state.error}
        </div>
      ) : null}

      <div className="flex items-center justify-end gap-2 pt-2">
        {onCancel ? (
          <button
            type="button"
            onClick={onCancel}
            className={`min-h-[38px] rounded-xl px-4 py-2 text-xs font-bold transition ${MODAL_CANCEL_BUTTON_CLASS}`}
          >
            إغلاق
          </button>
        ) : null}
        <Button
          type="submit"
          className="min-h-[38px] inline-flex items-center justify-center gap-2 text-xs font-bold"
          disabled={isPending}
          aria-busy={isPending}
        >
          {isPending && <LoadingSpinner size="sm" />}
          <span>{isPending ? "جاري التحديث..." : "تحديث كلمة المرور"}</span>
        </Button>
      </div>
    </form>
  );
}
