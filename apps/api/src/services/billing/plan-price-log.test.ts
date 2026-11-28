import { describe, it, expect } from 'vitest';
import { planPriceLogLine } from './plan-price-log.js';
import type { PlanPriceCheck } from '../../ports/billing.js';

// [P92 · owner, Prompt 89] "Both plans must be ok: monthly = USD 69.00 billed every month, yearly = USD 690.00 billed
// every year." The same facts as the ops health view, written once at boot so a deploy shows them in the service log.
const check = (over: Partial<PlanPriceCheck>): PlanPriceCheck => ({
  plan: 'monthly', priceId: 'price_1AbCdEfGhWXYZ', expected: 'month', interval: 'month', intervalCount: 1, currency: 'usd', unitAmount: 6900,
  expectedCurrency: 'usd', expectedUnitAmount: 6900, livemode: true, ok: true, ...over,
});

describe('[P92] the boot line for the plan prices', () => {
  it('both plans ok: amount, currency, interval and mode, with only the end of each price id', () => {
    const line = planPriceLogLine([check({}), check({ plan: 'annual', priceId: 'price_1AbCdEfGhQRST', expected: 'year', interval: 'year', unitAmount: 69000, expectedUnitAmount: 69000 })]);
    expect(line).toBe('[billing] plan prices: monthly = USD 69.00 every month (live, …WXYZ) ok | annual = USD 690.00 every year (live, …QRST) ok');
  });
  it('NEGATIVE: a wrong price says what it must be', () => {
    const line = planPriceLogLine([check({ currency: 'aed', unitAmount: 29900, livemode: false, ok: false })]);
    expect(line).toBe('[billing] plan prices: monthly = AED 299.00 every month (test, …WXYZ) WRONG, must be USD 69.00 every month');
  });
  it('NEGATIVE: every 3 months, and a price that could not be read', () => {
    expect(planPriceLogLine([check({ intervalCount: 3, ok: false })])).toContain('USD 69.00 every 3 months (live, …WXYZ) WRONG, must be USD 69.00 every month');
    expect(planPriceLogLine([check({ interval: null, intervalCount: null, currency: null, unitAmount: null, livemode: null, ok: false, error: 'lookup_failed' })]))
      .toBe('[billing] plan prices: monthly = could not be read (…WXYZ) WRONG, must be USD 69.00 every month');
  });
});
