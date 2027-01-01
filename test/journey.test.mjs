import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, mkdtempDisposableSync, readFileSync, renameSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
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
  function run(args, answers = [], expected = 0, zone = "Asia/Bangkok") {
    const result = spawnSync(process.execPath, [cli, ...args], {
      cwd: project, env: { HOME: home, MEANWHILE_OPENCODE_DB: dbFile, TZ: zone },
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
  const cancelled = run(['import', '--manual'], [...answers, '']);
  assert.match(cancelled, /No changes saved/);
  assert.match(cancelled, /missing or ambiguous/);
  assert.doesNotMatch(cancelled, /Title extra|Latest answer|hidden/);
  assert.equal(existsSync(index), false);
  const originals = [...files, anchor, log].map(p => readFileSync(p));
  const saved = run(['import', '--manual'], [...answers, 'yes']);
  assert.match(saved, /Saved · c1/);
  assert.match(run(['show', 't1']), /Check repeat orders.*Compare totals/s);
  const latest = run(['show', 'c1']);
  assert.match(latest, /Latest answer one.*Latest answer two/s);
  assert.doesNotMatch(latest, /First answer|Latest answer extra/);
  assert.match(run(['show', 'c1', '--all']), /First question one/);
  run(['import', '--manual'], ['claude', 'sessions', '/Title one', '1', '', 'yes']);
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
  run(['import', '--manual'], ['claude', '', '/Title mapped', '1', '', 'Store', '', 'yes']);
  const before = readFileSync(index);
  const answers = ['both', '', '/Review in OpenCode', '1', ''];
  const cancelled = run(['import', '--manual'], [...answers, 'yes']);
  assert.match(cancelled, /Type replace/);
  assert.doesNotMatch(cancelled, /Title mapped ·/);
  assert.deepEqual(readFileSync(index), before);
  run(['import', '--manual'], [...answers, 'replace']);
  writeFileSync(log, `mapped\t${files[3]}\n`);
  assert.match(run(['import', '--manual'], ['both', 'anchors', '1', '1', '', 'yes']), /Refresh · OpenCode/);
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
  const result = run(['import', '--manual'], ['both', '', '1,2', '', 'Store', 'Check orders', 'No duplicates', 'yes']);
  assert.match(result, /Saved · c1, c2/);
  assert.match(result, /OpenCode database unavailable/);
  run(['import', '--manual'], ['claude', '', '3', 'c1', 'yes']);
  run(['import', '--manual'], ['claude', '', '4', '', 'p1', 't1', 'yes']);
  assert.match(run(['show', 't1']), /No duplicates.*c1.*c2.*c3/s);
});

test('moving a link requires an explicit destination and preserves the old conversation', () => {
  using tmp = mkdtempDisposableSync(join(tmpdir(), 'meanwhile-move-'));
  const { run, index } = setup(tmp.path);
  run(['import', '--manual'], ['claude', '', '/Title one', '1', '', 'Store', '', 'yes']);
  run(['import', '--manual'], ['claude', '', '/Title two', '1', '', 'p1', 'Review', 'Check totals', 'yes']);
  const before = readFileSync(index);
  const answers = ['claude', '', '/Title one', '1', 'c2'];
  const cancel = run(['import', '--manual'], [...answers, 'yes']);
  assert.match(cancel, /Move this session from c1 to c2.*Type move.*Cancelled/s);
  assert.deepEqual(readFileSync(index), before);
  run(['import', '--manual'], [...answers, 'move']);
  assert.match(run(['show', 'c1']), /No linked sessions/);
  const combined = run(['show', 'c2']);
  assert.match(combined, /Latest answer one/);
  assert.match(combined, /Latest answer two/);
  assert.match(run(['show', 't1', '--details']), /Check totals.*Title one/s);
  run(['import', '--manual'], ['claude', '', '/Title one', '1', 'c1', 'move']);
  assert.match(run(['show', 'c1']), /Latest answer one/);
  assert.doesNotMatch(run(['show', 'c2']), /Latest answer one/);
});

test('two profiles can share native IDs and a repeated import can be abandoned at EOF', () => {
  using tmp = mkdtempDisposableSync(join(tmpdir(), 'meanwhile-profiles-'));
  const { run, index } = setup(tmp.path);
  const selection = ['claude', '', '/Title one', '1', '', 'Store', '', 'yes'];
  run(['import', '--manual'], selection);
  const before = readFileSync(index);
  assert.match(run(['import', '--manual'], selection.slice(0, 4)), /Cancelled/);
  assert.deepEqual(readFileSync(index), before);
  const other = join(tmp.path, 'other');
  mkdirSync(other);
  setup(other);
  const result = spawnSync(process.execPath, [cli, 'import', '--manual'], {
    env: { HOME: tmp.path, CLAUDE_CONFIG_DIR: join(other, '.claude') },
    input: ['claude', '', '/Title one', '1', '', 'p1', '', 'yes'].join('\n') + '\n',
    encoding: 'utf8', timeout: 5000,
  });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Saved · c2/);
  assert.match(run(['show', 'c2', '--details']), /other.*one.jsonl/);
});

test('discover keeps parked work beside a new review when the terminal is reused', () => {
  using tmp = mkdtempDisposableSync(join(tmpdir(), 'meanwhile-discover-'));
  const { run, index, anchor, log, files } = setup(tmp.path);
  const current = join(anchor, '..', 'new-review.md');
  writeFileSync(current, 'STATE 2026-12-21 | ACTIVE | next: Read comments\nReview !82\n');
  writeFileSync(files[1], JSON.stringify({ type: 'custom-title', customTitle: 'Review !81' }));
  const paths = [current, anchor, log, ...files];
  const before = paths.map(p => readFileSync(p));
  const view = run(['discover']);
  assert.match(view, /reporting.*Review !82.*history unavailable.*Parked.*Review !81.*partial history/s);
  assert.doesNotMatch(view, /Latest answer|hidden|\.jsonl|\.md|missing or ambiguous|running/i);
  assert.equal(existsSync(index), false);
  assert.deepEqual(paths.map(p => readFileSync(p)), before);
});

test('discovery searches all linked titles, note text and repository names without printing message bodies', () => {
  using tmp = mkdtempDisposableSync(join(tmpdir(), 'meanwhile-search-'));
  const { run, files } = setup(tmp.path);
  const repo = '/work/old-shop-v2';
  const key = '-work-old-shop-v2';
  renameSync(join(tmp.path, '.claude/task-anchors/reporting'), join(tmp.path, '.claude/task-anchors', key));
  renameSync(join(tmp.path, '.claude/lanes/reporting'), join(tmp.path, '.claude/lanes', key));
  appendFileSync(files[0], JSON.stringify({ type: 'custom-title', customTitle: 'SHOP-83 · review !5' }) + '\n');
  appendFileSync(files[0], JSON.stringify({ type: 'user', cwd: repo, message: { content: 'Private review text' } }));
  const view = run(['discover', 'shop-83']);
  assert.match(view, /\nold-shop-v2\n.*SHOP-83 · review !5/s);
  assert.doesNotMatch(view, /Private review text|Latest answer|missing or ambiguous|\.jsonl/);
  assert.match(run(['discover', 'OLD-shop-V2']), /Title two/);
  assert.match(run(['discover', 'repeat orders']), /Check repeat orders/);
  assert.match(run(['discover', 'Title two', '--details']), /Compare totals.*SHOP-83.*Title two/s);
  assert.match(run(['discover', 'Private review text']), /No matches/);
});

test('discover offers other sessions once and keeps closed lane history out of suggestions', () => {
  using tmp = mkdtempDisposableSync(join(tmpdir(), 'meanwhile-other-'));
  const { run, index, anchor, log, files } = setup(tmp.path);
  const recent = join(files[0], '..', 'new.jsonl');
  writeFileSync(recent, JSON.stringify({ type: 'custom-title', customTitle: 'Follow up !17' }));
  const view = run(['discover']);
  assert.match(view, /reporting.*Unlinked sessions.*Follow up !17/s);
  assert.equal(view.split('Review in OpenCode').length, 2);
  assert.doesNotMatch(view, /Title mapped|Title extra/);
  appendFileSync(log, 'closed: 2026-12-21 Accepted\n');
  renameSync(anchor, anchor + '.old');
  assert.doesNotMatch(run(['discover', '--all']), /Title (one|two|extra)|Check repeat orders/);
  renameSync(join(tmp.path, '.claude/task-anchors'), join(tmp.path, 'old-notes'));
  const recovered = run(['discover']);
  assert.match(recovered, /Follow up !17/);
  assert.doesNotMatch(recovered, /Title (one|two|extra)/);
  assert.equal(existsSync(index), false);
});

test('name-project remembers the display name across restarts and keeps the original name searchable', () => {
  using tmp = mkdtempDisposableSync(join(tmpdir(), 'meanwhile-name-'));
  const { run, index, files } = setup(tmp.path);
  writeFileSync(join(files[0], '..', 'more.jsonl'), JSON.stringify({ type: 'custom-title', customTitle: 'Extra document' }));
  assert.match(run(['name-project', 'missing', 'Metrics'], [], 1), /No matching project/);
  assert.equal(existsSync(index), false);
  run(['name-project', 'reporting', 'Metrics team']);
  const before = readFileSync(index);
  assert.match(run(['discover', 'reporting']), /\nMetrics team\n.*Title two/s);
  assert.match(run(['discover', 'metrics team']), /Extra document/);
  assert.match(run(['discover', 'Metrics team', '--details']), /reporting/);
  assert.match(run(['list']), /No tracked work yet/);
  assert.deepEqual(readFileSync(index), before);
  run(['name-project', 'Metrics team', 'reporting']);
  assert.doesNotMatch(run(['discover']), /Metrics team/);
});

