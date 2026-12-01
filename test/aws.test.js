import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { authorization, readCredentials } from '../src/aws.js';

const homeWith = (credentials) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'home-'));
  if (credentials !== undefined) {
    fs.mkdirSync(path.join(home, '.aws'));
    fs.writeFileSync(path.join(home, '.aws', 'credentials'), credentials);
  }
  return home;
};

test('static keys of the named profile', () => {
  const home = homeWith(
    [
      '[default]',
      'aws_access_key_id = AKIDDEFAULT',
      'aws_secret_access_key = default-secret',
      '',
      '[work]',
      'aws_access_key_id=AKIDWORK',
      'aws_secret_access_key = work/secret+with=signs',
      '',
      '[temporary]',
      'aws_access_key_id = ASIATEMP',
      'aws_secret_access_key = temp-secret',
      'aws_session_token = temp-token'
    ].join('\n')
  );
  assert.deepEqual(readCredentials(home, 'work'), {
    accessKeyId: 'AKIDWORK',
    secretAccessKey: 'work/secret+with=signs',
    sessionToken: null
  });
  assert.equal(readCredentials(home, 'temporary').sessionToken, 'temp-token');
  assert.equal(readCredentials(home, 'missing'), null);
  fs.rmSync(home, { recursive: true });
});

test('a profile with no keys, and a machine with no credentials file', () => {
  const home = homeWith('[sso]\nregion = us-east-1\n');
  assert.equal(readCredentials(home, 'sso'), null);
  fs.rmSync(home, { recursive: true });
  const empty = homeWith(undefined);
  assert.equal(readCredentials(empty, 'default'), null);
  fs.rmSync(empty, { recursive: true });
});

// "post-vanilla" from the AWS Signature Version 4 test suite.
test('Signature Version 4 matches the AWS test suite', () => {
  const header = authorization({
    method: 'POST',
    headers: { Host: 'example.amazonaws.com', 'X-Amz-Date': '20150830T123600Z' },
    body: '',
    credentials: { accessKeyId: 'AKIDEXAMPLE', secretAccessKey: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY' },
    region: 'us-east-1',
    service: 'service',
    amzDate: '20150830T123600Z'
  });
  assert.equal(
    header,
    'AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/service/aws4_request, ' +
      'SignedHeaders=host;x-amz-date, Signature=5da7c1a2acd57cee7505fc6676e4e544621c30862966e37dddb68e92efbe5d6b'
  );
});
