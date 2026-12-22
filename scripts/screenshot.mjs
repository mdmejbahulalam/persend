// Captures the landing page hero from the running development app with demo data.
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import { config } from "dotenv";

config({ path: fileURLToPath(new URL("../.env", import.meta.url)), quiet: true });
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1.5, colorScheme: "light" });
await page.route("**/avatar*", (route) => route.abort());
await page.goto("http://localhost:3000/login", { timeout: 90_000 });
await page.waitForLoadState("networkidle");
await page.getByLabel("Email").fill("amara@demo.persend.test");
await page.getByLabel("Password", { exact: true }).fill(process.env.DEMO_PASSWORD);
await page.getByRole("button", { name: "Sign in", exact: true }).click();
await page.waitForURL(/\/w\//, { timeout: 90_000 });
await page.getByRole("navigation", { name: "Workspace" }).getByRole("link", { name: "engineering", exact: true }).click();
await page.getByRole("log").getByText("Demo is on Thursday", { exact: false }).waitFor({ timeout: 90_000 });
// The image is public, so it shows seeded sample content only: nothing added to the local demo since.
await page.evaluate(() => {
  const all = [...document.querySelectorAll('[role="log"] article')];
  const last = all.findIndex((a) => a.textContent.includes("Shout if anything is blocking you"));
  for (const article of all.slice(last + 1)) article.remove();
  // The only seeded reaction is the party popper.
  for (const b of document.querySelectorAll('[role="log"] button[aria-pressed]')) if (!b.textContent.includes("🎉")) b.remove();
});
// Let presence arrive.
await page.waitForTimeout(1500);
// The development-mode indicator is not part of the product.
await page.addStyleTag({ content: "nextjs-portal{display:none!important}" });
await page.screenshot({ path: fileURLToPath(new URL("../apps/web/public/workspace.jpg", import.meta.url)), type: "jpeg", quality: 85 });
await browser.close();
console.log("saved apps/web/public/workspace.jpg");
