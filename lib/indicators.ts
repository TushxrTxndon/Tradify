import type { PriceField } from './types';

export interface OHLCV {
  time: number[] | Float64Array;
  open: number[] | Float64Array;
  high: number[] | Float64Array;
  low: number[] | Float64Array;
  close: number[] | Float64Array;
  volume: number[] | Float64Array;
}

const NAN = Number.NaN;

export function sourceSeries(data: OHLCV, field: PriceField): Float64Array {
  const n = data.close.length;
  const out = new Float64Array(n);
  switch (field) {
    case 'open': for (let i = 0; i < n; i++) out[i] = data.open[i]; break;
    case 'high': for (let i = 0; i < n; i++) out[i] = data.high[i]; break;
    case 'low': for (let i = 0; i < n; i++) out[i] = data.low[i]; break;
    case 'volume': for (let i = 0; i < n; i++) out[i] = data.volume[i]; break;
    case 'hl2': for (let i = 0; i < n; i++) out[i] = (data.high[i] + data.low[i]) / 2; break;
    case 'hlc3': for (let i = 0; i < n; i++) out[i] = (data.high[i] + data.low[i] + data.close[i]) / 3; break;
    case 'ohlc4': for (let i = 0; i < n; i++) out[i] = (data.open[i] + data.high[i] + data.low[i] + data.close[i]) / 4; break;
    default: for (let i = 0; i < n; i++) out[i] = data.close[i];
  }
  return out;
}

export function sma(src: Float64Array, period: number): Float64Array {
  const n = src.length;
  const out = new Float64Array(n).fill(NAN);
  if (period < 1 || period > n) return out;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    sum += src[i];
    if (i >= period) sum -= src[i - period];
    if (i >= period - 1) out[i] = sum / period;
  }
  return out;
}

export function ema(src: Float64Array, period: number): Float64Array {
  const n = src.length;
  const out = new Float64Array(n).fill(NAN);
  if (period < 1 || period > n) return out;
  const k = 2 / (period + 1);
  // seed with SMA of the first `period` values
  let sum = 0;
  for (let i = 0; i < period; i++) sum += src[i];
  out[period - 1] = sum / period;
  for (let i = period; i < n; i++) out[i] = src[i] * k + out[i - 1] * (1 - k);
  return out;
}

export function wma(src: Float64Array, period: number): Float64Array {
  // O(n): numerator N_i = p·x_i + (p-1)·x_{i-1} + … + 1·x_{i-p+1}.
  // Recurrence N_i = N_{i-1} + p·x_i − S_{i-1}, where S is the simple window sum.
  const n = src.length;
  const out = new Float64Array(n).fill(NAN);
  if (period < 1 || period > n) return out;
  const denom = (period * (period + 1)) / 2;
  let simpleSum = 0; // holds S_{i-1} at the top of each iteration
  let numerator = 0; // holds N_{i-1}
  for (let i = 0; i < n; i++) {
    numerator += period * src[i] - simpleSum;
    simpleSum += src[i];
    if (i >= period) simpleSum -= src[i - period];
    if (i >= period - 1) out[i] = numerator / denom;
  }
  return out;
}

export function stddev(src: Float64Array, period: number): Float64Array {
  // O(n) rolling variance via running sum and sum-of-squares.
  const n = src.length;
  const out = new Float64Array(n).fill(NAN);
  if (period < 1 || period > n) return out;
  let sum = 0;
  let sumSq = 0;
  for (let i = 0; i < n; i++) {
    sum += src[i];
    sumSq += src[i] * src[i];
    if (i >= period) {
      sum -= src[i - period];
      sumSq -= src[i - period] * src[i - period];
    }
    if (i >= period - 1) {
      const mean = sum / period;
      const variance = Math.max(0, sumSq / period - mean * mean);
      out[i] = Math.sqrt(variance);
    }
  }
  return out;
}

