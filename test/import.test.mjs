import assert from 'node:assert/strict';
import { mkdtempDisposableSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { previewImport } from '../dist/import.js';
import { openStore } from '../dist/store.js';
import { listWork, showWork, setArchived } from '../dist/work-index.js';
import { reporting, unassigned } from './fixtures.mjs';

function workspace() {
  return mkdtempDisposableSync(join(tmpdir(), 'meanwhile-import-'));
}

function counts(dir) {
  using db = openStore(dir);
  return ['projects', 'tasks', 'conversations', 'sessions'].map(table =>
    db.prepare(`SELECT count(*) AS n FROM ${table}`).get().n);
}

test('preview and cancellation leave no work records', () => {
  using tmp = workspace();
  const preview = previewImport(tmp.path, reporting);
  assert.equal(preview.plan.conversations[0].sessions.length, 2);
  assert.deepEqual(counts(tmp.path), [0, 0, 0, 0]);
  preview.cancel();
  assert.throws(() => preview.confirm(), /no longer active/);
  assert.deepEqual(counts(tmp.path), [0, 0, 0, 0]);
});

test('a repeated selection refreshes evidence and preserves confirmed work', () => {
  using tmp = workspace();
  const dir = tmp.path;
  const first = previewImport(dir, reporting).confirm();
  setArchived(dir, first.taskId, true);

  const changed = structuredClone(reporting);
  changed.task.objective = 'Suggested replacement';
  changed.conversations[0].conversation = 'Suggested rename';
  changed.conversations[0].sessions[0].title = 'Revised evidence';
  const preview = previewImport(dir, changed);
  assert.equal(preview.plan.task, first.taskId);
  assert.equal(preview.plan.conversations[0].conversation, first.conversationIds[0]);
  assert.deepEqual(preview.confirm(), first);
  assert.deepEqual(counts(dir), [1, 1, 2, 3]);
  assert.deepEqual(listWork(dir), { rows: [], hasHidden: true });
  const [one, two, three] = showWork(dir, 't', first.taskId);
  assert.equal(one.objective, reporting.task.objective);
  assert.equal(one.conversation, 'Counting rule');
  assert.equal(one.title, 'Revised evidence');
  assert.equal(one.conversationId, two.conversationId);
  assert.notEqual(one.conversationId, three.conversationId);
  assert.equal(one.sessionId, three.sessionId);
  assert.notEqual(one.source, three.source);
});

test('explicit IDs extend a conversation or add a separate one to a task', () => {
  using tmp = workspace();
  const dir = tmp.path;
  const { projectId, taskId, conversationIds } = previewImport(dir, reporting).confirm();
  const next = unassigned(projectId);
  next.task = taskId;
  next.conversations[0].conversation = conversationIds[0];
  previewImport(dir, next).confirm();
  assert.equal(showWork(dir, 'c', conversationIds[0]).length, 3);

  const separate = unassigned(projectId);
  separate.task = taskId;
  separate.conversations[0].sessions[0].sessionId = 'different';
  previewImport(dir, separate).confirm();
  assert.deepEqual(counts(dir), [1, 1, 3, 5]);
});

test('conflicting links and duplicate selections cannot move a session', () => {
  using tmp = workspace();
  const dir = tmp.path;
  const first = previewImport(dir, reporting).confirm();
  const wrong = structuredClone(reporting);
  wrong.conversations[0].conversation = first.conversationIds[1];
  assert.throws(() => previewImport(dir, wrong), /already belongs/);
  const duplicate = { ...reporting, conversations: [...reporting.conversations, reporting.conversations[0]] };
  assert.throws(() => previewImport(dir, duplicate), /only once/);
  assert.deepEqual(counts(dir), [1, 1, 2, 3]);
});

test('a second writer cannot silently change a pending selection', () => {
  using tmp = workspace();
  const pending = previewImport(tmp.path, reporting);
  previewImport(tmp.path, reporting).confirm();
  assert.throws(() => pending.confirm(), /Review the selection/);
  assert.deepEqual(counts(tmp.path), [1, 1, 2, 3]);
});

test('a failed second conversation rolls back the whole selection', () => {
  using tmp = workspace();
  const preview = previewImport(tmp.path, reporting);
  {
    using db = openStore(tmp.path, true);
    db.exec(`CREATE TRIGGER fail_second BEFORE INSERT ON sessions WHEN NEW.source = 'beta'
      BEGIN SELECT RAISE(ABORT, 'test failure'); END`);
  }
  assert.throws(() => preview.confirm(), /test failure/);
  assert.deepEqual(counts(tmp.path), [0, 0, 0, 0]);
});
