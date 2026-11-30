// Assigns a project to the entries of the day files whose comma tag is a given word, writing the exact tag
// "#a:b:c" in its place (see planAssign). The report lists every change first. Nothing is written unless
// acceptChanges is set, and nothing is written at all when any file has a problem.
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { planAssign } from "../core/assignProject";
import { loadDatabase } from "../core/reports";
import { findFiles } from "./findFiles";
import { writeAtomic } from "./projectsFile";

export interface AssignOptions {
  dataDir: string; // the folder of day files (.md)
  dbPath: string;
  tag: string; // the comma tag to replace, such as "chores"
  project: string; // the exact project name, such as "perso:chores"
  acceptChanges?: boolean;
}

export interface AssignOutcome {
  ok: boolean; // no problems were found
  written: boolean; // the day files were changed
  lines: string[]; // the report, for the screen
}

export function assignProject(options: AssignOptions): AssignOutcome {
  const { dataDir, dbPath, tag, project } = options;
  const db = loadDatabase(readFileSync(dbPath, "utf-8"), dbPath);
  if (!db.has(project)) {
    return { ok: false, written: false, lines: [`${project} is not a project in ${dbPath}; add it there first`] };
  }
  const lines: string[] = [];
  const writes: { path: string; text: string }[] = [];
  let changed = 0;
  let ok = true;
  for (const name of findFiles(dataDir, (file) => file.endsWith(".md"))) {
    const path = join(dataDir, name);
    if (!statSync(path).isFile()) continue;
    const plan = planAssign(readFileSync(path, "utf-8"), tag, project, db);
    if (plan.problems.length) {
      ok = false;
      lines.push(`${name}: PROBLEM, not changed`);
      for (const problem of plan.problems) lines.push(`  ${problem}`);
      continue;
    }
    if (!plan.changes.length) continue;
    changed += plan.changes.length;
    lines.push(`${name}:`);
    for (const change of plan.changes) lines.push(`  line ${change.line}: ${change.before.trim()}  ->  ${change.after.trim()}`);
    writes.push({ path, text: plan.text });
  }
  if (!ok) {
    lines.push("Nothing was written: fix the problems first.");
    return { ok, written: false, lines };
  }
  if (!changed) {
    lines.push(`No entry has the tag ${tag}.`);
    return { ok, written: false, lines };
  }
  if (!options.acceptChanges) {
    lines.push(`${changed} ${changed === 1 ? "entry" : "entries"} would get #${project}. Dry run: nothing was written. Run again with ACCEPT=1 to write.`);
    return { ok, written: false, lines };
  }
  for (const write of writes) writeAtomic(write.path, write.text);
  lines.push(`${changed} ${changed === 1 ? "entry" : "entries"} now ${changed === 1 ? "gets" : "get"} #${project}; ${writes.length} day file(s) written.`);
  return { ok, written: true, lines };
}
