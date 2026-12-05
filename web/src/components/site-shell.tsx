import { Space_Grotesk } from "next/font/google";

import { AuthSync } from "@/components/auth-sync";
import { Header } from "@/components/header";
import { loadPublic } from "@/lib/site";

const grotesk = Space_Grotesk({ subsets: ["latin"], weight: ["500", "700"] });

export async function SiteShell({ children }: { children: React.ReactNode }) {
  const site = await loadPublic();
  return (
    <div className={`site ${grotesk.className}`}>
      <div className="sheet">
        <AuthSync />
        <Header siteName={site.title} logo={site.hasLogo ? `/api/brand/logo?v=${site.logoVersion}` : ""} downloadUrl={site.downloadUrl} />
        <main className="wrap">{children}</main>
      </div>
    </div>
  );
}
