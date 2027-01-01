import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  existsSync, mkdirSync, mkdtempDisposableSync, mkdtempSync, readFileSync,
  statSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, test } from 'node:test';
import { previewImport } from '../dist/import.js';
import { reporting, unassigned } from './fixtures.mjs';

// Install the actual package once. No test reads the user's workspace.
const temp = mkdtempDisposableSync(join(tmpdir(), 'meanwhile-'));
after(() => temp.remove());
const env = { HOME: temp.path, PATH: process.env.PATH };
const root = join(import.meta.dirname, '..');
execFileSync('npm', [
  'install', '--offline', '--ignore-scripts', '--install-links', '--no-audit', '--no-fund', root,
], { cwd: temp.path, env });

function workspace() {
  const home = mkdtempSync(join(temp.path, 'user-'));
  const dir = join(home, '.meanwhile');
  const file = join(dir, 'index.sqlite');
  function run(name, args = [], extraEnv = {}, cwd = home) {
    const bin = join(temp.path, 'node_modules', '.bin', name);
    const result = spawnSync(bin, args, {
      cwd, env: { ...env, HOME: home, ...extraEnv }, encoding: 'utf8', timeout: 5000,
    });
    if (result.error) throw result.error;
    return result;
  }
  return { home, dir, file, run };
}

const empty = `Meanwhile · พลาง

Work index
No tracked work yet.

Use --help to see available commands.
`;

function expectEmpty(result) {
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, '');
  assert.equal(result.stdout, empty);
}

test('both executable names share the default workspace across directories', () => {
  const { file, run } = workspace();
  expectEmpty(run('meanwhile'));
  {
    using db = new DatabaseSync(file);
    assert.equal(db.prepare('PRAGMA user_version').get().user_version, 3);
    db.exec("CREATE TABLE sentinel (value TEXT); INSERT INTO sentinel VALUES ('keep')");
  }
  const before = readFileSync(file);
  expectEmpty(run('plang', ['list'], {}, temp.path));
  assert.deepEqual(readFileSync(file), before);
  assert.equal(existsSync(join(temp.path, '.meanwhile')), false);
});

test('an absolute override selects an independent private workspace', () => {
  const { dir, home, run } = workspace();
  const other = join(home, 'another workspace');
  const override = { MEANWHILE_HOME: other };
  expectEmpty(run('plang', [], override));
  expectEmpty(run('meanwhile', ['list'], override, temp.path));
  assert.equal(existsSync(dir), false);
  assert.equal(statSync(other).mode & 0o077, 0);
  assert.equal(statSync(join(other, 'index.sqlite')).mode & 0o077, 0);
});

test('help and invalid commands never open storage', () => {
  const { dir, run } = workspace();
  const help = run('meanwhile', ['--help']);
  assert.equal(help.status, 0);
  assert.match(help.stdout, /list/);
  for (const args of [['unknown'], ['list', 'extra'], ['show'], ['archive', 'c1'],
    ['show', 't1', '--all'], ['show', 'c1', '--details', '--details'], ['show', 't0'], ['show', 't1.5'], ['restore', 't1', 't2'], ['import', '--invalid'],
    ['discover', '--all', '--anchors'], ['discover', '--unknown'], ['name-project', 'one']]) {
    const bad = run('plang', args);
    assert.equal(bad.status, 2);
    assert.match(bad.stderr, /usage|--help/i);
    assert.equal(bad.stdout, '');
  }
  assert.equal(existsSync(dir), false);
});

test('invalid workspace paths fail without falling back to the default', () => {
  const { dir, home, run } = workspace();
  const occupied = join(home, 'file');
  writeFileSync(occupied, 'keep');
  for (const value of ['', 'relative', occupied]) {
    const result = run('meanwhile', [], { MEANWHILE_HOME: value });
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.ok(result.stderr.trim());
  }
  assert.equal(existsSync(dir), false);
  assert.equal(readFileSync(occupied, 'utf8'), 'keep');
});