test('discovery bounds the first screen while keeping all 43 anchors and 1080 sessions searchable', () => {
  using tmp = mkdtempDisposableSync(join(tmpdir(), 'meanwhile-scale-'));
  const { run, index, dbFile } = setup(tmp.path);
  for (let i = 0; i < 42; i++) {
    const root = join(tmp.path, '.claude/task-anchors', 'store-' + i % 8);
    mkdirSync(root, { recursive: true });
    const state = i % 3 ? 'ACTIVE' : 'PARKED';
    writeFileSync(join(root, 'review-' + i + '.md'), `STATE 2026-12-19 | ${state} | next: Compare\nCheck SHOP-${100 + i}\n`);
  }
  {
    using db = new DatabaseSync(dbFile);
    db.exec(`WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<1076)
      INSERT INTO session_v2 SELECT 'session'||i, '/work/store', 'Other review '||i, i FROM n`);
  }
  const screen = run(['discover']);
  // Of 1,080 distinct sessions, one predates an explicit lane closure.
  assert.match(screen, /11 projects · 43 anchors · 1,079 sessions/);
  const picker = run(['import'], ['q']);
  const choices = picker.split('Select work')[0].replace('Meanwhile · Import', 'Meanwhile · Discover')
    .replace(/^    \d+  /gm, '    ');
  assert.equal(choices, screen.split('See more')[0]);
  assert.match(run(['import'], ['/Other review 1076', '1', 'cancel']), /Conversation +Other review 1076.*Cancelled/s);
  assert.match(run(['discover', '--all']), /11 projects · 43 anchors · 1,079 sessions/);
  assert.ok(screen.trim().split('\n').length <= 36);
  assert.match(screen, /more.*--all/s);
  assert.doesNotMatch(screen, /task note|lane log|\.jsonl|\.md|session1076/);
  assert.match(run(['discover', 'shop-141']), /Check SHOP-141/);
  assert.match(run(['discover', 'other review 108']), /Other review 108/);
  const full = run(['discover', '--all']);
  assert.equal(full.match(/Check SHOP-/g).length, 42);
  assert.equal(full.match(/Other review /g).length, 1076);
  assert.equal(existsSync(index), false);
});

test('discovery recovers the saved sidebar title and respects a later manual rename', () => {
  using tmp = mkdtempDisposableSync(join(tmpdir(), 'meanwhile-sidebar-'));
  const { run, files, log } = setup(tmp.path);
  const cache = join(tmp.path, '.claude/session-titles');
  mkdirSync(cache);
  writeFileSync(join(cache, 'two'), 'SHOP-201 · Review delivery');
  writeFileSync(files[1], JSON.stringify({ type: 'ai-title', aiTitle: 'Next steps' }) + '\n');
  assert.match(run(['discover']), /SHOP-201 · Review delivery/);
  appendFileSync(files[1], JSON.stringify({ type: 'custom-title', customTitle: 'SHOP-201 · !6' }));
  assert.match(run(['discover']), /SHOP-201 · !6/);
  writeFileSync(log, `mapped\t${files[3]}\n`);
  assert.match(run(['discover', 'Title mapped', '--details']), /Title mapped.*OpenCode · Review in OpenCode/s);
  assert.doesNotMatch(run(['discover', 'Title mapped']), /Unlinked sessions/);
});

test('four current titles and a parked review fit together and details stay scoped to the search', () => {
  using tmp = mkdtempDisposableSync(join(tmpdir(), 'meanwhile-scope-'));
  const { run, anchor, files } = setup(tmp.path);
  const earlier = new Date('2026-12-20T10:00:00Z');
  for (const file of files) utimesSync(file, earlier, earlier);
  for (let i = 1; i <= 6; i++) {
    const state = i <= 4 ? 'ACTIVE' : 'PARKED';
    writeFileSync(join(anchor, '..', 'legacy-' + i + '.md'),
      `STATE 2026-12-21 | ${state} | next: Review\nSHOP-40${i} changes\n`);
  }
  assert.match(run(['discover']), /SHOP-401.*SHOP-404.*Parked \(3\).*SHOP-405/s);
  const notes = run(['discover', '--anchors']);
  assert.match(notes, /SHOP-406.*Title two/s);
  assert.doesNotMatch(notes, /Unlinked sessions|Review in OpenCode/);
  const detail = run(['discover', 'SHOP-404', '--details']);
  assert.match(detail, /SHOP-404 changes · history unavailable/);
  assert.doesNotMatch(detail, /legacy-1|missing or ambiguous|Title two/);
});

test('a recent linked session brings an older note back into view without claiming the agent is live', () => {
  using tmp = mkdtempDisposableSync(join(tmpdir(), 'meanwhile-order-'));
  const { run, files } = setup(tmp.path);
  const recent = new Date('2026-12-24T10:00:00Z');
  for (const file of files) utimesSync(file, recent, recent);
  for (let i = 0; i < 4; i++) {
    const folder = join(tmp.path, '.claude/task-anchors', 'old-' + i);
    mkdirSync(folder);
    writeFileSync(join(folder, 'work.md'), 'STATE 2026-12-22 | ACTIVE | next: Finish\nReview notes\n');
  }
  const view = run(['discover']);
  assert.match(view, /reporting.*Title two.*old-0/s);
  assert.doesNotMatch(view, /running|idle|claimed/i);
});

test('an extended checkpoint keeps progress, next action and parked state through import', () => {
  using tmp = mkdtempDisposableSync(join(tmpdir(), 'meanwhile-progress-'));
  const { run, anchor } = setup(tmp.path);
  writeFileSync(anchor, 'STATE 2026-12-20 | PARKED | progress: checked 3 reports. next: Compare totals | step 2/3\nCheck repeat orders\n');
  const view = run(['discover', 'repeat orders', '--details']);
  assert.match(view, /Parked.*checked 3 reports.*Compare totals/s);
  assert.doesNotMatch(view, /task note unavailable/);
  run(['import', '--manual'], ['both', 'anchors', '1', '1,2', '', 'Store', '', 'yes']);
  const saved = run(['show', 'c1', '--details']);
  assert.match(saved, /checked 3 reports.*Checkpoint · Compare totals/s);
  assert.doesNotMatch(saved, /step 2\/3/);
});

test('lane membership survives a broken or missing note and stops at an explicit closure', () => {
  using tmp = mkdtempDisposableSync(join(tmpdir(), 'meanwhile-lane-only-'));
  const { run, anchor, log, files } = setup(tmp.path);
  const folder = join(files[0], '..');
  for (const id of ['three', 'four']) {
    const path = join(folder, id + '.jsonl');
    writeFileSync(path, JSON.stringify({ type: 'custom-title', customTitle: 'SHOP-91 · Review' }));
    appendFileSync(log, id + '\t' + path + '\n');
  }
  writeFileSync(anchor, 'partial file\nprivate content');
  const check = () => {
    const view = run(['discover', 'SHOP-91', '--details']);
    assert.match(view, /SHOP-91 · Review.*4 sessions.*state unknown.*Title one.*Title two/s);
    assert.doesNotMatch(view, /Unlinked sessions|Title extra|private content|undefined/);
  };
  check();
  renameSync(anchor, anchor + '.old');
  check();
  const imported = run(['import', '--manual'], ['both', 'anchors', '1', '1,2,3,4', '', 'Store', '', 'yes']);
  assert.match(imported, /Saved · c1/);
  assert.doesNotMatch(imported, /undefined/);
  assert.match(run(['show', 'c1']), /Latest answer one.*Latest answer two/s);
  appendFileSync(log, 'closed: 2026-12-31 reviewed\n');
  assert.match(run(['discover', 'SHOP-91', '--all']), /No matches/);
});

test('sessions without anchors share the starting project but keep separate histories', () => {
  using tmp = mkdtempDisposableSync(join(tmpdir(), 'meanwhile-projects-'));
  const { run, files, index } = setup(tmp.path);
  for (let i = 0; i < 4; i++) {
    writeFileSync(join(files[0], '..', 'order-' + i + '.jsonl'), [
      { type: 'user', cwd: '/team/order-data' },
      { type: 'assistant', cwd: '/team/moved' },
      { type: 'custom-title', customTitle: 'SHOP-90 Same title' },
    ].map(row => JSON.stringify(row)).join('\n'));
  }
  const view = run(['discover', 'SHOP-90', '--details']);
  assert.equal(view.match(/^order-data$/gm)?.length, 1);
  assert.equal(view.match(/SHOP-90 Same title/g)?.length, 4);
  assert.match(view, /1 project · 0 anchors · 4 sessions.*Unlinked sessions \(4\)/s);
  assert.doesNotMatch(view, /Other sessions|moved|Same title · 4 sessions/);
  assert.equal(existsSync(index), false);
  run(['name-project', 'order-data', 'Store']);
  assert.match(run(['discover', 'order-data']), /\nStore\n.*SHOP-90/s);
});

test('a linked worktree and its main checkout share one project across harnesses', () => {
  using tmp = mkdtempDisposableSync(join(tmpdir(), 'meanwhile-worktree-'));
  const { run, files, dbFile } = setup(tmp.path);
  const repo = join(tmp.path, 'shop-tools');
  const tree = join(tmp.path, 'review-sandbox');
  execFileSync('git', ['init', '-q', '-b', 'main', repo]);
  execFileSync('git', ['-C', repo, 'worktree', 'add', '--quiet', '--orphan', '-b', 'review', tree]);
  const start = join(tree, 'subfolder');
  mkdirSync(start);
  writeFileSync(join(files[0], '..', 'work.jsonl'),
    JSON.stringify({ type: 'custom-title', cwd: start, customTitle: 'Inspect delivery' }));
  {
    using db = new DatabaseSync(dbFile);
    db.prepare('UPDATE session_v2 SET directory=?, title=?').run(repo, 'Ship delivery');
  }
  const view = run(['discover', 'delivery', '--all']);
  assert.equal(view.match(/^shop-tools$/gm)?.length, 1, view);
  assert.match(view, /Unlinked sessions \(2\).*Inspect delivery.*Ship delivery/s);
  assert.doesNotMatch(view, /review-sandbox|subfolder/);
});

test('import suggests the starting project and preserves an explicit correction on rediscovery', () => {
  using tmp = mkdtempDisposableSync(join(tmpdir(), 'meanwhile-override-'));
  const { run, files } = setup(tmp.path);
  writeFileSync(join(files[0], '..', 'outside.jsonl'),
    JSON.stringify({ type: 'custom-title', cwd: '/scratch/office', customTitle: 'Reconcile charges' }));
  run(['name-project', 'office', 'Admin']);
  const choose = ['claude', 'sessions', '/Reconcile charges', '1', ''];
  const cancelled = run(['import', '--manual'], [...choose, '', '', '']);
  assert.match(cancelled, /Project +Admin.*Cancelled/s);
  run(['import', '--manual'], [...choose, 'Accounting', '', 'yes']);
  assert.match(run(['discover', 'Reconcile charges']), /\nAccounting\n.*Reconcile charges/s);
  assert.match(run(['discover', 'office', '--details']), /Accounting.*Reconcile charges/s);
  assert.match(run(['import', '--manual'], [...choose, 'yes']), /Project +p1 Accounting/);
  assert.match(run(['list']), /p1 +Accounting/);
});

