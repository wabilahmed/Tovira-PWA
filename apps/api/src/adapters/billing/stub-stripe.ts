import type { CheckoutSessionInfo, CustomerDetails, Plan, PlanChangeTag, PlanPriceCheck, StripeCheckout, StripeGateway, StripeWebhookEvent } from '../../ports/billing.js';
import { PLAN_PRICING, PRICE_CURRENCY, planPriceCents, planUnits } from '../../services/billing/prices.js';

/**
 * Local stand-in for Stripe (test mode). Checkout returns a fake URL; webhook
 * verification checks the signature equals the configured secret and parses the
 * event JSON. The real Stripe SDK is wired at deploy — TEST MODE ONLY.
 */
export class StubStripeGateway implements StripeGateway {
  constructor(private readonly webhookSecret = 'whsec_test') {}

  /** [P44-3] Test control: what Stripe would return as a subscription's current period. Unset → null (unreadable). */
  private readonly periods = new Map<string, { start: number; end: number }>();
  setSubscriptionPeriod(subscriptionId: string, start: number, end: number): void {
    this.periods.set(subscriptionId, { start, end });
  }
  async subscriptionPeriod(subscriptionId: string): Promise<{ start: number; end: number } | null> {
    return this.periods.get(subscriptionId) ?? null;
  }

  /** Recorded so tests can assert what the app supplied to Stripe (name/company/metadata sync). */
  readonly customers: Array<{ userId: string; details: CustomerDetails }> = [];
  readonly updates: Array<{ customerId: string; details: CustomerDetails }> = [];

  /** Recorded so a test can assert TRN collection is gated on VAT registration. */
  readonly taxIdCollected: boolean[] = [];

  /** [P96] Recorded so a test can assert what a plan checkout asked Stripe to charge: the two quantities and the total. */
  readonly checkouts: Array<{ userId: string; plan: Plan; messages: number; units: number; cents: number }> = [];
  /** [P96] The plan each stub checkout was opened for, so the success confirmation can answer like Stripe does. */
  private readonly sessionPlans = new Map<string, { planMessages: number; planInterval: 'month' | 'year' }>();

  async createCheckoutSession(userId: string, _email: string, plan: Plan, messages: number, details: CustomerDetails & { existingCustomerId?: string; collectTaxId?: boolean } = {}): Promise<StripeCheckout> {
    const units = planUnits(messages); // throws for a number that may not be sold, like the real gateway
    const customerId = details.existingCustomerId ?? `cus_test_${userId}`;
    if (!details.existingCustomerId) this.customers.push({ userId, details: { name: details.name, company: details.company } });
    this.taxIdCollected.push(details.collectTaxId === true);
    this.checkouts.push({ userId, plan, messages, units, cents: planPriceCents(plan, messages) });
    this.sessionPlans.set(`cs_test_${userId}`, { planMessages: messages, planInterval: plan === 'annual' ? 'year' : 'month' });
    return { url: `https://checkout.stripe.test/session?ref=${userId}&plan=${plan}&messages=${messages}`, sessionId: `cs_test_${userId}`, customerId };
  }

  // [PAY-04] The stub carries no real Stripe prices: report all four healthy so dev/test never trips the guard.
  async verifyPlanPrices(): Promise<PlanPriceCheck[]> {
    const row = (plan: Plan, part: 'base' | 'unit', setting: string): PlanPriceCheck => {
      const interval = PLAN_PRICING[plan].interval;
      const cents = part === 'base' ? PLAN_PRICING[plan].baseCents : PLAN_PRICING[plan].unitCents;
      return { plan, part, setting, priceId: `stub_${plan}_${part}`, expected: interval, interval, intervalCount: 1, currency: PRICE_CURRENCY, unitAmount: cents, expectedCurrency: PRICE_CURRENCY, expectedUnitAmount: cents, livemode: false, usageType: 'licensed', ok: true };
    };
    return [row('monthly', 'base', 'STRIPE_MONTHLY_BASE_PRICE_ID'), row('monthly', 'unit', 'STRIPE_MONTHLY_UNIT_PRICE_ID'), row('annual', 'base', 'STRIPE_YEARLY_BASE_PRICE_ID'), row('annual', 'unit', 'STRIPE_YEARLY_UNIT_PRICE_ID')];
  }

