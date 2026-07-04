import type { EquityPoint, Metrics, Trade } from './types';

export function computeMetrics(
  trades: Trade[],
  equity: EquityPoint[],
  initialCapital: number,
  barsInMarket: number,
  totalBars: number,
  hodlReturnPct = 0
): Metrics {
  const finalEquity = equity.length > 0 ? equity[equity.length - 1].equity : initialCapital;
  const netProfit = finalEquity - initialCapital;
  const netProfitPct = (netProfit / initialCapital) * 100;

  const wins = trades.filter((t) => t.pnl > 0);
  const losses = trades.filter((t) => t.pnl <= 0);
  const grossProfit = wins.reduce((s, t) => s + t.pnl, 0);
  const grossLoss = Math.abs(losses.reduce((s, t) => s + t.pnl, 0));
  const totalCosts = trades.reduce((s, t) => s + t.costs, 0);
  const totalFunding = trades.reduce((s, t) => s + (t.funding ?? 0), 0);
  const liquidations = trades.filter((t) => t.exitReason === 'liquidation').length;

  // Max drawdown from the curve + underwater duration (Ulcer index, longest drawdown)
  let maxDDPct = 0;
  let maxDDValue = 0;
  let peak = initialCapital;
  let peakTime = equity.length ? equity[0].time : 0;
  let maxDDDurationMs = 0;
  let sumSqDD = 0;
  for (const pt of equity) {
    if (pt.equity > peak) { peak = pt.equity; peakTime = pt.time; }
    const dd = peak - pt.equity;
    const ddPct = peak > 0 ? (dd / peak) * 100 : 0;
    if (ddPct > maxDDPct) maxDDPct = ddPct;
    if (dd > maxDDValue) maxDDValue = dd;
    const underwaterMs = pt.time - peakTime;
    if (underwaterMs > maxDDDurationMs) maxDDDurationMs = underwaterMs;
    sumSqDD += ddPct * ddPct;
  }
  const ulcerIndex = equity.length ? Math.sqrt(sumSqDD / equity.length) : 0;
  const maxDrawdownDurationDays = maxDDDurationMs / (24 * 3600 * 1000);

  // Periodic returns for Sharpe/Sortino — computed per bar, annualized by bar frequency
  const returns: number[] = [];
  for (let i = 1; i < equity.length; i++) {
    const prev = equity[i - 1].equity;
    if (prev > 0) returns.push(equity[i].equity / prev - 1);
  }
  const mean = returns.length ? returns.reduce((a, b) => a + b, 0) / returns.length : 0;
  const variance = returns.length > 1
    ? returns.reduce((a, b) => a + (b - mean) * (b - mean), 0) / (returns.length - 1)
    : 0;
  const sd = Math.sqrt(variance);
  const downside = returns.filter((r) => r < 0);
  const downVar = downside.length > 1
    ? downside.reduce((a, b) => a + b * b, 0) / downside.length
    : 0;
  const downSd = Math.sqrt(downVar);

  // Annualization factor from actual bar spacing
  const periodsPerYear = estimatePeriodsPerYear(equity);
  const annFactor = Math.sqrt(periodsPerYear);
  const sharpe = sd > 0 ? (mean / sd) * annFactor : 0;
  const sortino = downSd > 0 ? (mean / downSd) * annFactor : 0;
  const annualVolatilityPct = sd * annFactor * 100;

  // CAGR
  const years = equity.length >= 2
    ? (equity[equity.length - 1].time - equity[0].time) / (365.25 * 24 * 3600 * 1000)
    : 0;
  const cagr = years > 0 && finalEquity > 0
    ? (Math.pow(finalEquity / initialCapital, 1 / years) - 1) * 100
    : netProfitPct;

  // Streaks
  let maxConsecWins = 0;
  let maxConsecLosses = 0;
  let curWins = 0;
  let curLosses = 0;
  for (const t of trades) {
    if (t.pnl > 0) {
      curWins += 1; curLosses = 0;
    } else {
      curLosses += 1; curWins = 0;
    }
    if (curWins > maxConsecWins) maxConsecWins = curWins;
    if (curLosses > maxConsecLosses) maxConsecLosses = curLosses;
  }

  const longTrades = trades.filter((t) => t.direction === 'long');
  const shortTrades = trades.filter((t) => t.direction === 'short');

  return {
    netProfit,
    netProfitPct,
    cagr,
    totalTrades: trades.length,
    winningTrades: wins.length,
    losingTrades: losses.length,
    winRate: trades.length ? (wins.length / trades.length) * 100 : 0,
    profitFactor: grossLoss > 0 ? grossProfit / grossLoss : grossProfit > 0 ? Infinity : 0,
    expectancy: trades.length ? netProfit / trades.length : 0,
    avgWin: wins.length ? grossProfit / wins.length : 0,
    avgLoss: losses.length ? grossLoss / losses.length : 0,
    payoffRatio: losses.length && wins.length && grossLoss > 0
      ? (grossProfit / wins.length) / (grossLoss / losses.length) : 0,
    maxDrawdownPct: maxDDPct,
    maxDrawdownValue: maxDDValue,
    sharpe,
    sortino,
    calmar: maxDDPct > 0 ? cagr / maxDDPct : 0,
    avgBarsInTrade: trades.length ? trades.reduce((s, t) => s + t.bars, 0) / trades.length : 0,
    maxConsecWins,
    maxConsecLosses,
    exposurePct: totalBars ? (barsInMarket / totalBars) * 100 : 0,
    grossProfit,
    grossLoss,
    totalCosts,
    totalFunding,
    liquidations,
    hodlReturnPct,
    alphaVsHodl: netProfitPct - hodlReturnPct,
    ulcerIndex,
    maxDrawdownDurationDays,
    annualVolatilityPct,
    bestTradePct: trades.length ? Math.max(...trades.map((t) => t.pnlPct)) : 0,
    worstTradePct: trades.length ? Math.min(...trades.map((t) => t.pnlPct)) : 0,
    longTrades: longTrades.length,
    shortTrades: shortTrades.length,
    longNetProfit: longTrades.reduce((s, t) => s + t.pnl, 0),
    shortNetProfit: shortTrades.reduce((s, t) => s + t.pnl, 0),
  };
}

