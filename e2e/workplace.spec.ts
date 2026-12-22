import { expect, type Page, test } from "@playwright/test";
import { signUp } from "./helpers";

const nav = (page: Page) => page.getByRole("navigation", { name: "Workspace" });
const open = (page: Page, name: string) => nav(page).getByRole("link", { name }).first().click();

test("announcements, files, saved items, search, teams and activity", async ({ page, browser, browserName }) => {
  const errors: string[] = [];
  const context = await browser.newContext();
  const second = await context.newPage();
  for (const p of [page, second]) {
    p.on("pageerror", (e) => errors.push(e.message));
    p.on("dialog", (d) => void d.accept());
  }
  const id = `${browserName}-${Date.now().toString(36)}`;
  const carla = `dana-${id}@example.test`;

  await signUp(page, "Olivia Owner", `work-${id}@example.test`);
  await page.getByLabel("Organization name").fill(`Work ${id}`);
  await expect(page.getByText(/is available/)).toBeVisible();
  await page.getByRole("button", { name: "Create workspace" }).click();
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByLabel("Email addresses").fill(carla);
  await page.getByRole("button", { name: "Send invitations" }).click();
  await expect(page.getByRole("button", { name: "Copy link" })).toBeVisible();
  await page.getByRole("button", { name: "Enter workspace" }).click();
  await signUp(second, "Dana Colleague", carla);
  await second.getByRole("button", { name: "Join" }).click();

  // An announcement shows up as activity and can be acknowledged.
  await open(page, "Announcements");
  await page.getByRole("button", { name: "New announcement" }).click();
  await page.getByRole("textbox", { name: "Title" }).fill("Office move");
  await page.getByRole("textbox", { name: "Message", exact: true }).fill("We move on Friday.");
  await page.getByLabel("Ask people to acknowledge").check();
  await page.getByRole("button", { name: "Publish" }).click();
  await expect(page.getByRole("article", { name: "Office move" })).toBeVisible();
  await open(second, "Activity");
  await second.getByRole("button", { name: /Office move/ }).click();
  await second.getByRole("button", { name: "Acknowledge" }).click();
  await expect(second.getByText("You acknowledged this")).toBeVisible();
  await page.reload();
  await expect(page.getByText("1 acknowledged")).toBeVisible();

  // A file attached to a message can be opened by the other person, and saved.
  await open(page, "general");
  await open(second, "general");
  await page.locator("input[type=file]").setInputFiles({ name: "agenda.txt", mimeType: "text/plain", buffer: Buffer.from("item one") });
  await expect(page.getByRole("list", { name: "Attachments" })).toContainText("agenda.txt");
  await page.getByRole("textbox", { name: "Message #general" }).click();
  await page.keyboard.type("quarterly agenda attached");
  await page.keyboard.press("Enter");
  const link = second.getByRole("log").getByRole("link", { name: /agenda\.txt/ });
  await expect(link).toBeVisible();
  const downloaded = second.waitForEvent("download");
  await link.click();
  expect((await downloaded).suggestedFilename()).toBe("agenda.txt");

  const article = second.getByRole("article").filter({ hasText: "quarterly agenda" });
  await article.hover();
  await article.getByRole("button", { name: "Message actions" }).click();
  await second.getByRole("menuitem", { name: "Save for later" }).click();
  await expect(second.getByText("Saved for later.")).toBeVisible();
  await open(second, "Saved");
  await expect(second.getByRole("article", { name: "Message from Olivia Owner" })).toContainText("quarterly agenda");
  await second.getByRole("textbox", { name: "Title" }).fill("Reminder");
  await second.getByRole("textbox", { name: "Note" }).fill("Book the room");
  await second.getByRole("button", { name: "Save", exact: true }).click();
  await expect(second.getByRole("article", { name: "Reminder" })).toContainText("Book the room");

  await open(second, "Files");
  await expect(second.getByRole("link", { name: "agenda.txt" })).toBeVisible();
  // Just under the limit survives the web proxy byte for byte.
  const size = 10 * 1024 * 1024 - 100;
  await second.locator("input[type=file]").setInputFiles({ name: "big.bin", mimeType: "application/octet-stream", buffer: Buffer.alloc(size, 7) });
  const big = second.getByRole("link", { name: "big.bin" });
  await expect(big).toBeVisible({ timeout: 30_000 });
  const fetched = await second.evaluate(async (url) => (await (await fetch(url)).arrayBuffer()).byteLength, (await big.getAttribute("href"))!);
  expect(fetched).toBe(size);

  await open(second, "Search");
  await second.getByLabel("Search this workspace").fill("agenda");
  await second.getByRole("button", { name: "Search", exact: true }).click();
  await expect(second.getByRole("region", { name: "Messages" })).toContainText("#general");
  await expect(second.getByRole("region", { name: "Files" })).toContainText("agenda.txt");

  // Teams and preferences persist.
  await open(page, "Teams");
  await page.getByRole("button", { name: "New team" }).click();
  await page.getByLabel("Team name").fill("Platform");
  await page.getByRole("button", { name: "Create team" }).click();
  await page.getByRole("button", { name: "Edit members of Platform" }).click();
  await page.getByRole("checkbox", { name: /Dana Colleague/ }).check();
  await page.getByRole("button", { name: "Save members" }).click();
  await expect(page.getByRole("article", { name: "Platform" })).toContainText("Dana Colleague");

  await open(second, "Activity");
  await second.getByLabel("Notify me about channel messages").selectOption("ALL");
  await second.getByRole("button", { name: "Save preferences" }).click();
  await expect(second.getByText("Preferences saved.")).toBeVisible();
  await second.reload();
  await expect(second.getByLabel("Notify me about channel messages")).toHaveValue("ALL");

  // Every new screen fits a phone.
  await second.setViewportSize({ width: 375, height: 700 });
  const base = second.url().replace(/\/activity$/, "");
  for (const path of ["activity", "announcements", "files", "saved", "teams", "search"]) {
    await second.goto(`${base}/${path}`);
    await expect(second.getByRole("heading", { level: 1 })).toBeVisible();
    expect(await second.evaluate(() => document.documentElement.scrollWidth), path).toBeLessThanOrEqual(375);
  }
  expect(errors).toEqual([]);
  await context.close();
});
