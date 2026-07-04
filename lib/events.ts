// Event materialization for the engine + derivation of computed market events.
// Events become per-type "bars since the most recent event" arrays aligned to the
// primary bars, so a Filter node can gate on "within N bars of a FOMC/CPI/spike".

import type { EventType, MarketEvent } from './types';
import type { OHLCV } from './indicators';
import { atr } from './indicators';

export type EventBarsSince = Record<string, Float64Array>;

/**
 * For each event type, barsSince[i] = number of bars since the most recent event of
 * that type at time <= bar i (Infinity before the first). Enables "within N bars".
 */
export function materializeEvents(events: MarketEvent[], time: number[] | Float64Array): EventBarsSince {
  const n = time.length;
  const byType = new Map<string, number[]>();
  for (const e of events) {
    if (!byType.has(e.type)) byType.set(e.type, []);
    byType.get(e.type)!.push(e.time);
  }
  const out: EventBarsSince = {};
  for (const [type, times] of byType) {
    times.sort((a, b) => a - b);
    const arr = new Float64Array(n).fill(Infinity);
    let lastIdx = -1; // bar index of most recent event
    let ptr = 0;
    for (let i = 0; i < n; i++) {
      while (ptr < times.length && times[ptr] <= time[i]) { lastIdx = i; ptr += 1; }
      arr[i] = lastIdx < 0 ? Infinity : i - lastIdx;
    }
    out[type] = arr;
  }
  return out;
}

export interface ComputedEventConfig {
  volSpikeK: number; // range > k × ATR → liquidation-cascade proxy
  volumeSpikeK: number; // volume > k × avg volume → volume spike
  lookback: number; // window for the averages
}

export const DEFAULT_COMPUTED: ComputedEventConfig = { volSpikeK: 2.5, volumeSpikeK: 3, lookback: 20 };

/**
 * Derive market events directly from the price series (no external data): volatility
 * spikes (a liquidation-cascade proxy) and volume spikes.
 */
export function computeMarketEvents(data: OHLCV, cfg: ComputedEventConfig = DEFAULT_COMPUTED): MarketEvent[] {
  const n = data.close.length;
  const events: MarketEvent[] = [];
  const atrS = atr(data, cfg.lookback);
  // rolling average volume
  let volSum = 0;
  for (let i = 0; i < n; i++) {
    volSum += data.volume[i];
    if (i >= cfg.lookback) volSum -= data.volume[i - cfg.lookback];
    const avgVol = i >= cfg.lookback - 1 ? volSum / cfg.lookback : NaN;
    const range = data.high[i] - data.low[i];
    if (Number.isFinite(atrS[i]) && range > cfg.volSpikeK * atrS[i]) {
      events.push({ time: data.time[i], type: 'LIQUIDATION_CASCADE', label: `Volatility spike (range ${(range / atrS[i]).toFixed(1)}×ATR)`, source: 'computed' });
    }
    if (Number.isFinite(avgVol) && avgVol > 0 && data.volume[i] > cfg.volumeSpikeK * avgVol) {
      events.push({ time: data.time[i], type: 'VOLUME_SPIKE', label: `Volume spike (${(data.volume[i] / avgVol).toFixed(1)}× avg)`, source: 'computed' });
    }
  }
  return events;
}
