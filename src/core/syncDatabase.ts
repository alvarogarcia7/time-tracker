// Two-way sync of the project database (projects.yml) between this device and the data repository.
// It follows the rule of the day files (sync.ts) and never loses a project:
//   - one side changed since the last sync: that version is copied to the other side;
//   - both changed and the texts differ: the repository's version becomes the database, and this
//     device's version is saved in the repository as projects.conflict-<device>-<stamp>.yml, so no
//     project is lost; this device keeps its old text in its backups too;
//   - the file is never deleted on either side.
import { fileStamp, sha256Hex } from "./hash";
import { GitHubError } from "./github";
import type { SyncedState } from "./sync";

export const DATABASE_FILE = "projects.yml";

export interface DatabaseLocal {
  read(): Promise<{ text: string } | null>;
  // Replaces the database with text, but only while it still reads as expectedText (null: there is none yet).
  // Returns false when it changed meanwhile.
  write(text: string, expectedText: string | null): Promise<boolean>;
  state(): Promise<SyncedState | undefined>;
  setState(state: SyncedState): Promise<void>;
  // The empty database a new device starts with: nothing worth sending, and nothing to keep.
  isUntouched(text: string): boolean;
}

export interface DatabaseRemote {
  get(name: string): Promise<{ text: string; sha: string }>;
  put(name: string, text: string, sha: string | null, message: string): Promise<{ sha: string }>;
}

export interface DatabaseOutcome {
  action: "none" | "pushed" | "pulled" | "conflict";
  copy?: string; // the conflict copy in the repository
}

export async function syncDatabase(
  local: DatabaseLocal,
  remote: DatabaseRemote,
  options: { device: string; now: Date },
): Promise<DatabaseOutcome> {
  const row = await local.read();
  const known = await local.state();
  let remoteFile: { text: string; sha: string } | null = null;
  try {
    remoteFile = await remote.get(DATABASE_FILE);
  } catch (err) {
    if (!(err instanceof GitHubError) || err.status !== 404) throw err;
  }

  const untouched = !row || local.isUntouched(row.text);
  const hash = row ? await sha256Hex(row.text) : "";

  if (!remoteFile) {
    if (untouched) return { action: "none" };
    const saved = await remote.put(DATABASE_FILE, row!.text, null, "Sync projects.yml from the time-parser app");
    await local.setState({ hash, sha: saved.sha });
    return { action: "pushed" };
  }

  const pull = async (): Promise<boolean> => {
    if (!(await local.write(remoteFile!.text, row ? row.text : null))) {
      throw new Error("the project database changed on this device during the sync; sync again");
    }
    await local.setState({ hash: await sha256Hex(remoteFile!.text), sha: remoteFile!.sha });
    return true;
  };

  if (untouched) {
    await pull();
    return { action: "pulled" };
  }
  if (remoteFile.text === row!.text) {
    await local.setState({ hash, sha: remoteFile.sha });
    return { action: "none" };
  }

  const localChanged = !known || hash !== known.hash;
  const remoteChanged = !known || remoteFile.sha !== known.sha;
  if (!localChanged && !remoteChanged) return { action: "none" };
  if (localChanged && !remoteChanged) {
    const saved = await remote.put(DATABASE_FILE, row!.text, remoteFile.sha, "Sync projects.yml from the time-parser app");
    await local.setState({ hash, sha: saved.sha });
    return { action: "pushed" };
  }
  if (!localChanged) {
    await pull();
    return { action: "pulled" };
  }

  const device = options.device.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "device";
  const copy = `projects.conflict-${device}-${fileStamp(options.now)}.yml`;
  await remote.put(copy, row!.text, null, `Keep this device's projects.yml as ${copy}`);
  await pull();
  return { action: "conflict", copy };
}
