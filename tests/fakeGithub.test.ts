// The sync against scripts/fake-github.mjs: a real HTTP server over a real git repository.
import test, { after, before, describe } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { githubRepo, GitHubError } from "../src/core/github";
import { sha256Hex } from "../src/core/hash";
import { syncDays, SyncedState, SyncLocal } from "../src/core/sync";
// @ts-expect-error the script is plain JavaScript
import { seed, startFakeGithub } from "../scripts/fakeGithub.mjs";

const TOKEN = "fake-token";
const NOW = new Date(2026, 10, 30, 10, 0, 0);
const gitOut = (dir: string, ...args: string[]) => execFileSync("git", args, { cwd: dir, encoding: "utf8" });

class Memory implements SyncLocal {
  readonly days = new Map<string, string>();
  private readonly state = new Map<string, SyncedState>();
  async list() {
    return Promise.all([...this.days].map(async ([name, text]) => ({ name, hash: await sha256Hex(text) })));
  }
  async read(name: string) {
    return { text: this.days.get(name)! };
  }
  async write(name: string, text: string, expected: string) {
    if (this.days.get(name) !== expected) return false;
    this.days.set(name, text);
    return true;
  }
  async create(name: string, text: string) {
    this.days.set(name, text);
  }
  async remove(name: string, expected: string) {
    if (this.days.get(name) !== expected) return false;
    this.days.delete(name);
    return true;
  }
  async forget(name: string) {
    this.state.delete(name);
  }
  async synced() {
    return new Map(this.state);
  }
  async setSynced(name: string, state: SyncedState) {
    this.state.set(name, state);
  }
}

describe("the sync against the fake GitHub server", () => {
  let dir: string;
  let fake: { url: string; close(): Promise<void> };
  const repo = (token = TOKEN) => githubRepo({ owner: "me", repo: "data", token, api: fake.url });

  before(async () => {
    dir = mkdtempSync(join(tmpdir(), "tp-fakegh-"));
    fake = await startFakeGithub({ dir, token: TOKEN });
  });
  after(async () => {
    await fake.close();
    rmSync(dir, { recursive: true, force: true });
  });

  test("an empty repository lists as empty, a wrong token is refused", async () => {
    assert.deepEqual(await repo().list(), []);
    await assert.rejects(repo("nope").list(), (err: unknown) => err instanceof GitHubError && err.status === 401);
  });

  test("days in folders go up as commits and come back down on another device", async () => {
    const phone = new Memory();
    phone.days.set("2026/11/2026-11-30.md", "30/11/2026\n- [ ] 0900 a, x\n- [ ] \n");
    phone.days.set("2026/11/#toggl-29-11-1.md", "29/11/2026\n- [ ] 0900 b, x\n- [ ] \n");
    const sent = await syncDays(phone, repo(), { device: "phone", now: NOW });
    assert.deepEqual(sent.pushed.sort(), ["2026/11/#toggl-29-11-1.md", "2026/11/2026-11-30.md"]);
    assert.deepEqual(sent.errors, []);
    assert.equal(readFileSync(join(dir, "2026/11/2026-11-30.md"), "utf8"), phone.days.get("2026/11/2026-11-30.md"));
    assert.match(gitOut(dir, "log", "--format=%s"), /Sync 2026\/11\/2026-11-30.md from phone/);

    const laptop = new Memory();
    const got = await syncDays(laptop, repo(), { device: "laptop", now: NOW });
    assert.deepEqual(got.pulled.sort(), ["2026/11/#toggl-29-11-1.md", "2026/11/2026-11-30.md"]);
    assert.equal(laptop.days.get("2026/11/2026-11-30.md"), phone.days.get("2026/11/2026-11-30.md"));
  });

  test("a change on both devices keeps both texts, and a deletion is a commit", async () => {
    const a = new Memory();
    const b = new Memory();
    await syncDays(a, repo(), { device: "a", now: NOW });
    await syncDays(b, repo(), { device: "b", now: NOW });
    a.days.set("2026/11/2026-11-30.md", "30/11/2026\n- [ ] 0900 from a, x\n- [ ] \n");
    b.days.set("2026/11/2026-11-30.md", "30/11/2026\n- [ ] 0900 from b, x\n- [ ] \n");
    await syncDays(a, repo(), { device: "a", now: NOW });
    const outcome = await syncDays(b, repo(), { device: "b", now: NOW });
    assert.equal(outcome.conflicts.length, 1);
    assert.match(readFileSync(join(dir, "2026/11/2026-11-30.md"), "utf8"), /from a/);
    assert.ok(existsSync(join(dir, outcome.conflicts[0].copy)));

    a.days.delete("2026/11/#toggl-29-11-1.md");
    await syncDays(a, repo(), { device: "a", now: NOW });
    assert.ok(!existsSync(join(dir, "2026/11/#toggl-29-11-1.md")));
    assert.match(gitOut(dir, "log", "-1", "--format=%s"), /^Delete 2026\/11\/#toggl-29-11-1.md from a/);
  });

  test("a stale sha is refused, as GitHub does", async () => {
    await assert.rejects(repo().put("2026/11/2026-11-30.md", "x", "0".repeat(40), "m"), (err: unknown) => err instanceof GitHubError && err.status === 409);
    await assert.rejects(repo().put("../escape.md", "x", null, "m"), GitHubError);
  });

  test("--seed style data: seed fills an empty repository once", () => {
    const other = mkdtempSync(join(tmpdir(), "tp-fakegh-seed-"));
    try {
      assert.equal(seed(other, NOW), true);
      assert.equal(seed(other, NOW), false);
      writeFileSync(join(other, "x"), "");
      assert.match(gitOut(other, "ls-files"), /projects\.yml/);
      assert.match(gitOut(other, "ls-files"), /2026\/11\/2026-11-30\.md/);
    } finally {
      rmSync(other, { recursive: true, force: true });
    }
  });
});
