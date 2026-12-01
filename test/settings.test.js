import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { readBedrockSettings } from '../src/settings.js';

const homeWith = (settings) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'home-'));
  if (settings !== undefined) {
    fs.mkdirSync(path.join(home, '.claude'));
    fs.writeFileSync(path.join(home, '.claude', 'settings.json'), JSON.stringify(settings));
  }
  return home;
};

test('region and rate scope come from the Claude Code settings', () => {
  const home = homeWith({
    env: {
      CLAUDE_CODE_USE_BEDROCK: '1',
      AWS_REGION: 'ap-southeast-2',
      AWS_PROFILE: 'work',
      ANTHROPIC_DEFAULT_OPUS_MODEL: 'au.anthropic.claude-opus-5-5[1m]',
      ANTHROPIC_DEFAULT_FABLE_MODEL: 'global.anthropic.claude-fable-5-2[1m]',
      ANTHROPIC_SMALL_FAST_MODEL: 'anthropic.claude-haiku-5-5-v1:0'
    }
  });
  assert.deepEqual(readBedrockSettings(home), {
    profile: 'work',
    region: 'ap-southeast-2',
    scopes: { 'claude-opus-5-5': 'regional', 'claude-fable-5-2': 'global', 'claude-haiku-5-5': 'regional' },
    defaultScope: 'regional'
  });
  fs.rmSync(home, { recursive: true });
});

test('every profile global makes global the default for models not named', () => {
  const home = homeWith({ env: { ANTHROPIC_MODEL: 'global.anthropic.claude-fable-5-2' } });
  assert.equal(readBedrockSettings(home).defaultScope, 'global');
  fs.rmSync(home, { recursive: true });
});

test('defaults with no settings, no env block, or a region that is not one', () => {
  const expected = { profile: 'default', region: 'us-east-1', scopes: {}, defaultScope: 'regional' };
  for (const settings of [undefined, {}, { env: { AWS_REGION: '../../etc' } }]) {
    const home = homeWith(settings);
    assert.deepEqual(readBedrockSettings(home), expected);
    fs.rmSync(home, { recursive: true });
  }
});
