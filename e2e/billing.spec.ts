import { execFileSync } from "node:child_process";
import { expect, test } from "@playwright/test";
import { signUp } from "./helpers";

test("an operator sets a plan, gives it to an organization and can suspend it", async ({ page, browser, browserName }) => {
  const errors: string[] = [];
  const context = await browser.newContext();
  const operator = await context.newPage();
  for (const p of [page, operator]) {
    p.on("pageerror", (e) => errors.push(e.message));
    p.on("dialog", (d) => void d.accept());
  }
  const id = `${browserName}-${Date.now().toString(36)}`;
  const staff = `staff-${id}@example.test`;

  await signUp(page, "Olivia Owner", `pay-${id}@example.test`);
  await page.getByLabel("Organization name").fill(`Pay ${id}`);
  await expect(page.getByText(/is available/)).toBeVisible();
  await page.getByRole("button", { name: "Create workspace" }).click();
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Enter workspace" }).click();

  // Without a payment provider nothing is offered for sale.
  await page.getByRole("navigation", { name: "Workspace" }).getByRole("link", { name: "Billing" }).click();
  await expect(page.getByRole("heading", { name: "Free plan" })).toBeVisible();
  await expect(page.getByText(/Online payment is not set up/)).toBeVisible();
  await expect(page.getByRole("button", { name: /^Choose/ })).toHaveCount(0);
  await page.getByRole("textbox", { name: "Subject" }).fill(`Help ${id}`);
  await page.getByRole("textbox", { name: "What do you need help with?" }).fill("We would like a larger plan, please.");
  await page.getByRole("button", { name: "Send request" }).click();
  await expect(page.getByText(`Help ${id}`)).toBeVisible();
  await page.goto("/admin");
  await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();

  // Platform access is granted on the server, never through the web.
  await signUp(operator, "Sam Staff", staff);
  execFileSync(process.execPath, ["apps/api/dist/admin-cli.js", staff], {
    env: { ...process.env, DATABASE_URL: "postgresql://persend:persend@localhost:5499/e2e" },
  });
  await operator.goto("/admin");
  await operator.getByRole("tab", { name: "plans" }).click();
  const form = operator.getByRole("form", { name: "business plan" });
  await form.getByRole("spinbutton", { name: "Monthly price" }).fill("49");
  await form.getByRole("spinbutton", { name: "Project limit" }).fill("5");
  await form.getByRole("button", { name: "Save plan" }).click();
  await expect(form.getByText("Saved", { exact: true })).toBeVisible();

  await operator.getByRole("tab", { name: "organizations" }).click();
  await operator.getByRole("searchbox", { name: "Search organizations" }).fill(`Pay ${id}`);
  const row = operator.getByRole("listitem", { name: `Pay ${id}` });
  await row.getByRole("combobox", { name: "Plan" }).selectOption("business");
  await expect(row.getByText(/active · since/)).toBeVisible();
  await page.goto("/login");
  await page.goto(`/w/pay-${id}/billing`);
  await expect(page.getByRole("heading", { name: "Business plan" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Business plan" }).locator("..")).toContainText("Up to 5 projects");

  await operator.getByRole("tab", { name: "support" }).click();
  await operator.getByRole("listitem", { name: `Help ${id}` }).getByRole("combobox", { name: "Status" }).selectOption("RESOLVED");
  await page.reload();
  await expect(page.getByText(/resolved/)).toBeVisible();

  await operator.getByRole("tab", { name: "organizations" }).click();
  await operator.getByRole("searchbox", { name: "Search organizations" }).fill(`Pay ${id}`);
  await row.getByRole("button", { name: "Suspend" }).click();
  await expect(row.getByText("Suspended")).toBeVisible();
  await page.reload();
  await expect(page.getByRole("heading", { name: "Business plan" })).toBeHidden();
  await row.getByRole("button", { name: "Reactivate" }).click();
  await expect(row.getByText("Suspended")).toBeHidden();

  await operator.setViewportSize({ width: 375, height: 700 });
  for (const tab of ["overview", "organizations", "users", "plans", "system"]) {
    await operator.getByRole("tab", { name: tab }).click();
    await operator.waitForLoadState("networkidle");
    expect(await operator.evaluate(() => document.documentElement.scrollWidth), tab).toBeLessThanOrEqual(375);
  }
  await page.goto("/pricing");
  await expect(page.getByText("$49.00 a month").or(page.getByText("US$49.00 a month"))).toBeVisible();
  expect(errors).toEqual([]);
  await context.close();
});
