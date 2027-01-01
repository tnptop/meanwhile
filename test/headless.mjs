// Run with the disposable profile from journey.test.mjs and no terminal.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { inspectConversation } from '../dist/activity.js';
import { readNotes } from '../dist/anchors.js';
import { changesSince } from '../dist/changes.js';
import { discovery, nameProject, searchWork } from '../dist/discover.js';
import { readHistory } from '../dist/history.js';
import { previewBatch } from '../dist/import.js';
import { proposeImport } from '../dist/selection.js';
import { listWork, showWork } from '../dist/work-index.js';

const directory = process.argv[2];
if (!directory) process.exit(0); // The journey test supplies the temporary workspace.
const data = discovery(directory);
const result = searchWork(data, { query: 'Title one' });
assert.deepEqual(result.totals, { projects: 1, anchors: 1, sessions: 2, matches: 1 });
const [project] = result.projects;
assert.equal(project.parked.length, 1);
assert.equal(project.parked[0].note.next, 'Compare totals');
const proposal = proposeImport(data, project.parked[0]);
assert.equal(proposal.kind, 'ready');
const preview = previewBatch(directory, [proposal.selection]);
assert.equal(preview.plans[0].task.objective, 'Check repeat orders');
assert.equal(existsSync(directory), false);
const [saved] = preview.confirm('yes');

const [entry] = listWork(directory).rows;
assert.equal(entry.anchorState, 'PARKED');
const rows = showWork(directory, 'c', saved.conversationIds[0]);
assert.equal(readNotes(rows).size, 1);
const activity = await inspectConversation(rows);
assert.equal(activity.times.undated, 8);
assert.equal(activity.order, undefined);
assert.equal(activity.incomplete, true);
assert.equal(JSON.stringify(activity.sessions).includes('Latest question'), false);
const changes = await changesSince(directory, '2026-12-19');
assert.equal(changes.sessions, 2);
assert.equal(changes.undated.length, 8);
assert.equal(changes.events.length, 0);
assert.deepEqual(changes.gaps, []);
assert.equal(JSON.stringify(changes).includes('Latest question'), false);
const history = await readHistory(rows[0]);
assert.equal(history.hasEarlier, true);
assert.deepEqual(history.messages.map(m => m.text), ['Latest question one', 'Latest answer one']);
assert.equal((await readHistory(rows[0], { all: true })).messages.length, 4);
assert.equal((await readHistory(rows[0], { linked: true })).kind, 'no-link');

// A matching display name requires the caller to resolve the destination.
nameProject(directory, '/reporting', 'reporting');
const updated = discovery(directory);
const [item] = searchWork(updated, { query: 'Review in OpenCode' }).projects[0].individual;
const choice = proposeImport(updated, item);
assert.equal(choice.kind, 'project');
assert.deepEqual(choice.choices, [saved.projectId]);
const selected = proposeImport(updated, item, { project: saved.projectId });
assert.equal(selected.kind, 'ready');
assert.equal(selected.selection.project, saved.projectId);
assert.equal(selected.selection.task, null);
