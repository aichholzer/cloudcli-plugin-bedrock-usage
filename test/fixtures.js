/** A price file holding `[model, usage type suffix, USD, unit]` rows. */
export const offerOf = (rows) => {
  const products = {};
  const OnDemand = {};
  rows.forEach(([model, suffix, usd, unit = '1M tokens'], i) => {
    const sku = `SKU${i}`;
    products[sku] = { sku, attributes: { model, usagetype: `USE1-MP:USE1_${suffix}-Units` } };
    OnDemand[sku] = {
      [`${sku}.T`]: {
        effectiveDate: '2026-11-01T00:00:00Z',
        priceDimensions: { [`${sku}.T.D`]: { unit, pricePerUnit: { USD: String(usd) } } }
      }
    };
  });
  return { version: '20261123095841', publicationDate: '2026-11-23T09:58:41Z', products, terms: { OnDemand } };
};

/** Claude Fable 5.2 in us-east-1, as published on 2026-11-23. */
export const FABLE = [
  ['Claude Fable 5.2', 'input_tokens_standard', 8.8],
  ['Claude Fable 5.2', 'output_tokens_standard', 44],
  ['Claude Fable 5.2', 'cache_read_tokens_standard', 0.22],
  ['Claude Fable 5.2', 'cache_write_tokens_standard', 11],
  ['Claude Fable 5.2', 'cache_write_tokens_1h_standard', 17.6],
  ['Claude Fable 5.2', 'input_tokens_global_standard', 8],
  ['Claude Fable 5.2', 'output_tokens_global_standard', 40],
  ['Claude Fable 5.2', 'cache_read_tokens_global_standard', 0.2],
  ['Claude Fable 5.2', 'cache_write_tokens_global_standard', 10],
  ['Claude Fable 5.2', 'cache_write_tokens_1h_global_standard', 16]
];

export const close = (actual, expected) => {
  if (Math.abs(actual - expected) >= 1e-9) {
    throw new Error(`${actual} is not ${expected}`);
  }
};

/** One transcript line for a response, as Claude Code writes it on Bedrock. */
export const line = ({
  id,
  ts = '2026-12-01T01:00:00.000Z',
  model = 'claude-fable-5-2',
  cwd = '/home/u/projects/app',
  type = 'assistant',
  usage = {}
}) =>
  JSON.stringify({
    type,
    timestamp: ts,
    cwd,
    requestId: `req-${id}`,
    message: {
      id,
      model,
      usage: {
        input_tokens: 0,
        output_tokens: 0,
        cache_read_input_tokens: 0,
        cache_creation_input_tokens: 0,
        service_tier: 'standard',
        ...usage
      }
    }
  });
