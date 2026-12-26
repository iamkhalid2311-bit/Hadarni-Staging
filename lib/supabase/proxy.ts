import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { supabaseAnonKey, supabaseUrl } from "@/lib/supabase/config";
import { buildLoginRedirectUrl, matchesAllowedPrefix } from "@/lib/routes";

const PROTECTED_PAGE_PREFIXES = [
  "/platform-admin",
  "/instructor",
  "/admin",
  "/platform",
] as const;

export async function updateSession(request: NextRequest) {
  let supabaseResponse = NextResponse.next({
    request,
  });

  if (!supabaseUrl || !supabaseAnonKey) {
    return supabaseResponse;
  }

  const supabase = createServerClient(supabaseUrl, supabaseAnonKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
        supabaseResponse = NextResponse.next({
          request,
        });
        cookiesToSet.forEach(({ name, value, options }) =>
          supabaseResponse.cookies.set(name, value, options)
        );
      },
    },
  });

  // Always call getUser() immediately after creating the client so Supabase SSR
  // refreshes expired tokens safely and validates against the Auth server.
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const pathname = request.nextUrl.pathname;

  if (!user && matchesAllowedPrefix(pathname, PROTECTED_PAGE_PREFIXES)) {
    const loginTarget = buildLoginRedirectUrl(pathname, request.nextUrl.searchParams);
    const redirectUrl = request.nextUrl.clone();
    const qIndex = loginTarget.indexOf("?");
    if (qIndex === -1) {
      redirectUrl.pathname = loginTarget;
      redirectUrl.search = "";
    } else {
      redirectUrl.pathname = loginTarget.slice(0, qIndex);
      redirectUrl.search = loginTarget.slice(qIndex);
    }
    return NextResponse.redirect(redirectUrl);
  }

  return supabaseResponse;
}
