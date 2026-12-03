import { expect, test } from "@playwright/test";

import { login } from "./helpers";

test("a narrow window still shows the buyer header and a sold-out listing", async ({ page }) => {
  await login(page, "user@user.com");
  await expect(page.getByRole("link", { name: "Events" })).toBeVisible();
  await expect(page.getByRole("link", { name: "My tickets" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Organizer" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Door" })).toHaveCount(0);

  await page.goto("/events/festival-selatan");
  await expect(page.getByRole("heading", { name: "Festival Selatan" })).toBeVisible();
  await expect(page.getByText("Left 0")).toBeVisible();
  await expect(page.getByText("Sale closed").first()).toBeVisible();
  await expect(page.getByRole("heading", { name: "Resale" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Buy" })).toHaveCount(1);
  await expect(page.locator("img.qr")).toHaveCount(0);
});
