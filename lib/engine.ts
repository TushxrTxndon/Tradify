import type {
  BacktestSettings, EquityPoint, ExitReason, MonthlyReturn, OrderKind, RiskUnit, Strategy, Trade,
} from './types';
import type { OHLCV } from './indicators';
import { atr } from './indicators';
import { SeriesCache, evalGroup, paramMap } from './strategy';
import { compileGraphSignals, hasGraph, type Signals } from './graph';
import { computeMarketEvents, materializeEvents } from './events';
import { computeMetrics } from './metrics';
import type { MarketEvent, Metrics } from './types';

const EIGHT_HOURS_MS = 8 * 3600 * 1000;
const MAINTENANCE_MARGIN = 0.005; // 0.5% — liquidation buffer for perps

export interface EngineOutput {
  trades: Trade[];
  equity: EquityPoint[];
  monthly: MonthlyReturn[];
  metrics: Metrics;
}

interface OpenPosition {
  direction: 'long' | 'short';
  entryIndex: number;
  entryTime: number;
  entryPrice: number;
  units: number;
  entryCost: number;
  stopPrice: number | null;
  targetPrice: number | null;
  trailPrice: number | null;
  trailDist: number | null; // absolute trailing distance in price (from pct or ATR)
  liqPrice: number | null; // perp liquidation price
  fundingPaid: number; // cumulative funding (positive = cost)
  orderType: OrderKind;
  peakPrice: number; // best price seen since entry (for trailing + MFE)
  troughPrice: number; // worst price seen since entry (for MAE)
}

// A resting entry order waiting to fill (limit/stop/twap/vwap span multiple bars).
interface PendingEntry {
  direction: 'long' | 'short';
  kind: OrderKind;
  signalPrice: number;
  signalIndex: number;
  sum: number; // TWAP price accumulator
  volSum: number; // VWAP volume accumulator
  pvSum: number; // VWAP price×volume accumulator
  slices: number; // bars collected for TWAP/VWAP
}

export const DEFAULT_SETTINGS: BacktestSettings = {
  initialCapital: 100_000,
  commissionPct: 0.05,
  slippagePct: 0.02,
  fillMode: 'next_open',
  fundingRatePct8h: 0.01,
  makerFeePct: 0.02,
  takerFeePct: 0.05,
};

/**
 * Bar-by-bar backtest. Signals are evaluated on bar close; entries/exits fill at
 * the next bar's open (or same-bar close in 'close' mode). Stops/targets are
 * checked intrabar against high/low, worst-case ordering (stop before target).
 */
