import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { parseRollout } from '../src/codex.js';

// Lines in the shape Codex 0.165 and 0.169 write them.
const meta = (payload) => JSON.stringify({ timestamp: '2026-11-27T06:10:44.966Z', type: 'session_meta', payload });
const settings = (threadSettings) =>
  JSON.stringify({ type: 'event_msg', payload: { type: 'thread_settings_applied', thread_settings: threadSettings } });
const turn = (model) => JSON.stringify({ type: 'turn_context', payload: { model, effort: 'high' } });
const record = (responseId, timestamp, usage, ordinal = 1) =>
  JSON.stringify({
    timestamp,
    ordinal,
    type: 'token_usage_record',
    payload: { thread_id: 'thread-1', session_id: 'thread-1', response_id: responseId, usage }
  });
const count = (timestamp, last, total) =>
  JSON.stringify({
    timestamp,
    type: 'event_msg',
    payload: { type: 'token_count', info: { total_token_usage: total, last_token_usage: last }, rate_limits: {} }
  });
const talk = JSON.stringify({ type: 'response_item', payload: { type: 'message', text: 'what is a token_count?' } });

const usage = (input, cached, written, output) => ({
  input_tokens: input,
  cached_input_tokens: cached,
  cache_write_input_tokens: written,
  output_tokens: output,
  reasoning_output_tokens: 0,
  total_tokens: input + output
});

const rollout = (lines) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rollout-'));
  const file = path.join(dir, 'rollout-2026-11-27T16-10-44-thread-1.jsonl');
  fs.writeFileSync(file, lines.join('\n') + '\n');
  return file;
};

const T1 = '2026-11-27T06:10:53.393Z';
const T2 = '2026-11-27T06:10:58.050Z';

test('each response of a rollout, once, with the prompt split into its billed parts', async () => {
  const first = usage(26960, 0, 26000, 274);
  const second = usage(27376, 27008, 0, 131);
  const file = rollout([
    meta({
      id: 'thread-1',
      session_id: 'thread-1',
      cwd: '/home/u/projects/app',
      model_provider: 'amazon-bedrock-runtime'
    }),
    settings({
      model: 'global.openai.gpt-6.1-sol',
      model_provider_id: 'amazon-bedrock-runtime',
      service_tier: 'default'
    }),
    turn('global.openai.gpt-6.1-sol'),
    talk,
    record('resp_1', T1, first),
    count(T1, first, first),
    record('resp_2', T2, second),
    count(T2, second, usage(54336, 27008, 26000, 405)),
    // A resumed thread can write a response again.
    record('resp_1', T1, first),
    'not json'
  ]);
  assert.deepEqual(await parseRollout(file), {
    cwd: '/home/u/projects/app',
    session: 'thread-1',
    records: [
      [
        'resp_1',
        Date.parse(T1),
        'global.openai.gpt-6.1-sol',
        960,
        274,
        0,
        0,
        0,
        'standard',
        26000,
        'amazon-bedrock-runtime'
      ],
      [
        'resp_2',
        Date.parse(T2),
        'global.openai.gpt-6.1-sol',
        368,
        131,
        27008,
        0,
        0,
        'standard',
        0,
        'amazon-bedrock-runtime'
      ]
    ]
  });
});

test('model, provider, and tier are those in force when the response was made', async () => {
  const file = rollout([
    meta({ id: 'thread-1', session_id: 'thread-1', cwd: '/home/u', model_provider: 'openai' }),
    turn('gpt-6.1-sol'),
    record('resp_1', T1, usage(100, 0, 0, 10)),
    settings({ model: 'us.openai.gpt-6-astra', model_provider_id: 'amazon-bedrock-runtime', service_tier: 'priority' }),
    record('resp_2', T2, usage(200, 0, 0, 20))
  ]);
  const { records } = await parseRollout(file);
  assert.deepEqual(
    records.map((r) => [r[2], r[8], r[10]]),
    [
      ['gpt-6.1-sol', 'standard', 'openai'],
      ['us.openai.gpt-6-astra', 'priority', 'amazon-bedrock-runtime']
    ]
  );
});

test("a subagent's rollout belongs to its parent's session", async () => {
  const file = rollout([
    meta({ id: 'thread-2', session_id: 'thread-1', cwd: '/home/u/projects/app', model_provider: 'amazon-bedrock' }),
    meta({ id: 'thread-1', session_id: 'thread-1', cwd: '/somewhere/else', model_provider: 'openai' }),
    turn('openai.gpt-6-sol'),
    record('resp_9', T1, usage(10, 0, 0, 1))
  ]);
  const parsed = await parseRollout(file);
  assert.deepEqual(
    [parsed.session, parsed.cwd, parsed.records[0][10]],
    ['thread-1', '/home/u/projects/app', 'amazon-bedrock']
  );
});

test('a rollout with no usage records is read from its token_count events', async () => {
  const one = usage(1000, 0, 0, 10);
  const two = usage(2000, 900, 0, 20);
  const file = rollout([
    meta({ id: 'thread-1', session_id: 'thread-1', cwd: '/home/u', model_provider: 'amazon-bedrock' }),
    turn('openai.gpt-6-sol'),
    count(T1, one, one),
    // The same running total again: no new response.
    count(T1, one, one),
    count(T2, two, usage(3000, 900, 0, 30))
  ]);
  const { records } = await parseRollout(file);
  assert.deepEqual(records, [
    ['thread-1:0', Date.parse(T1), 'openai.gpt-6-sol', 1000, 10, 0, 0, 0, 'standard', 0, 'amazon-bedrock'],
    ['thread-1:1', Date.parse(T2), 'openai.gpt-6-sol', 1100, 20, 900, 0, 0, 'standard', 0, 'amazon-bedrock']
  ]);
});

test('a rollout with no usage at all', async () => {
  const file = rollout([
    meta({ id: 'thread-1', session_id: 'thread-1', cwd: '/home/u', model_provider: 'openai' }),
    talk
  ]);
  assert.deepEqual(await parseRollout(file), { cwd: '/home/u', session: 'thread-1', records: [] });
});
