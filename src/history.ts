import { existsSync } from "node:fs";
import { readClaude } from "./claude.js";
import { readOpenCode } from "./opencode.js";
import type { Evidence } from "./work-index.js";
import type { History } from "./sources.js";

export function latestExchange(messages: History["messages"]) {
  const lastUser = messages.findLastIndex(m => m.role === "user");
  const start = lastUser < 0 ? Math.max(0, messages.length - 1) : lastUser;
  return { messages: start ? messages.slice(start) : messages, hasEarlier: start > 0 };
}

// The OpenCode record and its linked Claude transcript are distinct views.
// Never substitute one for the other if the requested source is missing.
export async function readHistory(row: Evidence, { all = false, linked = false } = {}) {
  let history: History;
  let linkedAvailable: boolean | undefined;
  if (linked) {
    if (!row.linkedLocation) return { kind: "no-link" } as const;
    history = await readClaude(row.linkedLocation);
  } else if (row.source.startsWith("claude:")) {
    history = await readClaude(row.location);
  } else if (row.source.startsWith("opencode:")) {
    history = await readOpenCode(row.location, row.sessionId);
    if (row.linkedLocation) linkedAvailable = existsSync(row.linkedLocation);
  } else return { kind: "unsupported" } as const;

  return {
    kind: "history" as const,
    ...(all ? { messages: history.messages, hasEarlier: false } : latestExchange(history.messages)),
    warnings: history.warnings,
    linkedAvailable,
  };
}
