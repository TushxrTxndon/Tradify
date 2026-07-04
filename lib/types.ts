// ---------- Market data ----------

export interface Candle {
  time: number; // unix ms
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface Dataset {
  id?: number;
  name: string;
  symbol: string;
  timeframe: string; // e.g. "1D", "1H", "5m"
  createdAt: number;
  barCount: number;
  firstBar: number; // unix ms
  lastBar: number; // unix ms
  assetType?: 'crypto' | 'other'; // drives 24/7 market math; defaults to 'other'
  source?: string; // 'csv' | 'sample' | 'binance' | 'bybit'
  avgFundingPct8h?: number; // for crypto perps, prefills funding cost
}

export interface DatasetBars {
  datasetId: number;
  // Parallel arrays: compact + fast for long histories
  time: Float64Array | number[];
  open: Float64Array | number[];
  high: Float64Array | number[];
  low: Float64Array | number[];
  close: Float64Array | number[];
  volume: Float64Array | number[];
}

// ---------- Strategy model (fully declarative — no code) ----------

export type PriceField = 'open' | 'high' | 'low' | 'close' | 'volume' | 'hl2' | 'hlc3' | 'ohlc4';

export type IndicatorName =
  | 'SMA' | 'EMA' | 'WMA' | 'RSI' | 'MACD' | 'MACD_SIGNAL' | 'MACD_HIST'
  | 'BB_UPPER' | 'BB_LOWER' | 'BB_MIDDLE' | 'ATR' | 'STOCH_K' | 'STOCH_D'
  | 'HIGHEST' | 'LOWEST' | 'ROC' | 'CCI' | 'ADX' | 'OBV' | 'VWAP' | 'MOMENTUM' | 'STDDEV'
  // Crypto pack
  | 'SUPERTREND' | 'KELTNER_UPPER' | 'KELTNER_LOWER' | 'HMA'
  | 'ICHIMOKU_TENKAN' | 'ICHIMOKU_KIJUN' | 'CHOP' | 'ATR_PCT' | 'VOL_SMA'
  // Options / volatility (Phase 11)
  | 'IV' | 'IV_RANK' | 'IV_PCTL';

/** A numeric setting that is either a literal number or bound to a strategy parameter ("$key"). */
export type NumberOrParam = number | string;

export interface IndicatorSpec {
  name: IndicatorName;
  source: PriceField; // which price series feeds the indicator
  params: NumberOrParam[]; // meaning depends on the indicator (period, fast/slow, mult…)
}

export type OperandType = 'indicator' | 'price' | 'value' | 'param';

export interface Operand {
  type: OperandType;
  indicator?: IndicatorSpec;
  field?: PriceField; // for type 'price'
  value?: number; // for type 'value'
  paramKey?: string; // for type 'param'
  offset?: number; // bars back (0 = current bar)
  symbolRef?: string; // alias of a referenced asset (Phase 7); default = traded asset
}

export type ComparisonOp =
  | 'crosses_above' | 'crosses_below'
  | 'greater_than' | 'less_than'
  | 'greater_or_equal' | 'less_or_equal'
  | 'rising' | 'falling'; // operand rising/falling over N bars (right = N as value)

export interface Condition {
  kind: 'condition';
  id: string;
  left: Operand;
  operator: ComparisonOp;
  right: Operand;
}

export interface ConditionGroup {
  kind: 'group';
  id: string;
  logic: 'AND' | 'OR';
  children: (Condition | ConditionGroup)[];
}

export interface StrategyParameter {
  key: string; // referenced as "$key" inside operands / indicator params
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  optimize: boolean; // include in grid search
}

export type SizingMode = 'pct_equity' | 'fixed_amount' | 'fixed_units' | 'risk_pct';

export type RiskUnit = 'pct' | 'atr';

export interface RiskSettings {
  // When the corresponding unit is 'pct' the value is a percent; when 'atr' it is a
  // multiple of ATR(atrPeriod) at entry. Units default to 'pct' for back-compat.
  stopLossPct: number | null;
  takeProfitPct: number | null;
  trailingStopPct: number | null;
  maxBarsInTrade: number | null;
  stopLossUnit?: RiskUnit;
  takeProfitUnit?: RiskUnit;
  trailingUnit?: RiskUnit;
  atrPeriod?: number; // default 14
}

export type MarketType = 'spot' | 'perp';

export interface MarketSettings {
  type: MarketType;
  leverage: number; // 1 for spot; 1..125 for perps
}

/** Optional entry-time filters (UTC). Crypto traders gate by session despite 24/7 markets. */
export interface StrategyFilters {
  hours?: [number, number]; // inclusive start, exclusive end (0..24); wraps if start>end
  daysOfWeek?: number[]; // 0=Sun..6=Sat; empty/undefined = all days
}

export interface SizingSettings {
  mode: SizingMode;
  value: number; // % of equity, $ amount, units, or % risked per trade
}

export type TradeDirection = 'long' | 'short' | 'both';

export interface Strategy {
  id?: number;
  name: string;
  description: string;
  createdAt: number;
  updatedAt: number;
  direction: TradeDirection;
  parameters: StrategyParameter[];
  entryLong: ConditionGroup;
  exitLong: ConditionGroup;
  entryShort: ConditionGroup;
  exitShort: ConditionGroup;
  risk: RiskSettings;
  sizing: SizingSettings;
  isTemplate?: boolean;
  market?: MarketSettings; // defaults to spot / 1x
  filters?: StrategyFilters;
  entryOrder?: OrderConfig; // how entries are filled (default market)
  graph?: StrategyGraph; // Phase 6 node-graph representation (compiled to signals)
  references?: AssetReference[]; // Phase 7 multi-asset condition sources
}

export interface AssetReference {
  alias: string; // e.g. "BTC" — referenced inside conditions
  datasetId: number;
}

// ---------- Strategy graph (Phase 6 node-based builder) ----------

export type GraphNodeKind = 'source' | 'indicator' | 'compare' | 'logic' | 'filter' | 'action';

export interface GraphNode {
  id: string;
  kind: GraphNodeKind;
  x: number;
  y: number;
  // kind-specific config:
  source?: { kind: 'price' | 'const' | 'param' | 'event'; field?: PriceField; value?: number; paramKey?: string; symbolRef?: string; eventType?: EventType; withinBars?: number; offset?: number };
  indicator?: IndicatorSpec & { symbolRef?: string; offset?: number };
  compare?: { operator: ComparisonOp; rightConst?: number };
  logic?: { op: 'AND' | 'OR' | 'NOT' | 'NOF'; n?: number };
  filter?: { hours?: [number, number]; daysOfWeek?: number[]; eventType?: EventType; withinBars?: number };
  action?: { action: 'enter_long' | 'exit_long' | 'enter_short' | 'exit_short'; order?: OrderConfig };
}

export interface GraphEdge {
  id: string;
  from: string; // node id
  to: string; // node id
  toPort?: string; // 'left' | 'right' | 'in' | index
}

export interface StrategyGraph {
  nodes: GraphNode[];
  edges: GraphEdge[];
}

// ---------- Order types (Phase 8) ----------

export type OrderKind =
  | 'market' | 'limit' | 'stop' | 'stop_limit' | 'trailing'
  | 'twap' | 'vwap' | 'iceberg' | 'post_only' | 'oco' | 'bracket';

export interface OrderConfig {
  kind: OrderKind;
  offsetPct?: number; // limit/stop offset from signal price
  sliceBars?: number; // TWAP/VWAP/iceberg horizon
  reduceOnly?: boolean;
  postOnly?: boolean;
}

// ---------- Backtest ----------

export interface BacktestSettings {
  initialCapital: number;
  commissionPct: number; // per side, % of trade value (spot / legacy)
  slippagePct: number; // per side, % of price
  fillMode: 'next_open' | 'close'; // signal fill timing
  fundingRatePct8h?: number; // perp funding cost per 8h, % of notional (default 0.01)
  makerFeePct?: number; // Phase 8 — defaults to commissionPct
  takerFeePct?: number; // Phase 8 — defaults to commissionPct
}

export type ExitReason = 'signal' | 'stop_loss' | 'take_profit' | 'trailing_stop' | 'max_bars' | 'liquidation' | 'end_of_data';

export interface Trade {
  id: number;
  direction: 'long' | 'short';
  entryTime: number;
  entryPrice: number;
  exitTime: number;
  exitPrice: number;
  units: number;
  pnl: number; // net of costs and funding
  pnlPct: number; // return on position value
  costs: number; // commission + fees
  funding: number; // cumulative funding paid (perp); negative = received
  bars: number;
  exitReason: ExitReason;
  equityAfter: number;
  runup: number; // max favorable excursion, %
  drawdown: number; // max adverse excursion, %
  orderType?: OrderKind;
}

export interface EquityPoint {
  time: number;
  equity: number;
  drawdownPct: number; // 0..negative
}

export interface MonthlyReturn {
  year: number;
  month: number; // 0-11
  returnPct: number;
}

export interface Metrics {
  netProfit: number;
  netProfitPct: number;
  cagr: number;
  totalTrades: number;
  winningTrades: number;
  losingTrades: number;
  winRate: number;
  profitFactor: number;
  expectancy: number; // avg $ per trade
  avgWin: number;
  avgLoss: number;
  payoffRatio: number;
  maxDrawdownPct: number;
  maxDrawdownValue: number;
  sharpe: number;
  sortino: number;
  calmar: number;
  avgBarsInTrade: number;
  maxConsecWins: number;
  maxConsecLosses: number;
  exposurePct: number; // % of bars in market
  grossProfit: number;
  grossLoss: number;
  totalCosts: number;
  totalFunding: number;
  liquidations: number;
  hodlReturnPct: number;
  alphaVsHodl: number;
  ulcerIndex: number;
  maxDrawdownDurationDays: number;
  annualVolatilityPct: number;
  bestTradePct: number;
  worstTradePct: number;
  longTrades: number;
  shortTrades: number;
  longNetProfit: number;
  shortNetProfit: number;
}

export interface BacktestResult {
  id?: number;
  name: string;
  strategyId: number | null;
  strategyName: string;
  strategySnapshot: Strategy; // frozen copy at run time
  datasetId: number;
  datasetName: string;
  settings: BacktestSettings;
  createdAt: number;
  metrics: Metrics;
  trades: Trade[];
  equity: EquityPoint[]; // downsampled for storage if huge
  monthly: MonthlyReturn[];
}

// ---------- Events ----------

export type EventType = 'FOMC' | 'CPI' | 'FED_SPEECH' | 'ETF' | 'HALVING' | 'FUNDING_SPIKE' | 'LIQUIDATION_CASCADE' | 'VOLUME_SPIKE' | 'CUSTOM';

export interface MarketEvent {
  id?: number;
  time: number; // unix ms
  type: EventType;
  label: string;
  source: 'calendar' | 'csv' | 'computed';
}

// ---------- Optimization ----------

export interface OptimizationRun {
  paramValues: Record<string, number>;
  metrics: Metrics;
}

export interface OptimizationResult {
  id?: number;
  strategyId: number;
  strategyName: string;
  datasetId: number;
  datasetName: string;
  createdAt: number;
  objective: keyof Metrics;
  paramKeys: string[];
  runs: OptimizationRun[];
}
