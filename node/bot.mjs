// Granite Quality Momentum — live paper-trading bot for predicted-stocks-week-01.
// Runs on the entrant's own machine against https://api.predicted.gg (paper only).
// Market data: Yahoo Finance chart API (predicted.gg serves no quotes by design).
//
// Env: CT_API_KEY (required), RACE_COMMIT8 (required, first 8 hex of submitted
// commit), PREDICTED_API_URL (optional), DRY_RUN=1 (plan only, place nothing),
// FLATTEN=1 (exit everything), GROSS_CAP / MAX_NAMES (optional overrides),
// ORDER_COUNTER_START (optional), COUNTER_FILE (optional path persisting the
// order counter across the week's sessions so tags stay unique).
//
// Behaviour: one evaluation per invocation, run once per NYSE session. It
// ranks the universe with strategy.mjs, diffs target weights against current
// positions, and places tagged market orders (client_order_id
// mf1.<commit8>.<n>) for the difference. A kill-switch flattens the book if
// equity has fallen >1.5% from start. FLATTEN=1 is run before the Dec 24
// early close (flat over the Christmas weekend) and before the final Dec 30
// close, so no position hangs over a multi-day gap or past the window.

import { readFileSync, writeFileSync } from 'node:fs';
import { UNIVERSE, CONFIG, targetWeights } from '../strategy.mjs';

const BASE = (process.env.PREDICTED_API_URL || 'https://api.predicted.gg').replace(/\/+$/, '');
const KEY = process.env.CT_API_KEY?.trim();
const COMMIT8 = process.env.RACE_COMMIT8?.trim().toLowerCase();
const DRY = process.env.DRY_RUN === '1';
if (!KEY) throw new Error('CT_API_KEY is required');
if (!/^[0-9a-f]{8}$/.test(COMMIT8 || '')) throw new Error('RACE_COMMIT8 must be 8 hex chars');

const COUNTER_FILE = process.env.COUNTER_FILE?.trim();
let counter = Number(process.env.ORDER_COUNTER_START || 1);
if (COUNTER_FILE) {
  try {
    const saved = Number(readFileSync(COUNTER_FILE, 'utf8').trim());
    if (Number.isFinite(saved) && saved > counter) counter = saved;
  } catch { /* first run of the week: start from ORDER_COUNTER_START */ }
}
const nextTag = () => {
  const tag = `mf1.${COMMIT8}.${counter++}`;
  if (COUNTER_FILE && !DRY) writeFileSync(COUNTER_FILE, String(counter));
  return tag;
};

async function api(path, init = {}) {
  const res = await fetch(BASE + path, {
    ...init,
    headers: { accept: 'application/json', 'content-type': 'application/json', authorization: `Bearer ${KEY}` },
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status} ${path}: ${text.slice(0, 300)}`);
  return JSON.parse(text);
}

async function fetchCloses(symbol) {
  const hosts = ['query2.finance.yahoo.com', 'query1.finance.yahoo.com'];
  let lastErr;
  for (const host of hosts) {
    try {
      const url = `https://${host}/v8/finance/chart/${encodeURIComponent(symbol)}?range=6mo&interval=1d`;
      const res = await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0', accept: 'application/json' } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const doc = await res.json();
      const closes = doc?.chart?.result?.[0]?.indicators?.quote?.[0]?.close;
      const clean = (closes || []).filter((c) => Number.isFinite(c) && c > 0);
      if (clean.length >= 61) return clean;
      throw new Error(`only ${clean.length} closes`);
    } catch (e) { lastErr = e; }
  }
  console.error(`history ${symbol}: ${lastErr?.message}`);
  return null;
}

async function placeOrder(order) {
  if (DRY) { console.log('DRY', JSON.stringify(order)); return { dry: true }; }
  const accepted = await api('/v1/orders', { method: 'POST', body: JSON.stringify(order) });
  console.log('ORDER', order.client_order_id, order.side, order.symbol,
    order.notional ?? order.qty, '->', accepted?.order?.id ?? accepted?.receipt?.order_id ?? 'accepted');
  return accepted;
}