test('separate project choices on a single lane survive a refresh', () => {
  using tmp = mkdtempDisposableSync(join(tmpdir(), 'meanwhile-choice-'));
  const { run } = setup(tmp.path);
  for (const [title, project] of [['Title one', 'Search'], ['Title two', 'Billing']]) {
    run(['import', '--manual'], ['claude', 'sessions', '/' + title, '1', '', project, '', 'yes']);
  }
  assert.match(run(['discover', '--anchors']), /2 projects · 1 anchor · 2 sessions/);
  const search = run(['discover', 'Search', '--details']);
  assert.match(search, /\nSearch\n.*Title one/s);
  assert.doesNotMatch(search, /Title two/);
  assert.match(run(['discover', 'Billing']), /\nBilling\n.*Title two/s);
});

test('paths that encode to the same slug remain distinct, even after naming one', () => {
  using tmp = mkdtempDisposableSync(join(tmpdir(), 'meanwhile-paths-'));
  const { run, files } = setup(tmp.path);
  for (const [id, cwd] of [['left', '/work/team-one'], ['right', '/work/team/one']]) {
    writeFileSync(join(files[0], '..', id + '.jsonl'),
      JSON.stringify({ type: 'custom-title', cwd, customTitle: 'Process ' + id }));
  }
  run(['name-project', 'team-one', 'Alpha']);
  const view = run(['discover', 'Alpha', '--details']);
  assert.match(view, /Alpha.*Process left/s);
  assert.doesNotMatch(view, /Process right/);
  assert.match(run(['discover', 'Process right']), /\none\n.*Process right/s);
});

test('discovery totals describe the filtered sources, independent of the page and duplicate links', () => {
  using tmp = mkdtempDisposableSync(join(tmpdir(), 'meanwhile-counts-'));
  const { run, anchor, log, files, index } = setup(tmp.path);
  const duplicate = join(log, '..', '..', 'follow');
  mkdirSync(duplicate);
  writeFileSync(join(duplicate, 'log'), `one\t${files[0]}\n`);
  writeFileSync(join(anchor, '..', 'follow.md'), 'STATE 2026-12-21 | ACTIVE | next: Review\nFollow totals\n');
  writeFileSync(join(anchor, '..', 'alone.md'), 'STATE 2026-12-19 | PARKED | next: Read\nNo history\n');
  assert.match(run(['discover']), /2 projects · 3 anchors · 3 sessions/);
  assert.match(run(['discover', '--anchors']), /1 project · 3 anchors · 2 sessions/);
  assert.match(run(['discover', 'Title one']), /1 project · 2 anchors · 2 sessions/);
  assert.match(run(['discover', 'No history']), /1 project · 1 anchor · 0 sessions/);
  assert.match(run(['discover', 'OpenCode']), /1 project · 0 anchors · 1 session\b/);
  assert.match(run(['discover', 'Not present']), /0 projects · 0 anchors · 0 sessions/);
  assert.equal(existsSync(index), false);
});

test('project totals respect saved identity when a display name equals a directory name', () => {
  using tmp = mkdtempDisposableSync(join(tmpdir(), 'meanwhile-identity-'));
  const { run, files } = setup(tmp.path);
  for (const id of ['first', 'second', 'third']) {
    writeFileSync(join(files[0], '..', id + '.jsonl'),
      JSON.stringify({ type: 'custom-title', cwd: '/team/' + id, customTitle: 'Audit ' + id }));
    run(['import', '--manual'], ['claude', 'sessions', '/Audit ' + id, '1', '', id === 'second' ? 'p1' : 'first', '', 'yes']);
  }
  const view = run(['discover', 'Audit', '--all']);
  assert.match(view, /2 projects · 0 anchors · 3 sessions/);
  assert.equal(view.match(/^first$/gm)?.length, 2);
  assert.match(run(['discover', 'Audit first']), /1 project · 0 anchors · 1 session\b/);
});

test('ambiguous Claude ownership leaves both native sessions available and the transcript separate', () => {
  using tmp = mkdtempDisposableSync(join(tmpdir(), 'meanwhile-ambiguous-'));
  const { run, dbFile } = setup(tmp.path);
  {
    using db = new DatabaseSync(dbFile);
    db.exec(`INSERT INTO session_v2 VALUES ('other', '/reporting', 'Other in OpenCode', 1235);
      INSERT INTO kv VALUES ('agent:sessions/other','{"claudeSessionID":"mapped"}')`);
  }
  const view = run(['discover', 'Title mapped']);
  assert.match(view, /Multiple OpenCode sessions/);
  assert.match(view, /Title mapped/);
  const preview = run(['import', '--manual'], ['both', '', '/in OpenCode', '1,2', '', 'Store', '', 'yes']);
  assert.match(preview, /Saved · c1, c2/);
  assert.doesNotMatch(preview, /Linked Claude transcript ·/);
  for (const id of ['c1', 'c2']) {
    assert.match(run(['show', id, '--linked']), /No linked Claude transcript/);
  }
  assert.match(run(['import', '--manual'], ['both', '', '/Title mapped', '1', '', 'p1', '', 'yes']), /Saved · c3/);
});

test('a changed transcript needs an explicit replacement and a missing mapping retains the saved link', () => {
  using tmp = mkdtempDisposableSync(join(tmpdir(), 'meanwhile-relink-'));
  const { run, dbFile, index } = setup(tmp.path);
  const answers = ['both', '', '/Review in OpenCode', '1', ''];
  run(['import', '--manual'], [...answers, 'Store', '', 'yes']);
  const before = readFileSync(index);
  {
    using db = new DatabaseSync(dbFile);
    db.exec(`UPDATE kv SET value='{"claudeSessionID":"one"}'`);
  }
  const preview = run(['import', '--manual'], [...answers, 'yes']);
  assert.match(preview, /Current Claude transcript · .*mapped\.jsonl.*Proposed Claude transcript · .*one\.jsonl.*Type replace.*Cancelled/s);
  assert.deepEqual(readFileSync(index), before);
  assert.match(run(['show', 'c1', '--linked']), /Latest answer mapped/);
  run(['import', '--manual'], [...answers, 'replace']);
  assert.match(run(['show', 'c1', '--linked']), /Latest answer one/);
  const single = run(['import', '--manual'], ['opencode', ...answers.slice(1), 'yes']);
  assert.match(single, /Keep saved Claude transcript · .*one\.jsonl.*Saved · c1/s);
  assert.match(run(['show', 'c1', '--linked']), /Latest answer one/);
});

test('a move that replaces a standalone link requires both confirmations before any write', () => {
  using tmp = mkdtempDisposableSync(join(tmpdir(), 'meanwhile-move-replace-'));
  const { run, index } = setup(tmp.path);
  run(['import', '--manual'], ['claude', '', '/Title mapped', '1', '', 'Store', '', 'yes']);
  run(['import', '--manual'], ['claude', '', '/Title two', '1', '', 'p1', '', 'yes']);
  const answers = ['both', '', '/Review in OpenCode', '1', 'c2'];
  const before = readFileSync(index);
  for (const confirmation of [['move'], ['move', 'yes'], ['replace'], ['move', 'q']]) {
    const cancelled = run(['import', '--manual'], [...answers, ...confirmation]);
    assert.match(cancelled, /Cancelled/);
    assert.deepEqual(readFileSync(index), before);
  }
  const result = run(['import', '--manual'], [...answers, 'move', 'replace']);
  assert.match(result, /Type move.*Type replace.*Saved · c2/s);
  assert.match(run(['show', 'c1']), /No linked sessions/);
  assert.match(run(['show', 'c2', '--linked']), /Latest answer mapped/);
});

test('picker prioritizes the native conversation and identifies a conflicting standalone link', () => {
  using tmp = mkdtempDisposableSync(join(tmpdir(), 'meanwhile-picker-'));
  const { run, index } = setup(tmp.path);
  run(['import', '--manual'], ['claude', '', '/Title mapped', '1', '', 'First', '', 'yes']);
  run(['import', '--manual'], ['opencode', '', '/Review in OpenCode', '1', '', 'Second', '', 'yes']);
  const answers = ['both', '', '/Review in OpenCode'];
  const before = readFileSync(index);
  const picker = run(['import', '--manual'], [...answers, 'q']);
  assert.match(picker, /native → c2 · standalone Claude link in c1/);
  assert.doesNotMatch(picker, /native → c1/);
  assert.match(run(['import', '--manual'], [...answers, '1', ''], 1), /Conflicting links/);
  assert.match(run(['import', '--manual'], [...answers, '1', 'c2', 'replace']), /Move the Claude transcript from c1 to c2.*Cancelled/s);
  assert.deepEqual(readFileSync(index), before);
  assert.match(run(['import', '--manual'], [...answers, '1', 'c2', 'move', 'replace']), /Saved · c2/);
  assert.match(run(['show', 'c1']), /No linked sessions/);
  assert.match(run(['show', 'c2', '--linked']), /Latest answer mapped/);
});

test('the first linked directory supplies the same lane default for discovery and import', () => {
  using tmp = mkdtempDisposableSync(join(tmpdir(), 'meanwhile-lane-project-'));
  const { run, files } = setup(tmp.path);
  for (const [i, cwd] of ['/work/orders', '/work/testing'].entries()) {
    appendFileSync(files[i], JSON.stringify({ type: 'user', cwd }) + '\n');
  }
  run(['name-project', 'orders', 'Operations']);
  assert.match(run(['discover', 'Title two']), /Operations.*Title two/s);
  for (const numbers of ['1,2', '2,1', '2']) {
    const preview = run(['import', '--manual'], ['both', 'anchors', '1', numbers, '', '', '', '']);
    assert.match(preview, /Project +Operations.*Cancelled/s);
  }
  const saved = run(['import', '--manual'], ['both', 'anchors', '1', '1,2', '', 'Other', '', 'yes']);
  assert.match(saved, /Project +Other.*Saved · c1/s);
});

