import test from "node:test";
import assert from "node:assert/strict";

import {
  deleteConfirmation,
  nextDayAfter,
  matchesFilters,
  buildLine,
  classify,
  headerIndex,
  clockTime,
  insertAfter,
  insertForTyping,
  endChangeNotice,
  noDayFileNotice,
  addEntryLabel,
  PROJECT_PLACEHOLDER,
  savedMessage,
  timeCellText,
  TIME_HEADER_HINT,
  reloadPrompt,
  savedNotice,
  isUnsaved,
  statusLead,
  joinLines,
  timeAfter,
  removeLine,
  setLine,
  setTask,
  splitLines,
  verifyProjectChange,
  withProject,
  withTask,
  insertProject,
  pickerQuery,
  lineAnnotations,
} from "../src/core/editorModel";
import { loadDatabase } from "../src/core/reports";
import { addProjectText } from "../src/core/projectsText";
import { matchingProjects } from "../src/core/mobileEditor";

const DB = loadDatabase("gym:\n  keywords: [gym, workout]\nlost: [lost]\nshared1: [shared]\nshared2: [other]\n");

test("splitLines and joinLines round-trip, including the final newline", () => {
  const text = "#toggl 11/11\n- [ ] 0800 X\n";

  assert.equal(joinLines(splitLines(text)), text);
  assert.deepEqual(splitLines("a\n"), ["a", ""]);
});

test("classify reads bullet, checkbox, time and description", () => {
  assert.deepEqual(classify("- [ ] 8 X"), { kind: "task", prefix: "- [ ] ", time: "8", description: "X" });
  assert.deepEqual(classify("- [x] -1:10 8"), { kind: "task", prefix: "- [x] ", time: "-1:10", description: "8" });
  assert.deepEqual(classify("* 1100 lunch"), { kind: "task", prefix: "* ", time: "1100", description: "lunch" });
  assert.deepEqual(classify("  - [ ] 0900 indented"), { kind: "task", prefix: "  - [ ] ", time: "0900", description: "indented" });
});

test("classify keeps the time alone when there is no description", () => {
  assert.deepEqual(classify("- [ ] 0800"), { kind: "task", prefix: "- [ ] ", time: "0800", description: "" });
});

test("empty placeholders and other lines are not entries", () => {
  assert.equal(classify("- [ ] ").kind, "other");
  assert.equal(classify("").kind, "other");
  assert.equal(classify("#toggl 11/11").kind, "other");
  assert.equal(classify("<ul>").kind, "other");
});

test("buildLine joins prefix, time and description without stray spaces", () => {
  assert.equal(buildLine("- [ ] ", "0800", "X"), "- [ ] 0800 X");
  assert.equal(buildLine("- [ ] ", "0800", ""), "- [ ] 0800");
  assert.equal(buildLine("- [ ] ", "", "X"), "- [ ] X");
});

test("setTask changes only the time or only the description", () => {
  const lines = ["#toggl 11/11", "- [ ] 0859 watch tv"];

  assert.deepEqual(setTask(lines, 1, { time: "0900" }), ["#toggl 11/11", "- [ ] 0900 watch tv"]);
  assert.deepEqual(setTask(lines, 1, { description: "gym" }), ["#toggl 11/11", "- [ ] 0859 gym"]);
  assert.deepEqual(lines, ["#toggl 11/11", "- [ ] 0859 watch tv"]);
});

test("setTask refuses a line that is not an entry", () => {
  assert.throws(() => setTask(["#toggl 11/11"], 0, { time: "0800" }), /not an entry/);
});

test("insertAfter adds an entry with the same bullet and the given time", () => {
  assert.deepEqual(insertAfter(["#toggl 11/11", "* [x] 0800 a"], 1, "0900"), ["#toggl 11/11", "* [x] 0800 a", "* [x] 0900"]);
  assert.deepEqual(insertAfter(["#toggl 11/11"], 0, ""), ["#toggl 11/11", "- [ ] "]);
});

test("the status line does not say Saved while the file has a parse error", () => {
  assert.deepEqual(statusLead(false, false), ["Saved"]);
  assert.deepEqual(statusLead(true, false), ["Unsaved changes"]);
  assert.deepEqual(statusLead(false, true), []);
  assert.deepEqual(statusLead(true, true), ["Unsaved changes"]);
});

