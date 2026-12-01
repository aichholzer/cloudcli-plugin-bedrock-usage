import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { buildRateTable, costOf, createRateLoader, modelKey, parseUsageType, ratesFor } from '../src/pricing.js';
import { FABLE, close, offerOf } from './fixtures.js';

test('one key for every spelling of a model', () => {
  for (const name of [
    'Claude Fable 5.2',
    'claude-fable-5-2',
    'us.anthropic.claude-fable-5-2[1m]',
    'global.anthropic.claude-fable-5-2',
    'anthropic.claude-fable-5-2-v1:0'
  ]) {
    assert.equal(modelKey(name), 'claude-fable-5-2');
  }
  assert.equal(modelKey('claude-sonnet-4-5-20250929'), modelKey('Claude Sonnet 4.5'));
  assert.equal(modelKey('anthropic.claude-haiku-4-5-20251001-v1:0'), modelKey('Claude Haiku 4.5'));
  assert.notEqual(modelKey('Claude Fable 5'), modelKey('Claude Fable 5.2'));
});

test('usage types of both naming schemes', () => {
  const parse = (suffix) => parseUsageType(`USE1-MP:USE1_${suffix}-Units`);
  assert.deepEqual(parse('input_tokens_standard'), { token: 'input', scope: 'regional', context: 'standard' });
  assert.deepEqual(parse('cache_write_tokens_1h_long_ctx_global_standard'), {
    token: 'cacheWrite1h',
    scope: 'global',
    context: 'long'
  });
  assert.deepEqual(parse('cache_read_tokens_long_ctx_standard'), {
    token: 'cacheRead',
    scope: 'regional',
    context: 'long'
  });
  assert.deepEqual(parse('OutputTokenCount'), { token: 'output', scope: 'regional', context: 'standard' });
  assert.deepEqual(parse('CacheWrite1hInputTokenCount_Global'), {
    token: 'cacheWrite1h',
    scope: 'global',
    context: 'standard'
  });
  assert.deepEqual(parse('CacheReadInputTokenCount'), { token: 'cacheRead', scope: 'regional', context: 'standard' });
});

test('usage types of other tiers and other products are left out', () => {
  for (const suffix of [
    'input_tokens_batch',
    'output_tokens_global_batch',
    'InputTokenCount_Batch',
    'OutputTokenCount_LatencyOptimized',
    'input_tokens_1h_standard',
    'Reserved_1Month_InputTPM_Geo',
    'ProvisionedThroughput_NoCommit_ModelUnits_Usage'
  ]) {
    assert.equal(parseUsageType(`USE1-MP:USE1_${suffix}-Units`), null, suffix);
  }
  assert.equal(parseUsageType('input_tokens_standard'), null);
});

test('rate table in USD per million tokens', () => {
  const table = buildRateTable(offerOf([...FABLE, ['Claude Old', 'InputTokenCount', 0.003, '1K tokens']]));
  const fable = table.models['claude-fable-5-2'];
  assert.equal(fable.name, 'Claude Fable 5.2');
  assert.equal(fable.effective, '2026-11-01T00:00:00Z');
  assert.deepEqual(fable.rates['regional/standard'], {
    input: 8.8,
    output: 44,
    cacheRead: 0.22,
    cacheWrite5m: 11,
    cacheWrite1h: 17.6
  });
  assert.equal(fable.rates['global/standard'].cacheRead, 0.2);
  assert.equal(table.models['claude-old'].rates['regional/standard'].input, 3);
  assert.equal(table.version, '20261123095841');
});

test('a usage type with two prices has no rate', () => {
  const table = buildRateTable(
    offerOf([
      ['Claude Twice', 'InputTokenCount', 8],
      ['Claude Twice', 'InputTokenCount', 22.04],
      ['Claude Twice', 'InputTokenCount', 8],
      ['Claude Twice', 'OutputTokenCount', 24],
      ['Claude Twice', 'OutputTokenCount', 24]
    ])
  );
  const rates = table.models['claude-twice'].rates['regional/standard'];
  assert.equal(rates.input, null);
  assert.equal(rates.output, 24);
  assert.equal(costOf(rates, { input: 1, output: 1 }), null);
});

