import { LoginForm } from "@/components/auth/login-form";
import { normalizeSafeRedirectPath, ROUTES } from "@/lib/routes";

const AUTH_ERROR_MESSAGES: Record<string, string> = {
  expired:
    "انتهت صلاحية رابط تأكيد البريد الإلكتروني أو تم استخدامه مسبقاً. يمكنك تسجيل الدخول أو إنشاء طلب جديد.",
  invalid:
    "رابط تأكيد البريد الإلكتروني غير صالح. يرجى التأكد من استخدام الرابط الصحيح أو تسجيل الدخول.",
  suspended: "تم تعليق حسابك من قبل إدارة المنصة. يرجى التواصل مع الإدارة.",
  unregistered: "هذا الحساب غير مسجل في المنظومة.",
};

const CONFIRMED_STATUS_MESSAGES: Record<string, string> = {
  "1": "تم تأكيد بريدك الإلكتروني بنجاح. يمكنك الآن تسجيل الدخول.",
  external_browser:
    "تم فتح رابط التأكيد من متصفح أو جهاز خارجي. إذا تم تأكيد بريدك الإلكتروني بنجاح، يرجى تسجيل الدخول بالبريد الإلكتروني وكلمة المرور للمتابعة.",
};

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; authError?: string; confirmed?: string }>;
}) {
  const sp = await searchParams;
  const rawNext = typeof sp?.next === "string" ? sp.next : "";
  const safeNext = rawNext
    ? normalizeSafeRedirectPath(
        rawNext,
        [ROUTES.platformAdmin, ROUTES.instructor, "/attend"],
        ""
      )
    : "";

  const authErrorKey = typeof sp?.authError === "string" ? sp.authError.trim() : "";
  const confirmedKey = typeof sp?.confirmed === "string" ? sp.confirmed.trim() : "";

  const authErrorMessage = AUTH_ERROR_MESSAGES[authErrorKey] ?? "";
  const confirmedNotice = CONFIRMED_STATUS_MESSAGES[confirmedKey] ?? "";

  return (
    <div className="flex-1">
      <main className="mx-auto flex min-h-[70vh] w-full max-w-6xl items-center justify-center px-4 py-10 sm:px-6 lg:px-8">
        <LoginForm
          initialNext={safeNext}
          authErrorMessage={authErrorMessage}
          confirmedNotice={confirmedNotice}
        />
      </main>
    </div>
  );
}