test("a typed day-file name that matches no file says so; a typed name that matches one does not", () => {
  assert.equal(noDayFileNotice("11-14", 0), "No day file named 11-14");
  assert.equal(noDayFileNotice("  11-14 ", 0), "No day file named 11-14");
  assert.equal(noDayFileNotice("11-1", 2), null);
  assert.equal(noDayFileNotice("", 0), null);
});

test("reloading with unsaved edits asks one question that names the file whose edits are lost", () => {
  const prompt = reloadPrompt("11-14.md");
  assert.match(prompt, /11-14\.md/);
  assert.match(prompt, /unsaved/);
  assert.equal(reloadPrompt("11-14.md"), prompt);
});

test("the + button that adds an entry after a row says what it does", () => {
  assert.equal(addEntryLabel, "Add entry after");
});

test("a valid row's TIME cell shows its absolute start; a row without one keeps the typed token", () => {
  assert.equal(timeCellText("1130", "11:30"), "11:30");
  assert.equal(timeCellText("-30", "10:30"), "10:30");
  assert.equal(timeCellText("8", "08:00"), "08:00");
  assert.equal(timeCellText("1130", null), "1130");
});

test("the TIME header explains that -30 counts back from the next absolute time", () => {
  assert.match(TIME_HEADER_HINT, /-30 means 30 minutes before the next absolute time/);
});

test("an empty project cell says what to pick", () => {
  assert.equal(PROJECT_PLACEHOLDER, "pick a project");
});

test("deleting or re-timing an entry says when the end of the entry above it changed", () => {
  assert.equal(endChangeNotice(3, "10:00", "10:30"), "Line 3 now ends at 10:30.");
  assert.equal(endChangeNotice(3, "10:00", null), "Line 3 is now open.");
  assert.equal(endChangeNotice(3, null, "10:30"), "Line 3 now ends at 10:30.");
  assert.equal(endChangeNotice(3, "10:00", "10:00"), null);
  assert.equal(endChangeNotice(3, null, null), null);
});

test("insertForTyping leaves a space after the time, so the caret can type straight after it", () => {
  assert.deepEqual(insertForTyping(["#toggl 11/11", "- [ ] 0800 a"], 1, "0900"), ["#toggl 11/11", "- [ ] 0800 a", "- [ ] 0900 "]);
  assert.deepEqual(insertForTyping(["#toggl 11/11", "- [ ] 0800 a"], 1, ""), ["#toggl 11/11", "- [ ] 0800 a", "- [ ] "]);
});

test("after an entry with an end, the new entry starts there", () => {
  const lines = ["#toggl 11/11", "- [ ] 0800 a", "- [ ] 0900 b"];
  const now = new Date(2026, 10, 11, 14, 5);
  assert.equal(timeAfter(lines, 1, { end: "09:00" }, now), "09:00");
});

test("after the last entry, which is open, the new entry starts at the local time now", () => {
  const lines = ["#toggl 11/11", "- [ ] 0800 a", "- [ ] 0900 b", "- [ ] "];
  const now = new Date(2026, 10, 11, 14, 5);
  assert.equal(timeAfter(lines, 2, { end: null }, now), "14:05");
  assert.equal(clockTime(new Date(2026, 0, 1, 9, 7)), "09:07");
  assert.equal(clockTime(new Date(2026, 0, 1, 23, 59)), "23:59");
});

test("when the file does not parse, the local time is used only if no entry follows", () => {
  const now = new Date(2026, 10, 11, 14, 5);
  assert.equal(timeAfter(["#toggl 11/11", "- [ ] 0900 b"], 1, undefined, now), "14:05");
  assert.equal(timeAfter(["#toggl 11/11", "- [ ] 0900 b", "- [ ] 1000 c"], 1, undefined, now), "");
});

test("removeLine removes an entry but not the header", () => {
  assert.deepEqual(removeLine(["#toggl 11/11", "- [ ] 0800 a", "- [ ] 0900 b"], 1), ["#toggl 11/11", "- [ ] 0900 b"]);
  assert.throws(() => removeLine(["#toggl 11/11"], 0), /not an entry/);
});

test("setLine replaces any line, and headerIndex finds the first non-blank line", () => {
  assert.deepEqual(setLine(["", "a"], 1, "b"), ["", "b"]);
  assert.equal(headerIndex(["", "  ", "#toggl 11/11"]), 2);
  assert.equal(headerIndex([""]), -1);
});

test("a # comment line is not an entry for the editor", () => {
  assert.equal(classify("# Date, description, project:b:c").kind, "other");
});

