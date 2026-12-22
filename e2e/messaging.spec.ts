import { expect, type Page, test } from "@playwright/test";
import { signUp } from "./helpers";

const composer = (page: Page, name: string) => page.getByRole("textbox", { name });
const messages = (page: Page) => page.getByRole("log", { name: "Messages" });
const nav = (page: Page) => page.getByRole("navigation", { name: "Workspace" });

async function say(page: Page, box: string, text: string) {
  await composer(page, box).click();
  await page.keyboard.type(text);
  await page.keyboard.press("Enter");
}

async function actions(page: Page, message: string, item: string) {
  const article = page.getByRole("article").filter({ hasText: message }).first();
  await article.hover();
  await article.getByRole("button", { name: "Message actions" }).click();
  await page.getByRole("menuitem", { name: item, exact: true }).click();
}

test("two people talk in channels and direct messages", async ({ page, browser, browserName }) => {
  const errors: string[] = [];
  const context = await browser.newContext();
  const second = await context.newPage();
  for (const p of [page, second]) p.on("pageerror", (e) => errors.push(e.message));
  const id = `${browserName}-${Date.now().toString(36)}`;
  const carla = `carla-${id}@example.test`;

  await signUp(page, "Olivia Owner", `talk-${id}@example.test`);
  await page.getByLabel("Organization name").fill(`Talk ${id}`);
  await expect(page.getByText(/is available/)).toBeVisible();
  await page.getByRole("button", { name: "Create workspace" }).click();
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByLabel("Email addresses").fill(carla);
  await page.getByRole("button", { name: "Send invitations" }).click();
  await expect(page.getByRole("button", { name: "Copy link" })).toBeVisible();
  await page.getByRole("button", { name: "Enter workspace" }).click();
  await signUp(second, "Carla Colleague", carla);
  await second.getByRole("button", { name: "Join" }).click();

  await nav(page).getByRole("link", { name: "general" }).click();
  await nav(second).getByRole("link", { name: "general" }).click();

  // Delivery without reloading; markup stays text; the typing indicator appears.
  await composer(second, "Message #general").click();
  await second.keyboard.type("Hello");
  await expect(page.getByText("Carla Colleague is typing…")).toBeVisible();
  await second.keyboard.press("Enter");
  await expect(messages(page)).toContainText("Hello");
  await say(page, "Message #general", "<img src=x onerror=alert(1)>");
  await expect(messages(second)).toContainText("<img src=x onerror=alert(1)>");
  await expect(messages(second).locator("img[src=x]")).toHaveCount(0);

  // Mention by picking from the list.
  await composer(page, "Message #general").click();
  await page.keyboard.type("ping @Car");
  await page.getByRole("option", { name: "Carla Colleague" }).click();
  await page.keyboard.press("Enter");
  await expect(second.locator(".mention", { hasText: "@Carla Colleague" })).toBeVisible();

  // Reaction and thread reply travel back.
  await actions(second, "ping", "React 👍");
  await expect(page.getByRole("button", { name: "👍 1" })).toBeVisible();
  await actions(second, "ping", "Reply in thread");
  await say(second, "Reply in thread", "pong");
  await page.getByRole("button", { name: "1 reply" }).click();
  await expect(page.getByRole("complementary", { name: "Thread" })).toContainText("pong");
  await page.getByRole("button", { name: "Close panel" }).click();

  // Pin, then edit with the up arrow, then delete.
  await actions(page, "Hello", "Pin");
  await expect(second.getByText("Pinned")).toBeVisible();
  await say(page, "Message #general", "typo here");
  await expect(messages(second)).toContainText("typo here");
  await composer(page, "Message #general").click();
  await page.keyboard.press("ArrowUp");
  await expect(composer(page, "Edit message")).toBeFocused();
  await page.keyboard.type(" fixed");
  await page.keyboard.press("Enter");
  await expect(messages(second)).toContainText("typo here fixed");
  page.once("dialog", (d) => d.accept());
  await actions(page, "typo here fixed", "Delete");
  await expect(messages(second)).toContainText("This message was deleted.");

  // Direct message: unread badge arrives live, then a read receipt comes back.
  await second.getByRole("link", { name: "People" }).click();
  await page.getByRole("button", { name: "New message" }).click();
  await page.getByRole("dialog").getByLabel("Carla Colleague").check();
  await page.getByRole("button", { name: "Start conversation" }).click();
  await say(page, "Message Carla Colleague", "just between us");
  await expect(page.getByText(/^(Sent|Delivered)$/)).toBeVisible();
  const dm = nav(second).getByRole("link", { name: /Olivia Owner/ });
  await expect(dm.getByLabel("1 unread")).toBeVisible();
  await dm.click();
  await expect(messages(second)).toContainText("just between us");
  await expect(page.getByText("Read", { exact: true })).toBeVisible();

  // A private channel is invisible to someone who was not added, until they are.
  await page.getByRole("button", { name: "New channel" }).click();
  await page.getByLabel("Channel name").fill("leadership");
  await page.getByLabel("Who can join").selectOption("PRIVATE");
  await page.getByRole("button", { name: "Create channel" }).click();
  await say(page, "Message #leadership", "confidential");
  await expect(nav(second).getByRole("link", { name: "leadership" })).toHaveCount(0);
  const secretUrl = page.url();
  await second.goto(secretUrl);
  await expect(second.getByText("Conversation not found")).toBeVisible();
  await page.getByRole("button", { name: "Conversation details" }).click();
  await page.getByRole("button", { name: "Add people" }).click();
  await page.getByRole("dialog").getByLabel("Carla Colleague").check();
  await page.getByRole("dialog").getByRole("button", { name: "Add" }).click();
  await expect(nav(second).getByRole("link", { name: "leadership" })).toBeVisible();

  // Phone width: the conversation and composer fit.
  await second.setViewportSize({ width: 375, height: 740 });
  await second.reload();
  await expect(second.getByRole("button", { name: "Open navigation" })).toBeVisible();
  expect(await second.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  expect(errors).toEqual([]);
  await context.close();
});
