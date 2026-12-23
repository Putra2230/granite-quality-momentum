// Granite Quality Momentum — pure strategy logic (no I/O), shared by bot + tests.
//
// Design target: MPPM(gamma=10) over five NYSE sessions. That metric punishes
// variance roughly five times harder than a Sharpe-style objective, and with
// only five daily splits one bad gap can erase the week, so the book is
// deliberately boring:
//   * long-only, diversified across the strongest liquid large-caps,
//   * gross exposure capped at 45% of equity (below the one-session version:
//     five splits compound variance, and the Christmas weekend gap sits
//     between session two and three),
//   * inverse-volatility weights so no single name dominates the variance,
//   * a hard quality gate (price above its 50-day mean, positive 60-day trend)
//     so we never catch falling knives,
//   * a market-regime brake: if SPY itself is below its 50-day mean or its
//     20-day realised vol spikes, gross exposure is halved (or quartered).
// The bot rebalances once per session and flattens before the early close on
// Dec 24 (flat over the holiday weekend) and before the final close on
// Dec 30, so no position hangs over a multi-day gap or past the window.

export const UNIVERSE = [
  'SPY', 'QQQ', 'IWM', 'AAPL', 'MSFT', 'NVDA', 'AMZN', 'GOOGL', 'META',
  'AVGO', 'JPM', 'XOM', 'UNH', 'V', 'MA', 'COST', 'HD', 'PG', 'JNJ',
  'WMT', 'NFLX', 'AMD', 'CRM', 'ORCL',
];

export const CONFIG = {
  maxNames: 8,          // diversification cap
  grossCap: 0.45,       // max fraction of equity in the calm regime (regime brake scales it down)
  maxNameFrac: 0.10,    // max fraction of equity in any single name
  minScore: 0,          // only positive risk-adjusted momentum qualifies
};

const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;

export function dailyReturns(closes) {
  const out = [];
  for (let i = 1; i < closes.length; i++) out.push(closes[i] / closes[i - 1] - 1);
  return out;
}

export function realisedVol(closes, window = 20) {
  const rets = dailyReturns(closes).slice(-window);
  if (rets.length < 5) return null;
  const m = mean(rets);
  const variance = mean(rets.map((r) => (r - m) ** 2));
  return Math.sqrt(variance); // per-day vol
}

/** Score one symbol from its daily closes (oldest first). Null when unusable. */
export function scoreSymbol(symbol, closes) {
  if (!Array.isArray(closes) || closes.length < 61) return null;
  if (closes.some((c) => !Number.isFinite(c) || c <= 0)) return null;
  const last = closes[closes.length - 1];
  const sma50 = mean(closes.slice(-50));
  const mom20 = last / closes[closes.length - 21] - 1;
  const mom60 = last / closes[closes.length - 61] - 1;
  const vol = realisedVol(closes, 20);
  if (vol === null || vol <= 0) return null;
  // Quality gate: established uptrend only.
  if (last <= sma50 || mom60 <= 0) return null;
  // Risk-adjusted momentum: recent trend per unit of daily vol, with a
  // slower-trend confirmation term so one hot week cannot dominate.
  const score = (mom20 / (vol * Math.sqrt(20))) + 0.5 * (mom60 / (vol * Math.sqrt(60)));
  return { symbol, last, sma50, mom20, mom60, vol, score };
}

/** Regime multiplier in (0,1] from SPY closes: trend + vol brake. */
export function regimeMultiplier(spyCloses) {
  if (!Array.isArray(spyCloses) || spyCloses.length < 51) return 0.5;
  const last = spyCloses[spyCloses.length - 1];
  const sma50 = mean(spyCloses.slice(-50));
  const vol = realisedVol(spyCloses, 20) ?? 0.01;
  let mult = 1;
  if (last <= sma50) mult *= 0.5;          // broad market in a downtrend
  if (vol > 0.018) mult *= 0.5;           // ~29% annualised: stressed tape
  else if (vol > 0.013) mult *= 0.75;     // ~21% annualised: choppy tape
  return mult;
}

/**
 * Build target weights (fraction of equity per symbol).
 * history: Map/object symbol -> closes[]. Returns {weights: Map, regime, ranked}.
 */
export function targetWeights(history, config = CONFIG) {
  const get = (s) => (history instanceof Map ? history.get(s) : history[s]);
  const ranked = UNIVERSE
    .map((s) => scoreSymbol(s, get(s)))
    .filter((r) => r && r.score > config.minScore)
    .sort((a, b) => b.score - a.score)
    .slice(0, config.maxNames);
  const regime = regimeMultiplier(get('SPY'));
  const gross = config.grossCap * regime;
  const weights = new Map();
  if (ranked.length === 0 || gross <= 0) return { weights, regime, ranked };
  // Inverse-vol weights, then cap per name and renormalise once.
  const inv = ranked.map((r) => 1 / r.vol);
  const invSum = inv.reduce((a, b) => a + b, 0);
  let capped = ranked.map((r, i) => Math.min(config.maxNameFrac, gross * inv[i] / invSum));
  const cappedSum = capped.reduce((a, b) => a + b, 0);
  if (cappedSum > 0 && cappedSum < gross) {
    // Redistribute the capped-off remainder to uncapped names pro-rata.
    const room = capped.map((w) => config.maxNameFrac - w);
    const roomSum = room.reduce((a, b) => a + b, 0);
    const extra = Math.min(gross - cappedSum, roomSum);
    if (roomSum > 0) capped = capped.map((w, i) => w + extra * room[i] / roomSum);
  }
  // Drop dust weights: a <0.5%-of-equity position cannot move MPPM but its
  // entry/exit orders still add fees and variance.
  ranked.forEach((r, i) => { if (capped[i] >= 0.005) weights.set(r.symbol, capped[i]); });
  return { weights, regime, ranked };
}

/** Annualised MPPM at relative risk aversion gamma over daily returns. */
export function mppm(dailyRets, gamma = 10, periodsPerYear = 252) {
  if (!dailyRets.length) return 0;
  const g = dailyRets.map((r) => Math.pow(1 + r, 1 - gamma));
  return (periodsPerYear / (1 - gamma)) * Math.log(mean(g));
}

export function maxDrawdown(dailyRets) {
  let equity = 1, peak = 1, worst = 0;
  for (const r of dailyRets) {
    equity *= 1 + r;
    peak = Math.max(peak, equity);
    worst = Math.max(worst, 1 - equity / peak);
  }
  return worst;
}