test("withProject adds ', project' at the end when the description does not give the project", () => {
  assert.deepEqual(withProject("watch tv", "gym", DB), { description: "watch tv, gym" });
  assert.deepEqual(withProject("lost wash", "gym", DB), { description: "lost wash, gym" });
  assert.deepEqual(withProject("", "gym", DB), { description: "gym" });
});

test("withProject writes the keyword as the tag, never as a prefix", () => {
  assert.deepEqual(withProject("wash dishes", "lost", DB), { description: "wash dishes, lost" });
  assert.deepEqual(withProject("gym: wash dishes", "lost", DB), { description: "wash dishes, lost" });
});

test("withProject changes only the project: a task keeps its text, whatever form the project was written in", () => {
  assert.deepEqual(withProject("watch tv, gym", "lost", DB), { description: "watch tv, lost" });
  assert.deepEqual(withProject("workout", "lost", DB), { description: "workout, lost" });
  assert.deepEqual(withProject("wash: gym", "lost", DB), { description: "wash, lost" });
});

test("withProject leaves a description unchanged when it already gives the project", () => {
  assert.deepEqual(withProject("workout", "gym", DB), { description: "workout" });
});

test("withProject writes the tag, so a description that names another project is not a clash", () => {
  assert.deepEqual(withProject("shared", "shared2", DB), { description: "shared, other" });
});

test("withTask keeps the project when the task is typed in the box that shows only the task", () => {
  assert.deepEqual(withTask("watch tv, gym", "watch tv", "gym", "read book", DB), { description: "read book, gym" });
  assert.deepEqual(withTask("gym: wash", "wash", "gym", "dry", DB), { description: "gym: dry" });
  assert.deepEqual(withTask("workout", "workout", "gym", "run", DB), { description: "run, gym" });
});

test("withTask takes a task that gives a project of its own as written", () => {
  assert.deepEqual(withTask("watch tv, gym", "watch tv", "gym", "lost wash", DB), { description: "lost wash" });
  assert.deepEqual(withTask("watch tv, gym", "watch tv", "gym", "watch tv, gym", DB), { description: "watch tv, gym" });
});

test("withProject writes a project without keywords by its name", () => {
  const db = loadDatabase("empty: []\n");

  assert.deepEqual(withProject("x", "empty", db), { description: "x, empty" });
});

test("withProject refuses a project that is not in the database", () => {
  assert.match(withProject("x", "nosuch", DB).error ?? "", /not in the project database/);
});

test("matchesFilters: categorized means the project has a category; no project is uncategorized", () => {
  const all = { category: "all", project: "all" } as const;
  assert.equal(matchesFilters("gym", "personal", all), true);
  assert.equal(matchesFilters("lost", null, all), true);
  assert.equal(matchesFilters("unknown", null, all), true);

  const categorized = { category: "categorized", project: "all" } as const;
  assert.equal(matchesFilters("gym", "personal", categorized), true);
  assert.equal(matchesFilters("lost", null, categorized), false);
  assert.equal(matchesFilters("unknown", null, categorized), false);

  const uncategorized = { category: "uncategorized", project: "all" } as const;
  assert.equal(matchesFilters("gym", "personal", uncategorized), false);
  assert.equal(matchesFilters("lost", null, uncategorized), true);
  assert.equal(matchesFilters("unknown", null, uncategorized), true);
});

test("matchesFilters: with and without a project", () => {
  const withProjectOnly = { category: "all", project: "with" } as const;
  const withoutProject = { category: "all", project: "without" } as const;
  assert.equal(matchesFilters("lost", null, withProjectOnly), true);
  assert.equal(matchesFilters("unknown", null, withProjectOnly), false);
  assert.equal(matchesFilters("unknown", null, withoutProject), true);
  assert.equal(matchesFilters("gym", "personal", withoutProject), false);
});

test("matchesFilters combines both filters", () => {
  const both = { category: "categorized", project: "with" } as const;
  assert.equal(matchesFilters("gym", "personal", both), true);
  assert.equal(matchesFilters("lost", null, both), false);
  assert.equal(matchesFilters("unknown", null, both), false);
});

test("withProject replaces the comma tag, including one that matches no project", () => {
  assert.deepEqual(withProject("wash, lost", "gym", DB), { description: "wash, gym" });
  assert.deepEqual(withProject("wash, nothing", "gym", DB), { description: "wash, gym" });
});

// ---- a project whose keywords hold separators -------------------------------------

