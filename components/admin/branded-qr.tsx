"use client";

import React, { useMemo } from "react";
import { QRCodeSVG } from "qrcode.react";
import {
  BRANDED_QR_COLORS,
  buildBrandedQrMatrix,
  buildRoundedFinderOuterPath,
  isPointInsideFinder,
  roundedRectPath,
  type BrandedQrVariant,
} from "@/lib/branded-qr";

export interface BrandedQrProps {
  value: string;
  variant?: BrandedQrVariant;
  sizeMode?: "standard" | "fullscreen";
  useStandardFallback?: boolean;
  className?: string;
  ariaLabel?: string;
}

/**
 * High-contrast, long-distance optimized Hadarni SVG QR renderer.
 * - Uses crisp vector `<path>` geometry (`shapeRendering="geometricPrecision"`), zero JPEG, zero blur/gradients.
 * - Preserves a strict 4-module pure `#FFFFFF` quiet zone and near-black `#0A0F1A` modules.
 * - Variant A ("conservative"): ECC M for larger physical modules & max lecture-hall distance + "حضّرني" plaque below quiet zone.
 * - Variant B ("center-branded"): ECC H (30% recovery) + compact central "حضّرني" wordmark pill avoiding functional patterns.
 */
export const BrandedQr = React.memo(function BrandedQr({
  value,
  variant = "conservative",
  sizeMode = "standard",
  useStandardFallback = false,
  className,
  ariaLabel = "رمز الحضور السريع لمنصة حضّرني",
}: BrandedQrProps) {
  const computed = useMemo(() => {
    if (useStandardFallback) {
      return { fallback: true as const, model: null, dataPath: "", reservedPath: "", finderOuterPath: "", finderInnerPath: "" };
    }
    try {
      const model = buildBrandedQrMatrix(value, variant);
      const qz = model.quietZoneModules;
      const size = model.moduleCount;
      const cutout = model.centerCutout;

      const dataParts: string[] = [];
      const reservedParts: string[] = [];

      for (let r = 0; r < size; r += 1) {
        for (let c = 0; c < size; c += 1) {
          if (!model.modules[r][c]) continue;
          if (isPointInsideFinder(r, c, size)) continue;
          if (
            cutout &&
            r >= cutout.startRow &&
            r < cutout.endRow &&
            c >= cutout.startCol &&
            c < cutout.endCol
          ) {
            continue;
          }

          const x = qz + c;
          const y = qz + r;
          if (model.reserved[r][c]) {
            // Functional patterns (timing, alignment, format/version) keep sharper edges for camera lock
            reservedParts.push(roundedRectPath(x + 0.02, y + 0.02, 0.96, 0.96, 0.14));
          } else {
            // Smoothly rounded geometric data modules preserving >93% cell area
            dataParts.push(roundedRectPath(x + 0.03, y + 0.03, 0.94, 0.94, 0.28));
          }
        }
      }

      const finderOuterPath = model.finders
        .map((f) => buildRoundedFinderOuterPath(f.x, f.y))
        .join(" ");
      const finderInnerPath = model.finders
        .map((f) => roundedRectPath(f.x + 2, f.y + 2, 3, 3, 0.85))
        .join(" ");

      return {
        fallback: false as const,
        model,
        dataPath: dataParts.join(""),
        reservedPath: reservedParts.join(""),
        finderOuterPath,
        finderInnerPath,
      };
    } catch {
      return { fallback: true as const, model: null, dataPath: "", reservedPath: "", finderOuterPath: "", finderInnerPath: "" };
    }
  }, [value, variant, useStandardFallback]);

  const targetQrDimension =
    sizeMode === "fullscreen"
      ? "min(94vw, calc(100dvh - 136px), 840px)"
      : "min(94vw, calc(100dvh - 160px), 720px)";

  return (
    <div
      className={`max-w-full flex flex-col items-center justify-center rounded-[1.5rem] sm:rounded-[1.75rem] bg-white p-2.5 sm:p-3.5 shadow-2xl ring-1 ring-black/10 select-none ${className ?? ""}`}
      data-qr-variant={computed.fallback ? "fallback" : computed.model.variant}
      data-qr-size-mode={sizeMode}
      data-qr-version={computed.model?.version ?? ""}
      data-qr-modules={computed.model?.moduleCount ?? ""}
    >
      {computed.fallback || !computed.model ? (
        <QRCodeSVG
          value={value}
          size={720}
          level="M"
          marginSize={4}
          bgColor="#FFFFFF"
          fgColor="#0A0F1A"
          style={{ width: targetQrDimension, maxWidth: "100%", height: "auto" }}
          aria-label={ariaLabel}
        />
      ) : (
        <div
          className="relative flex items-center justify-center bg-white max-w-full"
          style={{ width: targetQrDimension, maxWidth: "100%", aspectRatio: "1 / 1" }}
        >
          <svg
            viewBox={`0 0 ${computed.model.totalViewBoxSize} ${computed.model.totalViewBoxSize}`}
            width={840}
            height={840}
            role="img"
            aria-label={ariaLabel}
            className="h-full w-full block max-w-full"
            shapeRendering="geometricPrecision"
          >
            {/* Strict pure white background & >= 4-module quiet zone */}
            <rect
              x={0}
              y={0}
              width={computed.model.totalViewBoxSize}
              height={computed.model.totalViewBoxSize}
              fill={BRANDED_QR_COLORS.background}
            />

            {/* Three distinctive rounded-square geometric finder corners */}
            <path
              d={computed.finderOuterPath}
              fill={BRANDED_QR_COLORS.foreground}
              fillRule="evenodd"
            />
            <path
              d={computed.finderInnerPath}
              fill={BRANDED_QR_COLORS.foreground}
            />

            {/* Functional alignment/timing/format modules */}
            {computed.reservedPath && (
              <path
                d={computed.reservedPath}
                fill={BRANDED_QR_COLORS.foreground}
              />
            )}

            {/* Rounded data modules */}
            {computed.dataPath && (
              <path
                d={computed.dataPath}
                fill={BRANDED_QR_COLORS.foreground}
              />
            )}

            {/* Optional Variant B center cutout frame in strict SVG vector space */}
            {computed.model.centerCutout && (
              <g aria-hidden="true">
                <rect
                  x={computed.model.centerCutout.x - 0.35}
                  y={computed.model.centerCutout.y - 0.35}
                  width={computed.model.centerCutout.width + 0.7}
                  height={computed.model.centerCutout.height + 0.7}
                  rx={1.35}
                  fill={BRANDED_QR_COLORS.background}
                />
                <rect
                  x={computed.model.centerCutout.x}
                  y={computed.model.centerCutout.y}
                  width={computed.model.centerCutout.width}
                  height={computed.model.centerCutout.height}
                  rx={1.05}
                  fill={BRANDED_QR_COLORS.background}
                  stroke={BRANDED_QR_COLORS.foreground}
                  strokeWidth={0.42}
                />
              </g>
            )}
          </svg>

          {/* Crisp Arabic RTL "حضّرني" center wordmark overlay aligned to exact cutout percentage */}
          {computed.model.centerCutout && (
            <div
              dir="rtl"
              className="pointer-events-none absolute flex items-center justify-center"
              style={{
                left: `${(computed.model.centerCutout.x / computed.model.totalViewBoxSize) * 100}%`,
                top: `${(computed.model.centerCutout.y / computed.model.totalViewBoxSize) * 100}%`,
                width: `${(computed.model.centerCutout.width / computed.model.totalViewBoxSize) * 100}%`,
                height: `${(computed.model.centerCutout.height / computed.model.totalViewBoxSize) * 100}%`,
              }}
            >
              <span
                className="font-heading font-extrabold leading-none tracking-normal text-[#0A0F1A]"
                style={{ fontSize: "clamp(0.85rem, 2.2vw, 1.5rem)" }}
              >
                حضّرني
              </span>
            </div>
          )}
        </div>
      )}

      {/* Conservative wordmark plaque below quiet zone (keeps 0 occluded modules for max distance) */}
      {(computed.fallback || computed.model?.variant === "conservative") && (
        <div
          dir="rtl"
          className="mt-1.5 flex items-center justify-center gap-2 border-t border-slate-200/90 pt-1.5 w-full"
        >
          <span className="h-2 w-2 rounded-sm bg-[#0A0F1A]" aria-hidden="true" />
          <span className="font-heading text-base sm:text-xl font-extrabold tracking-tight text-[#0A0F1A]">
            حضّرني
          </span>
          <span className="text-[11px] sm:text-xs font-bold text-slate-600">
            • امسح الكود لتسجيل الحضور
          </span>
        </div>
      )}
    </div>
  );
});
