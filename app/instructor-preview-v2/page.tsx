import type { Metadata } from "next";
import { IBM_Plex_Mono, IBM_Plex_Sans_Arabic, Tajawal } from "next/font/google";
import { InstructorPreviewV2Client } from "@/components/instructor-preview-v2/instructor-preview-v2-client";
import {
  V2_SCENARIOS,
  type V2ScenarioKey,
} from "@/components/instructor-preview-v2/preview-v2-data";

const tajawalV2 = Tajawal({
  subsets: ["arabic", "latin"],
  weight: ["400", "500", "700", "800"],
  variable: "--font-v2-tajawal",
  display: "swap",
});

const ibmPlexArabicV2 = IBM_Plex_Sans_Arabic({
  subsets: ["arabic", "latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-v2-ibm-ar",
  display: "swap",
});

const ibmPlexMonoV2 = IBM_Plex_Mono({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--font-v2-mono",
  display: "swap",
});

export const metadata: Metadata = {
  title: "معاينة لوحة المحاضر V2",
  description: "معاينة تصميمية معزولة وفق مواصفات HADARNI_DESIGN.md v1.0.1-draft",
};

export default async function InstructorPreviewV2Page({
  searchParams,
}: {
  searchParams?: Promise<{ state?: string; compareFonts?: string; font?: string }>;
} = {}) {
  const sp = searchParams ? await searchParams : undefined;
  const rawState = sp?.state?.toUpperCase();
  const initialScenario: V2ScenarioKey =
    rawState && rawState in V2_SCENARIOS ? (rawState as V2ScenarioKey) : "A";
  const initialCompareFonts = sp?.compareFonts === "1" || sp?.compareFonts === "true";
  const initialFont = sp?.font === "ibm" ? "ibm" : "tajawal";

  return (
    <div
      className={`${tajawalV2.variable} ${ibmPlexArabicV2.variable} ${ibmPlexMonoV2.variable}`}
    >
      <InstructorPreviewV2Client
        initialScenario={initialScenario}
        initialCompareFonts={initialCompareFonts}
        initialFont={initialFont}
      />
    </div>
  );
}