const TLS_DB = loadDatabase('"client-a:TLS":\n  keywords:\n    - "TLS: product discussion with Sam"\n    - "TLS"\n');

test("withProject writes the first keyword; a colon in a keyword is fine in a tag", () => {
  assert.deepEqual(withProject("standup", "client-a:TLS", TLS_DB), { description: "standup, TLS: product discussion with Sam" });
  assert.deepEqual(withProject("", "client-a:TLS", TLS_DB), { description: "TLS: product discussion with Sam" });
});

test("withProject writes a project whose keywords all hold a comma by its name", () => {
  const db = loadDatabase('"client-a:TLS":\n  keywords: ["TLS, product discussion"]\n');

  assert.deepEqual(withProject("standup", "client-a:TLS", db), { description: "standup, client-a:TLS" });
});

test("withProject refuses a project whose name holds a comma and whose keywords all hold one", () => {
  const db = loadDatabase('"a, b":\n  keywords: ["c, d"]\n');

  assert.match(withProject("standup", "a, b", db).error ?? "", /has no keyword without/);
});

test("verifyProjectChange accepts a change to one line that gives the project", () => {
  const before = ["#toggl 20/11", "- [ ] 0900 standup", "- [ ] 1000 lunch"];
  const after = ["#toggl 20/11", "- [ ] 0900 standup TLS", "- [ ] 1000 lunch"];

  assert.equal(verifyProjectChange(before, after, 1, "client-a:TLS", TLS_DB), null);
});

test("verifyProjectChange refuses a change that touches another line", () => {
  const before = ["#toggl 20/11", "- [ ] 0900 standup", "- [ ] 1000 lunch"];
  const after = ["#toggl 20/11", "- [ ] 0900 standup TLS", "- [ ] 1000 lunch TLS"];

  assert.match(verifyProjectChange(before, after, 1, "client-a:TLS", TLS_DB) ?? "", /also change line 3/);
});

test("verifyProjectChange refuses a line that would not show the chosen project", () => {
  const before = ["#toggl 20/11", "- [ ] 0900 standup", "- [ ] 1000 lunch"];

  assert.match(verifyProjectChange(before, before, 1, "client-a:TLS", TLS_DB) ?? "", /would show unknown, not client-a:TLS/);
});

test("withProject on a child project writes its own keyword, which is a whole tag", () => {
  const db = loadDatabase('"car:maintainance":\n  keywords: ["car:maintainance"]\ncar:\n  keywords: [car]\n');

  assert.deepEqual(withProject("oil change", "car:maintainance", db), { description: "oil change, car:maintainance" });
  assert.deepEqual(withProject("", "car:maintainance", db), { description: "car:maintainance" });
});

test("withProject on a child project without its own keyword writes its name, not the keyword of the project above", () => {
  const db = loadDatabase('"car:maintainance":\n  keywords: []\ncar:\n  keywords: [car]\n');

  assert.deepEqual(withProject("oil change", "car:maintainance", db), { description: "oil change, car:maintainance" });
});

test("a save reports plain 'Saved.' with no folder path", () => {
  assert.equal(savedNotice, "Saved.");
});

test("the file is unsaved as soon as a cell has typed text that is not committed, before the cell loses focus", () => {
  assert.equal(isUnsaved("a", "a", false), false);
  assert.equal(isUnsaved("a", "a", true), true);
  assert.equal(isUnsaved("b", "a", false), true);
});

test("lineAnnotations gives each line its number and the project the entries table shows for it", () => {
  const text = "11/11\n- [ ] 8 workout\nnote line\n- [ ] 9 lost\n- [ ] 10 nothing here\n";
  assert.deepEqual(lineAnnotations(text, DB), [
    { number: 1, project: "" }, // the header
    { number: 2, project: "gym" },
    { number: 3, project: "" }, // not an entry
    { number: 4, project: "lost" },
    { number: 5, project: "" }, // an entry with no project
    { number: 6, project: "" },
  ]);
});

test("lineAnnotations takes a reference's project from the description the parser gave it", () => {
  const text = "11/11\n- [ ] 8 workout\n- [ ] 8\n";
  const entries = [
    { line: 2, description: "workout" },
    { line: 3, description: "workout" },
  ];
  assert.equal(lineAnnotations(text, DB, entries)[2].project, "gym");
  assert.equal(lineAnnotations(text, DB)[2].project, "");
});

