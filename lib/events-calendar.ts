// Bundled historical event calendar — well-known crypto & macro dates shipped with
// the app so event-conditioned strategies work offline. Extend with CSV import for
// exact FOMC/CPI schedules. Dates are UTC midnight of the event day.

import type { EventType, MarketEvent } from './types';

function d(iso: string): number {
  return Date.parse(`${iso}T00:00:00Z`);
}

interface Seed { date: string; type: EventType; label: string }

const SEEDS: Seed[] = [
  // Bitcoin halvings
  { date: '2012-11-28', type: 'HALVING', label: 'Bitcoin halving #1' },
  { date: '2016-07-09', type: 'HALVING', label: 'Bitcoin halving #2' },
  { date: '2020-05-11', type: 'HALVING', label: 'Bitcoin halving #3' },
  { date: '2024-04-20', type: 'HALVING', label: 'Bitcoin halving #4' },
  // ETF & regulatory
  { date: '2021-10-19', type: 'ETF', label: 'First US BTC futures ETF (BITO)' },
  { date: '2024-01-10', type: 'ETF', label: 'US spot Bitcoin ETFs approved' },
  { date: '2024-05-23', type: 'ETF', label: 'US spot Ether ETFs approved' },
  // Major market shocks (useful as regime markers)
  { date: '2020-03-12', type: 'CUSTOM', label: 'COVID crash ("Black Thursday")' },
  { date: '2021-05-19', type: 'CUSTOM', label: 'May 2021 crypto crash' },
  { date: '2022-05-09', type: 'CUSTOM', label: 'Terra/LUNA collapse' },
  { date: '2022-11-08', type: 'CUSTOM', label: 'FTX collapse begins' },
  { date: '2023-03-10', type: 'CUSTOM', label: 'SVB / USDC depeg weekend' },
  // A representative set of FOMC decision days (extend via CSV import for full history)
  ...['2022-01-26', '2022-03-16', '2022-05-04', '2022-06-15', '2022-07-27', '2022-09-21', '2022-11-02', '2022-12-14',
      '2023-02-01', '2023-03-22', '2023-05-03', '2023-06-14', '2023-07-26', '2023-09-20', '2023-11-01', '2023-12-13',
      '2024-01-31', '2024-03-20', '2024-05-01', '2024-06-12', '2024-07-31', '2024-09-18', '2024-11-07', '2024-12-18',
      '2025-01-29', '2025-03-19', '2025-05-07', '2025-06-18', '2025-07-30', '2025-09-17', '2025-11-05', '2025-12-17',
      '2026-01-28', '2026-03-18', '2026-05-06', '2026-06-17']
    .map((date): Seed => ({ date, type: 'FOMC', label: 'FOMC rate decision' })),
];

export function bundledCalendar(): MarketEvent[] {
  return SEEDS.map((s) => ({ time: d(s.date), type: s.type, label: s.label, source: 'calendar' as const }));
}

export const EVENT_TYPE_LABELS: Record<EventType, string> = {
  FOMC: 'FOMC rate decision',
  CPI: 'CPI release',
  FED_SPEECH: 'Fed speech',
  ETF: 'ETF / regulatory',
  HALVING: 'Bitcoin halving',
  FUNDING_SPIKE: 'Funding-rate spike',
  LIQUIDATION_CASCADE: 'Liquidation cascade',
  VOLUME_SPIKE: 'Volume spike',
  CUSTOM: 'Custom / market shock',
};
