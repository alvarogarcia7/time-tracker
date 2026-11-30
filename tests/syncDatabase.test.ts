import test from "node:test";
import assert from "node:assert/strict";

import { GitHubError } from "../src/core/github";
import { sha256Hex } from "../src/core/hash";
import type { SyncedState } from "../src/core/sync";
import { DatabaseLocal, DatabaseRemote, syncDatabase } from "../src/core/syncDatabase";

const NOW = new Date(2026, 10, 30, 9, 0, 0);
const EMPTY = "# empty\n";
const OPTIONS = { device: "Laptop", now: NOW };

function fakes(localText: string | null, remoteText: string | null, state?: SyncedState) {
  const files = new Map<string, { text: string; sha: string }>();
  let n = 0;
  if (remoteText !== null) files.set("projects.yml", { text: remoteText, sha: `sha${++n}` });
  const local = { text: localText, state };
  const remote: DatabaseRemote = {
    async get(name) {
      const file = files.get(name);
      if (!file) throw new GitHubError(404, "missing");
      return file;
    },
    async put(name, text, sha) {
      const old = files.get(name);
      assert.equal(old?.sha ?? null, sha, "put is based on the sha that was read");
      const saved = { text, sha: `sha${++n}` };
      files.set(name, saved);
      return { sha: saved.sha };
    },
  };
  const db: DatabaseLocal = {
    read: async () => (local.text === null ? null : { text: local.text }),
    write: async (text, expected) => {
      if (local.text !== expected) return false;
      local.text = text;
      return true;
    },
    state: async () => local.state,
    setState: async (s) => void (local.state = s),
    isUntouched: (text) => text === EMPTY,
  };
  return { local, files, remote, db };
}

test("a new device receives the database, and does not send its empty one", async () => {
  const f = fakes(EMPTY, "a:\n  keywords: [a]\n");
  assert.equal((await syncDatabase(f.db, f.remote, OPTIONS)).action, "pulled");
  assert.equal(f.local.text, "a:\n  keywords: [a]\n");
  assert.equal(f.files.get("projects.yml")?.text, "a:\n  keywords: [a]\n");
});

test("a local database that GitHub lacks is sent, then left alone", async () => {
  const f = fakes("a: [a]\n", null);
  assert.equal((await syncDatabase(f.db, f.remote, OPTIONS)).action, "pushed");
  assert.equal(f.files.get("projects.yml")?.text, "a: [a]\n");
  assert.equal((await syncDatabase(f.db, f.remote, OPTIONS)).action, "none");
});

test("one side changed since the last sync: that version goes to the other side", async () => {
  const f = fakes("a: [a]\nb: [b]\n", "a: [a]\n", { hash: await sha256Hex("a: [a]\n"), sha: "sha1" });
  assert.equal((await syncDatabase(f.db, f.remote, OPTIONS)).action, "pushed");
  assert.equal(f.files.get("projects.yml")?.text, "a: [a]\nb: [b]\n");

  const g = fakes("a: [a]\n", "a: [a]\nc: [c]\n", { hash: await sha256Hex("a: [a]\n"), sha: "old" });
  assert.equal((await syncDatabase(g.db, g.remote, OPTIONS)).action, "pulled");
  assert.equal(g.local.text, "a: [a]\nc: [c]\n");
});

test("both changed: GitHub's version is the file and this device's version is kept on GitHub", async () => {
  const f = fakes("a: [a]\nb: [b]\n", "a: [a]\nc: [c]\n", { hash: await sha256Hex("a: [a]\n"), sha: "old" });
  const outcome = await syncDatabase(f.db, f.remote, OPTIONS);
  assert.equal(outcome.action, "conflict");
  assert.match(outcome.copy ?? "", /^projects\.conflict-laptop-20261130-090000\.yml$/);
  assert.equal(f.local.text, "a: [a]\nc: [c]\n");
  assert.equal(f.files.get(outcome.copy!)?.text, "a: [a]\nb: [b]\n");
  assert.equal(f.files.get("projects.yml")?.text, "a: [a]\nc: [c]\n");
});

test("no state and different texts is a conflict, never an overwrite", async () => {
  const f = fakes("x: [x]\n", "y: [y]\n");
  assert.equal((await syncDatabase(f.db, f.remote, OPTIONS)).action, "conflict");
  assert.ok([...f.files.values()].some((file) => file.text === "x: [x]\n"));
});

test("a change on this device during the sync is not overwritten", async () => {
  const f = fakes("a: [a]\n", "a: [a]\nc: [c]\n", { hash: await sha256Hex("a: [a]\n"), sha: "old" });
  const write = f.db.write;
  f.db.write = async (text, expected) => {
    f.local.text = "a: [a]\nedited: [e]\n";
    return write(text, expected);
  };
  await assert.rejects(syncDatabase(f.db, f.remote, OPTIONS), /changed on this device/);
  assert.equal(f.local.text, "a: [a]\nedited: [e]\n");
});

test("the database is never deleted: GitHub lacking it after a sync sends it again", async () => {
  const f = fakes("a: [a]\n", null, { hash: await sha256Hex("a: [a]\n"), sha: "gone" });
  assert.equal((await syncDatabase(f.db, f.remote, OPTIONS)).action, "pushed");
  assert.equal(f.local.text, "a: [a]\n");
});
