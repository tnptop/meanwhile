import assert from 'node:assert/strict';
import { mkdtempDisposableSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { discoverOpenCode, readOpenCode } from '../dist/opencode.js';

function fixture() {
  return mkdtempDisposableSync(join(tmpdir(), 'meanwhile-opencode-'));
}

function createCurrent(path) {
  using db = new DatabaseSync(path);
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE session_v2 (id TEXT, directory TEXT, title TEXT, time_updated INTEGER);
    CREATE TABLE session_message (id TEXT, session_id TEXT, type TEXT, seq INTEGER, time_created INTEGER, data TEXT);
    CREATE TABLE session_part (session_id TEXT, message_id TEXT, ordinal INTEGER, type TEXT, data TEXT);
    CREATE TABLE kv (key TEXT, value BLOB);
    INSERT INTO session_v2 VALUES ('s_1', '/example', 'Test', 2000), ('sx1', '/example', NULL, 1000);
    INSERT INTO kv VALUES ('agent:sessions/s_1', CAST('{"claudeSessionID":"abc-123"}' AS BLOB));
    INSERT INTO session_message VALUES
      ('c', 's_1', 'assistant', 3, 1000, '{"content":[{"type":"text","text":"Inline"}]}'),
      ('b', 's_1', 'assistant', 2, 1000, '{"content":[]}'),
      ('a', 's_1', 'user', 1, 1000, '{"text":"Prompt"}'),
      ('d', 's_1', 'system', 4, 1000, '{"text":"Exclude system"}'),
      ('e', 'sx1', 'user', 1, 1000, '{"text":"Exclude unrelated"}');
    INSERT INTO session_part VALUES
      ('s_1', 'b', 1, 'text', '{"type":"text","text":"Second"}'),
      ('s_1', 'b', 0, 'text', '{"type":"text","text":"First"}'),
      ('s_1', 'b', 2, 'reasoning', '{"type":"reasoning","text":"Exclude reasoning"}'),
      ('s_1', 'b', 3, 'tool', '{"type":"tool","text":"Exclude tool"}');
  `);
}

test('OpenCode v2 resolves exact links, reads only selected exchanges and leaves files untouched', async () => {
  using tmp = fixture();
  const path = join(tmp.path, 'example store.db');
  createCurrent(path);
  const before = readFileSync(path);
  const { sessions, warnings } = discoverOpenCode(path, 'profile');
  assert.deepEqual(warnings, []);
  assert.equal(sessions.length, 2);
  assert.deepEqual(sessions[0], {
    source: 'profile', sessionId: 's_1', location: path, title: 'Test',
    directory: '/example', linkedClaudeId: 'abc-123', activityAt: '1970-01-01T00:00:02.000Z',
  });
  assert.equal(sessions[1].linkedClaudeId, undefined);
  assert.equal(sessions[1].title, undefined);
  const history = await readOpenCode(path, 's_1');
  assert.deepEqual(history.warnings, []);
  assert.deepEqual(history.messages.map(m => [m.role, m.text]), [
    ['user', 'Prompt'], ['assistant', 'First\nSecond'], ['assistant', 'Inline'],
  ]);
  assert.equal(history.messages[0].time, '1970-01-01T00:00:01.000Z');
  assert.deepEqual(readFileSync(path), before);
  assert.deepEqual(readdirSync(tmp.path), ['example store.db']);
});

test('OpenCode reads active WAL data, flags conflicting references and preserves partial history', async () => {
  using tmp = fixture();
  const path = join(tmp.path, 'store.db');
  createCurrent(path);
  using db = new DatabaseSync(path);
  db.exec(`
    INSERT INTO kv VALUES ('other:sessions/s_1', '{"claudeSessionID":"other"}');
    INSERT INTO session_message VALUES ('f','s_1','user',5,1000,'invalid private content');
    INSERT INTO session_message VALUES ('g','s_1','user',6,1000,'{"text":"Later"}');
  `);
  const { sessions, warnings } = discoverOpenCode(path, 'profile');
  assert.equal(sessions[0].linkedClaudeId, undefined);
  assert.match(warnings.join(' '), /conflicting/i);
  const history = await readOpenCode(path, 's_1');
  assert.equal(history.messages.at(-1).text, 'Later');
  assert.match(history.warnings.join(' '), /unreadable/i);
  assert.doesNotMatch(history.warnings.join(' '), /private content/);
  assert.match((await readOpenCode(path, 'gone')).warnings.join(' '), /missing/i);
});

test('legacy OpenCode uses message roles and excludes generated and hidden parts', async () => {
  using tmp = fixture();
  const path = join(tmp.path, 'store.db');
  using db = new DatabaseSync(path);
  db.exec(`
    CREATE TABLE session (id TEXT, directory TEXT, title TEXT, time_updated INTEGER);
    CREATE TABLE message (id TEXT, session_id TEXT, time_created INTEGER, data TEXT);
    CREATE TABLE part (id TEXT, session_id TEXT, message_id TEXT, data TEXT);
    INSERT INTO session VALUES ('s', '/example', 'Review', 1000);
    INSERT INTO message VALUES ('a', 's', 1000, '{"role":"user"}'), ('b', 's', 2000, '{"role":"assistant"}');
    INSERT INTO part VALUES
      ('1', 's', 'a', '{"type":"text","text":"Question"}'),
      ('2', 's', 'a', '{"type":"text","synthetic":true,"text":"System prompt"}'),
      ('3', 's', 'b', '{"type":"text","ignored":true,"text":"Ignore"}'),
      ('4', 's', 'b', '{"type":"text","text":"Reply"}');
  `);
  assert.equal(discoverOpenCode(path, 'legacy').sessions.length, 1);
  const { messages, warnings } = await readOpenCode(path, 's');
  assert.deepEqual(warnings, []);
  assert.deepEqual(messages.map(m => m.text), ['Question', 'Reply']);
});

test('missing and unsupported OpenCode stores produce diagnostics without creating a database', async () => {
  using tmp = fixture();
  const path = join(tmp.path, 'absent.db');
  assert.ok(discoverOpenCode(path, 'absent').warnings.length);
  assert.ok((await readOpenCode(path, 's')).warnings.length);
  assert.deepEqual(readdirSync(tmp.path), []);
  using db = new DatabaseSync(path);
  db.exec('CREATE TABLE other (id TEXT)');
  assert.match(discoverOpenCode(path, 'unknown').warnings.join(' '), /unsupported/);
});
