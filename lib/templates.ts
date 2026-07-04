import type { Condition, ConditionGroup, IndicatorName, NumberOrParam, Operand, PriceField, Strategy } from './types';
import { blankStrategy, uid } from './strategy';

function ind(name: IndicatorName, params: NumberOrParam[], source: PriceField = 'close', offset = 0): Operand {
  return { type: 'indicator', indicator: { name, source, params }, offset };
}

function price(field: Operand['field'] = 'close', offset = 0): Operand {
  return { type: 'price', field, offset };
}

function val(value: number): Operand {
  return { type: 'value', value };
}

function cond(left: Operand, operator: Condition['operator'], right: Operand): Condition {
  return { kind: 'condition', id: uid(), left, operator, right };
}

function group(logic: 'AND' | 'OR', children: (Condition | ConditionGroup)[]): ConditionGroup {
  return { kind: 'group', id: uid(), logic, children };
}

export function builtinTemplates(): Strategy[] {
  const now = Date.now();

  const maCross: Strategy = {
    ...blankStrategy('MA Crossover (trend following)'),
    description: 'Buys when the fast moving average crosses above the slow one; exits on the reverse cross. The classic trend-following starting point.',
    createdAt: now, updatedAt: now,
    direction: 'long',
    parameters: [
      { key: 'fast', label: 'Fast MA period', value: 20, min: 5, max: 60, step: 5, optimize: true },
      { key: 'slow', label: 'Slow MA period', value: 50, min: 30, max: 200, step: 10, optimize: true },
    ],
    entryLong: group('AND', [cond(ind('EMA', ['$fast']), 'crosses_above', ind('EMA', ['$slow']))]),
    exitLong: group('AND', [cond(ind('EMA', ['$fast']), 'crosses_below', ind('EMA', ['$slow']))]),
    risk: { stopLossPct: null, takeProfitPct: null, trailingStopPct: null, maxBarsInTrade: null },
    sizing: { mode: 'pct_equity', value: 100 },
    isTemplate: true,
  };

  const rsiRevert: Strategy = {
    ...blankStrategy('RSI Mean Reversion'),
    description: 'Buys oversold dips (RSI below threshold) in an uptrend and exits when RSI normalizes. Includes a stop loss.',
    createdAt: now, updatedAt: now,
    direction: 'long',
    parameters: [
      { key: 'rsiLen', label: 'RSI period', value: 2, min: 2, max: 14, step: 1, optimize: true },
      { key: 'buyLevel', label: 'Buy below RSI', value: 15, min: 5, max: 40, step: 5, optimize: true },
      { key: 'sellLevel', label: 'Exit above RSI', value: 70, min: 50, max: 90, step: 5, optimize: false },
      { key: 'trendMa', label: 'Trend filter MA', value: 200, min: 100, max: 250, step: 50, optimize: false },
    ],
    entryLong: group('AND', [
      cond(ind('RSI', ['$rsiLen']), 'less_than', { type: 'param', paramKey: 'buyLevel' }),
      cond(price('close'), 'greater_than', ind('SMA', ['$trendMa'])),
    ]),
    exitLong: group('OR', [
      cond(ind('RSI', ['$rsiLen']), 'greater_than', { type: 'param', paramKey: 'sellLevel' }),
    ]),
    risk: { stopLossPct: 8, takeProfitPct: null, trailingStopPct: null, maxBarsInTrade: 20 },
    sizing: { mode: 'pct_equity', value: 100 },
    isTemplate: true,
  };

  const bbBreakout: Strategy = {
    ...blankStrategy('Bollinger Band Breakout'),
    description: 'Enters when price closes above the upper Bollinger band (volatility expansion), exits at the middle band or on a trailing stop.',
    createdAt: now, updatedAt: now,
    direction: 'long',
    parameters: [
      { key: 'bbLen', label: 'Band period', value: 20, min: 10, max: 50, step: 5, optimize: true },
      { key: 'bbMult', label: 'Band width (σ)', value: 2, min: 1, max: 3, step: 0.5, optimize: true },
    ],
    entryLong: group('AND', [cond(price('close'), 'crosses_above', ind('BB_UPPER', ['$bbLen', '$bbMult']))]),
    exitLong: group('AND', [cond(price('close'), 'crosses_below', ind('BB_MIDDLE', ['$bbLen', '$bbMult']))]),
    risk: { stopLossPct: null, takeProfitPct: null, trailingStopPct: 6, maxBarsInTrade: null },
    sizing: { mode: 'pct_equity', value: 100 },
    isTemplate: true,
  };

  const macdTrend: Strategy = {
    ...blankStrategy('MACD Trend + ADX filter'),
    description: 'MACD line crossing its signal line, filtered by ADX to only trade when a trend is present.',
    createdAt: now, updatedAt: now,
    direction: 'long',
    parameters: [
      { key: 'fast', label: 'MACD fast', value: 12, min: 8, max: 20, step: 2, optimize: true },
      { key: 'slow', label: 'MACD slow', value: 26, min: 20, max: 40, step: 2, optimize: true },
      { key: 'sig', label: 'MACD signal', value: 9, min: 5, max: 15, step: 2, optimize: false },
      { key: 'adxMin', label: 'Min ADX', value: 20, min: 10, max: 40, step: 5, optimize: true },
    ],
    entryLong: group('AND', [
      cond(ind('MACD', ['$fast', '$slow', '$sig']), 'crosses_above', ind('MACD_SIGNAL', ['$fast', '$slow', '$sig'])),
      cond(ind('ADX', [14]), 'greater_than', { type: 'param', paramKey: 'adxMin' }),
    ]),
    exitLong: group('AND', [
      cond(ind('MACD', ['$fast', '$slow', '$sig']), 'crosses_below', ind('MACD_SIGNAL', ['$fast', '$slow', '$sig'])),
    ]),
    risk: { stopLossPct: 10, takeProfitPct: null, trailingStopPct: null, maxBarsInTrade: null },
    sizing: { mode: 'pct_equity', value: 100 },
    isTemplate: true,
  };

  const donchian: Strategy = {
    ...blankStrategy('Donchian Channel Breakout'),
    description: 'The turtle-style system: buy a new N-bar high, exit on an M-bar low. Trades both directions.',
    createdAt: now, updatedAt: now,
    direction: 'both',
    parameters: [
      { key: 'entryLen', label: 'Entry channel', value: 55, min: 20, max: 100, step: 5, optimize: true },
      { key: 'exitLen', label: 'Exit channel', value: 20, min: 10, max: 50, step: 5, optimize: true },
    ],
    entryLong: group('AND', [cond(price('close'), 'greater_than', ind('HIGHEST', ['$entryLen'], 'high', 1))]),
    exitLong: group('AND', [cond(price('close'), 'less_than', ind('LOWEST', ['$exitLen'], 'low', 1))]),
    entryShort: group('AND', [cond(price('close'), 'less_than', ind('LOWEST', ['$entryLen'], 'low', 1))]),
    exitShort: group('AND', [cond(price('close'), 'greater_than', ind('HIGHEST', ['$exitLen'], 'high', 1))]),
    risk: { stopLossPct: 10, takeProfitPct: null, trailingStopPct: null, maxBarsInTrade: null },
    sizing: { mode: 'risk_pct', value: 2 },
    isTemplate: true,
  };

  const momentum: Strategy = {
    ...blankStrategy('Momentum Rotation'),
    description: 'Holds the asset while medium-term momentum (rate of change) is positive and price is above its 100-bar average.',
    createdAt: now, updatedAt: now,
    direction: 'long',
    parameters: [
      { key: 'rocLen', label: 'Momentum lookback', value: 60, min: 20, max: 120, step: 10, optimize: true },
      { key: 'maLen', label: 'Trend MA', value: 100, min: 50, max: 200, step: 25, optimize: false },
    ],
    entryLong: group('AND', [
      cond(ind('ROC', ['$rocLen']), 'greater_than', val(0)),
      cond(price('close'), 'greater_than', ind('SMA', ['$maLen'])),
    ]),
    exitLong: group('OR', [
      cond(ind('ROC', ['$rocLen']), 'less_than', val(0)),
      cond(price('close'), 'crosses_below', ind('SMA', ['$maLen'])),
    ]),
    risk: { stopLossPct: null, takeProfitPct: null, trailingStopPct: 12, maxBarsInTrade: null },
    sizing: { mode: 'pct_equity', value: 100 },
    isTemplate: true,
  };

  const superTrendPerp: Strategy = {
    ...blankStrategy('SuperTrend + Volume (perp 3x)'),
    description: 'Crypto perpetual futures: go long when price flips above the SuperTrend line on above-average volume, exit when it flips below. 3x leverage with ATR-based stops.',
    createdAt: now, updatedAt: now,
    direction: 'long',
    parameters: [
      { key: 'stPeriod', label: 'SuperTrend ATR period', value: 10, min: 5, max: 20, step: 1, optimize: true },
      { key: 'stMult', label: 'SuperTrend multiplier', value: 3, min: 1, max: 5, step: 0.5, optimize: true },
      { key: 'volLen', label: 'Volume average', value: 20, min: 10, max: 50, step: 5, optimize: false },
    ],
    entryLong: group('AND', [
      cond(price('close'), 'crosses_above', ind('SUPERTREND', ['$stPeriod', '$stMult'])),
      cond(price('volume'), 'greater_than', ind('VOL_SMA', ['$volLen'], 'volume')),
    ]),
    exitLong: group('AND', [cond(price('close'), 'crosses_below', ind('SUPERTREND', ['$stPeriod', '$stMult']))]),
    risk: { stopLossPct: 2, takeProfitPct: null, trailingStopPct: null, maxBarsInTrade: null, stopLossUnit: 'atr', takeProfitUnit: 'pct', trailingUnit: 'pct', atrPeriod: 14 },
    sizing: { mode: 'pct_equity', value: 100 },
    market: { type: 'perp', leverage: 3 },
    isTemplate: true,
  };

  const ivCondor: Strategy = {
    ...blankStrategy('High-IV Fade (Keltner + IV Rank)'),
    description: 'Mean-reversion for choppy crypto: fade extensions beyond the Keltner channel when implied-volatility rank is elevated, targeting a return to the middle band.',
    createdAt: now, updatedAt: now,
    direction: 'long',
    parameters: [
      { key: 'kcLen', label: 'Keltner period', value: 20, min: 10, max: 40, step: 5, optimize: true },
      { key: 'kcMult', label: 'Keltner mult', value: 2, min: 1.5, max: 3, step: 0.5, optimize: true },
      { key: 'ivMin', label: 'Min IV rank', value: 50, min: 30, max: 80, step: 10, optimize: true },
    ],
    entryLong: group('AND', [
      cond(price('close'), 'less_than', ind('KELTNER_LOWER', ['$kcLen', '$kcMult'])),
      cond(ind('IV_RANK', [20]), 'greater_than', { type: 'param', paramKey: 'ivMin' }),
    ]),
    exitLong: group('OR', [
      cond(price('close'), 'greater_than', ind('EMA', ['$kcLen'])),
    ]),
    risk: { stopLossPct: 3, takeProfitPct: 5, trailingStopPct: null, maxBarsInTrade: 30, stopLossUnit: 'atr', takeProfitUnit: 'atr', trailingUnit: 'pct', atrPeriod: 14 },
    sizing: { mode: 'pct_equity', value: 100 },
    market: { type: 'spot', leverage: 1 },
    isTemplate: true,
  };

  return [maCross, rsiRevert, bbBreakout, macdTrend, donchian, momentum, superTrendPerp, ivCondor];
}
