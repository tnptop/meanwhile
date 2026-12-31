import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, mkdtempDisposableSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';

const cli = join(import.meta.dirname, '../dist/cli.js');
const message = (type, content) => JSON.stringify({ type, message: { content } }) + '\n';

function setup(home) {
  const profile = join(home, '.claude');
  const dbFile = join(home, 'opencode.db');
  const index = join(home, '.meanwhile', 'index.sqlite');
  const project = join(profile, 'projects', 'reporting');
  const notes = join(profile, 'task-anchors', 'reporting');
  const lane = join(profile, 'lanes', 'reporting', 'review');
  for (const p of [project, notes, lane]) mkdirSync(p, { recursive: true });
  const files = ['one', 'two', 'extra', 'mapped'].map(id => {
    const file = join(project, id + '.jsonl');
    writeFileSync(file, JSON.stringify({ type: 'custom-title', customTitle: 'Title ' + id }) + '\n' +
      message('user', 'First question ' + id) + message('assistant', 'First answer') +
      message('user', 'Latest question ' + id) + message('assistant', 'Latest answer ' + id));
    return file;
  });
  const anchor = join(notes, 'review.md');
  writeFileSync(anchor, 'STATE 2026-12-20 | PARKED | next: Compare totals\nCheck repeat orders\nowner: hidden\n');
  const log = join(lane, 'log');
  writeFileSync(log, `extra\t${files[2]}\nclosed: 2026-12-19 Previous work\none\t${files[0]}\ntwo\t${files[1]}\nmissing\t/somewhere/unresolved.jsonl\n`);
  using db = new DatabaseSync(dbFile);
  db.exec(`
    CREATE TABLE session_v2(id TEXT, directory TEXT, title TEXT, time_updated INTEGER);
    CREATE TABLE session_message(id TEXT, session_id TEXT, seq INTEGER, type TEXT, data TEXT, time_created INTEGER);
    CREATE TABLE session_part(session_id TEXT, message_id TEXT, ordinal INTEGER, type TEXT, data TEXT);
    CREATE TABLE kv(key TEXT, value TEXT);
    INSERT INTO session_v2 VALUES ('native', '/reporting', 'Review in OpenCode', 1234);
    INSERT INTO session_message VALUES ('q','native',1,'user','{"text":"Native message"}',1234);
    INSERT INTO kv VALUES ('agent:sessions/native','{"claudeSessionID":"mapped"}');
  `);
  function run(args, answers = [], expected = 0) {
    const result = spawnSync(process.execPath, [cli, ...args], {
      cwd: project, env: { HOME: home, MEANWHILE_OPENCODE_DB: dbFile },
      input: answers.join('\n') + '\n', encoding: 'utf8', timeout: 5000,
    });
    assert.equal(result.status, expected, result.stderr + result.stdout);
    return result.stdout + result.stderr;
  }
  return { files, index, log, anchor, dbFile, run };
}

test('choose anchor sessions across a reset, reopen history and refresh by session', () => {
  using tmp = mkdtempDisposableSync(join(tmpdir(), 'meanwhile-lane-'));
  const { run, index, files, anchor, log } = setup(tmp.path);
  const answers = ['both', 'anchors', '1', '1,2', '', 'Store', 'Review', ''];
  const cancelled = run(['import'], [...answers, '']);
  assert.match(cancelled, /No changes saved/);
  assert.match(cancelled, /missing or ambiguous/);
  assert.doesNotMatch(cancelled, /Title extra|Latest answer|hidden/);
  assert.equal(existsSync(index), false);
  const originals = [...files, anchor, log].map(p => readFileSync(p));
  const saved = run(['import'], [...answers, 'yes']);
  assert.match(saved, /Saved · c1/);
  assert.match(run(['show', 't1']), /Check repeat orders.*Compare totals/s);
  const latest = run(['show', 'c1']);
  assert.match(latest, /Latest answer one.*Latest answer two/s);
  assert.doesNotMatch(latest, /First answer|Latest answer extra/);
  assert.match(run(['show', 'c1', '--all']), /First question one/);
  run(['import'], ['claude', 'sessions', '/Title one', '1', '', 'yes']);
  assert.deepEqual([...files, anchor, log].map(p => readFileSync(p)), originals);
  using db = new DatabaseSync(index, { readOnly: true });
  assert.equal(db.prepare('SELECT count(*) n FROM sessions').get().n, 2);
  assert.equal(db.prepare('SELECT count(*) n FROM conversations').get().n, 1);
  assert.doesNotMatch(readFileSync(index).toString(), /First question|Latest answer|Title extra/);
  appendFileSync(files[1], message('user', 'New question') + message('assistant', 'New answer\u001b[31m'));
  renameSync(files[0], files[0] + '.away');
  renameSync(anchor, anchor + '.away');
  const update = run(['show', 'c1']);
  assert.match(update, /unavailable.*New answer/s);
  assert.match(update, /Check repeat orders/);
  assert.doesNotMatch(update, /\u001b/);
});

