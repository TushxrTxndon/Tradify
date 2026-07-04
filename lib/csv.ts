import type { StoredBars } from './db';

export interface ParsedCsv {
  bars: Omit<StoredBars, 'datasetId'>;
  errors: string[];
  skipped: number;
}

/**
 * Tolerant OHLCV CSV parser. Accepts headers in any order & case:
 * date/time/timestamp/datetime, open, high, low, close, volume(optional).
 * Dates: ISO strings, unix seconds, or unix milliseconds.
 */
export function parseOhlcvCsv(text: string): ParsedCsv {
  const errors: string[] = [];
  const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) {
    return { bars: emptyBars(), errors: ['File has no data rows.'], skipped: 0 };
  }
  const delimiter = detectDelimiter(lines[0]);
  const header = lines[0].split(delimiter).map((h) => h.trim().toLowerCase().replace(/^"|"$/g, ''));

  const col = (names: string[]) => header.findIndex((h) => names.includes(h));
  const iTime = col(['date', 'time', 'timestamp', 'datetime', 'date/time']);
  const iOpen = col(['open', 'o']);
  const iHigh = col(['high', 'h']);
  const iLow = col(['low', 'l']);
  const iClose = col(['close', 'c', 'adj close', 'adj_close', 'price']);
  const iVol = col(['volume', 'vol', 'v']);

  if (iTime < 0 || iOpen < 0 || iHigh < 0 || iLow < 0 || iClose < 0) {
    return {
      bars: emptyBars(),
      errors: [
        `Could not find required columns. Found headers: ${header.join(', ')}. ` +
        'Need: date/time, open, high, low, close (volume optional).',
      ],
      skipped: 0,
    };
  }

  const rows: { t: number; o: number; h: number; l: number; c: number; v: number }[] = [];
  let skipped = 0;
  for (let i = 1; i < lines.length; i++) {
    const parts = lines[i].split(delimiter);
    if (parts.length < header.length && parts.length < 5) { skipped++; continue; }
    const t = parseTime(parts[iTime]?.trim().replace(/^"|"$/g, ''));
    const o = parseFloat(parts[iOpen]);
    const h = parseFloat(parts[iHigh]);
    const l = parseFloat(parts[iLow]);
    const c = parseFloat(parts[iClose]);
    const v = iVol >= 0 ? parseFloat(parts[iVol]) || 0 : 0;
    if (t === null || [o, h, l, c].some((x) => !Number.isFinite(x))) { skipped++; continue; }
    if (h < l || h < Math.max(o, c) - 1e-9 * Math.abs(h) || l > Math.min(o, c) + 1e-9 * Math.abs(l)) {
      // tolerate slightly inconsistent OHLC by clamping
      rows.push({ t, o, h: Math.max(h, o, c, l), l: Math.min(l, o, c, h), c, v });
      continue;
    }
    rows.push({ t, o, h, l, c, v });
  }

  if (rows.length === 0) {
    return { bars: emptyBars(), errors: ['No valid rows could be parsed.'], skipped };
  }

  rows.sort((a, b) => a.t - b.t);
  // De-duplicate identical timestamps (keep last)
  const dedup: typeof rows = [];
  for (const r of rows) {
    if (dedup.length && dedup[dedup.length - 1].t === r.t) dedup[dedup.length - 1] = r;
    else dedup.push(r);
  }

  return {
    bars: {
      time: dedup.map((r) => r.t),
      open: dedup.map((r) => r.o),
      high: dedup.map((r) => r.h),
      low: dedup.map((r) => r.l),
      close: dedup.map((r) => r.c),
      volume: dedup.map((r) => r.v),
    },
    errors,
    skipped,
  };
}

function emptyBars(): Omit<StoredBars, 'datasetId'> {
  return { time: [], open: [], high: [], low: [], close: [], volume: [] };
}

function detectDelimiter(headerLine: string): string {
  const candidates = [',', ';', '\t', '|'];
  let best = ',';
  let bestCount = 0;
  for (const d of candidates) {
    const count = headerLine.split(d).length;
    if (count > bestCount) { bestCount = count; best = d; }
  }
  return best;
}

function parseTime(raw: string | undefined): number | null {
  if (!raw) return null;
  // pure number → unix seconds or ms
  if (/^\d+(\.\d+)?$/.test(raw)) {
    const num = parseFloat(raw);
    if (num > 1e12) return num; // ms
    if (num > 1e9) return num * 1000; // seconds
    if (num > 1e4) return num * 1000; // seconds (older dates)
    return null;
  }
  // DD-MM-YYYY / DD/MM/YYYY ambiguity: try native first (handles ISO + US)
  const native = Date.parse(raw);
  if (!Number.isNaN(native)) return native;
  const m = raw.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/);
  if (m) {
    const day = parseInt(m[1], 10);
    const month = parseInt(m[2], 10);
    let year = parseInt(m[3], 10);
    if (year < 100) year += 2000;
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return Date.UTC(year, month - 1, day, parseInt(m[4] || '0', 10), parseInt(m[5] || '0', 10), parseInt(m[6] || '0', 10));
    }
  }
  return null;
}

// ---------- Sample data generator (regime-switching random walk) ----------

export interface SampleSpec {
  symbol: string;
  years: number;
  timeframe: 'daily' | 'hourly';
  startPrice: number;
  seed: number;
}

