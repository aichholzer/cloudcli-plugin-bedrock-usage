import fs from 'node:fs';
import path from 'node:path';

import { modelKey } from './pricing.js';

const REGION = /^[a-z]{2}(-[a-z]+)+-\d+$/;
const MODEL_VARIABLE = /^ANTHROPIC_(DEFAULT_[A-Z]+_|SMALL_FAST_)?MODEL$/;

/**
 * Where Claude Code sends its Bedrock requests, read from `~/.claude/settings.json`.
 *
 * A transcript records the model and no inference profile. The profile in the
 * settings decides the rate: `global.` profiles bill at the global rate, and
 * every other profile or model id bills at the regional rate.
 */
export const readBedrockSettings = (home) => {
  let env = {};
  try {
    env = JSON.parse(fs.readFileSync(path.join(home, '.claude', 'settings.json'), 'utf8')).env ?? {};
  } catch {
    // No settings file. The defaults below apply.
  }
  const scopes = {};
  for (const [name, value] of Object.entries(env)) {
    if (MODEL_VARIABLE.test(name) && typeof value === 'string' && value) {
      scopes[modelKey(value)] = value.startsWith('global.') ? 'global' : 'regional';
    }
  }
  const configured = Object.values(scopes);
  return {
    profile: typeof env.AWS_PROFILE === 'string' && env.AWS_PROFILE ? env.AWS_PROFILE : 'default',
    region: REGION.test(env.AWS_REGION ?? '') ? env.AWS_REGION : 'us-east-1',
    scopes,
    defaultScope: configured.length > 0 && configured.every((scope) => scope === 'global') ? 'global' : 'regional'
  };
};

const BEDROCK_HOST = /^bedrock-(?:runtime|mantle)\.([a-z0-9-]+)\./;
const CODEX_BEDROCK = ['amazon-bedrock', 'amazon-bedrock-runtime'];

const read = (file) => {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return '';
  }
};

/**
 * Which Codex model providers are Amazon Bedrock: a function from a provider
 * id to its region, or to null for a provider that is something else.
 *
 * Codex has two built-in Bedrock providers, `amazon-bedrock` and
 * `amazon-bedrock-runtime`. Their region is `region` under
 * `[model_providers.<id>.aws]` in `~/.codex/config.toml`, then `AWS_REGION` in
 * `~/.codex/.env`, then `us-east-1`. A provider the config defines is Bedrock
 * when its `base_url` is a Bedrock endpoint, and the endpoint names the region.
 *
 * A rollout records the provider id alone. A session from before a change of
 * region is priced with the region set now.
 */
export const readCodexProviders = (home) => {
  // Table headers and quoted string values are all this needs from the TOML.
  const tables = {};
  let table = '';
  for (const line of read(path.join(home, '.codex', 'config.toml')).split('\n')) {
    const header = line.match(/^\s*\[([^\]]+)\]\s*$/);
    if (header) {
      table = header[1].replace(/["'\s]/g, '');
      continue;
    }
    const pair = line.match(/^\s*([A-Za-z0-9_-]+)\s*=\s*["']([^"']*)["']/);
    if (pair) {
      (tables[table] ??= {})[pair[1]] = pair[2];
    }
  }
  const fromEnv = read(path.join(home, '.codex', '.env')).match(
    /^\s*(?:export\s+)?AWS_REGION\s*=\s*["']?([a-z0-9-]+)/m
  )?.[1];

  return (provider) => {
    if (CODEX_BEDROCK.includes(provider)) {
      const region =
        tables[`model_providers.${provider}.aws`]?.region ??
        tables['model_providers.amazon-bedrock.aws']?.region ??
        fromEnv;
      return REGION.test(region ?? '') ? region : 'us-east-1';
    }
    let host = '';
    try {
      host = new URL(tables[`model_providers.${provider}`]?.base_url ?? '').hostname;
    } catch {
      // No such provider in the config, or a base_url that is no URL.
    }
    const region = host.match(BEDROCK_HOST)?.[1];
    return region && REGION.test(region) ? region : null;
  };
};
