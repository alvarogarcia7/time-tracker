#!/usr/bin/env node
// A local stand-in for the part of the GitHub REST API that the app's sync uses, backed by a real git
// repository on disk, so a sync can be tried with fake data and no token or network. Each PUT or DELETE
// is a commit in that repository: look at it with `git -C DIR log --stat`.
//
//   node scripts/fake-github.mjs [DIR] [--port 8002] [--token fake-token] [--seed]
//
// In the app: Settings > For testing > GitHub API address = http://127.0.0.1:8002, any owner and
// repository name, and the token. --seed fills an empty repository with made-up days and projects.yml.
// Served: GET /repos/o/r, GET .../git/trees/HEAD?recursive=1, GET/PUT/DELETE .../contents/PATH, GET .../git/blobs/SHA.
import { seed, startFakeGithub } from "./fakeGithub.mjs";

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const at = args.indexOf(name);
  return at >= 0 ? args[at + 1] : fallback;
};
const dir = args.find((arg, at) => !arg.startsWith("--") && !["--port", "--token"].includes(args[at - 1])) ?? "build/fake-github-data";
const token = option("--token", "fake-token");
if (args.includes("--seed") && seed(dir)) console.log(`fake-github: seeded ${dir} with made-up days`);
const { url } = await startFakeGithub({ dir, token, port: Number(option("--port", 8002)) });
console.log(`fake-github: ${url}  repository ${dir}  token ${token}`);
console.log("In the app: Settings > For testing > GitHub API address, any owner and repository, and the token.");
console.log(`Watch what a sync does: git -C ${dir} log --stat`);
