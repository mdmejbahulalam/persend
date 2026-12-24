import { expect, type Page, test } from "@playwright/test";
import { signUp } from "./helpers";

const composer = (page: Page) => page.getByRole("textbox", { name: "Message #general" });
const messages = (page: Page) => page.getByRole("log", { name: "Messages" });
const nav = (page: Page) => page.getByRole("navigation", { name: "Workspace" });
const dialog = (page: Page) => page.getByRole("dialog");

async function say(page: Page, text: string) {
  await composer(page).click();
  await page.keyboard.type(text);
  await page.keyboard.press("Enter");
}

async function actions(page: Page, message: string, item: string) {
  const article = page.getByRole("article").filter({ hasText: message }).first();
  await article.hover();
  await article.getByRole("button", { name: "Message actions" }).click();
  await page.getByRole("menuitem", { name: item, exact: true }).click();
}

const more = async (page: Page, item: string) => {
  await page.getByRole("button", { name: "More options" }).click();
  await page.getByRole("menuitem", { name: item }).click();
};

test("composer tools, later, documents, workflows and appearance", async ({ page, request, browserName }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const id = `${browserName}-${Date.now().toString(36)}`;

  await signUp(page, "Dana Doer", `tools-${id}@example.test`);
  await page.getByLabel("Organization name").fill(`Tools ${id}`);
  await expect(page.getByText(/is available/)).toBeVisible();
  await page.getByRole("button", { name: "Create workspace" }).click();
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: /Enter workspace|Skip/ }).first().click();
  await nav(page).getByRole("link", { name: "general" }).click();

  // Emoji and a slash command that sends.
  await page.getByRole("button", { name: "Insert emoji" }).click();
  await dialog(page).getByLabel("Search emoji").fill("rocket");
  await dialog(page).getByRole("button", { name: /rocket/ }).click();
  await page.keyboard.type(" liftoff");
  await page.keyboard.press("Enter");
  await expect(messages(page)).toContainText("🚀 liftoff");
  await say(page, "/shrug who knows");
  await expect(messages(page)).toContainText("who knows ¯\\_(ツ)_/¯");
  await say(page, "/nonsense");
  await expect(page.getByText("There's no command /nonsense")).toBeVisible();
  await composer(page).press("Control+a");
  await composer(page).press("Delete");

  // Poll.
  await more(page, "Poll");
  await dialog(page).getByLabel("Question").fill("Where for lunch?");
  await dialog(page).getByLabel("Choice 1").fill("Rice house");
  await dialog(page).getByLabel("Choice 2").fill("Noodle bar");
  await dialog(page).getByRole("button", { name: "Post poll" }).click();
  await page.getByRole("button", { name: /Rice house/ }).click();
  await expect(page.getByText("1 person voted")).toBeVisible();

  // Snippet: attached, sent and readable in place.
  await more(page, "Snippet");
  await dialog(page).getByLabel("File name").fill("hello.js");
  await dialog(page).getByLabel("Content").fill("console.log('<b>hi</b>')");
  await dialog(page).getByRole("button", { name: "Attach snippet" }).click();
  await expect(page.getByRole("button", { name: "Remove hello.js" })).toBeVisible();
  await composer(page).press("Enter");
  await page.getByRole("button", { name: "Show hello.js" }).click();
  await expect(messages(page)).toContainText("console.log('<b>hi</b>')");

  // Reminder, then a scheduled message and a draft, all listed under Later.
  await actions(page, "liftoff", "Remind me…");
  await dialog(page).getByRole("button", { name: "In 1 hour" }).click();
  await expect(page.getByText(/Reminder set for/)).toBeVisible();
  await composer(page).click();
  await page.keyboard.type("see you tomorrow");
  await more(page, "Schedule message");
  await dialog(page).getByRole("button", { name: /Tomorrow at 9:00/ }).click();
  await expect(page.getByText("Message scheduled.")).toBeVisible();
  await composer(page).click();
  await page.keyboard.type("half written");
  // The draft is saved once typing pauses.
  await page.waitForResponse((r) => r.url().endsWith("/draft") && r.request().method() === "PUT");
  await page.reload();
  await expect(composer(page)).toContainText("half written");
  await nav(page).getByRole("link", { name: "Later" }).click();
  await expect(page.getByText("see you tomorrow")).toBeVisible();
  await expect(page.getByText("half written")).toBeVisible();
  await page.getByRole("button", { name: "Send now" }).click();
  await nav(page).getByRole("link", { name: "general" }).click();
  await expect(messages(page)).toContainText("see you tomorrow");

  // Forwarding.
  await actions(page, "liftoff", "Forward…");
  await dialog(page).getByLabel("Send to").selectOption({ label: "#general" });
  await dialog(page).getByRole("button", { name: "Forward" }).click();
  await expect(dialog(page).getByText("Forwarded.")).toBeVisible();
  await dialog(page).getByRole("button", { name: "Close" }).click();
  await expect(messages(page)).toContainText("Forwarded from Dana Doer in #general");

  // An incoming webhook posts as an app.
  await page.getByRole("button", { name: "Conversation details" }).click();
  await page.getByLabel("App name").fill("Build bot");
  await page.getByRole("complementary").getByRole("button", { name: "Add", exact: true }).click();
  const address = await page.getByRole("complementary").locator("code").innerText();
  expect((await request.post(address, { data: { text: "build passed" } })).ok()).toBeTruthy();
  await expect(messages(page)).toContainText("build passed");
  await expect(messages(page)).toContainText("APP");
  await page.getByRole("button", { name: "Close panel" }).click();

  // A document keeps its headings and checklist after reloading.
  await nav(page).getByRole("link", { name: "Documents" }).click();
  await page.getByRole("button", { name: "New document" }).click();
  await dialog(page).getByLabel("Title").fill("Release plan");
  await dialog(page).getByRole("button", { name: "Create" }).click();
  const body = page.getByRole("textbox", { name: "Document" });
  await body.click();
  await page.getByRole("button", { name: "Checklist" }).click();
  await page.keyboard.type("Write the notes");
  await expect(page.getByRole("status").filter({ hasText: /^Saved$/ })).toBeVisible();
  await page.reload();
  await expect(body).toContainText("Write the notes");
  await expect(body.getByRole("checkbox")).toBeVisible();

  // A workflow that asks for a value and posts it.
  await nav(page).getByRole("link", { name: "Workflows" }).click();
  await page.getByRole("button", { name: "New workflow" }).click();
  await dialog(page).getByLabel("Name", { exact: true }).fill("Report a bug");
  await dialog(page).getByLabel("In", { exact: true }).selectOption({ label: "#general" });
  await dialog(page).getByLabel("Ask for (optional)").fill("Summary");
  await dialog(page).getByLabel("Channel").selectOption({ label: "#general" });
  await dialog(page).getByLabel("Message").fill("Bug from {{person}}: {{Summary}}");
  await dialog(page).getByRole("button", { name: "Save workflow" }).click();
  await page.getByRole("button", { name: "Run" }).click();
  await dialog(page).getByLabel("Summary").fill("button is blue");
  await dialog(page).getByRole("button", { name: "Run" }).click();
  await expect(dialog(page).getByText("Done.")).toBeVisible();
  await dialog(page).getByRole("button", { name: "Close" }).click();
  await nav(page).getByRole("link", { name: "general" }).click();
  await expect(messages(page)).toContainText("Bug from Dana Doer: button is blue");

  // Status with an emoji, and a theme that survives reloading.
  await page.getByRole("button", { name: /Dana Doer/ }).last().click();
  await page.getByRole("menuitem", { name: "Set a status message…" }).click();
  await dialog(page).getByLabel("Emoji").fill("🎧");
  await dialog(page).getByLabel("What's happening?").fill("Focusing");
  await dialog(page).getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("🎧 Focusing")).toBeVisible();
  await page.getByRole("button", { name: /Dana Doer/ }).last().click();
  await page.getByRole("menuitem", { name: "Appearance…" }).click();
  await dialog(page).getByLabel("Theme on this device").selectOption("dark");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");

  expect(errors).toEqual([]);
});
