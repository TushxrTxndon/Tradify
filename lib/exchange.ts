// Public crypto exchange OHLCV fetch (no API key). Used only at import time — the
// app stays fully offline afterward. Binance & Bybit both expose CORS-open public
// REST kline endpoints. Results map to the app's StoredBars shape.

import type { StoredBars } from './db';

export type ExchangeId = 'binance' | 'bybit';

export interface FetchParams {
  exchange: ExchangeId;
  symbol: string; // e.g. BTCUSDT
  interval: string; // app interval label, mapped per exchange below
  startTime: number; // unix ms
  endTime: number; // unix ms
  onProgress?: (fetched: number, approxTotal: number) => void;
  signal?: AbortSignal;
}

export interface FetchResult {
  bars: Omit<StoredBars, 'datasetId'>;
  avgFundingPct8h?: number;
}

const BINANCE_BASE = 'https://api.binance.com';
const BINANCE_FUT = 'https://fapi.binance.com';
const BYBIT_BASE = 'https://api.bybit.com';

export const INTERVALS = ['1m', '5m', '15m', '30m', '1h', '4h', '1d', '1w'] as const;
export type IntervalLabel = (typeof INTERVALS)[number];

export const INTERVAL_MS: Record<IntervalLabel, number> = {
  '1m': 60_000, '5m': 300_000, '15m': 900_000, '30m': 1_800_000,
  '1h': 3_600_000, '4h': 14_400_000, '1d': 86_400_000, '1w': 604_800_000,
};

const BYBIT_INTERVAL: Record<IntervalLabel, string> = {
  '1m': '1', '5m': '5', '15m': '15', '30m': '30', '1h': '60', '4h': '240', '1d': 'D', '1w': 'W',
};

export const COMMON_PAIRS = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'XRPUSDT', 'DOGEUSDT', 'ADAUSDT', 'LINKUSDT', 'AVAXUSDT', 'ETHBTC'];

async function backoffFetch(url: string, signal?: AbortSignal, tries = 4): Promise<Response> {
  let delay = 500;
  for (let attempt = 0; attempt < tries; attempt++) {
    const res = await fetch(url, { signal });
    if (res.ok) return res;
    if (res.status === 429 || res.status === 418 || res.status >= 500) {
      await new Promise((r) => setTimeout(r, delay));
      delay *= 2;
      continue;
    }
    throw new Error(`Exchange returned ${res.status} ${res.statusText}`);
  }
  throw new Error('Exchange rate-limited the request repeatedly — try a smaller range or wait a minute.');
}

export async function fetchOHLCV(params: FetchParams): Promise<FetchResult> {
  const bars = params.exchange === 'binance'
    ? await fetchBinance(params)
    : await fetchBybit(params);
  if (bars.time.length === 0) {
    throw new Error(`No data returned for ${params.symbol} on ${params.exchange}. Check the symbol (e.g. BTCUSDT) and date range.`);
  }
  return { bars };
}