export function runBacktest(
  strategy: Strategy,
  data: OHLCV,
  settings: BacktestSettings,
  paramOverrides?: Record<string, number>,
  sharedCache?: Map<string, Float64Array>,
  refData?: Record<string, OHLCV>,
  events?: MarketEvent[]
): EngineOutput {
  const n = data.close.length;
  const params = paramMap(strategy, paramOverrides);
  const cache = new SeriesCache(data, params, sharedCache, refData);

  // Events: merge supplied (calendar/CSV) with computed market events, materialize
  // to "bars since" arrays only when the graph actually references events.
  const usesEvents = !!strategy.graph?.nodes.some((nd) =>
    (nd.kind === 'source' && nd.source?.kind === 'event') || (nd.kind === 'filter' && nd.filter?.eventType));
  const eventBarsSince = usesEvents
    ? materializeEvents([...(events ?? []), ...computeMarketEvents(data)], data.time)
    : undefined;

  // Signal source: node-graph if present, else the linear condition trees.
  const signals: Signals = hasGraph(strategy)
    ? compileGraphSignals(strategy.graph!, cache, params, eventBarsSince)
    : {
        entryLong: (i) => evalGroup(strategy.entryLong, i, cache, params),
        exitLong: (i) => evalGroup(strategy.exitLong, i, cache, params),
        entryShort: (i) => evalGroup(strategy.entryShort, i, cache, params),
        exitShort: (i) => evalGroup(strategy.exitShort, i, cache, params),
      };

  const slip = settings.slippagePct / 100;
  const takerFee = (settings.takerFeePct ?? settings.commissionPct) / 100;
  const makerFee = (settings.makerFeePct ?? settings.commissionPct) / 100;
  const entryOrder = strategy.entryOrder ?? { kind: 'market' as OrderKind };
  const orderValidity = Math.max(1, Math.round(entryOrder.sliceBars ?? 5)); // bars a limit/stop rests
  const sliceHorizon = Math.max(1, Math.round(entryOrder.sliceBars ?? 5)); // TWAP/VWAP bars
  const wantLong = strategy.direction === 'long' || strategy.direction === 'both';
  const wantShort = strategy.direction === 'short' || strategy.direction === 'both';

  // Perp / leverage
  const isPerp = strategy.market?.type === 'perp';
  const leverage = isPerp ? Math.max(1, strategy.market!.leverage || 1) : 1;
  const fundingRate = (settings.fundingRatePct8h ?? 0) / 100;

  // ATR series only if a risk unit uses it
  const risk = strategy.risk;
  const usesAtr = risk.stopLossUnit === 'atr' || risk.takeProfitUnit === 'atr' || risk.trailingUnit === 'atr';
  const atrSeries = usesAtr ? atr(data, Math.round(risk.atrPeriod ?? 14)) : null;

  // Session/day entry filters
  const filters = strategy.filters;
  const entryAllowed = (i: number): boolean => {
    if (!filters) return true;
    const d = new Date(data.time[i]);
    if (filters.daysOfWeek && filters.daysOfWeek.length > 0 && !filters.daysOfWeek.includes(d.getUTCDay())) return false;
    if (filters.hours) {
      const hr = d.getUTCHours();
      const [start, end] = filters.hours;
      const inRange = start <= end ? hr >= start && hr < end : hr >= start || hr < end;
      if (!inRange) return false;
    }
    return true;
  };

  const riskDistance = (value: number | null, unit: RiskUnit | undefined, price: number, i: number): number | null => {
    if (value == null || value <= 0) return null;
    if (unit === 'atr') {
      const a = atrSeries ? atrSeries[i] : NaN;
      if (!Number.isFinite(a)) return null;
      return a * value;
    }
    return price * (value / 100);
  };

  let equity = settings.initialCapital;
  let cash = settings.initialCapital;
  let pos: OpenPosition | null = null;
  let pending: PendingEntry | null = null;
  let pendingExit: ExitReason | null = null;

  const trades: Trade[] = [];
  const equityCurve: EquityPoint[] = [];
  let peakEquity = settings.initialCapital;
  let barsInMarket = 0;

  const applySlippage = (price: number, side: 'buy' | 'sell') =>
    side === 'buy' ? price * (1 + slip) : price * (1 - slip);

  const positionUnits = (price: number, i: number): number => {
    const s = strategy.sizing;
    let units: number;
    switch (s.mode) {
      case 'fixed_units': units = s.value; break;
      case 'fixed_amount': units = (s.value * leverage) / price; break;
      case 'risk_pct': {
        const stopDist = riskDistance(strategy.risk.stopLossPct, strategy.risk.stopLossUnit, price, i);
        if (stopDist && stopDist > 0) {
          units = (equity * (s.value / 100)) / stopDist;
        } else {
          units = (equity * (s.value / 100) * leverage) / price;
        }
        break;
      }
      case 'pct_equity':
      default:
        units = (equity * (s.value / 100) * leverage) / price;
    }
    // Notional cannot exceed equity × leverage (margin ≤ equity).
    const maxUnits = (equity * leverage * 0.999) / price;
    return Math.max(0, Math.min(units, maxUnits));
  };

  const openPosition = (direction: 'long' | 'short', rawPrice: number, i: number, opts?: { maker?: boolean; orderType?: OrderKind }) => {
    // Maker (limit/post-only) fills at the set price with no slippage; taker fills cross the book.
    const fillPrice = opts?.maker ? rawPrice : applySlippage(rawPrice, direction === 'long' ? 'buy' : 'sell');
    const feeRate = opts?.maker ? makerFee : takerFee;
    const units = positionUnits(fillPrice, i);
    if (units <= 0 || !Number.isFinite(units)) return;
    const value = units * fillPrice;
    const cost = value * feeRate;
    cash -= cost;
    const stopDist = riskDistance(strategy.risk.stopLossPct, strategy.risk.stopLossUnit, fillPrice, i);
    const targetDist = riskDistance(strategy.risk.takeProfitPct, strategy.risk.takeProfitUnit, fillPrice, i);
    const trailDist = riskDistance(strategy.risk.trailingStopPct, strategy.risk.trailingUnit, fillPrice, i);
    // Liquidation price: loss consumes margin (1/leverage) minus maintenance buffer.
    const liqPrice = isPerp && leverage > 1
      ? (direction === 'long'
          ? fillPrice * (1 - 1 / leverage + MAINTENANCE_MARGIN)
          : fillPrice * (1 + 1 / leverage - MAINTENANCE_MARGIN))
      : null;
    pos = {
      direction,
      entryIndex: i,
      entryTime: data.time[i],
      entryPrice: fillPrice,
      units,
      entryCost: cost,
      stopPrice: stopDist == null ? null : direction === 'long' ? fillPrice - stopDist : fillPrice + stopDist,
      targetPrice: targetDist == null ? null : direction === 'long' ? fillPrice + targetDist : fillPrice - targetDist,
      trailPrice: trailDist == null ? null : direction === 'long' ? fillPrice - trailDist : fillPrice + trailDist,
      trailDist,
      liqPrice,
      fundingPaid: 0,
      orderType: opts?.orderType ?? 'market',
      peakPrice: fillPrice,
      troughPrice: fillPrice,
    };
  };

  // Try to fill a resting entry order against the current bar. Returns true if resolved
  // (filled or cancelled) so the caller clears `pending`.
  const tryFillEntry = (i: number): boolean => {
    if (!pending) return true;
    const p = pending;
    const o = data.open[i]; const h = data.high[i]; const l = data.low[i]; const c = data.close[i];
    const off = (entryOrder.offsetPct ?? 0) / 100;
    const long = p.direction === 'long';
    switch (p.kind) {
      case 'limit':
      case 'post_only': {
        const limitP = long ? p.signalPrice * (1 - off) : p.signalPrice * (1 + off);
        if (long ? l <= limitP : h >= limitP) {
          openPosition(p.direction, long ? Math.min(limitP, o) : Math.max(limitP, o), i, { maker: true, orderType: p.kind });
          return true;
        }
        return i - p.signalIndex >= orderValidity; // expire unfilled
      }
      case 'stop':
      case 'stop_limit': {
        const stopP = long ? p.signalPrice * (1 + off) : p.signalPrice * (1 - off);
        if (long ? h >= stopP : l <= stopP) {
          openPosition(p.direction, long ? Math.max(stopP, o) : Math.min(stopP, o), i, { maker: false, orderType: p.kind });
          return true;
        }
        return i - p.signalIndex >= orderValidity;
      }
      case 'twap':
      case 'iceberg': {
        p.sum += c; p.slices += 1;
        if (p.slices >= sliceHorizon) { openPosition(p.direction, p.sum / p.slices, i, { maker: false, orderType: p.kind }); return true; }
        return false;
      }
      case 'vwap': {
        p.pvSum += c * data.volume[i]; p.volSum += data.volume[i]; p.slices += 1;
        if (p.slices >= sliceHorizon) {
          const px = p.volSum > 0 ? p.pvSum / p.volSum : c;
          openPosition(p.direction, px, i, { maker: false, orderType: p.kind });
          return true;
        }
        return false;
      }
      case 'market':
      default:
        openPosition(p.direction, o, i, { maker: false, orderType: 'market' });
        return true;
    }
  };

  const closePosition = (rawPrice: number, i: number, reason: ExitReason) => {
    if (!pos) return;
    const p = pos;
    const fillPrice = applySlippage(rawPrice, p.direction === 'long' ? 'sell' : 'buy');
    const exitValue = p.units * fillPrice;
    const exitCost = exitValue * takerFee;
    const gross = p.direction === 'long'
      ? (fillPrice - p.entryPrice) * p.units
      : (p.entryPrice - fillPrice) * p.units;
    const totalCosts = p.entryCost + exitCost;
    const pnl = gross - totalCosts - p.fundingPaid;
    cash -= exitCost;
    cash += gross;
    equity = cash;
    const posValue = p.units * p.entryPrice;
    const mfe = p.direction === 'long'
      ? ((p.peakPrice - p.entryPrice) / p.entryPrice) * 100
      : ((p.entryPrice - p.troughPrice) / p.entryPrice) * 100;
    const mae = p.direction === 'long'
      ? ((p.troughPrice - p.entryPrice) / p.entryPrice) * 100
      : ((p.entryPrice - p.peakPrice) / p.entryPrice) * 100;
    trades.push({
      id: trades.length + 1,
      direction: p.direction,
      entryTime: p.entryTime,
      entryPrice: p.entryPrice,
      exitTime: data.time[i],
      exitPrice: fillPrice,
      units: p.units,
      pnl,
      pnlPct: posValue === 0 ? 0 : (pnl / (posValue / leverage)) * 100,
      costs: totalCosts,
      funding: p.fundingPaid,
      bars: i - p.entryIndex,
      exitReason: reason,
      equityAfter: equity,
      runup: mfe,
      drawdown: mae,
      orderType: p.orderType,
    });
    pos = null;
  };

  for (let i = 0; i < n; i++) {
    const o = data.open[i];
    const h = data.high[i];
    const l = data.low[i];
    const c = data.close[i];

    // 1) Execute pending fills from last bar's close signals at this bar's open
    if (settings.fillMode === 'next_open') {
      if (pos && pendingExit) {
        closePosition(o, i, pendingExit);
        pendingExit = null;
      }
      if (!pos && pending) {
        const resolved = tryFillEntry(i);
        if (resolved) pending = null;
      }
    }

    // 2) Intrabar risk exits (liquidation / stop / target / trailing), worst-case: adverse first
    if (pos) {
      const p: OpenPosition = pos;
      if (p.direction === 'long') {
        // Liquidation only fires if no protective stop/trail sits above it (they'd fill first).
        if (p.liqPrice !== null && l <= p.liqPrice
            && (p.stopPrice === null || p.stopPrice <= p.liqPrice)
            && (p.trailPrice === null || p.trailPrice <= p.liqPrice)) {
          closePosition(p.liqPrice, i, 'liquidation');
        } else if (p.stopPrice !== null && l <= p.stopPrice) {
          closePosition(Math.min(p.stopPrice, o), i, 'stop_loss');
        } else if (p.trailPrice !== null && l <= p.trailPrice) {
          closePosition(Math.min(p.trailPrice, o), i, 'trailing_stop');
        } else if (p.targetPrice !== null && h >= p.targetPrice) {
          closePosition(Math.max(p.targetPrice, o), i, 'take_profit');
        }
      } else {
        if (p.liqPrice !== null && h >= p.liqPrice
            && (p.stopPrice === null || p.stopPrice >= p.liqPrice)
            && (p.trailPrice === null || p.trailPrice >= p.liqPrice)) {
          closePosition(p.liqPrice, i, 'liquidation');
        } else if (p.stopPrice !== null && h >= p.stopPrice) {
          closePosition(Math.max(p.stopPrice, o), i, 'stop_loss');
        } else if (p.trailPrice !== null && h >= p.trailPrice) {
          closePosition(Math.max(p.trailPrice, o), i, 'trailing_stop');
        } else if (p.targetPrice !== null && l <= p.targetPrice) {
          closePosition(Math.min(p.targetPrice, o), i, 'take_profit');
        }
      }
    }

    // 3) Update trailing extremes with this bar (absolute trailing distance)
    if (pos) {
      const p: OpenPosition = pos;
      if (h > p.peakPrice) p.peakPrice = h;
      if (l < p.troughPrice) p.troughPrice = l;
      if (p.trailDist != null) {
        if (p.direction === 'long') {
          const newTrail = p.peakPrice - p.trailDist;
          if (p.trailPrice === null || newTrail > p.trailPrice) p.trailPrice = newTrail;
        } else {
          const newTrail = p.troughPrice + p.trailDist;
          if (p.trailPrice === null || newTrail < p.trailPrice) p.trailPrice = newTrail;
        }
      }
    }

    // 3b) Funding accrual for perps (paid per bar held, prorated to 8h)
    if (pos && isPerp && fundingRate !== 0) {
      const p: OpenPosition = pos;
      const barMs = i > 0 ? data.time[i] - data.time[i - 1] : EIGHT_HOURS_MS;
      const notional = p.units * c;
      const f = notional * fundingRate * (barMs / EIGHT_HOURS_MS);
      const paid = p.direction === 'long' ? f : -f; // longs pay when rate>0, shorts receive
      p.fundingPaid += paid;
      cash -= paid;
    }

    // 4) Evaluate signals at close
    if (pos) {
      const p: OpenPosition = pos;
      const maxBars = strategy.risk.maxBarsInTrade;
      const signalExit = p.direction === 'long' ? signals.exitLong(i) : signals.exitShort(i);
      const timeExit = maxBars != null && i - p.entryIndex >= maxBars;
      if (signalExit || timeExit) {
        const reason: ExitReason = signalExit ? 'signal' : 'max_bars';
        if (settings.fillMode === 'close') closePosition(c, i, reason);
        else pendingExit = reason;
      }
    }
    if (!pos && !pending && (settings.fillMode === 'close' || !pendingExit) && entryAllowed(i)) {
      const dir: 'long' | 'short' | null = wantLong && signals.entryLong(i) ? 'long'
        : wantShort && signals.entryShort(i) ? 'short' : null;
      if (dir) {
        if (settings.fillMode === 'close') openPosition(dir, c, i, { orderType: 'market' });
        else pending = { direction: dir, kind: entryOrder.kind, signalPrice: c, signalIndex: i, sum: 0, volSum: 0, pvSum: 0, slices: 0 };
      }
    }

    // 5) Mark to market
    if (pos) {
      const p: OpenPosition = pos;
      barsInMarket += 1;
      const unrealized = p.direction === 'long'
        ? (c - p.entryPrice) * p.units
        : (p.entryPrice - c) * p.units;
      equity = cash + unrealized;
    } else {
      equity = cash;
    }
    if (equity > peakEquity) peakEquity = equity;
    equityCurve.push({
      time: data.time[i],
      equity,
      drawdownPct: peakEquity > 0 ? ((equity - peakEquity) / peakEquity) * 100 : 0,
    });

    if (equity <= 0) break; // blown account
  }

  // Force-close any open position at the last close
  if (pos) closePosition(data.close[n - 1], n - 1, 'end_of_data');
  equity = cash;
  if (equityCurve.length > 0) {
    const last = equityCurve[equityCurve.length - 1];
    last.equity = equity;
    if (equity > peakEquity) peakEquity = equity;
    last.drawdownPct = peakEquity > 0 ? ((equity - peakEquity) / peakEquity) * 100 : 0;
  }

  const monthly = computeMonthly(equityCurve, settings.initialCapital);
  const hodlReturnPct = n > 1 && data.close[0] > 0 ? ((data.close[n - 1] - data.close[0]) / data.close[0]) * 100 : 0;
  const metrics = computeMetrics(trades, equityCurve, settings.initialCapital, barsInMarket, n, hodlReturnPct);
  return { trades, equity: equityCurve, monthly, metrics };
}

function computeMonthly(curve: EquityPoint[], initial: number): MonthlyReturn[] {
  const out: MonthlyReturn[] = [];
  if (curve.length === 0) return out;
  let monthStart = initial;
  let curYear = -1;
  let curMonth = -1;
  let lastEquity = initial;
  for (const pt of curve) {
    const d = new Date(pt.time);
    const y = d.getUTCFullYear();
    const m = d.getUTCMonth();
    if (y !== curYear || m !== curMonth) {
      if (curYear !== -1) {
        out.push({ year: curYear, month: curMonth, returnPct: monthStart === 0 ? 0 : ((lastEquity - monthStart) / monthStart) * 100 });
      }
      curYear = y;
      curMonth = m;
      monthStart = lastEquity;
    }
    lastEquity = pt.equity;
  }
  out.push({ year: curYear, month: curMonth, returnPct: monthStart === 0 ? 0 : ((lastEquity - monthStart) / monthStart) * 100 });
  return out;
}