test('import opens discovery and saves the selected group with its recognizable title', () => {
  using tmp = mkdtempDisposableSync(join(tmpdir(), 'meanwhile-recognize-'));
  const { run, index } = setup(tmp.path);
  const browse = run(['import'], ['q']);
  assert.match(browse, /Meanwhile · Import\n2 projects · 1 anchor · 3 sessions/);
  assert.match(browse, /Parked \(1\).*\d+ +Title two · 2 sessions · partial history/s);
  assert.doesNotMatch(browse, /Sources \[|\.jsonl|\.claude|Session numbers/);
  const cancel = run(['import', 'Title one'], ['1', '']);
  assert.match(cancel, /1 project · 1 anchor · 2 sessions.*1 +Title one.*Conversation +Title one.*2 Claude Code sessions.*Compare totals.*Cancelled/s);
  assert.doesNotMatch(cancel, /\.jsonl|\.claude|Title extra|Review in OpenCode/);
  assert.equal(existsSync(index), false);
  const saved = run(['import', 'Title one'], ['1', 'yes']);
  assert.match(saved, /Imported · c1/);
  assert.match(saved, /Task +Title one.*Objective +Check repeat orders/s);
  assert.match(run(['list']), /reporting.*t1 +.*c1 +Title one/s);
  assert.doesNotMatch(run(['list']), /Unassigned/);
  assert.match(run(['show', 't1', '--details']), /Check repeat orders.*c1 +Title one/s);
  assert.match(run(['show', 'c1']), /Latest answer one.*Latest answer two/s);
  assert.match(run(['import', 'Title two'], ['1', 'yes']), /c1 +Title one.*Imported · c1/s);
  assert.doesNotMatch(run(['list']), /c2/);
});

test('search and details stay in the picker and only number work with history', () => {
  using tmp = mkdtempDisposableSync(join(tmpdir(), 'meanwhile-search-'));
  const { run, index, anchor } = setup(tmp.path);
  writeFileSync(join(anchor, '..', 'research.md'), 'STATE 2026-12-29 | PARKED | next: Review findings\nResearch totals\n');
  const result = run(['import', 'missing term'], ['/research', '1', '/', '/Title two', 'd', 'd', '1', 'details', 'cancel']);
  assert.match(result, /No matches.*Research totals · history unavailable.*Title two · 2 sessions.*Anchor · review.*Conversation +Title two.*Import preview.*one\.jsonl.*two\.jsonl.*Cancelled/s);
  assert.doesNotMatch(result, /1 +Research totals/);
  assert.match(result, /import --sessions/);
  const toggle = run(['import'], ['a', 'a', 'q']);
  assert.match(toggle, /a show all.*a show fewer.*a show all/s);
  assert.doesNotMatch(toggle, /Import preview|Conversation  |Imported ·/);
  assert.equal(existsSync(index), false);
});

test('edit selects a subset, project and task, then a refresh offers the remaining history', () => {
  using tmp = mkdtempDisposableSync(join(tmpdir(), 'meanwhile-edit-'));
  const { run } = setup(tmp.path);
  const saved = run(['import', 'Title two'], ['1', 'edit', '1', '', 'Accounting', 'Audit', '', 'yes']);
  assert.match(saved, /Session numbers.*Project +Accounting.*Task +Audit.*Check repeat orders.*Imported · c1/s);
  assert.match(run(['list']), /Accounting.*Audit.*c1 +Title two/s);
  assert.doesNotMatch(run(['show', 'c1']), /Latest answer two/);
  const retry = run(['import', 'Accounting'], ['1', 'yes']);
  assert.match(retry, /t1 +Audit.*1 new · 1 already linked.*Imported · c1/s);
  assert.match(run(['show', 'c1']), /Latest answer one.*Latest answer two/s);
});

test('individual sessions include closed history and leave siblings unselected', () => {
  using tmp = mkdtempDisposableSync(join(tmpdir(), 'meanwhile-individual-'));
  const { run } = setup(tmp.path);
  assert.match(run(['import', 'Title extra'], ['q']), /No matches/);
  const individual = run(['import', '--sessions', 'Title extra'], ['1', 'yes']);
  assert.match(individual, /1 project · 0 anchors · 1 session.*Sessions.*Title extra.*Imported · c1/s);
  assert.doesNotMatch(individual, /Unlinked sessions|Title one/);
  assert.match(run(['show', 'c1']), /Latest answer extra/);
  const expanded = run(['import', '--sessions', '--all'], ['q']);
  assert.match(expanded, /0 anchors · 4 sessions/);
  assert.match(expanded, /Title one/);
  assert.match(expanded, /Title two/);
  for (const args of [['discover', '--sessions'], ['import', '--anchors', '--sessions'], ['import', '--manual', 'Title']]) {
    assert.match(run(args, [], 2), /Invalid command/);
  }
});

test('a familiar project name needs an explicit choice before it can join an existing project', () => {
  using tmp = mkdtempDisposableSync(join(tmpdir(), 'meanwhile-project-choice-'));
  const { run, index } = setup(tmp.path);
  run(['import', 'Title one'], ['1', 'yes']);
  const before = readFileSync(index);
  const args = ['import', '--sessions', 'Title extra'];
  const cancelled = run(args, ['1', 'yes']);
  assert.match(cancelled, /p1 reporting.*Cancelled/s);
  assert.deepEqual(readFileSync(index), before);
  assert.match(run(args, ['1', 'p1', 'yes']), /Project +p1 reporting.*Imported · c2/s);
  assert.doesNotMatch(run(['list']), /p2/);
});

test('the quick path exposes both destinations and requires move and replace for a conflicting link', () => {
  using tmp = mkdtempDisposableSync(join(tmpdir(), 'meanwhile-quick-conflict-'));
  const { run, index } = setup(tmp.path);
  run(['import', '--manual'], ['claude', '', '/Title mapped', '1', '', 'First', '', 'yes']);
  run(['import', '--manual'], ['opencode', '', '/Review in OpenCode', '1', '', 'Second', '', 'yes']);
  const before = readFileSync(index);
  const args = ['import', 'Review in OpenCode'];
  const conflict = run(args, ['1', 'yes']);
  assert.match(conflict, /Conflicting links.*c2 +Review in OpenCode.*c1 +Title mapped.*Cancelled/s);
  assert.match(run(args, ['1', 'c2', 'move', 'yes']), /Type replace.*Cancelled/s);
  assert.deepEqual(readFileSync(index), before);
  assert.match(run(args, ['1', 'c2', 'move', 'replace']), /Move the Claude transcript from c1 to c2.*Imported · c2/s);
  assert.match(run(['show', 'c2', '--linked']), /Latest answer mapped/);
});

test('an untitled session shows its identifier before import', () => {
  using tmp = mkdtempDisposableSync(join(tmpdir(), 'meanwhile-untitled-'));
  const { run, files } = setup(tmp.path);
  writeFileSync(files[2], message('user', 'Keep this out of the preview'));
  const preview = run(['import', '--sessions', 'extra'], ['1', 'cancel']);
  assert.match(preview, /Conversation +extra/);
  assert.doesNotMatch(preview, /Keep this out/);
});

function addLane(home, project, id, state = 'ACTIVE') {
  const profile = join(home, '.claude');
  const transcripts = join(profile, 'projects', project);
  const notes = join(profile, 'task-anchors', project);
  const lane = join(profile, 'lanes', project, id);
  for (const dir of [transcripts, notes, lane]) mkdirSync(dir, { recursive: true });
  const path = join(transcripts, id + '.jsonl');
  writeFileSync(path, JSON.stringify({ type: 'custom-title', customTitle: 'Check ' + id }) + '\n' + message('assistant', 'Answer ' + id));
  writeFileSync(join(notes, id + '.md'), `STATE 2026-12-19 | ${state} | next: Verify ${id}\nReview ${id}\n`);
  writeFileSync(join(lane, 'log'), `${id}\t${path}\n`);
}

test('star imports all matching groups including hidden parked work and leaves individual sessions out', () => {
  using tmp = mkdtempDisposableSync(join(tmpdir(), 'meanwhile-star-'));
  const { run, index, anchor } = setup(tmp.path);
  addLane(tmp.path, 'reporting', 'returns', 'PARKED');
  addLane(tmp.path, 'reporting', 'orders');
  addLane(tmp.path, 'shipping', 'dispatch');
  writeFileSync(join(anchor, '..', 'empty.md'), 'STATE 2026-12-21 | ACTIVE | next: Check\nEmpty note\n');
  const args = ['import', 'reporting'];
  const cancel = run(args, ['*', 'cancel']);
  assert.match(cancel, /\* select all groups.*3 groups · 2 parked · 4 sessions.*1 unlinked session.*1 without history.*Cancelled/s);
  assert.doesNotMatch(cancel, /\.jsonl|Check dispatch/);
  assert.equal(existsSync(index), false);
  const result = run(['import'], ['/reporting', '*', 'details', 'yes']);
  assert.match(result, /3 new tasks.*returns\.jsonl.*Imported/s);
  const list = run(['list']);
  assert.match(list, /Title two/);
  assert.match(list, /Check returns/);
  assert.match(list, /Check orders/);
  assert.doesNotMatch(list, /dispatch|Empty note|Review in OpenCode|Title extra|p2/);
  assert.equal(list.match(/c\d+  /g).length, 3);
  assert.equal(list.match(/t\d+  /g).length, 3);
  for (const title of ['returns', 'orders']) {
    const task = list.split('\n').find(line => line.includes('Check ' + title)).match(/t\d+/)[0];
    assert.match(run(['show', task]), new RegExp('Objective +Review ' + title));
  }
  const review = list.match(/(c\d+) +Title two/)[1];
  assert.match(run(['show', review]), /Compare totals.*Latest answer one.*Latest answer two/s);
  run(args, ['*', 'yes']);
  assert.equal(run(['list']), list);
});

test('star keeps separate projects and existing tasks when a search spans destinations', () => {
  using tmp = mkdtempDisposableSync(join(tmpdir(), 'meanwhile-many-'));
  const { run, index } = setup(tmp.path);
  addLane(tmp.path, 'shipping', 'dispatch');
  addLane(tmp.path, 'reporting', 'payments');
  addLane(tmp.path, 'reporting', 'invoices');
  run(['import', 'Title two'], ['1', 'edit', '', '', 'reporting', 'Audit', '', 'yes']);
  const before = readFileSync(index);
  const preview = run(['import'], ['*', 'p1', 'cancel']);
  assert.match(preview, /4 groups · 1 parked · 5 sessions/);
  assert.match(preview, /shipping/);
  assert.match(preview, /p1 reporting/);
  assert.equal((preview.match(/Projects with the same name/g) ?? []).length, 1);
  assert.deepEqual(readFileSync(index), before);
  run(['import'], ['*', 'p1', 'yes']);
  const list = run(['list']);
  assert.match(list, /p1 +reporting.*t1 +Audit.*c1 +Title two/s);
  assert.match(list, /p1 +reporting.*Check (invoices|payments).*p2 +shipping.*Check dispatch/s);
  assert.doesNotMatch(list, /Unassigned/);
  assert.doesNotMatch(list, /p3|Review in OpenCode/);
  assert.match(run(['show', 't1']), /Check repeat orders/);
  run(['import'], ['*', 'yes']);
  assert.equal(run(['list']), list);
});

test('star never selects an individual session even in the expanded session view', () => {
  using tmp = mkdtempDisposableSync(join(tmpdir(), 'meanwhile-star-alone-'));
  const { run, index } = setup(tmp.path);
  for (const args of [['import', 'Review in OpenCode'], ['import', '--sessions', '--all']]) {
    const output = run(args, ['*', 'yes', 'q']);
    assert.doesNotMatch(output, /select all groups|Import groups|Imported ·/);
    assert.match(output, /Choose a numbered item/);
    assert.equal(existsSync(index), false);
  }
  assert.match(run(['import', 'Review in OpenCode'], ['1', 'yes']), /Imported · c1/);
});

test('a repeated session across lanes asks which group owns it before saving any work', () => {
  using tmp = mkdtempDisposableSync(join(tmpdir(), 'meanwhile-star-shared-'));
  const { run, files, index } = setup(tmp.path);
  addLane(tmp.path, 'shipping', 'dispatch');
  const log = join(tmp.path, '.claude', 'lanes', 'shipping', 'dispatch', 'log');
  appendFileSync(log, `one\t${files[0]}\n`);
  const cancel = run(['import'], ['*', 'q']);
  assert.match(cancel, /Several groups include.*Title one.*review.*dispatch|Several groups include.*Title one.*dispatch.*review/s);
  assert.equal(existsSync(index), false);
  const owner = cancel.match(/(\d+) +reporting · review/)[1];
  const saved = run(['import'], ['*', owner, 'yes']);
  assert.match(saved, /2 groups · 1 parked · 3 sessions.*Imported/s);
  const list = run(['list']);
  assert.match(run(['show', list.match(/(c\d+) +Title two/)[1]]), /Latest answer one.*Latest answer two/s);
  assert.doesNotMatch(run(['show', list.match(/(c\d+) +Check dispatch/)[1]]), /Latest answer one/);
});

test('a failure in a later project rolls back the whole star selection', () => {
  using tmp = mkdtempDisposableSync(join(tmpdir(), 'meanwhile-star-atomic-'));
  const { run, index } = setup(tmp.path);
  addLane(tmp.path, 'shipping', 'dispatch');
  run(['list']);
  {
    using db = new DatabaseSync(index);
    db.exec(`CREATE TRIGGER fail_second BEFORE INSERT ON projects WHEN (SELECT count(*) FROM projects) = 1
      BEGIN SELECT RAISE(ABORT, 'test failure'); END`);
  }
  assert.match(run(['import'], ['*', 'yes'], 1), /test failure/);
  assert.match(run(['list']), /No tracked work yet/);
});

test('star cannot replace a standalone transcript through ordinary confirmation', () => {
  using tmp = mkdtempDisposableSync(join(tmpdir(), 'meanwhile-star-replace-'));
  const { run, index, files } = setup(tmp.path);
  run(['import', '--manual'], ['claude', '', '/Title mapped', '1', '', 'First', '', 'yes']);
  addLane(tmp.path, 'shipping', 'dispatch');
  const log = join(tmp.path, '.claude', 'lanes', 'shipping', 'dispatch', 'log');
  appendFileSync(log, `mapped\t${files[3]}\n`);
  const before = readFileSync(index);
  assert.match(run(['import'], ['*', 'yes']), /Replace the standalone.*Type replace.*Cancelled/s);
  assert.deepEqual(readFileSync(index), before);
  assert.match(run(['import'], ['*', 'replace']), /Imported/);
  assert.match(run(['show', 'c1', '--linked']), /Latest answer mapped/);
  assert.match(run(['list']), /Title two/);
});

test('reimport organizes seven unassigned conversations without changing IDs or replacing objectives', () => {
  using tmp = mkdtempDisposableSync(join(tmpdir(), 'meanwhile-reorganize-'));
  const { run, index, anchor } = setup(tmp.path);
  for (let i = 1; i < 7; i++) addLane(tmp.path, 'reporting', 'item-' + i, i === 1 ? 'PARKED' : 'ACTIVE');
  // The previous quick import created these links without tasks.
  for (let i = 0; i < 7; i++) {
    run(['import', '--manual'], ['both', 'anchors', '/' + (i ? 'item-' + i : 'review'),
      '1', i ? '1' : '1,2', '', i ? 'p1' : 'reporting', '', 'yes']);
  }
  const initial = run(['list']);
  assert.match(initial, /Unassigned.*c1 +review.*c7 +item-6/s);
  const before = readFileSync(index);
  const args = ['import', 'reporting'];
  const preview = run(args, ['*', 'cancel']);
  assert.match(preview, /7 new tasks · 0 new conversations · 7 existing/);
  assert.deepEqual(readFileSync(index), before);
  run(args, ['*', 'yes']);
  const organized = run(['list']);
  assert.doesNotMatch(organized, /Unassigned|p2/);
  assert.equal(organized.match(/t\d+  /g).length, 7);
  for (let i = 0; i < 7; i++) {
    const title = i ? 'item-' + i : 'review';
    assert.ok(organized.includes('c' + (i + 1) + '  ' + title));
  }
  const first = run(['show', 'c1']);
  assert.match(first, /t\d+ +review.*Objective +Check repeat orders.*Latest answer one.*Latest answer two/s);
  writeFileSync(anchor, 'STATE 2026-12-21 | ACTIVE | next: Check\nA changed objective\n');
  assert.match(run(args, ['*', 'yes']), /0 new tasks/);
  assert.match(run(['show', 'c1']), /Objective +Check repeat orders/);
  assert.doesNotMatch(run(['list']), /t8 |c8 /);
});

test('list collapses identical titles and keeps parked work distinct as notes change or disappear', () => {
  using tmp = mkdtempDisposableSync(join(tmpdir(), 'meanwhile-list-parked-'));
  const { run, anchor } = setup(tmp.path);
  addLane(tmp.path, 'reporting', 'active');
  run(['import', 'reporting'], ['*', 'yes']);
  const work = run(['list']);
  assert.match(work, /Check active.*Parked.*t\d+ +c\d+ +Title two/s);
  assert.equal(work.match(/Title two/g).length, 1);
  writeFileSync(anchor, 'STATE 2026-12-22 | ACTIVE | next: Review\nNew source objective\n');
  assert.doesNotMatch(run(['list']), /Parked/);
  renameSync(anchor, anchor + '.away');
  const offline = run(['list']);
  assert.match(offline, /Title two/);
  assert.doesNotMatch(offline, /Parked|Unassigned/);
  const id = offline.match(/(t\d+) +c\d+ +Title two/)[1];
  assert.match(run(['show', id]), /Objective +Check repeat orders.*Anchor note unavailable/s);
  run(['archive', id]);
  assert.doesNotMatch(run(['list']), /Title two/);
  assert.match(run(['list', '--archived']), /Title two.*\[archived\]/);
});

test('a missing objective stays unassigned until an explicit edit supplies one', () => {
  using tmp = mkdtempDisposableSync(join(tmpdir(), 'meanwhile-no-objective-'));
  const { run, anchor } = setup(tmp.path);
  writeFileSync(anchor, 'STATE 2026-12-20 | PARKED | next: Compare totals\nowner: hidden\n');
  const args = ['import', 'Title two'];
  assert.match(run(args, ['1', 'yes']), /Unassigned.*no recorded objective/i);
  assert.match(run(['list']), /Unassigned.*c1 +Title two/s);
  const assign = run(args, ['1', 'edit', '', '', 'Audit', 'Prevent duplicates', 'yes']);
  assert.match(assign, /Objective +Prevent duplicates.*Imported · c1/s);
  assert.match(run(['show', 't1']), /Objective +Prevent duplicates.*c1 +Title two/s);
  assert.doesNotMatch(run(['list']), /Unassigned|c2/);
});

test('one import can leave an anchor unassigned and later attach it to an existing task', () => {
  using tmp = mkdtempDisposableSync(join(tmpdir(), 'meanwhile-task-edit-'));
  const { run } = setup(tmp.path);
  addLane(tmp.path, 'reporting', 'returns');
  run(['import', 'Title two'], ['1', 'yes']);
  const args = ['import', 'Check returns'];
  run(args, ['1', 'edit', '', 'p1', '', 'yes']);
  assert.match(run(['list']), /Unassigned.*c2 +Check returns/s);
  const assigned = run(args, ['1', 'edit', '', 't1', 'yes']);
  assert.match(assigned, /Task +t1 +Title two.*Imported · c2/s);
  assert.match(run(['show', 't1']), /Check repeat orders.*c1 +Title two.*c2 +Check returns/s);
  assert.doesNotMatch(run(['list']), /Unassigned|t2/);
});

test('a caller can search, import and inspect work without terminal input or output', () => {
  using tmp = mkdtempDisposableSync(join(tmpdir(), 'meanwhile-headless-'));
  const { run, dbFile } = setup(tmp.path);
  const result = spawnSync(process.execPath,
    [join(import.meta.dirname, 'headless.mjs'), join(tmp.path, '.meanwhile')], {
      cwd: tmp.path, env: { HOME: tmp.path, MEANWHILE_OPENCODE_DB: dbFile },
      input: '', encoding: 'utf8', timeout: 5000,
    });
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.equal(result.stdout, '');
  assert.equal(result.stderr, '');
  assert.match(run(['list']), /Parked.*t1 +c1 +Title one/s);
});

function timedTurn(type, timestamp, content, extra = {}) {
  return JSON.stringify({ type, timestamp, message: { content }, ...extra }) + '\n';
}

test('show uses visible exchanges across resets even when the transcript changed a day later', () => {
  using tmp = mkdtempDisposableSync(join(tmpdir(), 'meanwhile-activity-'));
  const { run, files, anchor } = setup(tmp.path);
  writeFileSync(anchor, 'STATE 2026-12-30 | ACTIVE | next: Check totals\nCompare orders\n');
  writeFileSync(files[0], timedTurn('user', '2026-12-30T07:40:00Z', 'Private prompt') +
    timedTurn('assistant', '2026-12-30T07:53:29.356Z', 'Private response'));
  writeFileSync(files[1], timedTurn('assistant', '2026-12-29T07:00:00Z', 'Earlier session') +
    timedTurn('assistant', '2026-12-31T11:00:00Z', [{ type: 'thinking', thinking: 'hidden' }, { type: 'tool_use' }]) +
    timedTurn('user', '2026-12-31T12:00:00Z', [{ type: 'tool_result' }]) +
    timedTurn('system', '2026-12-31T14:57:16Z', 'status'));
  const touched = new Date('2026-12-31T14:57:16.748Z');
  for (const file of files.slice(0, 2)) utimesSync(file, touched, touched);
  run(['import', 'Compare orders'], ['1', 'yes']);
  const view = run(['show', 't1']);
  assert.match(view, /Checkpoint · 2026-12-30.*Check totals/s);
  assert.match(view, /c1 .*Claude Code · 2 sessions/);
  assert.match(view, /Asia\/Bangkok/);
  assert.match(view, /Last user +2026-12-30 14:40/);
  assert.match(view, /Last response +2026-12-30 14:53/);
  assert.doesNotMatch(view, /same day|order unknown/i);
  assert.doesNotMatch(view, /2026-12-31|after checkpoint|\.jsonl|Imported|Private|Earlier session|hidden|running|idle/);
  const detail = run(['show', 't1', '--details']);
  assert.match(detail, /one\.jsonl.*File modified +2026-12-31T14:57:16.*2026-12-30T07:53:29.356Z/s);
  assert.doesNotMatch(detail, /Private response/);
});

test('OpenCode counts visible responses before an unanswered user turn and keeps linked history distinct', () => {
  using tmp = mkdtempDisposableSync(join(tmpdir(), 'meanwhile-opencode-activity-'));
  const { run, dbFile, files, log } = setup(tmp.path);
  writeFileSync(log, `mapped\t${files[3]}\n`);
  {
    using db = new DatabaseSync(dbFile);
    const add = db.prepare("INSERT INTO session_message VALUES (?, 'native', ?, ?, ?, ?)");
    add.run('a', 2, 'assistant', '{"text":"Native answer"}', Date.parse('2026-12-20T16:50:00Z'));
    add.run('b', 3, 'assistant', '{"summary":true,"text":"automatic summary"}', Date.parse('2026-12-20T17:10:00Z'));
    add.run('c', 4, 'assistant', '{"ignored":true,"text":"ignored text"}', Date.parse('2026-12-20T17:20:00Z'));
    add.run('d', 5, 'user', '{"text":"More orders?"}', Date.parse('2026-12-20T17:30:00Z'));
  }
  writeFileSync(files[3], timedTurn('assistant', '2026-12-22T02:00:00Z', 'Linked response'));
  run(['import', 'Review in OpenCode'], ['1', 'yes']);
  const show = run(['show', 'c1']);
  assert.match(show, /Last user +2026-12-21 00:30.*Last response +2026-12-20 23:50/s);
  assert.match(show, /continued after checkpoint.*More orders/s);
  assert.doesNotMatch(show, /Native answer|Linked response|\.db|\.jsonl|ignored text/);
  const utc = run(['show', 't1'], [], 0, 'UTC');
  assert.match(utc, /Last user +2026-12-20 17:30/);
  assert.doesNotMatch(utc, /same day|order unknown|continued after|Native answer|More orders/);
  assert.match(run(['show', 'c1', '--all']), /Native answer.*More orders/s);
  assert.match(run(['show', 'c1', '--linked']), /Linked Claude transcript.*Last response +2026-12-22 09:00.*Linked response/s);
});

test('undated turns and missing sessions qualify activity instead of reporting false freshness', () => {
  using tmp = mkdtempDisposableSync(join(tmpdir(), 'meanwhile-gaps-'));
  const { run, files } = setup(tmp.path);
  writeFileSync(files[0], timedTurn('assistant', '2026-12-18T07:00:00Z', 'Older answer') +
    timedTurn('assistant', '2026-12-32T03:00:00Z', 'Unknown date') +
    timedTurn('user', '2026-12-23T03:00:00Z', '<agent-message from="a2">agent update</agent-message>') +
    timedTurn('user', '2026-12-24T03:00:00Z', '<teammate-message teammate_id="a2">update</teammate-message>') +
    timedTurn('user', '2026-12-25T03:00:00Z', 'reminder', { isMeta: true }) +
    timedTurn('assistant', '2026-12-26T03:00:00Z', 'error', { isApiErrorMessage: true }));
  run(['import', 'Check repeat orders'], ['1', 'yes']);
  renameSync(files[1], files[1] + '.away');
  const read = run(['show', 't1']);
  assert.match(read, /Last user +Unknown.*Last response +2026-12-18 14:00/s);
  assert.match(read, /1 message without a usable time/);
  assert.match(read, /incomplete.*unavailable/is);
  assert.doesNotMatch(read, /after checkpoint|up to date|idle|running|agent update|Older answer/i);
  const detail = run(['show', 't1', '--details']);
  assert.match(detail, /two\.jsonl.*Imported.*unavailable/s);
});

test('a task with two conversations compares each message only with its own checkpoint', () => {
  using tmp = mkdtempDisposableSync(join(tmpdir(), 'meanwhile-checkpoints-'));
  const { run, files } = setup(tmp.path);
  addLane(tmp.path, 'reporting', 'returns');
  writeFileSync(files[0], timedTurn('assistant', '2026-12-21T01:00:00Z', 'Review complete'));
  writeFileSync(files[1], timedTurn('user', '2026-12-20T02:00:00Z', 'Review orders'));
  const other = join(tmp.path, '.claude', 'projects', 'reporting', 'returns.jsonl');
  appendFileSync(other, timedTurn('assistant', '2026-12-18T15:45:19+07:00', 'New figures'));
  run(['import', 'Check repeat orders'], ['1', 'yes']);
  run(['import', 'Check returns'], ['1', 'edit', '', 'p1', 't1', 'yes']);
  const task = run(['show', 't1']);
  const [first, second] = task.split('c2  ');
  assert.match(first, /Compare totals.*Last response +2026-12-21 08:00:00.*after checkpoint/s);
  assert.match(second, /Verify returns.*Last response +2026-12-18 15:45:19/s);
  assert.doesNotMatch(second, /after checkpoint/);
  assert.doesNotMatch(task, /Review complete|New figures/);
});

test('changes reads selected messages since local midnight across resets without writing the index', () => {
  using tmp = mkdtempDisposableSync(join(tmpdir(), 'meanwhile-since-'));
  const { run, files, index } = setup(tmp.path);
  writeFileSync(files[0], timedTurn('user', '2026-12-19T16:59:59Z', 'Earlier') +
    timedTurn('user', '2026-12-19T17:00:00Z', 'Private question'));
  writeFileSync(files[1], timedTurn('assistant', '2026-12-19T17:30:00Z', 'Private answer'));
  writeFileSync(files[2], timedTurn('user', '2026-12-23T09:00:00Z', 'Unselected'));
  run(['import', 'Check repeat orders'], ['1', 'yes']);
  const snapshot = readFileSync(index);
  appendFileSync(files[0], timedTurn('user', '2026-12-20T01:00:00+07:00', 'Follow up') +
    timedTurn('assistant', '2026-12-21T01:00:00Z', [{ type: 'tool_use' }]));
  const day = run(['changes', '--since', '2026-12-20']);
  assert.match(day, /2026-12-20.*Asia\/Bangkok/);
  assert.match(day, /2026-12-20 01:00:00.*reporting.*t1 +c1 +Check repeat orders.*3 messages.*You.*Claude Code/);
  assert.doesNotMatch(day, /Earlier|Private|Unselected|Follow up|2026-12-21|\.jsonl|order unknown/);
  assert.match(run(['changes', '--since', '2026-12-20'], [], 0, 'UTC'), /No messages/);
  assert.match(run(['changes', '--since', '2026-12-20T00:30:00+07:00']), /1 message · You/);
  assert.deepEqual(readFileSync(index), snapshot);
});

test('changes orders native messages across conversations and separates missing or undated evidence', () => {
  using tmp = mkdtempDisposableSync(join(tmpdir(), 'meanwhile-events-'));
  const { run, files, dbFile } = setup(tmp.path);
  writeFileSync(files[0], timedTurn('assistant', '2026-12-21T01:00:00.034Z', 'Checks passed') +
    timedTurn('user', 'bad time', 'Unknown date') + message('assistant', 'No date'));
  writeFileSync(files[3], timedTurn('assistant', '2026-12-22T01:00:00Z', 'Linked duplicate'));
  run(['import', 'Check repeat orders'], ['1', 'yes']);
  run(['import', 'Review in OpenCode'], ['1', 'p1', 'yes']);
  {
    using db = new DatabaseSync(dbFile);
    const add = db.prepare("INSERT INTO session_message VALUES (?, 'native', ?, ?, ?, ?)");
    add.run('a', 2, 'user', '{"text":"Check orders"}', Date.parse('2026-12-21T01:00:00.010Z'));
    add.run('b', 3, 'assistant', '{"text":"Ready to review"}', Date.parse('2026-12-21T01:00:00.040Z'));
  }
  renameSync(files[1], files[1] + '.away');
  appendFileSync(files[0], '{"incomplete":');
  const args = ['changes', '--since', '2026-12-21'];
  const brief = run(args);
  assert.match(brief, /c2 +Review in OpenCode.*2 messages.*OpenCode.*t1 +c1 +Check repeat orders.*1 message/s);
  assert.match(brief, /Unknown time.*c1.*2 messages/s);
  assert.match(brief, /Incomplete coverage.*invalid Claude Code.*unavailable.*Last import/s);
  assert.doesNotMatch(brief, /Checks passed|Ready to review|Linked duplicate|No date|\.jsonl/);
  const detail = run([...args, '--details']);
  assert.match(detail, /01:00:00\.01Z.*OpenCode.*native.*You.*Check orders.*01:00:00\.034Z.*Claude Code.*one.*Assistant.*Checks passed.*01:00:00\.04Z.*Ready to review/s);
  assert.match(detail, /Unknown time.*Unknown date.*No date.*Incomplete coverage.*two\.jsonl/s);
  assert.doesNotMatch(detail, /Linked duplicate|Native message|1970/);
  const empty = run(['changes', '--since', '2026-12-23']);
  assert.match(empty, /No dated matches.*Unknown time.*Incomplete coverage/s);
  assert.doesNotMatch(empty, /No messages|Nothing changed|idle|running/i);
});

test('changes validates the cutoff before reading work and includes archived tasks on request', () => {
  using tmp = mkdtempDisposableSync(join(tmpdir(), 'meanwhile-window-'));
  const { run, files, index } = setup(tmp.path);
  const args = ['changes', '--since', '2026-12-21'];
  for (const input of ['2026-02-29', 'today', '2026-12-21T00:00:00']) {
    assert.match(run(['changes', '--since', input], [], 2), /YYYY-MM-DD.*offset/);
  }
  for (const invalid of [['changes'], ['changes', '--since'], [...args, '--details', '--details'], [...args, '--all']]) {
    assert.match(run(invalid, [], 2), /usage/i);
  }
  assert.match(run(args), /No tracked sessions/);
  assert.equal(existsSync(index), false);
  writeFileSync(files[0], timedTurn('assistant', '2026-12-21T10:00:00.001Z', 'First'));
  writeFileSync(files[1], timedTurn('user', '2026-12-21T10:00:00.002Z', 'Second'));
  run(['import', 'Check repeat orders'], ['1', 'yes']);
  run(['archive', 't1']);
  assert.match(run(args), /No tracked sessions.*--archived/s);
  const brief = run(['changes', '--since', '2026-12-21T10:00:00.001Z', '--archived']);
  assert.match(brief, /After .*\.001.*t1 +c1.*archived.*1 message · You/s);
  const detail = run([...args, '--archived', '--details']);
  assert.match(detail, /First.*Second/s);
});

test('changes --tasks pairs the latest visible turn with the current checkpoint across resets', () => {
  using tmp = mkdtempDisposableSync(join(tmpdir(), 'meanwhile-task-view-'));
  const { run, files, anchor } = setup(tmp.path);
  writeFileSync(files[0], timedTurn('assistant', '2026-12-20T08:15:00Z', 'Private response'));
  writeFileSync(files[1], timedTurn('user', '2026-12-20T07:30:00Z', 'Private request'));
  run(['import', 'Check repeat orders'], ['1', 'yes']);
  writeFileSync(anchor, 'STATE 2026-12-20 | PARKED | next: Review the sample\nCheck repeat orders\n');
  const args = ['changes', '--since', '2026-12-20'];
  const view = run([...args, '--tasks']);
  assert.match(view, /reporting\n\s+t1 +Check repeat orders.*Parked/);
  assert.match(view, /Last response +· 2026-12-20 15:15:00.*Checkpoint +· 2026-12-20 · Review the sample/s);
  assert.equal(view.match(/Review the sample/g).length, 1);
  assert.doesNotMatch(view, /Private|\.jsonl|order unknown|Compare totals|2 messages/);
  assert.doesNotMatch(run(args), /Checkpoint|Review the sample/);
  assert.match(run(['changes', '--since', '2026-12-21', '--tasks']), /No messages/);
});

test('changes --tasks keeps independent checkpoints under one task in latest activity order', () => {
  using tmp = mkdtempDisposableSync(join(tmpdir(), 'meanwhile-task-groups-'));
  const { run, files } = setup(tmp.path);
  addLane(tmp.path, 'reporting', 'returns');
  writeFileSync(files[0], timedTurn('assistant', '2026-12-20T01:00:00Z', 'Earlier'));
  writeFileSync(files[1], timedTurn('assistant', '2026-12-20T02:00:00Z', 'Review complete'));
  const other = join(tmp.path, '.claude', 'projects', 'reporting', 'returns.jsonl');
  appendFileSync(other, timedTurn('user', '2026-12-21T01:30:00Z', 'What about returns?'));
  run(['import', 'Check repeat orders'], ['1', 'yes']);
  run(['import', 'Check returns'], ['1', 'edit', '', 'p1', 't1', 'yes']);
  const args = ['changes', '--since', '2026-12-20', '--tasks'];
  const view = run(args);
  assert.equal(view.match(/t1 +Check repeat orders/g).length, 1);
  assert.match(view, /t1 +Check repeat orders\n\s+c2 +Check returns\n\s+Last user +· 2026-12-21 08:30:00.*Verify returns.*c1 .*Parked.*Last response +· 2026-12-20 09:00:00.*Compare totals/s);
  const later = run(['changes', '--since', '2026-12-21', '--tasks']);
  assert.match(later, /c2 +Check returns.*Verify returns/s);
  assert.doesNotMatch(later, /Parked|Compare totals/);
  run(['archive', 't1']);
  assert.match(run(args), /No tracked sessions/);
  assert.match(run([...args, '--archived']), /t1 +Check repeat orders.*archived.*Verify returns/s);
});

test('changes --tasks keeps linked notes across a manual reset and marks missing evidence', () => {
  using tmp = mkdtempDisposableSync(join(tmpdir(), 'meanwhile-task-gaps-'));
  const { run, files, anchor } = setup(tmp.path);
  run(['import', 'Check repeat orders'], ['1', 'yes']);
  run(['import', '--manual'], ['claude', '', '/Title extra', '1', 'c1', 'yes']);
  appendFileSync(files[2], timedTurn('user', '2026-12-22T07:00:00Z', 'Private follow-up'));
  const args = ['changes', '--since', '2026-12-22', '--tasks'];
  const view = run(args);
  assert.match(view, /Last user +· 2026-12-22 14:00:00.*Checkpoint +· 2026-12-20 · Compare totals/s);
  assert.doesNotMatch(view, /Parked|Private follow-up/);
  renameSync(anchor, anchor + '.away');
  renameSync(files[1], files[1] + '.away');
  assert.match(run(args), /Anchor note unavailable.*Unknown time.*Incomplete coverage.*unavailable/s);
  assert.match(run([...args, '--details'], [], 2), /Invalid command/);
  assert.match(run([...args, '--tasks'], [], 2), /Invalid command/);
});

test('changes --tasks keeps unassigned work visible and summarizes undated messages once per conversation', () => {
  using tmp = mkdtempDisposableSync(join(tmpdir(), 'meanwhile-task-unassigned-'));
  const { run, files } = setup(tmp.path);
  run(['import', 'Check repeat orders'], ['1', 'yes']);
  run(['import', '--sessions', 'Title extra'], ['1', 'p1', 'yes']);
  appendFileSync(files[2], timedTurn('assistant', '2026-12-22T07:00:00Z', 'Private reply'));
  const view = run(['changes', '--since', '2026-12-22', '--tasks']);
  assert.match(view, /reporting\n\s+c2 +Title extra.*Last response +· 2026-12-22 14:00:00/s);
  assert.match(view, /Unknown time.*c1 +Check repeat orders · 8 messages.*c2 +Title extra · 4 messages/s);
  assert.doesNotMatch(view, /Compare totals|Private reply/);
});

test('running reports missing coverage separately from an empty list, history and stale leases', () => {
  using tmp = mkdtempDisposableSync(join(tmpdir(), 'meanwhile-running-'));
  const { run, index, files, anchor } = setup(tmp.path);
  assert.match(run(['running']), /Live session list unavailable/);
  assert.equal(existsSync(index), false);
  appendFileSync(anchor, 'pid: 99999999\n');
  appendFileSync(files[0], timedTurn('assistant', new Date().toISOString(), 'The task is finished'));
  run(['import', 'Check repeat orders'], ['1', 'yes']);
  run(['archive', 't1']);
  const snapshot = readFileSync(index);
  const view = run(['running']);
  assert.match(view, /Live session list unavailable/);
  assert.doesNotMatch(view, /0 running|no sessions|No live session match/i);
  assert.match(runningWithClaude(tmp.path, []), /reported no sessions/);
  assert.doesNotMatch(view, /task is finished|safe to|Title extra|99999999|\.jsonl/i);
  const detail = run(['running', '--details']);
  assert.match(detail, /t1 +c1 .*archived.*Claude Code.*one.*two/is);
  assert.doesNotMatch(detail, /No live session match/);
  assert.deepEqual(snapshot, readFileSync(index));
  assert.match(run(['running', '--all'], [], 2), /Invalid command/);
});

// A disposable command on PATH supplies the same public listing as Claude Code.
function runningWithClaude(home, records, flags = [], env = {}) {
  const bin = join(home, 'bin');
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, 'claude'), `#!/bin/sh
[ "$*" = "agents --json" ] || exit 1
printf '%s\\n' "$LISTING"
`, { mode: 0o700 });
  return execFileSync(process.execPath, [cli, 'running', ...flags], {
    cwd: home, env: { HOME: home, PATH: bin, LISTING: JSON.stringify(records), ...env }, encoding: 'utf8', timeout: 5000,
  });
}

