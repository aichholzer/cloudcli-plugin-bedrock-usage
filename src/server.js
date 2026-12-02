import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

import { readCredentials } from './aws.js';
import { BILL_DAYS, BILL_VERSION, billError, compare, readBill } from './billed.js';
import { parseRollout } from './codex.js';
import { aggregate } from './history.js';
import { createRateLoader, offerUrl } from './pricing.js';
import { readBedrockSettings, readCodexProviders } from './settings.js';
import { parseClaude, refreshIndex } from './transcripts.js';

const HOME = os.homedir();
const TRANSCRIPTS = path.join(HOME, '.claude', 'projects');
const ROLLOUTS = path.join(HOME, '.codex', 'sessions');
const CACHE_DIR = path.join(HOME, '.cache', 'cloudcli-plugin-bedrock-usage');
const INDEX_FILE = path.join(CACHE_DIR, 'transcripts.json');
const BILL_FILE = path.join(CACHE_DIR, 'bill.json');
const INDEX_VERSION = 1;

const loadRates = createRateLoader({ cacheDir: CACHE_DIR });

const writeCache = (file, value) => {
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  fs.writeFileSync(`${file}.tmp`, JSON.stringify(value));
  fs.renameSync(`${file}.tmp`, file);
};

// ── Transcript index ───────────────────────────────────────────────────
//
// Reading every transcript takes about ten seconds per gigabyte. The index
// keeps each file's responses on disk, keyed by size and mtime, and a refresh
// reads only the files that changed. `files` holds the Claude Code
// transcripts and `codex` the Codex rollouts.

const readIndex = () => {
  try {
    const index = JSON.parse(fs.readFileSync(INDEX_FILE, 'utf8'));
    if (index.version === INDEX_VERSION) {
      return { codex: {}, ...index };
    }
  } catch {
    // No index yet, or an unreadable one. The first refresh builds it.
  }
  return { version: INDEX_VERSION, files: {}, codex: {} };
};

const index = readIndex();
let scannedAt = null;
let refreshing = null;

const refresh = () => {
  refreshing ??= Promise.all([
    refreshIndex(TRANSCRIPTS, index.files, parseClaude),
    refreshIndex(ROLLOUTS, index.codex, parseRollout)
  ])
    .then((changes) => {
      scannedAt = Date.now();
      if (changes.some(Boolean)) {
        writeCache(INDEX_FILE, index);
      }
    })
    .finally(() => {
      refreshing = null;
    });
  return refreshing;
};

// ── The bill ───────────────────────────────────────────────────────────
//
// A read of Cost Explorer costs USD 0.01 per request. It happens on POST
// /billed only, which the tab sends when its button is pressed. GET /usage
// shows the last read from disk and never calls AWS.

const cachedBill = () => {
  try {
    const bill = JSON.parse(fs.readFileSync(BILL_FILE, 'utf8'));
    return bill.version === BILL_VERSION ? bill : null;
  } catch {
    return null;
  }
};

const refreshBill = async () => {
  const { profile } = readBedrockSettings(HOME);
  const credentials = readCredentials(HOME, profile);
  if (!credentials) {
    return {
      error: `The ${profile} profile has no access key in ~/.aws/credentials. Reading the bill needs static keys.`
    };
  }
  try {
    writeCache(BILL_FILE, await readBill({ credentials }));
    return { ok: true };
  } catch (err) {
    return { error: billError(err, profile) };
  }
};

// ── GET /usage ─────────────────────────────────────────────────────────

const zoneOf = (requested) => {
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone: requested || undefined }).resolvedOptions().timeZone;
  } catch {
    return new Intl.DateTimeFormat('en-US').resolvedOptions().timeZone;
  }
};

const usage = async (params) => {
  const days = Math.min(Math.max(Math.trunc(Number(params.get('days'))) || 30, 1), 366);
  const settings = readBedrockSettings(HOME);
  const regionOf = readCodexProviders(HOME);
  const [rates] = await Promise.all([loadRates(settings.region), refresh()]);

  // Codex can be set to another region than Claude Code. Each region has its own price file.
  const providers = Object.values(index.codex).flatMap((file) => file.records.map((record) => record[10]));
  const codexRegions = [...new Set(providers.map(regionOf).filter(Boolean))];
  const codexRates = await Promise.all(codexRegions.map((region) => loadRates(region)));
  const codex = {
    files: index.codex,
    regionOf,
    tables: Object.fromEntries(codexRegions.map((region, i) => [region, codexRates[i].table]))
  };

  const files = Object.values(index.files);
  const common = { files: index.files, codex, table: rates.table, settings, home: HOME };
  const bill = cachedBill();
  return {
    ...aggregate({ ...common, days, now: Date.now(), timeZone: zoneOf(params.get('tz')) }),
    // The bill is in UTC days. The estimate beside it covers the same days,
    // ending on the last day the bill holds a charge for.
    billed: bill
      ? compare(
          bill,
          aggregate({
            ...common,
            days: Math.min(days, BILL_DAYS),
            now: Date.parse(`${bill.to}T23:59:59Z`),
            timeZone: 'UTC'
          }),
          rates.table
        )
      : null,
    pricing: {
      profile: settings.profile,
      region: settings.region,
      defaultScope: settings.defaultScope,
      source: offerUrl(settings.region),
      version: rates.table?.version ?? null,
      published: rates.table?.published ?? null,
      fetchedAt: rates.fetchedAt || null,
      error: rates.error ?? codexRates.find((loaded) => loaded.error)?.error ?? null,
      codexRegions
    },
    transcripts: {
      files: files.length,
      codexFiles: Object.keys(index.codex).length,
      responses: files.reduce((sum, file) => sum + file.records.length, 0),
      scannedAt
    }
  };
};

// ── HTTP wiring ────────────────────────────────────────────────────────

const server = http.createServer(async (req, res) => {
  res.setHeader('Content-Type', 'application/json');
  try {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (req.method === 'GET' && url.pathname === '/usage') {
      res.end(JSON.stringify(await usage(url.searchParams)));
      return;
    }
    if (req.method === 'POST' && url.pathname === '/billed') {
      // A failed read answers 200 with `error`: the host shows only the status of a failed call.
      res.end(JSON.stringify(await refreshBill()));
      return;
    }
    res.writeHead(404);
    res.end(JSON.stringify({ error: 'Not found' }));
  } catch (err) {
    process.stderr.write(`[bedrock-usage] ${err?.stack ?? err}\n`);
    res.writeHead(500);
    res.end(JSON.stringify({ error: err?.message ?? 'Internal error' }));
  }
});

server.listen(0, '127.0.0.1', () => {
  // The host waits for this line on stdout.
  console.log(JSON.stringify({ ready: true, port: server.address().port }));
  // Build the index before the tab is first opened.
  refresh().catch((err) => process.stderr.write(`[bedrock-usage] first scan failed: ${err?.message}\n`));
});
