import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';

import { aggregate, dateKeyer } from '../src/history.js';
import { buildRateTable } from '../src/pricing.js';
import { FABLE, close, offerOf } from './fixtures.js';

const table = buildRateTable(offerOf(FABLE));
const NOW = Date.parse('2026-12-01T02:00:00Z');
const HOME = '/home/u';

/** `[id, timestamp, tokens]` to an index record. */
const record = (id, ts, { model = 'claude-fable-5-2', tier = 'standard', ...tokens } = {}) => [
  id,
  Date.parse(ts),
  model,
  tokens.input ?? 0,
  tokens.output ?? 0,
  tokens.cacheRead ?? 0,
  tokens.cacheWrite5m ?? 0,
  tokens.cacheWrite1h ?? 0,
  tier
];

const run = (files, overrides = {}) =>
  aggregate({
    files,
    days: 3,
    now: NOW,
    timeZone: 'Australia/Brisbane',
    table,
    settings: { region: 'us-east-1', scopes: {}, defaultScope: 'regional' },
    home: HOME,
    ...overrides
  });

const app = (name) => path.join('-home-u-projects-app', name);

test('a day is a day in the given time zone', () => {
  const ts = Date.parse('2026-11-30T14:30:00Z');
  assert.equal(dateKeyer('Australia/Brisbane')(ts), '2026-12-01');
  assert.equal(dateKeyer('UTC')(ts), '2026-11-30');
  assert.equal(dateKeyer('Asia/Kathmandu')(Date.parse('2026-11-30T18:14:59Z')), '2026-11-30');
  assert.equal(dateKeyer('Asia/Kathmandu')(Date.parse('2026-11-30T18:15:00Z')), '2026-12-01');
});

test('the range ends today and holds every day, used or not', () => {
  const result = run({
    [app('a.jsonl')]: {
      cwd: '/home/u/projects/app',
      records: [
        record('in', '2026-11-30T14:30:00Z', { output: 1_000_000 }),
        record('before', '2026-11-28T13:59:00Z', { output: 1_000_000 })
      ]
    }
  });
  assert.deepEqual(result.range, { days: 3, from: '2026-11-29', to: '2026-12-01', timeZone: 'Australia/Brisbane' });
  assert.deepEqual(
    result.daily.map((day) => [day.date, day.responses]),
    [
      ['2026-11-29', 0],
      ['2026-11-30', 0],
      ['2026-12-01', 1]
    ]
  );
  close(result.totals.cost, 44);
});

test('a response in several transcripts is counted once, in the first by path', () => {
  const copy = record('msg_1', '2026-12-01T01:00:00Z', { input: 1_000_000 });
  const result = run({
    [path.join('-home-u-projects-zebra', 'a.jsonl')]: { cwd: '/home/u/projects/zebra', records: [copy] },
    [app('b.jsonl')]: { cwd: '/home/u/projects/app', records: [copy] },
    [app('a.jsonl')]: { cwd: '/home/u/projects/app', records: [copy] }
  });
  assert.equal(result.totals.responses, 1);
  assert.equal(result.totals.sessions, 1);
  close(result.totals.cost, 8.8);
  assert.deepEqual(
    result.byProject.map((p) => p.project),
    ['~/projects/app']
  );
});

test('the home folder itself is a project', () => {
  const result = run({
    [path.join('-home-u', 'a.jsonl')]: { cwd: '/home/u', records: [record('1', '2026-12-01T01:00:00Z', { input: 1 })] }
  });
  assert.equal(result.byProject[0].project, '~');
});

test('cost by model, project, and day adds up to the total', () => {
  const result = run({
    [app('a.jsonl')]: {
      cwd: '/home/u/projects/app',
      records: [
        record('1', '2026-12-01T01:00:00Z', { input: 1_000_000, cacheRead: 10_000_000 }),
        record('2', '2026-11-30T01:00:00Z', { output: 100_000, cacheWrite5m: 200_000, cacheWrite1h: 50_000 })
      ]
    },
    [app(path.join('a', 'subagents', 'agent-1.jsonl'))]: {
      cwd: null,
      records: [record('3', '2026-12-01T01:30:00Z', { output: 1_000_000 })]
    },
    [path.join('-home-u-projects-other', 'x.jsonl')]: {
      cwd: null,
      records: [record('4', '2026-12-01T01:45:00Z', { output: 500_000 })]
    }
  });
  const expected = 8.8 + 2.2 + 4.4 + 2.2 + 0.88 + 44 + 22;
  close(result.totals.cost, expected);
  close(
    result.daily.reduce((sum, day) => sum + day.cost, 0),
    expected
  );
  close(
    result.byProject.reduce((sum, project) => sum + project.cost, 0),
    expected
  );
  assert.deepEqual(
    result.byProject.map((p) => [p.project, p.responses]),
    [
      ['~/projects/app', 3],
      ['-home-u-projects-other', 1]
    ]
  );
  assert.equal(result.totals.sessions, 2);
  assert.equal(result.totals.tokens.cacheRead, 10_000_000);
  assert.equal(result.byModel.length, 1);
  assert.equal(result.byModel[0].name, 'Claude Fable 5.2');
  assert.deepEqual(result.byModel[0].rates, table.models['claude-fable-5-2'].rates['regional/standard']);
});

test('a global inference profile in the settings selects the global rate', () => {
  const files = {
    [app('a.jsonl')]: { cwd: null, records: [record('1', '2026-12-01T01:00:00Z', { input: 1_000_000 })] }
  };
  const settings = { region: 'us-east-1', scopes: { 'claude-fable-5-2': 'global' }, defaultScope: 'regional' };
  const result = run(files, { settings });
  close(result.totals.cost, 8);
  assert.equal(result.byModel[0].scope, 'global');
});

test('a response with no rate keeps its tokens and is counted as unpriced', () => {
  const result = run({
    [app('a.jsonl')]: {
      cwd: null,
      records: [
        record('1', '2026-12-01T01:00:00Z', { output: 1_000_000 }),
        record('2', '2026-12-01T01:00:00Z', { output: 1_000_000, model: 'claude-next-9' }),
        record('3', '2026-12-01T01:00:00Z', { output: 1_000_000, tier: 'priority' })
      ]
    }
  });
  close(result.totals.cost, 44);
  assert.equal(result.totals.responses, 3);
  assert.equal(result.totals.unpricedResponses, 2);
  assert.equal(result.totals.tokens.output, 3_000_000);
  const unknown = result.byModel.find((m) => m.model === 'claude-next-9');
  assert.deepEqual([unknown.name, unknown.rates, unknown.unpricedResponses], ['claude-next-9', null, 1]);
});

test('with no price table every response is unpriced', () => {
  const result = run(
    { [app('a.jsonl')]: { cwd: null, records: [record('1', '2026-12-01T01:00:00Z', { output: 5 })] } },
    { table: null }
  );
  assert.equal(result.totals.cost, 0);
  assert.equal(result.totals.unpricedResponses, 1);
  assert.equal(result.totals.tokens.output, 5);
});
