import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  MODAL_CANCEL_BUTTON_CLASS,
  MODAL_INPUT_CLASS,
  MODAL_MUTED_TEXT_CLASS,
  MODAL_SURFACE_CLASS,
} from "@/components/ui/modal-dialog";
import { buttonVariants } from "@/components/ui/button";

const ROOT = process.cwd();

function listTsxFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...listTsxFiles(full));
    } else if (entry.name.endsWith(".tsx")) {
      results.push(full);
    }
  }
  return results;
}

describe("Modal & Dialog Contrast Accessibility Audit", () => {
  it("defines opaque theme-paired contrast classes on ModalDialog & Button destructive variant", () => {
    expect(MODAL_SURFACE_CLASS).toContain("bg-white");
    expect(MODAL_SURFACE_CLASS).toContain("text-slate-900");
    expect(MODAL_SURFACE_CLASS).toContain("dark:bg-slate-900");
    expect(MODAL_SURFACE_CLASS).toContain("dark:text-slate-50");
    expect(MODAL_SURFACE_CLASS).not.toContain("glass-panel");

    expect(MODAL_MUTED_TEXT_CLASS).toContain("text-slate-600");
    expect(MODAL_MUTED_TEXT_CLASS).toContain("dark:text-slate-300");

    expect(MODAL_CANCEL_BUTTON_CLASS).toContain("bg-slate-100");
    expect(MODAL_CANCEL_BUTTON_CLASS).toContain("text-slate-900");
    expect(MODAL_CANCEL_BUTTON_CLASS).toContain("dark:bg-slate-800");
    expect(MODAL_CANCEL_BUTTON_CLASS).toContain("dark:text-slate-100");

    expect(MODAL_INPUT_CLASS).toContain("bg-slate-50");
    expect(MODAL_INPUT_CLASS).toContain("text-slate-900");
    expect(MODAL_INPUT_CLASS).toContain("dark:bg-slate-800");
    expect(MODAL_INPUT_CLASS).toContain("dark:text-slate-100");

    const destructiveCls = buttonVariants({ variant: "destructive" });
    expect(destructiveCls).toContain("bg-red-600");
    expect(destructiveCls).toContain("text-white");
    expect(destructiveCls).not.toContain("bg-destructive/10");
  });

  it("ensures zero dialog modals rely on translucent glass-panel overrides or dark-on-dark colors", () => {
    const files = [
      ...listTsxFiles(path.join(ROOT, "app")),
      ...listTsxFiles(path.join(ROOT, "components")),
    ];

    const dialogFiles = [
      "app/instructor/attendance/page.tsx",
      "app/instructor/students/page.tsx",
      "components/admin/course-details-panel.tsx",
      "components/admin/courses-manager.tsx",
      "components/admin/platform-instructors-panel.tsx",
      "components/admin/security-dashboard-panel.tsx",
    ];

    for (const rel of dialogFiles) {
      const src = fs.readFileSync(path.join(ROOT, rel), "utf8");
      expect(src).toContain("<ModalDialog");
      expect(src).not.toMatch(/glass-panel[^\n"]*\bbg-white(?!\/)/);
      expect(src).not.toMatch(/role="dialog"/);
    }

    // Ensure no raw `role="dialog"` anywhere outside the shared ModalDialog component
    for (const full of files) {
      const rel = path.relative(ROOT, full).replace(/\\/g, "/");
      if (rel === "components/ui/modal-dialog.tsx") continue;
      const src = fs.readFileSync(full, "utf8");
      expect(src).not.toContain('role="dialog"');
    }
  });

  it("enforces light/dark native select option contrast and opaque dark popover in globals.css", () => {
    const css = fs.readFileSync(path.join(ROOT, "app/globals.css"), "utf8");
    expect(css).toContain("--popover: rgba(15, 23, 42, 0.96)");
    expect(css).toContain("select option");
    expect(css).toContain("color-scheme: light");
    expect(css).toContain("color-scheme: dark");
  });
});
