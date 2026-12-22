import { createHmac } from "node:crypto";
import { expect, test } from "@playwright/test";
import { PASSWORD, signUp } from "./helpers";

/** What an authenticator app would show, offset by a number of 30-second steps. */
function totp(secret: string, offset = 0) {
  const bits = [...secret].map((c) => "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(c).toString(2).padStart(5, "0")).join("");
  const key = Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000) + offset));
  const mac = createHmac("sha1", key).update(counter).digest();
  return String((mac.readUInt32BE(mac[19]! & 0xf) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

test("two-factor sign-in, organization policy, integrations and export", async ({ page, browserName }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("dialog", (d) => void d.accept());
  const id = `${browserName}-${Date.now().toString(36)}`;
  const email = `sec-${id}@example.test`;

  await signUp(page, "Sena Secure", email);
  await page.getByLabel("Organization name").fill(`Sec ${id}`);
  await expect(page.getByText(/is available/)).toBeVisible();
  await page.getByRole("button", { name: "Create workspace" }).click();
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Enter workspace" }).click();
  await expect(page.getByRole("navigation", { name: "Workspace" })).toBeVisible();

  await page.goto(`/w/sec-${id}/account`);
  const card = page.getByRole("heading", { name: "Two-factor sign-in" }).locator("xpath=ancestor::*[.//form][1]");
  await card.getByLabel("Your password").fill(PASSWORD);
  await card.getByRole("button", { name: "Set up" }).click();
  await expect(page.getByRole("img", { name: /QR code/ })).toBeVisible();
  const secret = (await page.getByTestId("totp-secret").textContent())!;
  await card.getByLabel("Code").fill(totp(secret));
  await card.getByRole("button", { name: "Turn on" }).click();
  await expect(page.getByRole("list", { name: "Recovery codes" }).getByRole("listitem")).toHaveCount(8);
  await page.getByRole("button", { name: "I have saved them" }).click();
  await expect(page.getByText("Two-factor sign-in is on.")).toBeVisible();

  await page.goto(`/w/sec-${id}/settings?tab=security`);
  const require = page.getByLabel("Require two-factor sign-in for everyone");
  await require.check();
  await expect(require).toBeChecked();
  await page.getByLabel("Delete messages after (days)").fill("365");
  await page.getByRole("button", { name: "Save retention" }).click();
  await expect(page.getByRole("status")).toHaveText("Saved");
  await page.getByLabel("Email domain").fill(`${id}.example.com`);
  await page.getByRole("button", { name: "Add domain" }).click();
  await page.getByRole("button", { name: "Check record" }).click();
  await expect(page.getByText(/isn't visible yet/)).toBeVisible();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download export" }).click();
  expect((await download).suggestedFilename()).toMatch(/^persend-export-.*\.ndjson$/);

  await page.goto(`/w/sec-${id}/settings?tab=integrations`);
  await page.getByLabel("Key name").fill("Reporting");
  await page.getByRole("button", { name: "Create key" }).click();
  const key = (await page.getByTestId("secret").textContent())!;
  expect((await page.request.get("/api/v1/external/channels", { headers: { authorization: `Bearer ${key}` } })).status()).toBe(200);
  await page.getByRole("button", { name: "Done" }).click();
  await page.getByRole("button", { name: "Revoke Reporting" }).click();
  await expect(page.getByRole("button", { name: "Revoke Reporting" })).toHaveCount(0);
  await page.getByLabel("Endpoint address").fill("https://example.com/hook");
  await page.getByRole("button", { name: "Add webhook" }).click();
  await expect(page.getByTestId("secret")).toContainText("whsec_");

  await page.setViewportSize({ width: 375, height: 700 });
  for (const tab of ["security", "integrations"]) {
    await page.goto(`/w/sec-${id}/settings?tab=${tab}`);
    await page.waitForLoadState("networkidle");
    expect(await page.evaluate(() => document.documentElement.scrollWidth), tab).toBeLessThanOrEqual(375);
  }

  // Signing in again now needs the code.
  await page.context().clearCookies();
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.getByLabel("Authentication code").fill(totp(secret, 1));
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/w/sec-${id}`));
  expect(errors).toEqual([]);
});
