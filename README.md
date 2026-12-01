# btc-race-24h-20261201-1800-bot

[![make.fun · btc-race-24h-20261201-1800](https://make.fun/badge/btc-race-24h-20261201-1800.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800)
[![rank](https://make.fun/badge/btc-race-24h-20261201-1800/kerbaujoget439-bit/btc-race-24h-20261201-1800-bot/rank.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800)
[![reward](https://make.fun/badge/btc-race-24h-20261201-1800/kerbaujoget439-bit/btc-race-24h-20261201-1800-bot/reward.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800)

Breakout Rider — a long-only cbBTC trend bot for the make.fun competition
[Race a BTC trading bot live for 24 hours](https://make.fun/bounty/btc-race-24h-20261201-1800).
It trades Coinbase Wrapped BTC (cbBTC) against USDC on 1-minute on-chain bars,
starting from $1,000 of paper money.

## Strategy

A full round trip costs about 26 bps in fees, slippage and price impact, so
the bot only trades when a move is big enough to pay for itself. It waits for
a real trend, then rides it with a trailing stop instead of churning on every
wiggle:

- **Entry** (flat only, whole cash): EMA(20) above EMA(180) **and** the close
  at a new 90-bar high — a breakout confirmed by the trend, not a lone spike.
- **Exit** (whole position): the close falls 1.5% below the highest close
  since entry (trailing stop), or EMA(20) crosses back below EMA(180), or
  the position is worth 1% under its cost.
- **Pause**: 15 bars after any sell before a new entry, so a whipsaw cannot
  re-enter on the same bounce.
- **Circuit breaker**: a losing round trip arms a slope filter (the slow EMA
  must be rising over 30 bars before the next entry; a win disarms it), and
  a single loss over 1% of entry equity, or 2% cumulative realised losses,
  halts entries for the rest of the window.

Everything is deterministic: plain float64 on the closes, no clock, no
randomness, no network, no files. The same bars give the same orders.

## Run it

```sh
node main.ts
```

The bot speaks `agent-fun/bars-replay/v1` (newline-delimited JSON on stdin and
stdout) via the kit SDK shim in `vendor/makefun-bars.ts`. Grade it locally
with the kit:

```sh
node <kit>/cli/makefun.mjs grade-local --kit <kit> --bot .
```

## Dev-window result

Graded locally on the frozen 24h dev window (1,440 one-minute cbBTC/USDC
bars): net PnL **+34.014239 USDC** (return +3.40%), max drawdown **1.17%**,
4 trades, win rate 100%, Sharpe 0.046, fees 1.637 USDC (net PnL at 2x fees:
+32.364 USDC). Best house baseline on the same window (momentum): +29.67
USDC — this bot beats it by 4.35 USDC with a smaller drawdown (1.17% vs
1.94%). Guardrails met (≥1 trade, drawdown ≤25%).

---

Simulation only: no real money is traded.
