import { closeSync, constants, fstatSync, lstatSync, openSync, readdirSync, readSync } from "node:fs";
import { open } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import type { Candidate, History } from "./sources.js";

const readFlags = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;
const sampleSize = 32 * 1024;

// Optional local hook output. Never treat a missing cache as a missing session.
function savedTitle(folder: string | undefined, id: string) {
  if (!folder || !/^[\w-]+$/.test(id)) return;
  try {
    const fd = openSync(join(folder, id), readFlags);
    try {
      const stat = fstatSync(fd);
      if (!stat.isFile() || stat.size > 1024) return;
      const buffer = Buffer.alloc(stat.size);
      const bytes = readSync(fd, buffer);
      return buffer.toString("utf8", 0, bytes).split("\n")[0].trim();
    } finally {
      closeSync(fd);
    }
  } catch { return; }
}

// Inspect the start in order. Never infer the launch directory from the tail.
// Large attachments can push the first working directory past the title sample.
function startingDirectory(fd: number, size: number, sessionId: string, head: Buffer) {
  const limit = Math.min(size, 1024 * 1024);
  const prefix = Buffer.allocUnsafe(limit);
  head.copy(prefix);
  let offset = head.length;
  while (offset < limit) {
    const count = readSync(fd, prefix, offset, limit - offset, offset);
    if (!count) break;
    offset += count;
  }
  for (const line of prefix.toString("utf8", 0, offset).split("\n")) {
    if (!line.includes('"cwd"')) continue;
    let record;
    try { record = JSON.parse(line); } catch { continue; }
    if (record?.sessionId && record.sessionId !== sessionId) continue;
    if (typeof record?.cwd === "string" && isAbsolute(record.cwd)) return record.cwd;
  }
}

// Only inspect bounded metadata near the edges. A prompt is never a fallback title.
function candidate(source: string, sessionId: string, location: string, titles?: string): Candidate {
  const fd = openSync(location, readFlags);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile()) throw new Error("Invalid transcript.");
    const buffer = Buffer.allocUnsafe(sampleSize);
    let directory: string | undefined;
    let custom: string | undefined;
    let generated: string | undefined;
    for (const start of stat.size <= sampleSize ? [0] : [0, stat.size - sampleSize]) {
      const size = readSync(fd, buffer, 0, buffer.length, start);
      const lines = buffer.toString("utf8", 0, size).split("\n");
      if (start) lines.shift(); // A tail sample may start in the middle of a record.
      for (const line of lines) {
        if ((start || directory || !line.includes('"cwd"')) && !line.includes('"customTitle"') && !line.includes('"aiTitle"')) continue;
        let record;
        try { record = JSON.parse(line); } catch { continue; }
        if (record?.sessionId && record.sessionId !== sessionId) continue;
        if (!start && !directory && typeof record?.cwd === "string" && isAbsolute(record.cwd)) directory = record.cwd;
        if (record?.type === "custom-title" && typeof record.customTitle === "string") {
          custom = record.customTitle.trim();
        } else if (record?.type === "ai-title" && typeof record.aiTitle === "string") {
          generated = record.aiTitle.trim();
        }
      }
      if (!start && !directory && stat.size > size) {
        directory = startingDirectory(fd, stat.size, sessionId, buffer.subarray(0, size));
      }
    }
    const title = custom || savedTitle(titles, sessionId) || generated;
    return { source, sessionId, location, directory, activityAt: stat.mtime.toISOString(), ...(title && { title }) };
  } finally {
    closeSync(fd);
  }
}

export function discoverClaude(profile: string, source: string) {
  const root = join(profile, "projects");
  const warnings: string[] = [];
  const sessions = new Map<string, Candidate | null>();
  let titles: string | undefined;
  try {
    const folder = join(profile, "session-titles");
    if (lstatSync(folder).isDirectory()) titles = folder;
  } catch { /* Hook is optional. */ }
  let skipped = 0;
  try {
    if (!lstatSync(root).isDirectory()) throw new Error("Invalid projects directory.");
    for (const project of readdirSync(root, { withFileTypes: true })) {
      if (!project.isDirectory()) continue;
      const folder = join(root, project.name);
      try {
        // Only direct children are sessions. Nested subagent logs belong to their parent.
        for (const file of readdirSync(folder, { withFileTypes: true })) {
          if (!file.isFile() || !file.name.endsWith(".jsonl")) continue;
          const id = file.name.slice(0, -6);
          if (!id) continue;
          if (sessions.has(id)) {
            sessions.set(id, null);
            continue;
          }
          try { sessions.set(id, candidate(source, id, join(folder, file.name), titles)); }
          catch { skipped++; }
        }
      } catch { skipped++; }
    }
  } catch {
    warnings.push("Claude Code projects are unavailable. Check the profile directory and permissions.");
  }
  if (skipped) warnings.push("Some Claude Code projects or transcripts could not be read.");
  const unique = [...sessions.values()].filter(session => session !== null);
  if (unique.length !== sessions.size) warnings.push("Skipped ambiguous Claude Code session IDs in multiple projects.");
  return { sessions: unique, warnings };
}

function visibleText(role: string, text: string): string {
  if (role !== "user") return text;
  const body = text.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, "").trim();
  if (/^<(?:task-notification|system-update|conversation-checkpoint|local-command-[^>]+|bash-std(?:out|err))>/.test(body)) {
    return "";
  }
  if (/^<(?:agent-message|teammate-message)(?:\s|>)/.test(body)) return "";
  if (body.startsWith("<command-")) {
    const name = body.match(/<command-name>(.*?)<\/command-name>/)?.[1];
    const args = body.match(/<command-args>([\s\S]*?)<\/command-args>/)?.[1];
    return name ? [name, args].filter(Boolean).join(" ") : "";
  }
  return body;
}

export async function readClaude(file: string): Promise<History> {
  const messages: History["messages"] = [];
  const warnings: string[] = [];
  const seen = new Set<string>();
  let malformed = 0;
  try {
    await using handle = await open(file, readFlags);
    if (!(await handle.stat()).isFile()) throw new Error("Invalid transcript.");
    for await (const line of handle.readLines()) {
      if (!line.trim()) continue;
      let row;
      try { row = JSON.parse(line); } catch { malformed++; continue; }
      const role = row?.type;
      if ((role !== "user" && role !== "assistant") || row.isMeta || row.isSidechain ||
          row.isCompactSummary || row.message?.model === "<synthetic>" || row.isApiErrorMessage) continue;
      if (role === "user" && (row.toolUseResult || (row.origin?.kind && row.origin.kind !== "human"))) continue;
      const content = row.message?.content;
      const blocks = typeof content === "string" ? [{ type: "text", text: content }] : content;
      if (!Array.isArray(blocks)) continue;
      const text = blocks.filter(b => b?.type === "text" && typeof b.text === "string")
        .map(b => visibleText(role, b.text)).filter(Boolean).join("\n");
      if (!text.trim()) continue;
      if (typeof row.uuid === "string") {
        if (seen.has(row.uuid)) continue;
        seen.add(row.uuid);
      }
      const time = typeof row.timestamp === "string" ? row.timestamp : undefined;
      messages.push({ role, text, ...(time && { time }) });
    }
  } catch {
    warnings.push("Claude Code transcript unavailable or unreadable. Check its location and permissions.");
  }
  if (malformed) warnings.push("Skipped incomplete or invalid Claude Code records. History may have gaps.");
  if (!messages.length && !warnings.length) warnings.push("No readable Claude Code exchanges found.");
  return { messages, warnings };
}
