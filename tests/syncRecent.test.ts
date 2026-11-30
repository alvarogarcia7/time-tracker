import test from "node:test";
import assert from "node:assert/strict";

import { recentDays, syncDays, SyncedState, SyncLocal, SyncRemote } from "../src/core/sync";

const NOW = new Date(2026, 10, 30, 10, 0, 0); // 2026-11-30

test("the last 7 days, at most 5 files: whichever gives fewer", () => {
  const local = ["2026-11-30", "2026-11-29", "2026-11-28", "2026-11-27", "2026-11-26", "2026-11-25", "2026-11-23", "2026-11-01"].map((date) => ({
    name: `${date.slice(8)}-11.md`,
    date,
  }));
  // 7 days back is 23 Nov and 6 files are in range, so the 5 newest win
  assert.deepEqual(recentDays(local, [], NOW), ["30-11.md", "29-11.md", "28-11.md", "27-11.md", "26-11.md"]);
  // few days in range: the week wins
  assert.deepEqual(recentDays([{ name: "30-11.md", date: "2026-11-30" }, { name: "01-11.md", date: "2026-11-01" }], [], NOW), ["30-11.md"]);
  assert.deepEqual(recentDays([], [], NOW), []);
});

test("a file only on GitHub is dated by its name; one with no date is left out", () => {
  assert.deepEqual(recentDays([], ["29-11.md", "1-11.md", "notes.md", "29-11.conflict-x-20261130-100000.md", "31-02.md"], NOW), ["29-11.md", "29-11.conflict-x-20261130-100000.md"]);
  // dd-mm in the future means last year
  assert.deepEqual(recentDays([], ["2-12.md"], NOW), []);
  assert.deepEqual(recentDays([], ["30-12.md"], new Date(2027, 0, 3)), ["30-12.md"]);
  // the header date of a local file wins over its name
  assert.deepEqual(recentDays([{ name: "01-11.md", date: "2026-11-29" }], [], NOW), ["01-11.md"]);
  assert.deepEqual(recentDays([{ name: "30-11.md", date: null }], [], NOW), []);
});

test("syncDays with only touches just those files", async () => {
  const local = new Map([["a.md", "A"], ["b.md", "B"]]);
  const remote = new Map<string, string>();
  const states = new Map<string, SyncedState>();
  const sha = (text: string) => `sha-${text}`;
  const l: SyncLocal = {
    list: async () => [...local].map(([name, text]) => ({ name, hash: text })),
    read: async (name) => ({ text: local.get(name)! }),
    write: async () => true,
    create: async () => {},
    remove: async () => true,
    synced: async () => states,
    setSynced: async (name, state) => void states.set(name, state),
    forget: async () => {},
  };
  const r: SyncRemote = {
    list: async () => [...remote].map(([name, text]) => ({ name, sha: sha(text) })),
    get: async (name) => ({ text: remote.get(name)!, sha: sha(remote.get(name)!) }),
    put: async (name, text) => (remote.set(name, text), { sha: sha(text) }),
    delete: async () => {},
  };
  const outcome = await syncDays(l, r, { device: "d", now: NOW, only: ["a.md"] });
  assert.deepEqual(outcome.pushed, ["a.md"]);
  assert.equal(outcome.checked, 1);
  assert.ok(!remote.has("b.md"));
});

test("dateInName reads the date a name or its folder says", async () => {
  const { dateInName } = await import("../src/core/sync");
  assert.equal(dateInName("2026-11-30.md", NOW), "2026-11-30");
  assert.equal(dateInName("2026/11/2026-11-28.md", NOW), "2026-11-28");
  assert.equal(dateInName("2026/11/#toggl-17-11-1351.md", NOW), "2026-11-17");
  assert.equal(dateInName("2026/11/#toggl-1142.md", NOW), null);
  assert.equal(dateInName("Toggl-30-11.md", NOW), "2026-11-30");
  assert.equal(dateInName("31-02.md", NOW), null);
  assert.equal(dateInName("notes.md", NOW), null);
});
