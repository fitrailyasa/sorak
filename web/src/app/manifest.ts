import type { MetadataRoute } from "next";

import { loadPublic } from "@/lib/site";

export default async function manifest(): Promise<MetadataRoute.Manifest> {
  const site = await loadPublic();
  return {
    name: site.title,
    short_name: site.title,
    description: site.description,
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#7ecbff",
    theme_color: "#7ecbff",
    icons: site.hasLogo
      ? [{ src: `/api/brand/logo?v=${site.logoVersion}`, sizes: "512x512", type: "image/webp", purpose: "any" }]
      : [
          { src: "/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
          { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
        ],
  };
}
