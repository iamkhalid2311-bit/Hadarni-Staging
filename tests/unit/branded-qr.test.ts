import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import jsQR from "jsqr";
import {
  BRANDED_QR_COLORS,
  BRANDED_QR_QUIET_ZONE_MODULES,
  buildBrandedQrMatrix,
  buildRoundedFinderOuterPath,
  isPointInsideFinder,
  type BrandedQrMatrixModel,
} from "@/lib/branded-qr";
import { buildAttendanceQrUrl } from "@/lib/utils";
import { generateQrToken, generateSecret } from "@/lib/totp";
import manifest from "@/app/manifest";

function isPointInsideRoundedRect(
  x: number,
  y: number,
  rx0: number,
  ry0: number,
  w: number,
  h: number,
  rad: number
): boolean {
  if (x < rx0 || x > rx0 + w || y < ry0 || y > ry0 + h) return false;
  const cx = x < rx0 + rad ? rx0 + rad : x > rx0 + w - rad ? rx0 + w - rad : x;
  const cy = y < ry0 + rad ? ry0 + rad : y > ry0 + h - rad ? ry0 + h - rad : y;
  return (x - cx) ** 2 + (y - cy) ** 2 <= rad ** 2;
}

function rasterizeBrandedQrToRgba(
  model: BrandedQrMatrixModel,
  pixelSize: number,
  opts: { fg?: number; bg?: number; blur?: boolean } = {}
): Uint8ClampedArray {
  const { fg = 10, bg = 255, blur = false } = opts;
  const totalMods = model.totalViewBoxSize;
  const modPx = pixelSize / totalMods;
  const data = new Uint8ClampedArray(pixelSize * pixelSize * 4);

  for (let py = 0; py < pixelSize; py += 1) {
    const gy = py / modPx;
    const mr = gy - model.quietZoneModules;
    const r = Math.floor(mr);
    const fy = mr - r;

    for (let px = 0; px < pixelSize; px += 1) {
      const gx = px / modPx;
      const mc = gx - model.quietZoneModules;
      const c = Math.floor(mc);
      const fx = mc - c;

      let dark = false;
      if (r >= 0 && r < model.moduleCount && c >= 0 && c < model.moduleCount) {
        const cutout = model.centerCutout;
        if (
          cutout &&
          r >= cutout.startRow &&
          r < cutout.endRow &&
          c >= cutout.startCol &&
          c < cutout.endCol
        ) {
          // Pure white background pill with subtle border + dark Arabic wordmark strokes
          const innerY = r - cutout.startRow + fy;
          const innerX = c - cutout.startCol + fx;
          const boxH = cutout.endRow - cutout.startRow;
          const boxW = cutout.endCol - cutout.startCol;
          const onBorder =
            innerY < 0.35 || innerY > boxH - 0.35 || innerX < 0.35 || innerX > boxW - 0.35;
          const onTextBand =
            innerY >= boxH * 0.3 &&
            innerY <= boxH * 0.72 &&
            innerX >= boxW * 0.18 &&
            innerX <= boxW * 0.82 &&
            Math.floor(innerX * 2) % 2 === 0;
          dark = onBorder || onTextBand;
        } else if (isPointInsideFinder(r, c, model.moduleCount)) {
          const fr = r < 7 ? 0 : model.moduleCount - 7;
          const fc = c < 7 ? 0 : model.moduleCount - 7;
          const lx = mc - fc;
          const ly = mr - fr;
          const inOuter = isPointInsideRoundedRect(lx, ly, 0, 0, 7, 7, 1.55);
          const inHole = isPointInsideRoundedRect(lx, ly, 1, 1, 5, 5, 0.95);
          const inCore = isPointInsideRoundedRect(lx, ly, 2, 2, 3, 3, 0.85);
          dark = (inOuter && !inHole) || inCore;
        } else if (model.modules[r][c]) {
          const rad = model.reserved[r][c] ? 0.14 : 0.28;
          dark = isPointInsideRoundedRect(fx, fy, 0, 0, 1, 1, rad);
        }
      }

      const v = dark ? fg : bg;
      const idx = (py * pixelSize + px) * 4;
      data[idx] = v;
      data[idx + 1] = v;
      data[idx + 2] = v;
      data[idx + 3] = 255;
    }
  }

  if (blur) {
    const copy = new Uint8ClampedArray(data);
    for (let y = 1; y < pixelSize - 1; y += 1) {
      for (let x = 1; x < pixelSize - 1; x += 1) {
        let sum = 0;
        for (let dy = -1; dy <= 1; dy += 1) {
          for (let dx = -1; dx <= 1; dx += 1) {
            sum += copy[((y + dy) * pixelSize + (x + dx)) * 4];
          }
        }
        const avg = Math.round(sum / 9);
        const idx = (y * pixelSize + x) * 4;
        data[idx] = avg;
        data[idx + 1] = avg;
        data[idx + 2] = avg;
      }
    }
  }

  return data;
}

