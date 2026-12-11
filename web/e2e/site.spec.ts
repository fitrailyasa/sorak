import { execFileSync } from "node:child_process";

import { expect, test } from "@playwright/test";

import { loadRun, login, logout, saveRun, type Run } from "./helpers";

function emailCode(email: string): string {
  const log = execFileSync("docker", ["exec", "sorak-api-1", "cat", "/data/otp-outbox.log"], { encoding: "utf8" });
  const line = log.trim().split("\n").reverse().find((item) => item.startsWith(`email\t${email}\t`));
  if (!line) throw new Error(`No email code for ${email}`);
  return line.split("\t")[2] ?? "";
}

function buyer(): Run {
  return loadRun();
}

test("a wrong password is refused without saying which field failed", async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel("Email").fill("user@user.com");
  await page.getByLabel("Password").fill("wrong-password");
  await page.getByRole("button", { name: "Login" }).click();
  await expect(page.getByText("Email or password is wrong.")).toBeVisible();
  await expect(page).toHaveURL(/\/login$/);
});

test("registration offers buyer or organizer and opens My tickets", async ({ page }) => {
  const stamp = Date.now();
  const account: Run = {
    name: "Play Fan",
    email: `play${stamp}@example.com`,
    phone: `08${String(stamp).slice(-10)}`,
    password: "password",
  };
  saveRun(account);
  await page.goto("/register");
  await expect(page.locator("option")).toHaveText(["Buyer", "Organizer"]);
  await page.getByLabel("Name").fill(account.name);
  await page.getByLabel("Email").fill(account.email);
  await page.getByLabel("Phone number").fill(account.phone);
  await page.getByLabel("Password").fill(account.password);
  await page.getByLabel("Role").selectOption("buyer");
  await page.getByRole("button", { name: "Register" }).click();
  await page.waitForURL(/\/verify-email/);
  await expect(page.getByText(`Code sent to ${account.email}`)).toBeVisible();
  await page.getByLabel("Email code").fill(emailCode(account.email));
  await page.getByRole("button", { name: "Continue" }).click();
  await page.waitForURL(/\/events$/);
  await expect(page.getByRole("link", { name: "My tickets" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Organizer" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Door" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Dashboard" })).toHaveCount(0);
});

test("sale states and the seeded buyer header match the catalog", async ({ page }) => {
  await login(page, "user@user.com");
  const header = page.locator("header");
  await expect(header.getByRole("link", { name: "Events" })).toBeVisible();
  await expect(header.getByRole("link", { name: "My tickets" })).toBeVisible();
  await expect(header.getByRole("link", { name: "Organizer" })).toHaveCount(0);
  await expect(header.getByRole("link", { name: "Door" })).toHaveCount(0);

  await page.goto("/events/seminar-pagi");
  await expect(page.getByText("Sale has not opened").first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Buy" })).toHaveCount(0);
  await expect(page.locator("img.qr")).toHaveCount(0);

  await page.goto("/events/festival-selatan");
  await expect(page.getByText("Left 0")).toBeVisible();
  await expect(page.getByText("Sale closed").first()).toBeVisible();
  await expect(page.getByRole("heading", { name: "Resale" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Buy" })).toHaveCount(1);

  await page.goto("/events/konser-utara");
  await expect(page.getByRole("heading", { name: "Konser Utara" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Buy" }).first()).toBeVisible();
  await expect(page.locator("img.qr")).toHaveCount(0);
});

test("the events gallery switches between grid and list and opens a detail drawer", async ({ page }) => {
  await page.goto("/events");
  await expect(page.getByRole("heading", { name: "Events" })).toBeVisible();
  const list = page.getByRole("button", { name: "List", exact: true });
  await list.click();
  await expect(list).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".ev-list")).toBeVisible();
  await page.getByRole("button", { name: "Grid", exact: true }).click();
  await page.getByRole("button", { name: /^Konser Utara, .*Open details$/ }).click();
  const drawer = page.getByRole("dialog");
  await expect(drawer.getByRole("heading", { name: "Konser Utara" })).toBeVisible();
  await expect(drawer.getByText(/^Rp[\d,]+$/).first()).toBeVisible();
  await expect(drawer.getByRole("link", { name: "Full event page" })).toHaveAttribute("href", "/events/konser-utara");
  await page.keyboard.press("Escape");
  await expect(drawer).toHaveCount(0);
});

test("an organizer can publish once and a second publish does not add tickets", async ({ page }) => {
  await login(page, "organizer@admin.com");
  await expect(page.getByRole("link", { name: "Organizer" })).toBeVisible();
  await page.goto("/organizer/events/new");
  const name = `Play draft ${Date.now()}`;
  await page.getByRole("textbox", { name: "Name", exact: true }).fill(name);
  await page.getByLabel("Quantity").fill("1");
  await page.getByRole("button", { name: "Save draft" }).click();
  await page.waitForURL(/\/edit$/);
  await expect(page.getByRole("button", { name: "Publish" })).toBeVisible();
  await page.getByRole("button", { name: "Publish" }).click();
  await page.waitForURL(/\/organizer\/events\/[^/]+$/);
  const published = page.getByRole("row", { name: /Regular/ }).getByRole("cell").nth(1);
  await expect(published).toHaveText("1");
  const eventId = page.url().split("/").pop() ?? "";
  saveRun({ ...buyer(), eventId, eventName: name });
  const again = await page.request.post(`/api/organizer/events/${eventId}/publish`);
  expect(again.ok(), await again.text()).toBeTruthy();
  await page.reload();
  await expect(page.getByRole("row", { name: /Regular/ }).getByRole("cell").nth(1)).toHaveText("1");
  await expect(page.getByText(/081/)).toHaveCount(0);
  await logout(page);
});

test("checkout shows the rupiah total, then the ticket is recorded before the doors open", async ({ page }) => {
  const run = buyer();
  await login(page, run.email);
  const event = await page.request.get(`/api/events/${run.eventId}`);
  expect(event.ok(), await event.text()).toBeTruthy();
  const body = await event.json();
  const ticketClass = body.classes[0];
  let held = await page.request.post("/api/checkout/holds", { data: { classId: ticketClass.id, quantity: 1 } });
  for (let attempt = 0; !held.ok() && attempt < 40; attempt += 1) {
    await page.waitForTimeout(3000);
    held = await page.request.post("/api/checkout/holds", { data: { classId: ticketClass.id, quantity: 1 } });
  }
  expect(held.ok(), await held.text()).toBeTruthy();
  const hold = await held.json();
  await page.goto(`/checkout?hold=${hold.hold.id}`);
  await expect(page.getByRole("heading", { name: "Pay" })).toBeVisible();
  await expect(page.getByText(/^Total Rp[\d,]+$/).first()).toBeVisible();
  await expect(page.getByRole("timer", { name: /^Seats held for: \d{2}:\d{2}$/ })).toBeVisible();
  await expect(page.getByText(hold.hold.ticketNumbers[0])).toBeVisible();
  const paid = await page.request.post(`/api/checkout/holds/${hold.hold.id}/pay`, { data: { result: "success" } });
  expect(paid.ok(), await paid.text()).toBeTruthy();
  await page.goto("/my-tickets");
  await expect(page.getByRole("link", { name: new RegExp(hold.hold.ticketNumbers[0]) })).toBeVisible();
  await expect(page.getByText(/The code appears/)).toBeVisible();
  await expect(page.locator("img.qr")).toHaveCount(0);
});

test("admin users, the theme dialog, and impersonation stay on the right surface", async ({ page }) => {
  await login(page, "admin@admin.com");
  await page.goto("/admin/users");
  await expect(page.getByRole("heading", { name: "Users" })).toBeVisible();
  await expect(page.locator("tbody tr").first()).toBeVisible();
  const shown = await page.locator("tbody tr").count();
  expect(shown).toBeLessThanOrEqual(10);
  expect(shown).toBeGreaterThan(0);

  const search = page.getByPlaceholder("Name, email, or phone");
  await search.fill("Studio Laut");
  const row = page.getByRole("row", { name: /Studio Laut/ });
  await row.getByRole("button", { name: "Edit" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await expect(page.locator("html")).toHaveClass(/dark/);
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toHaveCount(0);
  await page.getByRole("button", { name: "Light" }).click();
  await expect(page.locator("html")).not.toHaveClass(/dark/);
  await row.getByRole("button", { name: "Edit" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(page.locator("html")).not.toHaveClass(/dark/);
  await page.getByRole("button", { name: "Cancel" }).click();
  await page.getByRole("button", { name: "Dark" }).click();
  await expect(page.locator("html")).toHaveClass(/dark/);

  await search.fill("");
  await page.getByRole("button", { name: "All roles" }).click();
  await page.getByRole("menuitemcheckbox", { name: "buyer" }).click();
  await page.getByRole("menuitemcheckbox", { name: "door" }).click();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("cell", { name: "Buyer", exact: true })).toBeVisible();
  await expect(page.getByRole("cell", { name: "Admin", exact: true })).toHaveCount(0);
  await search.fill("Raka");
  await expect(page.getByRole("cell", { name: "Raka", exact: true })).toBeVisible();
  await expect(page.getByRole("cell", { name: "door", exact: true })).toBeVisible();
  await search.fill("");

  await page.getByRole("button", { name: /buyer/ }).first().click();
  await page.getByRole("menuitemcheckbox", { name: "buyer" }).click();
  await page.getByRole("menuitemcheckbox", { name: "door" }).click();
  await page.keyboard.press("Escape");
  await search.fill("Studio Laut");
  const impersonated = page.waitForResponse((response) => response.url().includes("/impersonate") && response.ok(), { timeout: 60_000 });
  await page.getByRole("row", { name: /Studio Laut/ }).getByRole("button", { name: "Impersonate" }).click();
  await impersonated;
  await page.waitForURL(/\/organizer/, { waitUntil: "domcontentloaded", timeout: 60_000 });
  await page.getByRole("button", { name: "More" }).click();
  await expect(page.getByRole("button", { name: "Back to admin" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Organizer" })).toBeVisible();
  await page.getByRole("button", { name: "Back to admin" }).click();
  await page.waitForURL(/\/admin$/);
  await expect(page.getByRole("button", { name: "Stop impersonating" })).toHaveCount(0);
  await page.goto("/events");
  await expect(page.locator("html")).not.toHaveClass(/dark/);
  await expect(page.getByRole("heading", { name: "Events" })).toBeVisible();
  await expect(page.getByText("Konser Utara")).toBeVisible();
});

test("opening the doors shows the rotating QR, and the camera admits it once", async ({ page, browser }) => {
  await login(page, "admin@admin.com");
  await page.goto("/admin/events");
  const run = buyer();
  await page.getByPlaceholder("Name or venue").fill(run.eventName ?? "");
  const row = page.getByRole("row", { name: new RegExp(run.eventName ?? "") });
  await expect(row).toBeVisible();
  await row.getByRole("button", { name: "Edit" }).click();
  await expect(page.getByRole("heading", { name: "Edit event" })).toBeVisible();
  const open = page.getByRole("button", { name: "Open doors now" });
  if (await open.isVisible()) {
    const opened = page.waitForResponse((response) => response.url().includes("/open") && response.ok());
    await open.click();
    await opened;
  }
  await logout(page);

  const buyerContext = await browser.newContext();
  const buyerPage = await buyerContext.newPage();
  await login(buyerPage, run.email);
  await buyerPage.goto("/my-tickets");
  await expect(buyerPage.locator("img.qr")).toBeVisible();

  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const src = (window as unknown as { __qr?: string }).__qr ?? "";
      const picture = new Image();
      picture.src = src;
      await picture.decode();
      const canvas = document.createElement("canvas");
      canvas.width = 400;
      canvas.height = 400;
      const context = canvas.getContext("2d");
      if (!context) throw new Error("no canvas");
      const paint = () => {
        context.fillStyle = "#ffffff";
        context.fillRect(0, 0, 400, 400);
        context.drawImage(picture, 40, 40, 320, 320);
      };
      paint();
      window.setInterval(paint, 100);
      return canvas.captureStream(10);
    };
  });
  await login(page, "door@admin.com");
  await expect(page.getByRole("link", { name: "Door" })).toBeVisible();
  await expect(page.getByRole("link", { name: "My tickets" })).toHaveCount(0);
  await page.goto(`/door/${run.eventId}`);
  await buyerPage.reload();
  const image = await buyerPage.locator("img.qr").getAttribute("src");
  expect(image).toBeTruthy();
  await page.evaluate((src) => {
    (window as unknown as { __qr?: string }).__qr = src;
  }, image ?? "");
  await page.getByRole("button", { name: "Start camera" }).click();
  await expect(page.getByText("Admit", { exact: true })).toBeVisible();
  await expect(page.getByText("Play Fan")).toBeVisible();
  await page.getByRole("button", { name: "Stop camera" }).click();
  await page.getByRole("button", { name: "Start camera" }).click();
  await expect(page.getByText("Already used", { exact: true })).toBeVisible();
  await expect(page.getByLabel("Current code")).toHaveCount(0);
  await buyerContext.close();
});
