// The user flows: every page, a new day, entries that are saved and reloaded, and offline use.
// The tests tagged @smoke also run against the deployed site; they only use the browser's storage.
import { expect, test } from "@playwright/test";
import { createToday, openApp, today, waitForServiceWorker } from "./helpers";

test("@smoke every page opens, and today's day file is created with its text", async ({ page }) => {
  await openApp(page);
  for (const tab of ["Editor mobile", "Viewer", "Reports", "Files to fix", "Projects", "Settings", "Editor"]) {
    await page.getByRole("tab", { name: tab, exact: true }).click();
    await expect(page.getByRole("tab", { name: tab, exact: true })).toHaveAttribute("aria-selected", "true");
  }

  await page.getByRole("tab", { name: "Viewer" }).click();
  await page.getByRole("button", { name: "Week", exact: true }).click();
  await expect(page.getByRole("button", { name: "Week", exact: true })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Day", exact: true }).click();

  await page.getByRole("tab", { name: "Editor", exact: true }).click();
  const file = await createToday(page);
  expect(file).toBe(today().file);
  await expect(page.locator("#status")).toContainText(`Created ${file}`);

  await page.getByRole("button", { name: "Plain text", exact: true }).click();
  await expect(page.locator("#plain-text")).toHaveValue(`${today().header}\n# Date, description, project:b:c\n- [ ] \n`);
});

test("@smoke three entries are computed, saved, and still there after a reload", async ({ page }) => {
  await openApp(page);
  const file = await createToday(page);
  const text = [
    today().header,
    "- [ ] 0900 standup, client-a",
    "- [ ] 1000 focus writing",
    "- [ ] 1130 lunch",
    "",
  ].join("\n");

  await page.getByRole("button", { name: "Plain text", exact: true }).click();
  await page.locator("#plain-text").fill(text);
  await expect(page.locator("#status")).toContainText("3 entries");

  await page.getByRole("button", { name: "Entries", exact: true }).click();
  const rows = page.locator("#entries table tbody tr");
  await expect(rows).toHaveCount(4); // the date line and the three entries
  await expect(rows.nth(1).locator("td").nth(1)).toHaveText("09:00");
  await expect(rows.nth(1).locator("td").nth(2)).toHaveText("10:00");
  await expect(rows.nth(2).locator("td").nth(2)).toHaveText("11:30");
  await expect(rows.nth(3).locator("td").nth(2)).toHaveText("open");

  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.locator("#status")).toContainText("Saved");

  await page.goto(`./?name=${encodeURIComponent(file)}#editor`);
  await expect(page.locator("#editor-file")).toHaveValue(file);
  await page.getByRole("button", { name: "Plain text", exact: true }).click();
  await expect(page.locator("#plain-text")).toHaveValue(text);
});

test("@smoke after the first visit the app and the saved day load offline", async ({ page, context }) => {
  await openApp(page);
  await waitForServiceWorker(page);
  const file = await createToday(page);
  await page.getByRole("button", { name: "Plain text", exact: true }).click();
  await page.locator("#plain-text").fill(`${today().header}\n- [ ] 0900 offline check\n- [ ] 1000 end\n`);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.locator("#status")).toContainText("Saved");

  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole("tab", { name: "Editor", exact: true })).toBeVisible();
  await expect(page.locator("#editor-file")).toHaveValue(file);
  await page.getByRole("button", { name: "Plain text", exact: true }).click();
  await expect(page.locator("#plain-text")).toHaveValue(`${today().header}\n- [ ] 0900 offline check\n- [ ] 1000 end\n`);
  await context.setOffline(false);
});

