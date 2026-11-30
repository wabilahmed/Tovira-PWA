import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PLAN_CURRENCY, PLAN_MESSAGES as WEB_MESSAGES, PLAN_PRICING as WEB_PRICING, FROM_PRICE, planPriceCents as webPriceCents, planPriceLabel as webPriceLabel, snapPlanMessages as webSnap } from '../apps/web/src/billing/plans.js';
import { PLAN_MESSAGES, PLAN_PRICING, PRICE_CURRENCY, planPriceCents, planPriceLabel, planUnits, snapPlanMessages, PACK_PRICES, packOptions, formatUsd, customPackPriceCents, CUSTOM_PACK_BANDS } from '../apps/api/src/services/billing/prices.js';
import { formatPrice, packPriceLabel, customPriceCents } from '../apps/web/src/usage/purchaseCopy.js';
import { StripeGatewayImpl, type StripeLike } from '../apps/api/src/adapters/billing/stripe-gateway.js';
import { CUSTOM_PACK } from '../apps/api/src/config.js';

/**
 * [P92 · owner, Prompt 89, 28 Nov] "Add a test that the plan and pack prices shown match what Stripe will charge, so the
 * page can never show one price while Stripe charges another."
 * [P96 · owner, Prompt 91, 30 Nov] "Update ... the shown-equals-charged test for the new model": "the price for every
 * level from 1,000 to 50,000, monthly and yearly, equals what Stripe is asked to charge." The pins moved from the two
 * fixed prices ($69 a month, $690 a year) to every level of "choose your messages".
 *
 * The chain, link by link:
 *  1. what the screens show for a plan (the web's plan-price.ts, used by the app's picker and the landing's) is the
 *     API's price table (prices.ts), at every level;
 *  2. the checkout asks Stripe for the base price once and the unit price messages / 100 times, and opens only if all
 *     four Stripe prices ARE that table's amounts, currency and intervals (else it is refused), so what Stripe charges
 *     is base + units x unit: the price shown;
 *  3. the landing's picker shows the same price at every level;
 *  4. a pack's price on the purchase screen is the server's number, and the server charges that number inline.
 * (Link 4 is also tested through the real routes in apps/api/src/http/custom-pack.test.ts.)
 */
const root = process.cwd();
const landing = readFileSync(resolve(root, 'apps/web/index.html'), 'utf8');

const IDS = { monthlyBase: 'price_mb', monthlyUnit: 'price_mu', yearlyBase: 'price_yb', yearlyUnit: 'price_yu' };
type Held = Record<string, { unit_amount: number; currency: string; interval: string }>;
const RIGHT: Held = {
  price_mb: { unit_amount: 1900, currency: 'usd', interval: 'month' }, price_mu: { unit_amount: 30, currency: 'usd', interval: 'month' },
  price_yb: { unit_amount: 19000, currency: 'usd', interval: 'year' }, price_yu: { unit_amount: 300, currency: 'usd', interval: 'year' },
};
function gateway(prices: Held = RIGHT) {
  const created: Array<Record<string, unknown>> = [];
  const stripe = {
    checkout: { sessions: { create: async (p: Record<string, unknown>) => { created.push(p); return { url: 'https://checkout.stripe.com/x', id: 'cs_1' }; } } },
    customers: { create: async () => ({ id: 'cus_1' }), update: async () => ({ id: 'cus_1' }) },
    prices: { retrieve: async (id: string) => ({ recurring: { interval: prices[id]!.interval, interval_count: 1, usage_type: 'licensed' }, unit_amount: prices[id]!.unit_amount, currency: prices[id]!.currency, livemode: true }) },
    webhooks: { constructEvent: () => ({}) },
  } as unknown as StripeLike;
  return { g: new StripeGatewayImpl({ secretKey: 'sk_test_x', webhookSecret: 'whsec_x', planPrices: IDS, successUrl: 'http://s', cancelUrl: 'http://c', stripe }), created, prices };
}
/** What Stripe will charge for a checkout: each line's quantity times the amount Stripe holds for its price. */
const charged = (session: Record<string, unknown>, prices: Held): number =>
  (session.line_items as Array<{ price: string; quantity: number }>).reduce((sum, l) => sum + l.quantity * prices[l.price]!.unit_amount, 0);
const LEVELS: number[] = [];
for (let n = PLAN_MESSAGES.min; n <= PLAN_MESSAGES.max; n += PLAN_MESSAGES.step) LEVELS.push(n);