test('linked transcript appears once, resolves only on confirmation and survives a missing source', () => {
  using tmp = mkdtempDisposableSync(join(tmpdir(), 'meanwhile-linked-'));
  const { run, files, index, dbFile, log } = setup(tmp.path);
  const native = readFileSync(dbFile);
  run(['import'], ['claude', '', '/Title mapped', '1', '', 'Store', '', 'yes']);
  const before = readFileSync(index);
  const answers = ['both', '', '/Review in OpenCode', '1', ''];
  const cancelled = run(['import'], [...answers, 'yes']);
  assert.match(cancelled, /Type replace/);
  assert.doesNotMatch(cancelled, /Title mapped ·/);
  assert.deepEqual(readFileSync(index), before);
  run(['import'], [...answers, 'replace']);
  writeFileSync(log, `mapped\t${files[3]}\n`);
  assert.match(run(['import'], ['both', 'anchors', '1', '1', '', 'yes']), /Refresh · OpenCode/);
  const nativeResult = run(['show', 'c1']);
  assert.match(nativeResult, /Native message/);
  assert.doesNotMatch(nativeResult, /Latest answer mapped/);
  assert.match(run(['show', 'c1', '--linked']), /Latest answer mapped/);
  renameSync(files[3], files[3] + '.away');
  assert.match(run(['show', 'c1']), /unavailable.*Native message/s);
  assert.deepEqual(readFileSync(dbFile), native);
  using db = new DatabaseSync(index, { readOnly: true });
  assert.equal(db.prepare('SELECT count(*) n FROM sessions').get().n, 1);
});

test('direct selection supports separate conversations, an existing task and a context reset', () => {
  using tmp = mkdtempDisposableSync(join(tmpdir(), 'meanwhile-group-'));
  const { run, dbFile } = setup(tmp.path);
  renameSync(dbFile, dbFile + '.away');
  const result = run(['import'], ['both', '', '1,2', '', 'Store', 'Check orders', 'No duplicates', 'yes']);
  assert.match(result, /Saved · c1, c2/);
  assert.match(result, /OpenCode database unavailable/);
  run(['import'], ['claude', '', '3', 'c1', 'yes']);
  run(['import'], ['claude', '', '4', '', 'p1', 't1', 'yes']);
  assert.match(run(['show', 't1']), /No duplicates.*c1.*c2.*c3/s);
});

test('moving a link requires an explicit destination and preserves the old conversation', () => {
  using tmp = mkdtempDisposableSync(join(tmpdir(), 'meanwhile-move-'));
  const { run, index } = setup(tmp.path);
  run(['import'], ['claude', '', '/Title one', '1', '', 'Store', '', 'yes']);
  run(['import'], ['claude', '', '/Title two', '1', '', 'p1', 'Review', 'Check totals', 'yes']);
  const before = readFileSync(index);
  const answers = ['claude', '', '/Title one', '1', 'c2'];
  const cancel = run(['import'], [...answers, 'yes']);
  assert.match(cancel, /Move this session from c1 to c2.*Type move.*Cancelled/s);
  assert.deepEqual(readFileSync(index), before);
  run(['import'], [...answers, 'move']);
  assert.match(run(['show', 'c1']), /No linked sessions/);
  const combined = run(['show', 'c2']);
  assert.match(combined, /Latest answer one/);
  assert.match(combined, /Latest answer two/);
  assert.match(run(['show', 't1']), /Check totals.*Title one/s);
  run(['import'], ['claude', '', '/Title one', '1', 'c1', 'move']);
  assert.match(run(['show', 'c1']), /Latest answer one/);
  assert.doesNotMatch(run(['show', 'c2']), /Latest answer one/);
});

test('two profiles can share native IDs and a repeated import can be abandoned at EOF', () => {
  using tmp = mkdtempDisposableSync(join(tmpdir(), 'meanwhile-profiles-'));
  const { run, index } = setup(tmp.path);
  const selection = ['claude', '', '/Title one', '1', '', 'Store', '', 'yes'];
  run(['import'], selection);
  const before = readFileSync(index);
  assert.match(run(['import'], selection.slice(0, 4)), /Cancelled/);
  assert.deepEqual(readFileSync(index), before);
  const other = join(tmp.path, 'other');
  mkdirSync(other);
  setup(other);
  const result = spawnSync(process.execPath, [cli, 'import'], {
    env: { HOME: tmp.path, CLAUDE_CONFIG_DIR: join(other, '.claude') },
    input: ['claude', '', '/Title one', '1', '', 'p1', '', 'yes'].join('\n') + '\n',
    encoding: 'utf8', timeout: 5000,
  });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Saved · c2/);
  assert.match(run(['show', 'c2']), /other.*one.jsonl/);
});
