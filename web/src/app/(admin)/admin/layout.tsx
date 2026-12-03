"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useLayoutEffect, useState } from "react";
import { ArrowLeftIcon, CalendarDaysIcon, KeyIcon, LayoutDashboardIcon, MoonIcon, SettingsIcon, SunIcon, TagsIcon, TicketIcon, UsersIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  Sidebar,
  SidebarContent,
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
import { api } from "@/lib/api-client";
import type { PersonView } from "@/lib/types";
import { cn } from "@/lib/utils";

const THEME_KEY = "admin-theme";

const links = [
  { href: "/admin", label: "Dashboard", icon: LayoutDashboardIcon, exact: true },
  { href: "/admin/events", label: "Events", icon: CalendarDaysIcon },
  { href: "/admin/categories", label: "Categories", icon: TagsIcon },
  { href: "/admin/tickets", label: "Tickets", icon: TicketIcon },
  { href: "/admin/users", label: "Users", icon: UsersIcon },
  { href: "/admin/settings", label: "Settings", icon: SettingsIcon },
  { href: "/admin/roles", label: "Roles", icon: KeyIcon },
];

type Theme = "dark" | "light";

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  const [theme, setTheme] = useState<Theme>("dark");
  const [ready, setReady] = useState(false);
  const [name, setName] = useState("");
  const [impersonating, setImpersonating] = useState(false);

  useLayoutEffect(() => {
    const root = document.documentElement;
    root.classList.toggle("dark", theme === "dark");
    return () => root.classList.remove("dark");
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
    api<{ person: PersonView | null; permissions?: { surface: string }[]; impersonating?: boolean }>("/api/me")
      .then((body) => {
        const admin = body.permissions?.some((item) => item.surface === "admin");
        if (!body.person || !admin) {
          window.location.replace("/");
          return;
        }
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
    window.location.href = "/admin";
  }

  function choose(next: Theme) {
    setTheme(next);
    localStorage.setItem(THEME_KEY, next);
  }

  const shell = cn("admin min-h-svh bg-background font-sans text-foreground", theme === "dark" && "dark");

  if (!ready) {
    return (
      <div className={cn(shell, "grid gap-3 p-6")}>
        <Skeleton className="h-8 w-40" />
        <Skeleton className="h-24 w-full" />
      </div>
    );
  }

  return (
    <TooltipProvider>
      <SidebarProvider className={shell}>
        <Sidebar collapsible="offcanvas">
          <SidebarHeader>
            <SidebarMenu>
              <SidebarMenuItem>
                <SidebarMenuButton size="lg" render={<Link href="/admin" />}>
                  <span className="flex size-8 items-center justify-center rounded-lg bg-foreground text-sm font-medium text-background">s</span>
                  <span className="grid text-left leading-tight">
                    <span className="font-medium">sorak</span>
                    <span className="text-xs text-muted-foreground">Admin</span>
                  </span>
                </SidebarMenuButton>
              </SidebarMenuItem>
            </SidebarMenu>
          </SidebarHeader>
          <SidebarContent>
            <SidebarGroup>
              <SidebarGroupLabel>Menu</SidebarGroupLabel>
              <SidebarGroupContent>
                <SidebarMenu>
                  {links.map((link) => {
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
          <div className="flex flex-1 flex-col gap-4 p-4 md:p-6">{children}</div>
        </SidebarInset>
      </SidebarProvider>
    </TooltipProvider>
  );
}
