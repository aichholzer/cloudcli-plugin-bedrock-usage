// The tab's frontend. The host fetches this file and imports it from a Blob URL,
// and a Blob URL resolves no relative imports. Everything the tab needs is here.

const SVG_NS = 'http://www.w3.org/2000/svg';
const RANGES = [7, 30, 90];
const CHART_HEIGHT = 220;

const STYLE = `
.bu-root {
  --bu-plane: hsl(var(--background, 44 22% 96%));
  --bu-surface: hsl(var(--card, 0 0% 100%));
  --bu-ink: hsl(var(--foreground, 36 25% 4%));
  --bu-ink-2: hsl(var(--muted-foreground, 40 5% 44%));
  --bu-line: hsl(var(--border, 44 14% 87%));
  --bu-series: #257de0;
  --bu-warning: #fbb315;
  box-sizing: border-box;
  min-height: 100%;
  padding: 16px;
  background: var(--bu-plane);
  color: var(--bu-ink);
  font-size: 13px;
  line-height: 1.45;
}
.bu-root[data-theme='dark'] { --bu-series: #338ced; }
.bu-root * { box-sizing: border-box; }
.bu-wrap { max-width: 1100px; margin: 0 auto; display: grid; gap: 12px; }
.bu-wrap > *, .bu-body > * { min-width: 0; }
.bu-bar { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.bu-title { font-size: 15px; font-weight: 600; margin-right: auto; }
.bu-seg { display: inline-flex; border: 1px solid var(--bu-line); border-radius: 8px; overflow: hidden; }
.bu-root button {
  font: inherit; color: var(--bu-ink); background: var(--bu-surface); border: 0; padding: 5px 12px; cursor: pointer;
}
.bu-seg button + button { border-left: 1px solid var(--bu-line); }
.bu-seg button[aria-pressed='true'] { background: var(--bu-ink); color: var(--bu-surface); }
.bu-root button.bu-btn { border: 1px solid var(--bu-line); border-radius: 8px; }
.bu-root button:focus-visible, .bu-hit:focus-visible { outline: 2px solid var(--bu-series); outline-offset: 1px; }
.bu-body { display: grid; gap: 12px; transition: opacity 0.15s; }
.bu-busy .bu-body { opacity: 0.5; }
.bu-card { background: var(--bu-surface); border: 1px solid var(--bu-line); border-radius: 10px; padding: 14px 16px; }
.bu-tiles { display: grid; gap: 12px; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); }
.bu-hero { grid-column: span 2; }
.bu-label { color: var(--bu-ink-2); font-size: 12px; }
.bu-value { font-size: 24px; font-weight: 600; line-height: 1.2; margin-top: 2px; }
.bu-hero .bu-value { font-size: 48px; line-height: 1.1; letter-spacing: -0.02em; }
.bu-sub { color: var(--bu-ink-2); font-size: 12px; margin-top: 4px; }
.bu-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 8px; }
.bu-h { font-size: 13px; font-weight: 600; }
.bu-chart { position: relative; }
.bu-chart svg { display: block; width: 100%; height: ${CHART_HEIGHT}px; }
.bu-chart text { fill: var(--bu-ink-2); font-size: 11px; font-variant-numeric: tabular-nums; }
.bu-grid { stroke: var(--bu-line); stroke-width: 1; }
.bu-axis { stroke: var(--bu-ink-2); stroke-opacity: 0.45; stroke-width: 1; }
.bu-col { fill: var(--bu-series); }
.bu-hit { fill: transparent; outline: none; }
.bu-hit:hover + .bu-col, .bu-hit:focus + .bu-col { fill-opacity: 0.7; }
.bu-tip {
  position: absolute; z-index: 2; pointer-events: none; min-width: 170px; padding: 8px 10px; border-radius: 8px;
  background: var(--bu-surface); border: 1px solid var(--bu-line); box-shadow: 0 4px 16px rgb(0 0 0 / 0.14);
}
.bu-tip strong { display: block; font-size: 15px; }
.bu-tip span { display: block; color: var(--bu-ink-2); font-size: 12px; }
.bu-scroll { overflow-x: auto; }
.bu-table { width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; }
.bu-table th {
  text-align: right; font-weight: 500; font-size: 12px; color: var(--bu-ink-2); padding: 6px 8px;
  border-bottom: 1px solid var(--bu-line); white-space: nowrap;
}
.bu-table td { text-align: right; padding: 7px 8px; border-bottom: 1px solid var(--bu-line); white-space: nowrap; }
.bu-table tr:last-child td { border-bottom: 0; }
.bu-table th:first-child, .bu-table td:first-child { text-align: left; padding-left: 0; }
.bu-table td.bu-meter { width: 26%; min-width: 110px; }
.bu-fill { height: 8px; min-width: 2px; border-radius: 0 4px 4px 0; background: var(--bu-series); }
.bu-note { color: var(--bu-ink-2); font-size: 12px; }
.bu-note p { margin: 0 0 4px; }
.bu-warn { display: flex; align-items: flex-start; gap: 8px; }
.bu-card > .bu-warn { margin-bottom: 10px; }
.bu-root button { white-space: nowrap; }
.bu-root button:disabled { opacity: 0.6; cursor: default; }
.bu-head { flex-wrap: wrap; }
.bu-row:last-child { margin-bottom: 0; }
.bu-figs { display: flex; flex-wrap: wrap; gap: 8px 32px; margin-bottom: 10px; }
.bu-figure { font-size: 18px; font-weight: 600; line-height: 1.3; }
.bu-row { margin: 10px 0; }
.bu-warn svg { flex: none; width: 16px; height: 16px; margin-top: 1px; color: var(--bu-warning); }
.bu-empty { color: var(--bu-ink-2); padding: 24px 0; text-align: center; }
`;

