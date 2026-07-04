import type {
  Condition, ConditionGroup, IndicatorSpec, NumberOrParam, Operand, Strategy,
} from './types';
import type { OHLCV } from './indicators';
import {
  adx, atr, atrPct, bollinger, cci, choppiness, ema, highest, hma, ichimokuLine, keltner,
  lowest, macd, momentum, obv, roc, rsi, sma, sourceSeries, stddev, stochastic, supertrend,
  vwap, wma,
} from './indicators';

let idCounter = 0;
export function uid(): string {
  idCounter += 1;
  return `n${Date.now().toString(36)}${idCounter}`;
}

export function emptyGroup(): ConditionGroup {
  return { kind: 'group', id: uid(), logic: 'AND', children: [] };
}

export function defaultCondition(): Condition {
  return {
    kind: 'condition',
    id: uid(),
    left: { type: 'price', field: 'close', offset: 0 },
    operator: 'crosses_above',
    right: { type: 'indicator', indicator: { name: 'SMA', source: 'close', params: [20] }, offset: 0 },
  };
}

export function blankStrategy(name = 'Untitled strategy'): Strategy {
  const now = Date.now();
  return {
    name,
    description: '',
    createdAt: now,
    updatedAt: now,
    direction: 'long',
    parameters: [],
    entryLong: emptyGroup(),
    exitLong: emptyGroup(),
    entryShort: emptyGroup(),
    exitShort: emptyGroup(),
    risk: { stopLossPct: null, takeProfitPct: null, trailingStopPct: null, maxBarsInTrade: null, stopLossUnit: 'pct', takeProfitUnit: 'pct', trailingUnit: 'pct', atrPeriod: 14 },
    sizing: { mode: 'pct_equity', value: 100 },
    market: { type: 'spot', leverage: 1 },
  };
}

/** Fill in optional fields on a strategy loaded from JSON or an older save. */
export function normalizeStrategy(s: Strategy): Strategy {
  return {
    ...s,
    market: s.market ?? { type: 'spot', leverage: 1 },
    risk: {
      ...s.risk,
      stopLossUnit: s.risk.stopLossUnit ?? 'pct',
      takeProfitUnit: s.risk.takeProfitUnit ?? 'pct',
      trailingUnit: s.risk.trailingUnit ?? 'pct',
      atrPeriod: s.risk.atrPeriod ?? 14,
    },
    entryShort: s.entryShort ?? emptyGroup(),
    exitShort: s.exitShort ?? emptyGroup(),
  };
}

/** Resolve a literal-or-"$param" value against the parameter map. */
export function resolveNum(v: NumberOrParam, params: Record<string, number>): number {
  if (typeof v === 'number') return v;
  const key = v.startsWith('$') ? v.slice(1) : v;
  const resolved = params[key];
  if (resolved === undefined) throw new Error(`Unknown parameter "${key}"`);
  return resolved;
}

function indicatorCacheKey(spec: IndicatorSpec, params: Record<string, number>): string {
  const resolved = spec.params.map((p) => resolveNum(p, params));
  return `${spec.name}|${spec.source}|${resolved.join(',')}`;
}

/**
 * Compute (with caching) the numeric series for an indicator spec.
 *
 * Pass a `shared` Map to reuse computed series across many backtests over the SAME
 * data (the optimizer does this): neighbouring parameter combos then stop recomputing
 * identical indicator series. The shared map is capped and evicts oldest entries.
 */
const SHARED_CACHE_CAP = 600;

export class SeriesCache {
  private cache: Map<string, Float64Array>;

  constructor(
    private data: OHLCV,
    private params: Record<string, number>,
    shared?: Map<string, Float64Array>,
    private refs?: Record<string, OHLCV> // aligned referenced assets (Phase 7)
  ) {
    this.cache = shared ?? new Map();
  }

