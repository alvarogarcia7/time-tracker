// Two-way sync of the day files between this device and the private data repository.
//
// Each file keeps the hash it had at the last sync (local) and the blob sha it had on GitHub (remote).
// A side has changed when it differs from that. Changes are never lost:
//   - one side changed: that version is copied to the other side;
//   - both changed and the texts differ: the remote version becomes the file, and this device's
//     version is saved next to it as <name>.conflict-<device>-<stamp>.md, on both sides.
import { localDay } from "./dayFiles";
import { sha256Hex, fileStamp } from "./hash";
import type { RemoteEntry } from "./github";

export interface SyncedState {
  hash: string;
  sha: string;
}

// The local day files, as the sync needs them.
export interface SyncLocal {
  list(): Promise<{ name: string; hash: string; date?: string | null }[]>;
  read(name: string): Promise<{ text: string }>;
  // Replaces a day file with text, but only while the file still reads as expectedText. The check and the
  // replacement are one step in the store, so an edit made meanwhile is never overwritten. Returns false
  // when the file changed. The previous version is kept by the store.
  write(name: string, text: string, expectedText: string): Promise<boolean>;
  create(name: string, text: string): Promise<void>;
  // Removes a day file (keeping its text as a backup) only while it still reads as expectedText. Returns
  // false when the file changed. Used for a deletion made on GitHub and for a conflict copy whose write failed.
  remove(name: string, expectedText: string): Promise<boolean>;
  synced(): Promise<Map<string, SyncedState>>;
  setSynced(name: string, state: SyncedState): Promise<void>;
  // Drops the sync state of a day that is gone on both sides.
  forget(name: string): Promise<void>;
}

// The data repository, as the sync needs it (see githubRepo in github.ts).
export interface SyncRemote {
  list(): Promise<RemoteEntry[]>;
  get(name: string): Promise<{ text: string; sha: string }>;
  put(name: string, text: string, sha: string | null, message: string): Promise<{ sha: string }>;
  delete(name: string, sha: string, message: string): Promise<void>;
}

export interface SyncOptions {
  device: string;
  now: Date;
  // Only these day files are looked at (the quick sync, see recentDays). Without it, every file is.
  only?: string[];
}

export const RECENT_DAYS = 7;

// The date a day file's name says, as YYYY-MM-DD, or null: 2026-11-30.md, 30-11.md, #toggl-30-11-1355.md,
// each also in a 2026/11/ folder. A day and month with no year take the folder's year, else the year of now
// (the year before, when that would be in the future).
export function dateInName(name: string, now: Date): string | null {
  const real = (year: number, month: number, day: number): string | null => {
    const date = new Date(year, month - 1, day);
    return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day ? localDay(date) : null;
  };
  const base = name.slice(name.lastIndexOf("/") + 1);
  const iso = /(\d{4})[-_.](\d{1,2})[-_.](\d{1,2})/.exec(base);
  if (iso) return real(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  const dm = /(?:^|\D)(\d{1,2})[-_.](\d{1,2})(?!\d)/.exec(base);
  if (!dm) return null;
  const folder = /(?:^|\/)(\d{4})\//.exec(name);
  if (folder) return real(Number(folder[1]), Number(dm[2]), Number(dm[1]));
  const date = real(now.getFullYear(), Number(dm[2]), Number(dm[1]));
  if (date && new Date(date).getTime() > now.getTime() + 86_400_000) return real(now.getFullYear() - 1, Number(dm[2]), Number(dm[1]));
  return date;
}
export const RECENT_FILES = 5;

// The day files the quick sync covers: those dated in the last RECENT_DAYS days, and of those the newest
// RECENT_FILES, so whichever limit gives fewer files wins. A file's date is its header date; a file only
// on GitHub has none yet, so its name (dd-mm.md) is read instead. A file with no date is left to the full sync.
export function recentDays(
  local: { name: string; date?: string | null }[],
  remoteNames: string[],
  now: Date,
): string[] {
  const dates = new Map<string, string>();
  for (const name of remoteNames) {
    const date = dateInName(name, now);
    if (date) dates.set(name, date);
  }
  for (const file of local) if (file.date) dates.set(file.name, file.date);
  const cutoff = localDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() - RECENT_DAYS));
  return [...dates]
    .filter(([, date]) => date >= cutoff)
    .sort((a, b) => (a[1] === b[1] ? (a[0] < b[0] ? 1 : -1) : a[1] < b[1] ? 1 : -1))
    .slice(0, RECENT_FILES)
    .map(([name]) => name);
}

export interface SyncOutcome {
  checked: number;
  pushed: string[];
  pulled: string[];
  conflicts: { name: string; copy: string }[];
  deleted: string[]; // deleted on GitHub, because it was deleted on this device
  removed: string[]; // removed from this device, because it was deleted on GitHub
  errors: { name: string; message: string }[];
}

export type OneSidedPlan = "push" | "pull" | "delete-local" | "delete-remote";

// The plan for a day file that exists on one side only. Without a state from the last sync the file is
// new on that side: it is sent from this device or fetched from GitHub. With one, the other side deleted
// it, and the deletion is carried over, unless the side that still has it changed it since the last sync:
// then that version is kept (sent, or fetched), so an edit is never lost.
export function planOneSided(only: "local" | "remote", known: SyncedState | undefined, changed: boolean): OneSidedPlan {
  if (!known || changed) return only === "local" ? "push" : "pull";
  return only === "local" ? "delete-local" : "delete-remote";
}

