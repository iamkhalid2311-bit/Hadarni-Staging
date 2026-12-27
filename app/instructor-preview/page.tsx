import type { Metadata } from "next";
import { InstructorPreviewClient } from "@/components/instructor-preview/instructor-preview-client";
import { PREVIEW_SCENARIOS, type ScenarioKey } from "@/components/instructor-preview/preview-data";

export const metadata: Metadata = {
  title: "معاينة لوحة المحاضر",
  description: "نموذج تصميمي معزول لتقييم واجهة لوحة المحاضر في حضّرني",
};

export default async function InstructorPreviewPage({
  searchParams,
}: {
  searchParams?: Promise<{ state?: string }>;
} = {}) {
  const sp = searchParams ? await searchParams : undefined;
  const rawState = sp?.state?.toUpperCase();
  const initialScenario: ScenarioKey =
    rawState && rawState in PREVIEW_SCENARIOS ? (rawState as ScenarioKey) : "A";

  return <InstructorPreviewClient initialScenario={initialScenario} />;
}
