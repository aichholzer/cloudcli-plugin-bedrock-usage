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
