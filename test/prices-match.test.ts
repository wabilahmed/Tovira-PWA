import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PLANS, PLAN_CURRENCY } from '../apps/web/src/billing/plans.js';
import { PLAN_PRICES, PRICE_CURRENCY, planPriceLabel, PACK_PRICES, packOptions, formatUsd, customPackPriceCents, CUSTOM_PACK_BANDS } from '../apps/api/src/services/billing/prices.js';
import { formatPrice, packPriceLabel, customPriceCents } from '../apps/web/src/usage/purchaseCopy.js';
import { StripeGatewayImpl, type StripeLike } from '../apps/api/src/adapters/billing/stripe-gateway.js';
import { CUSTOM_PACK } from '../apps/api/src/config.js';

/**
 * [P92 · owner, Prompt 89, 28 Nov] "Add a test that the plan and pack prices shown match what Stripe will charge, so the
 * page can never show one price while Stripe charges another."
 *
 * The chain, link by link:
 *  1. what the app's screens show for a plan (web plans.ts) is the API's price table (prices.ts);
 *  2. the checkout opens only on a Stripe price that IS that table's amount, currency and interval (else it is refused);
 *  3. the landing's pricing card says the same two prices;
 *  4. a pack's price on the purchase screen is the server's number, and the server charges that number inline.
 * (Link 4 is also tested through the real routes in apps/api/src/http/custom-pack.test.ts.)
 */
const root = process.cwd();
const landing = readFileSync(resolve(root, 'apps/web/index.html'), 'utf8');
const pricingCard = landing.slice(landing.indexOf('data-pricing'), landing.indexOf('</section>', landing.indexOf('data-pricing'))).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

function gateway(prices: Record<string, { unit_amount: number; currency: string; interval: string }>) {
  const created: Array<Record<string, unknown>> = [];
  const stripe = {
    checkout: { sessions: { create: async (p: Record<string, unknown>) => { created.push(p); return { url: 'https://checkout.stripe.com/x', id: 'cs_1' }; } } },
    customers: { create: async () => ({ id: 'cus_1' }), update: async () => ({ id: 'cus_1' }) },
    prices: { retrieve: async (id: string) => ({ recurring: { interval: prices[id]!.interval, interval_count: 1 }, unit_amount: prices[id]!.unit_amount, currency: prices[id]!.currency, livemode: true }) },
    webhooks: { constructEvent: () => ({}) },
  } as unknown as StripeLike;
  return { g: new StripeGatewayImpl({ secretKey: 'sk_test_x', webhookSecret: 'whsec_x', priceId: 'price_m', annualPriceId: 'price_y', successUrl: 'http://s', cancelUrl: 'http://c', stripe }), created };
}