test('running matches live Claude sessions by profile and full identifier even after archive', () => {
  using tmp = mkdtempDisposableSync(join(tmpdir(), 'meanwhile-live-'));
  const { run } = setup(tmp.path);
  run(['import', 'Check repeat orders'], ['1', 'yes']);
  run(['archive', 't1']);
  const live = { kind: 'interactive', pid: process.pid, status: 'busy', name: 'Private session title' };
  const records = [{ ...live, sessionId: 'one' }, { ...live, sessionId: 'two', status: 'idle' },
    { ...live, sessionId: 'one-extra', name: 'Extra review' }];
  const view = runningWithClaude(tmp.path, records);
  assert.match(view, /2 running · 0 waiting · 1 idle · 0 unknown/);
  assert.match(view, /reporting\n +Running +t1 +c1 +Check repeat orders .*archived.*Idle +t1 +c1/s);
  assert.match(view, /Not imported\n +Running +Extra review/);
  assert.doesNotMatch(view, /Private session|one-extra|safe to/);
  const details = runningWithClaude(tmp.path, records, ['--details']);
  assert.match(details, /one .*busy.*Idle.*two .*idle.*one-extra/s);
  const wrong = runningWithClaude(tmp.path, records, [], { CLAUDE_CONFIG_DIR: join(tmp.path, 'other') });
  assert.match(wrong, /2 running · 0 waiting · 1 idle · 0 unknown.*Not imported.*Outside the active profile · 2 imported sessions/s);
  assert.doesNotMatch(wrong, /Check repeat orders|archived/);
  const stale = runningWithClaude(tmp.path, [{ ...live, sessionId: 'one', pid: 99999999 }, records[2]]);
  assert.match(stale, /1 running · 0 waiting · 0 idle · 1 unknown.*No verified live process/s);
});

