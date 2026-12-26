"use client";

import React, { useMemo } from "react";
import { QRCodeSVG } from "qrcode.react";
import {
  BRANDED_QR_COLORS,
  BRANDED_QR_QUIET_ZONE_MODULES,
  buildBrandedQrMatrix,
  buildStandardSquareQrPath,
  type BrandedQrVariant,
} from "@/lib/branded-qr";

export interface BrandedQrProps {
  value: string;
  variant?: BrandedQrVariant;
  sizeMode?: "standard" | "fullscreen";
  ariaLabel?: string;
  className?: string;
}

/**
 * Lecture-Hall High-Reliability Standard Square QR Display.
 *
 * Uses pure square solid black (#000000) modules, standard 7×7 square finder
 * patterns, ECC M for larger physical module dimensions, and a strict 4-module
 * pure white (#FFFFFF) quiet zone with zero decorative corners, gradients, blur,
 * or in-matrix overlays. Hadarni branding sits strictly in the outer frame below.
 */
export const BrandedQr = React.memo(function BrandedQr({
  value,
  variant = "standard-square",
  sizeMode = "standard",
  ariaLabel = "رمز QR لتسجيل الحضور في حضّرني",
  className,
}: BrandedQrProps) {
  const computed = useMemo(() => {
    try {
      const model = buildBrandedQrMatrix(value, variant, "M");
      const pathData = buildStandardSquareQrPath(model);
      return { model, pathData, useStandardFallback: false as const };
    } catch {
      return { model: null, pathData: "", useStandardFallback: true as const };
    }
  }, [value, variant]);

  // Responsive viewport-clamped sizing using CSS custom properties so mobile
  // and tablet never overflow horizontally while desktop/fullscreen maximize scan area.
  const qrSizeVars = (
    sizeMode === "fullscreen"
      ? {
          "--qr-sm": "min(calc(100vw - 44px), calc(100dvh - 290px), 700px)",
          "--qr-lg": "min(calc(100dvh - 144px), calc(100vw - 370px), 900px)",
        }
      : {
          "--qr-sm": "min(calc(100vw - 44px), calc(100dvh - 360px), 630px)",
          "--qr-lg": "min(calc(100dvh - 204px), calc(100vw - 340px), 820px)",
        }
  ) as React.CSSProperties;

  return (
    <div
      data-testid="hadarni-qr-frame"
      data-qr-variant={computed.useStandardFallback ? "fallback" : computed.model.variant}
      data-qr-size-mode={sizeMode}
      data-qr-version={computed.model?.moduleCount ? (computed.model.moduleCount - 17) / 4 : ""}
      data-qr-modules={computed.model?.moduleCount ?? ""}
      className={`max-w-full flex flex-col items-center justify-center rounded-2xl bg-white p-2.5 sm:p-3.5 lg:p-4 border border-slate-200/90 shadow-[0_20px_50px_-15px_rgba(15,23,42,0.16)] select-none ${
        className ?? ""
      }`}
    >
      {computed.useStandardFallback || !computed.model ? (
        <div
          style={qrSizeVars}
          className="relative flex items-center justify-center bg-white max-w-full aspect-square w-[var(--qr-sm)] lg:w-[var(--qr-lg)]"
        >
          <QRCodeSVG
            value={value}
            size={820}
            level="M"
            marginSize={BRANDED_QR_QUIET_ZONE_MODULES}
            bgColor={BRANDED_QR_COLORS.background}
            fgColor={BRANDED_QR_COLORS.foreground}
            className="block h-full w-full max-w-full"
            aria-label={ariaLabel}
          />
        </div>
      ) : (
        <div
          style={qrSizeVars}
          className="relative flex items-center justify-center bg-white max-w-full aspect-square w-[var(--qr-sm)] lg:w-[var(--qr-lg)]"
        >
          <svg
            viewBox={`0 0 ${computed.model.totalViewBoxSize} ${computed.model.totalViewBoxSize}`}
            role="img"
            aria-label={ariaLabel}
            className="block h-full w-full max-w-full"
            shapeRendering="crispEdges"
            data-qr-svg="standard-square"
          >
            {/* Minimum 4-module pure white quiet zone + pure white background */}
            <rect
              x={0}
              y={0}
              width={computed.model.totalViewBoxSize}
              height={computed.model.totalViewBoxSize}
              fill={BRANDED_QR_COLORS.background}
            />

            {/* Standard square black modules, 7×7 square finder patterns, timing & alignment */}
            <path d={computed.pathData} fill={BRANDED_QR_COLORS.foreground} />
          </svg>
        </div>
      )}

      {/* Hadarni brand plaque strictly outside the 4-module quiet zone */}
      <div
        dir="rtl"
        className="mt-2 sm:mt-2.5 pt-2 sm:pt-2.5 border-t border-slate-100 w-full flex items-center justify-center gap-2 text-slate-900"
      >
        <span className="inline-flex items-center gap-1.5 font-heading text-sm sm:text-base font-extrabold tracking-tight text-slate-950">
          <span
            className="inline-block h-2 w-2 rounded-full bg-slate-950"
            aria-hidden="true"
          />
          حضّرني
        </span>
        <span className="text-slate-300 font-bold" aria-hidden="true">
          •
        </span>
        <span className="text-[11px] sm:text-xs font-semibold text-slate-600">
          امسح الكود لتسجيل الحضور
        </span>
      </div>
    </div>
  );
});
