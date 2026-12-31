import { lstatSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { configured } from "./catalog.js";
import type { Candidate } from "./sources.js";

function readNote(path: string): string[] {
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.size > 1024 * 1024) throw new Error("Invalid task note.");
  return readFileSync(path, "utf8").split(/\r?\n/);
}

export function readAnchor(path: string) {
  const [state, ...lines] = readNote(path);
  const parsed = /^STATE (\d{4}-\d\d-\d\d) \| (ACTIVE|PARKED) \| next: (.*?)(?: \| step .*)?$/.exec(state);
  if (!parsed) throw new Error("Unavailable task note.");
  const objective = lines.find(line => line.trim() && !/^(owner|heartbeat|pid|worktree|last_session):/.test(line));
  return { date: parsed[1], next: parsed[3], objective: objective?.trim(), path };
}

export function discoverAnchors(profile: string, sessions: Candidate[]) {
  const root = configured(process.env.MEANWHILE_ANCHORS, join(profile, "task-anchors"));
  const lanes = configured(process.env.LANES_ROOT, join(profile, "lanes"));
  const anchors = [];
  const warnings: string[] = [];
  if (!lstatSync(root, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error("No anchor directory found. Try individual sessions.");
  }
  for (const project of readdirSync(root, { withFileTypes: true })) {
    if (!project.isDirectory()) continue;
    const folder = join(root, project.name);
    for (const file of readdirSync(folder, { withFileTypes: true })) {
      if (!file.isFile() || !file.name.endsWith(".md") || file.name === "INDEX.md") continue;
      const name = file.name.slice(0, -3);
      if (!name || name === "." || name === "..") continue;
      try {
        const note = readAnchor(join(folder, file.name));
        const log = join(lanes, project.name, name, "log");
        const links = readNote(log);
        // A closed lane can leave historical links under a reused name.
        const start = links.findLastIndex(line => line.startsWith("closed:")) + 1;
        const group = new Set<Candidate>();
        let unresolved = 0;
        for (const line of links.slice(start)) {
          if (!line.trim()) continue;
          const [id, path] = line.split("\t");
          if (!id || !path) {
            unresolved++;
            continue;
          }
          // Never open a path supplied by a log. Match against discovered files.
          const matches = sessions.filter(s =>
            (s.sessionId === id && s.location === path) ||
            (s.linkedClaudeId === id && s.linkedLocation === path));
          if (matches.length === 1) group.add(matches[0]);
          else unresolved++;
        }
        if (unresolved) warnings.push(`${name} · ${unresolved} missing or ambiguous links skipped.`);
        if (!group.size) {
          warnings.push(`${name} · no confirmed session links in these sources.`);
          continue;
        }
        anchors.push({ ...note, name, project: project.name,
          sessions: [...group].map(s => ({ ...s, anchorPath: note.path })) });
      } catch {
        warnings.push(`${name} · task note or lane log unavailable. Try individual sessions.`);
      }
    }
  }
  return { anchors: anchors.sort((a, b) => b.date.localeCompare(a.date)), warnings };
}
