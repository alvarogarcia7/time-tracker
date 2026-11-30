// Editing rules for the day files, without any DOM. The text is the only source of truth:
// every change rebuilds a line of text, and the entries view reads the text back.
import { Database, detectProjectInDb, keywordsOf } from "./reports";
import { parseDescription } from "./description";
import { UNKNOWN_PROJECT } from "./summary";

export interface TaskLine {
  kind: "task";
  prefix: string; // indentation, bullet and checkbox, e.g. "- [ ] "
  time: string; // first token, e.g. "8", "-1:10" or "" when missing
  description: string;
}

export interface OtherLine {
  kind: "other";
  text: string;
}

export type Line = TaskLine | OtherLine;

// Bullet and optional checkbox, then the rest. Checkbox states: [ ], [x], [X].
const TASK_RE = /^(\s*[-*]\s*(?:\[[ xX]\]\s*)?)(\S.*)$/;
const EMPTY_RE = /^\s*[-*]\s*(?:\[[ xX]\]\s*)?$/;

export const RELATIVE_TIMES = ["-0:05", "-0:10", "-0:15", "-0:30", "-1:00", "+0:05", "+0:15", "+0:30", "+1:00"];

export function splitLines(text: string): string[] {
  return text.split("\n");
}

export function joinLines(lines: readonly string[]): string {
  return lines.join("\n");
}

export function classify(line: string): Line {
  if (EMPTY_RE.test(line)) return { kind: "other", text: line }; // an empty placeholder such as "- [ ] "
  const match = TASK_RE.exec(line);
  if (!match) return { kind: "other", text: line };
  const [, prefix, body] = match;
  const space = body.search(/\s/);
  if (space === -1) return { kind: "task", prefix, time: body, description: "" };
  return { kind: "task", prefix, time: body.slice(0, space), description: body.slice(space).trim() };
}

export function buildLine(prefix: string, time: string, description: string): string {
  const head = prefix + time;
  if (!description) return head;
  return time ? `${head} ${description}` : `${head}${description}`;
}

export function setTask(lines: readonly string[], index: number, change: { time?: string; description?: string }): string[] {
  const current = classify(lines[index]);
  if (current.kind !== "task") throw new Error(`line ${index + 1} is not an entry`);
  const updated = [...lines];
  updated[index] = buildLine(
    current.prefix,
    change.time ?? current.time,
    change.description ?? current.description,
  );
  return updated;
}

export function setLine(lines: readonly string[], index: number, text: string): string[] {
  const updated = [...lines];
  updated[index] = text;
  return updated;
}

// A new entry after the given line, with the same prefix, the given time and no description.
export function insertAfter(lines: readonly string[], index: number, time: string): string[] {
  const current = classify(lines[index]);
  const prefix = current.kind === "task" ? current.prefix : "- [ ] ";
  const updated = [...lines];
  updated.splice(index + 1, 0, buildLine(prefix, time, ""));
  return updated;
}

// Enter in plain text: the new entry as insertAfter makes it, with a space after a time so that the
// caret, left at the end of the line, is set apart from the time and the typed text is not joined to it.
export function insertForTyping(lines: readonly string[], index: number, time: string): string[] {
  const updated = insertAfter(lines, index, time);
  if (time) updated[index + 1] += " ";
  return updated;
}

// The first words of the status line: "Unsaved changes", or "Saved" when the file is saved and parses.
// A saved file with a parse error gets no "Saved", so the status does not say it is fine.
export function statusLead(dirty: boolean, hasParseError: boolean): string[] {
  if (dirty) return ["Unsaved changes"];
  return hasParseError ? [] : ["Saved"];
}

// The status after a save: "Saved.", or a warning when the saved text does not parse, because Save works on
// any text and a file that does not parse shows no entries.
export function savedMessage(parse: { ok: boolean; error?: string }): { text: string; isError: boolean } {
  if (parse.ok) return { text: savedNotice, isError: false };
  return { text: `Saved, but the file does not parse: ${parse.error ?? "unknown error"}`, isError: true };
}

// The status message when a typed day-file name opens nothing: none when no name is typed or some file matches.
export function noDayFileNotice(typed: string, matchingFiles: number): string | null {
  const name = typed.trim();
  return name && matchingFiles === 0 ? `No day file named ${name}` : null;
}

// The file is unsaved when its text differs from the saved text, or a cell holds typed text not yet committed.
export function isUnsaved(text: string, saved: string, typedPending: boolean): boolean {
  return typedPending || text !== saved;
}

// The status line after a save. The backup of the old text is kept in the backup folder, which is not named here.
export const savedNotice = "Saved.";

// The visible label of the button that adds an entry after a row.
export const addEntryLabel = "Add entry after";

// Shown in an empty PROJECT cell, which otherwise looks like blank text.
export const PROJECT_PLACEHOLDER = "pick a project";