describe('[P92] a plan: the price shown is the price Stripe charges', () => {
  it('the screens and the API hold the same amounts, currency and intervals', () => {
    expect(PLAN_CURRENCY).toBe(PRICE_CURRENCY);
    for (const plan of ['monthly', 'annual'] as const) {
      expect([plan, PLANS[plan].cents, PLANS[plan].interval]).toEqual([plan, PLAN_PRICES[plan].cents, PLAN_PRICES[plan].interval]);
      expect(PLANS[plan].price).toBe(planPriceLabel(plan));
    }
    expect([PLANS.monthly.price, PLANS.annual.price]).toEqual(['$69 a month', '$690 a year']);
    expect(PLANS.annual.save).toBe(`save ${formatUsd(12 * PLAN_PRICES.monthly.cents - PLAN_PRICES.annual.cents, { whole: true })}`);
  });
  it('the landing\'s pricing card says those two prices and no other', () => {
    expect(pricingCard).toContain(`${formatUsd(PLAN_PRICES.monthly.cents, { whole: true })} a month · or ${planPriceLabel('annual')}`);
    expect(pricingCard.match(/\$[\d,.]+/g)).toEqual(['$69', '$690']);
  });
  it('the checkout opens on the Stripe price that charges exactly what is shown', async () => {
    const { g, created } = gateway({
      price_m: { unit_amount: PLANS.monthly.cents, currency: PLAN_CURRENCY, interval: PLANS.monthly.interval },
      price_y: { unit_amount: PLANS.annual.cents, currency: PLAN_CURRENCY, interval: PLANS.annual.interval },
    });
    await g.createCheckoutSession('u', 'a@b.com', 'monthly');
    await g.createCheckoutSession('u', 'a@b.com', 'annual');
    expect(created.map((c) => (c.line_items as Array<{ price: string }>)[0]!.price)).toEqual(['price_m', 'price_y']);
    expect((await g.verifyPlanPrices()).map((c) => [c.plan, c.currency, c.unitAmount, c.interval, c.ok])).toEqual([['monthly', 'usd', 6900, 'month', true], ['annual', 'usd', 69000, 'year', true]]);
  });
  it('NEGATIVE: if Stripe holds any other amount or currency than the one shown, no checkout opens', async () => {
    for (const wrong of [
      { price_m: { unit_amount: PLANS.monthly.cents + 100, currency: 'usd', interval: 'month' }, price_y: { unit_amount: PLANS.annual.cents, currency: 'usd', interval: 'year' } },
      { price_m: { unit_amount: 29900, currency: 'aed', interval: 'month' }, price_y: { unit_amount: 299000, currency: 'aed', interval: 'year' } },
      { price_m: { unit_amount: PLANS.monthly.cents, currency: 'eur', interval: 'month' }, price_y: { unit_amount: PLANS.annual.cents, currency: 'usd', interval: 'month' } },
    ]) {
      const { g, created } = gateway(wrong);
      await expect(g.createCheckoutSession('u', 'a@b.com', 'monthly')).rejects.toMatchObject({ name: 'PriceIntervalMismatchError' });
      if (wrong.price_y.unit_amount !== PLANS.annual.cents || wrong.price_y.interval !== 'year') await expect(g.createCheckoutSession('u', 'a@b.com', 'annual')).rejects.toMatchObject({ name: 'PriceIntervalMismatchError' });
      expect(created.filter((c) => (c.line_items as Array<{ price: string }>)[0]!.price === 'price_m')).toEqual([]);
    }
  });
});

describe('[P92] a pack: the price shown is the price Stripe charges', () => {
  it('each fixed pack: the label on the purchase screen is the amount put on the Stripe checkout, in dollars', async () => {
    const { g, created } = gateway({});
    for (const o of packOptions()) {
      const pack = PACK_PRICES.find((p) => p.id === o.id)!;
      await g.createTopUpCheckout('u', 'a@b.com', o.id, pack.cents);
      const item = (created.at(-1)!.line_items as Array<{ price_data: { currency: string; unit_amount: number } }>)[0]!.price_data;
      expect([o.id, item.currency, item.unit_amount]).toEqual([o.id, 'usd', o.priceCents]);
      expect(packPriceLabel(o)).toBe(`${o.label} · ${formatUsd(item.unit_amount)}`);
    }
    expect(packOptions().map(packPriceLabel)).toEqual(['+1,500 messages · $14.00', '+3,000 messages · $27.00', '+5,000 messages · $41.00']);
  });
  it('a custom pack: the price the screen works out as the rep types is the server\'s price, for every amount on sale', () => {
    const range = { min: CUSTOM_PACK.min, max: CUSTOM_PACK.max, step: CUSTOM_PACK.step, bands: CUSTOM_PACK_BANDS.map((b) => ({ ...b })) };
    for (let n = range.min; n <= range.max; n += range.step) {
      expect([n, customPriceCents(n, range)]).toEqual([n, customPackPriceCents(n)]);
      expect(formatPrice(customPriceCents(n, range))).toBe(formatUsd(customPackPriceCents(n)));
    }
    expect(formatPrice(customPriceCents(5500, range))).toBe('$45.10');
  });
  it('NEGATIVE: a pack amount that is not a whole number of cents is never sent to Stripe', async () => {
    const { g, created } = gateway({});
    await expect(g.createTopUpCheckout('u', 'a@b.com', 'custom_1000', 9.5)).rejects.toThrow(/whole number of cents/);
    await expect(g.createTopUpCheckout('u', 'a@b.com', 'custom_1000', 0)).rejects.toThrow(/whole number of cents/);
    expect(created).toEqual([]);
  });
});
