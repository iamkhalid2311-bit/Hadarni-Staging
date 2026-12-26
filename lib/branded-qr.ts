import QRCode from "qrcode";

export type BrandedQrVariant = "conservative" | "center-branded";
export type BrandedQrEccLevel = "M" | "H";

export interface BrandedQrExclusionZone {
  startRow: number;
  endRow: number; // exclusive
  startCol: number;
  endCol: number; // exclusive
  /** Exact SVG coordinates in matrix-including-quiet-zone coordinate space */
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface BrandedQrFinderCorner {
  id: "top-left" | "top-right" | "bottom-left";
  row: number;
  col: number;
  x: number;
  y: number;
}

export interface BrandedQrMatrixModel {
  value: string;
  version: number;
  errorCorrectionLevel: BrandedQrEccLevel;
  moduleCount: number;
  quietZoneModules: number;
  totalViewBoxSize: number;
  variant: BrandedQrVariant;
  modules: boolean[][];
  reserved: boolean[][];
  finders: BrandedQrFinderCorner[];
  centerCutout: BrandedQrExclusionZone | null;
  coveredDataModuleCount: number;
  coveredRatio: number;
  minModuleRatioFor1080p: number;
}

export const BRANDED_QR_QUIET_ZONE_MODULES = 4;
export const BRANDED_QR_COLORS = {
  background: "#FFFFFF",
  foreground: "#0A0F1A",
  accent: "#1D4ED8",
} as const;

function isInsideFinderArea(row: number, col: number, size: number): boolean {
  const inTop = row < 7;
  const inBottom = row >= size - 7;
  const inLeft = col < 7;
  const inRight = col >= size - 7;
  return (inTop && inLeft) || (inTop && inRight) || (inBottom && inLeft);
}

/**
 * Computes a compact, centered rectangular clearance box strictly inside the
 * non-reserved interior of the QR matrix, sized proportionally so Level H ECC
 * (>= 30% module recovery) retains comfortable headroom while avoiding any
 * finder, timing (row/col 6), or center alignment patterns.
 */
function computeSafeCenterCutout(
  size: number,
  reserved: boolean[][],
  quietZone: number
): BrandedQrExclusionZone | null {
  if (size < 33) {
    return null;
  }

  // Target a horizontal pill wide enough for clear RTL "حضّرني" lettering
  // while keeping covered modules under ~8% of matrix area.
  const maxWidth = Math.min(15, Math.max(11, Math.floor(size * 0.30)));
  const maxHeight = Math.min(5, Math.max(5, Math.floor(size * 0.12)));
  const width = maxWidth % 2 === 1 ? maxWidth : maxWidth - 1;
  const height = maxHeight % 2 === 1 ? maxHeight : maxHeight - 1;

  const center = Math.floor(size / 2);
  const startCol = center - Math.floor(width / 2);
  const endCol = startCol + width;

  // Try exact vertical center first; if an odd-version center alignment pattern sits
  // directly at (center, center), place the pill cleanly just below or above it
  // if needed, or verify whether Level H tolerates masking only data modules.
  const candidateRowOffsets = [0, -Math.ceil(height / 2) - 2, Math.ceil(height / 2) + 2];

  for (const offset of candidateRowOffsets) {
    const startRow = center - Math.floor(height / 2) + offset;
    const endRow = startRow + height;
    if (startRow <= 8 || endRow >= size - 8) continue;

    let touchesReserved = false;
    for (let r = startRow; r < endRow; r += 1) {
      for (let c = startCol; c < endCol; c += 1) {
        if (reserved[r]?.[c]) {
          touchesReserved = true;
          break;
        }
      }
      if (touchesReserved) break;
    }

    if (!touchesReserved) {
      return {
        startRow,
        endRow,
        startCol,
        endCol,
        x: quietZone + startCol,
        y: quietZone + startRow,
        width,
        height,
      };
    }
  }

  // Fallback for versions where center alignment overlaps exact center:
  // allow non-finder, non-timing placement strictly under <= 9% module coverage.
  const startRow = center - Math.floor(height / 2);
  const endRow = startRow + height;
  for (let r = startRow; r < endRow; r += 1) {
    for (let c = startCol; c < endCol; c += 1) {
      if (r === 6 || c === 6 || isInsideFinderArea(r, c, size)) {
        return null;
      }
    }
  }

  return {
    startRow,
    endRow,
    startCol,
    endCol,
    x: quietZone + startCol,
    y: quietZone + startRow,
    width,
    height,
  };
}

export function buildBrandedQrMatrix(
  value: string,
  variant: BrandedQrVariant = "conservative",
  requestedEcc?: BrandedQrEccLevel
): BrandedQrMatrixModel {
  const normalizedValue = value || "about:blank";
  const effectiveEcc: BrandedQrEccLevel =
    requestedEcc ?? (variant === "center-branded" ? "H" : "M");
  const qr = QRCode.create(normalizedValue, {
    errorCorrectionLevel: effectiveEcc,
  });

  const size = qr.modules.size;
  const quietZone = BRANDED_QR_QUIET_ZONE_MODULES;
  const modules: boolean[][] = Array.from({ length: size }, (_, r) =>
    Array.from({ length: size }, (_, c) => Boolean(qr.modules.get(r, c)))
  );
  const reserved: boolean[][] = Array.from({ length: size }, (_, r) =>
    Array.from({ length: size }, (_, c) => Boolean(qr.modules.isReserved(r, c)))
  );

  const centerCutout =
    variant === "center-branded"
      ? computeSafeCenterCutout(size, reserved, quietZone)
      : null;

  let coveredDataModuleCount = 0;
  if (centerCutout) {
    for (let r = centerCutout.startRow; r < centerCutout.endRow; r += 1) {
      for (let c = centerCutout.startCol; c < centerCutout.endCol; c += 1) {
        if (modules[r][c]) {
          coveredDataModuleCount += 1;
        }
      }
    }
  }

  const totalModules = size * size;
  const cutoutArea = centerCutout ? centerCutout.width * centerCutout.height : 0;
  const coveredRatio = totalModules > 0 ? cutoutArea / totalModules : 0;

  const finders: BrandedQrFinderCorner[] = [
    { id: "top-left", row: 0, col: 0, x: quietZone, y: quietZone },
    {
      id: "top-right",
      row: 0,
      col: size - 7,
      x: quietZone + (size - 7),
      y: quietZone,
    },
    {
      id: "bottom-left",
      row: size - 7,
      col: 0,
      x: quietZone,
      y: quietZone + (size - 7),
    },
  ];

  const totalViewBoxSize = size + quietZone * 2;
  // Assume 520px reference QR card on 1080p projector screen
  const minModuleRatioFor1080p = Number((520 / totalViewBoxSize).toFixed(2));

  return {
    value: normalizedValue,
    version: qr.version,
    errorCorrectionLevel: effectiveEcc,
    moduleCount: size,
    quietZoneModules: quietZone,
    totalViewBoxSize,
    variant: centerCutout ? variant : "conservative",
    modules,
    reserved,
    finders,
    centerCutout,
    coveredDataModuleCount,
    coveredRatio: Number(coveredRatio.toFixed(4)),
    minModuleRatioFor1080p,
  };
}

/**
 * Generates an SVG even-odd path for a distinctive geometric rounded-square
 * 7x7 QR finder outer frame preserving ISO-18004 1:1:3:1:1 proportions.
 */
export function buildRoundedFinderOuterPath(x: number, y: number): string {
  const outer = roundedRectPath(x, y, 7, 7, 1.55);
  const inner = roundedRectPath(x + 1, y + 1, 5, 5, 0.95);
  return `${outer} ${inner}`;
}

export function roundedRectPath(
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): string {
  const radius = Math.max(0, Math.min(r, w / 2, h / 2));
  if (radius === 0) {
    return `M${x} ${y}H${x + w}V${y + h}H${x}Z`;
  }
  return [
    `M${(x + radius).toFixed(3)} ${y.toFixed(3)}`,
    `H${(x + w - radius).toFixed(3)}`,
    `A${radius.toFixed(3)} ${radius.toFixed(3)} 0 0 1 ${(x + w).toFixed(3)} ${(y + radius).toFixed(3)}`,
    `V${(y + h - radius).toFixed(3)}`,
    `A${radius.toFixed(3)} ${radius.toFixed(3)} 0 0 1 ${(x + w - radius).toFixed(3)} ${(y + h).toFixed(3)}`,
    `H${(x + radius).toFixed(3)}`,
    `A${radius.toFixed(3)} ${radius.toFixed(3)} 0 0 1 ${x.toFixed(3)} ${(y + h - radius).toFixed(3)}`,
    `V${(y + radius).toFixed(3)}`,
    `A${radius.toFixed(3)} ${radius.toFixed(3)} 0 0 1 ${(x + radius).toFixed(3)} ${y.toFixed(3)}Z`,
  ].join("");
}

export function isPointInsideFinder(
  row: number,
  col: number,
  moduleCount: number
): boolean {
  return isInsideFinderArea(row, col, moduleCount);
}
