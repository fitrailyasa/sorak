"use client";

import { useEffect } from "react";
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";

import { notify } from "@/lib/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { Pagination, PaginationContent, PaginationItem } from "@/components/ui/pagination";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

export const dialogClass = "max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg";

export function Notice({ children, tone = "error" }: { children: string; tone?: "error" | "ok" }) {
  useEffect(() => {
    if (children) void notify(children, tone);
  }, [children, tone]);
  return null;
}

/** sorak badge tones: electric blue, stage night, and soft state colours. Dark mode variants keep contrast on #090D16. */
const tones = [
  "tone-volt border-transparent bg-[#0055ff] text-white",
  "tone-sky border-transparent bg-[#eef3ff] text-[#0044cc] dark:bg-[#0055ff]/20 dark:text-[#9ec2ff]",
  "tone-ok border-transparent bg-emerald-500/12 text-emerald-700 dark:bg-emerald-400/15 dark:text-emerald-300",
  "tone-warn border-transparent bg-amber-500/15 text-amber-700 dark:bg-amber-400/15 dark:text-amber-300",
  "tone-bad border-transparent bg-rose-500/12 text-rose-700 dark:bg-rose-400/15 dark:text-rose-300",
  "tone-night border-transparent bg-[#090d16] text-white dark:bg-white dark:text-[#090d16]",
  "tone-mono border-transparent bg-slate-500/12 text-slate-700 dark:bg-white/10 dark:text-slate-200",
  "tone-line border-[#0055ff]/40 bg-transparent text-[#0055ff] dark:border-[#9ec2ff]/40 dark:text-[#9ec2ff]",
];

const named: Record<string, string> = {
  admin: tones[0],
  organizer: tones[3],
  door: tones[2],
  buyer: tones[1],
  published: tones[2],
  draft: tones[3],
  issued: tones[7],
  held: tones[3],
  owned: tones[1],
  listed: tones[0],
  redeemed: tones[2],
  open: tones[3],
  confirming: tones[1],
  paid: tones[2],
  owed: tones[3],
  sent: tones[2],
  failed: tones[4],
  cancelled: tones[7],
  expired: tones[5],
  client: tones[1],
  on: tones[2],
  off: tones[4],
  required: tones[0],
  set: tones[5],
  empty: tones[4],
  count: tones[6],
};

export function toneClass(key: string): string {
  const known = named[key.toLowerCase()];
  if (known) return known;
  let hash = 0;
  for (const char of key) hash = (hash * 33 + char.charCodeAt(0)) >>> 0;
  return tones[hash % tones.length];
}

export function RoleBadge({ role }: { role: string }) {
  return <Badge className={toneClass(role)}>{role}</Badge>;
}

export function ToneBadge({ children, tone }: { children: React.ReactNode; tone: string }) {
  return <Badge className={toneClass(tone)}>{children}</Badge>;
}

export function IconButton({
  label,
  children,
  size = "icon-sm",
  className,
  ...props
}: { label: string } & React.ComponentProps<typeof Button>) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button size={size} aria-label={label} className={cn("icon-btn", className)} {...props}>
            {children}
            <span className="sr-only">{label}</span>
          </Button>
        }
      />
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

export function Pager({ page, pages, onPage }: { page: number; pages: number; onPage: (page: number) => void }) {
  return (
    <Pagination className="mx-0 w-full justify-between sm:justify-start">
      <PaginationContent className="w-full justify-between sm:w-auto">
        <PaginationItem>
          <IconButton label="Previous" variant="outline" disabled={page <= 1} onClick={() => onPage(page - 1)}>
            <ChevronLeftIcon />
          </IconButton>
        </PaginationItem>
        <PaginationItem>
          <span className="px-2 text-sm text-muted-foreground">{page} / {pages}</span>
        </PaginationItem>
        <PaginationItem>
          <IconButton label="Next" variant="outline" disabled={page >= pages} onClick={() => onPage(page + 1)}>
            <ChevronRightIcon />
          </IconButton>
        </PaginationItem>
      </PaginationContent>
    </Pagination>
  );
}
