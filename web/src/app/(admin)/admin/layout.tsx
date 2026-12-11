"use client";

import Link from "next/link";
import { Anton, DM_Mono, Inter_Tight } from "next/font/google";
import { m } from "motion/react";
import { usePathname } from "next/navigation";
import { useEffect, useLayoutEffect, useState } from "react";
import { ArrowLeftIcon, CalendarDaysIcon, KeyIcon, LandmarkIcon, LayoutDashboardIcon, LogOutIcon, MoonIcon, ReceiptIcon, SettingsIcon, SunIcon, TagsIcon, TicketIcon, UsersIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarRail,
  SidebarSeparator,
  SidebarTrigger,
} from "@/components/ui/sidebar";
import { Skeleton } from "@/components/ui/skeleton";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AuthSync, publishAuth } from "@/components/auth-sync";
import { MotionRoot } from "@/components/motion-root";
import { api } from "@/lib/api-client";
import type { PersonView } from "@/lib/types";
import { cn } from "@/lib/utils";

const anton = Anton({ subsets: ["latin"], weight: "400", variable: "--font-anton" });
const interTight = Inter_Tight({ subsets: ["latin"], weight: ["400", "500", "600", "700", "800"], variable: "--font-inter-tight" });
const dmMono = DM_Mono({ subsets: ["latin"], weight: ["400", "500"], variable: "--font-dm-mono" });
const fontVars = [anton.variable, interTight.variable, dmMono.variable];
const THEME_KEY = "admin-theme";

function ContentSkeleton({ path }: { path: string }) {
  if (path.startsWith("/admin/settings")) return <SettingsSkeleton />;
  const action = ["/admin/users", "/admin/events", "/admin/categories", "/admin/tickets", "/admin/roles"].some((item) => path === item || path.startsWith(`${item}/`));
  const headed = action || path === "/admin" || path.startsWith("/admin/transactions");
  if (!headed) {
    return (
      <>
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-64 w-full" />
      </>
    );
  }
  return (
    <>
      <div className={action ? "page-head flex items-center justify-between gap-3" : "page-head"}>
        <Skeleton className="h-8 w-40" />
        {action ? <Skeleton className="skel-action size-8 shrink-0" /> : null}
      </div>
      <Skeleton className="h-64 w-full" />
    </>
  );
}

function SettingsSkeleton() {
  return (
    <Card>
      <CardHeader className="grid gap-2">
        <Skeleton className="h-7 w-32" />
        <Skeleton className="h-4 w-80 max-w-full" />
      </CardHeader>
      <CardContent className="grid gap-4">
        <div className="flex flex-wrap gap-2">
          {Array.from({ length: 5 }, (_, index) => <Skeleton key={index} className="h-8 w-20" />)}
        </div>
        <div className="grid gap-4 md:grid-cols-2">
          <Skeleton className="h-14 w-full" />
          <Skeleton className="h-14 w-full" />
        </div>
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-16 w-full" />
        <div className="grid gap-4 md:grid-cols-2">
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-24 w-full" />
        </div>
        <Skeleton className="size-8" />
      </CardContent>
    </Card>
  );
}

const links = [
  { href: "/admin", label: "Dashboard", icon: LayoutDashboardIcon, exact: true, any: ["view-dashboard"] },
  { href: "/admin/events", label: "Events", icon: CalendarDaysIcon, any: ["view-event", "create-event", "edit-event", "delete-event", "open-event", "admin.catalog"] },
  { href: "/admin/categories", label: "Categories", icon: TagsIcon, any: ["view-category", "create-category", "edit-category", "delete-category", "admin.catalog"] },
  { href: "/admin/tickets", label: "Tickets", icon: TicketIcon, any: ["view-ticket", "create-ticket", "edit-ticket", "delete-ticket", "admin.catalog"] },
  { href: "/admin/transactions", label: "Transactions", icon: ReceiptIcon, any: ["view-dashboard"] },
  { href: "/admin/payouts", label: "Payouts", icon: LandmarkIcon, any: ["view-dashboard"] },
  { href: "/admin/users", label: "Users", icon: UsersIcon, any: ["view-user", "create-user", "edit-user", "delete-user", "impersonate-user", "admin.users"] },
  { href: "/admin/settings", label: "Settings", icon: SettingsIcon, any: ["view-settings", "edit-settings", "admin.settings"] },
  { href: "/admin/roles", label: "Roles", icon: KeyIcon, any: ["view-role", "create-role", "edit-role", "delete-role", "admin.roles"] },
];