async function fetchBinance(p: FetchParams): Promise<Omit<StoredBars, 'datasetId'>> {
  const barMs = INTERVAL_MS[p.interval as IntervalLabel];
  const approxTotal = Math.max(1, Math.ceil((p.endTime - p.startTime) / barMs));
  const acc = emptyBars();
  let cursor = p.startTime;
  const limit = 1000;
  while (cursor < p.endTime) {
    if (p.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    const url = `${BINANCE_BASE}/api/v3/klines?symbol=${encodeURIComponent(p.symbol.toUpperCase())}` +
      `&interval=${p.interval}&startTime=${cursor}&endTime=${p.endTime}&limit=${limit}`;
    const res = await backoffFetch(url, p.signal);
    const rows = (await res.json()) as unknown[][];
    if (!Array.isArray(rows) || rows.length === 0) break;
    for (const r of rows) {
      acc.time.push(Number(r[0]));
      acc.open.push(parseFloat(r[1] as string));
      acc.high.push(parseFloat(r[2] as string));
      acc.low.push(parseFloat(r[3] as string));
      acc.close.push(parseFloat(r[4] as string));
      acc.volume.push(parseFloat(r[5] as string));
    }
    const last = Number(rows[rows.length - 1][0]);
    cursor = last + barMs;
    p.onProgress?.(acc.time.length, approxTotal);
    if (rows.length < limit) break;
  }
  return dedupeSort(acc);
}

async function fetchBybit(p: FetchParams): Promise<Omit<StoredBars, 'datasetId'>> {
  const barMs = INTERVAL_MS[p.interval as IntervalLabel];
  const approxTotal = Math.max(1, Math.ceil((p.endTime - p.startTime) / barMs));
  const acc = emptyBars();
  const interval = BYBIT_INTERVAL[p.interval as IntervalLabel];
  let end = p.endTime;
  const limit = 1000;
  // Bybit returns newest-first, paginate backwards by `end`.
  while (end > p.startTime) {
    if (p.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    const url = `${BYBIT_BASE}/v5/market/kline?category=spot&symbol=${encodeURIComponent(p.symbol.toUpperCase())}` +
      `&interval=${interval}&start=${p.startTime}&end=${end}&limit=${limit}`;
    const res = await backoffFetch(url, p.signal);
    const json = await res.json() as { retCode: number; retMsg: string; result?: { list?: string[][] } };
    if (json.retCode !== 0) throw new Error(`Bybit: ${json.retMsg}`);
    const rows = json.result?.list ?? [];
    if (rows.length === 0) break;
    for (const r of rows) {
      acc.time.push(Number(r[0]));
      acc.open.push(parseFloat(r[1]));
      acc.high.push(parseFloat(r[2]));
      acc.low.push(parseFloat(r[3]));
      acc.close.push(parseFloat(r[4]));
      acc.volume.push(parseFloat(r[5]));
    }
    const oldest = Number(rows[rows.length - 1][0]);
    end = oldest - 1;
    p.onProgress?.(acc.time.length, approxTotal);
    if (rows.length < limit) break;
  }
  return dedupeSort(acc);
}

/** Average absolute funding rate (%/8h) over the range — used to prefill perp funding cost. */
export async function fetchBinanceFunding(symbol: string, startTime: number, endTime: number, signal?: AbortSignal): Promise<number | undefined> {
  try {
    let cursor = startTime;
    const rates: number[] = [];
    while (cursor < endTime && rates.length < 6000) {
      const url = `${BINANCE_FUT}/fapi/v1/fundingRate?symbol=${encodeURIComponent(symbol.toUpperCase())}&startTime=${cursor}&endTime=${endTime}&limit=1000`;
      const res = await backoffFetch(url, signal);
      const rows = await res.json() as { fundingTime: number; fundingRate: string }[];
      if (!Array.isArray(rows) || rows.length === 0) break;
      for (const r of rows) rates.push(Math.abs(parseFloat(r.fundingRate)) * 100);
      cursor = rows[rows.length - 1].fundingTime + 1;
      if (rows.length < 1000) break;
    }
    if (rates.length === 0) return undefined;
    return rates.reduce((a, b) => a + b, 0) / rates.length;
  } catch {
    return undefined; // funding is optional; symbol may not have a perp market
  }
}

function emptyBars(): Omit<StoredBars, 'datasetId'> {
  return { time: [], open: [], high: [], low: [], close: [], volume: [] };
}

function dedupeSort(b: Omit<StoredBars, 'datasetId'>): Omit<StoredBars, 'datasetId'> {
  const idx = b.time.map((t, i) => i).sort((a, c) => b.time[a] - b.time[c]);
  const out = emptyBars();
  let lastT = NaN;
  for (const i of idx) {
    if (b.time[i] === lastT) continue; // drop duplicate timestamps
    lastT = b.time[i];
    out.time.push(b.time[i]);
    out.open.push(b.open[i]);
    out.high.push(b.high[i]);
    out.low.push(b.low[i]);
    out.close.push(b.close[i]);
    out.volume.push(b.volume[i]);
  }
  return out;
}