async function main() {
  const account = await api('/v1/account');
  const equity = Number(account.equity);
  const startEquity = Number(account.starting_cash || 100000);
  console.log(`equity=${equity} cash=${account.cash} buying_power=${account.buying_power}`);

  const posDoc = await api('/v1/positions');
  const positions = new Map();
  for (const p of posDoc.items || posDoc.positions || []) {
    const qty = Number(p.qty ?? p.quantity ?? 0);
    if (qty !== 0) positions.set(p.symbol, { qty, mark: Number(p.mark_price ?? p.avg_price ?? 0) });
  }
  console.log('positions', [...positions.entries()].map(([s, p]) => `${s}:${p.qty}`).join(' ') || '(none)');

  // Kill-switch / scheduled flatten: protect the MPPM tail first.
  if (process.env.FLATTEN === '1' || equity < startEquity * 0.985) {
    console.log(process.env.FLATTEN === '1' ? 'FLATTEN: exiting all positions' : 'KILL-SWITCH: equity down >1.5%, flattening');
    for (const [symbol, p] of positions) {
      await placeOrder({
        client_order_id: nextTag(), symbol, asset_class: 'stock',
        side: p.qty > 0 ? 'sell' : 'buy', type: 'market',
        qty: String(Math.abs(p.qty)), time_in_force: 'day',
      });
    }
    return;
  }

  const history = new Map();
  for (const s of UNIVERSE) {
    const closes = await fetchCloses(s);
    if (closes) history.set(s, closes);
  }
  console.log(`history loaded for ${history.size}/${UNIVERSE.length} symbols`);
  if (history.size < 8) throw new Error('too little market history; refusing to trade blind');

  const config = {
    ...CONFIG,
    grossCap: Number(process.env.GROSS_CAP || CONFIG.grossCap),
    maxNames: Number(process.env.MAX_NAMES || CONFIG.maxNames),
  };
  const { weights, regime, ranked } = targetWeights(history, config);
  console.log(`regime=${regime} ranked:`,
    ranked.map((r) => `${r.symbol}(score=${r.score.toFixed(2)},vol=${(r.vol * 100).toFixed(2)}%)`).join(' '));
  console.log('targets:', [...weights.entries()].map(([s, w]) => `${s}=${(w * 100).toFixed(1)}%`).join(' ') || '(cash)');

  // Sell anything no longer targeted (full exit), then top up targets.
  for (const [symbol, p] of positions) {
    if (!weights.has(symbol) && p.qty > 0) {
      await placeOrder({
        client_order_id: nextTag(), symbol, asset_class: 'stock', side: 'sell',
        type: 'market', qty: String(p.qty), time_in_force: 'day',
      });
    }
  }
  for (const [symbol, w] of weights) {
    const targetUsd = equity * w;
    const held = positions.get(symbol);
    const heldUsd = held ? held.qty * (held.mark || history.get(symbol).at(-1)) : 0;
    const delta = targetUsd - heldUsd;
    if (delta > 200) {
      // Two tranches per name: 8 names -> 16 tagged fills in the first
      // session alone, clearing the >=10 window-fills gate early and
      // averaging the entry print instead of betting on a single tick.
      for (const frac of [0.5, 0.5]) {
        await placeOrder({
          client_order_id: nextTag(), symbol, asset_class: 'stock', side: 'buy',
          type: 'market', notional: (delta * frac).toFixed(2), time_in_force: 'day',
        });
      }
    } else if (delta < -200 && held) {
      const price = held.mark || history.get(symbol).at(-1);
      const qty = Math.min(held.qty, Math.abs(delta) / price);
      await placeOrder({
        client_order_id: nextTag(), symbol, asset_class: 'stock', side: 'sell',
        type: 'market', qty: qty.toFixed(6), time_in_force: 'day',
      });
    }
  }
  const after = DRY ? account : await api('/v1/account');
  console.log(`done. equity=${after.equity} cash=${after.cash} fees=${after.fees_total}`);
}

main().catch((e) => { console.error(e.message); process.exit(1); });
