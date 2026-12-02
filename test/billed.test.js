import assert from 'node:assert/strict';
import test from 'node:test';

import { billError, compare, readBill, usageModel } from '../src/billed.js';
import { close } from './fixtures.js';

const NOW = Date.parse('2026-12-02T03:00:00Z');
const FABLE_READ = 'USE1-anthropic.claude-fable-5-2-mantle-cache-read-tokens-standard';
const FABLE_OUT = 'USE1-anthropic.claude-fable-5-2-mantle-output-tokens-standard';
const SONNET_5 = 'USW2-anthropic.claude-sonnet-5-mantle-output-tokens-global-standard';
const SONNET_45 = 'USE1-Claude4.5Sonnet-cache-write-input-token-count';
const KIMI = 'APS2-moonshotai.kimi-k3-mantle-output-tokens-global-standard';

const group = (key, amount) => ({ Keys: [key], Metrics: { UnblendedCost: { Amount: String(amount), Unit: 'USD' } } });
const result = (date, groups) => ({ TimePeriod: { Start: date }, Groups: groups });
const byService = {
  ResultsByTime: [
    result('2026-11-01', [group('Amazon Bedrock Service', 900), group('Amazon Simple Storage Service', 3)]),
    result('2026-12-01', [group('Amazon Bedrock', 2), group('Amazon Bedrock Service', 40), group('Tax', 9)])
  ]
};

test('a read asks which services are Bedrock, then for their usage types per day', async () => {
  const calls = [];
  const bill = await readBill({
    credentials: { accessKeyId: 'AKID', secretAccessKey: 'secret' },
    now: NOW,
    call: async (args) => {
      calls.push(args);
      return calls.length === 1
        ? byService
        : {
            ResultsByTime: [
              result('2026-11-29', [group(FABLE_READ, 100.5), group(KIMI, 0.25)]),
              result('2026-11-30', [group(FABLE_READ, 20.25), group(FABLE_OUT, 7), group(SONNET_45, 0)]),
              result('2026-12-01', [])
            ]
          };
    }
  });
  assert.equal(calls.length, 2);
  for (const call of calls) {
    assert.equal(call.host, 'ce.us-east-1.amazonaws.com');
    assert.equal(call.service, 'ce');
    assert.equal(call.region, 'us-east-1');
    assert.equal(call.target, 'AWSInsightsIndexService.GetCostAndUsage');
  }
  assert.deepEqual(calls[0].payload, {
    TimePeriod: { Start: '2026-09-01', End: '2026-12-02' },
    Metrics: ['UnblendedCost'],
    Granularity: 'MONTHLY',
    GroupBy: [{ Type: 'DIMENSION', Key: 'SERVICE' }],
    Filter: { Dimensions: { Key: 'RECORD_TYPE', Values: ['Usage'] } }
  });
  assert.deepEqual(calls[1].payload, {
    TimePeriod: { Start: '2026-09-01', End: '2026-12-02' },
    Metrics: ['UnblendedCost'],
    Granularity: 'DAILY',
    GroupBy: [{ Type: 'DIMENSION', Key: 'USAGE_TYPE' }],
    Filter: {
      And: [
        { Dimensions: { Key: 'RECORD_TYPE', Values: ['Usage'] } },
        { Dimensions: { Key: 'SERVICE', Values: ['Amazon Bedrock', 'Amazon Bedrock Service'] } }
      ]
    }
  });
  assert.deepEqual(bill, {
    version: 2,
    readAt: NOW,
    from: '2026-09-01',
    // Cost Explorer held nothing for 2026-12-01 yet.
    to: '2026-11-30',
    requests: 2,
    truncated: false,
    services: ['Amazon Bedrock', 'Amazon Bedrock Service'],
    usage: {
      [FABLE_READ]: { '2026-11-29': 100.5, '2026-11-30': 20.25 },
      [KIMI]: { '2026-11-29': 0.25 },
      [FABLE_OUT]: { '2026-11-30': 7 }
    }
  });
});

test('every page is a request, and a read stops after ten', async () => {
  const tokens = [];
  const paged = await readBill({
    credentials: {},
    now: NOW,
    call: async ({ payload }) => {
      tokens.push(payload.NextPageToken);
      if (payload.Granularity === 'MONTHLY') {
        return byService;
      }
      return payload.NextPageToken
        ? { ResultsByTime: [result('2026-11-30', [group(FABLE_READ, 2)])] }
        : { ResultsByTime: [result('2026-11-29', [group(FABLE_READ, 1)])], NextPageToken: 'page-2' };
    }
  });
  assert.deepEqual(tokens, [undefined, undefined, 'page-2']);
  assert.equal(paged.requests, 3);
  assert.equal(paged.truncated, false);
  assert.deepEqual(paged.usage[FABLE_READ], { '2026-11-29': 1, '2026-11-30': 2 });

  const endless = await readBill({
    credentials: {},
    now: NOW,
    call: async ({ payload }) =>
      payload.Granularity === 'MONTHLY' ? byService : { ResultsByTime: [], NextPageToken: 'more' }
  });
  assert.equal(endless.requests, 10);
  assert.equal(endless.truncated, true);
});

