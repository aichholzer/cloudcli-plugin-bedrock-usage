import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/**
 * The static keys of a profile in `~/.aws/credentials`, or null when it has none.
 *
 * SSO, role, and `credential_process` profiles keep no keys in that file.
 */
export const readCredentials = (home, profile) => {
  let text;
  try {
    text = fs.readFileSync(path.join(home, '.aws', 'credentials'), 'utf8');
  } catch {
    return null;
  }
  const keys = {};
  let section = null;
  for (const line of text.split('\n')) {
    const header = line.match(/^\s*\[([^\]]+)\]\s*$/);
    if (header) {
      section = header[1].trim();
      continue;
    }
    const pair = line.match(/^\s*([a-z_]+)\s*=\s*(.*?)\s*$/);
    if (pair && section === profile) {
      keys[pair[1]] = pair[2];
    }
  }
  if (!keys.aws_access_key_id || !keys.aws_secret_access_key) {
    return null;
  }
  return {
    accessKeyId: keys.aws_access_key_id,
    secretAccessKey: keys.aws_secret_access_key,
    sessionToken: keys.aws_session_token ?? null
  };
};

const hmac = (key, data) => crypto.createHmac('sha256', key).update(data).digest();
const sha256 = (data) => crypto.createHash('sha256').update(data).digest('hex');

/** The Signature Version 4 `Authorization` header for a request to `/` with no query string. */
export const authorization = ({ method, headers, body, credentials, region, service, amzDate }) => {
  const signed = Object.fromEntries(Object.entries(headers).map(([name, value]) => [name.toLowerCase(), value]));
  const names = Object.keys(signed).sort();
  const canonical = [
    method,
    '/',
    '',
    names.map((name) => `${name}:${String(signed[name]).trim()}\n`).join(''),
    names.join(';'),
    sha256(body)
  ].join('\n');
  const day = amzDate.slice(0, 8);
  const scope = `${day}/${region}/${service}/aws4_request`;
  const toSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256(canonical)].join('\n');
  const key = [day, region, service, 'aws4_request'].reduce(
    (secret, part) => hmac(secret, part),
    `AWS4${credentials.secretAccessKey}`
  );
  const signature = hmac(key, toSign).toString('hex');
  return `AWS4-HMAC-SHA256 Credential=${credentials.accessKeyId}/${scope}, SignedHeaders=${names.join(';')}, Signature=${signature}`;
};

/**
 * One signed call to an AWS JSON 1.1 API. Throws an error carrying AWS's
 * message, with the exception name in `code`.
 */
export const awsJson = async ({ credentials, service, region, host, target, payload, now = Date.now() }) => {
  const body = JSON.stringify(payload);
  const headers = {
    'content-type': 'application/x-amz-json-1.1',
    host,
    'x-amz-date': new Date(now).toISOString().replace(/[:-]|\.\d{3}/g, ''),
    'x-amz-target': target
  };
  if (credentials.sessionToken) {
    headers['x-amz-security-token'] = credentials.sessionToken;
  }
  const auth = authorization({
    method: 'POST',
    headers,
    body,
    credentials,
    region,
    service,
    amzDate: headers['x-amz-date']
  });
  const { host: _host, ...sent } = headers;
  const res = await fetch(`https://${host}/`, {
    method: 'POST',
    headers: { ...sent, authorization: auth },
    body,
    signal: AbortSignal.timeout(30_000)
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw Object.assign(new Error(data.message ?? data.Message ?? `AWS answered HTTP ${res.status}`), {
      code: String(data.__type ?? '')
        .split('#')
        .pop()
    });
  }
  return data;
};
