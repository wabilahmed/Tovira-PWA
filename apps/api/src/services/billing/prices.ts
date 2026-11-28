import { CUSTOM_PACK, customPackCheck, groupNumber, packPriceFils } from '../../config.js';

/**
 * [P92 · owner, Prompt 89, 28 Nov] The prices, in US dollars. The ONE place a price is set:
 *  - the plan checkout refuses a Stripe price that does not match PLAN_PRICES (amount, currency, interval);
 *  - a pack is charged inline from PACK_PRICES / customPackPriceCents (the server sets the price, never the browser);
 *  - the screens show what this file says (the purchase screen reads it from the API; the web's plan labels are held
 *    to it by test/prices-match.test.ts).
 * Amounts are in cents. The messages a pack credits, and the custom pack's limits (1,000 to 50,000 in steps of 500),
 * stay in config.ts, unchanged.
 */
export const PRICE_CURRENCY = 'usd';
export type PricedPlan = 'monthly' | 'annual';
export const PLAN_PRICES: Readonly<Record<PricedPlan, { cents: number; interval: 'month' | 'year' }>> = {
  monthly: { cents: 6900, interval: 'month' },
  annual: { cents: 69000, interval: 'year' },
};
/** The plan's rate: USD 6.90 per 1,000 messages (USD 69 for 10,000). No pack is ever sold below it. */
export const PLAN_RATE_CENTS_PER_1000 = 690;

/** The owner's pack prices (Prompt 89): not rounded, not adjusted. The ids are the ones a checkout already carries. */
export const PACK_PRICES: ReadonlyArray<{ id: string; messages: number; cents: number }> = [
  { id: 'topup_50', messages: 1500, cents: 1400 },
  { id: 'topup_100', messages: 3000, cents: 2700 },
  { id: 'topup_150', messages: 5000, cents: 4100 },
];
/** The packs as the purchase screen and a refused checkout list them: "+1,500 messages" at its price in cents. */
export function packOptions(): Array<{ id: string; label: string; messages: number; priceCents: number }> {
  return PACK_PRICES.map((p) => ({ id: p.id, label: `+${groupNumber(p.messages)} messages`, messages: p.messages, priceCents: p.cents }));
}
/** Custom pack: USD 9.00 per 1,000 below 5,000 messages, USD 8.20 per 1,000 from 5,000. */
export const CUSTOM_PACK_BANDS: ReadonlyArray<{ from: number; centsPer1000: number }> = [
  { from: CUSTOM_PACK.min, centsPer1000: 900 },
  { from: 5000, centsPer1000: 820 },
];
export function customPackRateCentsPer1000(messages: number): number {
  let rate = CUSTOM_PACK_BANDS[0]!.centsPer1000;
  for (const b of CUSTOM_PACK_BANDS) if (messages >= b.from) rate = b.centsPer1000;
  return rate;
}
/** The exact price of a custom pack, in cents. Every amount on sale is a multiple of 500 messages, so the price is a
 *  whole number of cents (500 × 900 / 1,000 = 450; 500 × 820 / 1,000 = 410): nothing is rounded. Throws for an amount
 *  that may not be sold. */
export function customPackPriceCents(messages: number): number {
  const c = customPackCheck(messages);
  if (!c.ok) throw new Error(c.message);
  const milli = messages * customPackRateCentsPer1000(messages);
  if (milli % 1000 !== 0) throw new Error(`custom pack of ${messages} messages has no exact price`);
  return milli / 1000;
}
/** The price of a pack on sale, in cents, as the server sets it (fixed or custom); null if it may not be sold. */
export function packPriceCents(id: string): number | null {
  const fixed = PACK_PRICES.find((p) => p.id === id);
  if (fixed) return fixed.cents;
  const m = /^custom_(\d+)$/.exec(id);
  if (m && customPackCheck(Number(m[1])).ok) return customPackPriceCents(Number(m[1]));
  return null;
}
/** What a custom pack cost in dirhams before the change (fils), so a checkout opened then and paid afterwards is still
 *  credited. Nothing is sold at this price any more. */
export function legacyPackPriceFils(id: string): number | null {
  return /^custom_\d+$/.test(id) ? packPriceFils(id) : null;
}

/** "$69" (a plan: whole dollars) or "$14.00" (a pack: always two decimals). */
export function formatUsd(cents: number, opts: { whole?: boolean } = {}): string {
  const whole = opts.whole === true && cents % 100 === 0;
  return `$${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: whole ? 0 : 2 })}`;
}
/** "$69 a month" / "$690 a year". */
export function planPriceLabel(plan: PricedPlan): string {
  return `${formatUsd(PLAN_PRICES[plan].cents, { whole: true })} a ${PLAN_PRICES[plan].interval}`;
}
