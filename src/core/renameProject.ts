// Renaming a project in the database text, and checking that a rename changed nothing but names. The
// project and every project below it are renamed (chores and chores:cooking become perso:chores and
// perso:chores:cooking). The old names stay as keywords, so every description written before still gives the
// same project. No file access here: the Node side reads and writes the files.
import { isMap, isScalar, Pair, parseDocument, Scalar, YAMLSeq } from "yaml";

import { TimeParseError } from "./errors";
import { Database, EntryRecord, loadDatabase } from "./reports";
import { UNKNOWN_PROJECT } from "./summary";

export interface RenamePlan {
  renames: { from: string; to: string }[]; // the project and the projects below it, in database order
  text: string; // the database text after the rename, checked as a database
}

const segments = (name: string) => name.split(":");

// Why a name cannot be a project name, or null: empty, or with an empty part between the colons.
export function badProjectName(name: string): string | null {
  if (!name.trim()) return "the name must not be empty";
  if (name !== name.trim()) return "the name must not start or end with a space";
  if (segments(name).some((part) => !part.trim())) return `${name}: a part between colons is empty`;
  return null;
}

// The renamed text and the list of renames. Throws a TimeParseError, and changes nothing, when `from` is not
// a project, `to` is not a usable name, any new name is taken, `to` is inside `from`, or the result is not a
// valid database (for example a keyword that now matches two unrelated projects).
export function planRename(text: string, from: string, to: string, source = "projects.yml"): RenamePlan {
  const fail = (message: string): never => {
    throw new TimeParseError(`${source}: ${message}`);
  };
  const db: Database = loadDatabase(text, source);
  if (!db.has(from)) fail(`no project named ${from}`);
  const wrong = badProjectName(to);
  if (wrong) fail(wrong);
  if (to === from) fail("the new name is the same as the old one");
  if (to.startsWith(`${from}:`)) fail(`${to} is inside ${from}; a project cannot move into itself`);

  const renames = [...db.keys()]
    .filter((name) => name === from || name.startsWith(`${from}:`))
    .map((name) => ({ from: name, to: to + name.slice(from.length) }));
  const taken = renames.filter((rename) => db.has(rename.to)).map((rename) => rename.to);
  if (taken.length) fail(`already a project: ${taken.join(", ")}`);

  const doc = parseDocument(text, { version: "1.1" });
  const map = doc.contents;
  if (!isMap(map)) return fail("expected a mapping of project name to settings");
  for (const pair of map.items as Pair<unknown, unknown>[]) {
    const key = pair.key;
    if (!isScalar(key)) continue;
    const rename = renames.find((item) => item.from === key.value);
    if (!rename) continue;
    // The old name and the new name are keywords, besides the project's own: what was written before
    // keeps giving this project, and the full new name works too.
    const holder = doc.getIn([rename.from]) as unknown;
    const list = keywordList(doc, holder);
    const have = new Set(list.items.map((item) => String((isScalar(item) ? item.value : item)).toLowerCase()));
    for (const word of [rename.to, rename.from]) {
      if (!have.has(word.toLowerCase())) {
        list.items.push(new Scalar(word));
        have.add(word.toLowerCase());
      }
    }
    key.value = rename.to;
  }
  const renamed = doc.toString({ lineWidth: 0, flowCollectionPadding: false });
  loadDatabase(renamed, source); // throws when the rename makes a keyword clash
  return { renames, text: renamed };
}

// The sequence of keywords of one project (created when it has none): the value itself in the old form
// (a list), or the keywords entry of a mapping.
function keywordList(doc: ReturnType<typeof parseDocument>, holder: unknown): YAMLSeq<unknown> {
  if (holder instanceof YAMLSeq) return holder;
  const mapping = holder as { get(key: string, keepScalar?: boolean): unknown; set(key: string, value: unknown): void } | null;
  if (mapping && typeof mapping.get === "function") {
    const existing = mapping.get("keywords", true);
    if (existing instanceof YAMLSeq) return existing;
    const created = doc.createNode([]) as YAMLSeq<unknown>;
    mapping.set("keywords", created);
    return created;
  }
  throw new TimeParseError("a project to rename has no settings to add its keywords to");
}

export interface Difference {
  what: string;
}

export interface Comparison {
  problems: Difference[]; // an entry changed in more than the name of its project
  recognised: Difference[]; // an entry that had no project and now has a renamed one (the old name is a keyword)
}

// What a rename may change in the records of the day files: the project names, as the renames say. An entry that
// had no project and now has one of the renamed projects is listed apart (recognised): it is an entry the old
// name now catches, not a loss. Anything else that differs is a problem.
export function compareRecords(
  before: readonly EntryRecord[],
  after: readonly EntryRecord[],
  renames: readonly { from: string; to: string }[],
): Comparison {
  const map = new Map(renames.map((rename) => [rename.from, rename.to]));
  const targets = new Set(renames.map((rename) => rename.to));
  const result: Comparison = { problems: [], recognised: [] };
  if (before.length !== after.length) {
    result.problems.push({ what: `${before.length} entries before, ${after.length} after` });
    return result;
  }
  before.forEach((entry, index) => {
    const other = after[index];
    const where = `${entry.day} ${entry.start} “${entry.description}”`;
    if (entry.project === UNKNOWN_PROJECT && targets.has(other.project)) {
      result.recognised.push({ what: `${where}: was ${UNKNOWN_PROJECT}, now ${other.project}` });
      return;
    }
    const expected = map.get(entry.project) ?? entry.project;
    if (other.project !== expected) result.problems.push({ what: `${where}: project ${entry.project} is now ${other.project}, expected ${expected}` });
    for (const field of ["day", "start", "minutes", "description", "category"] as const) {
      if (entry[field] !== other[field]) result.problems.push({ what: `${where}: ${field} ${String(entry[field])} is now ${String(other[field])}` });
    }
  });
  return result;
}
