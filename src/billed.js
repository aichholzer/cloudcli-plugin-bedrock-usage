import { awsJson } from './aws.js';
import { modelKey } from './pricing.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_REQUESTS = 10;

/** How many UTC days one read of the bill covers. It serves every range the tab offers. */
export const BILL_DAYS = 92;

/** The shape of the bill kept on disk. A copy of another version is ignored, and the next read replaces it. */
export const BILL_VERSION = 2;

const day = (ms) => new Date(ms).toISOString().slice(0, 10);
const USAGE_CHARGES = { Dimensions: { Key: 'RECORD_TYPE', Values: ['Usage'] } };

/**
 * Billed Bedrock usage per usage type and UTC day, from Cost Explorer.
 *
 * A read asks two questions: which services are Bedrock, then what each of
 * their usage types cost per day. Cost Explorer filters a service by its exact
 * name, and the names differ between accounts: `Amazon Bedrock Service` and
 * `Amazon Bedrock` on the account this was checked against. Each request costs
 * USD 0.01 and each page is a request. A read stops after ten, and says so in
 * `truncated`.
 *
 * The current day is left out: it is still filling. `to` is the last day that
 * holds a charge. Cost Explorer can be a day behind. Credits, refunds, and
 * tax are left out by the `RECORD_TYPE` filter.
 */
export const readBill = async ({ credentials, now = Date.now(), call = awsJson }) => {
  const period = { Start: day(now - BILL_DAYS * DAY_MS), End: day(now) };
  let requests = 0;
  let truncated = false;

  const ask = async (payload) => {
    const results = [];
    let token;
    do {
      const data = await call({
        credentials,
        service: 'ce',
        region: 'us-east-1',
        host: 'ce.us-east-1.amazonaws.com',
        target: 'AWSInsightsIndexService.GetCostAndUsage',
        payload: {
          TimePeriod: period,
          Metrics: ['UnblendedCost'],
          ...payload,
          ...(token ? { NextPageToken: token } : {})
        }
      });
      requests += 1;
      results.push(...(data.ResultsByTime ?? []));
      token = data.NextPageToken;
    } while (token && requests < MAX_REQUESTS);
    truncated ||= Boolean(token);
    return results;
  };

  const byService = await ask({
    Granularity: 'MONTHLY',
    GroupBy: [{ Type: 'DIMENSION', Key: 'SERVICE' }],
    Filter: USAGE_CHARGES
  });
  const names = byService.flatMap((result) => (result.Groups ?? []).map((group) => group.Keys?.[0]));
  const services = [...new Set(names.filter((name) => name && /bedrock/i.test(name)))].sort();

  const usage = {};
  let last = null;
  if (services.length > 0 && !truncated) {
    const byUsageType = await ask({
      Granularity: 'DAILY',
      GroupBy: [{ Type: 'DIMENSION', Key: 'USAGE_TYPE' }],
      Filter: { And: [USAGE_CHARGES, { Dimensions: { Key: 'SERVICE', Values: services } }] }
    });
    for (const result of byUsageType) {
      for (const group of result.Groups ?? []) {
        const [usageType] = group.Keys ?? [];
        const amount = Number(group.Metrics?.UnblendedCost?.Amount);
        if (!usageType || !Number.isFinite(amount) || amount === 0) {
          continue;
        }
        const date = result.TimePeriod.Start;
        (usage[usageType] ??= {})[date] = amount;
        last = !last || date > last ? date : last;
      }
    }
  }
  return {
    version: BILL_VERSION,
    readAt: now,
    from: period.Start,
    to: last ?? day(now - DAY_MS),
    requests,
    truncated,
    services,
    usage
  };
};

/** What to show when a read of the bill fails. */
export const billError = (err, profile) =>
  err?.code === 'AccessDeniedException'
    ? `The ${profile} profile may not read Cost Explorer. Allow it the IAM action ce:GetCostAndUsage.`
    : `Cost Explorer: ${err?.message ?? 'the read failed'}`;

// `USE1-anthropic.claude-fable-5-2-mantle-cache-read-tokens-standard`,
// `APS2-openai.gpt-6.1-sol-mantle-cache-write-tokens-30m-global-standard`
const CURRENT = /^[A-Z0-9]+-((?:anthropic|openai)\.[a-z0-9.-]+?)-mantle-/;
// `USE1-Claude4.5Sonnet-cache-read-input-token-count`
const EARLIER = /^[A-Z0-9]+-Claude(\d+(?:\.\d+)?)(Haiku|Opus|Sonnet)-/;

/** Below this much billed, a model with no transcript here is counted under "Other Bedrock use". */
const MINOR_USD = 1;

/**
 * The model a billed usage type belongs to, as a `modelKey`, for the models
 * Claude Code and Codex run: Anthropic's and OpenAI's. Null for every other
 * Bedrock charge.
 */
export const usageModel = (usageType) => {
  const current = usageType.match(CURRENT);
  if (current) {
    return modelKey(current[1]);
  }
  const earlier = usageType.match(EARLIER);
  return earlier ? modelKey(`claude-${earlier[2]}-${earlier[1]}`) : null;
};

/**
 * The bill beside the estimate, per model and per day.
 *
 * `estimate` is the transcript total for the same UTC days. The bill covers
 * every use of Bedrock on the account, and the estimate covers Claude Code on
 * this machine. A model's bill above its estimate is use of that model the
 * transcripts here do not hold.
 */
export const compare = (bill, estimate, table) => {
  const dates = estimate.daily.map((entry) => entry.date);
  const inRange = new Set(dates);
  const billedByDay = new Map(dates.map((date) => [date, 0]));
  const rows = new Map(
    estimate.byModel.map((model) => [model.model, { name: model.name, billed: 0, estimate: model.cost }])
  );
  const other = { name: 'Other Bedrock use', billed: 0, estimate: 0 };
  for (const [usageType, days] of Object.entries(bill.usage)) {
    const key = usageModel(usageType);
    if (key && !rows.has(key)) {
      rows.set(key, { name: table?.models[key]?.name ?? key, billed: 0, estimate: 0 });
    }
    const row = key ? rows.get(key) : other;
    for (const [date, amount] of Object.entries(days)) {
      if (inRange.has(date)) {
        row.billed += amount;
        billedByDay.set(date, billedByDay.get(date) + amount);
      }
    }
  }
  // A model with no transcript here and under a dollar billed joins the last row.
  for (const [key, row] of rows) {
    if (row.estimate === 0 && row.billed < MINOR_USD) {
      other.billed += row.billed;
      rows.delete(key);
    }
  }
  const byModel = [...rows.values()].sort((a, b) => b.billed - a.billed || b.estimate - a.estimate);
  if (other.billed !== 0) {
    byModel.push(other);
  }
  return {
    readAt: bill.readAt,
    requests: bill.requests,
    truncated: bill.truncated,
    from: dates[0],
    to: dates[dates.length - 1],
    totals: {
      billed: byModel.reduce((sum, row) => sum + row.billed, 0),
      estimate: estimate.totals.cost
    },
    byModel,
    daily: estimate.daily.map((entry) => ({
      date: entry.date,
      billed: billedByDay.get(entry.date),
      estimate: entry.cost
    }))
  };
};
