import { expect, type Page, test } from "@playwright/test";
import { signUp } from "./helpers";

// Real calls through a real video server, with the browser's simulated camera and microphone.
test.use({
  permissions: ["camera", "microphone"],
  launchOptions: { args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] },
});
test.skip(({ browserName }) => browserName !== "chromium", "simulated cameras are only available in Chromium");

const nav = (page: Page) => page.getByRole("navigation", { name: "Workspace" });
/** Videos that are actually showing moving pictures, not just present in the page. */
const playing = (page: Page) => page.evaluate(() => [...document.querySelectorAll("video")].filter((v) => v.videoWidth > 0 && !v.paused && v.currentTime > 0).length);
const join = async (page: Page) => {
  await page.getByRole("button", { name: "Join meeting" }).click();
  await page.getByRole("button", { name: "Join now" }).click();
};

test("two people call each other, and the host can remove and end", async ({ page, browser }) => {
  const errors: string[] = [];
  const context = await browser.newContext({ permissions: ["camera", "microphone"] });
  const second = await context.newPage();
  for (const p of [page, second]) {
    p.on("pageerror", (e) => errors.push(e.message));
    p.on("dialog", (d) => void d.accept());
  }
  const id = Date.now().toString(36);
  const eli = `eli-${id}@example.test`;

  await signUp(page, "Olivia Owner", `call-${id}@example.test`);
  await page.getByLabel("Organization name").fill(`Call ${id}`);
  await expect(page.getByText(/is available/)).toBeVisible();
  await page.getByRole("button", { name: "Create workspace" }).click();
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByLabel("Email addresses").fill(eli);
  await page.getByRole("button", { name: "Send invitations" }).click();
  await expect(page.getByRole("button", { name: "Copy link" })).toBeVisible();
  await page.getByRole("button", { name: "Enter workspace" }).click();
  await signUp(second, "Eli Colleague", eli);
  await second.getByRole("button", { name: "Join" }).click();

  await nav(page).getByRole("link", { name: "Meetings" }).click();
  await page.getByRole("button", { name: "Start meeting" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("textbox", { name: "Meeting title" }).fill("Weekly sync");
  await dialog.getByRole("checkbox", { name: /Eli Colleague/ }).check();
  await dialog.getByRole("button", { name: "Start meeting" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Weekly sync" })).toBeVisible();

  await nav(second).getByRole("link", { name: "Meetings" }).click();
  await second.getByRole("link", { name: /Weekly sync/ }).click();
  await join(page);
  await join(second);
  // Each sees their own camera and the other's.
  await expect.poll(() => playing(page)).toBeGreaterThanOrEqual(2);
  await expect.poll(() => playing(second)).toBeGreaterThanOrEqual(2);

  await second.getByRole("button", { name: /share screen/i }).click();
  await expect.poll(() => playing(page)).toBeGreaterThanOrEqual(3);

  // Removing takes them out of the call, not just off the list.
  await page.getByRole("button", { name: "Invite people" }).waitFor();
  await second.setViewportSize({ width: 375, height: 700 });
  expect(await second.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  await page.getByRole("button", { name: "Leave" }).click();
  await page.getByRole("button", { name: "Remove Eli Colleague" }).click();
  await expect(second.getByText("You were removed from the call.")).toBeVisible();

  await page.getByRole("button", { name: "End meeting" }).click();
  await expect(page.getByText(/Ended · Hosted by you/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Join meeting" })).toBeHidden();
  // A call started in a channel is offered to everyone in it.
  await second.setViewportSize({ width: 1280, height: 720 });
  await nav(page).getByRole("link", { name: "general", exact: true }).click();
  await nav(second).getByRole("link", { name: "general", exact: true }).click();
  await page.getByRole("button", { name: "Start call" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "general" })).toBeVisible();
  await second.getByRole("button", { name: "Join call" }).click();
  await join(page);
  await join(second);
  await expect.poll(() => playing(second)).toBeGreaterThanOrEqual(2);
  await page.getByRole("button", { name: "End for everyone" }).click();
  await expect(second.getByText("The host ended the meeting.")).toBeVisible();
  expect(errors).toEqual([]);
  await context.close();
});