  private dataFor(symbolRef?: string): OHLCV | null {
    if (symbolRef) return this.refs?.[symbolRef] ?? null; // null = referenced asset unavailable
    return this.data;
  }

  private nanSeries(): Float64Array {
    const key = '__NAN__';
    const hit = this.cache.get(key);
    if (hit) return hit;
    return this.remember(key, new Float64Array(this.data.close.length).fill(Number.NaN));
  }

  private remember(key: string, series: Float64Array): Float64Array {
    this.cache.set(key, series);
    if (this.cache.size > SHARED_CACHE_CAP) {
      const oldest = this.cache.keys().next().value;
      if (oldest !== undefined) this.cache.delete(oldest);
    }
    return series;
  }

  indicator(spec: IndicatorSpec, symbolRef?: string): Float64Array {
    const key = `${symbolRef ?? ''}|${indicatorCacheKey(spec, this.params)}`;
    const hit = this.cache.get(key);
    if (hit) return hit;
    const d = this.dataFor(symbolRef);
    return this.remember(key, d ? this.compute(spec, d) : this.nanSeries());
  }

  price(field: NonNullable<Operand['field']>, symbolRef?: string): Float64Array {
    const key = `PRICE|${symbolRef ?? ''}|${field}`;
    const hit = this.cache.get(key);
    if (hit) return hit;
    const d = this.dataFor(symbolRef);
    return this.remember(key, d ? sourceSeries(d, field) : this.nanSeries());
  }

  /**
   * Synthetic implied volatility from realized vol (rolling stddev of log returns,
   * annualized ×√365 as a proxy). IV_RANK / IV_PCTL are computed over a ~1yr window.
   * Used for options conditions when no real IV series is imported.
   */
  private impliedVol(name: 'IV' | 'IV_RANK' | 'IV_PCTL', period: number): Float64Array {
    const baseKey = `IVBASE|${period}`;
    let iv = this.cache.get(baseKey);
    if (!iv) {
      const close = sourceSeries(this.data, 'close');
      const n = close.length;
      const logret = new Float64Array(n);
      for (let i = 1; i < n; i++) logret[i] = close[i - 1] > 0 ? Math.log(close[i] / close[i - 1]) : 0;
      iv = new Float64Array(n).fill(Number.NaN);
      let sum = 0;
      let sumSq = 0;
      for (let i = 1; i < n; i++) {
        sum += logret[i];
        sumSq += logret[i] * logret[i];
        if (i > period) { sum -= logret[i - period]; sumSq -= logret[i - period] * logret[i - period]; }
        if (i >= period) {
          const mean = sum / period;
          const variance = Math.max(0, sumSq / period - mean * mean);
          iv[i] = Math.sqrt(variance) * Math.sqrt(365) * 100;
        }
      }
      this.remember(baseKey, iv);
    }
    if (name === 'IV') return iv;
    // Rank / percentile over a rolling 1-year window (approx 365 bars, capped by data).
    const n = iv.length;
    const win = Math.min(365, n);
    const out = new Float64Array(n).fill(Number.NaN);
    for (let i = 0; i < n; i++) {
      if (Number.isNaN(iv[i])) continue;
      const start = Math.max(0, i - win + 1);
      let mn = Infinity; let mx = -Infinity; let below = 0; let count = 0;
      for (let j = start; j <= i; j++) {
        const v = iv[j];
        if (Number.isNaN(v)) continue;
        if (v < mn) mn = v;
        if (v > mx) mx = v;
        if (v <= iv[i]) below += 1;
        count += 1;
      }
      if (count === 0) continue;
      out[i] = name === 'IV_RANK'
        ? (mx > mn ? ((iv[i] - mn) / (mx - mn)) * 100 : 50)
        : (below / count) * 100;
    }
    return out;
  }