test("the delete confirmation names the day file and its JSON, and warns about unsaved changes", () => {
  assert.equal(deleteConfirmation("12-11.md", false), "Delete 12-11.md and 12-11.json (if there is one) from the folder? Both are kept as backups.");
  assert.match(deleteConfirmation("12-11.md", true), /unsaved changes are lost/);
});

test("after a delete the next file in the list is shown, else the previous one, else none", () => {
  assert.equal(nextDayAfter(["11-11.md", "12-11.md", "13-11.md"], "12-11.md"), "13-11.md");
  assert.equal(nextDayAfter(["11-11.md", "12-11.md"], "12-11.md"), "11-11.md");
  assert.equal(nextDayAfter(["12-11.md"], "12-11.md"), null);
});

test("a save of a file that does not parse is not reported as plain Saved", () => {
  assert.deepEqual(savedMessage({ ok: true }), { text: "Saved.", isError: false });
  assert.deepEqual(savedMessage({ ok: false, error: "line 3: invalid time '6am'" }), {
    text: "Saved, but the file does not parse: line 3: invalid time '6am'",
    isError: true,
  });
});

// ---- moving entries ----------------------------------------------------------------

import { moveEntry } from "../src/core/editorModel";
import { parseDay } from "../src/core/parser";

const DAY = ["11/11/2026", "- [ ] 0800 a", "- [ ] 0900 b", "- [ ] 0930 c", "- [ ] 1100 d"];
const entriesOf = (text: string) => parseDay(text, { defaultYear: 2026 }).entries;

test("an entry moves down: the other entry takes the first slot, and each keeps its length", () => {
  const moved = moveEntry(DAY, entriesOf(DAY.join("\n")), 1, 1);

  // a was 08:00-09:00 and b 09:00-09:30: b now comes first and a follows it; c still starts at 09:30
  assert.deepEqual(moved, {
    lines: ["11/11/2026", "- [ ] 08:00 b", "- [ ] 08:30 a", "- [ ] 0930 c", "- [ ] 1100 d"],
    index: 2,
    notice: "Moved “a” down: it now starts at 08:30.",
  });
});

test("moving up gives the same text as moving the entry above it down", () => {
  const entries = entriesOf(DAY.join("\n"));
  const up = moveEntry(DAY, entries, 2, -1);
  const down = moveEntry(DAY, entries, 1, 1);

  assert.ok(!("error" in up) && !("error" in down));
  if ("error" in up || "error" in down) return;
  assert.deepEqual(up.lines, down.lines);
  assert.equal(up.index, 1);
  assert.equal(up.notice, "Moved “b” up: it now starts at 08:00.");
});

test("a moved day still parses, keeps every entry's length and the end of the day, and only the pair changes", () => {
  const before = entriesOf(DAY.join("\n"));
  const minutes = (entries: typeof before) => Object.fromEntries(entries.map((entry) => [entry.description, entry.duration_minutes]));
  for (const [line, direction] of [[2, -1], [2, 1], [1, 1], [3, -1]] as const) {
    const moved = moveEntry(DAY, before, line, direction);
    assert.ok(!("error" in moved), `line ${line} ${direction}`);
    if ("error" in moved) continue;
    const after = entriesOf(moved.lines.join("\n"));

    assert.deepEqual(minutes(after), minutes(before));
    assert.equal(after.length, before.length);
    assert.equal(after[after.length - 1].start, before[before.length - 1].start);
    assert.equal(moved.lines.filter((text, index) => text !== DAY[index]).length, 2);
  }
});

test("the first entry cannot go up, the last cannot go down, and the open last entry stays where it is", () => {
  const entries = entriesOf(DAY.join("\n"));

  assert.deepEqual(moveEntry(DAY, entries, 1, -1), { error: "this is the first entry" });
  assert.deepEqual(moveEntry(DAY, entries, 4, 1), { error: "this is the last entry" });
  assert.match((moveEntry(DAY, entries, 3, 1) as { error: string }).error, /still open/);
  assert.match((moveEntry(DAY, entries, 4, -1) as { error: string }).error, /still open/);
  assert.match((moveEntry(DAY, entries, 0, 1) as { error: string }).error, /not an entry/);
});

