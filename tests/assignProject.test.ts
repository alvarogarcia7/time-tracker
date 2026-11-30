import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { planAssign } from "../src/core/assignProject";
import { loadDatabase } from "../src/core/reports";
import { assignProject } from "../src/node/assignProject";

const DB = loadDatabase(`perso:chores:
  keywords: [chores sink]
perso:chores:cooking:
  keywords: [chores:cooking]
gym:
  keywords: [gym]
`);

test("the comma tag of an entry is replaced by the exact project tag", () => {
  const plan = planAssign("#toggl 21/11\n- [ ] 800 sweep, chores\n- [ ] 900 gym\n", "chores", "perso:chores", DB);

  assert.deepEqual(plan.problems, []);
  assert.deepEqual(plan.changes, [{ line: 2, before: "- [ ] 800 sweep, chores", after: "- [ ] 800 sweep, #perso:chores" }]);
  assert.equal(plan.text, "#toggl 21/11\n- [ ] 800 sweep, #perso:chores\n- [ ] 900 gym\n");
});

test("the tag is matched ignoring case, and other entries are left alone", () => {
  const plan = planAssign("#toggl 21/11\n- [ ] 800 sweep, CHORES\n- [ ] 900 chores:cooking\n", "chores", "perso:chores", DB);

  assert.equal(plan.text, "#toggl 21/11\n- [ ] 800 sweep, #perso:chores\n- [ ] 900 chores:cooking\n");
});

test("a project below another gets its exact tag, even though the parent's keyword is inherited", () => {
  const plan = planAssign("#toggl 21/11\n- [ ] 900 cook, chores\n", "chores", "perso:chores:cooking", DB);

  assert.deepEqual(plan.problems, []);
  assert.equal(plan.text, "#toggl 21/11\n- [ ] 900 cook, #perso:chores:cooking\n");
});

test("a project that is not in the database is a problem, and nothing is changed", () => {
  const plan = planAssign("#toggl 21/11\n- [ ] 800 sweep, chores\n", "chores", "nosuch", DB);

  assert.deepEqual(plan.problems, ["nosuch is not a project in the database"]);
  assert.equal(plan.text, "#toggl 21/11\n- [ ] 800 sweep, chores\n");
});

test("assign-project: a dry run reports the change and writes nothing; ACCEPT writes the day file", () => {
  const dir = mkdtempSync(join(tmpdir(), "assign-"));
  const days = join(dir, "days");
  mkdirSync(days);
  const day = join(days, "21-11.md");
  writeFileSync(day, "#toggl 21/11\n- [ ] 800 sweep, chores\n");
  const db = join(dir, "projects.yml");
  writeFileSync(db, "perso:chores:\n  keywords: [chores sink]\n");

  const dry = assignProject({ dataDir: days, dbPath: db, tag: "chores", project: "perso:chores" });
  assert.equal(dry.ok, true);
  assert.equal(dry.written, false);
  assert.match(dry.lines.join("\n"), /line 2: - \[ \] 800 sweep, chores  ->  - \[ \] 800 sweep, #perso:chores/);
  assert.equal(readFileSync(day, "utf-8"), "#toggl 21/11\n- [ ] 800 sweep, chores\n");

  const written = assignProject({ dataDir: days, dbPath: db, tag: "chores", project: "perso:chores", acceptChanges: true });
  assert.equal(written.written, true);
  assert.equal(readFileSync(day, "utf-8"), "#toggl 21/11\n- [ ] 800 sweep, #perso:chores\n");
});