// ── DOM and number helpers ─────────────────────────────────────────────

const build = (node, attrs, children) => {
  for (const [name, value] of Object.entries(attrs)) {
    if (name.startsWith('on')) {
      node.addEventListener(name.slice(2), value);
    } else if (value !== null && value !== undefined && value !== false) {
      node.setAttribute(name, value);
    }
  }
  node.append(...children.flat().filter((child) => child !== null && child !== undefined && child !== false));
  return node;
};
const el = (tag, attrs = {}, ...children) => build(document.createElement(tag), attrs, children);
const svg = (tag, attrs = {}, ...children) => build(document.createElementNS(SVG_NS, tag), attrs, children);

const number = (value, digits = 0) =>
  value.toLocaleString('en-AU', { minimumFractionDigits: digits, maximumFractionDigits: digits });
const usd = (value) => `US$${number(value, 2)}`;
/** Three significant digits: 52.3K, 186M, 5.37B. */
export const compact = (value) => {
  for (const [size, suffix] of [
    [1e9, 'B'],
    [1e6, 'M'],
    [1e3, 'K']
  ]) {
    // 999,950 rounds to 1M. It is never shown as 1000K.
    if (value >= size * 0.9995) {
      const scaled = value / size;
      const text = scaled >= 99.95 ? String(Math.round(scaled)) : scaled.toFixed(scaled >= 9.995 ? 1 : 2);
      return `${text.includes('.') ? text.replace(/\.?0+$/, '') : text}${suffix}`;
    }
  }
  return String(value);
};
const share = (part, whole) => (whole > 0 ? `${number((part / whole) * 100, 1)}%` : '0.0%');
const cacheWrite = (tokens) => tokens.cacheWrite5m + tokens.cacheWrite1h + (tokens.cacheWrite30m ?? 0);
const allTokens = (tokens) => tokens.input + tokens.output + tokens.cacheRead + cacheWrite(tokens);
const stamp = (ms) => {
  const date = new Date(ms);
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

/** A warning with its icon: a card of its own, or a line inside a card. */
const warning = (text, inside = false) =>
  el(
    'div',
    { class: inside ? 'bu-warn' : 'bu-card bu-warn', role: 'status' },
    svg(
      'svg',
      { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'aria-hidden': 'true' },
      svg('path', { d: 'M12 3 2 21h20L12 3z', 'stroke-linejoin': 'round' }),
      svg('path', { d: 'M12 10v5M12 18v.5', 'stroke-linecap': 'round' })
    ),
    el('span', {}, text)
  );

const table = (headers, rows) =>
  el(
    'div',
    { class: 'bu-scroll' },
    el(
      'table',
      { class: 'bu-table' },
      el(
        'thead',
        {},
        el(
          'tr',
          {},
          headers.map((header) => el('th', { scope: 'col' }, header))
        )
      ),
      el(
        'tbody',
        {},
        rows.map((cells) =>
          el(
            'tr',
            {},
            cells.map((cell) => (cell instanceof Node ? cell : el('td', {}, cell)))
          )
        )
      )
    )
  );

// ── Sections ───────────────────────────────────────────────────────────

const tiles = ({ totals, range }) => {
  const tile = (label, value, sub, hero) =>
    el(
      'div',
      { class: hero ? 'bu-card bu-hero' : 'bu-card' },
      el('div', { class: 'bu-label' }, label),
      el('div', { class: 'bu-value' }, value),
      el('div', { class: 'bu-sub' }, sub)
    );
  const { tokens } = totals;
  return el(
    'div',
    { class: 'bu-tiles' },
    tile('Estimated cost', usd(totals.cost), `${range.from} to ${range.to}`, true),
    tile(
      'Tokens',
      compact(allTokens(tokens)),
      `${compact(tokens.cacheRead)} cache read, ${compact(cacheWrite(tokens))} cache write, ` +
        `${compact(tokens.output)} output, ${compact(tokens.input)} input`
    ),
    tile('Responses', number(totals.responses), `${number(totals.sessions)} sessions`)
  );
};

/** The axis step nearest `raw` among 1, 2, 5, and their powers of ten. */
export const niceStep = (raw) => {
  const power = 10 ** Math.floor(Math.log10(raw));
  const lead = raw / power;
  return (lead < 1.5 ? 1 : lead < 3.5 ? 2 : lead < 7.5 ? 5 : 10) * power;
};

const tooltipFor = (day) => [
  el('strong', {}, usd(day.cost)),
  el('span', {}, day.date),
  el('span', {}, `${number(day.responses)} responses`),
  el(
    'span',
    {},
    `${compact(day.tokens.cacheRead)} cache read, ${compact(cacheWrite(day.tokens))} cache write, ` +
      `${compact(day.tokens.output)} output`
  )
];

/** Columns, one per day. One series, so one colour and no legend. */
const drawChart = (host, daily) => {
  const width = Math.max(host.clientWidth, 280);
  const margin = { top: 12, right: 8, bottom: 24, left: 52 };
  const plotWidth = width - margin.left - margin.right;
  const plotHeight = CHART_HEIGHT - margin.top - margin.bottom;
  const peak = Math.max(...daily.map((day) => day.cost));
  const step = niceStep(peak > 0 ? peak / 4 : 0.25);
  const top = Math.max(step, Math.ceil(peak / step) * step);
  const y = (value) => margin.top + plotHeight - (value / top) * plotHeight;
  const band = plotWidth / daily.length;
  const bar = Math.max(1, Math.min(24, band - 2));
  const labelEvery = Math.ceil(daily.length / Math.max(1, Math.floor(plotWidth / 48)));
  const tick = (value) => (top >= 10000 ? compact(value) : number(value, value % 1 === 0 ? 0 : 2));

  const tip = el('div', { class: 'bu-tip', hidden: '' });
  const show = (day, centre, barTop) => {
    tip.replaceChildren(...tooltipFor(day));
    tip.hidden = false;
    const left = Math.min(Math.max(centre - tip.offsetWidth / 2, 0), width - tip.offsetWidth);
    tip.style.left = `${left}px`;
    tip.style.top = `${Math.max(barTop - tip.offsetHeight - 8, 0)}px`;
  };
  const hide = () => {
    tip.hidden = true;
  };

  const chart = svg('svg', {
    viewBox: `0 0 ${width} ${CHART_HEIGHT}`,
    role: 'group',
    'aria-label': 'Estimated cost per day'
  });
  for (let value = 0; value <= top + step / 2; value += step) {
    chart.append(
      svg('line', {
        class: value === 0 ? 'bu-axis' : 'bu-grid',
        x1: margin.left,
        x2: width - margin.right,
        y1: y(value),
        y2: y(value)
      }),
      svg('text', { x: margin.left - 8, y: y(value) + 4, 'text-anchor': 'end' }, tick(value))
    );
  }
  daily.forEach((day, i) => {
    const x = margin.left + i * band + (band - bar) / 2;
    const barTop = y(day.cost);
    const radius = Math.min(4, bar / 2, margin.top + plotHeight - barTop);
    const reveal = () => show(day, x + bar / 2, barTop);
    chart.append(
      svg('rect', {
        class: 'bu-hit',
        x: margin.left + i * band,
        y: margin.top,
        width: band,
        height: plotHeight,
        tabindex: 0,
        role: 'img',
        'aria-label': `${day.date}: ${usd(day.cost)}, ${number(day.responses)} responses`,
        onpointerenter: reveal,
        onpointerleave: hide,
        onfocus: reveal,
        onblur: hide
      })
    );
    if (day.cost > 0) {
      const base = margin.top + plotHeight;
      chart.append(
        svg('path', {
          class: 'bu-col',
          'pointer-events': 'none',
          d:
            `M${x},${base} L${x},${barTop + radius} Q${x},${barTop} ${x + radius},${barTop} ` +
            `L${x + bar - radius},${barTop} Q${x + bar},${barTop} ${x + bar},${barTop + radius} L${x + bar},${base} Z`
        })
      );
    }
    if (i % labelEvery === 0) {
      chart.append(svg('text', { x: x + bar / 2, y: CHART_HEIGHT - 6, 'text-anchor': 'middle' }, day.date.slice(5)));
    }
  });
  host.replaceChildren(chart, tip);
};

const dailyTable = (daily) =>
  table(
    ['Day', 'Cost', 'Responses', 'Input', 'Output', 'Cache read', 'Cache write'],
    [...daily]
      .reverse()
      .map((day) => [
        day.date,
        usd(day.cost),
        number(day.responses),
        compact(day.tokens.input),
        compact(day.tokens.output),
        compact(day.tokens.cacheRead),
        compact(cacheWrite(day.tokens))
      ])
  );

/** Ranked rows, largest first: a name, a bar on a shared baseline, and the figures. */
const ranked = (title, first, rows, total) => {
  const peak = Math.max(...rows.map((row) => row.cost), 0);
  return el(
    'div',
    { class: 'bu-card' },
    el('div', { class: 'bu-head' }, el('div', { class: 'bu-h' }, title)),
    table(
      [first, '', 'Cost', 'Share', 'Responses', 'Input', 'Output', 'Cache read', 'Cache write'],
      rows.map((row) => [
        row.label,
        el(
          'td',
          { class: 'bu-meter' },
          el('div', { class: 'bu-fill', style: `width:${peak > 0 ? (row.cost / peak) * 100 : 0}%` })
        ),
        row.unpricedResponses === row.responses ? 'no rate' : usd(row.cost),
        share(row.cost, total),
        number(row.responses),
        compact(row.tokens.input),
        compact(row.tokens.output),
        compact(row.tokens.cacheRead),
        compact(cacheWrite(row.tokens))
      ])
    )
  );
};

const rates = ({ byModel }) => {
  // A rate is shown in full: 4.125 stays 4.125.
  const rate = (value) =>
    typeof value === 'number'
      ? value.toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 6 })
      : 'none';
  // A cache write is priced by how long it is kept, and each provider keeps it for its own lengths of time.
  const writes = (model) =>
    [
      ['cacheWrite5m', '5 min'],
      ['cacheWrite30m', '30 min'],
      ['cacheWrite1h', '1 h']
    ]
      .filter(([type]) => typeof model.rates?.[type] === 'number')
      .map(([type, kept]) => `${rate(model.rates[type])} (${kept})`)
      .join(', ') || 'none';
  return el(
    'div',
    { class: 'bu-card' },
    el('div', { class: 'bu-head' }, el('div', { class: 'bu-h' }, 'Rates applied, US$ per million tokens')),
    table(
      ['Model', 'Priced as', 'Input', 'Output', 'Cache read', 'Cache write', 'In effect since'],
      byModel.map((model) => [
        model.name,
        model.rates ? [model.region, model.scope].filter(Boolean).join(', ') : 'no rate',
        rate(model.rates?.input),
        rate(model.rates?.output),
        rate(model.rates?.cacheRead),
        writes(model),
        model.effective ? model.effective.slice(0, 10) : ''
      ])
    )
  );
};

