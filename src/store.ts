import { lstatSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

const applicationId = 0x4d57484c; // MWHL
const schemaVersion = 3;

const schema = `
  CREATE TABLE projects (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL
  ) STRICT;

  CREATE TABLE tasks (
    id INTEGER PRIMARY KEY,
    project_id INTEGER NOT NULL REFERENCES projects(id),
    title TEXT NOT NULL,
    objective TEXT NOT NULL,
    archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
    UNIQUE (project_id, id)
  ) STRICT;

  CREATE TABLE conversations (
    id INTEGER PRIMARY KEY,
    project_id INTEGER NOT NULL REFERENCES projects(id),
    task_id INTEGER,
    title TEXT NOT NULL,
    FOREIGN KEY (project_id, task_id) REFERENCES tasks(project_id, id)
  ) STRICT;

  CREATE TABLE sessions (
    source TEXT NOT NULL,
    session_id TEXT NOT NULL,
    conversation_id INTEGER NOT NULL REFERENCES conversations(id),
    location TEXT NOT NULL,
    title TEXT,
    activity_at TEXT,
    checked_at TEXT NOT NULL,
    PRIMARY KEY (source, session_id)
  ) STRICT;

  PRAGMA user_version = 2;
`;

const evidence = `
  ALTER TABLE sessions ADD COLUMN linked_location TEXT;
  ALTER TABLE sessions ADD COLUMN anchor_path TEXT;
  PRAGMA user_version = ${schemaVersion};
`;

export function transaction<T>(db: DatabaseSync, change: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = change();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    if (db.isTransaction) db.exec("ROLLBACK");
    throw error;
  }
}

function emptyStore(): DatabaseSync {
  const db = new DatabaseSync(":memory:");
  db.exec(`PRAGMA application_id = ${applicationId}`);
  db.exec(schema);
  db.exec(evidence);
  return db;
}

class UnsupportedSchema extends Error {}

function checkStore(db: DatabaseSync, path: string): number {
  if (
    db.prepare("PRAGMA application_id").get()?.application_id !== applicationId ||
    db.prepare("PRAGMA quick_check").get()?.quick_check !== "ok"
  ) {
    throw new Error("Invalid work index.");
  }
  const version = db.prepare("PRAGMA user_version").get()?.user_version;
  if (version === 1 || version === 2 || version === schemaVersion) return version;
  const reason = typeof version === "number" && version > schemaVersion
    ? "uses a newer schema. Update Meanwhile to read it."
    : "has an unsupported schema. Check the workspace directory.";
  throw new UnsupportedSchema(`The index at ${path} ${reason}`);
}

function migrate(db: DatabaseSync, version: number) {
  if (version === 1) db.exec(schema);
  if (version < 3) db.exec(evidence);
}

export function openStore(directory: string, writable: boolean | "preview" = false): DatabaseSync {
  const path = join(directory, "index.sqlite");
  let db: DatabaseSync | undefined;
  try {
    const existing = lstatSync(path, { throwIfNoEntry: false });
    if (!existing) {
      if (writable === "preview") return emptyStore();
      mkdirSync(directory, { recursive: true, mode: 0o700 });
      using fresh = emptyStore();
      writeFileSync(path, fresh.serialize(), { flag: "wx", mode: 0o600 });
    } else if (!existing.isFile()) {
      throw new Error("Expected a regular file.");
    }

    db = new DatabaseSync(path, { readOnly: writable !== true, timeout: 3000 });
    const version = checkStore(db, path);
    if (version < schemaVersion && writable === "preview") {
      // A cancelled preview must leave an older workspace untouched.
      const snapshot = db.serialize();
      db.close();
      db = new DatabaseSync(":memory:");
      db.deserialize(snapshot);
      migrate(db, version);
    } else if (version < schemaVersion) {
      // Keep the caller's connection read-only when a list triggers an upgrade.
      using writer = new DatabaseSync(path, { timeout: 3000 });
      transaction(writer, () => {
        // Another process may have migrated the file while we waited for the lock.
        migrate(writer, checkStore(writer, path));
      });
    }
    return db;
  } catch (cause) {
    db?.close();
    if (cause instanceof UnsupportedSchema) throw cause;
    // Keep arbitrary database contents and internal diagnostics out of the terminal.
    throw new Error(`Cannot open ${path}. Check the directory, permissions and index file.`, { cause });
  }
}
