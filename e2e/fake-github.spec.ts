// The sync in the browser against scripts/fake-github.mjs: a real HTTP server over a real git repository
// with made-up days. Local only: it needs a server on this machine, so it is skipped against a deployed site.
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";

// @ts-expect-error plain JavaScript
import { seed, startFakeGithub } from "../scripts/fakeGithub.mjs";
import { openApp } from "./helpers";

test.skip(Boolean(process.env.E2E_BASE_URL), "needs a server on this machine");

test("Sync all brings the days of the folders and projects.yml from the fake GitHub, and the quick sync then has nothing to do", async ({ page }) => {
  const dir = mkdtempSync(join(tmpdir(), "tp-e2e-fakegh-"));
  seed(dir);
  const fake = await startFakeGithub({ dir, token: "e2e-token" });
  try {
    await openApp(page);
    await page.getByRole("tab", { name: "Settings" }).click();
    await page.locator("#set-owner").fill("me");
    await page.locator("#set-repo").fill("data");
    await page.locator("#set-token").fill("e2e-token");
    await page.locator("summary", { hasText: "For testing" }).click();
    await page.locator("#set-api").fill(fake.url);
    await page.locator("#set-save").click();
    await expect(page.locator("#set-status")).toHaveText("Settings saved on this device.");

    await page.locator("#set-sync-all").click();
    await expect(page.locator("#set-status")).toContainText("10 received");
    await expect(page.locator("#set-status")).toContainText("projects.yml received");

    await page.getByRole("tab", { name: "Editor", exact: true }).click();
    await expect(page.locator("#editor-file")).toHaveValue(/^\d{4}\/\d{2}\/\d{4}-\d{2}-\d{2}\.md$/);

    await page.getByRole("tab", { name: "Settings" }).click();
    await page.locator("#set-sync").click();
    await expect(page.locator("#set-status")).toContainText("Recent days:");
    await expect(page.locator("#set-status")).toContainText("0 sent, 0 received");
    expect(execFileSync("git", ["log", "--format=%s"], { cwd: dir, encoding: "utf8" })).toContain("Fake data");
  } finally {
    await fake.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