test("@smoke the back and forward buttons move between the tabs", async ({ page }) => {
  await openApp(page);
  await page.getByRole("tab", { name: "Reports" }).click();
  await page.getByRole("tab", { name: "Projects" }).click();
  await expect(page).toHaveURL(/#projects$/);

  await page.goBack();
  await expect(page.getByRole("tab", { name: "Reports" })).toHaveAttribute("aria-selected", "true");
  await expect(page).toHaveURL(/#reports$/);
  await page.goBack();
  await expect(page.getByRole("tab", { name: "Editor", exact: true })).toHaveAttribute("aria-selected", "true");
  await page.goForward();
  await expect(page.getByRole("tab", { name: "Reports" })).toHaveAttribute("aria-selected", "true");
});

test("Save of a file that does not parse says so instead of Saved.", async ({ page }) => {
  await openApp(page);
  await createToday(page);
  await page.getByRole("button", { name: "Plain text", exact: true }).click();
  await page.locator("#plain-text").fill(`${today().header}\n- [ ] 6am loading buses\n`);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.locator("#status")).toContainText("Saved, but the file does not parse");
});

test("a project added on the Projects tab is in the Entries project list without a reload", async ({ page }) => {
  await openApp(page);
  await createToday(page);
  await page.getByRole("button", { name: "Plain text", exact: true }).click();
  await page.locator("#plain-text").fill(`${today().header}\n- [ ] 0900 lift\n`);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.getByRole("tab", { name: "Projects", exact: true }).click();
  await page.locator("#new-name").fill("gym");
  await page.locator("#add-project").click();
  await expect(page.locator("#add-message")).toContainText("Added gym");
  await page.getByRole("tab", { name: "Editor", exact: true }).click();
  await page.getByRole("button", { name: "Entries", exact: true }).click();
  await page.getByPlaceholder("pick a project").first().click();
  await expect(page.locator("ul.suggestions:not(.hidden) li")).toHaveText(["gym"]);
});

test("the arrows in the Entries table move an entry up and down, and the day still parses", async ({ page }) => {
  await openApp(page);
  await createToday(page);
  await page.getByRole("button", { name: "Plain text", exact: true }).click();
  await page.locator("#plain-text").fill(`${today().header}\n- [ ] 0800 wake up\n- [ ] 0900 breakfast\n- [ ] 0930 walk\n- [ ] 1100 emails\n`);
  await page.getByRole("button", { name: "Entries", exact: true }).click();
  const rows = page.locator("#entries tbody tr[data-line]");
  await expect(rows.first().getByRole("button", { name: "Move up" })).toBeDisabled();
  await expect(rows.last().getByRole("button", { name: "Move down" })).toBeDisabled();

  await rows.nth(1).getByRole("button", { name: "Move up" }).click();
  await expect(page.locator("#status")).toContainText("Moved “breakfast” up");
  const described = (row: number) => rows.nth(row).locator('td[data-col="description"] input');
  await expect(described(0)).toHaveValue("breakfast");
  await expect(rows.nth(0)).toContainText("08:00");
  await expect(described(1)).toHaveValue("wake up");
  await expect(rows.nth(1)).toContainText("08:30");
  await expect(rows.nth(2)).toContainText("09:30");

  await rows.nth(0).getByRole("button", { name: "Move down" }).click();
  await expect(described(0)).toHaveValue("wake up");
  await expect(rows.nth(0)).toContainText("08:00");
  await page.getByRole("button", { name: "Plain text", exact: true }).click();
  await expect(page.locator("#plain-text")).toHaveValue(/08:00 wake up\n- \[ \] 09:00 breakfast/);
});

test("Continue in the Entries table adds an entry at the end that links to the task by its start time", async ({ page }) => {
  await openApp(page);
  await createToday(page);
  await page.getByRole("button", { name: "Plain text", exact: true }).click();
  await page.locator("#plain-text").fill(`${today().header}\n- [ ] 0806 wash dishes\n- [ ] 0900 emails\n- [ ] 1000 walk\n`);
  await page.getByRole("button", { name: "Entries", exact: true }).click();
  const rows = page.locator("#entries tbody tr[data-line]");
  await rows.first().getByRole("button", { name: "Continue" }).click();
  await expect(rows).toHaveCount(4);
  await expect(page.locator("#status")).toContainText("links to the entry that started at 08:06");
  await expect(rows.last().locator('td[data-col="description"] input')).toHaveValue("08:06");
  await expect(rows.last().locator("td.muted.small, td div.muted").first()).toContainText("copies wash dishes");
});

test("Ctrl+Space in the plain text lists the matching projects, and sets or creates the one picked", async ({ page }) => {
  await openApp(page);
  await createToday(page);
  await page.getByRole("tab", { name: "Projects", exact: true }).click();
  await page.locator("#new-name").fill("gym");
  await page.locator("#add-project").click();
  await expect(page.locator("#add-message")).toContainText("Added gym");
  await page.getByRole("tab", { name: "Editor", exact: true }).click();
  await page.getByRole("button", { name: "Plain text", exact: true }).click();
  const area = page.locator("#plain-text");
  await area.fill(`${today().header}\n- [ ] 0900 lift, gy`);
  await area.focus();
  await page.keyboard.press("Control+End");
  await page.keyboard.press("Control+Space");
  await expect(page.locator("ul#project-picker:not(.hidden) li")).toHaveText(["gym", "Create “gy” as a new project"]);
  await page.keyboard.press("Enter");
  await expect(area).toHaveValue(/0900 lift, gym$/);

  await area.press("Control+End");
  await page.keyboard.press("Enter");
  await page.keyboard.type("- [ ] 1000 walk, newp");
  await page.keyboard.press("Control+Space");
  await expect(page.locator("ul#project-picker:not(.hidden) li")).toHaveText(["Create “newp” as a new project"]);
  page.once("dialog", (dialog) => dialog.accept());
  await page.keyboard.press("Enter");
  await expect(page.locator("#status")).toContainText("Added newp");
  await expect(area).toHaveValue(/1000 walk, newp\n?$/);
});

test("the project picker moves with the arrows, and Escape closes it", async ({ page }) => {
  await openApp(page);
  await createToday(page);
  await page.getByRole("tab", { name: "Projects", exact: true }).click();
  await page.locator("#new-name").fill("gym");
  await page.locator("#add-project").click();
  await expect(page.locator("#add-message")).toContainText("Added gym");
  await page.getByRole("tab", { name: "Editor", exact: true }).click();
  await page.getByRole("button", { name: "Plain text", exact: true }).click();
  const area = page.locator("#plain-text");
  await area.fill(`${today().header}\n- [ ] 0900 lift, gy`);
  await area.focus();
  await page.keyboard.press("Control+End");
  await page.keyboard.press("Control+Space");
  await expect(page.locator("ul#project-picker li.active")).toHaveText("gym");
  await page.keyboard.press("ArrowDown");
  await expect(page.locator("ul#project-picker li.active")).toHaveText("Create “gy” as a new project");
  await page.keyboard.press("Escape");
  await expect(page.locator("ul#project-picker")).toBeHidden();
  await expect(area).toHaveValue(/0900 lift, gy$/);
});

test("Ctrl+. opens the project picker too, for macOS where Ctrl+Space switches the input source", async ({ page }) => {
  await openApp(page);
  await createToday(page);
  await page.getByRole("tab", { name: "Projects", exact: true }).click();
  await page.locator("#new-name").fill("gym");
  await page.locator("#add-project").click();
  await expect(page.locator("#add-message")).toContainText("Added gym");
  await page.getByRole("tab", { name: "Editor", exact: true }).click();
  await page.getByRole("button", { name: "Plain text", exact: true }).click();
  const area = page.locator("#plain-text");
  await area.fill(`${today().header}\n- [ ] 0900 lift, gy`);
  await area.focus();
  await page.keyboard.press("Control+End");
  await page.keyboard.press("Control+.");
  await expect(page.locator("ul#project-picker li").first()).toHaveText("gym");
});

test("typing a project name after a comma suggests the matching projects, with no key", async ({ page }) => {
  await openApp(page);
  await createToday(page);
  await page.getByRole("tab", { name: "Projects", exact: true }).click();
  await page.locator("#new-name").fill("gym");
  await page.locator("#add-project").click();
  await expect(page.locator("#add-message")).toContainText("Added gym");
  await page.getByRole("tab", { name: "Editor", exact: true }).click();
  await page.getByRole("button", { name: "Plain text", exact: true }).click();
  const area = page.locator("#plain-text");
  await area.fill(`${today().header}\n- [ ] 0900 lift`);
  await area.focus();
  await page.keyboard.press("Control+End");
  await page.keyboard.type(", g");
  await expect(page.locator("ul#project-picker li")).toHaveText(["gym"]);
  await page.keyboard.press("Enter");
  await expect(area).toHaveValue(/0900 lift, gym$/);
});

test("creating a project from the picker waits for a confirmation, and Cancel leaves the text as it was", async ({ page }) => {
  await openApp(page);
  await createToday(page);
  await page.getByRole("button", { name: "Plain text", exact: true }).click();
  const area = page.locator("#plain-text");
  await area.fill(`${today().header}\n- [ ] 0900 walk, newp`);
  await area.focus();
  await page.keyboard.press("Control+End");
  const asked: string[] = [];
  page.once("dialog", (dialog) => {
    asked.push(dialog.message());
    void dialog.dismiss();
  });
  await page.keyboard.press("Control+Space");
  await page.keyboard.press("Enter");
  await expect.poll(() => asked.length).toBe(1);
  expect(asked[0]).toBe("Add “newp” as a new project?");
  await expect(area).toHaveValue(/0900 walk, newp$/);
  await page.getByRole("tab", { name: "Projects", exact: true }).click();
  await expect(page.locator("#projects-rows")).not.toContainText("newp");
});

test("a project without keywords is attached by its name, with no keyword written", async ({ page }) => {
  await openApp(page);
  await createToday(page);
  await page.getByRole("tab", { name: "Projects", exact: true }).click();
  const database = page.locator("#projects-text");
  await database.fill(`${await database.inputValue()}\nwash car:\n  keywords:\n`);
  await page.locator("#projects-save").click();
  await expect(page.locator("#projects-rows")).toContainText("wash car");
  await page.getByRole("tab", { name: "Editor", exact: true }).click();
  await page.getByRole("button", { name: "Plain text", exact: true }).click();
  const area = page.locator("#plain-text");
  await area.fill(`${today().header}\n- [ ] 0900 walk, wash`);
  await area.focus();
  await page.keyboard.press("Control+End");
  await expect(page.locator("ul#project-picker li")).toHaveText(["wash car"]);
  await page.keyboard.press("Enter");
  await expect(area).toHaveValue(/0900 walk, wash car$/);
  await page.getByRole("tab", { name: "Projects", exact: true }).click();
  await expect(page.locator("#projects-rows tr", { hasText: "wash car" }).locator('td[data-label="Keywords"]')).toBeEmpty();
});
