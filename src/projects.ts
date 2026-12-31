import { spawnSync } from "node:child_process";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, resolve } from "node:path";
import type { Candidate } from "./sources.js";

const slug = (path: string) => path.replace(/[^a-zA-Z0-9]/g, "-");

// Ask Git about local directories only. Do not inherit any repository override
// from the terminal that launched Meanwhile. Missing checkouts retain their path.
function repositoryRoot(path: string) {
  const result = spawnSync("git", [
    "-C", path, "rev-parse", "--path-format=absolute", "--show-toplevel", "--git-common-dir",
  ], {
    encoding: "utf8", timeout: 1000, stdio: ["ignore", "pipe", "ignore"],
    env: { PATH: process.env.PATH, HOME: homedir(), GIT_OPTIONAL_LOCKS: "0" },
  });
  if (result.status !== 0) return path;
  const [top, common] = result.stdout.split(/\r?\n/);
  if (!top || !common || !isAbsolute(top) || !isAbsolute(common)) return path;
  return basename(common) === ".git" ? dirname(common) : top;
}

// Only use an encoded key to recover a directory when the match is unique.
// "/work/a-b" and "/work/a/b" have the same encoding.
export function projectResolver(sessions: Candidate[], names: Map<string, string>) {
  const directories = new Map<string, string | null>();
  const roots = new Map<string, string>();
  function remember(path: string, root: string) {
    const key = slug(path);
    directories.set(key, directories.has(key) && directories.get(key) !== root ? null : root);
  }
  for (const { directory } of sessions) {
    if (!directory || !isAbsolute(directory) || /[\0\r\n]/.test(directory) || roots.has(directory)) continue;
    const root = repositoryRoot(resolve(directory));
    roots.set(directory, root);
    remember(resolve(directory), root);
    remember(root, root);
  }

  function sessionProject(s: Candidate) {
    const root = s.directory && roots.get(s.directory);
    if (root) return root;
    if (s.source.startsWith("claude:")) {
      const key = basename(dirname(s.location));
      return directories.get(key) ?? key;
    }
    return "Unknown project";
  }

  function laneProject(project: string, group: Candidate[]) {
    const first = group.find(s => s.directory && roots.has(s.directory));
    return first ? sessionProject(first) : directories.get(project) ?? project;
  }

  function repository(key: string) {
    if (key === homedir() || key === slug(homedir())) return "Home";
    if (isAbsolute(key)) return basename(key) || key;
    const prefix = slug(homedir()) + "-";
    return key.startsWith(prefix) ? key.slice(prefix.length) : key;
  }

  function display(key: string) {
    const legacy = directories.get(slug(key)) === key ? names.get(slug(key)) : undefined;
    return names.get(key) ?? legacy ?? repository(key);
  }
  return { repository, display, sessionProject, laneProject };
}
