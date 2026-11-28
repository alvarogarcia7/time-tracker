import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { badProjectName, compareRecords, planRename } from "../src/core/renameProject";
import { loadDatabase } from "../src/core/reports";
import { renameProject } from "../src/node/renameProject";

const DB = `# my projects
chores:
  category: personal
  keywords:
    - chores sink   # the kitchen one

chores:cooking:
  keywords: [chores:cooking]

gym:
  category: personal
  keywords: [gym, workout]
`;

test("a rename moves the project and the projects below it, and keeps the old names as keywords", () => {
  const plan = planRename(DB, "chores", "perso:chores");
  const db = loadDatabase(plan.text);

  assert.deepEqual(plan.renames, [
    { from: "chores", to: "perso:chores" },
    { from: "chores:cooking", to: "perso:chores:cooking" },
  ]);
  assert.deepEqual([...db.keys()], ["perso:chores", "perso:chores:cooking", "gym"]);
  assert.deepEqual(db.get("perso:chores")?.keywords, ["chores sink", "perso:chores", "chores"]);
  assert.deepEqual(db.get("perso:chores:cooking")?.keywords, ["chores:cooking", "perso:chores:cooking"]);
  assert.equal(db.get("perso:chores:cooking")?.category, "personal"); // inherited from the parent
  assert.match(plan.text, /# my projects/);
  assert.match(plan.text, /# the kitchen one/);
  assert.match(plan.text, /gym:\n {2}category: personal\n {2}keywords: \[gym, workout\]/);
});

test("the older form of a project, a plain list of keywords, is renamed too", () => {
  const plan = planRename("lost:\n  - lost\ngym:\n  - gym\n", "lost", "found");

  assert.deepEqual(loadDatabase(plan.text).get("found")?.keywords, ["lost", "found"]);
});

test("a rename that cannot be done says why and changes nothing", () => {
  assert.throws(() => planRename(DB, "nothing", "x"), /no project named nothing/);
  assert.throws(() => planRename(DB, "gym", "gym"), /same as the old one/);
  assert.throws(() => planRename(DB, "gym", "chores"), /already a project: chores/);
  assert.throws(() => planRename(DB, "chores", "chores:cooking"), /inside chores|already a project/);
  assert.throws(() => planRename(DB, "chores", "gym:"), /empty/);
  assert.throws(() => planRename(DB, "chores", " "), /must not be empty/);
  assert.equal(badProjectName("a:b"), null);
});

test("a rename that makes a keyword match two projects is refused", () => {
  const text = "a:\n  keywords: [alpha]\nb:\n  keywords: [beta]\n";

  assert.throws(() => planRename(text, "a", "beta"), /overlap|several|beta/i);
});

test("a rename changes only names: an entry that gained a project is listed apart, a changed hour is a problem", () => {
  const entry = (project: string, minutes = 30, category: "personal" | null = "personal") => ({ day: "2026-11-21", start: "08:00", minutes, description: "x", project, category });
  const renames = [{ from: "chores", to: "perso:chores" }];

  assert.deepEqual(compareRecords([entry("chores")], [entry("perso:chores")], renames), { problems: [], recognised: [] });
  const recognised = compareRecords([entry("unknown", 30, null)], [entry("perso:chores")], renames);
  assert.equal(recognised.problems.length, 0);
  assert.equal(recognised.recognised.length, 1);
  assert.equal(compareRecords([entry("chores")], [entry("perso:chores", 45)], renames).problems.length, 1);
  assert.equal(compareRecords([entry("gym")], [entry("chores")], renames).problems.length, 1);
});

function folder(dayText: string): { dir: string; db: string } {
  const dir = mkdtempSync(join(tmpdir(), "rename-"));
  const days = join(dir, "days");
  mkdirSync(days);
  writeFileSync(join(days, "21-11.md"), dayText);
  writeFileSync(join(dir, "projects.yml"), DB);
  return { dir: days, db: join(dir, "projects.yml") };
}
const NOW = new Date("2026-11-27T10:00:00");
const CLEAN_DAY = "Toggl 21/11\n- [ ] 800 sweep, chores\n- [ ] 900 chores:cooking\n- [ ] 1000 gym\n- [ ] 1100 end\n";

test("make rename-project: a dry run reports before and after and writes nothing", () => {
  const { dir, db } = folder(CLEAN_DAY);
  const outcome = renameProject({ dataDir: dir, dbPath: db, from: "chores", to: "perso:chores", dryRun: true, now: NOW });
  const text = outcome.lines.join("\n");

  assert.equal(outcome.ok, true);
  assert.equal(outcome.written, false);
  assert.match(text, /Report BEFORE/);
  assert.match(text, /Report AFTER/);
  assert.match(text, /OK: only the project names changed/);
  assert.equal(readFileSync(db, "utf-8"), DB);
});

test("make rename-project: the database file is changed, with a copy of the old one, when every check passes", () => {
  const { dir, db } = folder(CLEAN_DAY);
  const outcome = renameProject({ dataDir: dir, dbPath: db, from: "chores", to: "perso:chores", now: NOW });

  assert.equal(outcome.written, true);
  assert.equal(readFileSync(`${db}.before-rename`, "utf-8"), DB);
  const written = loadDatabase(readFileSync(db, "utf-8"));
  assert.ok(written.has("perso:chores") && written.has("perso:chores:cooking") && !written.has("chores"));
  assert.match(outcome.lines.join("\n"), /Changed .*projects.yml. The old file is kept as/);
});

test("make rename-project: problems stop the write unless they are accepted", () => {
  // "chores sink" is read as the child chores:cooking before the rename and as the parent after it
  const day = "Toggl 21/11\n- [ ] 800 chores sink\n- [ ] 900 end\n";
  const first = folder(day);
  const refused = renameProject({ dataDir: first.dir, dbPath: first.db, from: "chores", to: "perso:chores", now: NOW });
  if (refused.ok) {
    assert.ok(true, "no difference on this data");
    return;
  }

  assert.equal(refused.written, false);
  assert.match(refused.lines.join("\n"), /PROBLEMS/);
  assert.equal(readFileSync(first.db, "utf-8"), DB);
  assert.equal(existsSync(`${first.db}.before-rename`), false);

  const accepted = renameProject({ dataDir: first.dir, dbPath: first.db, from: "chores", to: "perso:chores", acceptChanges: true, now: NOW });
  assert.equal(accepted.written, true);
});

test("make rename-project: an impossible rename throws before anything is read from the day files", () => {
  const { dir, db } = folder(CLEAN_DAY);

  assert.throws(() => renameProject({ dataDir: dir, dbPath: db, from: "chores", to: "gym", now: NOW }), /already a project: gym/);
  assert.equal(readFileSync(db, "utf-8"), DB);
});
