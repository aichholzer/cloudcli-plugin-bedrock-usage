import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { aggregate } from '../src/history.js';
import { buildRateTable, costOf, createRateLoader, modelKey, parseUsageType, ratesFor } from '../src/pricing.js';
import { readCodexProviders } from '../src/settings.js';
import { FABLE, close, offerOf } from './fixtures.js';

/** OpenAI GPT-6.1 Sol as published for us-east-1 on 2026-11-23. */
const SOL = [
  ['OpenAI GPT-6.1 Sol', 'input_tokens_standard', 2.2],
  ['OpenAI GPT-6.1 Sol', 'output_tokens_standard', 11],
  ['OpenAI GPT-6.1 Sol', 'cache_read_tokens_standard', 0.11],
  ['OpenAI GPT-6.1 Sol', 'cache_write_tokens_30m_standard', 2.75],
  ['OpenAI GPT-6.1 Sol', 'input_tokens_global_standard', 2],
  ['OpenAI GPT-6.1 Sol', 'output_tokens_global_standard', 10],
  ['OpenAI GPT-6.1 Sol', 'cache_read_tokens_global_standard', 0.1],
  ['OpenAI GPT-6.1 Sol', 'cache_write_tokens_30m_global_standard', 2.5],
  ['OpenAI GPT-6.1 Sol', 'input_tokens_long_ctx_standard', 4.4],
  ['OpenAI GPT-6.1 Sol', 'output_tokens_long_ctx_standard', 16.5],
  ['OpenAI GPT-6.1 Sol', 'input_tokens_ultrafast', 13.2]
];

test('an OpenAI model has one key, with its provider, in the price file and in a Codex model id', () => {
  for (const name of [
    'OpenAI GPT-6.1 Sol',
    'openai.gpt-6.1-sol',
    'us.openai.gpt-6.1-sol',
    'global.openai.gpt-6.1-sol'
  ]) {
    assert.equal(modelKey(name), 'openai-gpt-6-1-sol');
  }
  // The same model on OpenAI's own API has no provider in its id, and no Bedrock price.
  assert.equal(modelKey('gpt-6.1-sol'), 'gpt-6-1-sol');
});

test('usage types of OpenAI models', () => {
  const parse = (suffix) => parseUsageType(`USE1-MP:USE1_${suffix}-Units`);
  assert.deepEqual(parse('cache_write_tokens_30m_global_standard'), {
    token: 'cacheWrite30m',
    scope: 'global',
    context: 'standard'
  });
  assert.deepEqual(parse('cached_input_tokens_long_ctx_standard'), {
    token: 'cacheRead',
    scope: 'regional',
    context: 'long'
  });
  assert.equal(parse('input_tokens_ultrafast'), null);
  assert.equal(parse('cache_read_tokens_30m_standard'), null);
});

test('OpenAI rates, a thirty-minute cache write, and long context above 272,000 prompt tokens', () => {
  const table = buildRateTable(offerOf(SOL));
  const standard = ratesFor(table, 'us.openai.gpt-6.1-sol', 'regional', 272_000);
  assert.deepEqual(standard, { input: 2.2, output: 11, cacheRead: 0.11, cacheWrite30m: 2.75 });
  assert.equal(ratesFor(table, 'us.openai.gpt-6.1-sol', 'regional', 272_001).input, 4.4);
  assert.equal(ratesFor(table, 'global.openai.gpt-6.1-sol', 'global', 1000).cacheWrite30m, 2.5);
  const tokens = {
    input: 1_000_000,
    output: 100_000,
    cacheRead: 10_000_000,
    cacheWrite5m: 0,
    cacheWrite1h: 0,
    cacheWrite30m: 2_000_000
  };
  close(costOf(standard, tokens), 2.2 + 1.1 + 1.1 + 5.5);
  // A Claude record has no thirty-minute write, and an OpenAI model no five-minute rate.
  assert.equal(costOf(standard, { ...tokens, cacheWrite5m: 1 }), null);
});

test('a rate table kept by an older parser is fetched again', async () => {
  const cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rates-'));
  fs.writeFileSync(
    path.join(cacheDir, 'rates-us-east-1.json'),
    JSON.stringify({ fetchedAt: 1_000_000, table: { models: { stale: {} } } })
  );
  let fetches = 0;
  const load = createRateLoader({
    cacheDir,
    now: () => 1_000_001,
    fetch: async () => {
      fetches += 1;
      return offerOf(SOL);
    }
  });
  const state = await load('us-east-1');
  assert.equal(fetches, 1);
  assert.ok(state.table.models['openai-gpt-6-1-sol']);
  fs.rmSync(cacheDir, { recursive: true });
});

