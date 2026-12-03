import { Header } from "@/components/header";
import { loadPublic } from "@/lib/site";

export async function SiteShell({ children }: { children: React.ReactNode }) {
  const site = await loadPublic();
  return (
    <div className="site">
      <Header siteName={site.title} />
      <main className="wrap">{children}</main>
    </div>
  );
}
