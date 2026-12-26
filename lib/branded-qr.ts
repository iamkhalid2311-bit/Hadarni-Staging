import QRCode from "qrcode";

export type BrandedQrVariant = "standard-square" | "conservative" | "center-branded";
export type BrandedQrEccLevel = "M" | "H";

export interface BrandedQrExclusionZone {
  startRow: number;
  startCol: number;
  endRow: number;
  endCol: number;
}

export interface BrandedQrFinderCorner {
  id: "top-left" | "top-right" | "bottom-left";
  x: number;
  y: number;
  size: number;
}

export interface BrandedQrMatrixModel {
  moduleCount: number;
  quietZoneModules: number;
  totalViewBoxSize: number;
  errorCorrectionLevel: BrandedQrEccLevel;
  variant: "standard-square";
  modules: boolean[][];
  reserved: boolean[][];
  finders: BrandedQrFinderCorner[];
  centerCutout: null;
  coveredRatio: 0;
}

export const BRANDED_QR_QUIET_ZONE_MODULES = 4;

export const BRANDED_QR_COLORS = {
  background: "#FFFFFF",
  foreground: "#000000",
  badgeBg: "#0F172A",
  badgeText: "#FFFFFF",
} as const;

/**
 * Checks whether module coordinate `(row, col)` falls within any of the three
 * standard 7×7 QR finder corner blocks (or their 1-module separator border).
 */
export function isPointInsideFinder(
  row: number,
  col: number,
  moduleCount: number,
  includeSeparator = false
): boolean {
  const pad = includeSeparator ? 1 : 0;
  const max = 7 + pad;
  const minEdge = moduleCount - 7 - pad;

  const inTopLeft = row < max && col < max;
  const inTopRight = row < max && col >= minEdge;
  const inBottomLeft = row >= minEdge && col < max;
  return inTopLeft || inTopRight || inBottomLeft;
}

/**
 * Builds an ISO/IEC 18004 QR matrix model optimized for long-distance lecture-hall scanning:
 * - Standard ECC M (larger physical modules than ECC H for identical URL length)
 * - Strictly 0 center cutouts, logos, or module obstructions
 * - Minimum 4-module pure white quiet zone on all four sides
 */
export function buildBrandedQrMatrix(
  value: string,
  variant: BrandedQrVariant = "standard-square",
  requestedEcc: BrandedQrEccLevel = "M"
): BrandedQrMatrixModel {
  void variant;
  const normalizedValue = value.trim();
  if (!normalizedValue) {
    throw new Error("QR payload value must not be empty");
  }

  const effectiveEcc: BrandedQrEccLevel = requestedEcc === "H" ? "H" : "M";

  const qr = QRCode.create(normalizedValue, {
    errorCorrectionLevel: effectiveEcc,
  });

  const moduleCount = qr.modules.size;
  const modules: boolean[][] = Array.from({ length: moduleCount }, (_, row) =>
    Array.from({ length: moduleCount }, (_, col) => Boolean(qr.modules.get(row, col)))
  );
  const reserved: boolean[][] = Array.from({ length: moduleCount }, (_, row) =>
    Array.from({ length: moduleCount }, (_, col) => Boolean(qr.modules.reservedBit[row * moduleCount + col]))
  );

  const finders: BrandedQrFinderCorner[] = [
    { id: "top-left", x: 0, y: 0, size: 7 },
    { id: "top-right", x: moduleCount - 7, y: 0, size: 7 },
    { id: "bottom-left", x: 0, y: moduleCount - 7, size: 7 },
  ];

  return {
    moduleCount,
    quietZoneModules: BRANDED_QR_QUIET_ZONE_MODULES,
    totalViewBoxSize: moduleCount + BRANDED_QR_QUIET_ZONE_MODULES * 2,
    errorCorrectionLevel: effectiveEcc,
    variant: "standard-square",
    modules,
    reserved,
    finders,
    centerCutout: null,
    coveredRatio: 0,
  };
}

/**
 * Generates a crisp, contiguous single SVG `<path>` for every dark module using
 * pure square geometry (horizontal run-length merged rectangles with integer
 * coordinates) so there are zero rounded corners, zero anti-aliasing seams,
 * and standard square 7×7 finder, timing, and alignment patterns.
 */
export function buildStandardSquareQrPath(model: BrandedQrMatrixModel): string {
  const offset = model.quietZoneModules;
  const parts: string[] = [];

  for (let row = 0; row < model.moduleCount; row += 1) {
    const rowData = model.modules[row];
    let col = 0;
    while (col < model.moduleCount) {
      if (!rowData[col]) {
        col += 1;
        continue;
      }
      const startCol = col;
      while (col < model.moduleCount && rowData[col]) {
        col += 1;
      }
      const runLen = col - startCol;
      parts.push(`M${startCol + offset} ${row + offset}h${runLen}v1h-${runLen}Z`);
    }
  }

  return parts.join("");
}