/** A difference with its sign. One that rounds to zero carries none. */
export const signed = (value) => {
  const cents = Math.round(Math.abs(value) * 100);
  return `${cents === 0 ? '' : value < 0 ? '-' : '+'}${usd(cents / 100)}`;
};

/** The bill beside the estimate: three figures for the range, a row per model, and a row per day on request. */
const billedBody = (billed, showDays, toggleDays) => {
  const gap = billed.totals.billed - billed.totals.estimate;
  const figure = (label, value, sub) =>
    el(
      'div',
      {},
      el('div', { class: 'bu-label' }, label),
      el('div', { class: 'bu-figure' }, value),
      sub && el('div', { class: 'bu-sub' }, sub)
    );
  const row = (name, entry) => [name, usd(entry.billed), usd(entry.estimate), signed(entry.billed - entry.estimate)];
  return [
    el(
      'div',
      { class: 'bu-figs' },
      figure('Billed', usd(billed.totals.billed)),
      figure('Estimate', usd(billed.totals.estimate)),
      figure('Bill minus estimate', signed(gap), `${share(Math.abs(gap), billed.totals.billed)} of the bill`)
    ),
    table(
      ['Model', 'Billed', 'Estimate', 'Bill minus estimate'],
      billed.byModel.map((model) => row(model.name, model))
    ),
    el(
      'div',
      { class: 'bu-row' },
      el('button', { type: 'button', class: 'bu-btn', onclick: toggleDays }, showDays ? 'Hide days' : 'Show days')
    ),
    showDays &&
      table(
        ['Day, UTC', 'Billed', 'Estimate', 'Bill minus estimate'],
        [...billed.daily].reverse().map((entry) => row(entry.date, entry))
      ),
    el(
      'div',
      { class: 'bu-note bu-row' },
      el(
        'p',
        {},
        `Read ${stamp(billed.readAt)} in ${billed.requests} Cost Explorer requests, ${usd(billed.requests * 0.01)}. ` +
          'The days end on the last one Cost Explorer holds a charge for.'
      ),
      el(
        'p',
        {},
        'The bill is the usage charge for all Bedrock use on the account. The estimate is Claude Code and Codex on ' +
          'this machine, for the same days. A bill above the estimate is use the session files here do not hold: ' +
          'another machine, another tool, or a deleted session.'
      )
    )
  ];
};

