import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { convertFolder } from "../src/node/batch";
import { Workspace } from "../src/node/editorServer";
import { findFiles } from "../src/node/findFiles";
import { dayFilesInRange } from "../src/node/freeze";
import { isSafeRelative } from "../src/core/dayFiles";
import { StoreError } from "../src/core/workspace";

const NOW = new Date(Date.UTC(2026, 10, 20, 12));
const DAY = (date: string) => `#toggl ${date}\n- [ ] 0800 gym\n- [ ] 0900 X\n- [ ] \n`;

function withTree(run: (root: string) => void | Promise<void>) {
  const root = mkdtempSync(join(tmpdir(), "tp-nested-"));
  mkdirSync(join(root, "2025", "11"), { recursive: true });
  mkdirSync(join(root, "in", "latest-import"), { recursive: true });
  mkdirSync(join(root, ".git"));
  writeFileSync(join(root, "20-11.md"), DAY("20/11"));
  writeFileSync(join(root, "2025", "11", "20-11.md"), DAY("20/11"));
  writeFileSync(join(root, "2025", "11", "21-11.md"), DAY("21/11"));
  writeFileSync(join(root, "in", "latest-import", "note.md"), DAY("1/1"));
  writeFileSync(join(root, ".git", "x.md"), DAY("1/1"));
  symlinkSync(root, join(root, "2025", "loop"));
  return Promise.resolve(run(root)).finally(() => rmSync(root, { recursive: true, force: true }));
}

test("findFiles goes down the folders, and skips in/, dot folders and links", () =>
  withTree((root) => {
    assert.deepEqual(findFiles(root, (name) => name.endsWith(".md")), ["20-11.md", "2025/11/20-11.md", "2025/11/21-11.md"]);
  }));

test("isSafeRelative accepts subfolders and refuses anything that leaves the folder", () => {
  assert.ok(isSafeRelative("2025/11/20-11.md"));
  for (const bad of ["", "../x.md", "a/../../x.md", "/etc/x.md", "a//b.md", "./a.md", "a\\b.md"]) assert.ok(!isSafeRelative(bad), bad);
});

test("the editor lists, reads, saves, creates and deletes days in subfolders", () =>
  withTree(async (root) => {
    const workspace = new Workspace(root, undefined, join(root, "..", "tp-nested-backups"));
    const names = (await workspace.files()).map((f) => f.name);
    assert.deepEqual(names.sort(), ["20-11.md", "2025/11/20-11.md", "2025/11/21-11.md"]);

    const day = await workspace.read("2025/11/21-11.md");
    const saved = await workspace.write("2025/11/21-11.md", DAY("21/11") + "\n", day.hash);
    assert.equal(readFileSync(join(root, "2025/11/21-11.md"), "utf-8"), DAY("21/11") + "\n");
    assert.ok(saved.hash);

    await workspace.create("2025/12/01-12.md", DAY("1/12"));
    assert.ok(existsSync(join(root, "2025/12/01-12.md")));
    await assert.rejects(workspace.create("2025/12/01-12.md", DAY("1/12")), (e: unknown) => e instanceof StoreError && e.status === 409);
    await assert.rejects(workspace.create("../out.md", DAY("1/12")), (e: unknown) => e instanceof StoreError && e.status === 400);
    await assert.rejects(workspace.read("../x.md"), (e: unknown) => e instanceof StoreError && e.status === 400);

    writeFileSync(join(root, "2025/11/21-11.json"), "{}");
    const again = await workspace.read("2025/11/21-11.md");
    await workspace.delete("2025/11/21-11.md", again.hash);
    assert.ok(!existsSync(join(root, "2025/11/21-11.md")) && !existsSync(join(root, "2025/11/21-11.json")));
  }));

test("convert keeps the folders, so two days with the same name do not overwrite each other", () =>
  withTree((root) => {
    const out = join(root, "out");
    const result = convertFolder(root, out, { defaultYear: 2025, now: NOW });
    assert.deepEqual(result.failed, []);
    assert.deepEqual(result.written.map((p) => p.slice(out.length + 1)).sort(), ["20-11.json", "2025/11/20-11.json", "2025/11/21-11.json"]);
  }));

test("the freeze range finds days in subfolders", () =>
  withTree((root) => {
    const found = dayFilesInRange(root, `${new Date().getFullYear()}-11-21`, `${new Date().getFullYear()}-11-21`).map((f) => f.file.slice(root.length + 1));
    assert.ok(found.includes("2025/11/21-11.md"));
  }));