export function generateSampleData(spec: SampleSpec): Omit<StoredBars, 'datasetId'> {
  const rand = mulberry32(spec.seed);
  const gauss = () => {
    // Box-Muller
    let u = 0; let v = 0;
    while (u === 0) u = rand();
    while (v === 0) v = rand();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  };

  const barsPerDay = spec.timeframe === 'daily' ? 1 : 7;
  const totalBars = Math.round(spec.years * 252 * barsPerDay);
  const barMs = spec.timeframe === 'daily' ? 24 * 3600 * 1000 : 3600 * 1000;

  const time: number[] = [];
  const open: number[] = [];
  const high: number[] = [];
  const low: number[] = [];
  const close: number[] = [];
  const volume: number[] = [];

  let price = spec.startPrice;
  let t = Date.UTC(2026, 5, 30) - totalBars * barMs * (spec.timeframe === 'daily' ? 365 / 252 : 1);
  // regime state: 0 bull, 1 bear, 2 chop
  let regime = 0;
  let regimeLeft = 120 * barsPerDay;
  const drifts = [0.0009, -0.0008, 0.0001];
  const vols = [0.011, 0.022, 0.008];

  for (let i = 0; i < totalBars; i++) {
    if (--regimeLeft <= 0) {
      const r = rand();
      regime = r < 0.5 ? 0 : r < 0.8 ? 2 : 1;
      regimeLeft = Math.round((40 + rand() * 200) * barsPerDay);
    }
    const drift = drifts[regime] / barsPerDay;
    const vol = vols[regime] / Math.sqrt(barsPerDay);
    const ret = drift + vol * gauss();
    const o = price;
    const c = Math.max(0.01, price * (1 + ret));
    const wick = vol * price * Math.abs(gauss()) * 0.6;
    const h = Math.max(o, c) + wick;
    const l = Math.max(0.01, Math.min(o, c) - wick * (0.4 + rand() * 0.8));
    const baseVol = 1_000_000 * (1 + Math.abs(ret) * 120);
    time.push(t);
    open.push(round2(o));
    high.push(round2(h));
    low.push(round2(l));
    close.push(round2(c));
    volume.push(Math.round(baseVol * (0.6 + rand() * 0.9)));
    price = c;
    t += barMs;
    // skip weekends for daily data
    if (spec.timeframe === 'daily') {
      const d = new Date(t).getUTCDay();
      if (d === 6) t += 2 * barMs;
      else if (d === 0) t += barMs;
    }
  }
  return { time, open, high, low, close, volume };
}

function round2(x: number): number {
  return Math.round(x * 100) / 100;
}

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function exportTradesCsv(trades: import('./types').Trade[]): string {
  const header = 'id,direction,order_type,entry_time,entry_price,exit_time,exit_price,units,pnl,pnl_pct,costs,funding,bars,exit_reason,equity_after';
  const rows = trades.map((t) => [
    t.id, t.direction, t.orderType ?? 'market',
    new Date(t.entryTime).toISOString(), t.entryPrice.toFixed(6),
    new Date(t.exitTime).toISOString(), t.exitPrice.toFixed(6),
    t.units.toFixed(6), t.pnl.toFixed(2), t.pnlPct.toFixed(4),
    t.costs.toFixed(2), (t.funding ?? 0).toFixed(2), t.bars, t.exitReason, t.equityAfter.toFixed(2),
  ].join(','));
  return [header, ...rows].join('\n');
}

// ---------- Event CSV import ----------

const EVENT_TYPES = new Set(['FOMC', 'CPI', 'FED_SPEECH', 'ETF', 'HALVING', 'FUNDING_SPIKE', 'LIQUIDATION_CASCADE', 'VOLUME_SPIKE', 'CUSTOM']);

export function parseEventsCsv(text: string): { events: { time: number; type: import('./types').EventType; label: string; source: 'csv' }[]; errors: string[] } {
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  if (lines.length < 1) return { events: [], errors: ['Empty file.'] };
  const delim = lines[0].includes('\t') ? '\t' : lines[0].includes(';') ? ';' : ',';
  const header = lines[0].split(delim).map((h) => h.trim().toLowerCase());
  const hasHeader = header.some((h) => ['date', 'time', 'type', 'label', 'event'].includes(h));
  const iDate = hasHeader ? header.findIndex((h) => ['date', 'time', 'timestamp'].includes(h)) : 0;
  const iType = hasHeader ? header.findIndex((h) => h === 'type') : 1;
  const iLabel = hasHeader ? header.findIndex((h) => ['label', 'event', 'name'].includes(h)) : 2;
  const events: { time: number; type: import('./types').EventType; label: string; source: 'csv' }[] = [];
  const errors: string[] = [];
  for (let i = hasHeader ? 1 : 0; i < lines.length; i++) {
    const parts = lines[i].split(delim);
    const t = Date.parse((parts[iDate] ?? '').trim());
    if (Number.isNaN(t)) continue;
    const rawType = (parts[iType] ?? 'CUSTOM').trim().toUpperCase().replace(/\s+/g, '_');
    const type = (EVENT_TYPES.has(rawType) ? rawType : 'CUSTOM') as import('./types').EventType;
    const label = (parts[iLabel] ?? type).trim() || type;
    events.push({ time: t, type, label, source: 'csv' });
  }
  if (events.length === 0) errors.push('No valid rows. Expected columns: date, type, label.');
  return { events, errors };
}

export function downloadText(filename: string, text: string, mime = 'text/plain'): void {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