// The TIME cell of a valid row shows the start the parser found; a row without one keeps its typed token.
export function timeCellText(token: string, start: string | null): string {
  return start ?? token;
}

// The tooltip on the TIME header: what a relative token such as -30 means.
export const TIME_HEADER_HINT =
  "-30 means 30 minutes before the next absolute time.";

// The one question asked before a day file is deleted: it names the day file and its JSON (which may not exist).
export function deleteConfirmation(name: string, unsaved: boolean): string {
  const json = `${name.replace(/\.md$/, "")}.json`;
  return `Delete ${name} and ${json} (if there is one) from the folder? Both are kept as backups.${unsaved ? " The unsaved changes are lost too." : ""}`;
}

// The day file the editor shows after a delete: the next file in the list, else the previous one, else none.
export function nextDayAfter(names: string[], deleted: string): string | null {
  const index = names.indexOf(deleted);
  const rest = names.filter((name) => name !== deleted);
  if (index < 0) return rest[0] ?? null;
  return rest[index] ?? rest[index - 1] ?? null;
}

// The one question asked before Reload throws away the unsaved edits to the open day.
export function reloadPrompt(name: string): string {
  return `Reload ${name} and lose its unsaved changes?`;
}

// The status line after an edit moved the end of the entry on line: none when the end did not change.
export function endChangeNotice(line: number, before: string | null, after: string | null): string | null {
  if (before === after) return null;
  return after === null ? `Line ${line} is now open.` : `Line ${line} now ends at ${after}.`;
}

