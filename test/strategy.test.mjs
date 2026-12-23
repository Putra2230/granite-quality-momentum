// Offline unit tests for strategy.mjs — run: node test/strategy.test.mjs
import assert from 'node:assert';
import { UNIVERSE, CONFIG, scoreSymbol, regimeMultiplier, targetWeights, mppm, maxDrawdown } from '../strategy.mjs';

const up = (n, start, drift, wiggle = 0.002) =>
  Array.from({ length: n }, (_, i) => start * (1 + drift) ** i * (1 + wiggle * Math.sin(i / 3)));
const down = (n, start, drift) => up(n, start, -drift);

// Quality gate: steady uptrend scores, downtrend is rejected.
assert.ok(scoreSymbol('X', up(120, 100, 0.002)), 'uptrend should score');
assert.equal(scoreSymbol('X', down(120, 100, 0.002)), null, 'downtrend must be gated out');
assert.equal(scoreSymbol('X', up(40, 100, 0.002)), null, 'short history must be rejected');

// Regime brake: SPY uptrend calm = 1, downtrend halves.
assert.equal(regimeMultiplier(up(120, 500, 0.001, 0.001)), 1);
assert.ok(regimeMultiplier(down(120, 500, 0.002)) <= 0.5);

// Weights: gross respects cap, per-name cap holds, only gated names appear.
const history = new Map(UNIVERSE.map((s, i) => [s, up(120, 100 + i * 10, 0.0008 + (i % 5) * 0.0006)]));
const { weights, regime } = targetWeights(history);
const gross = [...weights.values()].reduce((a, b) => a + b, 0);
assert.ok(weights.size > 0 && weights.size <= CONFIG.maxNames, 'name count within cap');
assert.ok(gross <= CONFIG.grossCap * regime + 1e-9, `gross ${gross} within cap`);
for (const w of weights.values()) assert.ok(w <= CONFIG.maxNameFrac + 1e-9, 'per-name cap holds');

// All-down universe -> cash (no weights), never forced trades.
const bear = new Map(UNIVERSE.map((s) => [s, down(120, 100, 0.002)]));
assert.equal(targetWeights(bear).weights.size, 0, 'bear universe stays in cash');

// MPPM: flat = 0, steady gains beat volatile gains at gamma=10.
assert.ok(Math.abs(mppm([0, 0, 0, 0, 0])) < 1e-12);
assert.ok(mppm([0.002, 0.002, 0.002, 0.002, 0.002]) > mppm([0.03, -0.02, 0.03, -0.02, 0.0]));
assert.ok(maxDrawdown([0.01, -0.02, 0.01]) > 0.019);

console.log('all strategy tests passed');
