import { redirect } from "next/navigation";
import { requireActiveInstructor } from "@/lib/auth";
import { buildLoginRedirectUrl } from "@/lib/routes";
import { InstructorSettingsPanel } from "@/components/admin/instructor-settings-panel";

export default async function InstructorSettingsPage() {
  const auth = await requireActiveInstructor();
  if (!auth.ok) {
    redirect(buildLoginRedirectUrl("/instructor/settings"));
  }

  const { supabase, userId, email } = auth.context;
  const { data: userData } = await supabase.auth.getUser();
  const user = userData?.user;
  const metaName =
    (typeof user?.user_metadata?.full_name === "string" && user.user_metadata.full_name) ||
    (typeof user?.user_metadata?.name === "string" && user.user_metadata.name) ||
    "";

  // Fallback to instructors table name if metadata is empty
  let dbName = metaName;
  if (!dbName) {
    const { data: inst } = await supabase
      .from("instructors")
      .select("name")
      .eq("id", userId)
      .maybeSingle();
    dbName = inst?.name ?? "";
  }

  const metaAvatar =
    typeof user?.user_metadata?.avatar_url === "string" ? user.user_metadata.avatar_url : null;

  return (
    <InstructorSettingsPanel
      initialName={dbName}
      initialEmail={email ?? user?.email ?? ""}
      initialAvatarUrl={metaAvatar}
      emailConfirmedAt={user?.email_confirmed_at ?? null}
    />
  );
}
