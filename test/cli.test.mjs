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
    assert.equal(db.prepare('PRAGMA user_version').get().user_version, 1);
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
  for (const args of [['unknown'], ['list', 'extra']]) {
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
      db.exec(kind === 'newer' ? 'PRAGMA user_version = 2' : 'CREATE TABLE unrelated (id INTEGER)');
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
