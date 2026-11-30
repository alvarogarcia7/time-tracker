// Renames a project (and the projects below it) in the project database file, after checking on the day
// files that nothing but the names changes. The day files are never touched: the old names stay as keywords,
// so everything written before gives the same project. Nothing is written unless every check passes.
import { copyFileSync, existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { compareRecords, planRename } from "../core/renameProject";
import { buildReport, Database, EntryRecord, keywordsOf, loadDatabase, LoadedDay, recordsFromFiles } from "../core/reports";
import { renderReport } from "../core/textView";
import { convertText } from "./batch";
import { findFiles } from "./findFiles";
import { writeAtomic } from "./projectsFile";

export interface RenameOptions {
  dataDir: string; // the folder of day files (.md)
  dbPath: string;
  from: string;
  to: string;
  dryRun?: boolean;
  acceptChanges?: boolean; // write although the comparison lists problems (after reading them in a dry run)
  now?: Date;
}

export interface RenameOutcome {
  ok: boolean; // every check passed
  written: boolean; // the database file was changed
  lines: string[]; // the report, for the screen
}

interface Parsed {
  days: LoadedDay[];
  failed: string[]; // files that did not parse, with the reason
  records: EntryRecord[];
  skipped: string[];
}

// Every day file of the folder parsed with the projects of a database, and the records of the report.
function parseFolder(dataDir: string, text: string, db: Database, now: Date): Parsed {
  const names = findFiles(dataDir, (file) => file.endsWith(".md"));
  const days: LoadedDay[] = [];
  const failed: string[] = [];
  for (const name of names) {
    const path = join(dataDir, name);
    if (!statSync(path).isFile()) continue;
    try {
      const day = convertText(readFileSync(path, "utf-8"), { projects: Object.fromEntries(keywordsOf(db)), projectsText: text, now });
      days.push({ name: name.replace(/\.md$/, ".json"), text: JSON.stringify(day) });
    } catch (err) {
      failed.push(`${name}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  const { records, skipped } = recordsFromFiles(days, db);
  return { days, failed, records, skipped };
}

export function renameProject(options: RenameOptions): RenameOutcome {
  const { dataDir, dbPath, from, to } = options;
  const now = options.now ?? new Date();
  const lines: string[] = [];
  const say = (line = "") => lines.push(line);
  if (!existsSync(dbPath)) throw new Error(`${dbPath}: project database not found`);
  if (!existsSync(dataDir) || !statSync(dataDir).isDirectory()) throw new Error(`${dataDir}: not a folder`);

  const oldText = readFileSync(dbPath, "utf-8");
  const plan = planRename(oldText, from, to, dbPath); // throws, and nothing changes, when the rename is not possible
  const oldDb = loadDatabase(oldText, dbPath);
  const newDb = loadDatabase(plan.text, dbPath);

  say(`Rename ${from} to ${to}: ${plan.renames.length} project(s)`);
  for (const rename of plan.renames) say(`  ${rename.from}  ->  ${rename.to}`);
  say("  The old names stay as keywords, so the day files need no change.");

  const before = parseFolder(dataDir, oldText, oldDb, now);
  const after = parseFolder(dataDir, plan.text, newDb, now);
  const report = (parsed: Parsed) => renderReport(buildReport(parsed.records, "yearly", {}, [...parsed.skipped, ...parsed.failed]));
  say();
  say(`Report BEFORE (${before.days.length} day file(s) in ${dataDir})`);
  say(report(before));
  say();
  say("Report AFTER");
  say(report(after));

  const compared = compareRecords(before.records, after.records, plan.renames);
  const problems: string[] = compared.problems.map((item) => item.what);
  if (before.failed.join("\n") !== after.failed.join("\n")) problems.push("the files that do not parse changed");
  if (before.skipped.join("\n") !== after.skipped.join("\n")) problems.push("the skipped entries changed");
  const hours = (records: EntryRecord[]) => records.reduce((sum, record) => sum + (record.minutes ?? 0), 0);
  if (hours(before.records) !== hours(after.records)) problems.push(`total minutes ${hours(before.records)} before, ${hours(after.records)} after`);

  say();
  say("Comparison");
  say(`  entries: ${before.records.length} before, ${after.records.length} after`);
  say(`  minutes: ${hours(before.records)} before, ${hours(after.records)} after`);
  const moved = before.records.filter((record) => plan.renames.some((rename) => rename.from === record.project)).length;
  say(`  entries that moved to a new project name: ${moved}`);
  if (compared.recognised.length) {
    say(`  entries with no project before that the old name now catches (${compared.recognised.length}):`);
    for (const item of compared.recognised.slice(0, 20)) say(`    + ${item.what}`);
  }
  if (problems.length) {
    say(`  PROBLEMS (${problems.length}):`);
    for (const problem of problems.slice(0, 20)) say(`    - ${problem}`);
    if (problems.length > 20) say(`    ... and ${problems.length - 20} more`);
    if (!options.acceptChanges) {
      say("  Nothing was written. Read the list; if the changes are right, run again with ACCEPT=1.");
      return { ok: false, written: false, lines };
    }
    say("  Accepted (ACCEPT=1): writing anyway.");
  } else {
    say("  OK: only the project names changed; hours, categories, entries and skipped files are the same.");
  }

  if (options.dryRun) {
    say();
    say(`Dry run: ${dbPath} was not changed.`);
    return { ok: true, written: false, lines };
  }
  const backup = `${dbPath}.before-rename`;
  copyFileSync(dbPath, backup);
  writeAtomic(dbPath, plan.text);
  const written = loadDatabase(readFileSync(dbPath, "utf-8"), dbPath);
  if (!plan.renames.every((rename) => written.has(rename.to) && !written.has(rename.from))) {
    // Cannot happen after the checks above; put the old file back rather than leave a half-renamed database.
    copyFileSync(backup, dbPath);
    throw new Error(`${dbPath}: the written file does not have the new names; the old file was put back`);
  }
  say();
  say(`Changed ${dbPath}. The old file is kept as ${backup}.`);
  say("Run `make sync-projects-github` or `make save` to copy the database to the GitHub data repository.");
  return { ok: true, written: true, lines };
}
