import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

import { aggregate } from './history.js';
import { createRateLoader, offerUrl } from './pricing.js';
import { readBedrockSettings } from './settings.js';
import { refreshIndex } from './transcripts.js';

const HOME = os.homedir();
const TRANSCRIPTS = path.join(HOME, '.claude', 'projects');
const CACHE_DIR = path.join(HOME, '.cache', 'cloudcli-plugin-bedrock-usage');
const INDEX_FILE = path.join(CACHE_DIR, 'transcripts.json');
const INDEX_VERSION = 1;

const loadRates = createRateLoader({ cacheDir: CACHE_DIR });

// ── Transcript index ───────────────────────────────────────────────────
//
// Reading every transcript takes about ten seconds per gigabyte. The index
// keeps each file's responses on disk, keyed by size and mtime, and a refresh
// reads only the files that changed.

const readIndex = () => {
  try {
    const index = JSON.parse(fs.readFileSync(INDEX_FILE, 'utf8'));
    if (index.version === INDEX_VERSION) {
      return index;
    }
  } catch {
    // No index yet, or an unreadable one. The first refresh builds it.
  }
  return { version: INDEX_VERSION, files: {} };
};

const index = readIndex();
let scannedAt = null;
let refreshing = null;

const refresh = () => {
  refreshing ??= refreshIndex(TRANSCRIPTS, index)
    .then((changed) => {
      scannedAt = Date.now();
      if (changed) {
        fs.mkdirSync(CACHE_DIR, { recursive: true });
        fs.writeFileSync(`${INDEX_FILE}.tmp`, JSON.stringify(index));
        fs.renameSync(`${INDEX_FILE}.tmp`, INDEX_FILE);
      }
    })
    .finally(() => {
      refreshing = null;
    });
  return refreshing;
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
  const [rates] = await Promise.all([loadRates(settings.region), refresh()]);
  const files = Object.values(index.files);
  return {
    ...aggregate({
      files: index.files,
      days,
      now: Date.now(),
      timeZone: zoneOf(params.get('tz')),
      table: rates.table,
      settings,
      home: HOME
    }),
    pricing: {
      region: settings.region,
      defaultScope: settings.defaultScope,
      source: offerUrl(settings.region),
      version: rates.table?.version ?? null,
      published: rates.table?.published ?? null,
      fetchedAt: rates.fetchedAt || null,
      error: rates.error
    },
    transcripts: {
      files: files.length,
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
