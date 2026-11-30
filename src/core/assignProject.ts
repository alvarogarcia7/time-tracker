// Assigns a project to the entries whose comma tag is a given word, by writing the exact tag "#a:b:c" in their
// place, so that the project no longer depends on a keyword or on where the project sits in the hierarchy.
// Changes text only; the day files are read and written by the caller.
import { Database, keywordsOf } from "./reports";
import { parseDescription } from "./description";
import { buildLine, classify, splitLines } from "./editorModel";
import { parseDay } from "./parser";

export interface AssignChange {
  line: number; // 1-based
  before: string;
  after: string;
}

export interface AssignPlan {
  text: string;
  changes: AssignChange[];
  problems: string[]; // why nothing should be written, when not empty
}

export function planAssign(text: string, tag: string, project: string, db: Database): AssignPlan {
  if (!db.has(project)) return { text, changes: [], problems: [`${project} is not a project in the database`] };
  const wanted = tag.trim().toLowerCase();
  const changes: AssignChange[] = [];
  const lines = splitLines(text).map((line, index) => {
    const parsed = classify(line);
    if (parsed.kind !== "task") return line;
    const at = parsed.description.lastIndexOf(",");
    if (at === -1 || parsed.description.slice(at + 1).trim().toLowerCase() !== wanted) return line;
    const after = buildLine(parsed.prefix, parsed.time, `${parsed.description.slice(0, at).trimEnd()}, #${project}`);
    changes.push({ line: index + 1, before: line, after });
    return after;
  });
  const next = lines.join("\n");
  const problems: string[] = [];
  const projects = keywordsOf(db);
  for (const change of changes) {
    const description = classify(change.after);
    if (description.kind !== "task") continue;
    const resolved = parseDescription(description.description, projects).project;
    if (resolved !== project) problems.push(`line ${change.line}: it would give ${resolved}, not ${project}`);
  }
  if (changes.length && !problems.length) {
    try {
      parseDay(next, { projects: Object.fromEntries(projects) });
    } catch (err) {
      problems.push(err instanceof Error ? err.message : String(err));
    }
  }
  return { text: next, changes, problems };
}