const notes = ({ pricing, transcripts, codexLeftOut }) => {
  const regions = [...new Set([pricing.region, ...(pricing.codexRegions ?? [])])].join(' and ');
  return el(
    'div',
    { class: 'bu-note' },
    el(
      'p',
      {},
      pricing.fetchedAt
        ? `Prices: AWS price list for ${regions}, published ${(pricing.published ?? '').slice(0, 10)}, ` +
            `read ${stamp(pricing.fetchedAt)}. Every day is priced at these rates.`
        : 'Prices: none loaded.'
    ),
    el(
      'p',
      {},
      `Tokens: ${number(transcripts.files)} Claude Code transcripts and ${number(transcripts.codexFiles ?? 0)} Codex ` +
        'session files, each response counted once. A ',
      el('code', {}, 'global.'),
      ' inference profile, in the Claude Code settings or in a Codex model id, is priced at the global rate. ',
      'Every other is priced at the regional rate.'
    ),
    codexLeftOut?.sessions > 0 &&
      el(
        'p',
        {},
        codexLeftOut.sessions === 1
          ? '1 Codex session in this range ran on a provider other than Amazon Bedrock. It is left out.'
          : `${number(codexLeftOut.sessions)} Codex sessions in this range ran on a provider other than Amazon ` +
              'Bedrock. They are left out.'
      ),
    el('p', {}, 'This is an estimate at list prices. The AWS bill holds the amount charged.')
  );
};

