import assert from 'node:assert/strict';
import test from 'node:test';

import { billError, compare, readBill } from '../src/billed.js';
import { close } from './fixtures.js';

const NOW = Date.parse('2026-12-02T03:00:00Z');
const FABLE = 'Claude Fable 5.2 (Amazon Bedrock Edition)';

const group = (service, amount) => ({
  Keys: [service],
  Metrics: { UnblendedCost: { Amount: String(amount), Unit: 'USD' } }
});
const result = (date, groups) => ({ TimePeriod: { Start: date }, Groups: groups });

test('one read asks Cost Explorer for 92 UTC days of usage charges by service', async () => {
  const calls = [];
  const bill = await readBill({
    credentials: { accessKeyId: 'AKID', secretAccessKey: 'secret' },
    now: NOW,
    call: async (args) => {
      calls.push(args);
      return {
        ResultsByTime: [
          result('2026-11-30', [group(FABLE, 100.5), group('Amazon Simple Storage Service', 3), group('Tax', 9)]),
          result('2026-12-01', [
            group(FABLE, 20.25),
            group('Amazon Bedrock', 1.5),
            group('Claude Opus 5.5 (Amazon Bedrock Edition)', 0)
          ])
        ]
      };
    }
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].host, 'ce.us-east-1.amazonaws.com');
  assert.equal(calls[0].service, 'ce');
  assert.equal(calls[0].region, 'us-east-1');
  assert.equal(calls[0].target, 'AWSInsightsIndexService.GetCostAndUsage');
  assert.deepEqual(calls[0].payload, {
    TimePeriod: { Start: '2026-09-01', End: '2026-12-02' },
    Granularity: 'DAILY',
    Metrics: ['UnblendedCost'],
    GroupBy: [{ Type: 'DIMENSION', Key: 'SERVICE' }],
    Filter: { Dimensions: { Key: 'RECORD_TYPE', Values: ['Usage'] } }
  });
  assert.deepEqual(bill, {
    readAt: NOW,
    from: '2026-09-01',
    to: '2026-12-01',
    services: {
      [FABLE]: { '2026-11-30': 100.5, '2026-12-01': 20.25 },
      'Amazon Bedrock': { '2026-12-01': 1.5 }
    }
  });
});

test('every page is read, and a read stops after ten', async () => {
  const tokens = [];
  const twoPages = await readBill({
    credentials: {},
    now: NOW,
    call: async ({ payload }) => {
      tokens.push(payload.NextPageToken);
      return payload.NextPageToken
        ? { ResultsByTime: [result('2026-12-01', [group(FABLE, 2)])] }
        : { ResultsByTime: [result('2026-11-30', [group(FABLE, 1)])], NextPageToken: 'page-2' };
    }
  });
  assert.deepEqual(tokens, [undefined, 'page-2']);
  assert.deepEqual(twoPages.services[FABLE], { '2026-11-30': 1, '2026-12-01': 2 });

  let requests = 0;
  await readBill({
    credentials: {},
    now: NOW,
    call: async () => {
      requests += 1;
      return { ResultsByTime: [], NextPageToken: 'more' };
    }
  });
  assert.equal(requests, 10);
});

test('the bill beside the estimate, per model and per day', () => {
  const bill = {
    readAt: NOW,
    from: '2026-09-01',
    to: '2026-12-01',
    services: {
      [FABLE]: { '2026-11-29': 500, '2026-11-30': 100, '2026-12-01': 20 },
      'Amazon Bedrock': { '2026-12-01': 1.5 },
      'Claude Opus 5.5 (Amazon Bedrock Edition)': { '2026-11-01': 40 }
    }
  };
  const estimate = {
    totals: { cost: 126 },
    daily: [
      { date: '2026-11-30', cost: 96 },
      { date: '2026-12-01', cost: 30 }
    ],
    byModel: [
      { model: 'claude-fable-5-2', name: 'Claude Fable 5.2', cost: 110 },
      { model: 'claude-sonnet-4-5', name: 'Claude Sonnet 4.5', cost: 16 }
    ]
  };
  const result = compare(bill, estimate);
  assert.deepEqual([result.readAt, result.from, result.to], [NOW, '2026-11-30', '2026-12-01']);
  assert.deepEqual(result.byModel, [
    { name: 'Claude Fable 5.2', billed: 120, estimate: 110 },
    { name: 'Amazon Bedrock', billed: 1.5, estimate: 0 },
    { name: 'Claude Sonnet 4.5', billed: 0, estimate: 16 }
  ]);
  assert.deepEqual(result.daily, [
    { date: '2026-11-30', billed: 100, estimate: 96 },
    { date: '2026-12-01', billed: 21.5, estimate: 30 }
  ]);
  close(result.totals.billed, 121.5);
  assert.equal(result.totals.estimate, 126);
});

test('a refused read names the IAM action', () => {
  const denied = Object.assign(new Error('User: arn:aws:iam::111122223333:user/work is not authorized'), {
    code: 'AccessDeniedException'
  });
  assert.equal(
    billError(denied, 'work'),
    'The work profile may not read Cost Explorer. Allow it the IAM action ce:GetCostAndUsage.'
  );
  assert.equal(billError(new Error('Rate exceeded'), 'work'), 'Cost Explorer: Rate exceeded');
});
