import { lstatSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

const applicationId = 0x4d57484c; // MWHL
const schemaVersion = 1;

function createStore(path: string): void {
  // Build the first page in memory. Exclusive creation protects an existing file.
  using db = new DatabaseSync(":memory:");
  db.exec(`PRAGMA application_id = ${applicationId}; PRAGMA user_version = ${schemaVersion};`);
  writeFileSync(path, db.serialize(), { flag: "wx", mode: 0o600 });
}

export function ensureStore(directory: string): void {
  const path = join(directory, "index.sqlite");
  let version: unknown;
  try {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    const existing = lstatSync(path, { throwIfNoEntry: false });
    if (!existing) {
      createStore(path);
    } else if (!existing.isFile()) {
      throw new Error("Expected a regular file.");
    }

    using db = new DatabaseSync(path, { readOnly: true });
    if (
      db.prepare("PRAGMA application_id").get()?.application_id !== applicationId ||
      db.prepare("PRAGMA quick_check").get()?.quick_check !== "ok"
    ) {
      throw new Error("Invalid work index.");
    }
    version = db.prepare("PRAGMA user_version").get()?.user_version;
  } catch (cause) {
    // Keep arbitrary database contents and internal diagnostics out of the terminal.
    throw new Error(`Cannot open ${path}. Check the directory, permissions and index file.`, { cause });
  }

  if (version !== schemaVersion) {
    const reason = typeof version === "number" && version > schemaVersion
      ? "uses a newer schema. Update Meanwhile to read it."
      : "has an unsupported schema. Check the workspace directory.";
    throw new Error(`The index at ${path} ${reason}`);
  }
}