// ── Which Codex providers are Bedrock ──────────────────────────────────

const codexHome = (config, env) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'home-'));
  fs.mkdirSync(path.join(home, '.codex'));
  if (config !== undefined) {
    fs.writeFileSync(path.join(home, '.codex', 'config.toml'), config);
  }
  if (env !== undefined) {
    fs.writeFileSync(path.join(home, '.codex', '.env'), env);
  }
  return home;
};

test("Codex's built-in Bedrock providers, with the region from the config", () => {
  const home = codexHome(
    [
      'model_provider = "amazon-bedrock-runtime"',
      'model = "global.openai.gpt-6-astra"',
      '',
      '[model_providers.amazon-bedrock.aws]',
      'region = "us-east-2"',
      '',
      '[mcp_servers.browser]',
      'command = "/usr/bin/node"'
    ].join('\n')
  );
  const regionOf = readCodexProviders(home);
  assert.equal(regionOf('amazon-bedrock'), 'us-east-2');
  assert.equal(regionOf('amazon-bedrock-runtime'), 'us-east-2');
  assert.equal(regionOf('openai'), null);
  assert.equal(regionOf('ollama'), null);
  assert.equal(regionOf(undefined), null);
  fs.rmSync(home, { recursive: true });
});

test('the region falls back to AWS_REGION in the Codex env file, then to us-east-1', () => {
  const withEnv = codexHome(
    'model_provider = "amazon-bedrock"\n',
    'AWS_BEARER_TOKEN_BEDROCK=abc\nAWS_REGION="ap-southeast-2"\n'
  );
  assert.equal(readCodexProviders(withEnv)('amazon-bedrock'), 'ap-southeast-2');
  fs.rmSync(withEnv, { recursive: true });

  const own = codexHome(
    '[model_providers.amazon-bedrock-runtime.aws]\nregion = "eu-west-1"\n',
    'AWS_REGION=ap-southeast-2\n'
  );
  assert.equal(readCodexProviders(own)('amazon-bedrock-runtime'), 'eu-west-1');
  assert.equal(readCodexProviders(own)('amazon-bedrock'), 'ap-southeast-2');
  fs.rmSync(own, { recursive: true });

  const bare = codexHome(undefined);
  assert.equal(readCodexProviders(bare)('amazon-bedrock-runtime'), 'us-east-1');
  fs.rmSync(bare, { recursive: true });
});

test('a provider the config defines is Bedrock when its base_url is a Bedrock endpoint', () => {
  const home = codexHome(
    [
      '[model_providers.mantle]',
      'name = "Bedrock Mantle"',
      'base_url = "https://bedrock-mantle.us-west-2.api.aws/openai/v1"',
      '',
      '[model_providers.runtime]',
      "base_url = 'https://bedrock-runtime.eu-central-1.amazonaws.com/openai/v1'",
      '',
      '[model_providers.gateway]',
      'base_url = "https://llm.example.com/v1"'
    ].join('\n')
  );
  const regionOf = readCodexProviders(home);
  assert.equal(regionOf('mantle'), 'us-west-2');
  assert.equal(regionOf('runtime'), 'eu-central-1');
  assert.equal(regionOf('gateway'), null);
  assert.equal(regionOf('missing'), null);
  fs.rmSync(home, { recursive: true });
});

// ── Codex in the totals ────────────────────────────────────────────────

const NOW = Date.parse('2026-12-01T02:00:00Z');
const TS = Date.parse('2026-12-01T01:00:00Z');
const codexRecord = (
  id,
  model,
  provider,
  { input = 0, output = 0, cacheRead = 0, written = 0, tier = 'standard' } = {}
) => [id, TS, model, input, output, cacheRead, 0, 0, tier, written, provider];

const run = (codexFiles, claudeFiles = {}) =>
  aggregate({
    files: claudeFiles,
    codex: {
      files: codexFiles,
      regionOf: (provider) =>
        ({ 'amazon-bedrock-runtime': 'ap-southeast-2', 'amazon-bedrock': 'us-east-1' })[provider] ?? null,
      tables: { 'ap-southeast-2': buildRateTable(offerOf(SOL)), 'us-east-1': buildRateTable(offerOf(SOL)) }
    },
    days: 3,
    now: NOW,
    timeZone: 'UTC',
    table: buildRateTable(offerOf(FABLE)),
    settings: { region: 'us-east-1', scopes: {}, defaultScope: 'regional' },
    home: '/home/u'
  });

