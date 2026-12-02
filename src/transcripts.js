import fs from 'node:fs';
import path from 'node:path';

const num = (value) => (typeof value === 'number' && Number.isFinite(value) ? value : 0);

/**
 * The billable usage on one transcript line, or null when the line holds none.
 *
 * Claude Code writes one line per content block of a response, each with the
 * response's `usage` block. `id` is the response id, and it is the dedup key.
 */
export const parseLine = (line) => {
  if (!line.includes('"usage"')) {
    return null;
  }
  let entry;
  try {
    entry = JSON.parse(line);
  } catch {
    return null;
  }
  const message = entry?.message;
  const usage = message?.usage;
  if (entry.type !== 'assistant' || !usage || typeof message.model !== 'string' || message.model === '<synthetic>') {
    return null;
  }
  const ts = Date.parse(entry.timestamp);
  const id = message.id ?? entry.requestId ?? entry.uuid;
  if (!Number.isFinite(ts) || typeof id !== 'string') {
    return null;
  }
  const cacheWrite = num(usage.cache_creation_input_tokens);
  const cacheWrite1h = Math.min(num(usage.cache_creation?.ephemeral_1h_input_tokens), cacheWrite);
  return {
    id,
    ts,
    model: message.model,
    input: num(usage.input_tokens),
    output: num(usage.output_tokens),
    cacheRead: num(usage.cache_read_input_tokens),
    cacheWrite5m: cacheWrite - cacheWrite1h,
    cacheWrite1h,
    tier: typeof usage.service_tier === 'string' ? usage.service_tier : 'standard',
    cwd: typeof entry.cwd === 'string' ? entry.cwd : null
  };
};

/** Claude Code names a project folder after the session's working directory. */
export const projectSlug = (cwd) => cwd.replace(/[^a-zA-Z0-9]/g, '-');

/** Call `onLine` with each line of a file, read in chunks: a session file can run to tens of megabytes. */
export const eachLine = async (file, onLine) => {
  let rest = '';
  const stream = fs.createReadStream(file, { encoding: 'utf8', highWaterMark: 1 << 20 });
  for await (const chunk of stream) {
    const lines = (rest + chunk).split('\n');
    rest = lines.pop();
    lines.forEach(onLine);
  }
  onLine(rest);
};

/**
 * Every response in one transcript, counted once.
 *
 * The lines of one response can differ in `output_tokens` while it streams.
 * The largest count is the final one.
 */
export const parseTranscript = async (file, slug) => {
  const byId = new Map();
  let cwd = null;
  const take = (line) => {
    const record = parseLine(line);
    if (!record) {
      return;
    }
    if (!cwd && record.cwd && projectSlug(record.cwd) === slug) {
      cwd = record.cwd;
    }
    const seen = byId.get(record.id);
    if (!seen) {
      byId.set(record.id, record);
    } else if (record.output > seen.output) {
      byId.set(record.id, { ...record, ts: seen.ts });
    }
  };

  await eachLine(file, take);

  return {
    cwd,
    records: [...byId.values()].map((r) => [
      r.id,
      r.ts,
      r.model,
      r.input,
      r.output,
      r.cacheRead,
      r.cacheWrite5m,
      r.cacheWrite1h,
      r.tier
    ])
  };
};

const walk = async (dir, out) => {
  let entries;
  try {
    entries = await fs.promises.readdir(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      await walk(full, out);
    } else if (entry.isFile() && entry.name.endsWith('.jsonl')) {
      out.push(full);
    }
  }
  return out;
};

/** The reader for a Claude Code transcript at `rel`, a path under `~/.claude/projects`. */
export const parseClaude = (file, rel) => parseTranscript(file, rel.split(path.sep)[0]);

/**
 * Bring `files` up to date with the `.jsonl` files under `root`.
 *
 * `files` maps a path relative to `root` to `{ size, mtimeMs, ...parse(file, rel) }`.
 * A file is read again when its size or mtime changed. Returns true when
 * `files` changed.
 */
export const refreshIndex = async (root, files, parse) => {
  const found = new Set();
  let changed = false;
  for (const file of (await walk(root, [])).sort()) {
    const rel = path.relative(root, file);
    let stat;
    try {
      stat = await fs.promises.stat(file);
    } catch {
      continue;
    }
    found.add(rel);
    const known = files[rel];
    if (known && known.size === stat.size && known.mtimeMs === stat.mtimeMs) {
      continue;
    }
    try {
      files[rel] = { size: stat.size, mtimeMs: stat.mtimeMs, ...(await parse(file, rel)) };
      changed = true;
    } catch {
      // Unreadable now. The next refresh tries again.
    }
  }
  for (const rel of Object.keys(files)) {
    if (!found.has(rel)) {
      delete files[rel];
      changed = true;
    }
  }
  return changed;
};