// The local time as HH:MM, from the browser's clock and time zone.
export function clockTime(now: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${pad(now.getHours())}:${pad(now.getMinutes())}`;
}

// The start time for an entry added after the line at index. After an entry that has an end, that end
// (the next entry starts there). After the last entry, which is open, the local time now. When the file
// does not parse, the entry is unknown: the time is the local time if no entry follows, and blank otherwise.
export function timeAfter(
  lines: readonly string[],
  index: number,
  parsed: { end: string | null } | undefined,
  now: Date,
): string {
  if (parsed) return parsed.end ?? clockTime(now);
  const later = lines.slice(index + 1).some((line) => classify(line).kind === "task");
  return later ? "" : clockTime(now);
}

export function removeLine(lines: readonly string[], index: number): string[] {
  if (classify(lines[index]).kind !== "task") throw new Error(`line ${index + 1} is not an entry`);
  return lines.filter((_, position) => position !== index);
}

// The index of the header: the first line that is not blank.
export function headerIndex(lines: readonly string[]): number {
  return lines.findIndex((line) => line.trim() !== "");
}

export interface ProjectChange {
  description?: string;
  error?: string;
}

// The text with ", keyword" at its end. Trailing spaces and commas of the text are dropped first.
function joinTag(text: string, keyword: string): string {
  const base = text.replace(/[\s,]+$/, "");
  return base ? `${base}, ${keyword}` : keyword;
}

// Choosing a project writes one of its keywords as the comma tag at the end of the description, because
// the project comes from that tag (or from a keyword found in the text). The keyword must not hold a comma,
// which would split the tag. A description that already gives the project is unchanged. A comma tag that
// gives another project, or none, is replaced; any other description gets ", keyword" at its end.
// The word that writes a project in a comma tag: its own keyword without a comma, else its name. A keyword of a
// project above it is not used: the parser gives that keyword to the deepest project it can, not to this one.
export function tagKeyword(project: string, db: Database): string | undefined {
  const own = (db.get(project)?.keywords ?? []).find((word) => !word.includes(","));
  return own ?? (project.includes(",") ? undefined : project);
}

export function withProject(description: string, project: string, db: Database): ProjectChange {
  if (!db.has(project)) return { error: `${project} is not in the project database; add it there first` };
  const keyword = tagKeyword(project, db);
  if (!keyword) return { error: `${project} has no keyword without ','; add one to the project database` };
  let current: ReturnType<typeof parseDescription>;
  try {
    current = parseDescription(description, keywordsOf(db));
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
  if (current.project === project) return { description };
  // The task stays as it is: a colon form (gym: wash) keeps its keyword out of the task, so only the task is kept.
  const colon = current.form === "keyword-first" || current.form === "keyword-last";
  const next = current.form === "tag" && current.tagAt !== undefined
    ? joinTag(description.slice(0, current.tagAt), keyword)
    : joinTag(colon ? current.task : description, keyword);
  try {
    if (detectProjectInDb(next, db) !== project) {
      return { error: `the description would not give ${project}; edit it by hand` };
    }
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
  return { description: next };
}

// The description of an entry after its task is typed in the box that shows only the task, without the project.
// A task that gives a project of its own is kept as written. Otherwise the new task goes where the old one was,
// so the form it was written in is kept, and when that no longer gives the project, withProject adds it back.
export function withTask(description: string, task: string, project: string, value: string, db: Database): ProjectChange {
  try {
    if (detectProjectInDb(value, db) !== UNKNOWN_PROJECT) return { description: value };
    const at = description.indexOf(task);
    if (at >= 0) {
      const kept = description.slice(0, at) + value + description.slice(at + task.length);
      if (detectProjectInDb(kept, db) === project) return { description: kept };
    }
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
  return withProject(value, project, db);
}

// Where the project picker works: the description of an entry, at the caret. The comma tag is the text after the
// last comma before the caret, and a project goes there in place of the text typed after the comma (tag). With no
// comma before the caret, the project is added at the caret as ", keyword", as withProject writes it.
interface PickerSpot {
  start: number; // the offset the text from here to end is replaced with
  end: number;
  tag: boolean; // whether the text after a comma is being typed
  query: string; // the text typed for the match
}

function pickerSpot(text: string, caret: number): PickerSpot | null {
  const lineStart = text.lastIndexOf("\n", caret - 1) + 1;
  const lineEnd = text.indexOf("\n", caret);
  const line = text.slice(lineStart, lineEnd === -1 ? text.length : lineEnd);
  const parsed = classify(line);
  if (parsed.kind !== "task") return null;
  // The description starts after the time, which is the first word after the bullet and checkbox.
  const timeAt = line.indexOf(parsed.time, parsed.prefix.length);
  const descriptionAt = parsed.description === "" ? line.length : line.indexOf(parsed.description, timeAt + parsed.time.length);
  const inLine = caret - lineStart;
  if (inLine < descriptionAt) return null;
  const before = line.slice(0, inLine);
  const comma = before.lastIndexOf(",");
  if (comma >= descriptionAt) {
    // The tag runs to the next comma or the end of the line, so a tag that is replaced leaves no text behind.
    const after = line.indexOf(",", inLine);
    const tagEnd = after === -1 ? line.length : after;
    return {
      start: lineStart + comma + 1,
      end: lineStart + tagEnd,
      tag: true,
      query: before.slice(comma + 1).trim(),
    };
  }
  return { start: caret, end: caret, tag: false, query: before.slice(descriptionAt).trim() };
}

// The text the project picker matches, or null when the caret is not in an entry's description.
export function pickerQuery(text: string, caret: number): string | null {
  return pickerSpot(text, caret)?.query ?? null;
}

// Whether the caret is in the comma tag of an entry's description, where a project goes.
export function pickerTagged(text: string, caret: number): boolean {
  return pickerSpot(text, caret)?.tag ?? false;
}

// The text with a project set at the caret, and the caret after it: the full project name is written in the tag. The line is
// checked as the parser will read it (verifyProjectChange), so a project that the description would not give is refused.
export function insertProject(
  text: string,
  caret: number,
  project: string,
  db: Database,
): { text?: string; caret?: number; error?: string } {
  const spot = pickerSpot(text, caret);
  if (!spot) return { error: "put the caret in an entry's description to pick a project" };
  // The full project name is written, whatever keywords the project has: the parser reads a name as its own match.
  if (project.includes(",")) return { error: `${project} has a comma in its name, so it cannot be written in a tag` };
  const insert = spot.tag ? ` ${project}` : `, ${project}`;
  const next = text.slice(0, spot.start) + insert + text.slice(spot.end);
  const index = text.slice(0, spot.start).split("\n").length - 1;
  const problem = verifyProjectChange(splitLines(text), splitLines(next), index, project, db);
  if (problem !== null) return { error: problem };
  return { text: next, caret: spot.start + insert.length };
}

// Checks a change to one line before it is applied: only the line at index may change, and on that line the
// description must give the project, as the parser will read it. Returns the reason, or null when it is right.
export function verifyProjectChange(
  before: readonly string[],
  after: readonly string[],
  index: number,
  project: string,
  db: Database,
): string | null {
  if (before.length !== after.length) return "the change would add or remove lines";
  const other = after.findIndex((line, position) => position !== index && line !== before[position]);
  if (other !== -1) return `the change would also change line ${other + 1}; nothing was changed`;
  const line = classify(after[index]);
  if (line.kind !== "task") return `line ${index + 1} is not an entry`;
  let shown: string;
  try {
    shown = detectProjectInDb(line.description, db);
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
  if (shown !== project) return `line ${index + 1} would show ${shown}, not ${project}; nothing was changed`;
  return null;
}

export type CategoryFilter = "all" | "categorized" | "uncategorized";
export type ProjectFilter = "all" | "with" | "without";

// An entry is categorized when its project has a category. An entry with no project is uncategorized.
export function matchesFilters(
  project: string,
  category: string | null,
  filters: { category: CategoryFilter; project: ProjectFilter },
): boolean {
  const hasProject = project !== "" && project !== UNKNOWN_PROJECT;
  if (filters.project === "with" && !hasProject) return false;
  if (filters.project === "without" && hasProject) return false;
  if (filters.category === "categorized" && category === null) return false;
  if (filters.category === "uncategorized" && category !== null) return false;
  return true;
}

export interface LineAnnotation {
  number: number; // 1-based line number
  project: string; // "" when the line is not an entry, or has no project
  error?: string; // set when the project cannot be picked (an ambiguous description)
}

// The project beside each line of the plain text view. It is the project the entries table shows for
// the same line: the description the parser gave a reference (such as "8"), otherwise the line's own
// description. The header and lines that are not entries get no project.
export function lineAnnotations(
  text: string,
  db: Database | null,
  entries: readonly { line: number; description: string }[] = [],
): LineAnnotation[] {
  const lines = splitLines(text);
  const header = headerIndex(lines);
  const described = new Map(entries.map((entry) => [entry.line, entry.description]));
  return lines.map((line, index) => {
    const annotation: LineAnnotation = { number: index + 1, project: "" };
    const parsed = classify(line);
    if (!db || index === header || parsed.kind !== "task") return annotation;
    try {
      const project = detectProjectInDb(described.get(index + 1) ?? parsed.description, db);
      annotation.project = project === UNKNOWN_PROJECT ? "" : project;
    } catch (err) {
      annotation.error = err instanceof Error ? err.message : String(err);
    }
    return annotation;
  });
}

export interface MovableEntry {
  line: number; // 1-based
  start: string; // HH:MM, as the parser resolved it
  end: string | null; // null for the open last entry
  duration_minutes: number | null;
  time_expression: string; // the time as written, such as "0900", "+30" or "-10"
  task?: string; // the description without its project, for the notice
}

export type MoveResult = { lines: string[]; index: number; notice: string } | { error: string };

const toMinutes = (clock: string): number => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3, 5));
const toClock = (minutes: number): string => {
  const wrapped = ((minutes % 1440) + 1440) % 1440;
  return `${String(Math.floor(wrapped / 60)).padStart(2, "0")}:${String(wrapped % 60).padStart(2, "0")}`;
};

// Moves the entry on the line at lineIndex one place up (-1) or down (1) among the entries. The entries keep
// their lengths: the two that swap places take each other's slot, so the first one now starts where the pair
// started and the second right after it. Every other entry keeps its time, because the pair as a whole starts
// and ends where it did. The two lines get their start written as HH:MM, and so does the entry after them when its
// time is relative to the previous one (+30), which now has another entry before it. A neighbour that is the open last entry
// has no length, so it cannot move, and nothing moves past it. Lines that are not entries stay where they are.
export function moveEntry(lines: readonly string[], entries: readonly MovableEntry[], lineIndex: number, direction: -1 | 1): MoveResult {
  const ordered = [...entries].sort((a, b) => a.line - b.line);
  const at = ordered.findIndex((entry) => entry.line === lineIndex + 1);
  if (at < 0) return { error: "this line is not an entry that the parser read" };
  const other = at + direction;
  if (other < 0) return { error: "this is the first entry" };
  if (other >= ordered.length) return { error: "this is the last entry" };
  const [upper, lower] = direction === -1 ? [ordered[other], ordered[at]] : [ordered[at], ordered[other]];
  if (lower.duration_minutes === null || upper.duration_minutes === null || lower.end === null) {
    return { error: "the last entry is still open: give it an end (add the next entry) before moving it" };
  }
  const first = classify(lines[lower.line - 1]);
  const second = classify(lines[upper.line - 1]);
  if (first.kind !== "task" || second.kind !== "task") return { error: "the lines are not entries" };

  const slot = toMinutes(upper.start); // where the pair starts
  const movedUp = toClock(slot); // the lower entry now comes first
  const movedDown = toClock(slot + lower.duration_minutes);
  const updated = [...lines];
  updated[upper.line - 1] = buildLine(first.prefix, movedUp, first.description);
  updated[lower.line - 1] = buildLine(second.prefix, movedDown, second.description);
  const following = ordered[Math.max(at, other) + 1];
  if (following && following.time_expression.startsWith("+")) {
    const text = classify(lines[following.line - 1]);
    if (text.kind === "task") updated[following.line - 1] = buildLine(text.prefix, following.start, text.description);
  }
  const moved = direction === -1 ? first : second;
  const newIndex = direction === -1 ? upper.line - 1 : lower.line - 1;
  const movedEntry = direction === -1 ? lower : upper;
  const name = movedEntry.task || moved.description || moved.time;
  return { lines: updated, index: newIndex, notice: `Moved “${name}” ${direction === -1 ? "up" : "down"}: it now starts at ${direction === -1 ? movedUp : movedDown}.` };
}
