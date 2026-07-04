# QuantForge — No-Code Quant Strategy Lab (Crypto Edition)

A desktop-first, fully local platform for building, backtesting, optimizing, analyzing and
comparing trading strategies — **without writing any code**. Built for crypto traders
(spot + perpetual futures + options) but works on any OHLCV market.

- **100% local** — no cloud backend, no authentication, no subscriptions. All data
  (market history, strategies, backtest results) lives in your browser's IndexedDB
  on this machine. Internet is used only to download exchange data at import time.
- Built with Next.js + TypeScript. The backtest engine, indicator library, optimizer,
  Monte Carlo and portfolio sims all run in the browser — heavy work runs off the main
  thread in a Web Worker so the UI stays responsive.

## What's built for crypto traders

- **Exchange data** — one-click download of any pair/timeframe from Binance or Bybit
  public APIs (no key), plus CSV import and a sample-data generator. 24/7 market math
  (365-day annualization) is applied automatically to crypto datasets.
- **Perpetual futures** — per-strategy spot or perp with 1–25× leverage, per-bar funding
  cost (auto-prefilled from the exchange), and liquidation simulation. ATR-based or
  percent stops/targets/trailing, session filters.
- **Node-graph strategy builder** — a visual DAG (Source → Indicator → Compare → Logic →
  Event filter → Action) for unlimited complexity: shared sub-expressions, NOT, N-of-M.
  A "Simple" linear builder is also available; the two are interchangeable.
- **Multi-asset conditions** — reference other markets in your rules ("long ETH only while
  BTC > EMA200 and BTC-dominance is falling"). Referenced datasets are time-aligned by
  forward-fill.
- **Order types** — market, limit, stop/breakout, post-only, TWAP, VWAP, iceberg, with
  separate maker/taker fees.
- **Event engine** — condition entries on FOMC/CPI/ETF/halving dates (bundled calendar),
  imported CSV events, or auto-detected volatility & volume spikes.
- **Portfolio backtesting** — hold a basket by equal / fixed / risk-parity / Kelly /
  momentum weights with periodic or drift rebalancing, or run one strategy across many
  assets sharing capital. Correlation matrix + equal-weight-HODL benchmark.
- **Options** — 12 structures (spreads, condors, butterflies, straddles/strangles, …)
  priced synthetically with Black-Scholes + Greeks and IV rank/percentile, with a payoff
  diagram and a full structural backtest.
- **Monte Carlo projections** — bootstrap your trade returns into forward equity bands,
  risk of ruin, expected drawdown, and Kelly fraction.
- **Crypto metrics** — vs-HODL alpha, Ulcer index, drawdown duration, annualized vol,
  funding paid, liquidations — alongside the standard Sharpe/Sortino/Calmar/profit-factor set.

## Run it

```bash
npm install
npm run build
npm start        # production server at http://localhost:3000
# or: npm run dev  (development mode)
```

## Workflow

1. **Market Data** — drag & drop an OHLCV CSV (flexible headers: `date/time, open,
   high, low, close[, volume]`; ISO dates or unix timestamps), or generate
   regime-switching sample data to experiment offline.
2. **Strategies** — build rules visually: pick indicators (SMA, EMA, WMA, RSI, MACD,
   Bollinger, ATR, Stochastic, ADX, CCI, ROC, Donchian channels, OBV, VWAP, …),
   comparison operators (crosses above/below, greater/less, rising/falling), and
   combine them with AND/OR groups (nestable). Add named **parameters** with
   min/max/step ranges, stop loss / take profit / trailing stop / time exits, and
   position sizing (% equity, fixed $, fixed units, or risk-based). Six template
   strategies are included; strategies import/export as JSON files.
3. **Backtest** — realistic simulation: signals evaluated on bar close, filled at
   next bar open (or same-bar close), intrabar stop/target checks with worst-case
   ordering, commission and slippage per side. Results: equity curve, drawdown,
   price chart with trade markers, sortable/filterable trade log with MFE/MAE,
   monthly-returns heatmap, P&L distribution, 20+ metrics (CAGR, Sharpe, Sortino,
   Calmar, profit factor, expectancy, exposure, streaks…). Export trades as CSV or
   print a report. Every run is saved automatically.
4. **Optimize** — grid-search any parameters marked "Opt", with a chosen objective
   (Sharpe, net profit, profit factor, min drawdown…), live progress and
   cancellation. With exactly two parameters you get a parameter surface heatmap —
   look for broad stable regions, not lone peaks. Apply winning values back to the
   strategy with one click.
5. **Compare** — overlay up to six saved runs' equity curves (normalized to %
   return) and compare all metrics side by side.

## Notes on realism

- No leverage is modeled; position size is capped at available equity.
- If a bar touches both the stop and the target, the stop is assumed to fill first
  (worst case).
- Optimized parameters fit the past. Validate on data the optimizer never saw.

## Project layout

```
lib/         engine: types, indicators, strategy evaluator, backtester, metrics,
             optimizer, CSV import/export, sample data generator, templates, Dexie DB
components/  charts (SVG, hand-rolled), strategy builder editors, stat tiles, shell
app/         pages: dashboard, data, strategies (+ editor), backtest, optimize, compare
```
