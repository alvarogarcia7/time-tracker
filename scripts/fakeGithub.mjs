// The server of scripts/fake-github.mjs (see there), as a module, so the tests can start it too.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, join } from "node:path";

const git = (dir, args, input) =>
  execFileSync("git", ["-c", "user.name=fake-github", "-c", "user.email=fake-github@localhost.invalid", ...args], {
    cwd: dir,
    encoding: "utf8",
    input,
    stdio: ["pipe", "pipe", "pipe"],
  });

function ensureRepo(dir) {
  mkdirSync(dir, { recursive: true });
  if (!existsSync(join(dir, ".git"))) git(dir, ["init", "-q", "-b", "main"]);
}

const hasCommits = (dir) => {
  try {
    git(dir, ["rev-parse", "-q", "--verify", "HEAD"]);
    return true;
  } catch {
    return false;
  }
};

const blobSha = (dir, text) => git(dir, ["hash-object", "--stdin"], text).trim();
const treeShaOf = (dir, path) => {
  try {
    const line = git(dir, ["ls-tree", "-r", "HEAD", "--", path]).trim();
    return line ? line.split(/\s+/)[2] : null;
  } catch {
    return null;
  }
};

// Made-up days and projects, the layout of a real data repository (days in year/month folders).
export function seed(dir, now = new Date()) {
  ensureRepo(dir);
  if (hasCommits(dir)) return false;
  const pad = (n) => String(n).padStart(2, "0");
  writeFileSync(join(dir, "projects.yml"), "gym:\n  category: personal\n  keywords: [gym]\nacme:\n  category: professional\n  keywords: [acme, standup]\n");
  for (let back = 0; back < 10; back += 1) {
    const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() - back);
    const folder = join(dir, String(day.getFullYear()), pad(day.getMonth() + 1));
    mkdirSync(folder, { recursive: true });
    const header = `${pad(day.getDate())}/${pad(day.getMonth() + 1)}/${day.getFullYear()}`;
    writeFileSync(join(folder, `${day.getFullYear()}-${pad(day.getMonth() + 1)}-${pad(day.getDate())}.md`), `${header}\n- [ ] 0900 standup, acme\n- [ ] 1000 gym\n- [ ] \n`);
  }
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-q", "-m", "Fake data"]);
  return true;
}

// Starts the server. Resolves to { server, port, url, close }.
export function startFakeGithub({ dir, token = "fake-token", port = 0, host = "127.0.0.1" }) {
  ensureRepo(dir);
  const cors = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "Authorization, Content-Type, Accept, X-GitHub-Api-Version",
    "Access-Control-Allow-Methods": "GET, PUT, DELETE, OPTIONS",
  };
  const send = (response, status, body) => {
    response.writeHead(status, { ...cors, "Content-Type": "application/json" });
    response.end(JSON.stringify(body));
  };
  const safe = (path) => path.split("/").every((part) => part && part !== "." && part !== ".." && part !== ".git");

  const handle = (method, path, body, response) => {
    const root = path.match(/^\/repos\/([^/]+)\/([^/]+)(\/.*)?$/);
    if (!root) return send(response, 404, { message: "Not Found" });
    const rest = root[3] ?? "";
    if (rest === "") return send(response, 200, { name: root[2] });

    if (method === "GET" && rest === "/git/trees/HEAD") {
      if (!hasCommits(dir)) return send(response, 409, { message: "Git Repository is empty." });
      const tree = git(dir, ["ls-tree", "-r", "-z", "HEAD"])
        .split("\0")
        .filter(Boolean)
        .map((line) => {
          const [info, name] = line.split("\t");
          const [, type, sha] = info.split(" ");
          return { path: name, type: type === "blob" ? "blob" : type, sha };
        });
      return send(response, 200, { truncated: false, tree });
    }
    const blob = rest.match(/^\/git\/blobs\/([0-9a-f]{40})$/);
    if (method === "GET" && blob) {
      try {
        const data = execFileSync("git", ["cat-file", "blob", blob[1]], { cwd: dir });
        return send(response, 200, { sha: blob[1], size: data.length, encoding: "base64", content: data.toString("base64") });
      } catch {
        return send(response, 404, { message: "Not Found" });
      }
    }
    const file = rest.match(/^\/contents\/(.+)$/);
    if (!file) return send(response, 404, { message: "Not Found" });
    const name = decodeURIComponent(file[1]);
    if (!safe(name)) return send(response, 404, { message: "Not Found" });
    const full = join(dir, name);
    const current = hasCommits(dir) ? treeShaOf(dir, name) : null;

    if (method === "GET") {
      if (!current) return send(response, 404, { message: "Not Found" });
      const data = readFileSync(full);
      return send(response, 200, { type: "file", name: name.split("/").pop(), path: name, sha: current, size: data.length, encoding: "base64", content: data.toString("base64") });
    }
    if (method === "PUT") {
      if (current && body.sha === undefined) return send(response, 422, { message: "sha wasn't supplied" });
      if (!current && body.sha !== undefined) return send(response, 422, { message: "sha was supplied for a new file" });
      if (current && body.sha !== current) return send(response, 409, { message: `${name} does not match ${body.sha}` });
      mkdirSync(dirname(full), { recursive: true });
      const data = Buffer.from(String(body.content ?? ""), "base64");
      writeFileSync(full, data);
      git(dir, ["add", "--", name]);
      git(dir, ["commit", "-q", "-m", String(body.message || `Update ${name}`)]);
      return send(response, current ? 200 : 201, { content: { name: name.split("/").pop(), path: name, sha: blobSha(dir, data.toString("utf8")) }, commit: { sha: git(dir, ["rev-parse", "HEAD"]).trim() } });
    }
    if (method === "DELETE") {
      if (!current) return send(response, 404, { message: "Not Found" });
      if (body.sha !== current) return send(response, 409, { message: `${name} does not match ${body.sha}` });
      rmSync(full);
      git(dir, ["add", "-A", "--", name]);
      git(dir, ["commit", "-q", "-m", String(body.message || `Delete ${name}`)]);
      return send(response, 200, { content: null, commit: { sha: git(dir, ["rev-parse", "HEAD"]).trim() } });
    }
    return send(response, 405, { message: "Method Not Allowed" });
  };

  const server = createServer((request, response) => {
    const chunks = [];
    request.on("data", (chunk) => chunks.push(chunk));
    request.on("end", () => {
      try {
        if (request.method === "OPTIONS") {
          response.writeHead(204, cors);
          return response.end();
        }
        if (request.headers.authorization !== `Bearer ${token}`) return send(response, 401, { message: "Bad credentials" });
        const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {};
        handle(request.method ?? "GET", new URL(request.url ?? "/", "http://localhost").pathname, body, response);
      } catch (err) {
        send(response, 500, { message: String(err?.stderr || err?.message || err) });
      }
    });
  });
  return new Promise((resolve) => {
    server.listen(port, host, () => {
      const actual = server.address().port;
      resolve({ server, port: actual, url: `http://${host}:${actual}`, close: () => new Promise((done) => server.close(done)) });
    });
  });
}
