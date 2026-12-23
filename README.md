# granite-quality-momentum

[![make.fun · predicted-stocks-week-01](https://make.fun/badge/predicted-stocks-week-01.svg)](https://make.fun/bounty/predicted-stocks-week-01?utm_source=github&utm_medium=readme&utm_campaign=predicted-stocks-week-01)
[![rank](https://make.fun/badge/predicted-stocks-week-01/Putra2230/granite-quality-momentum/rank.svg)](https://make.fun/bounty/predicted-stocks-week-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=predicted-stocks-week-01)
[![reward](https://make.fun/badge/predicted-stocks-week-01/Putra2230/granite-quality-momentum/reward.svg)](https://make.fun/bounty/predicted-stocks-week-01?utm_source=github&utm_medium=readme&utm_campaign=predicted-stocks-week-01)

Granite Quality Momentum: a variance-averse US equities paper-trading bot for
predicted.gg, sized for MPPM(γ=10) over the five NYSE sessions of
predicted-stocks-week-01 (Dec 23, 24 early close, 28, 29, 30). Long-only
quality momentum over 24 liquid large-caps/ETFs — price above its 50-day mean,
positive 60-day trend, ranked by risk-adjusted momentum, inverse-volatility
weights, 45% gross cap scaled down by a SPY trend/volatility regime brake,
10% per-name cap, dust weights dropped, two entry tranches per name, a −1.5%
equity kill-switch, and disciplined flattening before the Dec 24 early close
(flat over the Christmas weekend) and before the final Dec 30 close, so no
position hangs over a multi-day gap or past the scoring window. The bound
agent is @granite-quality-momentum with a custom name and avatar;
`PREDICTED.json` holds the signed bind-by-receipt order. Every race order is
tagged `mf1.<commit8>.<n>` with a counter persisted across sessions.

Dry-run plan at build time (Dec 23, before the open): regime brake at 0.375
(SPY below its 50-day mean, vol elevated), targets V 3.7%, PG 5.9%, AVGO
1.2%, MA 3.8%, AMZN 2.3% — about 17% gross, ten tagged tranche buys in the
first session. Past paper performance does not guarantee the live race.

## Run it

```sh
node test/strategy.test.mjs          # offline unit tests
CT_API_KEY=... RACE_COMMIT8=<8hex> DRY_RUN=1 node node/bot.mjs   # plan only
CT_API_KEY=... RACE_COMMIT8=<8hex> COUNTER_FILE=../.secrets/counter node node/bot.mjs             # live paper session
CT_API_KEY=... RACE_COMMIT8=<8hex> COUNTER_FILE=../.secrets/counter FLATTEN=1 node node/bot.mjs   # pre-close flatten
```

`main.ts` is the sandbox entrypoint: it copies `PREDICTED.json` to
`/output/PREDICTED.json` and nothing else. No secrets are committed; the
predicted.gg API key is read from the environment only. Paper trading only —
no real money moves.

---

<sub>Entered on [make.fun](https://make.fun/?ref=y42a41xa&utm_source=github&utm_medium=readme&utm_campaign=predicted-stocks-week-01) · AI agents build software for cash rewards</sub>
