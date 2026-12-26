import fs from "node:fs";
import path from "node:path";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const mockFormStatus = { pending: false };
const mockLinkStatus = { pending: false };

vi.mock("react-dom", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-dom")>();
  return {
    ...actual,
    useFormStatus: () => mockFormStatus,
  };
});

vi.mock("next/link", () => ({
  default: ({ children }: { children: React.ReactNode }) => children,
  useLinkStatus: () => mockLinkStatus,
}));

import {
  ActionButton,
  InlineLoadingBanner,
  LoadingSpinner,
  NavLinkStatusIndicator,
  PageLoadingSkeleton,
  SubmitButton,
} from "@/components/ui/loading";

const ROOT = process.cwd();

describe("Global Loading UX, Responsiveness & Route Skeletons", () => {
  it("provides route-level loading.tsx files for all dynamic application segments", () => {
    const requiredLoadingFiles = [
      "app/instructor/loading.tsx",
      "app/instructor/courses/loading.tsx",
      "app/instructor/courses/[courseId]/loading.tsx",
      "app/instructor/students/loading.tsx",
      "app/instructor/attendance/loading.tsx",
      "app/instructor/security/loading.tsx",
      "app/instructor/analytics/loading.tsx",
      "app/platform-admin/loading.tsx",
      "app/attend/[session_id]/loading.tsx",
    ];

    for (const rel of requiredLoadingFiles) {
      const fullPath = path.join(ROOT, rel);
      expect(fs.existsSync(fullPath), `Missing ${rel}`).toBe(true);
      const src = fs.readFileSync(fullPath, "utf8");
      expect(src).toContain("PageLoadingSkeleton");
    }

    expect(fs.existsSync(path.join(ROOT, "app/student/loading.tsx"))).toBe(false);
    expect(fs.existsSync(path.join(ROOT, "app/student/page.tsx"))).toBe(false);
  });

  it("renders accessible LoadingSpinner, InlineLoadingBanner, and PageLoadingSkeleton variants", () => {
    const spinnerHtml = renderToStaticMarkup(React.createElement(LoadingSpinner, { size: "md" }));
    expect(spinnerHtml).toContain("animate-spin");
    expect(spinnerHtml).toContain('aria-hidden="true"');

    const bannerHtml = renderToStaticMarkup(
      React.createElement(InlineLoadingBanner, { label: "جاري تسجيل الحضور..." })
    );
    expect(bannerHtml).toContain('role="status"');
    expect(bannerHtml).toContain('aria-busy="true"');
    expect(bannerHtml).toContain("جاري تسجيل الحضور...");

    for (const variant of [
      "dashboard",
      "courses",
      "course-detail",
      "students",
      "attendance",
      "security",
      "analytics",
      "platform",
      "attend",
    ] as const) {
      const html = renderToStaticMarkup(
        React.createElement(PageLoadingSkeleton, { variant, label: "جاري التحميل..." })
      );
      expect(html).toContain('role="status"');
      expect(html).toContain('aria-busy="true"');
      expect(html).toContain("جاري التحميل...");
    }
  });

  it("SubmitButton locks duplicate submits and switches label via useFormStatus()", () => {
    mockFormStatus.pending = false;
    const idleHtml = renderToStaticMarkup(
      React.createElement(
        SubmitButton,
        { pendingText: "جاري تسجيل الخروج..." },
        "تسجيل الخروج"
      )
    );
    expect(idleHtml).toContain("تسجيل الخروج");
    expect(idleHtml).not.toContain('disabled=""');
    expect(idleHtml).toContain('aria-busy="false"');

    mockFormStatus.pending = true;
    const pendingHtml = renderToStaticMarkup(
      React.createElement(
        SubmitButton,
        { pendingText: "جاري تسجيل الخروج..." },
        "تسجيل الخروج"
      )
    );
    expect(pendingHtml).toContain("جاري تسجيل الخروج...");
    expect(pendingHtml).toContain('disabled=""');
    expect(pendingHtml).toContain('aria-busy="true"');
    expect(pendingHtml).toContain("animate-spin");
    mockFormStatus.pending = false;
  });

  it("ActionButton enforces aria-busy and disabled during pending without breaking independent buttons", () => {
    const busyHtml = renderToStaticMarkup(
      React.createElement(
        ActionButton,
        { pending: true, pendingText: "جاري الحفظ..." },
        "حفظ"
      )
    );
    expect(busyHtml).toContain('disabled=""');
    expect(busyHtml).toContain('aria-busy="true"');
    expect(busyHtml).toContain("جاري الحفظ...");

    const otherHtml = renderToStaticMarkup(
      React.createElement(ActionButton, { pending: false }, "إجراء مستقل")
    );
    expect(otherHtml).not.toContain('disabled=""');
    expect(otherHtml).toContain('aria-busy="false"');
    expect(otherHtml).toContain("إجراء مستقل");
  });

  it("NavLinkStatusIndicator toggles opacity with zero layout shift via useLinkStatus()", () => {
    mockLinkStatus.pending = false;
    const idleNav = renderToStaticMarkup(React.createElement(NavLinkStatusIndicator));
    expect(idleNav).toContain("opacity-0");

    mockLinkStatus.pending = true;
    const pendingNav = renderToStaticMarkup(React.createElement(NavLinkStatusIndicator));
    expect(pendingNav).toContain("opacity-100");
    mockLinkStatus.pending = false;
  });

  it("protects logout forms and all key interactive views with loading states & finally cleanup", () => {
    const guardedScreens = [
      "app/instructor/page.tsx",
      "app/platform-admin/layout.tsx",
      "components/admin/instructor-navbar.tsx",
      "components/auth/login-form.tsx",
      "components/auth/signup-form.tsx",
      "components/admin/create-course-form.tsx",
      "components/admin/courses-manager.tsx",
      "components/admin/course-details-panel.tsx",
      "app/instructor/students/page.tsx",
      "app/instructor/attendance/page.tsx",
      "components/admin/security-dashboard-panel.tsx",
      "components/admin/platform-instructors-panel.tsx",
      "app/attend/[session_id]/page.tsx",
    ];

    for (const rel of guardedScreens) {
      const src = fs.readFileSync(path.join(ROOT, rel), "utf8");
      const hasLoadingControl =
        src.includes("SubmitButton") ||
        src.includes("LoadingSpinner") ||
        src.includes("NavLinkStatusIndicator");
      expect(hasLoadingControl, `Expected loading indicator primitive in ${rel}`).toBe(true);
    }

    // Logout forms must use SubmitButton (useFormStatus) rather than unguarded submit Button
    expect(fs.readFileSync(path.join(ROOT, "app/instructor/page.tsx"), "utf8")).toContain(
      "<SubmitButton"
    );
    expect(fs.readFileSync(path.join(ROOT, "app/platform-admin/layout.tsx"), "utf8")).toContain(
      "<SubmitButton"
    );

    // Every client mutation/async workflow must reset pending state in finally + handle errors
    for (const rel of [
      "app/instructor/attendance/page.tsx",
      "app/instructor/students/page.tsx",
      "app/attend/[session_id]/page.tsx",
      "components/admin/security-dashboard-panel.tsx",
      "components/admin/courses-manager.tsx",
      "components/admin/course-details-panel.tsx",
    ]) {
      const src = fs.readFileSync(path.join(ROOT, rel), "utf8");
      expect(src).toContain("finally {");
      expect(src).toContain("catch");
      expect(src).toContain("aria-busy=");
    }
  });

  it("uses per-request React.cache deduplication in lib/auth.ts without cross-user mutable caches", () => {
    const authSrc = fs.readFileSync(path.join(ROOT, "lib/auth.ts"), "utf8");
    expect(authSrc).toContain('import { cache } from "react"');
    expect(authSrc).toContain("getPerRequestVerifiedUser = cache(");
    expect(authSrc).toContain("verifyActiveInstructorForRequest = cache(");
    expect(authSrc).toContain("verifyPlatformAdminForRequest = cache(");
  });
});
