import { homedir } from "node:os";
import { isAbsolute, join, normalize } from "node:path";
import { discoverClaude } from "./claude.js";
import { discoverOpenCode } from "./opencode.js";
import type { Candidate } from "./sources.js";

export function configured(value: string | undefined, fallback: string): string {
  const path = value ?? fallback;
  if (!isAbsolute(path)) throw new Error("Use absolute paths for local sources.");
  return normalize(path).replace(/\/$/, "") || "/";
}

export function catalog(scope: "claude" | "opencode" | "both") {
  const home = homedir();
  const claude = configured(process.env.CLAUDE_CONFIG_DIR, join(home, ".claude"));
  const db = configured(process.env.MEANWHILE_OPENCODE_DB,
    join(process.env.XDG_DATA_HOME || join(home, ".local", "share"), "opencode", "opencode.db"));
  const cc = scope === "opencode" ? { sessions: [], warnings: [] } : discoverClaude(claude, `claude:${claude}`);
  const oc = scope === "claude" ? { sessions: [], warnings: [] } : discoverOpenCode(db, `opencode:${db}`);
  const warnings = [...cc.warnings, ...oc.warnings];
  const files = new Map(cc.sessions.map(item => [item.sessionId, item]));
  const mapped = new Set<string>();
  const sessions: Candidate[] = [];

  for (const session of oc.sessions) {
    const id = session.linkedClaudeId;
    if (id && scope === "both") {
      mapped.add(id);
      session.linkedLocation = files.get(id)?.location;
    }
    sessions.push(session);
  }
  for (const session of cc.sessions) {
    if (!mapped.has(session.sessionId)) sessions.push(session);
  }
  sessions.sort((a, b) => (b.activityAt ?? "").localeCompare(a.activityAt ?? ""));
  return { sessions, warnings, claude, db };
}

export function harness(source: string): string {
  if (source.startsWith("claude:")) return "Claude Code";
  if (source.startsWith("opencode:")) return "OpenCode";
  return source;
}
