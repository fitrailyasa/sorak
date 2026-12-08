import "./fan.css";

import { SiteShell } from "@/components/site-shell";

export default function ClientLayout({ children }: { children: React.ReactNode }) {
  return <SiteShell>{children}</SiteShell>;
}
