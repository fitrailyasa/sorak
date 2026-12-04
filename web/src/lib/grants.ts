"use client";

import { useEffect, useState } from "react";

import { api } from "@/lib/api-client";

export type GrantSurface = "admin" | "client";

export type GrantDef = { key: string; surface: GrantSurface };

export const permissionGroups: { label: string; items: GrantDef[] }[] = [
  { label: "Dashboard", items: [{ key: "view-dashboard", surface: "admin" }] },
  {
    label: "Events",
    items: [
      { key: "view-event", surface: "admin" },
      { key: "create-event", surface: "admin" },
      { key: "edit-event", surface: "admin" },
      { key: "delete-event", surface: "admin" },
      { key: "open-event", surface: "admin" },
    ],
  },
  {
    label: "Categories",
    items: [
      { key: "view-category", surface: "admin" },
      { key: "create-category", surface: "admin" },
      { key: "edit-category", surface: "admin" },
      { key: "delete-category", surface: "admin" },
    ],
  },
  {
    label: "Tickets",
    items: [
      { key: "view-ticket", surface: "admin" },
      { key: "create-ticket", surface: "admin" },
      { key: "edit-ticket", surface: "admin" },
      { key: "delete-ticket", surface: "admin" },
    ],
  },
  {
    label: "Users",
    items: [
      { key: "view-user", surface: "admin" },
      { key: "create-user", surface: "admin" },
      { key: "edit-user", surface: "admin" },
      { key: "delete-user", surface: "admin" },
      { key: "impersonate-user", surface: "admin" },
    ],
  },
  {
    label: "Roles",
    items: [
      { key: "view-role", surface: "admin" },
      { key: "create-role", surface: "admin" },
      { key: "edit-role", surface: "admin" },
      { key: "delete-role", surface: "admin" },
    ],
  },
  {
    label: "Settings",
    items: [
      { key: "view-settings", surface: "admin" },
      { key: "edit-settings", surface: "admin" },
    ],
  },
  {
    label: "Areas",
    items: [
      { key: "admin.users", surface: "admin" },
      { key: "admin.settings", surface: "admin" },
      { key: "admin.roles", surface: "admin" },
      { key: "admin.catalog", surface: "admin" },
      { key: "events.manage", surface: "client" },
      { key: "door.scan", surface: "client" },
      { key: "tickets.buy", surface: "client" },
    ],
  },
];

export const allPermissions = permissionGroups.flatMap((group) => group.items);

export function useGrants() {
  const [keys, setKeys] = useState<string[] | null>(null);
  useEffect(() => {
    api<{ permissions?: { key: string }[] }>("/api/me")
      .then((body) => setKeys((body.permissions ?? []).map((item) => item.key)))
      .catch(() => setKeys([]));
  }, []);
  return {
    ready: keys !== null,
    keys: keys ?? [],
    can: (key: string) => Boolean(keys?.includes(key)),
    canAny: (names: string[]) => names.some((key) => Boolean(keys?.includes(key))),
  };
}
