import { CUSTOM_PACK, customPackCheck, groupNumber } from '../../config.js';

/**
 * [P92 · owner, Prompt 89, 28 Nov] The prices, in US dollars. The ONE place a price is set.
 * [P96 · owner, Prompt 91, 30 Nov] "Choose your messages": the fixed $69 plan is replaced. A rep picks how many messages
 * they want each month and the price follows:
 *   monthly = USD 19.00 + USD 0.30 for every 100 messages
 *   yearly  = USD 190.00 + USD 3.00 for every 100 messages (ten times monthly; the same messages every month)
 * from 1,000 to 50,000 messages, in steps of 100. In Stripe a subscription is the base price (quantity 1) plus the unit
 * price with quantity = messages / 100; the checkout refuses a Stripe price that departs from this table.
 *  - a pack is charged inline from PACK_PRICES / customPackPriceCents (the server sets the price, never the browser);
 *  - the screens show what this file says (the web's copy is held to it by test/prices-match.test.ts).
 * Amounts are in cents.
 */
export const PRICE_CURRENCY = 'usd';
export type PricedPlan = 'monthly' | 'annual';
/** What a rep may choose: 1,000 to 50,000 messages a month, any multiple of 100. The picker opens on 10,000. */
export const PLAN_MESSAGES = { min: 1000, max: 50_000, step: 100, default: 10_000 } as const;
/** One Stripe unit is 100 messages. */
export const MESSAGES_PER_UNIT = 100;
export const PLAN_PRICING: Readonly<Record<PricedPlan, { baseCents: number; unitCents: number; interval: 'month' | 'year' }>> = {
  monthly: { baseCents: 1900, unitCents: 30, interval: 'month' },
  annual: { baseCents: 19000, unitCents: 300, interval: 'year' },
};
/** The plan's rate for more messages: USD 3.00 per 1,000 a month (USD 0.30 per 100). No pack is ever sold below it. */
export const PLAN_RATE_CENTS_PER_1000 = 300;

export type PlanMessagesCheck = { ok: true } | { ok: false; message: string };
/** May a plan of this many messages be sold? A whole multiple of 100 from 1,000 to 50,000; anything else is refused
 *  with a plain reason (the server never rounds what the browser sent). */
export function planMessagesCheck(messages: unknown): PlanMessagesCheck {
  if (typeof messages !== 'number' || !Number.isFinite(messages)) return { ok: false, message: `Choose how many messages you want, from ${groupNumber(PLAN_MESSAGES.min)} to ${groupNumber(PLAN_MESSAGES.max)}.` };
  if (messages < PLAN_MESSAGES.min) return { ok: false, message: `The smallest plan is ${groupNumber(PLAN_MESSAGES.min)} messages a month.` };
  if (messages > PLAN_MESSAGES.max) return { ok: false, message: `The largest plan is ${groupNumber(PLAN_MESSAGES.max)} messages a month. Need more? Contact our sales team at hello@tovira.io.` };
  if (!Number.isInteger(messages) || messages % PLAN_MESSAGES.step !== 0) return { ok: false, message: `Choose a number in steps of ${PLAN_MESSAGES.step}.` };
  return { ok: true };
}
/** What the picker does with a typed number: the nearest 100, kept between 1,000 and 50,000. */
export function snapPlanMessages(n: number): number {
  if (!Number.isFinite(n)) return PLAN_MESSAGES.default;
  const snapped = Math.round(n / PLAN_MESSAGES.step) * PLAN_MESSAGES.step;
  return Math.min(PLAN_MESSAGES.max, Math.max(PLAN_MESSAGES.min, snapped));
}
/** The Stripe quantity of the unit price: messages / 100. Throws for a number that may not be sold. */
export function planUnits(messages: number): number {
  const c = planMessagesCheck(messages);
  if (!c.ok) throw new Error(c.message);
  return messages / MESSAGES_PER_UNIT;
}
/** The price of a plan in cents, exact: the base plus the unit price for every 100 messages. */
export function planPriceCents(plan: PricedPlan, messages: number): number {
  return PLAN_PRICING[plan].baseCents + planUnits(messages) * PLAN_PRICING[plan].unitCents;
}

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
/** "$49" (a plan: whole dollars when it is a whole number) or "$14.00" (a pack: always two decimals). */
export function formatUsd(cents: number, opts: { whole?: boolean } = {}): string {
  const whole = opts.whole === true && cents % 100 === 0;
  return `$${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: whole ? 0 : 2 })}`;
}
/** "$49 a month" / "$490 a year": the price of a plan of this many messages. */
export function planPriceLabel(plan: PricedPlan, messages: number): string {
  return `${formatUsd(planPriceCents(plan, messages), { whole: true })} a ${PLAN_PRICING[plan].interval}`;
}