// The name of the copy that keeps this device's version of a conflicting file.
export function conflictName(name: string, device: string, now: Date, taken: (name: string) => boolean): string {
  const base = name.replace(/\.md$/, "");
  const safeDevice = device.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "device";
  const stamp = fileStamp(now);
  let candidate = `${base}.conflict-${safeDevice}-${stamp}.md`;
  for (let n = 2; taken(candidate); n += 1) candidate = `${base}.conflict-${safeDevice}-${stamp}-${n}.md`;
  return candidate;
}

export async function syncDays(local: SyncLocal, remote: SyncRemote, options: SyncOptions): Promise<SyncOutcome> {
  const outcome: SyncOutcome = { checked: 0, pushed: [], pulled: [], conflicts: [], deleted: [], removed: [], errors: [] };
  const localFiles = new Map((await local.list()).map((file) => [file.name, file]));
  const remoteFiles = new Map((await remote.list()).map((file) => [file.name, file]));
  const state = await local.synced();
  const only = options.only ? new Set(options.only) : null;
  const names = [...new Set([...localFiles.keys(), ...remoteFiles.keys()])].filter((name) => !only || only.has(name)).sort();
  const commit = (name: string) => `Sync ${name} from ${options.device}`;

  // A file gone from both sides needs no state; a file of the same name made later must not match it.
  for (const name of state.keys()) {
    if (!localFiles.has(name) && !remoteFiles.has(name)) await local.forget(name);
  }

  for (const name of names) {
    outcome.checked += 1;
    try {
      await syncOne(name);
    } catch (err) {
      outcome.errors.push({ name, message: err instanceof Error ? err.message : String(err) });
    }
  }
  return outcome;

  async function syncOne(name: string): Promise<void> {
    const mine = localFiles.get(name);
    const theirs = remoteFiles.get(name);
    const known = state.get(name);

    if (mine && !theirs) {
      if (planOneSided("local", known, mine.hash !== known?.hash) === "delete-local") {
        const { text } = await local.read(name);
        if (!(await local.remove(name, text))) throw new Error(`${name} changed during the sync; the next sync will pick it up`);
        await local.forget(name);
        outcome.removed.push(name);
        return;
      }
      const { text } = await local.read(name);
      const pushed = await remote.put(name, text, null, commit(name));
      await local.setSynced(name, { hash: await sha256Hex(text), sha: pushed.sha });
      outcome.pushed.push(name);
      return;
    }
    if (!mine && theirs) {
      if (planOneSided("remote", known, theirs.sha !== known?.sha) === "delete-remote") {
        await remote.delete(name, theirs.sha, `Delete ${name} from ${options.device}`);
        await local.forget(name);
        outcome.deleted.push(name);
        return;
      }
      const file = await remote.get(name);
      await local.create(name, file.text);
      await local.setSynced(name, { hash: await sha256Hex(file.text), sha: file.sha });
      outcome.pulled.push(name);
      return;
    }
    if (!mine || !theirs) return;

    const localChanged = !known || mine.hash !== known.hash;
    const remoteChanged = !known || theirs.sha !== known.sha;
    if (!localChanged && !remoteChanged) return;

    if (localChanged && !remoteChanged) {
      const { text } = await local.read(name);
      const pushed = await remote.put(name, text, theirs.sha, commit(name));
      await local.setSynced(name, { hash: await sha256Hex(text), sha: pushed.sha });
      outcome.pushed.push(name);
      return;
    }

    // The remote changed. Read the file on this device again after the download: an edit saved during
    // the sync counts as a change on this side too.
    const file = await remote.get(name);
    const remoteHash = await sha256Hex(file.text);
    const current = (await local.read(name)).text;
    const currentHash = await sha256Hex(current);
    if (remoteHash === currentHash) {
      await local.setSynced(name, { hash: currentHash, sha: file.sha });
      return;
    }
    const changedHere = localChanged || currentHash !== mine.hash;
    if (!changedHere && (await local.write(name, file.text, current))) {
      await local.setSynced(name, { hash: remoteHash, sha: file.sha });
      outcome.pulled.push(name);
      return;
    }

    // Both sides changed: keep the remote version as the file and this device's newest version as a copy.
    const latest = (await local.read(name)).text;
    const copy = conflictName(name, options.device, options.now, (candidate) => localFiles.has(candidate) || remoteFiles.has(candidate));
    await local.create(copy, latest);
    // The copy is only kept when the file was replaced. If the write fails, the copy is removed again,
    // so no stray copy is left to be pushed by the next sync.
    let written: boolean;
    try {
      written = await local.write(name, file.text, latest);
    } catch (err) {
      await local.remove(copy, latest);
      throw err;
    }
    if (!written) {
      await local.remove(copy, latest);
      throw new Error("the file changed again during the sync; the next sync will pick it up");
    }
    await local.setSynced(name, { hash: remoteHash, sha: file.sha });
    const copied = await remote.put(copy, latest, null, commit(copy));
    await local.setSynced(copy, { hash: await sha256Hex(latest), sha: copied.sha });
    localFiles.set(copy, { name: copy, hash: await sha256Hex(latest) });
    remoteFiles.set(copy, { name: copy, sha: copied.sha });
    outcome.conflicts.push({ name, copy });
  }
}
