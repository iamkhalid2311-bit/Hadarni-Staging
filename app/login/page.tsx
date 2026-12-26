import { LoginForm } from "@/components/auth/login-form";
import { normalizeSafeRedirectPath, ROUTES } from "@/lib/routes";

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  const sp = await searchParams;
  const rawNext = typeof sp?.next === "string" ? sp.next : "";
  const safeNext = rawNext
    ? normalizeSafeRedirectPath(
        rawNext,
        [ROUTES.platformAdmin, ROUTES.instructor, ROUTES.student, "/attend"],
        ""
      )
    : "";

  return (
    <div className="flex-1">
      <main className="mx-auto flex min-h-[70vh] w-full max-w-6xl items-center justify-center px-4 py-10 sm:px-6 lg:px-8">
        <LoginForm initialNext={safeNext} />
      </main>
    </div>
  );
}