test('an account with no Bedrock charge costs one request', async () => {
  let requests = 0;
  const bill = await readBill({
    credentials: {},
    now: NOW,
    call: async () => {
      requests += 1;
      return { ResultsByTime: [result('2026-11-01', [group('Amazon Simple Storage Service', 3)])] };
    }
  });
  assert.equal(requests, 1);
  assert.deepEqual([bill.services, bill.usage, bill.to], [[], {}, '2026-12-01']);
});

test('the model of a billed usage type', () => {
  assert.equal(usageModel(FABLE_READ), 'claude-fable-5-2');
  assert.equal(
    usageModel('USE1-anthropic.claude-fable-5-mantle-cache-write-tokens-1h-global-standard'),
    'claude-fable-5'
  );
  assert.equal(usageModel('USE1-anthropic.claude-opus-5-5-mantle-input-tokens-long-ctx-standard'), 'claude-opus-5-5');
  assert.equal(usageModel(SONNET_5), 'claude-sonnet-5');
  assert.equal(usageModel(SONNET_45), 'claude-sonnet-4-5');
  assert.equal(usageModel('APS2-Claude4.5Haiku-input-tokens-cross-region-global'), 'claude-haiku-4-5');
  assert.equal(usageModel('APS2-Claude4.6Opus-output-tokens'), 'claude-opus-4-6');
  assert.equal(usageModel(KIMI), null);
  assert.equal(
    usageModel('APS2-openai.gpt-6.1-sol-mantle-cache-write-tokens-30m-global-standard'),
    'openai-gpt-6-1-sol'
  );
  assert.equal(usageModel('APS2-TitanEmbeddingV2-Text-input-tokens'), null);
});

test('the bill beside the estimate, per model and per day', () => {
  const bill = {
    version: 2,
    readAt: NOW,
    from: '2026-09-01',
    to: '2026-11-30',
    requests: 2,
    truncated: false,
    services: ['Amazon Bedrock', 'Amazon Bedrock Service'],
    usage: {
      [FABLE_READ]: { '2026-11-28': 500, '2026-11-29': 100, '2026-11-30': 20 },
      [FABLE_OUT]: { '2026-11-30': 5 },
      [SONNET_5]: { '2026-11-29': 30 },
      [SONNET_45]: { '2026-11-01': 40 },
      [KIMI]: { '2026-11-30': 1.5 },
      // Under a dollar and in no transcript: counted with the other Bedrock use.
      'USE1-anthropic.claude-opus-4-7-mantle-input-tokens-standard': { '2026-11-30': 0.25 }
    }
  };
  const estimate = {
    totals: { cost: 126 },
    daily: [
      { date: '2026-11-29', cost: 96 },
      { date: '2026-11-30', cost: 30 }
    ],
    byModel: [
      { model: 'claude-fable-5-2', name: 'Claude Fable 5.2', cost: 110 },
      { model: 'claude-opus-5-5', name: 'Claude Opus 5.5', cost: 16 }
    ]
  };
  const table = { models: { 'claude-sonnet-5': { name: 'Claude Sonnet 5' } } };
  const result = compare(bill, estimate, table);
  assert.deepEqual([result.readAt, result.requests, result.truncated], [NOW, 2, false]);
  assert.deepEqual([result.from, result.to], ['2026-11-29', '2026-11-30']);
  assert.deepEqual(result.byModel, [
    { name: 'Claude Fable 5.2', billed: 125, estimate: 110 },
    { name: 'Claude Sonnet 5', billed: 30, estimate: 0 },
    { name: 'Claude Opus 5.5', billed: 0, estimate: 16 },
    { name: 'Other Bedrock use', billed: 1.75, estimate: 0 }
  ]);
  assert.deepEqual(result.daily, [
    { date: '2026-11-29', billed: 130, estimate: 96 },
    { date: '2026-11-30', billed: 26.75, estimate: 30 }
  ]);
  close(result.totals.billed, 156.75);
  assert.equal(result.totals.estimate, 126);
});

test('a billed model the price table lacks keeps its id as its name', () => {
  const bill = { readAt: NOW, requests: 2, truncated: false, usage: { [SONNET_5]: { '2026-11-30': 3 } } };
  const estimate = { totals: { cost: 0 }, daily: [{ date: '2026-11-30', cost: 0 }], byModel: [] };
  assert.deepEqual(compare(bill, estimate, null).byModel, [{ name: 'claude-sonnet-5', billed: 3, estimate: 0 }]);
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
