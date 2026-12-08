import { Anton, DM_Mono, Inter_Tight } from "next/font/google";

import { AuthSync } from "@/components/auth-sync";
import { CursorBadge } from "@/components/fan/cursor-badge";
import { Footer } from "@/components/footer";
import { Header } from "@/components/header";
import { MotionRoot } from "@/components/motion-root";
import { loadPublic } from "@/lib/site";

const anton = Anton({ subsets: ["latin"], weight: "400", variable: "--font-anton" });
const interTight = Inter_Tight({ subsets: ["latin"], weight: ["400", "500", "600", "700", "800"], variable: "--font-inter-tight" });
const dmMono = DM_Mono({ subsets: ["latin"], weight: ["400", "500"], variable: "--font-dm-mono" });

export async function SiteShell({ children }: { children: React.ReactNode }) {
  const site = await loadPublic();
  return (
    <div className={`site ${anton.variable} ${interTight.variable} ${dmMono.variable}`}>
      <MotionRoot>
        <div className="sheet">
          <AuthSync />
          <CursorBadge />
          <Header siteName={site.title} logo={site.hasLogo ? `/api/brand/logo?v=${site.logoVersion}` : ""} downloadUrl={site.downloadUrl} />
          <main className="wrap">{children}</main>
          <Footer title={site.title} social={site.social} />
        </div>
      </MotionRoot>
    </div>
  );
}
