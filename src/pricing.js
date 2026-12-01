import fs from 'node:fs';
import path from 'node:path';

const DAY_MS = 24 * 60 * 60 * 1000;
const RETRY_MS = 5 * 60 * 1000;

/** AWS publishes this file without authentication. One file per Bedrock region. */
export const offerUrl = (region) =>
  `https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonBedrockFoundationModels/current/${region}/index.json`;

export const TOKEN_TYPES = ['input', 'output', 'cacheRead', 'cacheWrite5m', 'cacheWrite1h'];

/**
 * A prompt above this many tokens is billed at a model's long-context rates,
 * where the price file lists any. The price file names the rates and gives no
 * threshold. 200,000 is Anthropic's published boundary for long-context pricing.
 */
export const LONG_CONTEXT_TOKENS = 200_000;

/**
 * One key for every spelling of a model: `Claude Fable 5.2` in the price file,
 * `claude-fable-5-2` in a transcript, `us.anthropic.claude-fable-5-2[1m]` in settings.
 */
export const modelKey = (name) =>
  name
    .toLowerCase()
    .replace(/\[[^\]]*\]$/, '')
    .replace(/^.*anthropic\./, '')
    .replace(/-v\d+(:\d+)?$/, '')
    .replace(/-\d{8}$/, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

// The price file names usage types two ways. Both are on-demand, standard tier.
const SNAKE = /^(input|output|cache_read|cache_write)_tokens(_1h)?(_long_ctx)?(_global)?_standard$/;
const CAMEL = /^(Input|Output|CacheRead|CacheWrite1h|CacheWrite)(?:Input)?TokenCount(_Global)?$/;
const TOKEN_OF = {
  input: 'input',
  output: 'output',
  cache_read: 'cacheRead',
  cache_write: 'cacheWrite5m',
  Input: 'input',
  Output: 'output',
  CacheRead: 'cacheRead',
  CacheWrite: 'cacheWrite5m',
  CacheWrite1h: 'cacheWrite1h'
};

/** `USE1-MP:USE1_cache_write_tokens_1h_global_standard-Units` to its token type, scope, and context. */
export const parseUsageType = (usagetype) => {
  const suffix = usagetype.match(/:[A-Z0-9]+_(.+)-Units$/)?.[1];
  if (!suffix) {
    return null;
  }
  const snake = suffix.match(SNAKE);
  if (snake) {
    const [, token, oneHour, long, global] = snake;
    if (oneHour && token !== 'cache_write') {
      return null;
    }
    return {
      token: oneHour ? 'cacheWrite1h' : TOKEN_OF[token],
      scope: global ? 'global' : 'regional',
      context: long ? 'long' : 'standard'
    };
  }
  const camel = suffix.match(CAMEL);
  if (camel) {
    return { token: TOKEN_OF[camel[1]], scope: camel[2] ? 'global' : 'regional', context: 'standard' };
  }
  return null;
};

const PER_MILLION = { '1M tokens': 1, '1K tokens': 1000 };

/**
 * Reduce an offer file to USD per million tokens:
 * `models[key].rates['regional/standard'].cacheRead`. A rate is null when the
 * file gives it two different prices.
 */
export const buildRateTable = (offer) => {
  const models = {};
  for (const product of Object.values(offer.products ?? {})) {
    const { model, usagetype } = product.attributes ?? {};
    const kind = model && usagetype ? parseUsageType(usagetype) : null;
    if (!kind) {
      continue;
    }
    for (const term of Object.values(offer.terms?.OnDemand?.[product.sku] ?? {})) {
      for (const dimension of Object.values(term.priceDimensions ?? {})) {
        const usd = Number(dimension.pricePerUnit?.USD);
        const scale = PER_MILLION[dimension.unit];
        if (!scale || !Number.isFinite(usd)) {
          continue;
        }
        const entry = (models[modelKey(model)] ??= { name: model, effective: null, rates: {} });
        const slot = (entry.rates[`${kind.scope}/${kind.context}`] ??= {});
        if (!(kind.token in slot)) {
          slot[kind.token] = usd * scale;
        } else if (slot[kind.token] !== usd * scale) {
          // The file lists two prices for one usage type. Neither is used.
          slot[kind.token] = null;
        }
        if (!entry.effective || term.effectiveDate > entry.effective) {
          entry.effective = term.effectiveDate ?? entry.effective;
        }
      }
    }
  }
  return { version: offer.version ?? null, published: offer.publicationDate ?? null, models };
};

/** The rates that apply to one response, or null when the price file has none. */
export const ratesFor = (table, model, scope, promptTokens) => {
  const rates = table?.models[modelKey(model)]?.rates;
  if (!rates) {
    return null;
  }
  const long = rates[`${scope}/long`];
  return long && promptTokens > LONG_CONTEXT_TOKENS ? long : (rates[`${scope}/standard`] ?? null);
};

/** USD for a token count. Null when a token type in use has no rate. */
export const costOf = (rates, tokens) => {
  if (!rates) {
    return null;
  }
  let usd = 0;
  for (const type of TOKEN_TYPES) {
    if (!tokens[type]) {
      continue;
    }
    if (typeof rates[type] !== 'number') {
      return null;
    }
    usd += tokens[type] * rates[type];
  }
  return usd / 1e6;
};

const fetchOffer = async (region) => {
  const res = await fetch(offerUrl(region), { signal: AbortSignal.timeout(30_000) });
  if (!res.ok) {
    throw new Error(`AWS price list answered HTTP ${res.status} for ${region}`);
  }
  return res.json();
};

/**
 * Rates for a region: `{ table, fetchedAt, error }`.
 *
 * A table is fetched once a day and kept in `cacheDir`. A failed fetch keeps
 * the last table, sets `error`, and is retried after five minutes.
 */
export const createRateLoader = ({ cacheDir, fetch: load = fetchOffer, now = Date.now }) => {
  const states = new Map();
  const cacheFile = (region) => path.join(cacheDir, `rates-${region}.json`);

  const fromDisk = (region) => {
    try {
      const { table, fetchedAt } = JSON.parse(fs.readFileSync(cacheFile(region), 'utf8'));
      return { table, fetchedAt, error: null, attemptedAt: null };
    } catch {
      return { table: null, fetchedAt: 0, error: null, attemptedAt: null };
    }
  };

  return async (region) => {
    if (!states.has(region)) {
      states.set(region, fromDisk(region));
    }
    const state = states.get(region);
    const fresh = state.table && now() - state.fetchedAt < DAY_MS;
    const justTried = state.attemptedAt !== null && now() - state.attemptedAt < RETRY_MS;
    if (fresh || justTried) {
      return state;
    }
    state.attemptedAt = now();
    try {
      const table = buildRateTable(await load(region));
      if (Object.keys(table.models).length === 0) {
        throw new Error(`the AWS price list for ${region} holds no token rates`);
      }
      state.table = table;
      state.fetchedAt = now();
      state.error = null;
      fs.mkdirSync(cacheDir, { recursive: true });
      fs.writeFileSync(cacheFile(region), JSON.stringify({ fetchedAt: state.fetchedAt, table }));
    } catch (err) {
      state.error = err.message;
    }
    return state;
  };
};