  private compute(spec: IndicatorSpec, data: OHLCV = this.data): Float64Array {
    const p = spec.params.map((x) => Math.round(resolveNum(x, this.params) * 10000) / 10000);
    const src = sourceSeries(data, spec.source);
    switch (spec.name) {
      case 'SMA': return sma(src, Math.round(p[0]));
      case 'EMA': return ema(src, Math.round(p[0]));
      case 'WMA': return wma(src, Math.round(p[0]));
      case 'RSI': return rsi(src, Math.round(p[0]));
      case 'STDDEV': return stddev(src, Math.round(p[0]));
      case 'MACD': return macd(src, Math.round(p[0]), Math.round(p[1]), Math.round(p[2])).macd;
      case 'MACD_SIGNAL': return macd(src, Math.round(p[0]), Math.round(p[1]), Math.round(p[2])).signal;
      case 'MACD_HIST': return macd(src, Math.round(p[0]), Math.round(p[1]), Math.round(p[2])).hist;
      case 'BB_UPPER': return bollinger(src, Math.round(p[0]), p[1]).upper;
      case 'BB_MIDDLE': return bollinger(src, Math.round(p[0]), p[1]).middle;
      case 'BB_LOWER': return bollinger(src, Math.round(p[0]), p[1]).lower;
      case 'ATR': return atr(data, Math.round(p[0]));
      case 'STOCH_K': return stochastic(data, Math.round(p[0]), Math.round(p[1])).k;
      case 'STOCH_D': return stochastic(data, Math.round(p[0]), Math.round(p[1])).d;
      case 'HIGHEST': return highest(src, Math.round(p[0]));
      case 'LOWEST': return lowest(src, Math.round(p[0]));
      case 'ROC': return roc(src, Math.round(p[0]));
      case 'MOMENTUM': return momentum(src, Math.round(p[0]));
      case 'CCI': return cci(data, Math.round(p[0]));
      case 'ADX': return adx(data, Math.round(p[0]));
      case 'OBV': return obv(data);
      case 'VWAP': return vwap(data, Math.round(p[0]));
      case 'SUPERTREND': return supertrend(data, Math.round(p[0]), p[1]);
      case 'KELTNER_UPPER': return keltner(data, Math.round(p[0]), p[1]).upper;
      case 'KELTNER_LOWER': return keltner(data, Math.round(p[0]), p[1]).lower;
      case 'HMA': return hma(src, Math.round(p[0]));
      case 'ICHIMOKU_TENKAN': return ichimokuLine(data, Math.round(p[0]));
      case 'ICHIMOKU_KIJUN': return ichimokuLine(data, Math.round(p[0]));
      case 'CHOP': return choppiness(data, Math.round(p[0]));
      case 'ATR_PCT': return atrPct(data, Math.round(p[0]));
      case 'VOL_SMA': return sma(sourceSeries(data, 'volume'), Math.round(p[0]));
      case 'IV': case 'IV_RANK': case 'IV_PCTL': return this.impliedVol(spec.name, Math.round(p[0] || 20));
      default: throw new Error(`Unknown indicator ${spec.name}`);
    }
  }
}

function operandValue(op: Operand, i: number, cache: SeriesCache, params: Record<string, number>): number {
  const idx = i - (op.offset ?? 0);
  if (idx < 0) return Number.NaN;
  switch (op.type) {
    case 'value': return op.value ?? Number.NaN;
    case 'param': return params[op.paramKey ?? ''] ?? Number.NaN;
    case 'price': return cache.price(op.field ?? 'close', op.symbolRef)[idx];
    case 'indicator': return op.indicator ? cache.indicator(op.indicator, op.symbolRef)[idx] : Number.NaN;
    default: return Number.NaN;
  }
}

