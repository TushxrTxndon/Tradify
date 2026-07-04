// Time alignment for multi-asset conditions. A referenced asset (e.g. BTC while
// trading ETH) is resampled onto the primary series' bar timestamps by
// last-known-value (forward fill), so "BTC > EMA200" is evaluated bar-for-bar
// against the traded series without look-ahead.

import type { OHLCV } from './indicators';

export interface RawBars {
  time: number[] | Float64Array;
  open: number[] | Float64Array;
  high: number[] | Float64Array;
  low: number[] | Float64Array;
  close: number[] | Float64Array;
  volume: number[] | Float64Array;
}

/**
 * Align `other` onto `primaryTime` by forward fill: for each primary timestamp t,
 * use the most recent `other` bar with time <= t. Before the first `other` bar,
 * values are NaN (conditions referencing them are simply false there).
 */
export function alignBars(primaryTime: number[] | Float64Array, other: RawBars): OHLCV {
  const n = primaryTime.length;
  const m = other.time.length;
  const time = new Float64Array(n);
  const open = new Float64Array(n).fill(NaN);
  const high = new Float64Array(n).fill(NaN);
  const low = new Float64Array(n).fill(NaN);
  const close = new Float64Array(n).fill(NaN);
  const volume = new Float64Array(n).fill(NaN);

  let j = 0; // pointer into `other`, advances monotonically
  for (let i = 0; i < n; i++) {
    const t = primaryTime[i];
    time[i] = t;
    while (j + 1 < m && other.time[j + 1] <= t) j += 1;
    if (m > 0 && other.time[j] <= t) {
      open[i] = other.open[j];
      high[i] = other.high[j];
      low[i] = other.low[j];
      close[i] = other.close[j];
      volume[i] = other.volume[j];
    }
  }
  return { time, open, high, low, close, volume };
}
