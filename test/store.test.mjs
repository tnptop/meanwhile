import assert from 'node:assert/strict';
import { mkdtempDisposableSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { openStore, transaction } from '../dist/store.js';

function workspace() {
  return mkdtempDisposableSync(join(tmpdir(), 'meanwhile-store-'));
}

function createM0(directory) {
  const path = join(directory, 'index.sqlite');
  using db = new DatabaseSync(path);
  db.exec('PRAGMA application_id = 0x4d57484c; PRAGMA user_version = 1');
  return path;
}

test('upgrading M0 and opening a fresh index yield the same read-only schema', () => {
  using original = workspace();
  using fresh = workspace();
  createM0(original.path);
  using upgraded = openStore(original.path);
  using created = openStore(fresh.path);
  const schema = 'SELECT name, sql FROM sqlite_schema ORDER BY name';
  assert.deepEqual(upgraded.prepare(schema).all(), created.prepare(schema).all());
  for (const db of [upgraded, created]) {
    assert.equal(db.prepare('PRAGMA user_version').get().user_version, 3);
    assert.equal(db.prepare('PRAGMA application_id').get().application_id, 0x4d57484c);
    assert.throws(() => db.exec("INSERT INTO projects (name) VALUES ('Test')"), /readonly/i);
  }
});

test('a failed migration rolls back earlier tables and leaves the M0 index readable', () => {
  using original = workspace();
  const path = createM0(original.path);
  {
    using db = new DatabaseSync(path);
    // Force the last CREATE TABLE to fail after three successful statements.
    db.exec("CREATE TABLE sessions (note TEXT); INSERT INTO sessions VALUES ('preserve')");
  }
  const before = readFileSync(path);
  assert.throws(() => openStore(original.path), /Cannot open/);
  assert.deepEqual(readFileSync(path), before);
  using db = new DatabaseSync(path, { readOnly: true });
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, 1);
  assert.equal(db.prepare('PRAGMA quick_check').get().quick_check, 'ok');
  assert.equal(db.prepare('SELECT note FROM sessions').get().note, 'preserve');
  assert.equal(db.prepare('SELECT count(*) AS n FROM sqlite_schema').get().n, 1);
});

test('a foreign database with version 1 is unchanged even when opened for writes', () => {
  using other = workspace();
  const path = join(other.path, 'index.sqlite');
  {
    using db = new DatabaseSync(path);
    db.exec('PRAGMA application_id = 42; PRAGMA user_version = 1');
  }
  const before = readFileSync(path);
  assert.throws(() => openStore(other.path, true), /Cannot open/);
  assert.deepEqual(readFileSync(path), before);
});

test('a conversation cannot reference another project’s task, even in a batch', () => {
  using tmp = workspace();
  using db = openStore(tmp.path, true);
  db.exec(`
    INSERT INTO projects VALUES (1, 'First'), (2, 'Second');
    INSERT INTO tasks (project_id, title, objective) VALUES (1, 'Task', 'Goal');
  `);
  assert.throws(() => transaction(db, () => {
    db.exec(`
      INSERT INTO conversations VALUES (1, 2, NULL, 'Unassigned');
      INSERT INTO conversations VALUES (2, 2, 1, 'Mismatch');
    `);
  }), /foreign key/i);
  assert.equal(db.isTransaction, false);
  assert.equal(db.prepare('SELECT count(*) AS n FROM conversations').get().n, 0);
});

test('preview never upgrades a workspace on disk and M1a links survive migration', () => {
  using tmp = workspace();
  const path = createM0(tmp.path);
  {
    using preview = openStore(tmp.path, 'preview');
    assert.equal(preview.prepare('PRAGMA user_version').get().user_version, 3);
  }
  {
    using db = new DatabaseSync(path);
    assert.equal(db.prepare('PRAGMA user_version').get().user_version, 1);
    db.exec(`
      CREATE TABLE sessions (source TEXT, session_id TEXT, conversation_id INTEGER,
        location TEXT, title TEXT, activity_at TEXT, checked_at TEXT);
      INSERT INTO sessions VALUES ('alpha', 'start', 1, 'fixture', NULL, NULL, 'earlier');
      PRAGMA user_version = 2;
    `);
  }
  const before = readFileSync(path);
  {
    using preview = openStore(tmp.path, 'preview');
    assert.equal(preview.prepare('SELECT linked_location FROM sessions').get().linked_location, null);
  }
  assert.deepEqual(readFileSync(path), before);
  using upgraded = openStore(tmp.path);
  const row = upgraded.prepare('SELECT * FROM sessions').get();
  assert.equal(row.session_id, 'start');
  assert.equal(row.anchor_path, null);
  assert.equal(upgraded.prepare('PRAGMA user_version').get().user_version, 3);
});
