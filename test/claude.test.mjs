import assert from 'node:assert/strict';
import {
  appendFileSync, mkdirSync, mkdtempDisposableSync, readFileSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { discoverClaude, readClaude } from '../dist/claude.js';

function profile() {
  const tmp = mkdtempDisposableSync(join(tmpdir(), 'meanwhile-claude-'));
  mkdirSync(join(tmp.path, 'projects', 'example'), { recursive: true });
  return tmp;
}

function transcript(root, id, ...records) {
  const file = join(root, 'projects', 'example', id + '.jsonl');
  writeFileSync(file, records.map(row => JSON.stringify(row) + '\n').join(''));
  return file;
}

test('discovery uses title metadata and skips nested sessions, symlinks and duplicate IDs', async () => {
  using tmp = profile();
  const root = join(tmp.path, 'projects');
  const project = join(root, 'example');
  const file = transcript(tmp.path, 'one',
    { type: 'custom-title', customTitle: 'Counting rule' },
    { type: 'user', message: { content: 'Private prompt' } },
    { type: 'ai-title', aiTitle: 'Auto title' });
  transcript(tmp.path, 'two',
    { type: 'user', message: { content: 'Private prompt' } });
  transcript(tmp.path, 'three',
    { type: 'attachment', payload: 'x'.repeat(128 * 1024) },
    { type: 'ai-title', aiTitle: 'Latest title' });
  const sub = join(project, 'one', 'subagents');
  mkdirSync(sub, { recursive: true });
  writeFileSync(join(sub, 'nested.jsonl'), '');
  symlinkSync(project, join(root, 'alias'));
  const link = join(project, 'link.jsonl');
  symlinkSync(file, link);
  mkdirSync(join(root, 'another'));
  writeFileSync(join(root, 'another', 'duplicate.jsonl'), '');
  transcript(tmp.path, 'duplicate');

  const result = discoverClaude(tmp.path, 'claude:test');
  assert.deepEqual(result.sessions.map(s => s.sessionId).sort(), ['one', 'three', 'two']);
  const one = result.sessions.find(s => s.sessionId === 'one');
  assert.equal(one.source, 'claude:test');
  assert.equal(one.location, file);
  assert.equal(one.title, 'Counting rule');
  assert.equal(result.sessions.find(s => s.sessionId === 'two').title, undefined);
  assert.equal(result.sessions.find(s => s.sessionId === 'three').title, 'Latest title');
  assert.match(result.warnings.join(' '), /ambiguous/);
  assert.doesNotMatch(JSON.stringify(result), /Private prompt/);
  const history = await readClaude(link);
  assert.equal(history.messages.length, 0);
  assert.ok(history.warnings.length);
});

test('history reads original text in order and reports partial records without exposing them', async () => {
  using tmp = profile();
  const user = { type: 'user', uuid: 'request', message: { content: 'Question' } };
  const time = '2026-12-31T09:30:00Z';
  const file = transcript(tmp.path, 'one',
    user, { ...user, isMeta: true, uuid: 'meta' }, user,
    { type: 'user', message: { content: '<task-notification>background</task-notification>' } },
    { type: 'user', message: { content: [{ type: 'tool_result', content: 'raw tool output' }] } },
    { type: 'user', isCompactSummary: true, message: { content: 'A summary' } },
    { type: 'assistant', message: { model: '<synthetic>', content: 'Generated' } },
    { type: 'assistant', isSidechain: true, message: { content: 'Worker response' } },
    { type: 'assistant', timestamp: time, message: { content: [
      { type: 'thinking', thinking: 'internal' }, { type: 'text', text: 'Part one' },
      { type: 'tool_use', input: 'tool input' }, { type: 'text', text: 'Part two' },
    ] } });
  appendFileSync(file, '{"message":"private fragment');
  const before = readFileSync(file);
  const history = await readClaude(file);
  assert.deepEqual(history.messages, [
    { role: 'user', text: 'Question' },
    { role: 'assistant', text: 'Part one\nPart two', time },
  ]);
  assert.match(history.warnings.join(' '), /incomplete/);
  assert.doesNotMatch(history.warnings.join(' '), /private fragment/);
  assert.deepEqual(readFileSync(file), before);
  appendFileSync(file, '"}\n{"type":"user","message":{"content":"Next"}}');
  assert.deepEqual((await readClaude(file)).messages.at(-1), { role: 'user', text: 'Next' });
});

test('missing profiles and non-files produce clear diagnostics', async () => {
  using tmp = profile();
  const missing = join(tmp.path, 'missing');
  const result = discoverClaude(missing, 'claude:test');
  assert.deepEqual(result.sessions, []);
  assert.match(result.warnings.join(' '), /Claude Code/);
  for (const path of [missing, tmp.path]) {
    const history = await readClaude(path);
    assert.deepEqual(history.messages, []);
    assert.match(history.warnings.join(' '), /unavailable/);
  }
});

test('read the first recorded directory even when it falls between title samples', () => {
  using tmp = profile();
  const padding = { type: 'attachment', data: 'x'.repeat(48 * 1024) };
  transcript(tmp.path, 'start', padding,
    { type: 'user', sessionId: 'different', cwd: '/unrelated' },
    { type: 'user', cwd: '/work/initial', message: { content: 'not a title' } },
    padding, { type: 'assistant', cwd: '/work/later' },
    { type: 'custom-title', customTitle: 'Order validation' });
  const [session] = discoverClaude(tmp.path, 'claude:test').sessions;
  assert.equal(session.directory, '/work/initial');
  assert.equal(session.title, 'Order validation');
});
