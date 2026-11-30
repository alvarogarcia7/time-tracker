// Which day file the page opens. The file named in the URL (?name=) is kept when it is in the folder;
// otherwise the newest day is opened, by the date in its header (the same header the parser reads).
import { HEADER_RE } from "./header";

export interface DayFileInfo {
  name: string;
  date: string | null; // YYYY-MM-DD from the header, or null when the header is not a valid date
}

// A day file name from a request: relative, "/" separated (data/2025/11/20-11.md), no "." or ".." part,
// no backslash and no empty part.
export function isSafeRelative(name: string): boolean {
  return name !== "" && !name.includes("\\") && name.split("/").every((part) => part !== "" && part !== "." && part !== "..");
}

// The Viewer reads parser output JSON, so a Markdown day file dropped or picked there is not loaded:
// the message says to choose that day from the folder's day list. Null for any other file.
export function markdownPickMessage(name: string): string | null {
  if (!/\.md$/i.test(name)) return null;
  return `${name} is a Markdown day file. The Viewer reads parser output JSON: choose the day from the day list instead.`;
}

// The date the first non-empty line gives, as YYYY-MM-DD, or null. A header without a year uses defaultYear.
export function headerDate(text: string, defaultYear: number): string | null {
  const line = text
    .split(/\r?\n/)
    .map((item) => item.trim())
    .find((item) => item !== "");
  const match = line === undefined ? null : HEADER_RE.exec(line);
  if (!match) return null;
  const year = match[4] ? Number(match[4]) : defaultYear;
  const month = Number(match[3]);
  const day = Number(match[2]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

// Newest day first. A file with no valid date comes last; ties go by name, later names first.
export function newestFirst(files: DayFileInfo[]): DayFileInfo[] {
  return [...files].sort((a, b) => {
    if (a.date !== b.date) {
      if (a.date === null) return 1;
      if (b.date === null) return -1;
      return a.date < b.date ? 1 : -1;
    }
    return a.name < b.name ? 1 : a.name > b.name ? -1 : 0;
  });
}

// The file to open: the preferred one when it is in the folder, else the newest day. Undefined when there are no files.
export function chooseDayFile(files: DayFileInfo[], preferred: string | null): DayFileInfo | undefined {
  return files.find((file) => file.name === preferred) ?? newestFirst(files)[0];
}

// The file named in a page address, or null.
export function fileInUrl(href: string): string | null {
  return new URL(href).searchParams.get("name");
}

// The same address with the file set to name (kept in ?name=, with the hash as it is).
export function urlWithFile(href: string, name: string): string {
  const url = new URL(href);
  url.searchParams.set("name", name);
  return url.toString();
}

// The local date as YYYY-MM-DD, the same form as a file's header date.
export function localDay(date: Date): string {
  return `${String(date.getFullYear()).padStart(4, "0")}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

// The shortcuts of the file picker: the last file (the newest day) and today's file. Either is undefined when
// there is none. Today's file is the newest one dated today.
export function shortcutFiles(files: DayFileInfo[], today: string): { last?: DayFileInfo; today?: DayFileInfo } {
  return {
    last: newestFirst(files)[0],
    today: newestFirst(files.filter((file) => file.date === today))[0],
  };
}

// A day's date (YYYY-MM-DD) with its weekday, such as "Mon 2026-11-23".
export function dayWithWeekday(date: string): string {
  const [year, month, day] = date.split("-").map(Number);
  const weekday = new Date(Date.UTC(year, month - 1, day)).toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" });
  return `${weekday} ${date}`;
}

// Folders at the top of the data folder that hold imports, not days: the import staging folder and the
// archive of accepted imports. Day files are not looked for in them.
export const SKIPPED_TOP_FOLDERS = ["in", "old"];

// Whether a path in the data folder or the data repository is a day file: a .md file at any depth, outside
// the skipped top folders and the folders that start with a dot.
export function isDayPath(path: string): boolean {
  if (!path.endsWith(".md") || !isSafeRelative(path)) return false;
  const parts = path.split("/");
  if (parts.length > 1 && SKIPPED_TOP_FOLDERS.includes(parts[0])) return false;
  return !parts.slice(0, -1).some((part) => part.startsWith("."));
}

// Whether a typed search finds a day file. Text finds it when the name contains the text. A date
// (2026/11, 2026-11, 2026/11 30, 2026-11-30) finds the days of that month, or that day, whatever the file
// is called: by the date in its header when it has one (`date`), else by the date its path or name says
// (2026/11/30.md, 2026-11-30.md, Toggl-30-11.md in a 2026/11 folder).
export function dayMatches(query: string, entry: { name: string; date?: string | null }): boolean {
  const typed = query.trim().toLowerCase();
  if (!typed) return true;
  const name = entry.name.toLowerCase();
  if (name.includes(typed)) return true;
  const asked = /^(\d{4})\s*[/\-._ ]\s*(\d{1,2})(?:\s*[/\-._ ]\s*(\d{1,2}))?$/.exec(typed);
  if (!asked) return false;
  const [year, month, day] = [Number(asked[1]), Number(asked[2]), asked[3] === undefined ? null : Number(asked[3])];
  return datesOf(entry).some((found) => found.year === year && found.month === month && (day === null || found.day === day));
}

function datesOf(entry: { name: string; date?: string | null }): { year: number; month: number; day: number | null }[] {
  const fromHeader = /^(\d{4})-(\d{2})-(\d{2})$/.exec(entry.date ?? "");
  if (fromHeader) return [{ year: Number(fromHeader[1]), month: Number(fromHeader[2]), day: Number(fromHeader[3]) }];
  const name = entry.name;
  const found: { year: number; month: number; day: number | null }[] = [];
  for (const m of name.matchAll(/(\d{4})[-_.](\d{1,2})[-_.](\d{1,2})/g)) found.push({ year: Number(m[1]), month: Number(m[2]), day: Number(m[3]) });
  const folder = /(?:^|\/)(\d{4})\/(\d{1,2})\//.exec(name);
  if (folder) {
    const base = name.slice(name.lastIndexOf("/") + 1);
    const dayMonth = /(\d{1,2})[-_.](\d{1,2})/.exec(base); // dd-mm in the file name
    const dayOnly = /(\d{1,2})/.exec(base);
    const day = dayMonth && Number(dayMonth[2]) === Number(folder[2]) ? Number(dayMonth[1]) : dayOnly ? Number(dayOnly[1]) : null;
    found.push({ year: Number(folder[1]), month: Number(folder[2]), day });
  }
  return found;
}

// The Viewer's day list: the files that parse and the day files that fail, sorted by name, each marked
// when it failed. Errors that are not day files (the project database) are not days, so they are left out.
export function dayListEntries(files: { name: string }[], errors: { name: string }[]): { name: string; failed: boolean }[] {
  const failed = errors.filter((error) => error.name.endsWith(".md")).map((error) => ({ name: error.name, failed: true }));
  const parsed = files.map((file) => ({ name: file.name, failed: false }));
  return [...parsed, ...failed].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}