export function rsi(src: Float64Array, period: number): Float64Array {
  const n = src.length;
  const out = new Float64Array(n).fill(NAN);
  if (period < 1 || period + 1 > n) return out;
  let avgGain = 0;
  let avgLoss = 0;
  for (let i = 1; i <= period; i++) {
    const d = src[i] - src[i - 1];
    if (d > 0) avgGain += d; else avgLoss -= d;
  }
  avgGain /= period;
  avgLoss /= period;
  out[period] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  for (let i = period + 1; i < n; i++) {
    const d = src[i] - src[i - 1];
    const gain = d > 0 ? d : 0;
    const loss = d < 0 ? -d : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
    out[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  }
  return out;
}

export function macd(src: Float64Array, fast: number, slow: number, signal: number): {
  macd: Float64Array; signal: Float64Array; hist: Float64Array;
} {
  const n = src.length;
  const fastE = ema(src, fast);
  const slowE = ema(src, slow);
  const line = new Float64Array(n).fill(NAN);
  for (let i = 0; i < n; i++) line[i] = fastE[i] - slowE[i];
  // signal = EMA of macd line starting where the line is defined
  const start = slow - 1;
  const sig = new Float64Array(n).fill(NAN);
  if (start + signal <= n) {
    const k = 2 / (signal + 1);
    let sum = 0;
    for (let i = start; i < start + signal; i++) sum += line[i];
    sig[start + signal - 1] = sum / signal;
    for (let i = start + signal; i < n; i++) sig[i] = line[i] * k + sig[i - 1] * (1 - k);
  }
  const hist = new Float64Array(n).fill(NAN);
  for (let i = 0; i < n; i++) hist[i] = line[i] - sig[i];
  return { macd: line, signal: sig, hist };
}

export function atr(data: OHLCV, period: number): Float64Array {
  const n = data.close.length;
  const out = new Float64Array(n).fill(NAN);
  if (period < 1 || period + 1 > n) return out;
  const tr = new Float64Array(n);
  tr[0] = data.high[0] - data.low[0];
  for (let i = 1; i < n; i++) {
    const hl = data.high[i] - data.low[i];
    const hc = Math.abs(data.high[i] - data.close[i - 1]);
    const lc = Math.abs(data.low[i] - data.close[i - 1]);
    tr[i] = Math.max(hl, hc, lc);
  }
  // Wilder smoothing
  let sum = 0;
  for (let i = 0; i < period; i++) sum += tr[i];
  out[period - 1] = sum / period;
  for (let i = period; i < n; i++) out[i] = (out[i - 1] * (period - 1) + tr[i]) / period;
  return out;
}

export function stochastic(data: OHLCV, kPeriod: number, dPeriod: number): { k: Float64Array; d: Float64Array } {
  const n = data.close.length;
  const k = new Float64Array(n).fill(NAN);
  const hh = highest(data.high as Float64Array, kPeriod);
  const ll = lowest(data.low as Float64Array, kPeriod);
  for (let i = kPeriod - 1; i < n; i++) {
    const range = hh[i] - ll[i];
    k[i] = range === 0 ? 50 : ((data.close[i] - ll[i]) / range) * 100;
  }
  // %D = SMA of %K over the valid region
  const d = new Float64Array(n).fill(NAN);
  let sum = 0;
  let count = 0;
  for (let i = kPeriod - 1; i < n; i++) {
    sum += k[i];
    count += 1;
    if (count > dPeriod) sum -= k[i - dPeriod];
    if (count >= dPeriod) d[i] = sum / dPeriod;
  }
  return { k, d };
}

/** Sliding-window maximum via a monotonic deque — O(n). Accepts number[] or Float64Array. */
export function highest(src: ArrayLike<number>, period: number): Float64Array {
  const n = src.length;
  const out = new Float64Array(n).fill(NAN);
  if (period < 1) return out;
  const dq: number[] = []; // indices, values decreasing
  for (let i = 0; i < n; i++) {
    while (dq.length && src[dq[dq.length - 1]] <= src[i]) dq.pop();
    dq.push(i);
    if (dq[0] <= i - period) dq.shift();
    if (i >= period - 1) out[i] = src[dq[0]];
  }
  return out;
}

/** Sliding-window minimum via a monotonic deque — O(n). */
export function lowest(src: ArrayLike<number>, period: number): Float64Array {
  const n = src.length;
  const out = new Float64Array(n).fill(NAN);
  if (period < 1) return out;
  const dq: number[] = []; // indices, values increasing
  for (let i = 0; i < n; i++) {
    while (dq.length && src[dq[dq.length - 1]] >= src[i]) dq.pop();
    dq.push(i);
    if (dq[0] <= i - period) dq.shift();
    if (i >= period - 1) out[i] = src[dq[0]];
  }
  return out;
}

export function roc(src: Float64Array, period: number): Float64Array {
  const n = src.length;
  const out = new Float64Array(n).fill(NAN);
  for (let i = period; i < n; i++) {
    out[i] = src[i - period] === 0 ? 0 : ((src[i] - src[i - period]) / src[i - period]) * 100;
  }
  return out;
}

export function momentum(src: Float64Array, period: number): Float64Array {
  const n = src.length;
  const out = new Float64Array(n).fill(NAN);
  for (let i = period; i < n; i++) out[i] = src[i] - src[i - period];
  return out;
}

export function cci(data: OHLCV, period: number): Float64Array {
  const n = data.close.length;
  const tp = new Float64Array(n);
  for (let i = 0; i < n; i++) tp[i] = (data.high[i] + data.low[i] + data.close[i]) / 3;
  const ma = sma(tp, period);
  const out = new Float64Array(n).fill(NAN);
  for (let i = period - 1; i < n; i++) {
    let dev = 0;
    for (let j = 0; j < period; j++) dev += Math.abs(tp[i - j] - ma[i]);
    dev /= period;
    out[i] = dev === 0 ? 0 : (tp[i] - ma[i]) / (0.015 * dev);
  }
  return out;
}

export function adx(data: OHLCV, period: number): Float64Array {
  const n = data.close.length;
  const out = new Float64Array(n).fill(NAN);
  if (n < period * 2 + 1) return out;
  const plusDM = new Float64Array(n);
  const minusDM = new Float64Array(n);
  const tr = new Float64Array(n);
  for (let i = 1; i < n; i++) {
    const up = data.high[i] - data.high[i - 1];
    const down = data.low[i - 1] - data.low[i];
    plusDM[i] = up > down && up > 0 ? up : 0;
    minusDM[i] = down > up && down > 0 ? down : 0;
    tr[i] = Math.max(
      data.high[i] - data.low[i],
      Math.abs(data.high[i] - data.close[i - 1]),
      Math.abs(data.low[i] - data.close[i - 1])
    );
  }
  let trS = 0;
  let pS = 0;
  let mS = 0;
  for (let i = 1; i <= period; i++) {
    trS += tr[i];
    pS += plusDM[i];
    mS += minusDM[i];
  }
  const dx = new Float64Array(n).fill(NAN);
  for (let i = period; i < n; i++) {
    if (i > period) {
      trS = trS - trS / period + tr[i];
      pS = pS - pS / period + plusDM[i];
      mS = mS - mS / period + minusDM[i];
    }
    const pDI = trS === 0 ? 0 : (pS / trS) * 100;
    const mDI = trS === 0 ? 0 : (mS / trS) * 100;
    dx[i] = pDI + mDI === 0 ? 0 : (Math.abs(pDI - mDI) / (pDI + mDI)) * 100;
  }
  // ADX = smoothed DX
  let sum = 0;
  for (let i = period; i < period * 2; i++) sum += dx[i];
  out[period * 2 - 1] = sum / period;
  for (let i = period * 2; i < n; i++) out[i] = (out[i - 1] * (period - 1) + dx[i]) / period;
  return out;
}

export function obv(data: OHLCV): Float64Array {
  const n = data.close.length;
  const out = new Float64Array(n);
  out[0] = 0;
  for (let i = 1; i < n; i++) {
    if (data.close[i] > data.close[i - 1]) out[i] = out[i - 1] + data.volume[i];
    else if (data.close[i] < data.close[i - 1]) out[i] = out[i - 1] - data.volume[i];
    else out[i] = out[i - 1];
  }
  return out;
}

export function vwap(data: OHLCV, period: number): Float64Array {
  // Rolling VWAP over `period` bars — O(n) via running price·volume and volume sums.
  // (Session VWAP needs session info; rolling is timeframe-agnostic.)
  const n = data.close.length;
  const out = new Float64Array(n).fill(NAN);
  if (period < 1) return out;
  let pv = 0;
  let v = 0;
  for (let i = 0; i < n; i++) {
    const tp = (data.high[i] + data.low[i] + data.close[i]) / 3;
    pv += tp * data.volume[i];
    v += data.volume[i];
    if (i >= period) {
      const oldTp = (data.high[i - period] + data.low[i - period] + data.close[i - period]) / 3;
      pv -= oldTp * data.volume[i - period];
      v -= data.volume[i - period];
    }
    if (i >= period - 1) out[i] = v === 0 ? data.close[i] : pv / v;
  }
  return out;
}

export function bollinger(src: Float64Array, period: number, mult: number): {
  upper: Float64Array; middle: Float64Array; lower: Float64Array;
} {
  const middle = sma(src, period);
  const sd = stddev(src, period);
  const n = src.length;
  const upper = new Float64Array(n).fill(NAN);
  const lower = new Float64Array(n).fill(NAN);
  for (let i = 0; i < n; i++) {
    upper[i] = middle[i] + mult * sd[i];
    lower[i] = middle[i] - mult * sd[i];
  }
  return { upper, middle, lower };
}

// ---------- Crypto indicator pack ----------

/** SuperTrend line — the most-requested crypto trend indicator. Returns the line value. */
export function supertrend(data: OHLCV, period: number, mult: number): Float64Array {
  const n = data.close.length;
  const out = new Float64Array(n).fill(NAN);
  const atrS = atr(data, period);
  let finalUpper = NaN;
  let finalLower = NaN;
  let prevSt = NaN;
  let onUpper = true; // whether the previous supertrend sat on the upper band
  for (let i = 0; i < n; i++) {
    if (Number.isNaN(atrS[i])) continue;
    const hl2 = (data.high[i] + data.low[i]) / 2;
    const basicUpper = hl2 + mult * atrS[i];
    const basicLower = hl2 - mult * atrS[i];
    const prevClose = i > 0 ? data.close[i - 1] : data.close[i];
    const fu = Number.isNaN(finalUpper) ? basicUpper
      : (basicUpper < finalUpper || prevClose > finalUpper) ? basicUpper : finalUpper;
    const fl = Number.isNaN(finalLower) ? basicLower
      : (basicLower > finalLower || prevClose < finalLower) ? basicLower : finalLower;
    let st: number;
    if (Number.isNaN(prevSt)) {
      st = data.close[i] <= fu ? fu : fl;
      onUpper = st === fu;
    } else if (onUpper) {
      st = data.close[i] <= fu ? fu : fl;
      onUpper = st === fu;
    } else {
      st = data.close[i] >= fl ? fl : fu;
      onUpper = st === fu;
    }
    out[i] = st;
    finalUpper = fu; finalLower = fl; prevSt = st;
  }
  return out;
}

export function keltner(data: OHLCV, period: number, mult: number): { upper: Float64Array; lower: Float64Array; middle: Float64Array } {
  const n = data.close.length;
  const mid = ema(sourceSeries(data, 'close'), period);
  const atrS = atr(data, period);
  const upper = new Float64Array(n).fill(NAN);
  const lower = new Float64Array(n).fill(NAN);
  for (let i = 0; i < n; i++) {
    upper[i] = mid[i] + mult * atrS[i];
    lower[i] = mid[i] - mult * atrS[i];
  }
  return { upper, lower, middle: mid };
}

/** Hull Moving Average — WMA(2·WMA(n/2) − WMA(n), sqrt(n)). Low-lag trend line. */
export function hma(src: Float64Array, period: number): Float64Array {
  const n = src.length;
  const out = new Float64Array(n).fill(NAN);
  const half = Math.max(1, Math.round(period / 2));
  const sq = Math.max(1, Math.round(Math.sqrt(period)));
  const wHalf = wma(src, half);
  const wFull = wma(src, period);
  const diff = new Float64Array(n);
  for (let i = 0; i < n; i++) diff[i] = 2 * wHalf[i] - wFull[i];
  // Final WMA over the finite region (brute force; sq is tiny).
  const denom = (sq * (sq + 1)) / 2;
  for (let i = 0; i < n; i++) {
    let acc = 0;
    let ok = true;
    for (let j = 0; j < sq; j++) {
      const v = diff[i - j];
      if (i - j < 0 || Number.isNaN(v)) { ok = false; break; }
      acc += v * (sq - j);
    }
    if (ok) out[i] = acc / denom;
  }
  return out;
}

/** Ichimoku midline: (highest high + lowest low) / 2 over `period` (Tenkan=9, Kijun=26). */
export function ichimokuLine(data: OHLCV, period: number): Float64Array {
  const n = data.close.length;
  const hh = highest(data.high, period);
  const ll = lowest(data.low, period);
  const out = new Float64Array(n).fill(NAN);
  for (let i = 0; i < n; i++) out[i] = (hh[i] + ll[i]) / 2;
  return out;
}

/** Choppiness Index — high = ranging (>61.8), low = trending (<38.2). */
export function choppiness(data: OHLCV, period: number): Float64Array {
  const n = data.close.length;
  const out = new Float64Array(n).fill(NAN);
  if (period < 2 || n < period + 1) return out;
  const tr = new Float64Array(n);
  tr[0] = data.high[0] - data.low[0];
  for (let i = 1; i < n; i++) {
    tr[i] = Math.max(
      data.high[i] - data.low[i],
      Math.abs(data.high[i] - data.close[i - 1]),
      Math.abs(data.low[i] - data.close[i - 1])
    );
  }
  const hh = highest(data.high, period);
  const ll = lowest(data.low, period);
  const log10p = Math.log10(period);
  let trSum = 0;
  for (let i = 0; i < n; i++) {
    trSum += tr[i];
    if (i >= period) trSum -= tr[i - period];
    if (i >= period - 1) {
      const range = hh[i] - ll[i];
      out[i] = range > 0 ? (100 * Math.log10(trSum / range)) / log10p : 0;
    }
  }
  return out;
}

/** ATR as a percent of price — a volatility filter that is scale-free across assets. */
export function atrPct(data: OHLCV, period: number): Float64Array {
  const n = data.close.length;
  const atrS = atr(data, period);
  const out = new Float64Array(n).fill(NAN);
  for (let i = 0; i < n; i++) out[i] = data.close[i] > 0 ? (atrS[i] / data.close[i]) * 100 : NAN;
  return out;
}
