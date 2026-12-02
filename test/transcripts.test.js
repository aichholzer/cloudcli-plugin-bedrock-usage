import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { parseClaude, parseLine, parseTranscript, projectSlug, refreshIndex } from '../src/transcripts.js';
import { line } from './fixtures.js';

const scratch = () => fs.mkdtempSync(path.join(os.tmpdir(), 'transcripts-'));

test('usage of a response line', () => {
  const record = parseLine(
    line({
      id: 'msg_1',
      ts: '2026-12-01T11:07:55.976Z',
      usage: {
        input_tokens: 2,
        output_tokens: 483,
        cache_read_input_tokens: 16401,
        cache_creation_input_tokens: 100,
        cache_creation: { ephemeral_1h_input_tokens: 30, ephemeral_5m_input_tokens: 70 }
      }
    })
  );
  assert.deepEqual(record, {
    id: 'msg_1',
    ts: Date.parse('2026-12-01T11:07:55.976Z'),
    model: 'claude-fable-5-2',
    input: 2,
    output: 483,
    cacheRead: 16401,
    cacheWrite5m: 70,
    cacheWrite1h: 30,
    tier: 'standard',
    cwd: '/home/u/projects/app'
  });
});

test('cache writes with no TTL breakdown are five-minute writes', () => {
  const record = parseLine(line({ id: 'msg_1', usage: { cache_creation_input_tokens: 500 } }));
  assert.equal(record.cacheWrite5m, 500);
  assert.equal(record.cacheWrite1h, 0);
});

test('lines with no billable usage', () => {
  assert.equal(parseLine(line({ id: 'msg_1', type: 'user' })), null);
  assert.equal(parseLine(line({ id: 'msg_1', model: '<synthetic>' })), null);
  assert.equal(parseLine('{"type":"user","message":{"content":"what is my usage"}}'), null);
  assert.equal(parseLine('{"type":"assistant","message":{"usage":'), null);
  assert.equal(parseLine(''), null);
});

test('a response written on several lines is counted once, at its largest output', async () => {
  const dir = scratch();
  const file = path.join(dir, 'session.jsonl');
  fs.writeFileSync(
    file,
    [
      line({ id: 'msg_1', ts: '2026-12-01T01:00:00.000Z', usage: { input_tokens: 5, output_tokens: 1 } }),
      line({ id: 'msg_1', ts: '2026-12-01T01:00:02.000Z', usage: { input_tokens: 5, output_tokens: 483 } }),
      line({ id: 'msg_1', ts: '2026-12-01T01:00:03.000Z', usage: { input_tokens: 5, output_tokens: 483 } }),
      line({ id: 'msg_2', ts: '2026-12-01T01:01:00.000Z', usage: { output_tokens: 7 } })
    ].join('\n')
  );
  const { records, cwd } = await parseTranscript(file, '-home-u-projects-app');
  assert.equal(cwd, '/home/u/projects/app');
  assert.deepEqual(records, [
    ['msg_1', Date.parse('2026-12-01T01:00:00.000Z'), 'claude-fable-5-2', 5, 483, 0, 0, 0, 'standard'],
    ['msg_2', Date.parse('2026-12-01T01:01:00.000Z'), 'claude-fable-5-2', 0, 7, 0, 0, 0, 'standard']
  ]);
  fs.rmSync(dir, { recursive: true });
});

test('a project folder is named after the working directory', () => {
  assert.equal(projectSlug('/home/u/projects/app'), '-home-u-projects-app');
  assert.equal(projectSlug('/home/u/app/.claude/specs/a_b'), '-home-u-app--claude-specs-a-b');
});

test('the index reads new and changed transcripts, and drops deleted ones', async () => {
  const root = scratch();
  const project = path.join(root, '-home-u-projects-app');
  fs.mkdirSync(path.join(project, 'session-a', 'subagents'), { recursive: true });
  const main = path.join(project, 'session-a.jsonl');
  const agent = path.join(project, 'session-a', 'subagents', 'agent-1.jsonl');
  fs.writeFileSync(main, line({ id: 'msg_1', usage: { output_tokens: 10 } }) + '\n');
  fs.writeFileSync(agent, line({ id: 'msg_2', usage: { output_tokens: 20 } }) + '\n');
  fs.writeFileSync(path.join(project, 'notes.txt'), 'not a transcript');

  const index = { files: {} };
  assert.equal(await refreshIndex(root, index.files, parseClaude), true);
  const mainKey = path.join('-home-u-projects-app', 'session-a.jsonl');
  const agentKey = path.join('-home-u-projects-app', 'session-a', 'subagents', 'agent-1.jsonl');
  assert.deepEqual(Object.keys(index.files).sort(), [agentKey, mainKey].sort());
  assert.equal(index.files[mainKey].records[0][4], 10);
  assert.equal(index.files[agentKey].cwd, '/home/u/projects/app');

  // An unchanged file is not read again: a marker left on its entry survives.
  index.files[mainKey].marker = true;
  assert.equal(await refreshIndex(root, index.files, parseClaude), false);
  assert.equal(index.files[mainKey].marker, true);

  fs.appendFileSync(main, line({ id: 'msg_3', usage: { output_tokens: 30 } }) + '\n');
  fs.rmSync(agent);
  assert.equal(await refreshIndex(root, index.files, parseClaude), true);
  assert.equal(index.files[mainKey].marker, undefined);
  assert.equal(index.files[mainKey].records.length, 2);
  assert.equal(index.files[agentKey], undefined);
  fs.rmSync(root, { recursive: true });
});

test('a missing transcript folder is an empty index', async () => {
  const files = {};
  assert.equal(await refreshIndex(path.join(os.tmpdir(), 'no-such-folder-for-transcripts'), files, parseClaude), false);
  assert.deepEqual(files, {});
});
