// Black-Scholes option pricing + analytic Greeks. Crypto option-chain history isn't
// freely available locally, so options are priced synthetically from the underlying
// and a volatility input (realized vol × a multiplier, or an imported IV series).
// This models structure & vol-regime behaviour, not exact market microstructure.

export type OptionType = 'call' | 'put';

export interface Greeks {
  price: number;
  delta: number;
  gamma: number;
  theta: number; // per day
  vega: number; // per 1 vol point (0.01)
  rho: number;
}

function normCdf(x: number): number {
  // Abramowitz-Stegun approximation
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const d = 0.3989422804014327 * Math.exp(-x * x / 2);
  const p = d * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return x >= 0 ? 1 - p : p;
}

function normPdf(x: number): number {
  return 0.3989422804014327 * Math.exp(-x * x / 2);
}

/**
 * Black-Scholes price & Greeks. S=spot, K=strike, T=years to expiry, r=risk-free,
 * sigma=annualized vol. At/near expiry falls back to intrinsic value.
 */
export function bsGreeks(type: OptionType, S: number, K: number, T: number, r: number, sigma: number): Greeks {
  if (T <= 1e-6 || sigma <= 1e-6) {
    const intrinsic = type === 'call' ? Math.max(0, S - K) : Math.max(0, K - S);
    const delta = type === 'call' ? (S > K ? 1 : 0) : (S < K ? -1 : 0);
    return { price: intrinsic, delta, gamma: 0, theta: 0, vega: 0, rho: 0 };
  }
  const sqrtT = Math.sqrt(T);
  const d1 = (Math.log(S / K) + (r + (sigma * sigma) / 2) * T) / (sigma * sqrtT);
  const d2 = d1 - sigma * sqrtT;
  const Nd1 = normCdf(d1);
  const Nd2 = normCdf(d2);
  const nd1 = normPdf(d1);
  const disc = Math.exp(-r * T);
  let price: number; let delta: number; let rho: number;
  if (type === 'call') {
    price = S * Nd1 - K * disc * Nd2;
    delta = Nd1;
    rho = (K * T * disc * Nd2) / 100;
  } else {
    price = K * disc * normCdf(-d2) - S * normCdf(-d1);
    delta = Nd1 - 1;
    rho = (-K * T * disc * normCdf(-d2)) / 100;
  }
  const gamma = nd1 / (S * sigma * sqrtT);
  const vega = (S * nd1 * sqrtT) / 100; // per 1 vol point
  const thetaAnnual = type === 'call'
    ? -(S * nd1 * sigma) / (2 * sqrtT) - r * K * disc * Nd2
    : -(S * nd1 * sigma) / (2 * sqrtT) + r * K * disc * normCdf(-d2);
  const theta = thetaAnnual / 365;
  return { price, delta, gamma, theta, vega, rho };
}

export function bsPrice(type: OptionType, S: number, K: number, T: number, r: number, sigma: number): number {
  return bsGreeks(type, S, K, T, r, sigma).price;
}

// ---------- Multi-leg structures ----------

export interface LegSpec {
  type: OptionType;
  side: 'long' | 'short';
  strikePct: number; // strike = spot × (1 + strikePct/100) at entry; 0 = ATM
  qty: number; // contracts per unit size
}

export interface OptionStructure {
  key: string;
  name: string;
  description: string;
  legs: LegSpec[];
  defaultDTE: number;
}

export interface OpenLeg extends LegSpec {
  strike: number;
  entryPrice: number;
}

export interface PayoffPoint { S: number; expiry: number; mark: number }

/** Net cost basis (debit positive / credit negative) of a set of legs at given prices. */
export function netCost(legs: { side: 'long' | 'short'; qty: number; price: number }[]): number {
  return legs.reduce((s, l) => s + (l.side === 'long' ? 1 : -1) * l.qty * l.price, 0);
}

/** Value of a set of legs at a given underlying price at expiry (intrinsic only). */
export function expiryValue(legs: OpenLeg[], S: number): number {
  return legs.reduce((sum, l) => {
    const intrinsic = l.type === 'call' ? Math.max(0, S - l.strike) : Math.max(0, l.strike - S);
    return sum + (l.side === 'long' ? 1 : -1) * l.qty * intrinsic;
  }, 0);
}

/** Max loss (per unit size) of the structure held to expiry, sampled across a price grid. */
export function maxLossAtExpiry(legs: OpenLeg[], spot: number): number {
  const entry = netCost(legs.map((l) => ({ side: l.side, qty: l.qty, price: l.entryPrice })));
  let worst = Infinity;
  for (let m = 0.2; m <= 2.0; m += 0.02) {
    const S = spot * m;
    const pnl = expiryValue(legs, S) - entry;
    if (pnl < worst) worst = pnl;
  }
  // include far tails
  for (const S of [0.01, spot * 3, spot * 5]) {
    const pnl = expiryValue(legs, S) - entry;
    if (pnl < worst) worst = pnl;
  }
  return Math.abs(Math.min(0, worst));
}

/** Build the payoff diagram: P&L at expiry and current mark across a price range. */
export function payoffCurve(legs: OpenLeg[], spot: number, T: number, r: number, sigma: number, points = 80): PayoffPoint[] {
  const entry = netCost(legs.map((l) => ({ side: l.side, qty: l.qty, price: l.entryPrice })));
  const lo = spot * 0.6;
  const hi = spot * 1.4;
  const out: PayoffPoint[] = [];
  for (let i = 0; i <= points; i++) {
    const S = lo + ((hi - lo) * i) / points;
    const expiry = expiryValue(legs, S) - entry;
    const markVal = legs.reduce((sum, l) => sum + (l.side === 'long' ? 1 : -1) * l.qty * bsPrice(l.type, S, l.strike, T, r, sigma), 0) - entry;
    out.push({ S, expiry, mark: markVal });
  }
  return out;
}

export function aggregateGreeks(legs: OpenLeg[], S: number, T: number, r: number, sigma: number): Greeks {
  return legs.reduce<Greeks>((acc, l) => {
    const g = bsGreeks(l.type, S, l.strike, T, r, sigma);
    const sign = l.side === 'long' ? 1 : -1;
    return {
      price: acc.price + sign * l.qty * g.price,
      delta: acc.delta + sign * l.qty * g.delta,
      gamma: acc.gamma + sign * l.qty * g.gamma,
      theta: acc.theta + sign * l.qty * g.theta,
      vega: acc.vega + sign * l.qty * g.vega,
      rho: acc.rho + sign * l.qty * g.rho,
    };
  }, { price: 0, delta: 0, gamma: 0, theta: 0, vega: 0, rho: 0 });
}
