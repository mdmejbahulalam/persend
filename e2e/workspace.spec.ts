import { expect, test } from "@playwright/test";
import { signUp } from "./helpers";

test("register, create a workspace, invite, join and manage", async ({ page, browser, browserName }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const id = `${browserName}-${Date.now().toString(36)}`;
  const owner = `owner-${id}@example.test`;
  const colleague = `colleague-${id}@example.test`;
  const company = `Northwind ${id}`;

  await signUp(page, "Olivia Owner", owner);
  await expect(page).toHaveURL(/\/onboarding/);
  await page.getByLabel("Organization name").fill(company);
  await expect(page.getByText(/is available/)).toBeVisible();
  await page.getByRole("button", { name: "Create workspace" }).click();

  await page.getByLabel("Organization logo").setInputFiles({
    name: "logo.png", mimeType: "image/png",
    buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64"),
  });
  await expect(page.getByText("Image saved.")).toBeVisible();
  await page.getByRole("button", { name: "Continue" }).click();

  await page.getByLabel("New department").fill("Engineering");
  await page.getByRole("button", { name: "Add" }).click();
  await expect(page.getByText("Engineering")).toBeVisible();
  await page.getByRole("button", { name: "Continue" }).click();

  await page.getByLabel("Email addresses").fill(colleague);
  await page.getByRole("button", { name: "Send invitations" }).click();
  await expect(page.getByRole("button", { name: "Copy link" })).toBeVisible();
  await page.getByRole("button", { name: "Enter workspace" }).click();
  await expect(page.getByRole("heading", { name: "Welcome, Olivia" })).toBeVisible();

  const other = await browser.newContext();
  const second = await other.newPage();
  await signUp(second, "Carl Colleague", colleague);
  await second.getByRole("button", { name: "Join" }).click();
  await expect(second.getByRole("heading", { name: "Welcome, Carl" })).toBeVisible();
  // An employee is offered no administrative sections.
  await second.getByRole("link", { name: "Workspace settings" }).click();
  await expect(second.getByRole("link", { name: "Roles" })).toHaveCount(0);

  await page.getByRole("link", { name: "People" }).click();
  await page.getByRole("button", { name: /Carl Colleague/ }).click();
  await expect(page.getByRole("complementary", { name: "Profile" })).toContainText(colleague);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("complementary", { name: "Profile" })).toHaveCount(0);

  await page.getByRole("link", { name: "Workspace settings" }).click();
  await page.getByRole("link", { name: "Members" }).click();
  await page.getByRole("button", { name: "Manage Carl Colleague" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Job title").fill("Developer");
  await dialog.getByLabel("Department").selectOption({ label: "Engineering" });
  await dialog.getByLabel("Role").selectOption({ label: "Team Lead" });
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText(`${colleague} · Team Lead`)).toBeVisible();

  await page.getByRole("link", { name: "General", exact: true }).click();
  await page.getByLabel("Name", { exact: true }).fill(`${company} Inc`);
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Saved.")).toBeVisible();

  await page.getByRole("button", { name: /Olivia Owner/ }).click();
  await page.getByRole("menuitem", { name: "Busy" }).click();
  await expect(page.getByRole("button", { name: /Olivia Owner.*Busy/ })).toBeVisible();

  // Phone width: navigation moves into a drawer and nothing scrolls sideways.
  await page.setViewportSize({ width: 375, height: 740 });
  await page.getByRole("button", { name: "Open navigation" }).click();
  await page.getByRole("link", { name: "Home" }).click();
  await expect(page.getByRole("heading", { name: "Welcome, Olivia" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);

  await page.getByRole("button", { name: "Open navigation" }).click();
  await page.getByRole("button", { name: /Olivia Owner/ }).click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/login/);
  expect(errors).toEqual([]);
  await other.close();
});

test("protected pages send visitors to sign in", async ({ page }) => {
  await page.goto("/w/anything/people");
  await expect(page).toHaveURL(/\/login\?next=%2Fw%2Fanything%2Fpeople/);
});

test("public pages load without errors", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  for (const path of ["/", "/features", "/pricing", "/about", "/contact", "/terms", "/privacy"]) {
    const response = await page.goto(path);
    expect(response?.status(), path).toBe(200);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  }
  expect(errors).toEqual([]);
});