test("a line between the two entries stays in place, and a +30 entry after the pair keeps its time", () => {
  const day = ["11/11/2026", "- [ ] 0800 a", "# a note", "- [ ] 0900 b", "- [ ] +30 c", "- [ ] 1100 d"];
  const moved = moveEntry(day, entriesOf(day.join("\n")), 1, 1);

  assert.ok(!("error" in moved));
  if ("error" in moved) return;
  assert.equal(moved.lines[2], "# a note");
  assert.equal(moved.lines[4], "- [ ] 09:30 c");
  const after = entriesOf(moved.lines.join("\n"));
  assert.deepEqual(after.map((entry) => [entry.description, entry.start]), [["b", "08:00"], ["a", "08:30"], ["c", "09:30"], ["d", "11:00"]]);
});

test("a move across midnight wraps the clock", () => {
  const day = ["11/11/2026", "- [ ] 2300 a", "- [ ] 2330 b", "- [ ] 0100 c"];
  const moved = moveEntry(day, entriesOf(day.join("\n")), 1, 1);

  assert.ok(!("error" in moved));
  if ("error" in moved) return;
  // b (90 min) first from 23:00, then a (30 min) from 00:30; c still starts at 01:00
  assert.deepEqual(moved.lines.slice(1, 3), ["- [ ] 23:00 b", "- [ ] 00:30 a"]);
  assert.deepEqual(entriesOf(moved.lines.join("\n")).map((entry) => entry.start), ["23:00", "00:30", "01:00"]);
});

test("the project picker matches the comma tag being typed, or the description before the caret", () => {
  const text = "#toggl 11/11\n- [ ] 0900 watch tv, lo\n- [ ] 1000 workout";
  assert.equal(pickerQuery(text, text.indexOf("lo") + 2), "lo");
  assert.equal(pickerQuery(text, text.indexOf("watch tv") + 8), "watch tv");
  assert.equal(pickerQuery(text, text.indexOf("0900") + 2), null);
  assert.equal(pickerQuery(text, 0), null);
});

test("the project picker's empty query lists every project", () => {
  const names = [...DB.keys()];
  assert.deepEqual(matchingProjects(names, "", names.length).sort(), [...names].sort());
});

test("insertProject sets the project as the comma tag at the caret, as withProject writes it", () => {
  const text = "#toggl 11/11\n- [ ] 0900 watch tv\n- [ ] 1000 workout";
  const at = text.indexOf("watch tv") + "watch tv".length;
  assert.deepEqual(insertProject(text, at, "lost", DB), {
    text: "#toggl 11/11\n- [ ] 0900 watch tv, lost\n- [ ] 1000 workout",
    caret: at + ", lost".length,
  });
});

test("insertProject replaces the text typed after a comma with the project, and keeps the rest of the line", () => {
  const text = "- [ ] 0900 watch tv, lo\n- [ ] 1000 workout";
  const at = text.indexOf("lo") + 2;
  assert.deepEqual(insertProject(text, at, "lost", DB), {
    text: "- [ ] 0900 watch tv, lost\n- [ ] 1000 workout",
    caret: "- [ ] 0900 watch tv, lost".length,
  });
  const other = "- [ ] 0900 watch tv, gym";
  assert.deepEqual(insertProject(other, other.indexOf("gym") + 1, "lost", DB), {
    text: "- [ ] 0900 watch tv, lost",
    caret: "- [ ] 0900 watch tv, lost".length,
  });
});

test("insertProject refuses the caret outside an entry's description", () => {
  assert.match(insertProject("- [ ] 0900 watch tv", 4, "lost", DB).error ?? "", /caret/);
  assert.match(insertProject("# Date, description", 3, "lost", DB).error ?? "", /caret/);
});

test("a project created from the picker is inserted like the others", () => {
  const created = addProjectText("gym:\n  keywords: [gym]\n", "wash car", undefined, "projects.yml");
  const db = loadDatabase(created.text);
  const text = "- [ ] 0900 errands";
  assert.deepEqual(insertProject(text, text.length, "wash car", db), {
    text: "- [ ] 0900 errands, wash car",
    caret: "- [ ] 0900 errands, wash car".length,
  });
});

test("a project without keywords is written in the tag by its name", () => {
  const db = loadDatabase("wash car:\n  keywords:\n");
  assert.deepEqual(withProject("walk", "wash car", db), { description: "walk, wash car" });
});

test("insertProject writes the full project name, not its first keyword", () => {
  const db = loadDatabase("wash car:\n  keywords: [wash, laundry]\n");
  assert.deepEqual(insertProject("- [ ] 0900 errands", 18, "wash car", db), {
    text: "- [ ] 0900 errands, wash car",
    caret: "- [ ] 0900 errands, wash car".length,
  });
});