type Theme = "dark" | "light";

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  const [theme, setTheme] = useState<Theme>("dark");
  const [ready, setReady] = useState(false);
  const [name, setName] = useState("");
  const [impersonating, setImpersonating] = useState(false);
  const [grants, setGrants] = useState<string[]>([]);
  const [brand, setBrand] = useState({ title: "sorak", logo: "" });

  useLayoutEffect(() => {
    const root = document.documentElement;
    root.classList.add("admin-skin", ...fontVars);
    root.classList.toggle("dark", theme === "dark");
    return () => {
      root.classList.remove("admin-skin", ...fontVars);
      root.classList.remove("dark");
    };
  }, [theme]);

  useEffect(() => {
    const saved = localStorage.getItem(THEME_KEY) ?? localStorage.getItem("sorak-admin-theme");
    if (saved === "light" || saved === "dark") {
      setTheme(saved);
      localStorage.setItem(THEME_KEY, saved);
    }
    localStorage.removeItem("sorak-admin-theme");
  }, []);

  useEffect(() => {
    function onProfile(event: Event) {
      const next = (event as CustomEvent<string>).detail;
      if (next) setName(next);
    }
    window.addEventListener("profile-changed", onProfile);
    return () => window.removeEventListener("profile-changed", onProfile);
  }, []);

  useEffect(() => {
    fetch("/api/settings/public", { cache: "no-store" })
      .then((response) => response.json())
      .then((body: { title?: string; hasLogo?: boolean; logoVersion?: number }) => {
        setBrand({
          title: body.title || "sorak",
          logo: body.hasLogo ? `/api/brand/logo?v=${body.logoVersion || 0}` : "",
        });
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    api<{ person: PersonView | null; permissions?: { key: string; surface: string }[]; impersonating?: boolean }>("/api/me")
      .then((body) => {
        const admin = body.permissions?.some((item) => item.surface === "admin");
        if (!body.person || !admin) {
          window.location.replace("/");
          return;
        }
        setGrants((body.permissions ?? []).map((item) => item.key));
        setName(body.person.displayName || body.person.email || "Admin");
        setImpersonating(Boolean(body.impersonating));
        setReady(true);
      })
      .catch(() => {
        window.location.replace("/login?next=/admin");
      });
  }, []);

  async function stopImpersonating() {
    await api("/api/admin/impersonate/stop", { method: "POST" });
    publishAuth(true);
    window.location.href = "/admin";
  }

  async function logOut() {
    await api("/api/auth/session", { method: "DELETE" });
    publishAuth(false);
    window.location.href = "/";
  }

  function choose(next: Theme) {
    setTheme(next);
    localStorage.setItem(THEME_KEY, next);
  }

  const shell = cn("admin min-h-svh bg-background text-foreground", interTight.className, ...fontVars, theme === "dark" && "dark");

  if (!ready) {
    return (
      <SidebarProvider className={shell}>
        <AuthSync />
        <Sidebar collapsible="offcanvas">
          <SidebarHeader>
            <div className="flex items-center gap-2 px-2 py-1" aria-hidden="true">
              <Skeleton className="size-8 shrink-0" />
              <Skeleton className="h-4 w-24" />
            </div>
          </SidebarHeader>
          <SidebarContent>
            <SidebarGroup>
              <SidebarGroupContent>
                <div className="grid gap-2" aria-hidden="true">
                  <Skeleton className="h-3 w-12" />
                  {Array.from({ length: 8 }, (_, index) => <Skeleton key={index} className="h-8 w-full" />)}
                </div>
              </SidebarGroupContent>
            </SidebarGroup>
          </SidebarContent>
          <SidebarFooter>
            <Skeleton className="h-8 w-full" aria-hidden="true" />
          </SidebarFooter>
        </Sidebar>
        <SidebarInset aria-busy="true">
          <p className="sr-only">Loading</p>
          <header className="flex h-12 items-center gap-2 border-b px-3 md:px-4" aria-hidden="true">
            <Skeleton className="size-7" />
            <Skeleton className="ml-auto h-7 w-28" />
          </header>
          <div className="grid flex-1 content-start gap-4 p-4 md:p-6" aria-hidden="true">
            <ContentSkeleton path={path} />
          </div>
        </SidebarInset>
      </SidebarProvider>
    );
  }

  return (
    <TooltipProvider>
      <AuthSync />
      <SidebarProvider className={shell}>
        <Sidebar collapsible="offcanvas">
          <SidebarHeader>
            <SidebarMenu>
              <SidebarMenuItem>
                <SidebarMenuButton size="lg" render={<Link href="/admin" />}>
                  {brand.logo ? <img className="brand-mark" src={brand.logo} alt="" /> : <span className="brand-mark">{brand.title.slice(0, 1)}</span>}
                  <span className="brand-title">{brand.title}</span>
                </SidebarMenuButton>
              </SidebarMenuItem>
            </SidebarMenu>
          </SidebarHeader>
          <SidebarContent>
            <SidebarGroup>
              <SidebarGroupLabel>Menu</SidebarGroupLabel>
              <SidebarGroupContent>
                <SidebarMenu>
                  {links.filter((link) => link.any.some((key) => grants.includes(key))).map((link) => {
                    const current = link.exact ? path === link.href : path.startsWith(link.href);
                    const Icon = link.icon;
                    return (
                      <SidebarMenuItem key={link.href}>
                        <SidebarMenuButton isActive={current} tooltip={link.label} render={<Link href={link.href} />}>
                          <Icon />
                          <span>{link.label}</span>
                        </SidebarMenuButton>
                      </SidebarMenuItem>
                    );
                  })}
                </SidebarMenu>
              </SidebarGroupContent>
            </SidebarGroup>
            <SidebarSeparator />
            <SidebarGroup>
              <SidebarGroupContent>
                <SidebarMenu>
                  <SidebarMenuItem>
                    <SidebarMenuButton tooltip="Back to site" render={<Link href="/events" />}>
                      <ArrowLeftIcon />
                      <span>Back to site</span>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                </SidebarMenu>
              </SidebarGroupContent>
            </SidebarGroup>
          </SidebarContent>
          <SidebarFooter>
            <SidebarMenu>
              <SidebarMenuItem>
                <SidebarMenuButton tooltip="Logout" onClick={() => void logOut()}>
                  <LogOutIcon />
                  <span>Logout</span>
                </SidebarMenuButton>
              </SidebarMenuItem>
            </SidebarMenu>
          </SidebarFooter>
          <SidebarRail />
        </Sidebar>
        <SidebarInset>
          <header className="flex h-12 items-center gap-2 border-b px-3 md:px-4">
            <SidebarTrigger />
            {impersonating ? <Button type="button" size="sm" variant="outline" onClick={() => void stopImpersonating()}>Stop impersonating</Button> : null}
            <ToggleGroup
              value={[theme]}
              onValueChange={(value) => {
                const next = value[value.length - 1];
                if (next === "dark" || next === "light") choose(next);
              }}
              variant="outline"
              size="sm"
              spacing={0}
              className="ml-auto"
            >
              <Tooltip>
                <TooltipTrigger
                  render={
                    <ToggleGroupItem value="dark" aria-label="Dark" className="px-2">
                      <MoonIcon />
                    </ToggleGroupItem>
                  }
                />
                <TooltipContent>Dark</TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger
                  render={
                    <ToggleGroupItem value="light" aria-label="Light" className="px-2">
                      <SunIcon />
                    </ToggleGroupItem>
                  }
                />
                <TooltipContent>Light</TooltipContent>
              </Tooltip>
            </ToggleGroup>
            <Link href="/admin/profile" className="max-w-48 truncate text-sm font-medium hover:underline">
              {name}
            </Link>
          </header>
          <MotionRoot>
            <m.div
              key={path}
              className="admin-page flex flex-1 flex-col gap-4 p-4 md:p-6"
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
            >
              {children}
            </m.div>
          </MotionRoot>
        </SidebarInset>
      </SidebarProvider>
    </TooltipProvider>
  );
}
