// Breakout Rider — a long-only cbBTC trend bot for make.fun btc-race-24h-20261201-1800.
//
// Idea: on 1-minute bars the round-trip cost is ~26 bps, so the bot only trades
// when a move is big enough to pay for itself. It waits for a real trend, then
// rides it with a trailing stop instead of churning on every wiggle:
//
//   Entry (flat only, whole cash): EMA(20) above EMA(180) AND the close at a
//     new 90-bar high — a breakout confirmed by the trend, not a lone spike.
//   Exit (whole position): the close falls 1.0% below the highest close since
//     entry (trailing stop), or the position is worth 1% under its cost.
//     There is deliberately NO exit on an EMA(20)-below-EMA(180) cross: on the
//     dev window the cross fired on noise in the middle of a slow grind
//     (exit at 60,324, re-entry 49 bars later at 60,585), and the extra round
//     trip cost more than the second leg earned. The trailing stop plus the
//     hard stop cap any single trade's loss near 1% instead, and the circuit
//     breaker below still halts entries after a bad regime read.
//   Pause: 15 bars after any sell before a new entry, so a whipsaw cannot
//     re-enter on the same bounce.
//   Circuit breaker: a losing round trip arms a slope filter (the slow EMA
//     must be rising over 30 bars before the next entry; a win disarms it),
//     and a single loss over 1% of entry equity, or 2% cumulative realised
//     losses, halts entries for the rest of the window. One bad regime read
//     should not be allowed to bleed the day away.
//
// Everything is deterministic: plain float64 on the closes, no clock, no
// randomness, no network, no files. The same bars give the same orders.

import { runBars, type Bar, type BarsState, type BuyInput, type OrderInput, type SellInput } from './vendor/makefun-bars.ts';

const SYMBOL = 'CBBTC';
const FAST_SPAN = 20;
const SLOW_SPAN = 180;
const BREAKOUT_BARS = 90;
const TRAIL_BPS = 100;
const STOP_BPS = 100;
const COOLDOWN_BARS = 15;
const SLOPE_BARS = 30;
const BIG_LOSS_BPS = 100;
const CUM_LOSS_BPS = 200;
const MAX_SLIPPAGE_BPS = 100;

/** One EMA: the closes it has seen until it starts, then its value. */
interface Ema {
  span: number;
  warm: number[];
  value: number | null;
}

function emaStep(e: Ema, close: number): void {
  if (e.value !== null) {
    e.value += (2 / (e.span + 1)) * (close - e.value);
    return;
  }
  e.warm.push(close);
  if (e.warm.length === e.span) e.value = e.warm.reduce((a, x) => a + x, 0) / e.span;
}

const closes: number[] = [];
const slowValues: (number | null)[] = [];
const fast: Ema = { span: FAST_SPAN, warm: [], value: null };
const slow: Ema = { span: SLOW_SPAN, warm: [], value: null };

let peak = 0;
let buyNotional = 0n;
/** Equity at the moment the current position was bought (the base for the big-loss halt). */
let entryEquity = 0n;
let cooldownUntil = -1;
let armed = false;
let halted = false;
let cumLoss = 0n;

function slowRising(): boolean {
  const n = slowValues.length;
  if (n <= SLOPE_BARS || slow.value === null) return false;
  const then = slowValues[n - 1 - SLOPE_BARS];
  return then !== null && then !== undefined && slow.value > then;
}

await runBars({
  onBatch(state: BarsState, batch) {
    const bar: Bar | undefined = batch.bars.find((b) => b.symbol === SYMBOL);
    // Fold this batch's fills in first: they filled at this bar's open.
    for (const fill of batch.fills) {
      if (fill.symbol !== SYMBOL || fill.status !== 'filled') continue;
      if (fill.side === 'buy') {
        buyNotional = BigInt(fill.notional_quote_units);
        entryEquity = state.equity;
        const close = state.close(SYMBOL);
        peak = close === null ? 0 : Number(close);
      } else {
        const realised = (BigInt(fill.notional_quote_units) - BigInt(fill.fee_quote_units)) - buyNotional;
        buyNotional = 0n;
        if (realised < 0n) {
          cumLoss += -realised;
          const startEquity = BigInt(state.hello.capital.quote_units);
          if (-realised * 10_000n > entryEquity * BigInt(BIG_LOSS_BPS) || cumLoss * 10_000n > startEquity * BigInt(CUM_LOSS_BPS)) {
            halted = true;
          } else {
            armed = true;
          }
        } else {
          armed = false;
        }
        cooldownUntil = state.seq + COOLDOWN_BARS;
      }
    }
    if (bar === undefined) return [];
    const close = Number(bar.c);
    closes.push(close);
    emaStep(fast, close);
    emaStep(slow, close);
    slowValues.push(slow.value);
    if (state.warmingUp) return [];

    const held = state.positions.get(SYMBOL);
    if (held !== undefined) {
      if (close > peak) peak = close;
      const value = state.value(SYMBOL, held.qty);
      // No EMA cross-down exit: the cross fires on noise in a slow grind and
      // the forced re-entry costs more than it earns (see header). The trade
      // ends on the trailing stop or the hard stop only.
      const trailed = close <= peak * (1 - TRAIL_BPS / 10_000);
      const stopped = value * 10_000n <= held.cost * BigInt(10_000 - STOP_BPS);
      if (trailed || stopped) {
        const sell: SellInput = { side: 'sell', symbol: SYMBOL, qty: held.qty, max_slippage_bps: MAX_SLIPPAGE_BPS };
        return [sell];
      }
      return [];
    }

    if (halted || state.seq < cooldownUntil) return [];
    if (fast.value === null || slow.value === null || fast.value <= slow.value) return [];
    const lo = Math.max(0, closes.length - BREAKOUT_BARS);
    let high = closes[lo]!;
    for (let i = lo + 1; i < closes.length; i++) if (closes[i]! > high) high = closes[i]!;
    if (close < high) return [];
    if (armed && !slowRising()) return [];
    if (state.cash < BigInt(state.hello.fees.min_notional_quote_units)) return [];
    const buy: BuyInput = { side: 'buy', symbol: SYMBOL, notional_quote_units: state.cash, max_slippage_bps: MAX_SLIPPAGE_BPS };
    const orders: OrderInput[] = [buy];
    return orders;
  },
});