test('running distinguishes waiting for input from work between background steps', () => {
  using tmp = mkdtempDisposableSync(join(tmpdir(), 'meanwhile-waiting-'));
  const { run } = setup(tmp.path);
  run(['import', 'Check repeat orders'], ['1', 'yes']);
  const loop = { sessionId: 'one', kind: 'background', state: 'working' };
  const waiting = { sessionId: 'two', kind: 'interactive', status: 'waiting', pid: process.pid, waitingFor: 'Private question' };
  const view = runningWithClaude(tmp.path, [{ ...loop, pid: process.pid, status: 'idle' }, waiting], ['--details']);
  assert.match(view, /1 running · 1 waiting · 0 idle · 0 unknown/);
  assert.match(view, /Running.*Background.*Waiting.*input/s);
  assert.doesNotMatch(view, /Private question/);
  const blocked = { kind: 'background', sessionId: 'two', state: 'blocked', id: 'job2' };
  const paused = runningWithClaude(tmp.path, [loop, blocked]);
  assert.match(paused, /1 running · 0 waiting · 0 idle · 0 unknown/);
  assert.match(paused, /Running +t1 +c1 +Check repeat orders · between steps/);
  assert.doesNotMatch(view, /between steps/);
  assert.match(paused, /1 blocked background job without a process · --details/);
  const detail = runningWithClaude(tmp.path, [loop, blocked], ['--details']);
  assert.match(detail, /1 blocked background job without a process\n +reporting \/ t1 +c1 +Check repeat orders.*job2/s);
  assert.doesNotMatch(detail, /No live session match|Waiting /);
  const live = runningWithClaude(tmp.path, [{ ...blocked, pid: process.pid, status: 'waiting' }]);
  assert.match(live, /1 waiting.*Waiting +t1 +c1/s);
  assert.doesNotMatch(live, /without a process/);
  assert.match(runningWithClaude(tmp.path, [loop, loop, { ...waiting, status: 'unexpected' }]), /2 unknown/);
  const failed = runningWithClaude(tmp.path, { error: 'Private failure' });
  assert.match(failed, /Live session list unavailable/);
  assert.doesNotMatch(failed, /Private failure|0 running/);
});

