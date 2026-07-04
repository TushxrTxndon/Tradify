'use client';

import { useMemo, useState } from 'react';
import type { Trade } from '@/lib/types';
import { CHART, fmtAxis, fmtDate, niceTicks } from './chartUtils';

interface Props {
  time: number[];
  open: number[];
  high: number[];
  low: number[];
  close: number[];
  trades?: Trade[];
  height?: number;
  title?: string;
}

const PAD = { top: 12, right: 16, bottom: 26, left: 56 };
const W = 900;
const MAX_CANDLES = 260;

/**
 * Price chart with a zoom window: renders candlesticks when the visible window
 * is small enough, otherwise a close-price line. Trade entries/exits are marked
 * with direction triangles.
 */
export default function PriceChart({ time, open, high, low, close, trades = [], height = 320, title }: Props) {
  const n = time.length;
  const [windowPct, setWindowPct] = useState(100); // % of data shown
  const [endPct, setEndPct] = useState(100); // right edge position
  const [hover, setHover] = useState<{ px: number; i: number } | null>(null);

  const { i0, i1 } = useMemo(() => {
    const count = Math.max(20, Math.round((windowPct / 100) * n));
    const end = Math.max(count, Math.round((endPct / 100) * n));
    return { i0: Math.max(0, end - count), i1: Math.min(n, end) };
  }, [windowPct, endPct, n]);

  const H = height;
  const iw = W - PAD.left - PAD.right;
  const ih = H - PAD.top - PAD.bottom;
  const visN = i1 - i0;
  const candleMode = visN <= MAX_CANDLES;

  const { lo, hi } = useMemo(() => {
    let l = Infinity; let h = -Infinity;
    for (let i = i0; i < i1; i++) {
      if (low[i] < l) l = low[i];
      if (high[i] > h) h = high[i];
    }
    if (!Number.isFinite(l)) { l = 0; h = 1; }
    const pad = (h - l) * 0.05 || 1;
    return { lo: l - pad, hi: h + pad };
  }, [i0, i1, low, high]);

  const xi = (i: number) => PAD.left + ((i - i0 + 0.5) / visN) * iw;
  const y = (v: number) => PAD.top + (1 - (v - lo) / (hi - lo)) * ih;

  const linePath = useMemo(() => {
    if (candleMode) return '';
    let d = '';
    const step = Math.max(1, Math.floor(visN / 1400));
    for (let i = i0; i < i1; i += step) {
      d += `${d === '' ? 'M' : 'L'}${xi(i).toFixed(1)},${y(close[i]).toFixed(1)}`;
    }
    return d;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [candleMode, i0, i1, visN, lo, hi, close]);

  const visTrades = useMemo(
    () => trades.filter((t) => {
      const tEnd = time[i1 - 1] ?? Infinity;
      const tStart = time[i0] ?? -Infinity;
      return t.exitTime >= tStart && t.entryTime <= tEnd;
    }),
    [trades, time, i0, i1]
  );

  const timeToX = (t: number): number | null => {
    if (t < time[i0] || t > time[i1 - 1]) return null;
    // binary search
    let a = i0; let b = i1 - 1;
    while (b - a > 1) {
      const mid = (a + b) >> 1;
      if (time[mid] < t) a = mid; else b = mid;
    }
    const i = Math.abs(time[a] - t) < Math.abs(time[b] - t) ? a : b;
    return xi(i);
  };

  const yTicks = niceTicks(lo, hi, 5);
  const cw = Math.max(1, Math.min(11, (iw / visN) * 0.7));

  const onMove = (e: React.MouseEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - rect.left) / rect.width) * W;
    if (px < PAD.left || px > W - PAD.right) { setHover(null); return; }
    const i = Math.min(i1 - 1, Math.max(i0, Math.round(i0 + ((px - PAD.left) / iw) * visN - 0.5)));
    setHover({ px: xi(i), i });
  };

  return (
    <div className="chart-box">
      {title && <div className="chart-title">{title}</div>}
      <svg viewBox={`0 0 ${W} ${H}`} onMouseMove={onMove} onMouseLeave={() => setHover(null)} role="img" aria-label={title || 'price chart'}>
        {yTicks.map((tv) => (
          <g key={tv}>
            <line x1={PAD.left} x2={W - PAD.right} y1={y(tv)} y2={y(tv)} stroke={CHART.grid} strokeWidth={1} />
            <text x={PAD.left - 8} y={y(tv) + 3.5} fontSize={10.5} fill={CHART.muted} textAnchor="end" style={{ fontVariantNumeric: 'tabular-nums' }}>{fmtAxis(tv)}</text>
          </g>
        ))}
        <line x1={PAD.left} x2={W - PAD.right} y1={PAD.top + ih} y2={PAD.top + ih} stroke={CHART.baseline} strokeWidth={1} />
        {[0, 0.25, 0.5, 0.75, 1].map((f) => {
          const i = Math.min(i1 - 1, Math.round(i0 + f * (visN - 1)));
          return (
            <text key={f} x={xi(i)} y={H - 8} fontSize={10.5} fill={CHART.muted} textAnchor={f === 0 ? 'start' : f === 1 ? 'end' : 'middle'}>
              {time[i] ? fmtDate(time[i]) : ''}
            </text>
          );
        })}

        {candleMode ? (
          <g>
            {Array.from({ length: visN }, (_, k) => {
              const i = i0 + k;
              const cx = xi(i);
              const up = close[i] >= open[i];
              const color = up ? CHART.up : CHART.down;
              const bodyTop = y(Math.max(open[i], close[i]));
              const bodyBot = y(Math.min(open[i], close[i]));
              return (
                <g key={i}>
                  <line x1={cx} x2={cx} y1={y(high[i])} y2={y(low[i])} stroke={color} strokeWidth={1} />
                  <rect
                    x={cx - cw / 2}
                    y={bodyTop}
                    width={cw}
                    height={Math.max(1, bodyBot - bodyTop)}
                    fill={color}
                  />
                </g>
              );
            })}
          </g>
        ) : (
          <path d={linePath} fill="none" stroke="#3987e5" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
        )}

        {/* trade markers */}
        {visTrades.map((t) => {
          const ex = timeToX(t.entryTime);
          const xx = timeToX(t.exitTime);
          const long = t.direction === 'long';
          return (
            <g key={t.id}>
              {ex !== null && (
                <path
                  d={long
                    ? `M${ex - 5},${y(t.entryPrice) + 9} L${ex + 5},${y(t.entryPrice) + 9} L${ex},${y(t.entryPrice) + 2} Z`
                    : `M${ex - 5},${y(t.entryPrice) - 9} L${ex + 5},${y(t.entryPrice) - 9} L${ex},${y(t.entryPrice) - 2} Z`}
                  fill={long ? CHART.up : CHART.down}
                  stroke={CHART.surface}
                  strokeWidth={1}
                />
              )}
              {xx !== null && (
                <circle cx={xx} cy={y(t.exitPrice)} r={4} fill={t.pnl >= 0 ? CHART.up : CHART.down} stroke={CHART.surface} strokeWidth={2} />
              )}
              {ex !== null && xx !== null && (
                <line x1={ex} y1={y(t.entryPrice)} x2={xx} y2={y(t.exitPrice)} stroke={t.pnl >= 0 ? CHART.up : CHART.down} strokeWidth={1} strokeDasharray="3 3" opacity={0.7} />
              )}
            </g>
          );
        })}

        {hover && (
          <line x1={hover.px} x2={hover.px} y1={PAD.top} y2={PAD.top + ih} stroke={CHART.muted} strokeWidth={1} opacity={0.55} />
        )}
      </svg>
      {hover && (
        <div
          className="viz-tooltip"
          style={{ left: `${Math.min(80, (hover.px / W) * 100)}%`, top: 8, transform: hover.px / W > 0.72 ? 'translateX(-105%)' : 'translateX(12px)' }}
        >
          <div className="tt-title">{fmtDate(time[hover.i], true)}</div>
          <div className="tt-row"><span>Open</span><span>{fmtAxis(open[hover.i])}</span></div>
          <div className="tt-row"><span>High</span><span>{fmtAxis(high[hover.i])}</span></div>
          <div className="tt-row"><span>Low</span><span>{fmtAxis(low[hover.i])}</span></div>
          <div className="tt-row"><span>Close</span><span>{fmtAxis(close[hover.i])}</span></div>
        </div>
      )}
      <div className="form-row no-print" style={{ marginTop: 8, alignItems: 'center' }}>
        <div style={{ flex: 1 }}>
          <label className="field">Zoom (window {Math.round((windowPct / 100) * n).toLocaleString()} bars)</label>
          <input type="range" min={2} max={100} value={windowPct} onChange={(e) => setWindowPct(+e.target.value)} style={{ width: '100%', accentColor: 'var(--accent)' }} />
        </div>
        <div style={{ flex: 1 }}>
          <label className="field">Position</label>
          <input type="range" min={windowPct} max={100} value={endPct} onChange={(e) => setEndPct(+e.target.value)} style={{ width: '100%', accentColor: 'var(--accent)' }} />
        </div>
        <span className="hint num">{candleMode ? 'candles' : 'line (zoom in for candles)'}</span>
      </div>
      {trades.length > 0 && (
        <div className="legend">
          <span className="legend-item"><span style={{ color: CHART.up }}>▲</span> long entry</span>
          <span className="legend-item"><span style={{ color: CHART.down }}>▼</span> short entry</span>
          <span className="legend-item"><span style={{ color: CHART.secondary }}>●</span> exit (colored by P&L)</span>
        </div>
      )}
    </div>
  );
}
