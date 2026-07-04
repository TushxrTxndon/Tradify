// Shared chart helpers: scales, ticks, formatting, diverging color.

export const SERIES_COLORS = [
  '#3987e5', '#199e70', '#c98500', '#008300', '#9085e9', '#e66767', '#d55181', '#d95926',
];

export const CHART = {
  grid: '#2c2c2a',
  baseline: '#383835',
  muted: '#898781',
  secondary: '#c3c2b7',
  surface: '#1a1a19',
  up: '#0ca30c',
  down: '#d03b3b',
};

export function niceTicks(min: number, max: number, count = 5): number[] {
  if (!Number.isFinite(min) || !Number.isFinite(max) || min === max) {
    return [min];
  }
  const span = max - min;
  const step0 = span / Math.max(1, count);
  const mag = Math.pow(10, Math.floor(Math.log10(step0)));
  const norm = step0 / mag;
  const step = (norm >= 5 ? 10 : norm >= 2 ? 5 : norm >= 1 ? 2 : 1) * mag;
  const start = Math.ceil(min / step) * step;
  const ticks: number[] = [];
  for (let v = start; v <= max + step * 1e-6; v += step) ticks.push(Math.round(v * 1e9) / 1e9);
  return ticks;
}

export function fmtAxis(v: number): string {
  const a = Math.abs(v);
  if (a >= 1_000_000) return `${(v / 1_000_000).toFixed(a >= 10_000_000 ? 0 : 1)}M`;
  if (a >= 1_000) return `${(v / 1_000).toFixed(a >= 10_000 ? 0 : 1)}K`;
  if (a >= 100) return v.toFixed(0);
  if (a >= 1) return v.toFixed(1);
  return v.toFixed(2);
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function fmtDate(ms: number, withTime = false): string {
  const d = new Date(ms);
  const base = `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
  if (!withTime) return base;
  return `${base} ${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
}

export function fmtDateShort(ms: number): string {
  const d = new Date(ms);
  return `${MONTHS[d.getUTCMonth()]} ${String(d.getUTCFullYear()).slice(2)}`;
}

export function timeTicks(t0: number, t1: number, count = 6): number[] {
  if (t1 <= t0) return [t0];
  const ticks: number[] = [];
  const span = t1 - t0;
  const step = span / count;
  for (let i = 0; i <= count; i++) ticks.push(t0 + step * i);
  return ticks;
}

/** Diverging color: negative → red pole, positive → blue pole, 0 → neutral gray. */
export function divergingColor(value: number, maxAbs: number): string {
  const neutral: [number, number, number] = [56, 56, 53]; // #383835
  const bluePole: [number, number, number] = [109, 167, 236]; // #6da7ec
  const redPole: [number, number, number] = [230, 103, 103]; // #e66767
  if (maxAbs <= 0) return rgb(neutral);
  const t = Math.min(1, Math.abs(value) / maxAbs);
  const eased = Math.pow(t, 0.7); // perceptual boost for small magnitudes
  const pole = value >= 0 ? bluePole : redPole;
  return rgb([
    Math.round(neutral[0] + (pole[0] - neutral[0]) * eased),
    Math.round(neutral[1] + (pole[1] - neutral[1]) * eased),
    Math.round(neutral[2] + (pole[2] - neutral[2]) * eased),
  ]);
}

function rgb(c: [number, number, number]): string {
  return `rgb(${c[0]},${c[1]},${c[2]})`;
}

/** Pick white or dark ink based on background luminance (for labels inside fills). */
export function inkFor(bg: string): string {
  const m = bg.match(/rgb\((\d+),(\d+),(\d+)\)/);
  if (!m) return '#fff';
  const lum = 0.2126 * +m[1] + 0.7152 * +m[2] + 0.0722 * +m[3];
  return lum > 150 ? '#0b0b0b' : '#ffffff';
}

/** Downsample an (x, y) series to at most maxPoints using min/max bucketing (keeps spikes). */
export function downsample(times: number[], values: number[], maxPoints: number): { t: number[]; v: number[] } {
  const n = values.length;
  if (n <= maxPoints) return { t: times.slice(), v: values.slice() };
  const bucket = Math.ceil(n / (maxPoints / 2));
  const t: number[] = [];
  const v: number[] = [];
  for (let i = 0; i < n; i += bucket) {
    const end = Math.min(n, i + bucket);
    let minI = i;
    let maxI = i;
    for (let j = i; j < end; j++) {
      if (values[j] < values[minI]) minI = j;
      if (values[j] > values[maxI]) maxI = j;
    }
    const first = Math.min(minI, maxI);
    const second = Math.max(minI, maxI);
    t.push(times[first]); v.push(values[first]);
    if (second !== first) { t.push(times[second]); v.push(values[second]); }
  }
  return { t, v };
}