describe('[P96] a plan: the price shown is the price Stripe charges, at every level', () => {
  it('the screens and the API hold the same table: the range, the base and unit prices, the currency and the intervals', () => {
    expect(PLAN_CURRENCY).toBe(PRICE_CURRENCY);
    expect(WEB_MESSAGES).toEqual(PLAN_MESSAGES);
    expect(WEB_PRICING).toEqual(PLAN_PRICING);
    expect(LEVELS).toHaveLength(491);
    for (const n of [999, 1049, 1050, 7449, 50_100, 12, 99_999]) expect(webSnap(n)).toBe(snapPlanMessages(n));
  });
  it('every level from 1,000 to 50,000, monthly and yearly: shown (app) = the API table = what Stripe is asked to charge', async () => {
    const { g, created, prices } = gateway();
    for (const plan of ['monthly', 'annual'] as const) {
      for (const n of LEVELS) {
        await g.createCheckoutSession('u', 'a@b.com', plan, n, { existingCustomerId: 'cus_1' });
        const session = created.at(-1)!;
        expect((session.line_items as Array<{ price: string; quantity: number }>)).toEqual(plan === 'monthly'
          ? [{ price: 'price_mb', quantity: 1 }, { price: 'price_mu', quantity: planUnits(n) }]
          : [{ price: 'price_yb', quantity: 1 }, { price: 'price_yu', quantity: planUnits(n) }]);
        const stripeCharges = charged(session, prices);
        expect([plan, n, webPriceCents(plan, n), planPriceCents(plan, n)]).toEqual([plan, n, stripeCharges, stripeCharges]);
        expect(webPriceLabel(plan, n)).toBe(planPriceLabel(plan, n));
      }
    }
    expect(created).toHaveLength(982);
  });
  it("the owner's examples: $22, $34, $49, $94, $169 a month; $490 a year at 10,000; and From $22 a month", () => {
    expect([1000, 5000, 10_000, 25_000, 50_000].map((n) => webPriceLabel('monthly', n))).toEqual(['$22 a month', '$34 a month', '$49 a month', '$94 a month', '$169 a month']);
    expect(webPriceLabel('annual', 10_000)).toBe('$490 a year');
    expect(FROM_PRICE).toBe(`From ${planPriceLabel('monthly', PLAN_MESSAGES.min)}`);
    expect(FROM_PRICE).toBe('From $22 a month');
  });
  // The landing's picker runs on the same table (apps/web/src/marketing/plan-price.ts, which billing/plans.ts re-exports):
  // apps/web/src/marketing/picker.test.ts drives it through every level, monthly and yearly. Here: the page as served.
  it("the landing's picker, as served, shows the price of 10,000 messages and no other price", () => {
    const card = landing.slice(landing.indexOf('data-pricing'), landing.indexOf('</section>', landing.indexOf('data-pricing'))).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
    expect(card).toContain(planPriceLabel('monthly', PLAN_MESSAGES.default));
    expect(card.match(/\$[\d,.]+/g)).toEqual([formatUsd(planPriceCents('monthly', PLAN_MESSAGES.default), { whole: true })]);
    expect(landing).toContain('value="10,000"');
  });
  it('the health view reports the four prices Stripe holds, each against the table', async () => {
    expect((await gateway().g.verifyPlanPrices()).map((c) => [c.plan, c.part, c.currency, c.unitAmount, c.interval, c.ok])).toEqual([
      ['monthly', 'base', 'usd', PLAN_PRICING.monthly.baseCents, 'month', true], ['monthly', 'unit', 'usd', PLAN_PRICING.monthly.unitCents, 'month', true],
      ['annual', 'base', 'usd', PLAN_PRICING.annual.baseCents, 'year', true], ['annual', 'unit', 'usd', PLAN_PRICING.annual.unitCents, 'year', true],
    ]);
  });
  it('NEGATIVE: if Stripe holds any other amount, currency or interval than the table for ANY of the four, no checkout opens', async () => {
    const wrongs: Held[] = [
      { ...RIGHT, price_mb: { unit_amount: 6900, currency: 'usd', interval: 'month' } }, // the old USD 69.00
      { ...RIGHT, price_yb: { unit_amount: 69000, currency: 'usd', interval: 'year' } }, // the old USD 690.00
      { ...RIGHT, price_mu: { unit_amount: 31, currency: 'usd', interval: 'month' } },
      { ...RIGHT, price_yu: { unit_amount: 300, currency: 'usd', interval: 'month' } },
      { ...RIGHT, price_mb: { unit_amount: 1900, currency: 'aed', interval: 'month' } },
    ];
    for (const wrong of wrongs) {
      const { g, created } = gateway(wrong);
      for (const plan of ['monthly', 'annual'] as const) await expect(g.createCheckoutSession('u', 'a@b.com', plan, 10_000)).rejects.toMatchObject({ name: 'PriceIntervalMismatchError' });
      expect(created).toEqual([]);
    }
  });
  it('NEGATIVE: a number that is not a level (999, 1,050, 50,100) is never sent to Stripe', async () => {
    const { g, created } = gateway();
    for (const n of [999, 1050, 50_100]) await expect(g.createCheckoutSession('u', 'a@b.com', 'monthly', n)).rejects.toThrow();
    expect(created).toEqual([]);
  });
});

describe('[P92] a pack: the price shown is the price Stripe charges', () => {
  it('each fixed pack: the label on the purchase screen is the amount put on the Stripe checkout, in dollars', async () => {
    const { g, created } = gateway();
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
    const { g, created } = gateway();
    await expect(g.createTopUpCheckout('u', 'a@b.com', 'custom_1000', 9.5)).rejects.toThrow(/whole number of cents/);
    await expect(g.createTopUpCheckout('u', 'a@b.com', 'custom_1000', 0)).rejects.toThrow(/whole number of cents/);
    expect(created).toEqual([]);
  });
});
