import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import jsQR from "jsqr";
import {
  BRANDED_QR_COLORS,
  BRANDED_QR_QUIET_ZONE_MODULES,
  buildBrandedQrMatrix,
  buildStandardSquareQrPath,
  isPointInsideFinder,
} from "@/lib/branded-qr";
import { buildAttendanceQrUrl } from "@/lib/utils";
import { generateQrToken, generateSecret } from "@/lib/totp";
import manifest from "@/app/manifest";

interface SvgRunRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Parses actual SVG `<path d="M{x} {y}h{w}v1h-{w}Z...">` commands into module-grid
 * rectangles and rasterizes them into an RGBA buffer — verifying the true
 * rendered vector geometry rather than bypassing SVG output.
 */
function parseSquarePathRects(pathData: string): SvgRunRect[] {
  const rects: SvgRunRect[] = [];
  const regex = /M(\d+) (\d+)h(\d+)v1h-\d+Z/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(pathData)) !== null) {
    rects.push({
      x: Number(match[1]),
      y: Number(match[2]),
      w: Number(match[3]),
      h: 1,
    });
  }
  return rects;
}

function rasterizeSvgPathToRgba(
  pathData: string,
  totalViewBoxSize: number,
  pixelSize: number,
  opts: {
    fg?: number;
    bg?: number;
    blurPasses?: number;
    aspectX?: number;
    skewRatio?: number;
  } = {}
): Uint8ClampedArray {
  const { fg = 0, bg = 255, blurPasses = 0, aspectX = 1, skewRatio = 0 } = opts;
  const rects = parseSquarePathRects(pathData);

  // Build crisp binary grid in SVG coordinate space [0..totalViewBoxSize)
  const grid = new Uint8Array(totalViewBoxSize * totalViewBoxSize);
  for (const r of rects) {
    for (let dx = 0; dx < r.w; dx += 1) {
      grid[r.y * totalViewBoxSize + (r.x + dx)] = 1;
    }
  }

  const data = new Uint8ClampedArray(pixelSize * pixelSize * 4);
  const marginScale = skewRatio !== 0 || aspectX !== 1 ? 0.9 : 1;
  const scale = (pixelSize * marginScale) / totalViewBoxSize;
  const half = pixelSize / 2;
  const halfCanvasModules = totalViewBoxSize / 2;

  for (let py = 0; py < pixelSize; py += 1) {
    const ny = (py - half) / half; // [-1, 1]
    // Authentic planar camera perspective homography (shared projective scale for X and Y) + mild aspect ratio squeeze
    const perspectiveFactor = 1 + skewRatio * ny;
    const gy = halfCanvasModules + (py - half) / (scale * perspectiveFactor);
    const mr = Math.floor(gy);
    for (let px = 0; px < pixelSize; px += 1) {
      const gx = halfCanvasModules + (px - half) / (scale * aspectX * perspectiveFactor);
      const mc = Math.floor(gx);
      const dark =
        mc >= 0 &&
        mc < totalViewBoxSize &&
        mr >= 0 &&
        mr < totalViewBoxSize &&
        grid[mr * totalViewBoxSize + mc] === 1;

      const v = dark ? fg : bg;
      const idx = (py * pixelSize + px) * 4;
      data[idx] = v;
      data[idx + 1] = v;
      data[idx + 2] = v;
      data[idx + 3] = 255;
    }
  }

  for (let pass = 0; pass < blurPasses; pass += 1) {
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

describe("Hadarni Lecture-Hall Standard Square QR Geometry, SVG Decoding & Layout", () => {
  const SESSION_ID = "30000000-0000-4000-8000-000000000001";
  const SECRET = generateSecret();
  const QR_TOKEN = generateQrToken(SECRET, SESSION_ID, Date.UTC(2026, 11, 26, 18, 0, 0));
  const SAMPLE_URL = buildAttendanceQrUrl(
    SESSION_ID,
    QR_TOKEN,
    "https://hadarni-staging-preview.vercel.app"
  );

  it("produces standard square ECC-M matrix with strict 4-module pure-white quiet zone, 7x7 finders, and zero overlays", () => {
    expect(SAMPLE_URL).toBe(
      `https://hadarni-staging-preview.vercel.app/attend/${SESSION_ID}?qt=${encodeURIComponent(QR_TOKEN)}`
    );
    expect(BRANDED_QR_QUIET_ZONE_MODULES).toBe(4);
    expect(BRANDED_QR_COLORS.background).toBe("#FFFFFF");
    expect(BRANDED_QR_COLORS.foreground).toBe("#000000");

    const model = buildBrandedQrMatrix(SAMPLE_URL, "standard-square", "M");
    expect(model.errorCorrectionLevel).toBe("M");
    expect(model.variant).toBe("standard-square");
    expect(model.centerCutout).toBeNull();
    expect(model.coveredRatio).toBe(0);
    expect(model.totalViewBoxSize).toBe(model.moduleCount + 8);
    expect(model.finders).toHaveLength(3);

    // Conservative/legacy callers must also resolve cleanly to unobstructed standard square
    const compatModel = buildBrandedQrMatrix(SAMPLE_URL, "conservative");
    expect(compatModel.centerCutout).toBeNull();
    expect(compatModel.moduleCount).toBe(model.moduleCount);

    // Verify authentic 7x7 square finder rings & 3x3 cores in matrix
    for (const f of model.finders) {
      for (let dy = 0; dy < 7; dy += 1) {
        for (let dx = 0; dx < 7; dx += 1) {
          const isOuterRing = dy === 0 || dy === 6 || dx === 0 || dx === 6;
          const isInnerCore = dy >= 2 && dy <= 4 && dx >= 2 && dx <= 4;
          const expectedDark = isOuterRing || isInnerCore;
          expect(model.modules[f.y + dy][f.x + dx]).toBe(expectedDark);
          expect(isPointInsideFinder(f.y + dy, f.x + dx, model.moduleCount)).toBe(true);
        }
      }
    }

    // Verify SVG path stays strictly inside quiet-zone-offset bounds [4 .. moduleCount + 4]
    const pathData = buildStandardSquareQrPath(model);
    const rects = parseSquarePathRects(pathData);
    expect(rects.length).toBeGreaterThan(200);
    for (const r of rects) {
      expect(r.x).toBeGreaterThanOrEqual(4);
      expect(r.y).toBeGreaterThanOrEqual(4);
      expect(r.x + r.w).toBeLessThanOrEqual(model.totalViewBoxSize - 4);
      expect(r.y + r.h).toBeLessThanOrEqual(model.totalViewBoxSize - 4);
    }
  });

  it("decodes rendered SVG path reliably via jsQR across sizes, reduced brightness, blur, mild skew, and densities", () => {
    const modelM = buildBrandedQrMatrix(SAMPLE_URL, "standard-square", "M");
    const pathM = buildStandardSquareQrPath(modelM);

    const modelH = buildBrandedQrMatrix(SAMPLE_URL, "standard-square", "H");
    const pathH = buildStandardSquareQrPath(modelH);
    expect(modelM.moduleCount).toBeLessThan(modelH.moduleCount);

    const cases = [
      { label: "Lecture hall crisp (880px)", px: 880, opts: { fg: 0, bg: 255, blurPasses: 0 } },
      { label: "Laptop standard (520px)", px: 520, opts: { fg: 0, bg: 255, blurPasses: 0 } },
      { label: "Mobile crisp (320px)", px: 320, opts: { fg: 0, bg: 255, blurPasses: 0 } },
      { label: "Reduced brightness & low contrast (360px)", px: 360, opts: { fg: 45, bg: 165, blurPasses: 0 } },
      { label: "Blur + mild perspective angle (420px)", px: 420, opts: { fg: 15, bg: 235, blurPasses: 1, aspectX: 0.96, skewRatio: 0.06 } },
      { label: "Defocus blur (300px)", px: 300, opts: { fg: 20, bg: 230, blurPasses: 1 } },
      { label: "Compact distance downsample (180px)", px: 180, opts: { fg: 0, bg: 255, blurPasses: 0 } },
      { label: "Far back row limit (125px)", px: 125, opts: { fg: 10, bg: 250, blurPasses: 0 } },
    ];

    for (const tc of cases) {
      const rgbaM = rasterizeSvgPathToRgba(pathM, modelM.totalViewBoxSize, tc.px, tc.opts);
      const decM = jsQR(rgbaM, tc.px, tc.px);
      expect(decM?.data, `ECC-M failed at ${tc.label}`).toBe(SAMPLE_URL);
    }

    // Verify denser ECC-H matrix also decodes cleanly under crisp and mild-blur lecture conditions
    for (const px of [520, 320]) {
      const rgbaH = rasterizeSvgPathToRgba(pathH, modelH.totalViewBoxSize, px, {
        fg: 10,
        bg: 245,
        blurPasses: 1,
      });
      const decH = jsQR(rgbaH, px, px);
      expect(decH?.data, `ECC-H failed at ${px}px`).toBe(SAMPLE_URL);
    }
  });

  it("enforces standard-square crispEdges component structure, unified layout hierarchy, and Arabic branding isolation", () => {
    const webManifest = manifest();
    expect(webManifest.name).toBe("حضّرني");
    expect(webManifest.short_name).toBe("حضّرني");

    const rootDir = process.cwd();
    const layoutSrc = fs.readFileSync(path.join(rootDir, "app", "layout.tsx"), "utf8");
    expect(layoutSrc).toContain('applicationName: "حضّرني"');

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
    expect(brandedQrSrc).toContain('shapeRendering="crispEdges"');
    expect(brandedQrSrc).toContain('data-qr-svg="standard-square"');
    expect(brandedQrSrc).toContain("--qr-sm");
    expect(brandedQrSrc).toContain("--qr-lg");
    expect(brandedQrSrc).toContain("calc(100dvh - 204px)");
    expect(brandedQrSrc).toContain("calc(100dvh - 144px)");
    // Must not re-introduce rounded modules inside SVG or gradient overlays
    expect(brandedQrSrc).not.toContain("rx=");
    expect(brandedQrSrc).not.toContain("linearGradient");

    const pageSrc = fs.readFileSync(
      path.join(rootDir, "app", "instructor", "attendance", "page.tsx"),
      "utf8"
    );
    expect(pageSrc).toContain('data-testid="qr-presentation-stage"');
    const stageIdx = pageSrc.indexOf('data-testid="qr-presentation-stage"');
    const totpIdx = pageSrc.indexOf('data-testid="qr-totp-left-panel"');
    const qrIdx = pageSrc.indexOf('data-testid="qr-code-primary-stage"');
    expect(stageIdx).toBeGreaterThan(-1);
    expect(totpIdx).toBeGreaterThan(stageIdx);
    expect(qrIdx).toBeGreaterThan(totpIdx);
    expect(pageSrc).toContain("flex-col-reverse lg:flex-row");
    expect(pageSrc).toContain('dir="ltr"');
    expect(pageSrc).toContain("grid-cols-4");
    expect(pageSrc).toContain("isDistractionFreeFullscreen");
    expect(pageSrc).toContain("خروج من ملء الشاشة");
    expect(pageSrc).toContain('variant="standard-square"');
    expect(pageSrc).not.toContain('variant="center-branded"');
  });
});
