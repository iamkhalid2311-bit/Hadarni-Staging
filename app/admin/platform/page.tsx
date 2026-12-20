import { redirect } from "next/navigation";
import { requirePlatformAdmin } from "@/lib/auth";

export default async function LegacyAdminPlatformRedirectPage() {
  const auth = await requirePlatformAdmin();
  if (!auth.ok) {
    redirect("/admin");
  }
  redirect("/platform");
}