function estimatePeriodsPerYear(equity: EquityPoint[]): number {
  if (equity.length < 3) return 252;
  // median bar spacing in ms
  const gaps: number[] = [];
  const step = Math.max(1, Math.floor(equity.length / 200));
  for (let i = step; i < equity.length; i += step) {
    gaps.push(equity[i].time - equity[i - step].time);
  }
  gaps.sort((a, b) => a - b);
  const medianGap = gaps[Math.floor(gaps.length / 2)] / step;
  if (!medianGap || medianGap <= 0) return 252;
  const msPerYear = 365.25 * 24 * 3600 * 1000;
  const raw = msPerYear / medianGap;

  // Detect a 24/7 (continuous, e.g. crypto) market by the presence of weekend bars.
  let weekend = 0;
  let sampled = 0;
  const s2 = Math.max(1, Math.floor(equity.length / 400));
  for (let i = 0; i < equity.length; i += s2) {
    const d = new Date(equity[i].time).getUTCDay();
    if (d === 0 || d === 6) weekend += 1;
    sampled += 1;
  }
  const continuous = sampled > 0 && weekend / sampled > 0.05;

  // Traditional daily bars skip weekends → ~365 raw but only 252 trading days.
  // Continuous daily crypto genuinely has ~365 bars/year, so leave raw as-is.
  if (!continuous && raw > 240 && raw < 400) return 252;
  return raw;
}

