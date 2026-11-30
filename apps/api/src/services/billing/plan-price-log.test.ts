import { describe, it, expect } from 'vitest';
import { planPriceLogLine } from './plan-price-log.js';
import type { PlanPriceCheck } from '../../ports/billing.js';

// [P92 · owner, Prompt 89] The same facts as the ops health view, written once at boot so a deploy shows them in the log.
// [P96 · owner, Prompt 91, 30 Nov] "Extend the health check to all four: amount, currency, interval and mode." The pins
// moved from the two USD 69 / USD 690 prices to the four prices of "choose your messages".
const check = (over: Partial<PlanPriceCheck>): PlanPriceCheck => ({
  plan: 'monthly', part: 'base', setting: 'STRIPE_MONTHLY_BASE_PRICE_ID', priceId: 'price_1AbCdEfGhWXYZ', expected: 'month', interval: 'month', intervalCount: 1, currency: 'usd', unitAmount: 1900,
  expectedCurrency: 'usd', expectedUnitAmount: 1900, livemode: true, usageType: 'licensed', ok: true, ...over,
});

describe('[P96] the boot line for the four plan prices', () => {
  it('all four ok: amount, currency, interval and mode, with only the end of each price id', () => {
    const line = planPriceLogLine([
      check({}),
      check({ part: 'unit', priceId: 'price_1AbCdEfGhUNIT', unitAmount: 30, expectedUnitAmount: 30 }),
      check({ plan: 'annual', priceId: 'price_1AbCdEfGhQRST', expected: 'year', interval: 'year', unitAmount: 19000, expectedUnitAmount: 19000 }),
      check({ plan: 'annual', part: 'unit', priceId: 'price_1AbCdEfGhYUNI', expected: 'year', interval: 'year', unitAmount: 300, expectedUnitAmount: 300 }),
    ]);
    expect(line).toBe('[billing] plan prices: monthly base = USD 19.00 every month (live, …WXYZ) ok | monthly unit = USD 0.30 every month (live, …UNIT) ok | annual base = USD 190.00 every year (live, …QRST) ok | annual unit = USD 3.00 every year (live, …YUNI) ok');
  });
  it('NEGATIVE: a wrong price says what it must be', () => {
    const line = planPriceLogLine([check({ currency: 'aed', unitAmount: 29900, livemode: false, ok: false })]);
    expect(line).toBe('[billing] plan prices: monthly base = AED 299.00 every month (test, …WXYZ) WRONG, must be USD 19.00 every month');
  });
  it('NEGATIVE: every 3 months, a price that could not be read, and one that is not set', () => {
    expect(planPriceLogLine([check({ intervalCount: 3, ok: false })])).toContain('USD 19.00 every 3 months (live, …WXYZ) WRONG, must be USD 19.00 every month');
    expect(planPriceLogLine([check({ interval: null, intervalCount: null, currency: null, unitAmount: null, livemode: null, ok: false, error: 'lookup_failed' })]))
      .toBe('[billing] plan prices: monthly base = could not be read (…WXYZ) WRONG, must be USD 19.00 every month');
    expect(planPriceLogLine([check({ priceId: '', interval: null, intervalCount: null, currency: null, unitAmount: null, livemode: null, ok: false, error: 'missing' })]))
      .toBe('[billing] plan prices: monthly base = NOT SET (STRIPE_MONTHLY_BASE_PRICE_ID)');
  });
});