test('a Codex session counts when its provider is Bedrock, at the rate its model id names', () => {
  const result = run({
    'a.jsonl': {
      cwd: '/home/u/projects/app',
      session: 'thread-1',
      records: [
        // Prompts stay under 272,000 tokens: these are priced at the standard rates.
        codexRecord('resp_1', 'global.openai.gpt-6.1-sol', 'amazon-bedrock-runtime', {
          input: 100_000,
          written: 100_000
        }),
        codexRecord('resp_2', 'us.openai.gpt-6.1-sol', 'amazon-bedrock-runtime', { output: 1_000_000 })
      ]
    },
    'b.jsonl': {
      cwd: '/home/u/projects/app',
      session: 'thread-1',
      records: [codexRecord('resp_3', 'openai.gpt-6.1-sol', 'amazon-bedrock', { cacheRead: 200_000 })]
    },
    'c.jsonl': {
      cwd: '/home/u/projects/other',
      session: 'thread-9',
      records: [
        codexRecord('resp_4', 'gpt-6.1-sol', 'openai', { output: 1_000_000 }),
        codexRecord('resp_5', 'gpt-6.1-sol', 'openai', { output: 1_000_000 })
      ]
    }
  });
  // Global input and cache write, regional output, regional cache read.
  close(result.totals.cost, 0.2 + 0.25 + 11 + 0.022);
  assert.equal(result.totals.responses, 3);
  assert.equal(result.totals.sessions, 1);
  assert.equal(result.totals.tokens.cacheWrite30m, 100_000);
  assert.deepEqual(result.codexLeftOut, { responses: 2, sessions: 1 });
  assert.deepEqual(
    result.byProject.map((p) => p.project),
    ['~/projects/app']
  );
  assert.equal(result.byModel.length, 1);
  assert.deepEqual(
    [result.byModel[0].name, result.byModel[0].region, result.byModel[0].scope],
    ['OpenAI GPT-6.1 Sol', 'ap-southeast-2', 'global']
  );
  assert.deepEqual(
    result.byTool.map((t) => [t.tool, t.responses]),
    [['Codex', 3]]
  );
});

test('Codex and Claude Code in one folder are one project, and two tools', () => {
  const result = run(
    {
      'a.jsonl': {
        cwd: '/home/u/projects/app',
        session: 'thread-1',
        records: [codexRecord('resp_1', 'us.openai.gpt-6.1-sol', 'amazon-bedrock-runtime', { output: 1_000_000 })]
      }
    },
    {
      [path.join('-home-u-projects-app', 'a.jsonl')]: {
        cwd: '/home/u/projects/app',
        records: [['msg_1', TS, 'claude-fable-5-2', 0, 1_000_000, 0, 0, 0, 'standard']]
      }
    }
  );
  close(result.totals.cost, 11 + 44);
  assert.deepEqual(
    result.byProject.map((p) => [p.project, p.responses]),
    [['~/projects/app', 2]]
  );
  assert.deepEqual(
    result.byTool.map((t) => [t.tool, t.cost]),
    [
      ['Claude Code', 44],
      ['Codex', 11]
    ]
  );
  assert.equal(result.totals.sessions, 2);
  assert.deepEqual(result.codexLeftOut, { responses: 0, sessions: 0 });
});

test('a Codex response on a tier other than standard, or of a model with no rate, is unpriced', () => {
  const result = run({
    'a.jsonl': {
      cwd: null,
      session: 'thread-1',
      records: [
        codexRecord('resp_1', 'us.openai.gpt-6.1-sol', 'amazon-bedrock-runtime', { output: 5, tier: 'priority' }),
        codexRecord('resp_2', 'openai.gpt-daybreak-blue-5.6-sol', 'amazon-bedrock', { output: 7 })
      ]
    }
  });
  assert.equal(result.totals.cost, 0);
  assert.equal(result.totals.unpricedResponses, 2);
  assert.equal(result.totals.tokens.output, 12);
  assert.equal(result.byProject[0].project, 'Codex, no folder recorded');
});
