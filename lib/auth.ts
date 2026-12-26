import { cache } from "react";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import { isValidUuid } from "@/lib/security";
import type { AccountStatus } from "@/lib/database.types";
import {
  evaluateSessionValidity,
  resolveSessionExpiresAtMs,
} from "@/lib/session-lifecycle";

export interface AuthenticatedInstructor {
  supabase: Awaited<ReturnType<typeof createServerSupabaseClient>>;
  userId: string;
  email: string | undefined;
  name: string;
  accountStatus: AccountStatus;
}

const getPerRequestVerifiedUser = cache(async () => {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.auth.getUser();
  return { supabase, user: data?.user ?? null, error };
});

const verifyActiveInstructorForRequest = cache(
  async (): Promise<
    | { ok: true; context: AuthenticatedInstructor }
    | { ok: false; error: string }
  > => {
    try {
      const { supabase, user, error } = await getPerRequestVerifiedUser();

      if (error || !user) {
        return { ok: false, error: "غير مصرح لك. يرجى تسجيل الدخول." };
      }

      const { data: instructor, error: instructorError } = await supabase
        .from("instructors")
        .select("id, name, account_status")
        .eq("id", user.id)
        .single();

      if (instructorError || !instructor) {
        return { ok: false, error: "الحساب غير مسجل كمحاضر في المنظومة." };
      }

      if (instructor.account_status !== "active") {
        return {
          ok: false,
          error: "تم تعليق حسابك من قبل إدارة المنصة. يرجى التواصل مع الدعم.",
        };
      }

      return {
        ok: true,
        context: {
          supabase,
          userId: user.id,
          email: user.email,
          name: instructor.name,
          accountStatus: "active",
        },
      };
    } catch (err) {
      console.error("[requireActiveInstructor] Verification failed:", err);
      return { ok: false, error: "تعذر التحقق من صلاحيات الجلسة." };
    }
  }
);

/**
 * Verifies the caller via Supabase Auth (`getUser()`) and confirms an active
 * (`account_status === 'active'`) instructor profile exists in `public.instructors`.
 * `userId` is always derived from the verified server session, never from client input.
 * Uses React `cache()` so repeated checks within a single server request deduplicate safely
 * without ever sharing state across requests or users.
 */
export async function requireActiveInstructor(): Promise<
  | { ok: true; context: AuthenticatedInstructor }
  | { ok: false; error: string }
> {
  if (typeof window !== "undefined") {
    throw new Error("requireActiveInstructor must only execute on the server.");
  }

  return verifyActiveInstructorForRequest();
}

const verifyPlatformAdminForRequest = cache(
  async (): Promise<
    | { ok: true; adminUserId: string; admin: ReturnType<typeof createAdminSupabaseClient> }
    | { ok: false; error: string }
  > => {
    try {
      const { user, error } = await getPerRequestVerifiedUser();
      if (error || !user) {
        return { ok: false, error: "غير مصرح لك." };
      }

      const admin = createAdminSupabaseClient();
      const { data: adminRow, error: adminErr } = await admin
        .from("platform_admins")
        .select("user_id, is_active, revoked_at")
        .eq("user_id", user.id)
        .eq("is_active", true)
        .is("revoked_at", null)
        .maybeSingle();

      if (adminErr || !adminRow) {
        return { ok: false, error: "صلاحيات مالك المنصة غير متوفرة." };
      }

      return { ok: true, adminUserId: user.id, admin };
    } catch (err) {
      console.error("[requirePlatformAdmin] Verification failed:", err);
      return { ok: false, error: "تعذر التحقق من صلاحيات مالك المنصة." };
    }
  }
);

/**
 * Verifies caller identity via `getUser()` and confirms an active, unrevoked
 * entry in `public.platform_admins` using server-only admin client.
 * Deduplicated per server request via React `cache()`.
 */
export async function requirePlatformAdmin(): Promise<
  | { ok: true; adminUserId: string; admin: ReturnType<typeof createAdminSupabaseClient> }
  | { ok: false; error: string }
> {
  if (typeof window !== "undefined") {
    throw new Error("requirePlatformAdmin must only execute on the server.");
  }

  return verifyPlatformAdminForRequest();
}

export async function assertInstructorOwnsCourse(
  supabase: Awaited<ReturnType<typeof createServerSupabaseClient>>,
  courseId: string,
  instructorId: string
): Promise<boolean> {
  if (!isValidUuid(courseId) || !isValidUuid(instructorId)) return false;

  const { data, error } = await supabase
    .from("courses")
    .select("id")
    .eq("id", courseId)
    .eq("instructor_id", instructorId)
    .is("archived_at", null)
    .maybeSingle();

  return !error && Boolean(data);
}

export async function assertInstructorOwnsStudent(
  supabase: Awaited<ReturnType<typeof createServerSupabaseClient>>,
  studentId: string,
  instructorId: string
): Promise<boolean> {
  if (!isValidUuid(studentId) || !isValidUuid(instructorId)) return false;

  const { data, error } = await supabase
    .from("students")
    .select("id")
    .eq("id", studentId)
    .eq("instructor_id", instructorId)
    .maybeSingle();

  return !error && Boolean(data);
}

export async function assertInstructorOwnsSession(
  supabase: Awaited<ReturnType<typeof createServerSupabaseClient>>,
  sessionId: string,
  instructorId: string
): Promise<{
  ok: boolean;
  isActive?: boolean;
  isExpired?: boolean;
  courseId?: string;
  openedAt?: string;
  closedAt?: string | null;
  expiresAt?: string | null;
  closeReason?: string | null;
}> {
  if (!isValidUuid(sessionId) || !isValidUuid(instructorId)) {
    return { ok: false };
  }

  const { data, error } = await supabase
    .from("sessions")
    .select("id, course_id, is_active, opened_at, closed_at, expires_at, close_reason")
    .eq("id", sessionId)
    .eq("instructor_id", instructorId)
    .maybeSingle();

  if (error || !data) {
    return { ok: false };
  }

  const row = data as {
    id: string;
    course_id: string;
    is_active: boolean;
    opened_at?: string;
    closed_at?: string | null;
    expires_at?: string | null;
    close_reason?: string | null;
  };

  if (typeof row.opened_at !== "string" && typeof row.expires_at !== "string") {
    return {
      ok: true,
      isActive: Boolean(row.is_active),
      isExpired: false,
      courseId: row.course_id,
    };
  }

  const nowMs = Date.now();
  const openedAt = row.opened_at ?? new Date(nowMs).toISOString();
  const closedAt = row.closed_at ?? null;
  const validity = evaluateSessionValidity(
    {
      is_active: row.is_active,
      opened_at: openedAt,
      closed_at: closedAt,
      expires_at: row.expires_at ?? null,
      close_reason: row.close_reason ?? null,
    },
    "active",
    nowMs
  );
  const expiresMs = resolveSessionExpiresAtMs({
    opened_at: openedAt,
    expires_at: row.expires_at ?? null,
  });

  return {
    ok: true,
    isActive: validity.ok,
    isExpired: !validity.ok && validity.reason === "EXPIRED",
    courseId: row.course_id,
    openedAt: row.opened_at,
    closedAt,
    expiresAt: Number.isNaN(expiresMs) ? null : new Date(expiresMs).toISOString(),
    closeReason: row.close_reason ?? null,
  };
}
