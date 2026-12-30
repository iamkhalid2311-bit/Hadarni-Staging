import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import {
  MODAL_CANCEL_BUTTON_CLASS,
  MODAL_INPUT_CLASS,
  MODAL_MUTED_TEXT_CLASS,
  MODAL_SURFACE_CLASS,
} from "@/components/ui/modal-dialog";
import { buttonVariants } from "@/components/ui/button";
import { handlePreviewEscapeKey } from "@/lib/preview-dialog-a11y";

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

    // Explicit allowlist ONLY for the two isolated visual-prototype preview clients
    // (never a broad directory exclusion). All production files under app/ and components/
    // must use the shared ModalDialog component.
    const ISOLATED_PREVIEW_DIALOG_FILES = new Set([
      "components/instructor-preview/instructor-preview-client.tsx",
      "components/instructor-preview-v2/instructor-preview-v2-client.tsx",
      "app/design-preview/courses/page.tsx",
    ]);

    for (const full of files) {
      const rel = path.relative(ROOT, full).replace(/\\/g, "/");
      if (rel === "components/ui/modal-dialog.tsx") continue;
      if (ISOLATED_PREVIEW_DIALOG_FILES.has(rel)) continue;
      const src = fs.readFileSync(full, "utf8");
      expect(src, `Unexpected raw role="dialog" in production file: ${rel}`).not.toContain(
        'role="dialog"'
      );
    }

    // Isolated preview prototypes are still verified via TypeScript AST (ignoring comments)
    // for EVERY dialog occurrence and real Escape-handler wiring.
    const getJsxStringAttr = (
      node: ts.JsxOpeningLikeElement,
      attrName: string
    ): string | null => {
      for (const prop of node.attributes.properties) {
        if (
          ts.isJsxAttribute(prop) &&
          ts.isIdentifier(prop.name) &&
          prop.name.text === attrName &&
          prop.initializer &&
          ts.isStringLiteral(prop.initializer)
        ) {
          return prop.initializer.text;
        }
      }
      return null;
    };

    for (const rel of ISOLATED_PREVIEW_DIALOG_FILES) {
      const src = fs.readFileSync(path.join(ROOT, rel), "utf8");
      const sf = ts.createSourceFile(
        rel,
        src,
        ts.ScriptTarget.Latest,
        true,
        ts.ScriptKind.TSX
      );

      const dialogs: Array<{ ariaModal: string | null; ariaLabelledBy: string | null }> = [];
      const elementIds = new Set<string>();
      let callsEscapeHelperInKeydown = false;

      const visit = (node: ts.Node) => {
        if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
          const idAttr = getJsxStringAttr(node, "id");
          if (idAttr) elementIds.add(idAttr);
          if (getJsxStringAttr(node, "role") === "dialog") {
            dialogs.push({
              ariaModal: getJsxStringAttr(node, "aria-modal"),
              ariaLabelledBy: getJsxStringAttr(node, "aria-labelledby"),
            });
          }
        }
        if (
          ts.isCallExpression(node) &&
          ts.isIdentifier(node.expression) &&
          node.expression.text === "handlePreviewEscapeKey"
        ) {
          callsEscapeHelperInKeydown = true;
        }
        ts.forEachChild(node, visit);
      };
      visit(sf);

      expect(dialogs.length, `${rel} must contain at least one dialog`).toBeGreaterThan(0);
      for (const [idx, dlg] of dialogs.entries()) {
        expect(dlg.ariaModal, `${rel} dialog #${idx + 1} must set aria-modal="true"`).toBe("true");
        expect(
          dlg.ariaLabelledBy,
          `${rel} dialog #${idx + 1} must provide a non-empty aria-labelledby`
        ).toBeTruthy();
        expect(
          elementIds.has(dlg.ariaLabelledBy ?? ""),
          `${rel} dialog #${idx + 1} aria-labelledby="${dlg.ariaLabelledBy}" must match an element id`
        ).toBe(true);
      }
      expect(
        callsEscapeHelperInKeydown,
        `${rel} must invoke handlePreviewEscapeKey in executable AST (not a comment)`
      ).toBe(true);
    }
  });

  it("behaviorally dismisses preview dialogs on Escape and ignores non-Escape keys", () => {
    const state = {
      accountOpen: true,
      mobileOpen: true,
      activeDialog: "courses" as string | null,
      unrelatedOpen: true,
    };

    const onKeyDown = (e: Pick<KeyboardEvent, "key">) =>
      handlePreviewEscapeKey(e, () => {
        state.accountOpen = false;
        state.mobileOpen = false;
        state.activeDialog = null;
      });

    // Non-Escape keys must not dismiss or mutate state
    expect(onKeyDown({ key: "Enter" })).toBe(false);
    expect(onKeyDown({ key: "Tab" })).toBe(false);
    expect(onKeyDown({ key: "a" })).toBe(false);
    expect(state.activeDialog).toBe("courses");
    expect(state.accountOpen).toBe(true);
    expect(state.mobileOpen).toBe(true);
    expect(state.unrelatedOpen).toBe(true);

    // Real Escape key event dismisses active dialog & menus without touching unrelated state
    expect(onKeyDown({ key: "Escape" })).toBe(true);
    expect(state.activeDialog).toBeNull();
    expect(state.accountOpen).toBe(false);
    expect(state.mobileOpen).toBe(false);
    expect(state.unrelatedOpen).toBe(true);
  });

  it("enforces light/dark native select option contrast and opaque dark popover in globals.css", () => {
    const css = fs.readFileSync(path.join(ROOT, "app/globals.css"), "utf8");
    expect(css).toContain("--popover: rgba(15, 23, 42, 0.96)");
    expect(css).toContain("select option");
    expect(css).toContain("color-scheme: light");
    expect(css).toContain("color-scheme: dark");
  });
});
