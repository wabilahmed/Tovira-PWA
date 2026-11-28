import type { PlanPriceCheck } from '../../ports/billing.js';

const money = (currency: string, minor: number): string => `${currency.toUpperCase()} ${(minor / 100).toFixed(2)}`;
const every = (interval: string | null, count: number | null): string =>
  interval === null ? 'not recurring' : count === 1 || count === null ? `every ${interval}` : `every ${count} ${interval}s`;

/**
 * [P92 · owner, Prompt 89] One line at boot with what Stripe holds for each plan's price: amount, currency, interval,
 * live or test mode, and whether it is the price the screens show. The same facts as the ops health view. Only the
 * last four characters of a price id are written.
 */
export function planPriceLogLine(checks: readonly PlanPriceCheck[]): string {
  const parts = checks.map((c) => {
    const id = `…${c.priceId.slice(-4)}`;
    const held = c.currency === null || c.unitAmount === null
      ? `could not be read (${id})`
      : `${money(c.currency, c.unitAmount)} ${every(c.interval, c.intervalCount)} (${c.livemode === null ? 'mode unknown' : c.livemode ? 'live' : 'test'}, ${id})`;
    const verdict = c.ok ? 'ok' : `WRONG, must be ${money(c.expectedCurrency, c.expectedUnitAmount)} every ${c.expected}`;
    return `${c.plan} = ${held} ${verdict}`;
  });
  return `[billing] plan prices: ${parts.join(' | ')}`;
}
