"use client";

import { useActionState, useEffect, useRef } from "react";
import { createCourseAction } from "@/app/admin/actions";
import { Button } from "@/components/ui/button";
import { LoadingSpinner } from "@/components/ui/loading";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export function CreateCourseForm() {
  const [state, action, isPending] = useActionState(createCourseAction, undefined);
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (state?.success) {
      formRef.current?.reset();
    }
  }, [state]);

  return (
    <div className="hd-surface p-5 sm:p-6 rounded-2xl text-start">
      <h2 className="text-lg font-extrabold font-heading text-slate-900 dark:text-slate-50 mb-1">
        إضافة مادة جديدة
      </h2>
      <p className="text-xs text-slate-500 dark:text-slate-400 mb-4">
        أنشئ مقرراً جديداً لإدارة طلابه وجلسات الحضور.
      </p>
      
      <form action={action} ref={formRef} className="space-y-4">
        <div className="space-y-2">
          <Label htmlFor="title" className="text-sm font-bold">
            اسم المادة
          </Label>
          <Input 
            id="title" 
            name="title" 
            required 
            placeholder="مثال: مقدمة في البرمجة"
            className="hd-input min-h-[42px] rounded-[10px]"
          />
        </div>

        <div className="space-y-2">
          <Label htmlFor="code" className="text-sm font-bold">
            كود المادة (اختياري)
          </Label>
          <Input 
            id="code" 
            name="code" 
            dir="ltr"
            placeholder="CS101"
            className="hd-input min-h-[42px] rounded-[10px] text-start font-mono"
          />
        </div>

        {state?.error && (
          <p
            role="alert"
            className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs font-semibold text-rose-700 dark:text-rose-200"
          >
            {state.error}
          </p>
        )}
        {state?.success && (
          <p
            role="status"
            className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-3 py-2 text-xs font-semibold text-emerald-800 dark:text-emerald-200"
          >
            تم إضافة المادة بنجاح!
          </p>
        )}

        <Button
          type="submit"
          disabled={isPending}
          aria-busy={isPending}
          className="hd-btn-primary w-full min-h-[44px] rounded-[10px] text-sm font-bold inline-flex items-center justify-center gap-2"
        >
          {isPending && <LoadingSpinner size="sm" />}
          <span>{isPending ? "جاري الإضافة..." : "إضافة المادة"}</span>
        </Button>
      </form>
    </div>
  );
}
