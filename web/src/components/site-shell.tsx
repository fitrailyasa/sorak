import { AuthSync } from "@/components/auth-sync";
import { Header } from "@/components/header";
import { loadPublic } from "@/lib/site";

export async function SiteShell({ children }: { children: React.ReactNode }) {
  const site = await loadPublic();
  return (
    <div className="site">
      <AuthSync />
      <Header siteName={site.title} />
      <main className="wrap">{children}</main>
    </div>
  );
}
