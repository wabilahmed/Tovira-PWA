import type { CheckoutSessionInfo, CustomerDetails, Plan, PlanPriceCheck, StripeCheckout, StripeGateway, StripeWebhookEvent } from '../../ports/billing.js';
import { PLAN_PRICES, PRICE_CURRENCY } from '../../services/billing/prices.js';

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

  async createCheckoutSession(userId: string, _email: string, plan: Plan = 'monthly', details: CustomerDetails & { existingCustomerId?: string; collectTaxId?: boolean } = {}): Promise<StripeCheckout> {
    const customerId = details.existingCustomerId ?? `cus_test_${userId}`;
    if (!details.existingCustomerId) this.customers.push({ userId, details: { name: details.name, company: details.company } });
    this.taxIdCollected.push(details.collectTaxId === true);
    return { url: `https://checkout.stripe.test/session?ref=${userId}&plan=${plan}`, sessionId: `cs_test_${userId}`, customerId };
  }

  // [PAY-04] The stub carries no real Stripe prices — report both plans healthy so dev/test never
  // trips the interval guard. The real gateway does the live check.
  async verifyPlanPrices(): Promise<PlanPriceCheck[]> {
    return [
      { plan: 'monthly', priceId: 'stub_monthly', expected: 'month', interval: 'month', intervalCount: 1, currency: PRICE_CURRENCY, unitAmount: PLAN_PRICES.monthly.cents, expectedCurrency: PRICE_CURRENCY, expectedUnitAmount: PLAN_PRICES.monthly.cents, livemode: false, ok: true },
      { plan: 'annual', priceId: 'stub_annual', expected: 'year', interval: 'year', intervalCount: 1, currency: PRICE_CURRENCY, unitAmount: PLAN_PRICES.annual.cents, expectedCurrency: PRICE_CURRENCY, expectedUnitAmount: PLAN_PRICES.annual.cents, livemode: false, ok: true },
    ];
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
    if (m) return { userId: m[1]!, paid: true, mode: 'subscription', customerId: `cus_test_${m[1]}`, subscriptionId: `sub_test_${m[1]}` };
    m = /^cs_topup_([^_]+)_(.+)$/.exec(sessionId);
    if (m) return { userId: m[1]!, paid: true, mode: 'payment', customerId: `cus_test_${m[1]}`, subscriptionId: null, topUpOptionId: m[2]! };
    m = /^cs_unpaid_(.+)$/.exec(sessionId);
    if (m) return { userId: m[1]!, paid: false, mode: 'subscription', customerId: `cus_test_${m[1]}`, subscriptionId: null };
    return null;
  }
}