for (const kind of ['empty', 'corrupt', 'unrelated', 'newer']) {
  test(`preserves the original bytes when rejecting the index (${kind})`, () => {
    const { dir, file, run } = workspace();
    mkdirSync(dir);
    if (kind === 'empty' || kind === 'corrupt') {
      writeFileSync(file, kind === 'empty' ? '' : 'private test content');
    } else {
      if (kind === 'newer') expectEmpty(run('meanwhile'));
      using db = new DatabaseSync(file);
      db.exec(kind === 'newer' ? 'PRAGMA user_version = 4' : 'CREATE TABLE unrelated (id INTEGER)');
    }
    const before = readFileSync(file);
    const result = run('plang', [], {}, temp.path);
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, kind === 'newer' ? /newer|upgrade|update/i : /index|workspace/i);
    assert.doesNotMatch(result.stderr, /private test content/);
    assert.deepEqual(readFileSync(file), before);
  });
}

test('installed commands recover, inspect and archive only the selected work', () => {
  const { dir, run } = workspace();
  const { projectId, taskId, conversationIds } = previewImport(dir, reporting).confirm();
  previewImport(dir, unassigned(projectId)).confirm();
  const id = `t${taskId}`;
  const review = `c${conversationIds[1]}`;
  function launch(name, ...args) {
    const result = run(name, args, {}, temp.path);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stderr, '');
    return result.stdout;
  }

  const list = launch('plang', 'list');
  assert.match(list, /Reporting.*Correct repeat orders.*Counting rule.*Export review.*Unassigned.*Open questions/s);
  const detail = launch('meanwhile', 'show', id, '--details');
  assert.match(detail, /Keep stores separate/);
  assert.match(detail, /alpha \/ start.*alpha \/ continued|alpha \/ continued.*alpha \/ start/s);
  assert.match(detail, /beta \/ start/);
  assert.doesNotMatch(detail, /Open questions/);
  const one = launch('plang', 'show', review, '--details');
  assert.match(one, /fixture:\/\/beta\/start/);
  assert.doesNotMatch(one, /Counting rule|alpha/);

  launch('meanwhile', 'archive', id);
  const archived = launch('plang');
  assert.doesNotMatch(archived, /Correct repeat orders|Counting rule|Export review/);
  assert.match(archived, /Open questions/);
  assert.match(launch('plang', 'list', '--archived'), /Correct repeat orders.*\[archived\]/);
  assert.match(launch('meanwhile', 'show', review), /\[archived\]/);
  launch('plang', 'restore', id);
  assert.equal(launch('meanwhile'), list);
  assert.equal(launch('plang', 'show', id, '--details'), detail);
});

test('missing IDs fail clearly and never change other tasks', () => {
  const { dir, run } = workspace();
  previewImport(dir, reporting).confirm();
  const before = run('plang').stdout;
  for (const args of [['show', 'c99'], ['archive', 't99'], ['restore', 't99']]) {
    const result = run('meanwhile', args);
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /99/);
  }
  assert.equal(run('plang').stdout, before);
});

test('installed commands discover notes with no harness or existing workspace', () => {
  const { dir, home, run } = workspace();
  const notes = join(home, 'notes', 'platform');
  mkdirSync(notes, { recursive: true });
  writeFileSync(join(notes, 'change.md'), 'STATE 2026-12-18 | PARKED | next: Confirm\nReview !12\u001b[31m\n');
  const env = { MEANWHILE_ANCHORS: join(home, 'notes') };
  for (const command of ['plang', 'meanwhile']) {
    const result = run(command, ['discover', '!12'], env, temp.path);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /platform.*Parked.*Review !12.*history unavailable/s);
    assert.doesNotMatch(result.stdout, /\u001b|\.md|\.claude/);
  }
  assert.equal(existsSync(dir), false);
});
