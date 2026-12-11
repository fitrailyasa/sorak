import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type { Page } from "@playwright/test";

export type Run = {
  name: string;
  email: string;
  phone: string;
  password: string;
  eventId?: string;
  eventName?: string;
};

const runFile = join(process.cwd(), "e2e", ".run.json");

export function saveRun(run: Run) {
  writeFileSync(runFile, JSON.stringify(run));
}

export function loadRun(): Run {
  return JSON.parse(readFileSync(runFile, "utf8")) as Run;
}

export async function login(page: Page, email: string, password = "password") {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Login" }).click();
  const banner = page.locator("p.banner");
  const failure = banner.waitFor().then(async () => new Error(await banner.innerText()));
  failure.catch(() => undefined);
  const result = await Promise.race([
    page.waitForURL((url) => !url.pathname.endsWith("/login"), { waitUntil: "domcontentloaded" }).then(() => null),
    failure,
  ]);
  if (result instanceof Error) throw result;
}

export async function logout(page: Page) {
  const cancel = page.getByRole("button", { name: "Cancel" });
  if (await cancel.isVisible().catch(() => false)) await cancel.click();
  const back = page.getByRole("link", { name: "Back to site" });
  if (await back.isVisible().catch(() => false)) await back.click();
  const logoutButton = page.getByRole("button", { name: "Logout" });
  if (!(await logoutButton.isVisible().catch(() => false))) {
    const menu = page.getByRole("button", { name: "Menu" });
    if (await menu.isVisible().catch(() => false)) await menu.click();
  }
  if (!(await logoutButton.isVisible().catch(() => false))) {
    await page.getByRole("button", { name: "More" }).click();
  }
  await logoutButton.click();
  await page.waitForURL((url) => url.pathname === "/");
}