function evalCondition(c: Condition, i: number, cache: SeriesCache, params: Record<string, number>): boolean {
  const l = operandValue(c.left, i, cache, params);
  if (Number.isNaN(l)) return false;

  if (c.operator === 'rising' || c.operator === 'falling') {
    const bars = Math.max(1, Math.round(operandValue(c.right, i, cache, params) || 1));
    const prev = operandValue({ ...c.left, offset: (c.left.offset ?? 0) + bars }, i, cache, params);
    if (Number.isNaN(prev)) return false;
    return c.operator === 'rising' ? l > prev : l < prev;
  }

  const r = operandValue(c.right, i, cache, params);
  if (Number.isNaN(r)) return false;

  switch (c.operator) {
    case 'greater_than': return l > r;
    case 'less_than': return l < r;
    case 'greater_or_equal': return l >= r;
    case 'less_or_equal': return l <= r;
    case 'crosses_above': {
      const lp = operandValue({ ...c.left, offset: (c.left.offset ?? 0) + 1 }, i, cache, params);
      const rp = operandValue({ ...c.right, offset: (c.right.offset ?? 0) + 1 }, i, cache, params);
      if (Number.isNaN(lp) || Number.isNaN(rp)) return false;
      return lp <= rp && l > r;
    }
    case 'crosses_below': {
      const lp = operandValue({ ...c.left, offset: (c.left.offset ?? 0) + 1 }, i, cache, params);
      const rp = operandValue({ ...c.right, offset: (c.right.offset ?? 0) + 1 }, i, cache, params);
      if (Number.isNaN(lp) || Number.isNaN(rp)) return false;
      return lp >= rp && l < r;
    }
    default: return false;
  }
}

export function evalGroup(g: ConditionGroup, i: number, cache: SeriesCache, params: Record<string, number>): boolean {
  if (g.children.length === 0) return false;
  if (g.logic === 'AND') {
    return g.children.every((ch) =>
      ch.kind === 'group' ? evalGroup(ch, i, cache, params) : evalCondition(ch, i, cache, params)
    );
  }
  return g.children.some((ch) =>
    ch.kind === 'group' ? evalGroup(ch, i, cache, params) : evalCondition(ch, i, cache, params)
  );
}

export function paramMap(strategy: Strategy, overrides?: Record<string, number>): Record<string, number> {
  const map: Record<string, number> = {};
  for (const p of strategy.parameters) map[p.key] = p.value;
  if (overrides) Object.assign(map, overrides);
  return map;
}

/** Human-readable description of an operand — used across the builder UI. */
export function describeOperand(op: Operand): string {
  const off = op.offset ? `[${op.offset} bar${op.offset > 1 ? 's' : ''} ago]` : '';
  switch (op.type) {
    case 'value': return `${op.value ?? 0}`;
    case 'param': return `{${op.paramKey ?? '?'}}`;
    case 'price': return `${(op.field ?? 'close').toUpperCase()}${off}`;
    case 'indicator': {
      if (!op.indicator) return '?';
      const ps = op.indicator.params.map((p) => (typeof p === 'string' ? `{${p.replace('$', '')}}` : p)).join(', ');
      const src = op.indicator.source !== 'close' && !['ATR', 'STOCH_K', 'STOCH_D', 'CCI', 'ADX', 'OBV', 'VWAP'].includes(op.indicator.name)
        ? ` of ${op.indicator.source}` : '';
      return `${op.indicator.name}(${ps})${src}${off}`;
    }
    default: return '?';
  }
}

export const OPERATOR_LABELS: Record<Condition['operator'], string> = {
  crosses_above: 'crosses above',
  crosses_below: 'crosses below',
  greater_than: 'is greater than',
  less_than: 'is less than',
  greater_or_equal: 'is ≥',
  less_or_equal: 'is ≤',
  rising: 'is rising over N bars',
  falling: 'is falling over N bars',
};

export function describeCondition(c: Condition): string {
  if (c.operator === 'rising' || c.operator === 'falling') {
    return `${describeOperand(c.left)} ${c.operator} (${describeOperand(c.right)} bars)`;
  }
  return `${describeOperand(c.left)} ${OPERATOR_LABELS[c.operator]} ${describeOperand(c.right)}`;
}
