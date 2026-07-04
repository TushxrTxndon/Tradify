import type { OptionStructure } from './options';

// The 12 standard option structures as parameterized leg recipes. strikePct is the
// strike offset from spot at entry (0 = ATM). Width/wings are expressed in % moves.

export const OPTION_STRUCTURES: OptionStructure[] = [
  {
    key: 'long_call', name: 'Long Call', description: 'Bullish; unlimited upside, risk limited to premium.',
    defaultDTE: 30, legs: [{ type: 'call', side: 'long', strikePct: 0, qty: 1 }],
  },
  {
    key: 'long_put', name: 'Long Put', description: 'Bearish; profits as price falls, risk limited to premium.',
    defaultDTE: 30, legs: [{ type: 'put', side: 'long', strikePct: 0, qty: 1 }],
  },
  {
    key: 'bull_call_spread', name: 'Bull Call Spread', description: 'Bullish debit spread — buy ATM call, sell higher call. Capped risk & reward.',
    defaultDTE: 30, legs: [{ type: 'call', side: 'long', strikePct: 0, qty: 1 }, { type: 'call', side: 'short', strikePct: 10, qty: 1 }],
  },
  {
    key: 'bear_put_spread', name: 'Bear Put Spread', description: 'Bearish debit spread — buy ATM put, sell lower put.',
    defaultDTE: 30, legs: [{ type: 'put', side: 'long', strikePct: 0, qty: 1 }, { type: 'put', side: 'short', strikePct: -10, qty: 1 }],
  },
  {
    key: 'iron_condor', name: 'Iron Condor', description: 'Neutral credit — sell OTM put & call spreads. Profits in a range; short volatility.',
    defaultDTE: 30, legs: [
      { type: 'put', side: 'short', strikePct: -8, qty: 1 }, { type: 'put', side: 'long', strikePct: -15, qty: 1 },
      { type: 'call', side: 'short', strikePct: 8, qty: 1 }, { type: 'call', side: 'long', strikePct: 15, qty: 1 },
    ],
  },
  {
    key: 'iron_butterfly', name: 'Iron Butterfly', description: 'Neutral credit — short ATM straddle + protective wings. Peak profit at the money.',
    defaultDTE: 30, legs: [
      { type: 'put', side: 'short', strikePct: 0, qty: 1 }, { type: 'put', side: 'long', strikePct: -10, qty: 1 },
      { type: 'call', side: 'short', strikePct: 0, qty: 1 }, { type: 'call', side: 'long', strikePct: 10, qty: 1 },
    ],
  },
  {
    key: 'straddle', name: 'Long Straddle', description: 'Long volatility — buy ATM call & put. Profits on a big move either way.',
    defaultDTE: 30, legs: [{ type: 'call', side: 'long', strikePct: 0, qty: 1 }, { type: 'put', side: 'long', strikePct: 0, qty: 1 }],
  },
  {
    key: 'strangle', name: 'Long Strangle', description: 'Long volatility, cheaper than a straddle — buy OTM call & put.',
    defaultDTE: 30, legs: [{ type: 'call', side: 'long', strikePct: 7, qty: 1 }, { type: 'put', side: 'long', strikePct: -7, qty: 1 }],
  },
  {
    key: 'covered_call', name: 'Covered Call', description: 'Own the underlying, sell an OTM call for income (modeled as long stock + short call).',
    defaultDTE: 30, legs: [{ type: 'call', side: 'short', strikePct: 8, qty: 1 }],
  },
  {
    key: 'calendar_spread', name: 'Calendar Spread', description: 'Sell near-dated, buy longer-dated ATM (modeled as a short-vol ATM position).',
    defaultDTE: 45, legs: [{ type: 'call', side: 'long', strikePct: 0, qty: 1 }, { type: 'call', side: 'short', strikePct: 0, qty: 1 }],
  },
  {
    key: 'ratio_spread', name: 'Call Ratio Spread', description: 'Buy 1 ATM call, sell 2 higher calls — cheap/credit bullish with upside risk.',
    defaultDTE: 30, legs: [{ type: 'call', side: 'long', strikePct: 0, qty: 1 }, { type: 'call', side: 'short', strikePct: 10, qty: 2 }],
  },
  {
    key: 'broken_wing_butterfly', name: 'Broken-Wing Butterfly', description: 'Skewed butterfly removing one wing risk — directional, often a credit.',
    defaultDTE: 30, legs: [
      { type: 'call', side: 'long', strikePct: 0, qty: 1 }, { type: 'call', side: 'short', strikePct: 8, qty: 2 }, { type: 'call', side: 'long', strikePct: 20, qty: 1 },
    ],
  },
];

export function structureByKey(key: string): OptionStructure {
  return OPTION_STRUCTURES.find((s) => s.key === key) ?? OPTION_STRUCTURES[0];
}