// ── Mount ──────────────────────────────────────────────────────────────

const cleanups = new WeakMap();

export const mount = (container, api) => {
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const state = {
    days: 30,
    view: 'chart',
    data: null,
    error: null,
    loading: false,
    billBusy: false,
    billError: null,
    showDays: false
  };
  const style = el('style');
  style.textContent = STYLE;
  const root = el('div', { class: 'bu-root', 'data-theme': api.context.theme });
  container.replaceChildren(style, root);
  let observer = null;
  let ticket = 0;

  const load = async () => {
    const mine = ++ticket;
    state.loading = true;
    state.error = null;
    render();
    try {
      const data = await api.rpc('GET', `/usage?days=${state.days}&tz=${encodeURIComponent(timeZone)}`);
      if (mine !== ticket) {
        return;
      }
      state.data = data;
    } catch (err) {
      if (mine !== ticket) {
        return;
      }
      state.error = err?.message ?? String(err);
    }
    state.loading = false;
    render();
  };

  const header = () =>
    el(
      'div',
      { class: 'bu-bar' },
      el('div', { class: 'bu-title' }, 'Bedrock usage'),
      el(
        'div',
        { class: 'bu-seg', role: 'group', 'aria-label': 'Range' },
        RANGES.map((days) =>
          el(
            'button',
            {
              type: 'button',
              'aria-pressed': String(state.days === days),
              onclick: () => {
                state.days = days;
                load();
              }
            },
            `${days} days`
          )
        )
      ),
      el('button', { type: 'button', class: 'bu-btn', onclick: load }, 'Refresh')
    );

  const chartCard = (data) => {
    let body;
    if (data.totals.responses === 0) {
      body = el('div', { class: 'bu-empty' }, 'No responses in this range.');
    } else if (state.view === 'table') {
      body = dailyTable(data.daily);
    } else {
      body = el('div', { class: 'bu-chart' });
      // Drawn at the pixel width of the card, and again when that width changes.
      observer = new ResizeObserver(() => drawChart(body, data.daily));
      observer.observe(body);
    }
    return el(
      'div',
      { class: 'bu-card' },
      el(
        'div',
        { class: 'bu-head' },
        el('div', { class: 'bu-h' }, 'Cost per day, US$'),
        el(
          'button',
          {
            type: 'button',
            class: 'bu-btn',
            onclick: () => {
              state.view = state.view === 'chart' ? 'table' : 'chart';
              render();
            }
          },
          state.view === 'chart' ? 'Show as table' : 'Show as chart'
        )
      ),
      body
    );
  };

  // The one paid call. It runs when the button is pressed and at no other time.
  const readBill = async () => {
    state.billBusy = true;
    state.billError = null;
    render();
    try {
      const result = await api.rpc('POST', '/billed');
      state.billError = result?.error ?? null;
    } catch (err) {
      state.billError = err?.message ?? String(err);
    }
    state.billBusy = false;
    load();
  };

  const billedCard = ({ billed, pricing }) => {
    // A read is one request for the service names and one or more for the usage types, at US$0.01 each.
    const price = billed ? `about ${usd(billed.requests * 0.01)}` : 'from US$0.02';
    const label = state.billBusy ? 'Reading the bill' : `${billed ? 'Read again' : 'Read the bill'}, ${price}`;
    const toggleDays = () => {
      state.showDays = !state.showDays;
      render();
    };
    return el(
      'div',
      { class: 'bu-card' },
      el(
        'div',
        { class: 'bu-head' },
        el(
          'div',
          { class: 'bu-h' },
          billed ? `Billed by AWS, ${billed.from} to ${billed.to}, UTC days` : 'Billed by AWS'
        ),
        el('button', { type: 'button', class: 'bu-btn', disabled: state.billBusy, onclick: readBill }, label)
      ),
      state.billError && warning(state.billError, true),
      billed?.truncated && warning('The last read stopped after ten requests. The bill below is incomplete.', true),
      billed
        ? billedBody(billed, state.showDays, toggleDays)
        : el(
            'div',
            { class: 'bu-note' },
            el(
              'p',
              {},
              'Compare the estimate with the bill in Cost Explorer. A read is two or more requests at US$0.01 each ',
              'and needs the IAM action ',
              el('code', {}, 'ce:GetCostAndUsage'),
              ` on the ${pricing.profile} profile. Nothing is read until the button is pressed.`
            )
          )
    );
  };

  const body = () => {
    const { data, error } = state;
    if (!data) {
      return error
        ? [warning(`Usage could not be loaded: ${error}`)]
        : [
            el(
              'div',
              { class: 'bu-card bu-empty' },
              'Reading transcripts. A first read takes about ten seconds per gigabyte.'
            )
          ];
    }
    const unpriced = data.totals.unpricedResponses;
    return [
      error && warning(`The refresh failed: ${error}. The figures below are from the last read.`),
      data.pricing.error && warning(`The AWS price list could not be read: ${data.pricing.error}.`),
      unpriced > 0 &&
        warning(`${number(unpriced)} responses have no rate. Their tokens are counted and their cost is left out.`),
      tiles(data),
      chartCard(data),
      ranked(
        'By model',
        'Model',
        data.byModel.map((model) => ({ ...model, label: model.name })),
        data.totals.cost
      ),
      ranked(
        'By project',
        'Project',
        data.byProject.map((project) => ({ ...project, label: project.project })),
        data.totals.cost
      ),
      // One tool is the whole total, and a table of one row says nothing.
      data.byTool?.length > 1 &&
        ranked(
          'By tool',
          'Tool',
          data.byTool.map((tool) => ({ ...tool, label: tool.tool })),
          data.totals.cost
        ),
      billedCard(data),
      rates(data),
      notes(data)
    ];
  };

  const render = () => {
    observer?.disconnect();
    observer = null;
    root.classList.toggle('bu-busy', state.loading);
    root.replaceChildren(el('div', { class: 'bu-wrap' }, header(), el('div', { class: 'bu-body' }, body())));
  };

  const stopContext = api.onContextChange((context) => root.setAttribute('data-theme', context.theme));
  cleanups.set(container, () => {
    ticket += 1;
    stopContext();
    observer?.disconnect();
  });
  load();
};

export const unmount = (container) => {
  cleanups.get(container)?.();
  cleanups.delete(container);
  container.replaceChildren();
};
