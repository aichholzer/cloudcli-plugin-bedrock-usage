import path from 'node:path';

import { TOKEN_TYPES, costOf, modelKey, ratesFor } from './pricing.js';
import { projectSlug } from './transcripts.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const QUARTER_HOUR_MS = 15 * 60 * 1000;

/** Timestamp to `YYYY-MM-DD` in a time zone. Every zone's offset is a multiple of 15 minutes. */
export const dateKeyer = (timeZone) => {
  const format = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
  const known = new Map();
  return (ts) => {
    const slot = Math.floor(ts / QUARTER_HOUR_MS);
    let key = known.get(slot);
    if (!key) {
      const parts = Object.fromEntries(format.formatToParts(ts).map((part) => [part.type, part.value]));
      key = `${parts.year}-${parts.month}-${parts.day}`;
      known.set(slot, key);
    }
    return key;
  };
};

const emptyGroup = () => ({
  tokens: Object.fromEntries(TOKEN_TYPES.map((type) => [type, 0])),
  cost: 0,
  responses: 0,
  unpricedResponses: 0
});

const add = (group, tokens, cost) => {
  for (const type of TOKEN_TYPES) {
    group.tokens[type] += tokens[type];
  }
  group.responses += 1;
  if (cost === null) {
    group.unpricedResponses += 1;
  } else {
    group.cost += cost;
  }
};

const byCost = (a, b) => b.cost - a.cost || b.responses - a.responses;

/**
 * Tokens and cost for the last `days` days, ending today in `timeZone`.
 *
 * `files` holds the Claude Code transcripts. They are priced with `table`, at
 * the scope the settings give each model. `codex` holds the Codex rollouts. A
 * rollout's response counts when `codex.regionOf` gives its provider a Bedrock
 * region, and is priced with that region's table in `codex.tables`, at the
 * scope its model id names. A Codex response on another provider is counted
 * in `codexLeftOut` and nowhere else.
 *
 * A response that appears in several files is counted in the first, by path.
 * A response on a tier other than standard, or of a model the price table
 * lacks, is counted as unpriced: its tokens are in, its cost is left out.
 */
export const aggregate = ({ files, codex, days, now, timeZone, table, settings, home }) => {
  const dateOf = dateKeyer(timeZone);
  const [year, month, day] = dateOf(now).split('-').map(Number);
  const dates = Array.from({ length: days }, (_, i) =>
    new Date(Date.UTC(year, month - 1, day - (days - 1 - i))).toISOString().slice(0, 10)
  );
  const daily = new Map(dates.map((date) => [date, emptyGroup()]));
  const models = new Map();
  const projects = new Map();
  const tools = new Map();
  const totals = emptyGroup();
  const sessions = new Set();
  const seen = new Set();
  const cwds = new Map();
  const leftOut = { responses: 0, sessions: new Set() };
  const floor = now - (days + 1) * DAY_MS;

  /** The day a response falls on, or null when it is out of range or already counted. */
  const dayOf = (id, ts) => {
    if (ts < floor || seen.has(id)) {
      return null;
    }
    seen.add(id);
    return daily.get(dateOf(ts)) ?? null;
  };

  const count = ({ bucket, model, tokens, tier, region, scope, rates, slug, session, tool }) => {
    const key = modelKey(model);
    const prompt = tokens.input + tokens.cacheRead + tokens.cacheWrite5m + tokens.cacheWrite1h + tokens.cacheWrite30m;
    const cost = tier === 'standard' ? costOf(ratesFor(rates, model, scope, prompt), tokens) : null;
    if (!models.has(key)) {
      models.set(key, {
        model: key,
        name: rates?.models[key]?.name ?? model,
        region,
        scope,
        rates: rates?.models[key]?.rates[`${scope}/standard`] ?? null,
        effective: rates?.models[key]?.effective ?? null,
        ...emptyGroup()
      });
    }
    if (!projects.has(slug)) {
      projects.set(slug, { slug, ...emptyGroup() });
    }
    if (!tools.has(tool)) {
      tools.set(tool, { tool, ...emptyGroup() });
    }
    for (const group of [bucket, models.get(key), projects.get(slug), tools.get(tool), totals]) {
      add(group, tokens, cost);
    }
    sessions.add(session);
  };

  for (const rel of Object.keys(files).sort()) {
    const file = files[rel];
    // `<project>/<session>.jsonl`, and `<project>/<session>/subagents/<agent>.jsonl` for its subagents.
    const [slug, second = ''] = rel.split(path.sep);
    const session = `${slug}/${second.replace(/\.jsonl$/, '')}`;
    if (file.cwd && !cwds.has(slug)) {
      cwds.set(slug, file.cwd);
    }
    for (const [id, ts, model, input, output, cacheRead, cacheWrite5m, cacheWrite1h, tier] of file.records) {
      const bucket = dayOf(id, ts);
      if (bucket) {
        const tokens = { input, output, cacheRead, cacheWrite5m, cacheWrite1h, cacheWrite30m: 0 };
        const scope = settings.scopes[modelKey(model)] ?? settings.defaultScope;
        const region = settings.region;
        count({ bucket, model, tokens, tier, region, scope, rates: table, slug, session, tool: 'Claude Code' });
      }
    }
  }

  for (const rel of Object.keys(codex?.files ?? {}).sort()) {
    const file = codex.files[rel];
    // A Codex project is the folder the session ran in, named as Claude Code names it.
    const slug = file.cwd ? projectSlug(file.cwd) : 'Codex, no folder recorded';
    const session = `codex/${file.session ?? rel}`;
    if (file.cwd && !cwds.has(slug)) {
      cwds.set(slug, file.cwd);
    }
    for (const [id, ts, model, input, output, cacheRead, , , tier, cacheWrite30m = 0, provider] of file.records) {
      const bucket = dayOf(id, ts);
      if (!bucket) {
        continue;
      }
      const region = codex.regionOf(provider);
      if (!region) {
        leftOut.responses += 1;
        leftOut.sessions.add(session);
        continue;
      }
      const tokens = { input, output, cacheRead, cacheWrite5m: 0, cacheWrite1h: 0, cacheWrite30m };
      const scope = model.startsWith('global.') ? 'global' : 'regional';
      const rates = codex.tables[region] ?? null;
      count({ bucket, model, tokens, tier, region, scope, rates, slug, session, tool: 'Codex' });
    }
  }

  const label = (slug) => {
    const cwd = cwds.get(slug);
    if (!cwd) {
      return slug;
    }
    return cwd === home ? '~' : cwd.startsWith(home + path.sep) ? `~${cwd.slice(home.length)}` : cwd;
  };

  return {
    range: { days, from: dates[0], to: dates[dates.length - 1], timeZone },
    totals: { ...totals, sessions: sessions.size },
    daily: dates.map((date) => ({ date, ...daily.get(date) })),
    byModel: [...models.values()].sort(byCost),
    byProject: [...projects.values()].map(({ slug, ...group }) => ({ project: label(slug), ...group })).sort(byCost),
    byTool: [...tools.values()].sort(byCost),
    codexLeftOut: { responses: leftOut.responses, sessions: leftOut.sessions.size }
  };
};
