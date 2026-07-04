'use client';

import type { Metrics } from '@/lib/types';
import { fmtMoney, fmtNum, fmtPct } from '@/lib/metrics';

interface Tile {
  label: string;
  value: string;
  tone?: 'pos' | 'neg' | '';
  sub?: string;
}

export function metricTiles(m: Metrics): Tile[] {
  return [
    { label: 'Net profit', value: fmtMoney(m.netProfit), tone: m.netProfit >= 0 ? 'pos' : 'neg', sub: fmtPct(m.netProfitPct) },
    { label: 'CAGR', value: fmtPct(m.cagr), tone: m.cagr >= 0 ? 'pos' : 'neg' },
    { label: 'Max drawdown', value: fmtPct(-Math.abs(m.maxDrawdownPct)), tone: 'neg', sub: fmtMoney(-m.maxDrawdownValue) },
    { label: 'Sharpe ratio', value: fmtNum(m.sharpe), tone: m.sharpe >= 1 ? 'pos' : '' },
    { label: 'Profit factor', value: fmtNum(m.profitFactor), tone: m.profitFactor >= 1.5 ? 'pos' : m.profitFactor < 1 ? 'neg' : '' },
    { label: 'Win rate', value: fmtPct(m.winRate, 1), sub: `${m.winningTrades}W / ${m.losingTrades}L` },
    { label: 'Trades', value: m.totalTrades.toLocaleString(), sub: `${fmtNum(m.avgBarsInTrade, 0)} bars avg` },
    { label: 'Expectancy', value: fmtMoney(m.expectancy), tone: m.expectancy >= 0 ? 'pos' : 'neg', sub: 'per trade' },
  ];
}

export default function StatTiles({ tiles }: { tiles: Tile[] }) {
  return (
    <div className="tiles">
      {tiles.map((t) => (
        <div className="tile" key={t.label}>
          <div className="t-label">{t.label}</div>
          <div className={`t-value ${t.tone ?? ''}`}>{t.value}</div>
          {t.sub && <div className="t-delta">{t.sub}</div>}
        </div>
      ))}
    </div>
  );
}
