import type { IndicatorName } from '@/lib/types';

export interface IndicatorDef {
  name: IndicatorName;
  label: string;
  params: { name: string; default: number }[];
  usesSource: boolean; // false for OHLCV-native indicators (ATR, ADX…)
  group: string;
}

export const INDICATOR_DEFS: IndicatorDef[] = [
  { name: 'SMA', label: 'Simple Moving Average', params: [{ name: 'Period', default: 20 }], usesSource: true, group: 'Trend' },
  { name: 'EMA', label: 'Exponential Moving Average', params: [{ name: 'Period', default: 20 }], usesSource: true, group: 'Trend' },
  { name: 'WMA', label: 'Weighted Moving Average', params: [{ name: 'Period', default: 20 }], usesSource: true, group: 'Trend' },
  { name: 'MACD', label: 'MACD Line', params: [{ name: 'Fast', default: 12 }, { name: 'Slow', default: 26 }, { name: 'Signal', default: 9 }], usesSource: true, group: 'Trend' },
  { name: 'MACD_SIGNAL', label: 'MACD Signal Line', params: [{ name: 'Fast', default: 12 }, { name: 'Slow', default: 26 }, { name: 'Signal', default: 9 }], usesSource: true, group: 'Trend' },
  { name: 'MACD_HIST', label: 'MACD Histogram', params: [{ name: 'Fast', default: 12 }, { name: 'Slow', default: 26 }, { name: 'Signal', default: 9 }], usesSource: true, group: 'Trend' },
  { name: 'ADX', label: 'ADX (trend strength)', params: [{ name: 'Period', default: 14 }], usesSource: false, group: 'Trend' },
  { name: 'RSI', label: 'RSI', params: [{ name: 'Period', default: 14 }], usesSource: true, group: 'Momentum' },
  { name: 'STOCH_K', label: 'Stochastic %K', params: [{ name: '%K period', default: 14 }, { name: '%D period', default: 3 }], usesSource: false, group: 'Momentum' },
  { name: 'STOCH_D', label: 'Stochastic %D', params: [{ name: '%K period', default: 14 }, { name: '%D period', default: 3 }], usesSource: false, group: 'Momentum' },
  { name: 'ROC', label: 'Rate of Change %', params: [{ name: 'Period', default: 10 }], usesSource: true, group: 'Momentum' },
  { name: 'MOMENTUM', label: 'Momentum (price diff)', params: [{ name: 'Period', default: 10 }], usesSource: true, group: 'Momentum' },
  { name: 'CCI', label: 'CCI', params: [{ name: 'Period', default: 20 }], usesSource: false, group: 'Momentum' },
  { name: 'BB_UPPER', label: 'Bollinger Upper Band', params: [{ name: 'Period', default: 20 }, { name: 'Std devs', default: 2 }], usesSource: true, group: 'Volatility' },
  { name: 'BB_MIDDLE', label: 'Bollinger Middle Band', params: [{ name: 'Period', default: 20 }, { name: 'Std devs', default: 2 }], usesSource: true, group: 'Volatility' },
  { name: 'BB_LOWER', label: 'Bollinger Lower Band', params: [{ name: 'Period', default: 20 }, { name: 'Std devs', default: 2 }], usesSource: true, group: 'Volatility' },
  { name: 'ATR', label: 'ATR (average true range)', params: [{ name: 'Period', default: 14 }], usesSource: false, group: 'Volatility' },
  { name: 'STDDEV', label: 'Standard Deviation', params: [{ name: 'Period', default: 20 }], usesSource: true, group: 'Volatility' },
  { name: 'HIGHEST', label: 'Highest value (channel)', params: [{ name: 'Period', default: 20 }], usesSource: true, group: 'Channels' },
  { name: 'LOWEST', label: 'Lowest value (channel)', params: [{ name: 'Period', default: 20 }], usesSource: true, group: 'Channels' },
  { name: 'OBV', label: 'On-Balance Volume', params: [], usesSource: false, group: 'Volume' },
  { name: 'VWAP', label: 'Rolling VWAP', params: [{ name: 'Period', default: 20 }], usesSource: false, group: 'Volume' },
  { name: 'VOL_SMA', label: 'Volume Moving Average', params: [{ name: 'Period', default: 20 }], usesSource: false, group: 'Volume' },
  // Crypto pack
  { name: 'SUPERTREND', label: 'SuperTrend', params: [{ name: 'ATR period', default: 10 }, { name: 'Multiplier', default: 3 }], usesSource: false, group: 'Crypto' },
  { name: 'KELTNER_UPPER', label: 'Keltner Upper', params: [{ name: 'Period', default: 20 }, { name: 'ATR mult', default: 2 }], usesSource: false, group: 'Crypto' },
  { name: 'KELTNER_LOWER', label: 'Keltner Lower', params: [{ name: 'Period', default: 20 }, { name: 'ATR mult', default: 2 }], usesSource: false, group: 'Crypto' },
  { name: 'HMA', label: 'Hull Moving Average', params: [{ name: 'Period', default: 20 }], usesSource: true, group: 'Crypto' },
  { name: 'ICHIMOKU_TENKAN', label: 'Ichimoku Tenkan', params: [{ name: 'Period', default: 9 }], usesSource: false, group: 'Crypto' },
  { name: 'ICHIMOKU_KIJUN', label: 'Ichimoku Kijun', params: [{ name: 'Period', default: 26 }], usesSource: false, group: 'Crypto' },
  { name: 'CHOP', label: 'Choppiness Index', params: [{ name: 'Period', default: 14 }], usesSource: false, group: 'Crypto' },
  { name: 'ATR_PCT', label: 'ATR % of price', params: [{ name: 'Period', default: 14 }], usesSource: false, group: 'Crypto' },
  // Options / volatility
  { name: 'IV', label: 'Implied Volatility (synthetic)', params: [{ name: 'Period', default: 20 }], usesSource: false, group: 'Volatility' },
  { name: 'IV_RANK', label: 'IV Rank', params: [{ name: 'Period', default: 20 }], usesSource: false, group: 'Volatility' },
  { name: 'IV_PCTL', label: 'IV Percentile', params: [{ name: 'Period', default: 20 }], usesSource: false, group: 'Volatility' },
];

export function indicatorDef(name: IndicatorName): IndicatorDef {
  return INDICATOR_DEFS.find((d) => d.name === name) ?? INDICATOR_DEFS[0];
}

export const PRICE_FIELDS = [
  { value: 'close', label: 'Close' },
  { value: 'open', label: 'Open' },
  { value: 'high', label: 'High' },
  { value: 'low', label: 'Low' },
  { value: 'volume', label: 'Volume' },
  { value: 'hl2', label: '(H+L)/2' },
  { value: 'hlc3', label: '(H+L+C)/3' },
  { value: 'ohlc4', label: '(O+H+L+C)/4' },
] as const;
