import { awsJson } from './aws.js';
import { modelKey } from './pricing.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_PAGES = 10;

/** How many UTC days one read of the bill covers. It serves every range the tab offers. */
export const BILL_DAYS = 92;

const day = (ms) => new Date(ms).toISOString().slice(0, 10);

/**
 * Billed Bedrock usage per service and UTC day, from Cost Explorer.
 *
 * Cost Explorer charges USD 0.01 per request, and one page is one request.
 * The read stops at the day before `now`: the current day is still filling.
 * Credits, refunds, and tax are left out by the `RECORD_TYPE` filter.
 * An Anthropic model is a service of its own there, named like
 * `Claude Fable 5.2 (Amazon Bedrock Edition)`.
 */
export const readBill = async ({ credentials, now = Date.now(), call = awsJson }) => {
  const from = day(now - BILL_DAYS * DAY_MS);
  const services = {};
  let token;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const data = await call({
      credentials,
      service: 'ce',
      region: 'us-east-1',
      host: 'ce.us-east-1.amazonaws.com',
      target: 'AWSInsightsIndexService.GetCostAndUsage',
      payload: {
        TimePeriod: { Start: from, End: day(now) },
        Granularity: 'DAILY',
        Metrics: ['UnblendedCost'],
        GroupBy: [{ Type: 'DIMENSION', Key: 'SERVICE' }],
        Filter: { Dimensions: { Key: 'RECORD_TYPE', Values: ['Usage'] } },
        ...(token ? { NextPageToken: token } : {})
      }
    });
    for (const result of data.ResultsByTime ?? []) {
      for (const group of result.Groups ?? []) {
        const [service] = group.Keys ?? [];
        const amount = Number(group.Metrics?.UnblendedCost?.Amount);
        if (!service || !/bedrock/i.test(service) || !Number.isFinite(amount) || amount === 0) {
          continue;
        }
        (services[service] ??= {})[result.TimePeriod.Start] = amount;
      }
    }
    token = data.NextPageToken;
    if (!token) {
      break;
    }
  }
  return { readAt: now, from, to: day(now - DAY_MS), services };
};

/** What to show when a read of the bill fails. */
export const billError = (err, profile) =>
  err?.code === 'AccessDeniedException'
    ? `The ${profile} profile may not read Cost Explorer. Allow it the IAM action ce:GetCostAndUsage.`
    : `Cost Explorer: ${err?.message ?? 'the read failed'}`;

const modelOf = (service) => service.replace(/\s*\(Amazon Bedrock Edition\)\s*$/i, '');

/**
 * The bill beside the estimate, per model and per day.
 *
 * `estimate` is the transcript total for the same UTC days. The bill covers
 * every use of Bedrock on the account, and the estimate covers Claude Code on
 * this machine.
 */
export const compare = (bill, estimate) => {
  const dates = estimate.daily.map((entry) => entry.date);
  const inRange = new Set(dates);
  const billedByDay = new Map(dates.map((date) => [date, 0]));
  const rows = new Map(
    estimate.byModel.map((model) => [model.model, { name: model.name, billed: 0, estimate: model.cost }])
  );
  for (const [service, days] of Object.entries(bill.services)) {
    const key = modelKey(modelOf(service));
    for (const [date, amount] of Object.entries(days)) {
      if (!inRange.has(date)) {
        continue;
      }
      if (!rows.has(key)) {
        rows.set(key, { name: modelOf(service), billed: 0, estimate: 0 });
      }
      rows.get(key).billed += amount;
      billedByDay.set(date, billedByDay.get(date) + amount);
    }
  }
  const byModel = [...rows.values()].sort((a, b) => b.billed - a.billed || b.estimate - a.estimate);
  return {
    readAt: bill.readAt,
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
