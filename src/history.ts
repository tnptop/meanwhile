import { existsSync } from "node:fs";
import { readAnchor } from "./anchors.js";
import { readClaude } from "./claude.js";
import { readOpenCode } from "./opencode.js";
import { label, body } from "./terminal.js";
import type { Detail, Evidence } from "./work-index.js";
import type { History } from "./sources.js";

export function printNotes(rows: Detail[]) {
  for (const path of new Set(rows.map(r => r.anchorPath).filter(p => p !== null))) {
    try {
      const note = readAnchor(path);
      console.log(label(`Anchor · ${note.date || "Unknown date"} · ${path}`));
      if (note.objective) console.log(label(`  Note · ${note.objective}`));
      if (note.progress) console.log(label(`  Progress · ${note.progress}`));
      if (note.next) console.log(label(`  Checkpoint · ${note.next}`));
    } catch {
      console.log(label(`Anchor note unavailable · ${path}`));
    }
  }
}

export async function printHistory(row: Evidence, all: boolean, linked: boolean) {
  let history: History;
  if (linked) {
    if (!row.linkedLocation) {
      console.log("    No linked Claude transcript recorded for this session.");
      return;
    }
    console.log(label(`    Linked Claude transcript · ${row.linkedLocation}`));
    history = await readClaude(row.linkedLocation);
  } else if (row.source.startsWith("claude:")) {
    history = await readClaude(row.location);
  } else if (row.source.startsWith("opencode:")) {
    history = await readOpenCode(row.location, row.sessionId);
    if (row.linkedLocation) {
      console.log(existsSync(row.linkedLocation)
        ? "    Linked Claude transcript available with --linked."
        : "    Linked Claude transcript unavailable.");
    }
  } else return;

  for (const warning of history.warnings) console.log(`    ${label(warning)}`);
  const { messages } = history;
  if (!messages.length) {
    if (!history.warnings.length) console.log("    No readable exchanges.");
    return;
  }
  const lastUser = messages.findLastIndex(m => m.role === "user");
  const start = all ? 0 : lastUser < 0 ? messages.length - 1 : lastUser;
  if (start > 0) console.log("    Earlier messages available with --all.");
  for (const m of messages.slice(start)) {
    console.log(`\n${m.role === "user" ? "You" : "Assistant"}${m.time ? " · " + label(m.time) : ""}`);
    console.log(body(m.text));
  }
}