  /** [P96] Recorded plan changes, and a programmable outcome for the raise charge (paid unless a test says otherwise). */
  readonly quantities: Array<{ subscriptionId: string; plan: Plan; messages: number }> = [];
  readonly planCharges: Array<{ customerId: string; subscriptionId: string; amountCents: number; description: string; change: PlanChangeTag }> = [];
  planChargeOutcome: (amountCents: number) => 'paid' | 'declined' | 'authentication_required' | 'no_card' = () => 'paid';
  readonly schedules: Array<{ scheduleId: string; subscriptionId: string; messages: number; released: boolean }> = [];
  async setPlanQuantity(subscriptionId: string, plan: Plan, messages: number): Promise<void> {
    planUnits(messages);
    this.quantities.push({ subscriptionId, plan, messages });
  }
  async chargePlanChange(input: { customerId: string; subscriptionId: string; amountCents: number; description: string; change: PlanChangeTag }): Promise<{ status: 'paid'; invoiceId: string } | { status: 'failed'; reason: 'declined' | 'authentication_required' | 'no_card' }> {
    if (!Number.isInteger(input.amountCents) || input.amountCents <= 0) throw new Error(`plan change: bad amount ${input.amountCents}`);
    const outcome = this.planChargeOutcome(input.amountCents);
    if (outcome !== 'paid') return { status: 'failed', reason: outcome };
    this.planCharges.push(input);
    return { status: 'paid', invoiceId: `in_planchange_${this.planCharges.length}` };
  }
  async scheduleSwitchToYearly(subscriptionId: string, messages: number): Promise<{ scheduleId: string; effectiveAt: number }> {
    const scheduleId = `sub_sched_${this.schedules.length + 1}`;
    this.schedules.push({ scheduleId, subscriptionId, messages, released: false });
    return { scheduleId, effectiveAt: this.periods.get(subscriptionId)?.end ?? 0 };
  }
  async releaseSchedule(scheduleId: string): Promise<void> {
    const s = this.schedules.find((x) => x.scheduleId === scheduleId);
    if (s) s.released = true;
  }

  /** Recorded so a test can assert the top-up amount + option sent to Stripe. */
  readonly topUps: Array<{ userId: string; topUpOptionId: string; amountCents: number; currency: string }> = [];

  async createTopUpCheckout(userId: string, _email: string, topUpOptionId: string, amountCents: number, details: { existingCustomerId?: string; productName?: string } = {}): Promise<StripeCheckout> {
    const customerId = details.existingCustomerId ?? `cus_test_${userId}`;
    this.topUps.push({ userId, topUpOptionId, amountCents, currency: PRICE_CURRENCY });
    return { url: `https://checkout.stripe.test/topup?ref=${userId}&option=${topUpOptionId}`, sessionId: `cs_topup_${userId}_${topUpOptionId}`, customerId };
  }

  async updateCustomer(customerId: string, details: CustomerDetails): Promise<void> {
    this.updates.push({ customerId, details });
  }

  /** Recorded so a test can assert a portal session was opened for the right customer + return URL. */
  readonly portalSessions: Array<{ customerId: string; returnUrl: string }> = [];
  async createPortalSession(customerId: string, returnUrl: string, _owner?: { userId: string; email: string }): Promise<{ url: string; customerId?: string }> {
    this.portalSessions.push({ customerId, returnUrl });
    return { url: `https://billing.stripe.test/portal?cus=${customerId}` };
  }

  /** Recorded retries + a programmable outcome per invoice so a test can drive paid / 3DS / decline. */
  readonly invoicePays: string[] = [];
  payInvoiceOutcome: (invoiceId: string) => 'paid' | 'authentication_required' | 'failed' = () => 'failed';
  async payInvoice(invoiceId: string): Promise<'paid' | 'authentication_required' | 'failed'> {
    this.invoicePays.push(invoiceId);
    return this.payInvoiceOutcome(invoiceId);
  }

  constructEvent(payload: string, signature: string): StripeWebhookEvent | null {
    if (signature !== this.webhookSecret) return null; // invalid signature → rejected
    try {
      const event = JSON.parse(payload) as StripeWebhookEvent;
      return event.id && event.type ? event : null;
    } catch {
      return null;
    }
  }

  // [P14-2] Mirrors the session ids this stub mints: cs_test_<userId> is a PAID subscription;
  // cs_topup_<userId>_<optionId> a PAID top-up; cs_unpaid_<userId> an incomplete session; anything else
  // is unknown (null). User ids are UUIDs (no underscores), so the greedy captures are unambiguous.
  async retrieveCheckoutSession(sessionId: string): Promise<CheckoutSessionInfo | null> {
    let m = /^cs_test_(.+)$/.exec(sessionId);
    if (m) return { userId: m[1]!, paid: true, mode: 'subscription', customerId: `cus_test_${m[1]}`, subscriptionId: `sub_test_${m[1]}`, ...(this.sessionPlans.get(sessionId) ?? {}) };
    m = /^cs_topup_([^_]+)_(.+)$/.exec(sessionId);
    if (m) return { userId: m[1]!, paid: true, mode: 'payment', customerId: `cus_test_${m[1]}`, subscriptionId: null, topUpOptionId: m[2]! };
    m = /^cs_unpaid_(.+)$/.exec(sessionId);
    if (m) return { userId: m[1]!, paid: false, mode: 'subscription', customerId: `cus_test_${m[1]}`, subscriptionId: null };
    return null;
  }
}
