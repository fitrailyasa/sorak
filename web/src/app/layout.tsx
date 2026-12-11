import { InstallPrompt } from "@/components/install-prompt";
import { loadPublic } from "@/lib/site";
import type { Metadata } from "next";
import "./globals.css";
import { Geist } from "next/font/google";
import { cn } from "@/lib/utils";

const geist = Geist({subsets:['latin'],variable:'--font-sans'});

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const site = await loadPublic();
  return {
    title: site.title,
    description: site.description,
    applicationName: site.title,
    appleWebApp: { capable: true, title: site.title, statusBarStyle: "default" },
    icons: site.hasFavicon
      ? { icon: [{ url: `/api/brand/favicon?v=${site.faviconVersion}`, type: "image/x-icon" }], apple: "/icon-192.png" }
      : {
          icon: [
            { url: "/icon-192.png", sizes: "192x192", type: "image/png" },
            { url: "/icon-512.png", sizes: "512x512", type: "image/png" },
          ],
          apple: "/icon-192.png",
        },
  };
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="id" className={cn("font-sans", geist.variable)}>
      <body>
        <InstallPrompt>{children}</InstallPrompt>
      </body>
    </html>
  );
}
