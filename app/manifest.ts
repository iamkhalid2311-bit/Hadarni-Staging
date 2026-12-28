import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "حضّرني",
    short_name: "حضّرني",
    description: "نظام إلكتروني ذكي ومحكم لإدارة حضور وانصراف الطلاب",
    start_url: "/",
    display: "standalone",
    background_color: "#fdfbf7",
    theme_color: "#2563eb",
    icons: [
      {
        src: "/brand/hadarni-icon-192.png",
        sizes: "192x192",
        type: "image/png",
      },
      {
        src: "/brand/hadarni-icon-512.png",
        sizes: "512x512",
        type: "image/png",
      },
      {
        src: "/brand/hadarni-icon-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
  };
}