test('running never substitutes a linked Claude process for native OpenCode evidence', () => {
  using tmp = mkdtempDisposableSync(join(tmpdir(), 'meanwhile-native-'));
  const { run } = setup(tmp.path);
  run(['import', 'Check repeat orders'], ['1', 'yes']);
  run(['import', 'Review in OpenCode'], ['1', 'p1', 'yes']);
  const records = ['one', 'two', 'native', 'mapped'].map(sessionId =>
    ({ sessionId, kind: 'interactive', pid: process.pid, status: 'idle' }));
  const view = runningWithClaude(tmp.path, records);
  assert.match(view, /0 running · 0 waiting · 4 idle · 0 unknown/);
  assert.match(view, /Not imported.*Idle +native.*Idle +mapped.*OpenCode.*not checked/s);
  assert.doesNotMatch(view, /Review in OpenCode|safe to|all idle/i);
  const idle = runningWithClaude(tmp.path, records, ['--details']);
  assert.match(idle, /OpenCode \/ native · No live server check/);
});

test('running scopes an all-idle result to the active profile and rejects a stale background process', () => {
  using tmp = mkdtempDisposableSync(join(tmpdir(), 'meanwhile-idle-'));
  const { run } = setup(tmp.path);
  run(['import', 'Check repeat orders'], ['1', 'yes']);
  const one = { sessionId: 'one', kind: 'background', state: 'done', pid: process.pid, status: 'idle' };
  const two = { sessionId: 'two', kind: 'interactive', pid: process.pid, status: 'idle' };
  const view = runningWithClaude(tmp.path, [one, two]);
  assert.match(view, /active profile.*0 running · 0 waiting · 2 idle · 0 unknown.*Idle +t1 +c1.*Idle +t1 +c1/s);
  assert.doesNotMatch(view, /safe|suspend|close the lid/i);
  const stale = runningWithClaude(tmp.path, [{ ...one, state: 'working', pid: 99999999 }, two]);
  assert.match(stale, /0 running · 0 waiting · 1 idle · 1 unknown/);
});

