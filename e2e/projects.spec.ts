import { expect, type Page, test } from "@playwright/test";
import { signUp } from "./helpers";

const nav = (page: Page) => page.getByRole("navigation", { name: "Workspace" });
const column = (page: Page, name: string) => page.getByRole("region", { name, exact: true });

test("plan a project together: tasks, board, calendar and my tasks", async ({ page, browser, browserName }) => {
  const errors: string[] = [];
  const context = await browser.newContext();
  const second = await context.newPage();
  for (const p of [page, second]) {
    p.on("pageerror", (e) => errors.push(e.message));
    p.on("dialog", (d) => void d.accept());
  }
  const id = `${browserName}-${Date.now().toString(36)}`;
  const eli = `eli-${id}@example.test`;

  await signUp(page, "Olivia Owner", `plan-${id}@example.test`);
  await page.getByLabel("Organization name").fill(`Plan ${id}`);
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

  await nav(page).getByRole("link", { name: "Projects" }).click();
  await page.getByRole("button", { name: "New project" }).click();
  await page.getByRole("textbox", { name: "Project name" }).fill("Website refresh");
  await page.getByRole("button", { name: "Create project" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Website refresh" })).toBeVisible();
  await expect(nav(page).getByRole("link", { name: "website-refresh" })).toBeVisible();

  await page.getByRole("button", { name: "Project settings" }).click();
  await page.getByRole("button", { name: "Add people" }).click();
  await page.getByRole("checkbox", { name: /Eli Colleague/ }).check();
  await page.getByRole("dialog").getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByRole("region", { name: "Project members" })).toContainText("Eli Colleague");
  await page.getByRole("textbox", { name: "New label" }).fill("Design");
  await page.getByRole("region", { name: "Project labels" }).getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByRole("region", { name: "Project labels" }).getByRole("listitem")).toContainText("Design");
  await page.getByRole("button", { name: "Close panel" }).click();

  for (const title of ["Draft homepage", "Collect feedback"]) {
    await page.getByRole("textbox", { name: "New task" }).fill(title);
    await page.getByRole("button", { name: "Add task" }).click();
    await expect(page.getByRole("button", { name: new RegExp(title) })).toBeVisible();
  }

  // Details, assignment, subtask and comment.
  await page.getByRole("button", { name: /Draft homepage/ }).click();
  const panel = page.getByRole("complementary", { name: "Task" });
  const due = new Date().toLocaleDateString("en-CA");
  await panel.getByLabel("Due date").fill(due);
  await panel.getByRole("checkbox", { name: "Eli Colleague" }).check();
  await panel.getByRole("checkbox", { name: "Design" }).check();
  await panel.getByRole("button", { name: "Save task" }).click();
  await expect(panel.getByText("Saved", { exact: true })).toBeVisible();
  await panel.getByRole("textbox", { name: "New subtask" }).fill("Pick images");
  await panel.getByRole("region", { name: "Subtasks" }).getByRole("button", { name: "Add" }).click();
  await expect(panel.getByRole("button", { name: /Pick images/ })).toBeVisible();
  await panel.getByRole("textbox", { name: "Add a comment" }).fill("Please keep it simple");
  await panel.getByRole("button", { name: "Comment" }).click();
  await expect(panel.getByRole("region", { name: "Comments" })).toContainText("Please keep it simple");

  // The assignee finds it and moves it; the other person sees that without reloading.
  await page.getByRole("button", { name: "Close panel" }).click();
  await page.getByRole("tab", { name: "Board" }).click();
  await nav(second).getByRole("link", { name: "Projects" }).click();
  await second.getByRole("tab", { name: "My tasks" }).click();
  await second.getByRole("button", { name: /Draft homepage/ }).click();
  await expect(second.getByRole("complementary", { name: "Task" })).toContainText("Please keep it simple");
  await second.getByRole("button", { name: "Close panel" }).click();
  await second.getByRole("tab", { name: "Board" }).click();
  await second.getByRole("combobox", { name: "Move Draft homepage" }).selectOption("IN_PROGRESS");
  await expect(column(page, "In progress")).toContainText("Draft homepage");

  // Dragging works too, and survives a reload.
  await page.getByRole("button", { name: "Collect feedback" }).dragTo(column(page, "Completed"));
  await expect(column(page, "Completed")).toContainText("Collect feedback");
  await page.reload();
  await expect(column(page, "Completed")).toContainText("Collect feedback");

  await page.getByRole("tab", { name: "Calendar" }).click();
  await expect(page.getByRole("button", { name: "Draft homepage" })).toBeVisible();

  await second.setViewportSize({ width: 375, height: 700 });
  const base = second.url().split("?")[0]!;
  for (const view of ["list", "board", "calendar"]) {
    await second.goto(`${base}?view=${view}`);
    await expect(second.getByRole("tab", { selected: true })).toBeVisible();
    expect(await second.evaluate(() => document.documentElement.scrollWidth), view).toBeLessThanOrEqual(375);
  }
  expect(errors).toEqual([]);
  await context.close();
});
