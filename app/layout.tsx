import type { Metadata } from "next";
import "./globals.css";
import { Tajawal, Amiri } from "next/font/google";

import { ThemeProvider } from "@/components/theme-provider";
import { TerminologyProvider } from "@/components/terminology-provider";
import { GlobalLoadingProvider } from "@/components/ui/global-loading-provider";

const tajawal = Tajawal({
  variable: "--font-sans",
  subsets: ["arabic"],
  weight: ["200", "300", "400", "500", "700", "800", "900"],
});

const amiri = Amiri({
  variable: "--font-amiri",
  subsets: ["arabic"],
  weight: ["400", "700"],
});

function resolveMetadataBase(): URL | undefined {
  const raw = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (!raw) return undefined;
  try {
    return new URL(raw);
  } catch {
    return undefined;
  }
}

const resolvedMetadataBase = resolveMetadataBase();

export const metadata: Metadata = {
  ...(resolvedMetadataBase ? { metadataBase: resolvedMetadataBase } : {}),
  title: {
    default: "حضّرني | نظام إدارة الحضور الذكي",
    template: "%s | حضّرني",
  },
  applicationName: "حضّرني",
  description: "نظام إلكتروني ذكي ومحكم لإدارة حضور وانصراف الطلاب",
  icons: {
    icon: [{ url: "/icon.png", type: "image/png", sizes: "512x512" }],
    apple: [{ url: "/apple-icon.png", type: "image/png", sizes: "180x180" }],
  },
  appleWebApp: {
    capable: true,
    title: "حضّرني",
    statusBarStyle: "default",
  },
  openGraph: {
    siteName: "حضّرني",
    title: "حضّرني",
    description: "نظام إلكتروني ذكي ومحكم لإدارة حضور وانصراف الطلاب",
    locale: "ar_EG",
    type: "website",
    images: [
      {
        url: "/brand/hadarni-og.png",
        width: 1200,
        height: 630,
        alt: "شعار حضّرني",
      },
    ],
  },
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="ar"
      dir="rtl"
      suppressHydrationWarning
      className={`${tajawal.variable} ${amiri.variable} h-full antialiased`}
    >
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html: `(function(){try{var t=localStorage.getItem("app-theme");var d=t==="dark"||(!t&&window.matchMedia("(prefers-color-scheme: dark)").matches);if(d){document.documentElement.classList.add("dark");}else{document.documentElement.classList.remove("dark");}}catch(e){}})();`,
          }}
        />
      </head>
      <body 
        className="min-h-full flex flex-col font-sans relative transition-colors duration-500 bg-background text-foreground"
        suppressHydrationWarning
      >
        {/* Subtle calm background wash */}
        <div className="fixed inset-0 -z-10 pointer-events-none" aria-hidden="true">
          <div className="absolute inset-0 bg-[radial-gradient(1000px_520px_at_50%_-10%,var(--hd-accent-soft),transparent_62%)] opacity-55" />
        </div>
        
        <ThemeProvider>
          <TerminologyProvider>
            <GlobalLoadingProvider>
              {children}
            </GlobalLoadingProvider>
          </TerminologyProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}