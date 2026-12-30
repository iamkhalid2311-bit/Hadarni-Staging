import React from "react";

/**
 * Pure decorative split-screen artwork for the Hadarni login page.
 * Renders a crisp dark canvas filled with scattered attendance-domain icons
 * (QR, verification shield/target, spreadsheet export) around a central Hadarni QR mark.
 */
export function LoginSplitArtwork() {
  return (
    <div
      aria-hidden="true"
      className="relative hidden lg:flex min-h-screen w-full items-center justify-center overflow-hidden bg-[#0c0e10] select-none"
    >
      {/* Subtle Cobalt radial glow behind focal center */}
      <div
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            "radial-gradient(circle at 50% 50%, rgba(42, 133, 255, 0.12) 0%, rgba(12, 14, 16, 0) 58%)",
        }}
      />

      {/* Repeating scattered attendance-domain SVG pattern */}
      <svg
        className="pointer-events-none absolute inset-0 h-full w-full text-white/[0.78]"
        xmlns="http://www.w3.org/2000/svg"
      >
        <defs>
          <pattern
            id="hadarni-login-pattern"
            width="220"
            height="220"
            patternUnits="userSpaceOnUse"
          >
            {/* Mini QR Icon 1 */}
            <g transform="translate(18 22) rotate(-14)" stroke="currentColor" strokeWidth="1.6" fill="none">
              <rect x="0" y="0" width="20" height="20" rx="3.5" />
              <rect x="3.5" y="3.5" width="5" height="5" rx="1" />
              <rect x="11.5" y="3.5" width="5" height="5" rx="1" />
              <rect x="3.5" y="11.5" width="5" height="5" rx="1" />
              <path d="M12 12h2v2h-2zm3 3h2v2h-2zm-3 2h2" />
            </g>

            {/* Target / Presence Ring 1 */}
            <g transform="translate(105 16) rotate(12)" stroke="currentColor" strokeWidth="1.6" fill="none">
              <circle cx="11" cy="11" r="8" />
              <circle cx="11" cy="11" r="3.5" />
              <path d="M11 0v3M11 19v3M0 11h3M19 11h3" strokeLinecap="round" />
            </g>

            {/* Spreadsheet / Sheet Export Badge 1 */}
            <g transform="translate(174 36) rotate(18)" stroke="currentColor" strokeWidth="1.5" fill="none">
              <path d="M4 1h9l5 5v13a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V3a2 2 0 0 1 2-2z" />
              <path d="M13 1v5h5" />
              <text
                x="10"
                y="15.5"
                textAnchor="middle"
                fill="currentColor"
                stroke="none"
                fontSize="6.5"
                fontWeight="800"
                fontFamily="sans-serif"
              >
                XL
              </text>
            </g>

            {/* Mini QR Icon 2 */}
            <g transform="translate(64 88) rotate(15)" stroke="currentColor" strokeWidth="1.5" fill="none">
              <rect x="0" y="0" width="18" height="18" rx="3" />
              <rect x="3" y="3" width="4.5" height="4.5" rx="0.8" />
              <rect x="10.5" y="3" width="4.5" height="4.5" rx="0.8" />
              <rect x="3" y="10.5" width="4.5" height="4.5" rx="0.8" />
              <path d="M11 11h4v4" />
            </g>

            {/* Cobalt Accent Check / Shield */}
            <g transform="translate(142 104) rotate(-10)" stroke="#2a85ff" strokeWidth="1.8" fill="none">
              <path d="M10 1.5l7 3v5c0 4.5-3 8.2-7 9.5-4-1.3-7-5-7-9.5v-5l7-3z" />
              <path d="M7 10.2l2.1 2.1 4-4.2" strokeLinecap="round" strokeLinejoin="round" />
            </g>

            {/* Target / Presence Ring 2 */}
            <g transform="translate(22 154) rotate(-18)" stroke="currentColor" strokeWidth="1.6" fill="none">
              <circle cx="10" cy="10" r="7.5" />
              <circle cx="10" cy="10" r="3" />
              <path d="M10 0v2.5M10 17.5V20M0 10h2.5M17.5 10H20" strokeLinecap="round" />
            </g>

            {/* Spreadsheet Badge 2 */}
            <g transform="translate(106 164) rotate(-12)" stroke="currentColor" strokeWidth="1.5" fill="none">
              <path d="M4 1h8l5 5v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V3a2 2 0 0 1 2-2z" />
              <path d="M12 1v5h5" />
              <text
                x="9.5"
                y="15"
                textAnchor="middle"
                fill="currentColor"
                stroke="none"
                fontSize="6"
                fontWeight="800"
                fontFamily="sans-serif"
              >
                XL
              </text>
            </g>

            {/* Mini QR Icon 3 */}
            <g transform="translate(178 168) rotate(22)" stroke="currentColor" strokeWidth="1.5" fill="none">
              <rect x="0" y="0" width="18" height="18" rx="3" />
              <rect x="3" y="3" width="4.5" height="4.5" rx="0.8" />
              <rect x="10.5" y="3" width="4.5" height="4.5" rx="0.8" />
              <rect x="3" y="10.5" width="4.5" height="4.5" rx="0.8" />
              <path d="M11 11h3v3h-3z" />
            </g>
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill="url(#hadarni-login-pattern)" />
      </svg>

      {/* Vignette fade around edges + soft clear zone behind focal center QR */}
      <div
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            "radial-gradient(circle at 50% 50%, rgba(12,14,16,0.92) 0%, rgba(12,14,16,0.75) 14%, rgba(12,14,16,0.12) 48%, rgba(12,14,16,0.72) 100%)",
        }}
      />

      {/* Focal Center Hadarni QR Mark */}
      <div className="relative z-10 flex items-center justify-center rounded-[28px] border border-white/10 bg-[#0c0e10]/90 p-5 shadow-[0_24px_80px_rgba(0,0,0,0.65)] backdrop-blur-sm">
        <svg
          width="88"
          height="88"
          viewBox="0 0 88 88"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
        >
          {/* Top-left finder */}
          <rect x="6" y="6" width="28" height="28" rx="7" stroke="#fcfcfc" strokeWidth="5" />
          <rect x="15.5" y="15.5" width="9" height="9" rx="2.5" fill="#fcfcfc" />

          {/* Top-right finder */}
          <rect x="54" y="6" width="28" height="28" rx="7" stroke="#fcfcfc" strokeWidth="5" />
          <rect x="63.5" y="15.5" width="9" height="9" rx="2.5" fill="#fcfcfc" />

          {/* Bottom-left finder */}
          <rect x="6" y="54" width="28" height="28" rx="7" stroke="#fcfcfc" strokeWidth="5" />
          <rect x="15.5" y="63.5" width="9" height="9" rx="2.5" fill="#fcfcfc" />

          {/* Bottom-right Hadarni Cobalt Checkmark */}
          <path
            d="M52 67.5L61.5 77L81 56.5"
            stroke="#2a85ff"
            strokeWidth="7"
            strokeLinecap="round"
            strokeLinejoin="round"
          />

          {/* Subtle QR center matrix dots */}
          <rect x="41" y="15" width="6" height="6" rx="1.5" fill="#fcfcfc" fillOpacity="0.85" />
          <rect x="41" y="26" width="6" height="6" rx="1.5" fill="#fcfcfc" fillOpacity="0.65" />
          <rect x="15" y="41" width="6" height="6" rx="1.5" fill="#fcfcfc" fillOpacity="0.85" />
          <rect x="26" y="41" width="6" height="6" rx="1.5" fill="#fcfcfc" fillOpacity="0.65" />
          <rect x="40" y="40" width="8" height="8" rx="2" fill="#2a85ff" />
        </svg>
      </div>
    </div>
  );
}