export const METRIC_DEFS: { key: keyof Metrics; label: string; fmt: 'money' | 'pct' | 'num' | 'ratio'; goodHigh: boolean }[] = [
  { key: 'netProfit', label: 'Net profit', fmt: 'money', goodHigh: true },
  { key: 'netProfitPct', label: 'Net profit %', fmt: 'pct', goodHigh: true },
  { key: 'cagr', label: 'CAGR', fmt: 'pct', goodHigh: true },
  { key: 'hodlReturnPct', label: 'Buy & hold return', fmt: 'pct', goodHigh: true },
  { key: 'alphaVsHodl', label: 'Alpha vs HODL', fmt: 'pct', goodHigh: true },
  { key: 'maxDrawdownPct', label: 'Max drawdown', fmt: 'pct', goodHigh: false },
  { key: 'maxDrawdownDurationDays', label: 'Max DD duration (days)', fmt: 'num', goodHigh: false },
  { key: 'ulcerIndex', label: 'Ulcer index', fmt: 'ratio', goodHigh: false },
  { key: 'annualVolatilityPct', label: 'Annual volatility', fmt: 'pct', goodHigh: false },
  { key: 'sharpe', label: 'Sharpe ratio', fmt: 'ratio', goodHigh: true },
  { key: 'sortino', label: 'Sortino ratio', fmt: 'ratio', goodHigh: true },
  { key: 'calmar', label: 'Calmar ratio', fmt: 'ratio', goodHigh: true },
  { key: 'profitFactor', label: 'Profit factor', fmt: 'ratio', goodHigh: true },
  { key: 'winRate', label: 'Win rate', fmt: 'pct', goodHigh: true },
  { key: 'totalTrades', label: 'Total trades', fmt: 'num', goodHigh: true },
  { key: 'expectancy', label: 'Expectancy / trade', fmt: 'money', goodHigh: true },
  { key: 'payoffRatio', label: 'Payoff ratio', fmt: 'ratio', goodHigh: true },
  { key: 'avgWin', label: 'Average win', fmt: 'money', goodHigh: true },
  { key: 'avgLoss', label: 'Average loss', fmt: 'money', goodHigh: false },
  { key: 'exposurePct', label: 'Market exposure', fmt: 'pct', goodHigh: true },
  { key: 'avgBarsInTrade', label: 'Avg bars in trade', fmt: 'num', goodHigh: true },
  { key: 'maxConsecWins', label: 'Max consecutive wins', fmt: 'num', goodHigh: true },
  { key: 'maxConsecLosses', label: 'Max consecutive losses', fmt: 'num', goodHigh: false },
  { key: 'totalCosts', label: 'Commission + slippage', fmt: 'money', goodHigh: false },
  { key: 'totalFunding', label: 'Funding paid (perp)', fmt: 'money', goodHigh: false },
  { key: 'liquidations', label: 'Liquidations', fmt: 'num', goodHigh: false },
  { key: 'bestTradePct', label: 'Best trade', fmt: 'pct', goodHigh: true },
  { key: 'worstTradePct', label: 'Worst trade', fmt: 'pct', goodHigh: false },
];

export function fmtMoney(v: number): string {
  if (!Number.isFinite(v)) return '∞';
  const sign = v < 0 ? '-' : '';
  const a = Math.abs(v);
  if (a >= 1_000_000) return `${sign}$${(a / 1_000_000).toFixed(2)}M`;
  if (a >= 10_000) return `${sign}$${(a / 1000).toFixed(1)}K`;
  return `${sign}$${a.toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
}

export function fmtPct(v: number, digits = 2): string {
  if (!Number.isFinite(v)) return '∞';
  return `${v.toFixed(digits)}%`;
}

export function fmtNum(v: number, digits = 2): string {
  if (!Number.isFinite(v)) return '∞';
  if (Number.isInteger(v)) return v.toLocaleString();
  return v.toFixed(digits);
}

export function fmtMetric(v: number, fmt: 'money' | 'pct' | 'num' | 'ratio'): string {
  switch (fmt) {
    case 'money': return fmtMoney(v);
    case 'pct': return fmtPct(v);
    case 'ratio': return fmtNum(v, 2);
    default: return fmtNum(v, v > 100 ? 0 : 1);
  }
}
