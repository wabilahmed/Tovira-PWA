/**
 * [P11-ship] The single source of the plan ids and their displayed prices, shared by the Billing page
 * and every SubscribeNow upsell so a price can never drift between two surfaces.
 *
 * [P92 · owner, Prompt 89, 28 Nov] US dollars: "$69 a month" and "$690 a year". The amounts (in cents) are the ones the
 * API holds in services/billing/prices.ts, which the checkout refuses to depart from; test/prices-match.test.ts fails
 * if the two files ever disagree, so the page can never show one price while Stripe charges another.
 */
export type Plan = 'monthly' | 'annual';

/** [P90-3 · owner, Prompt 88] One switch for the annual plan everywhere in the app. [P92 · owner, Prompt 89] On: the
 *  yearly price (USD 690.00 billed every year) was verified in production before this was turned on. */
export const ANNUAL_AVAILABLE: boolean = true;

export const PLAN_CURRENCY = 'usd';
const dollars = (cents: number): string => {
  const digits = cents % 100 === 0 ? 0 : 2;
  return `$${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
};

const MONTHLY_CENTS = 6900;
const ANNUAL_CENTS = 69000;
export const PLANS: Record<Plan, { id: Plan; cents: number; interval: 'month' | 'year'; price: string }> & { annual: { save: string } } = {
  monthly: { id: 'monthly', cents: MONTHLY_CENTS, interval: 'month', price: `${dollars(MONTHLY_CENTS)} a month` },
  // the saving against twelve months of the monthly plan: 12 x $69 - $690 = $138 (two months free)
  annual: { id: 'annual', cents: ANNUAL_CENTS, interval: 'year', price: `${dollars(ANNUAL_CENTS)} a year`, save: `save ${dollars(12 * MONTHLY_CENTS - ANNUAL_CENTS)}` },
};
