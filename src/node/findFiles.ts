// Finds the files of a data folder at any depth, so days can be kept as data/2025/11/20-11.md.
// Names are paths relative to the folder, with "/" on every platform, sorted. Folders that start with
// a dot, links (they could loop), and the import folders `in` and `old` at the top are not entered.
import { readdirSync } from "node:fs";
import { join } from "node:path";

import { SKIPPED_TOP_FOLDERS } from "../core/dayFiles";

const SKIPPED_TOP = new Set(SKIPPED_TOP_FOLDERS);

export function findFiles(root: string, test: (name: string) => boolean): string[] {
  const out: string[] = [];
  const walk = (relative: string): void => {
    for (const entry of readdirSync(join(root, relative), { withFileTypes: true })) {
      const name = relative ? `${relative}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (entry.name.startsWith(".") || (!relative && SKIPPED_TOP.has(entry.name))) continue;
        walk(name);
      } else if (entry.isFile() && test(entry.name)) {
        out.push(name);
      }
    }
  };
  walk("");
  return out.sort();
}

