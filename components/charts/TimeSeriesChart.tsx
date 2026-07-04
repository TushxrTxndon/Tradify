'use client';

import { useMemo, useRef, useState } from 'react';
import { CHART, SERIES_COLORS, downsample, fmtAxis, fmtDate, niceTicks, timeTicks } from './chartUtils';

export interface Series {
  name: string;
  times: number[];
  values: number[];
  color?: string;
  /** render an area wash under the line */
  area?: boolean;
}

interface Props {
  series: Series[];
  height?: number;
  valueFmt?: (v: number) => string;
  yLabel?: string;
  zeroLine?: boolean;
  title?: string;
}

const PAD = { top: 12, right: 16, bottom: 26, left: 56 };
const W = 900;

export default function TimeSeriesChart({ series, height = 260, valueFmt = fmtAxis, zeroLine, title }: Props) {
  const boxRef = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<{ px: number; py: number; t: number; vals: (number | null)[] } | null>(null);

  const H = height;
  const iw = W - PAD.left - PAD.right;
  const ih = H - PAD.top - PAD.bottom;

  const ds = useMemo(
    () => series.map((s) => downsample(s.times, s.values, 1400)),
    [series]
  );

  const { t0, t1, vMin, vMax } = useMemo(() => {
    let tMin = Infinity; let tMax = -Infinity; let lo = Infinity; let hi = -Infinity;
    for (const s of ds) {
      for (let i = 0; i < s.t.length; i++) {
        if (s.t[i] < tMin) tMin = s.t[i];
        if (s.t[i] > tMax) tMax = s.t[i];
        const v = s.v[i];
        if (Number.isFinite(v)) {
          if (v < lo) lo = v;
          if (v > hi) hi = v;
        }
      }
    }
    if (!Number.isFinite(tMin)) { tMin = 0; tMax = 1; lo = 0; hi = 1; }
    if (lo === hi) { lo -= 1; hi += 1; }
    const padV = (hi - lo) * 0.06;
    return { t0: tMin, t1: tMax, vMin: lo - padV, vMax: hi + padV };
  }, [ds]);

  const x = (t: number) => PAD.left + ((t - t0) / Math.max(1, t1 - t0)) * iw;
  const y = (v: number) => PAD.top + (1 - (v - vMin) / (vMax - vMin)) * ih;

  const paths = useMemo(() => ds.map((s) => {
    let d = '';
    for (let i = 0; i < s.t.length; i++) {
      if (!Number.isFinite(s.v[i])) continue;
      d += `${d === '' ? 'M' : 'L'}${x(s.t[i]).toFixed(1)},${y(s.v[i]).toFixed(1)}`;
    }
    return d;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [ds, t0, t1, vMin, vMax]);

  const areaPaths = useMemo(() => ds.map((s, si) => {
    if (!series[si]?.area || s.t.length === 0) return '';
    const base = y(Math.max(vMin, Math.min(vMax, 0)));
    let d = `M${x(s.t[0]).toFixed(1)},${base.toFixed(1)}`;
    for (let i = 0; i < s.t.length; i++) {
      if (!Number.isFinite(s.v[i])) continue;
      d += `L${x(s.t[i]).toFixed(1)},${y(s.v[i]).toFixed(1)}`;
    }
    d += `L${x(s.t[s.t.length - 1]).toFixed(1)},${base.toFixed(1)}Z`;
    return d;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [ds, series, t0, t1, vMin, vMax]);

  const yTicks = niceTicks(vMin, vMax, 5);
  const xTicks = timeTicks(t0, t1, 6);

  const onMove = (e: React.MouseEvent<SVGSVGElement>) => {
    const svg = e.currentTarget;
    const rect = svg.getBoundingClientRect();
    const px = ((e.clientX - rect.left) / rect.width) * W;
    if (px < PAD.left || px > W - PAD.right) { setHover(null); return; }
    const t = t0 + ((px - PAD.left) / iw) * (t1 - t0);
    const vals: (number | null)[] = ds.map((s) => {
      // binary search nearest
      let lo = 0; let hi = s.t.length - 1;
      if (hi < 0) return null;
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        if (s.t[mid] < t) lo = mid; else hi = mid;
      }
      const i = Math.abs(s.t[lo] - t) < Math.abs(s.t[hi] - t) ? lo : hi;
      return Number.isFinite(s.v[i]) ? s.v[i] : null;
    });
    const py = ((e.clientY - rect.top) / rect.height) * H;
    setHover({ px, py, t, vals });
  };

  const multi = series.length > 1;

  return (
    <div className="chart-box" ref={boxRef}>
      {title && <div className="chart-title">{title}</div>}
      <svg viewBox={`0 0 ${W} ${H}`} onMouseMove={onMove} onMouseLeave={() => setHover(null)} role="img" aria-label={title || 'time series chart'}>
        {/* gridlines */}
        {yTicks.map((tv) => (
          <line key={tv} x1={PAD.left} x2={W - PAD.right} y1={y(tv)} y2={y(tv)} stroke={CHART.grid} strokeWidth={1} />
        ))}
        {zeroLine && vMin < 0 && vMax > 0 && (
          <line x1={PAD.left} x2={W - PAD.right} y1={y(0)} y2={y(0)} stroke={CHART.baseline} strokeWidth={1} />
        )}
        {/* axis labels */}
        {yTicks.map((tv) => (
          <text key={`l${tv}`} x={PAD.left - 8} y={y(tv) + 3.5} fontSize={10.5} fill={CHART.muted} textAnchor="end" style={{ fontVariantNumeric: 'tabular-nums' }}>
            {valueFmt(tv)}
          </text>
        ))}
        {xTicks.map((tv, i) => (
          <text key={i} x={x(tv)} y={H - 8} fontSize={10.5} fill={CHART.muted} textAnchor={i === 0 ? 'start' : i === xTicks.length - 1 ? 'end' : 'middle'}>
            {fmtDate(tv)}
          </text>
        ))}
        {/* baseline */}
        <line x1={PAD.left} x2={W - PAD.right} y1={PAD.top + ih} y2={PAD.top + ih} stroke={CHART.baseline} strokeWidth={1} />

        {/* areas then lines */}
        {areaPaths.map((d, i) => d && (
          <path key={`a${i}`} d={d} fill={series[i].color ?? SERIES_COLORS[i % 8]} opacity={0.1} />
        ))}
        {paths.map((d, i) => (
          <path key={`p${i}`} d={d} fill="none" stroke={series[i].color ?? SERIES_COLORS[i % 8]} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
        ))}

        {/* crosshair + markers */}
        {hover && (
          <g>
            <line x1={hover.px} x2={hover.px} y1={PAD.top} y2={PAD.top + ih} stroke={CHART.muted} strokeWidth={1} opacity={0.55} />
            {hover.vals.map((v, i) => v !== null && (
              <circle key={i} cx={hover.px} cy={y(v)} r={4} fill={series[i].color ?? SERIES_COLORS[i % 8]} stroke={CHART.surface} strokeWidth={2} />
            ))}
          </g>
        )}
      </svg>
      {hover && (
        <div
          className="viz-tooltip"
          style={{
            left: `${Math.min(82, (hover.px / W) * 100)}%`,
            top: 8,
            transform: hover.px / W > 0.75 ? 'translateX(-105%)' : 'translateX(12px)',
          }}
        >
          <div className="tt-title">{fmtDate(hover.t, t1 - t0 < 90 * 86400000)}</div>
          {series.map((s, i) => hover.vals[i] !== null && (
            <div key={i} className="tt-row">
              <span className="tt-key">
                <span className="swatch" style={{ background: s.color ?? SERIES_COLORS[i % 8] }} />
                {multi ? s.name : ''}
              </span>
              <span>{valueFmt(hover.vals[i] as number)}</span>
            </div>
          ))}
        </div>
      )}
      {multi && (
        <div className="legend">
          {series.map((s, i) => (
            <span key={i} className="legend-item">
              <span className="legend-swatch" style={{ background: s.color ?? SERIES_COLORS[i % 8] }} />
              {s.name}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