test('rates by scope, and long-context rates above 200,000 prompt tokens', () => {
  const table = buildRateTable(
    offerOf([
      ...FABLE,
      ['Claude Haiku 5.5', 'input_tokens_standard', 0.11],
      ['Claude Haiku 5.5', 'input_tokens_long_ctx_standard', 0.55]
    ])
  );
  assert.equal(ratesFor(table, 'claude-fable-5-2', 'regional', 1000).input, 8.8);
  assert.equal(ratesFor(table, 'claude-fable-5-2', 'global', 1000).input, 8);
  assert.equal(ratesFor(table, 'claude-fable-5-2', 'regional', 900_000).input, 8.8);
  assert.equal(ratesFor(table, 'claude-haiku-5-5', 'regional', 200_000).input, 0.11);
  assert.equal(ratesFor(table, 'claude-haiku-5-5', 'regional', 200_001).input, 0.55);
  assert.equal(ratesFor(table, 'claude-haiku-5-5', 'global', 1000), null);
  assert.equal(ratesFor(table, 'claude-unknown-9', 'regional', 1000), null);
  assert.equal(ratesFor(null, 'claude-fable-5-2', 'regional', 1000), null);
});

test('cost of a token count', () => {
  const rates = buildRateTable(offerOf(FABLE)).models['claude-fable-5-2'].rates['regional/standard'];
  const tokens = {
    input: 1_000_000,
    output: 100_000,
    cacheRead: 10_000_000,
    cacheWrite5m: 200_000,
    cacheWrite1h: 50_000
  };
  close(costOf(rates, tokens), 8.8 + 4.4 + 2.2 + 2.2 + 0.88);
  close(costOf(rates, { input: 0, output: 0, cacheRead: 0, cacheWrite5m: 0, cacheWrite1h: 0 }), 0);
  assert.equal(costOf(null, tokens), null);
  const { cacheWrite1h, ...withoutOneHour } = rates;
  assert.equal(costOf(withoutOneHour, tokens), null);
  close(costOf(withoutOneHour, { ...tokens, cacheWrite1h: 0 }), 8.8 + 4.4 + 2.2 + 2.2);
});

test('rates are fetched once a day and kept on disk', async () => {
  const cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rates-'));
  let now = 1_000_000;
  let fetches = 0;
  const fetch = async () => {
    fetches += 1;
    return offerOf(FABLE);
  };
  const load = createRateLoader({ cacheDir, fetch, now: () => now });

  assert.equal((await load('us-east-1')).table.models['claude-fable-5-2'].name, 'Claude Fable 5.2');
  now += 23 * 60 * 60 * 1000;
  await load('us-east-1');
  assert.equal(fetches, 1);

  const restarted = createRateLoader({ cacheDir, fetch, now: () => now });
  assert.equal((await restarted('us-east-1')).fetchedAt, 1_000_000);
  assert.equal(fetches, 1);

  now += 2 * 60 * 60 * 1000;
  await restarted('us-east-1');
  assert.equal(fetches, 2);
  fs.rmSync(cacheDir, { recursive: true });
});

test('a failed fetch keeps the last table and is retried after five minutes', async () => {
  const cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rates-'));
  let now = 1_000_000;
  let fetches = 0;
  let fail = false;
  const fetch = async () => {
    fetches += 1;
    if (fail) {
      throw new Error('AWS price list answered HTTP 503 for us-east-1');
    }
    return offerOf(FABLE);
  };
  const load = createRateLoader({ cacheDir, fetch, now: () => now });
  await load('us-east-1');

  fail = true;
  now += 25 * 60 * 60 * 1000;
  const stale = await load('us-east-1');
  assert.equal(stale.error, 'AWS price list answered HTTP 503 for us-east-1');
  assert.equal(stale.fetchedAt, 1_000_000);
  assert.ok(stale.table.models['claude-fable-5-2']);

  now += 60 * 1000;
  await load('us-east-1');
  assert.equal(fetches, 2);

  fail = false;
  now += 5 * 60 * 1000;
  const fresh = await load('us-east-1');
  assert.equal(fetches, 3);
  assert.equal(fresh.error, null);
  fs.rmSync(cacheDir, { recursive: true });
});

test('a price file with no token rates is an error', async () => {
  const cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rates-'));
  const load = createRateLoader({ cacheDir, fetch: async () => ({ products: {}, terms: {} }), now: () => 1 });
  const state = await load('eu-north-1');
  assert.equal(state.table, null);
  assert.equal(state.error, 'the AWS price list for eu-north-1 holds no token rates');
  fs.rmSync(cacheDir, { recursive: true });
});