test('running shows named sessions before the first import without creating an index', () => {
  using tmp = mkdtempDisposableSync(join(tmpdir(), 'meanwhile-new-'));
  const view = runningWithClaude(tmp.path, [
    { kind: 'interactive', sessionId: 'fresh', status: 'idle', pid: process.pid, name: 'Review the invoice' },
    { kind: 'background', state: 'working', id: 'job37', cwd: '/private/reporting' },
    { kind: 'interactive', status: 'waiting', pid: process.pid, name: 'Confirm\nrate\u001b', waitingFor: 'Private question' },
  ]);
  assert.match(view, /1 running · 1 waiting · 1 idle · 0 unknown/);
  assert.match(view, /Not imported.*Running +reporting.*job37.*Waiting +Confirm rate.*Idle +Review the invoice/s);
  assert.doesNotMatch(view, /Private question|\/private|\u001b/);
  assert.equal(existsSync(join(tmp.path, '.meanwhile')), false);
});

test('running shows four live conversations and leaves twenty earlier sessions in details', () => {
  using tmp = mkdtempDisposableSync(join(tmpdir(), 'meanwhile-resets-'));
  const { run, index, log, files } = setup(tmp.path);
  const records = [];
  for (let task = 0; task < 4; task++) {
    const name = 'Invoice review ' + task;
    const note = join(tmp.path, '.claude/task-anchors/reporting', 'group' + task + '.md');
    writeFileSync(note, 'STATE 2026-12-20 | ACTIVE | next: check\n' + name + '\n');
    const lane = join(dirname(dirname(log)), 'group' + task);
    mkdirSync(lane);
    for (let n = 0; n < 6; n++) {
      const sessionId = 'group' + task + '-session' + n;
      const file = join(dirname(files[0]), sessionId + '.jsonl');
      writeFileSync(file, message('user', 'Private conversation'));
      appendFileSync(join(lane, 'log'), sessionId + '\t' + file + '\n');
      if (n === 5) records.push({ sessionId, kind: 'interactive', pid: process.pid, status: 'idle' });
    }
  }
  run(['import', 'Invoice review '], ['*', 'yes']);
  const before = readFileSync(index);
  const summary = runningWithClaude(tmp.path, records);
  assert.match(summary, /0 running · 0 waiting · 4 idle · 0 unknown/);
  for (let i = 0; i < 4; i++) assert.match(summary, new RegExp('Idle +t[0-9]+ +c[0-9]+ +Invoice review ' + i));
  assert.doesNotMatch(summary, /Private|No live session match|Not imported/);
  const detail = runningWithClaude(tmp.path, records, ['--details']);
  assert.equal(detail.match(/No live session match/g)?.length, 20);
  assert.deepEqual(readFileSync(index), before);
});

test('running still shows live work when the index cannot supply labels', () => {
  using tmp = mkdtempDisposableSync(join(tmpdir(), 'meanwhile-damaged-'));
  const { run, index } = setup(tmp.path);
  run(['list']);
  writeFileSync(index, 'not a database');
  const view = runningWithClaude(tmp.path, [{ kind: 'background', state: 'working', name: 'Review totals' }]);
  assert.match(view, /1 running.*Work index unavailable.*Review totals/s);
  assert.doesNotMatch(view, /Not imported/);
  assert.equal(readFileSync(index, 'utf8'), 'not a database');
});

test('running flags ambiguous records without presenting either process as the match', () => {
  using tmp = mkdtempDisposableSync(join(tmpdir(), 'meanwhile-conflicts-'));
  const record = { kind: 'interactive', status: 'busy', sessionId: 'conflict', pid: process.pid };
  const view = runningWithClaude(tmp.path, [
    { ...record, name: 'First label' }, { ...record, name: 'Second label', status: 'idle' }, null,
  ], ['--details']);
  assert.match(view, /0 running · 0 waiting · 0 idle · 2 unknown/);
  assert.match(view, /conflict.*Multiple session matches.*Invalid session record/s);
  assert.doesNotMatch(view, /First label|Second label|PID/);
});

test('running collapses four processless blocked jobs alongside four live idle sessions', () => {
  using tmp = mkdtempDisposableSync(join(tmpdir(), 'meanwhile-blocked-'));
  const blocked = [1, 2, 3, 4].map(i => ({
    kind: 'background', state: 'blocked', name: 'Old review ' + i, id: 'job' + i,
  }));
  const idle = [1, 2, 3, 4].map(i => ({
    kind: 'interactive', status: 'idle', pid: process.pid, name: 'Current review ' + i,
  }));
  const view = runningWithClaude(tmp.path, [...blocked, ...idle]);
  assert.match(view, /0 running · 0 waiting · 4 idle · 0 unknown/);
  assert.equal(view.match(/Idle +Current review/g)?.length, 4);
  assert.match(view, /4 blocked background jobs without a process · --details/);
  assert.doesNotMatch(view, /Old review|job[1-4]|Waiting /);
  const details = runningWithClaude(tmp.path, blocked, ['--details']);
  assert.match(details, /0 running · 0 waiting · 0 idle · 0 unknown/);
  assert.doesNotMatch(details, /reported no sessions|--details|Waiting /);
  for (const job of blocked) assert.ok(details.includes(job.name + ' · ' + job.id));
  const stale = runningWithClaude(tmp.path, [{ ...blocked[0], pid: 99999999 }]);
  assert.match(stale, /1 unknown.*Background process no longer verified/s);
  assert.doesNotMatch(stale, /without a process/);
});