describe("Hadarni Branded QR Design, Geometry, Distance Readability & Metadata", () => {
  const SESSION_ID = "30000000-0000-4000-8000-000000000001";
  const SECRET = generateSecret();
  const QR_TOKEN = generateQrToken(SECRET, SESSION_ID, Date.UTC(2026, 11, 26, 18, 0, 0));
  const SAMPLE_URL = buildAttendanceQrUrl(
    SESSION_ID,
    QR_TOKEN,
    "https://hadarni-staging-preview.vercel.app"
  );

  it("preserves exact attendance URL payload, 4-module quiet zone, high contrast, and distinctive rounded finder geometry", () => {
    expect(SAMPLE_URL).toBe(
      `https://hadarni-staging-preview.vercel.app/attend/${SESSION_ID}?qt=${encodeURIComponent(QR_TOKEN)}`
    );
    expect(BRANDED_QR_QUIET_ZONE_MODULES).toBe(4);
    expect(BRANDED_QR_COLORS.background).toBe("#FFFFFF");
    expect(BRANDED_QR_COLORS.foreground).toBe("#0A0F1A");

    const conservative = buildBrandedQrMatrix(SAMPLE_URL, "conservative");
    expect(conservative.errorCorrectionLevel).toBe("M");
    expect(conservative.centerCutout).toBeNull();
    expect(conservative.finders).toHaveLength(3);
    expect(conservative.totalViewBoxSize).toBe(conservative.moduleCount + 8);

    const centerBranded = buildBrandedQrMatrix(SAMPLE_URL, "center-branded");
    expect(centerBranded.errorCorrectionLevel).toBe("H");
    expect(centerBranded.centerCutout).not.toBeNull();
    expect(centerBranded.coveredRatio).toBeLessThanOrEqual(0.08);
    expect(conservative.moduleCount).toBeLessThan(centerBranded.moduleCount);

    // Ensure finder SVG even-odd path renders cleanly for all three corners
    for (const f of conservative.finders) {
      const pathStr = buildRoundedFinderOuterPath(f.x, f.y);
      expect(pathStr).toContain("M");
      expect(pathStr).toContain("A");
    }

    // Center cutout must NEVER overlap finder regions or timing pattern row/col 6
    const c = centerBranded.centerCutout!;
    for (let row = c.startRow; row < c.endRow; row += 1) {
      for (let col = c.startCol; col < c.endCol; col += 1) {
        expect(isPointInsideFinder(row, col, centerBranded.moduleCount)).toBe(false);
        expect(row).not.toBe(6);
        expect(col).not.toBe(6);
      }
    }
  });

  it("decodes both conservative and center-branded QR variants identically with jsQR at 1m, 3m, and 5m simulated conditions", () => {
    const conservative = buildBrandedQrMatrix(SAMPLE_URL, "conservative");
    const centerBranded = buildBrandedQrMatrix(SAMPLE_URL, "center-branded");

    const testCases = [
      { label: "1m bright crisp (800px)", px: 800, opts: { fg: 10, bg: 255, blur: false } },
      { label: "3m medium distance (360px)", px: 360, opts: { fg: 15, bg: 245, blur: false } },
      { label: "5m lecture hall + blur + 65% contrast (220px)", px: 220, opts: { fg: 55, bg: 215, blur: true } },
    ];

    for (const tc of testCases) {
      const rgbaA = rasterizeBrandedQrToRgba(conservative, tc.px, tc.opts);
      const decA = jsQR(rgbaA, tc.px, tc.px);
      expect(decA?.data, `conservative failed at ${tc.label}`).toBe(SAMPLE_URL);

      const rgbaB = rasterizeBrandedQrToRgba(centerBranded, tc.px, tc.opts);
      const decB = jsQR(rgbaB, tc.px, tc.px);
      expect(decB?.data, `center-branded failed at ${tc.label}`).toBe(SAMPLE_URL);
    }

    // Beyond 5m (125px extreme small sampling): conservative ECC M still succeeds due to larger physical modules
    const rgbaExtremeA = rasterizeBrandedQrToRgba(conservative, 125, { fg: 10, bg: 250, blur: false });
    const decExtremeA = jsQR(rgbaExtremeA, 125, 125);
    expect(decExtremeA?.data).toBe(SAMPLE_URL);
  });

  it("verifies Arabic 'حضّرني' branding, manifest metadata, layout order, fullscreen fallback, and fallback QR rendering", () => {
    const webManifest = manifest();
    expect(webManifest.name).toBe("حضّرني");
    expect(webManifest.short_name).toBe("حضّرني");

    const rootDir = process.cwd();
    const layoutSrc = fs.readFileSync(path.join(rootDir, "app", "layout.tsx"), "utf8");
    expect(layoutSrc).toContain('applicationName: "حضّرني"');
    expect(layoutSrc).toContain('siteName: "حضّرني"');
    expect(layoutSrc).toContain('title: "حضّرني"');

    const attendanceActionsSrc = fs.readFileSync(
      path.join(rootDir, "app", "actions", "attendance.ts"),
      "utf8"
    );
    expect(attendanceActionsSrc).toContain('rp: { id: rpInfo.rpId, name: "حضّرني" }');

    const brandedQrSrc = fs.readFileSync(
      path.join(rootDir, "components", "admin", "branded-qr.tsx"),
      "utf8"
    );
    expect(brandedQrSrc).toContain("حضّرني");
    expect(brandedQrSrc).toContain("QRCodeSVG");
    expect(brandedQrSrc).toContain("useStandardFallback");
    expect(brandedQrSrc).not.toContain("image/jpeg");

    const pageSrc = fs.readFileSync(
      path.join(rootDir, "app", "admin", "attendance", "page.tsx"),
      "utf8"
    );
    // Physical LEFT TOTP panel on Desktop/Tablet regardless of RTL, stacked below QR on Mobile via flex-col-reverse
    expect(pageSrc).toContain('data-testid="qr-presentation-stage"');
    const stageIdx = pageSrc.indexOf('data-testid="qr-presentation-stage"');
    const totpIdx = pageSrc.indexOf('data-testid="qr-totp-left-panel"');
    const qrIdx = pageSrc.indexOf('data-testid="qr-code-primary-stage"');
    expect(stageIdx).toBeGreaterThan(-1);
    expect(totpIdx).toBeGreaterThan(stageIdx);
    expect(qrIdx).toBeGreaterThan(totpIdx);
    expect(pageSrc).toContain("flex-col-reverse md:grid");
    expect(pageSrc).toContain('dir="ltr"');
    expect(pageSrc).toContain("isDistractionFreeFullscreen");
    expect(pageSrc).toContain("خروج من ملء الشاشة");
    expect(pageSrc).toContain('variant="conservative"');
    expect(pageSrc).not.toContain('setQrVariant("center-branded")');
    expect(pageSrc).toContain("max-w-[1680px]");
    expect(brandedQrSrc).toContain("calc(100dvh - 160px)");
    expect(brandedQrSrc).toContain("calc(100dvh - 136px)");
    expect(brandedQrSrc).toContain("min(94vw");
    expect(brandedQrSrc).toContain('maxWidth: "100%"');
  });
});
