/**
 * [P11-ship] The single source of the plan ids and their displayed prices, shared by the Subscription screen, the
 * landing's picker and every Subscribe prompt, so a price can never drift between two surfaces.
 *
 * [P96 · owner, Prompt 91, 30 Nov] "Choose your messages": the fixed $69 plan is replaced. A rep picks how many messages
 * they want each month and the price follows:
 *   monthly = USD 19.00 + USD 0.30 for every 100 messages
 *   yearly  = USD 190.00 + USD 3.00 for every 100 messages (ten times monthly: "2 months free")
 * from 1,000 to 50,000 messages, in steps of 100. These numbers are the ones the API holds in
 * services/billing/prices.ts, which the checkout refuses to depart from; test/prices-match.test.ts fails if the two
 * files ever disagree at any level, so the page can never show one price while Stripe charges another.
 *
 * This file has no imports on purpose and lives under marketing/: the landing loads it, and the landing may not load
 * app code (marketing-bundle.test.ts). The app reads it through billing/plans.ts.
 */
export type Plan = 'monthly' | 'annual';

/** [P90-3 · owner, Prompt 88] One switch for the yearly plan everywhere in the app. On since [P92]. */
export const ANNUAL_AVAILABLE: boolean = true;

export const PLAN_CURRENCY = 'usd';
export const PLAN_MESSAGES = { min: 1000, max: 50_000, step: 100, default: 10_000 } as const;
export const PLAN_PRICING: Record<Plan, { baseCents: number; unitCents: number; interval: 'month' | 'year' }> = {
  monthly: { baseCents: 1900, unitCents: 30, interval: 'month' },
  annual: { baseCents: 19000, unitCents: 300, interval: 'year' },
};
/** The picker's minus and plus buttons. */
export const PLAN_STEPS = [100, 500, 1000] as const;

/** "$49" for a whole number of dollars, "$22.30" otherwise. */
export function dollars(cents: number): string {
  const digits = cents % 100 === 0 ? 0 : 2;
  return `$${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
}
/** "10,000" */
export const groupMessages = (n: number): string => n.toLocaleString('en-US');

/** What the picker does with any number (typed, or stepped): the nearest 100, kept between 1,000 and 50,000. */
export function snapPlanMessages(n: number): number {
  if (!Number.isFinite(n)) return PLAN_MESSAGES.default;
  const snapped = Math.round(n / PLAN_MESSAGES.step) * PLAN_MESSAGES.step;
  return Math.min(PLAN_MESSAGES.max, Math.max(PLAN_MESSAGES.min, snapped));
}
/** The price of a plan in cents: the base plus the unit price for every 100 messages. */
export function planPriceCents(plan: Plan, messages: number): number {
  return PLAN_PRICING[plan].baseCents + (messages / 100) * PLAN_PRICING[plan].unitCents;
}
/** "$49 a month" / "$490 a year" */
export function planPriceLabel(plan: Plan, messages: number): string {
  return `${dollars(planPriceCents(plan, messages))} a ${PLAN_PRICING[plan].interval}`;
}
/** The only fixed price that may appear outside the picker: the smallest plan. "From $22 a month". */
export const FROM_PRICE = `From ${planPriceLabel('monthly', PLAN_MESSAGES.min)}`;
/** Yearly is ten times monthly. */
export const YEARLY_NOTE = '2 months free';
export const PICKER_HINT = `Not sure? Start with ${groupMessages(PLAN_MESSAGES.default)}. You can change it any time.`;
export const SALES_EMAIL = 'hello@tovira.io';
export const MORE_THAN_MAX = `Need more than ${groupMessages(PLAN_MESSAGES.max)}?`;
export const CONTACT_SALES = 'Contact our sales team.';
