import { eachLine } from './transcripts.js';

const num = (value) => (typeof value === 'number' && Number.isFinite(value) ? value : 0);

// The line kinds that hold what is read here. A rollout's other lines hold the
// conversation, and are skipped before `JSON.parse`.
const WANTED = [
  '"session_meta"',
  '"turn_context"',
  '"thread_settings_applied"',
  '"token_usage_record"',
  '"token_count"'
];

/**
 * One response as an index record:
 * `[id, ts, model, input, output, cacheRead, 0, 0, tier, cacheWrite30m, provider]`.
 *
 * The first nine columns are those of a Claude Code record. Codex reports the
 * whole prompt as `input_tokens`, with the cached part and the part written to
 * the cache counted inside it, and reasoning inside `output_tokens`.
 */
const toRecord = (id, ts, usage, { model, tier, provider }) => {
  const cacheRead = num(usage.cached_input_tokens);
  const cacheWrite = num(usage.cache_write_input_tokens);
  return [
    id,
    ts,
    model ?? 'unknown',
    Math.max(num(usage.input_tokens) - cacheRead - cacheWrite, 0),
    num(usage.output_tokens),
    cacheRead,
    0,
    0,
    tier === 'default' ? 'standard' : tier,
    cacheWrite,
    provider
  ];
};

/**
 * Every response in one Codex rollout, counted once: `{ cwd, session, records }`.
 *
 * A `token_usage_record` line holds one response and its response id. A
 * rollout from a Codex that wrote none has `token_count` events with the same
 * numbers and no id. Model, provider, and service tier are those of the last
 * `thread_settings_applied` or `turn_context` before the response. `session`
 * is the root session: a subagent's rollout names its parent's.
 */
export const parseRollout = async (file) => {
  const state = { model: null, tier: 'default', provider: null };
  const byId = new Map();
  const counts = [];
  let thread = null;
  let session = null;
  let cwd = null;

  await eachLine(file, (line) => {
    if (!WANTED.some((kind) => line.includes(kind))) {
      return;
    }
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      return;
    }
    const payload = entry?.payload;
    const ts = Date.parse(entry?.timestamp);
    if (!payload || typeof payload !== 'object') {
      return;
    }
    switch (entry.type) {
      case 'session_meta':
        // A subagent's rollout carries its parent's meta after its own.
        if (thread === null) {
          thread = payload.id ?? null;
          session = payload.session_id ?? payload.id ?? null;
          cwd = typeof payload.cwd === 'string' ? payload.cwd : null;
          state.provider = payload.model_provider ?? state.provider;
        }
        break;
      case 'turn_context':
        state.model = payload.model ?? state.model;
        break;
      case 'token_usage_record':
        if (payload.usage && Number.isFinite(ts)) {
          const id = payload.response_id ?? `${payload.thread_id ?? thread}:${entry.ordinal}`;
          byId.set(id, toRecord(id, ts, payload.usage, state));
        }
        break;
      case 'event_msg':
        if (payload.type === 'thread_settings_applied' && payload.thread_settings) {
          const settings = payload.thread_settings;
          state.model = settings.model ?? state.model;
          state.provider = settings.model_provider_id ?? state.provider;
          state.tier = settings.service_tier ?? state.tier;
        } else if (payload.type === 'token_count' && payload.info?.last_token_usage && Number.isFinite(ts)) {
          counts.push({
            ts,
            usage: payload.info.last_token_usage,
            total: JSON.stringify(payload.info.total_token_usage),
            state: { ...state }
          });
        }
        break;
      default:
    }
  });

  if (byId.size === 0) {
    // Consecutive events with one running total are one response.
    counts
      .filter((count, i) => i === 0 || count.total !== counts[i - 1].total)
      .forEach((count, i) => {
        const id = `${thread ?? file}:${i}`;
        byId.set(id, toRecord(id, count.ts, count.usage, count.state));
      });
  }
  return { cwd, session, records: [...byId.values()] };
};
