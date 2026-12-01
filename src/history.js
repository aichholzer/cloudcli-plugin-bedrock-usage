import path from 'node:path';

import { TOKEN_TYPES, costOf, modelKey, ratesFor } from './pricing.js';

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
 * A response that appears in several transcripts is counted in the first, by
 * path. A response on a tier other than standard, or of a model the price
 * table lacks, is counted as unpriced: its tokens are in, its cost is left out.
 */
export const aggregate = ({ files, days, now, timeZone, table, settings, home }) => {
  const dateOf = dateKeyer(timeZone);
  const [year, month, day] = dateOf(now).split('-').map(Number);
  const dates = Array.from({ length: days }, (_, i) =>
    new Date(Date.UTC(year, month - 1, day - (days - 1 - i))).toISOString().slice(0, 10)
  );
  const daily = new Map(dates.map((date) => [date, emptyGroup()]));
  const models = new Map();
  const projects = new Map();
  const totals = emptyGroup();
  const sessions = new Set();
  const seen = new Set();
  const cwds = new Map();
  const floor = now - (days + 1) * DAY_MS;

  for (const rel of Object.keys(files).sort()) {
    const file = files[rel];
    // `<project>/<session>.jsonl`, and `<project>/<session>/subagents/<agent>.jsonl` for its subagents.
    const [slug, second = ''] = rel.split(path.sep);
    const session = second.replace(/\.jsonl$/, '');
    if (file.cwd && !cwds.has(slug)) {
      cwds.set(slug, file.cwd);
    }
    for (const [id, ts, model, input, output, cacheRead, cacheWrite5m, cacheWrite1h, tier] of file.records) {
      if (ts < floor || seen.has(id)) {
        continue;
      }
      seen.add(id);
      const bucket = daily.get(dateOf(ts));
      if (!bucket) {
        continue;
      }
      const key = modelKey(model);
      const scope = settings.scopes[key] ?? settings.defaultScope;
      const tokens = { input, output, cacheRead, cacheWrite5m, cacheWrite1h };
      const prompt = input + cacheRead + cacheWrite5m + cacheWrite1h;
      const cost = tier === 'standard' ? costOf(ratesFor(table, model, scope, prompt), tokens) : null;

      if (!models.has(key)) {
        models.set(key, {
          model: key,
          name: table?.models[key]?.name ?? model,
          scope,
          rates: table?.models[key]?.rates[`${scope}/standard`] ?? null,
          effective: table?.models[key]?.effective ?? null,
          ...emptyGroup()
        });
      }
      if (!projects.has(slug)) {
        projects.set(slug, { slug, ...emptyGroup() });
      }
      for (const group of [bucket, models.get(key), projects.get(slug), totals]) {
        add(group, tokens, cost);
      }
      sessions.add(`${slug}/${session}`);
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
    byProject: [...projects.values()].map(({ slug, ...group }) => ({ project: label(slug), ...group })).sort(byCost)
  };
};
