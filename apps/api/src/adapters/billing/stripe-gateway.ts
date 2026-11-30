import Stripe from 'stripe';
import type { CheckoutSessionInfo, CustomerDetails, Plan, PlanChangeTag, PlanInterval, PlanPriceCheck, StripeCheckout, StripeGateway, StripeWebhookEvent } from '../../ports/billing.js';
import { PriceIntervalMismatchError } from '../../ports/billing.js';
import { PLAN_PRICING, PRICE_CURRENCY, planUnits } from '../../services/billing/prices.js';

/** [P92] What Stripe holds for one price. [P96] And how it is billed (a set quantity, or metered). */
interface StripePriceFacts { interval: string | null; intervalCount: number | null; currency: string | null; unitAmount: number | null; livemode: boolean | null; usageType: string | null }

/** [P96 · owner, Prompt 91] The four Stripe prices of "choose your messages". */
export interface PlanPriceIds { monthlyBase?: string; monthlyUnit?: string; yearlyBase?: string; yearlyUnit?: string }
type PricePart = { plan: Plan; part: 'base' | 'unit'; setting: string; priceId: string | undefined; expected: PlanInterval; cents: number };

/** Minimal Stripe surface we use — lets tests inject a fake (no live calls/keys). */
export interface StripeLike {
  checkout: { sessions: {
    create(params: Stripe.Checkout.SessionCreateParams): Promise<{ url: string | null; id: string }>;
    // [P14-2] Retrieve a session for the server-side success confirmation (payment status + who it was for).
    retrieve(id: string): Promise<{
      client_reference_id: string | null;
      payment_status: string | null;
      status: string | null;
      mode: string | null;
      customer: string | { id: string } | null;
      subscription: string | { id: string } | null;
      metadata?: Record<string, string> | null;
    }>;
  } };
  customers: {
    create(params: Stripe.CustomerCreateParams): Promise<{ id: string }>;
    update(id: string, params: Stripe.CustomerUpdateParams): Promise<{ id: string }>;
  };
  // [PAY-04] Read a price to verify its recurring interval before charging on it.
  prices: { retrieve(id: string): Promise<{ recurring: { interval: string; interval_count?: number; usage_type?: string } | null; unit_amount?: number | null; currency?: string; livemode?: boolean }> };
  invoices: {
    pay(id: string, params?: Stripe.InvoicePayParams): Promise<{ status: string | null }>;
    // [P96] the one-off charge for a plan raise
    create?(params: Stripe.InvoiceCreateParams): Promise<{ id: string }>;
    finalizeInvoice?(id: string, params?: Stripe.InvoiceFinalizeInvoiceParams): Promise<{ id: string }>;
    voidInvoice?(id: string): Promise<unknown>;
    del?(id: string): Promise<unknown>;
  };
  invoiceItems?: { create(params: Stripe.InvoiceItemCreateParams): Promise<{ id: string }> };
  // [P96] the monthly-to-yearly switch at the end of the month
  subscriptionSchedules?: {
    create(params: Stripe.SubscriptionScheduleCreateParams): Promise<unknown>;
    update(id: string, params: Stripe.SubscriptionScheduleUpdateParams): Promise<unknown>;
    release(id: string): Promise<unknown>;
  };
  billingPortal: { sessions: { create(params: Stripe.BillingPortal.SessionCreateParams): Promise<{ url: string }> } };
  webhooks: { constructEvent(payload: string, sig: string, secret: string): Stripe.Event };
  // [P44-3] Read a subscription's current period (on its items since API 2025-03-31).
  // [P96] and set the quantity billed from the next renewal
  subscriptions?: { retrieve(id: string): Promise<unknown>; update?(id: string, params: Stripe.SubscriptionUpdateParams): Promise<unknown> };
}

export interface StripeGatewayOptions {
  secretKey: string;
  webhookSecret: string;
  /** [P96 · owner, Prompt 91] the four plan prices; one that is missing is reported, and no checkout opens */
  planPrices: PlanPriceIds;
  successUrl: string;
  cancelUrl: string;
  stripe?: StripeLike;
}

/** [P29] Stripe's answer for a customer id it can't find in THIS mode — a test-mode id used with a live key
 *  ("No such customer: 'cus_…'; a similar object exists in test mode, but a live mode key was used…") or a
 *  deleted customer: an invalid-request `resource_missing` error on the `customer` parameter. */
export function isMissingCustomer(err: unknown): boolean {
  const e = err as { code?: unknown; param?: unknown; message?: unknown; raw?: { code?: unknown; param?: unknown } } | null;
  const code = e?.code ?? e?.raw?.code;
  const param = e?.param ?? e?.raw?.param;
  return code === 'resource_missing' && (param === 'customer' || (typeof e?.message === 'string' && e.message.startsWith('No such customer')));
}

/**
 * Real Stripe (TEST MODE) behind the StripeGateway port (P5-2/P6-2). Checkout
 * creates a real subscription session; webhook verification uses Stripe's
 * signature check — a forged/unsigned event is rejected (returns null).
 */
/** [P44-3] A subscription object's current period, in Stripe's seconds: its first item's (API 2025-03-31 and later),
 *  else the legacy top-level fields. */
function subscriptionPeriodSec(sub: Record<string, unknown>): { start: number | undefined; end: number | undefined } {
  const item = ((sub.items as { data?: unknown[] } | undefined)?.data?.[0] ?? undefined) as { current_period_start?: unknown; current_period_end?: unknown } | undefined;
  const num = (v: unknown): number | undefined => (typeof v === 'number' ? v : undefined);
  return {
    start: num(item?.current_period_start) ?? num(sub.current_period_start),
    end: num(item?.current_period_end) ?? num(sub.current_period_end),
  };
}

export class StripeGatewayImpl implements StripeGateway {
  private readonly stripe: StripeLike;

  constructor(private readonly opts: StripeGatewayOptions) {
    this.stripe = opts.stripe ?? (new Stripe(opts.secretKey) as unknown as StripeLike);
  }

  /** [P44-3] The subscription's current period from Stripe (the source of truth), or null if it can't be read. */
  async subscriptionPeriod(subscriptionId: string): Promise<{ start: number; end: number } | null> {
    try {
      const sub = (await this.stripe.subscriptions?.retrieve(subscriptionId)) as Record<string, unknown> | undefined;
      if (!sub) return null;
      const { start, end } = subscriptionPeriodSec(sub);
      return start !== undefined && end !== undefined ? { start: start * 1000, end: end * 1000 } : null;
    } catch {
      return null;
    }
  }

  // [PAY-04] Price intervals don't change under us, so cache each verified lookup — a steady-state
  // checkout costs no extra Stripe call.
  private readonly priceCache = new Map<string, StripePriceFacts>();

  private planInterval(plan: Plan): PlanInterval {
    return plan === 'annual' ? 'year' : 'month';
  }

  /** What Stripe holds for a price (interval, count, currency, amount, mode), cached after the first lookup. */
  private async priceFacts(priceId: string): Promise<StripePriceFacts> {
    const cached = this.priceCache.get(priceId);
    if (cached !== undefined) return cached;
    const price = await this.stripe.prices.retrieve(priceId);
    const facts: StripePriceFacts = {
      interval: price.recurring?.interval ?? null,
      intervalCount: price.recurring ? price.recurring.interval_count ?? 1 : null,
      currency: typeof price.currency === 'string' ? price.currency.toLowerCase() : null,
      unitAmount: typeof price.unit_amount === 'number' ? price.unit_amount : null,
      livemode: typeof price.livemode === 'boolean' ? price.livemode : null,
      usageType: price.recurring ? price.recurring.usage_type ?? 'licensed' : null,
    };
    this.priceCache.set(priceId, facts);
    return facts;
  }

  /** [P96 · owner, Prompt 91] The four prices and what each must be (services/billing/prices.ts). */
  private parts(): PricePart[] {
    const ids = this.opts.planPrices;
    return [
      { plan: 'monthly', part: 'base', setting: 'STRIPE_MONTHLY_BASE_PRICE_ID', priceId: ids.monthlyBase, expected: 'month', cents: PLAN_PRICING.monthly.baseCents },
      { plan: 'monthly', part: 'unit', setting: 'STRIPE_MONTHLY_UNIT_PRICE_ID', priceId: ids.monthlyUnit, expected: 'month', cents: PLAN_PRICING.monthly.unitCents },
      { plan: 'annual', part: 'base', setting: 'STRIPE_YEARLY_BASE_PRICE_ID', priceId: ids.yearlyBase, expected: 'year', cents: PLAN_PRICING.annual.baseCents },
      { plan: 'annual', part: 'unit', setting: 'STRIPE_YEARLY_UNIT_PRICE_ID', priceId: ids.yearlyUnit, expected: 'year', cents: PLAN_PRICING.annual.unitCents },
    ];
  }
  private priceIds(plan: Plan): { base: string; unit: string } {
    const ids = this.opts.planPrices;
    const base = plan === 'annual' ? ids.yearlyBase : ids.monthlyBase;
    const unit = plan === 'annual' ? ids.yearlyUnit : ids.monthlyUnit;
    if (!base || !unit) throw new PriceIntervalMismatchError(base ?? unit ?? 'none', this.planInterval(plan), null, `the ${plan} plan's price ids are not set`);
    return { base, unit };
  }

  /** [PAY-04] A lookup failure fails CLOSED (refuse): never charge on a price we could not verify.
   *  [P92 · owner, Prompt 89] The page can never say one price while Stripe charges another.
   *  [P96 · owner, Prompt 91] "Extend the health check to all four: amount, currency, interval and mode. Refuse
   *  checkout if any is wrong." Every charge on a plan (a checkout, a change of number, a switch) passes through here. */
  private async assertPlanPrices(plan: Plan): Promise<void> {
    const checks = await this.verifyPlanPrices();
    const bad = checks.find((c) => !c.ok);
    if (bad) {
      console.error(`[billing][P96] ${bad.setting} is wrong (${bad.error ?? `${bad.currency ?? 'no currency'} ${bad.unitAmount ?? 'no fixed amount'} every ${bad.intervalCount ?? '?'} ${bad.interval ?? 'none'}, ${bad.usageType ?? 'unknown billing'}`}), expected ${bad.expectedCurrency} ${bad.expectedUnitAmount} every 1 ${bad.expected}: refusing the ${plan} plan`);
      throw new PriceIntervalMismatchError(bad.priceId || 'none', bad.expected, bad.interval, `${bad.setting} is not the price shown`);
    }
  }

  async verifyPlanPrices(): Promise<PlanPriceCheck[]> {
    const out: PlanPriceCheck[] = [];
    for (const p of this.parts()) {
      const want = { expectedCurrency: PRICE_CURRENCY, expectedUnitAmount: p.cents };
      const head = { plan: p.plan, part: p.part, setting: p.setting, priceId: p.priceId ?? '', expected: p.expected };
      const unread = { interval: null, intervalCount: null, currency: null, unitAmount: null, ...want, livemode: null, usageType: null, ok: false };
      if (!p.priceId) { out.push({ ...head, ...unread, error: 'missing' }); continue; }
      try {
        const f = await this.priceFacts(p.priceId);
        const ok = f.interval === p.expected && f.intervalCount === 1 && f.currency === want.expectedCurrency && f.unitAmount === want.expectedUnitAmount && f.usageType === 'licensed';
        out.push({ ...head, interval: f.interval, intervalCount: f.intervalCount, currency: f.currency, unitAmount: f.unitAmount, ...want, livemode: f.livemode, usageType: f.usageType, ok });
      } catch {
        out.push({ ...head, ...unread, error: 'lookup_failed' });
      }
    }
    return out;
  }

  /** [P96] The subscription's items as Stripe holds them: each item's id, price id and quantity. */
  private async subscriptionItems(subscriptionId: string): Promise<{ sub: Record<string, unknown>; items: Array<{ id: string; priceId: string; quantity: number }> }> {
    const sub = (await this.stripe.subscriptions!.retrieve(subscriptionId)) as Record<string, unknown>;
    const data = ((sub.items as { data?: unknown[] } | undefined)?.data ?? []) as Array<{ id: string; quantity?: number; price?: { id?: string } | string }>;
    return { sub, items: data.map((i) => ({ id: i.id, priceId: typeof i.price === 'string' ? i.price : i.price?.id ?? '', quantity: i.quantity ?? 1 })) };
  }

  async setPlanQuantity(subscriptionId: string, plan: Plan, messages: number): Promise<void> {
    await this.assertPlanPrices(plan);
    const { base, unit } = this.priceIds(plan);
    const units = planUnits(messages);
    const { items } = await this.subscriptionItems(subscriptionId);
    const unitItem = items.find((i) => i.priceId === unit);
    // A subscription from before the change holds one old price: its items are replaced by the base and the unit.
    const next: Stripe.SubscriptionUpdateParams.Item[] = unitItem && items.some((i) => i.priceId === base)
      ? [{ id: unitItem.id, quantity: units }]
      : [...items.map((i) => ({ id: i.id, deleted: true as const })), { price: base, quantity: 1 }, { price: unit, quantity: units }];
    // no proration: nothing is charged or credited now, and the renewal date does not move
    await this.stripe.subscriptions!.update!(subscriptionId, { items: next, proration_behavior: 'none' });
  }

  async chargePlanChange(input: { customerId: string; subscriptionId: string; amountCents: number; description: string; change: PlanChangeTag }): Promise<{ status: 'paid'; invoiceId: string } | { status: 'failed'; reason: 'declined' | 'authentication_required' | 'no_card' }> {
    if (!Number.isInteger(input.amountCents) || input.amountCents <= 0) throw new Error(`plan change: the amount must be a whole number of cents above zero, got ${input.amountCents}`);
    await this.assertPlanPrices(input.change.interval === 'year' ? 'annual' : 'monthly');
    const { sub } = await this.subscriptionItems(input.subscriptionId);
    const pm = sub.default_payment_method as string | { id?: string } | null | undefined;
    const paymentMethod = typeof pm === 'string' ? pm : pm?.id;
    if (!paymentMethod) return { status: 'failed', reason: 'no_card' };
    const metadata: Record<string, string> = {
      tovira_plan_change: '1', tovira_user_id: input.change.userId, to_messages: String(input.change.toMessages), plan_interval: input.change.interval,
      start: input.change.start, ...(input.change.effectiveAt !== undefined ? { effective_at: String(input.change.effectiveAt) } : {}),
    };
    // One invoice for exactly this amount: not attached to the subscription, so it never touches the renewal.
    const invoice = await this.stripe.invoices.create!({ customer: input.customerId, currency: PRICE_CURRENCY, auto_advance: false, collection_method: 'charge_automatically', pending_invoice_items_behavior: 'exclude', description: input.description, metadata });
    const abandon = async (finalized: boolean): Promise<void> => {
      try { await (finalized ? this.stripe.invoices.voidInvoice!(invoice.id) : this.stripe.invoices.del!(invoice.id)); } catch (err) { console.warn(`[billing][P96] could not cancel plan-change invoice ${invoice.id}`, err instanceof Error ? err.message : err); }
    };
    let finalized = false;
    try {
      await this.stripe.invoiceItems!.create({ customer: input.customerId, invoice: invoice.id, amount: input.amountCents, currency: PRICE_CURRENCY, description: input.description });
      await this.stripe.invoices.finalizeInvoice!(invoice.id, { auto_advance: false });
      finalized = true;
      const paid = await this.stripe.invoices.pay(invoice.id, { payment_method: paymentMethod, off_session: true });
      if (paid.status === 'paid') return { status: 'paid', invoiceId: invoice.id };
      await abandon(true);
      return { status: 'failed', reason: 'declined' };
    } catch (err) {
      await abandon(finalized);
      const code = (err as { code?: string; raw?: { code?: string } })?.code ?? (err as { raw?: { code?: string } })?.raw?.code;
      if (code === 'authentication_required' || code === 'invoice_payment_intent_requires_action') return { status: 'failed', reason: 'authentication_required' };
      if (err instanceof Error && 'type' in err) return { status: 'failed', reason: 'declined' };
      throw err; // a genuinely unexpected error (network, a bug): let it surface; nothing was changed
    }
  }

  async scheduleSwitchToYearly(subscriptionId: string, messages: number): Promise<{ scheduleId: string; effectiveAt: number }> {
    await this.assertPlanPrices('annual');
    const { base, unit } = this.priceIds('annual');
    const units = planUnits(messages);
    const sched = (await this.stripe.subscriptionSchedules!.create({ from_subscription: subscriptionId })) as { id: string; phases: Array<{ start_date: number; end_date: number; items: Array<{ price: string | { id: string }; quantity?: number }> }> };
    const current = sched.phases[0]!;
    try {
      await this.stripe.subscriptionSchedules!.update(sched.id, {
        end_behavior: 'release',
        proration_behavior: 'none',
        phases: [
          { start_date: current.start_date, end_date: current.end_date, proration_behavior: 'none', items: current.items.map((i) => ({ price: typeof i.price === 'string' ? i.price : i.price.id, quantity: i.quantity ?? 1 })) },
          { start_date: current.end_date, proration_behavior: 'none', items: [{ price: base, quantity: 1 }, { price: unit, quantity: units }] },
        ],
      });
    } catch (err) {
      await this.stripe.subscriptionSchedules!.release(sched.id).catch(() => undefined); // leave the subscription as it was
      throw err;
    }
    return { scheduleId: sched.id, effectiveAt: current.end_date * 1000 };
  }

  async releaseSchedule(scheduleId: string): Promise<void> {
    await this.stripe.subscriptionSchedules!.release(scheduleId);
  }

  /** [P29] Run `call` with the stored customer; if Stripe can't find that customer in this mode (a test-mode
   *  id after the switch to live, or a deleted one), create a fresh customer and retry ONCE. Returns the
   *  customer id actually used, so the caller stores the replacement. Any other error propagates. */
  private async withCustomer<T>(existing: string | undefined, create: () => Promise<string>, call: (customerId: string) => Promise<T>): Promise<{ result: T; customerId: string }> {
    const customerId = existing ?? (await create());
    try {
      return { result: await call(customerId), customerId };
    } catch (err) {
      if (!existing || !isMissingCustomer(err)) throw err;
      const fresh = await create();
      console.warn(`[billing][P29] stored Stripe customer ${existing} does not exist in this mode — created ${fresh} and retried`);
      return { result: await call(fresh), customerId: fresh };
    }
  }

  /** metadata: only the Tovira user id (always, so an invoice traces back without matching on email)
   *  and an optional company. NO other PII is sent — email + name are the invoice essentials. */
  private metadataFor(userId: string, company?: string): Record<string, string> {
    return { tovira_user_id: userId, ...(company ? { company } : {}) };
  }

  async createCheckoutSession(
    userId: string,
    email: string,
    plan: Plan,
    messages: number,
    details: CustomerDetails & { existingCustomerId?: string; collectTaxId?: boolean } = {},
  ): Promise<StripeCheckout> {
    // [P96 · owner, Prompt 91] "A subscription is the base price plus the unit price with quantity = messages / 100."
    const units = planUnits(messages); // throws for a number that may not be sold
    // [PAY-04] Verify the prices BEFORE creating a customer or a session, so a wrong price can never charge a rep.
    await this.assertPlanPrices(plan);
    const { base, unit } = this.priceIds(plan);
    const planMeta = { tovira_user_id: userId, plan_messages: String(messages), plan_interval: this.planInterval(plan) };
    // Create (or reuse) a customer that carries the name + the user-id metadata, so the generated
    // invoice has a name on it and traces back to the account — a bare customer_email has neither.
    const newCustomer = async () => (await this.stripe.customers.create({
      email: email || undefined,
      ...(details.name ? { name: details.name } : {}),
      metadata: this.metadataFor(userId, details.company),
    })).id;
    const { result: session, customerId } = await this.withCustomer(details.existingCustomerId, newCustomer, (customerId) => this.stripe.checkout.sessions.create({
      mode: 'subscription',
      line_items: [{ price: base, quantity: 1 }, { price: unit, quantity: units }],
      customer: customerId,
      client_reference_id: userId,
      // the plan the rep chose, carried so the webhook and the success page store exactly what was paid for
      metadata: planMeta,
      subscription_data: { metadata: planMeta },
      // [PROMO-CODES] Let Stripe-hosted Checkout accept a promotion code and ENFORCE it — validity,
      // expiry, max_redemptions, and duration:forever all live in Stripe. We never accept or forward
      // a code ourselves, so a bad/exhausted code is rejected inline by Stripe and the rep can still
      // subscribe at full price; nothing here can block the purchase. The discount then flows through
      // to the invoice total (post-discount), which is what our VAT decomposition reads.
      allow_promotion_codes: true,
      // [VAT-INVOICE] when VAT is registered, collect the customer's TRN AND require a billing
      // address — the country is what decides UAE-taxed vs non-UAE zero-rated, and our frozen
      // invoice_tax record reads it from invoice.customer_address. Without this the country is
      // usually unknown, which defaults to UAE/taxed and would wrongly tax export customers.
      ...(details.collectTaxId ? { tax_id_collection: { enabled: true }, billing_address_collection: 'required' as const } : {}),
      // [BILL-13] Carry the plan onto the success page so it can name it ("subscribed to the Yearly plan").
      // [P14-2] Also carry session_id so the page can confirm THIS payment server-side (safety net for a
      // delayed/lost webhook). Stripe substitutes {CHECKOUT_SESSION_ID} on redirect.
      success_url: `${this.opts.successUrl}${this.opts.successUrl.includes('?') ? '&' : '?'}plan=${plan}&messages=${messages}&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: this.opts.cancelUrl,
    }));
    return { url: session.url ?? '', sessionId: session.id, customerId };
  }

  async createTopUpCheckout(
    userId: string,
    email: string,
    topUpOptionId: string,
    amountCents: number,
    details: { existingCustomerId?: string; productName?: string } = {},
  ): Promise<StripeCheckout> {
    if (!Number.isInteger(amountCents) || amountCents <= 0) throw new Error(`pack ${topUpOptionId}: the amount must be a whole number of cents, got ${amountCents}`);
    const newCustomer = async () => (await this.stripe.customers.create({ email: email || undefined, metadata: this.metadataFor(userId) })).id;
    const { result: session, customerId } = await this.withCustomer(details.existingCustomerId, newCustomer, (customerId) => this.stripe.checkout.sessions.create({
      mode: 'payment',
      line_items: [{
        quantity: 1,
        price_data: {
          // [P92 · owner, Prompt 89] packs are charged in US dollars; the amount is the server's, in whole cents
          currency: PRICE_CURRENCY,
          unit_amount: amountCents,
          product_data: { name: details.productName ?? `Tovira extra usage (${topUpOptionId})` }, // [P37] e.g. "Tovira extra usage: +50%"
        },
      }],
      customer: customerId,
      client_reference_id: userId,
      // The webhook credits the right allowance by reading this metadata. On the session AND the
      // payment_intent so it survives either event shape.
      metadata: { tovira_user_id: userId, topup_option_id: topUpOptionId },
      payment_intent_data: { metadata: { tovira_user_id: userId, topup_option_id: topUpOptionId } },
      // [BILL-13] Same return page, tagged so it reads "top-up added" (not "subscribed") and skips the
      // subscription-active poll — a top-up doesn't change subscription status.
      success_url: `${this.opts.successUrl}${this.opts.successUrl.includes('?') ? '&' : '?'}topup=1&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: this.opts.cancelUrl,
    }));
    return { url: session.url ?? '', sessionId: session.id, customerId };
  }

  async updateCustomer(customerId: string, details: CustomerDetails): Promise<void> {
    try {
      await this.stripe.customers.update(customerId, {
        ...(details.name !== undefined ? { name: details.name } : {}),
        // metadata updates MERGE in Stripe, so this sets company without dropping tovira_user_id.
        ...(details.company !== undefined ? { metadata: { company: details.company } } : {}),
      });
    } catch (err) {
      // [P29] A test-mode (or deleted) customer can't be synced — nothing to update; the name is saved in the
      // app and the next checkout's fresh customer carries it. Never fail the Settings save over it.
      if (!isMissingCustomer(err)) throw err;
      console.warn(`[billing][P29] name sync skipped: Stripe customer ${customerId} does not exist in this mode`);
    }
  }

  /** [BILLING-DUNNING · D6] Off-session daily retry. A decline/3DS is NOT exceptional here — map Stripe's
   *  error code to a result; only unexpected (non-StripeError) failures propagate. */
  async payInvoice(invoiceId: string): Promise<'paid' | 'authentication_required' | 'failed'> {
    try {
      const inv = await this.stripe.invoices.pay(invoiceId, { off_session: true });
      return inv.status === 'paid' ? 'paid' : 'failed';
    } catch (err) {
      const code = (err as { code?: string; raw?: { code?: string } })?.code ?? (err as { raw?: { code?: string } })?.raw?.code;
      if (code === 'authentication_required') return 'authentication_required';
      // card_declined / insufficient_funds / etc. → a hard failure the retry schedule keeps trying.
      if (err instanceof Error && 'type' in err) return 'failed';
      throw err; // a genuinely unexpected error (network/bug) — let it surface
    }
  }

  /** [TASK 3] Stripe-hosted Customer Portal: cancel at period end, update the card, invoice history. The
   *  behaviours shown are configured in the Stripe Dashboard (Billing → Customer portal), not here. */
  async createPortalSession(customerId: string, returnUrl: string, owner?: { userId: string; email: string }): Promise<{ url: string; customerId?: string }> {
    // [P29] A stored test-mode customer → a fresh customer in this mode (only when we know whose it is).
    const newCustomer = async () => (await this.stripe.customers.create({ email: owner?.email || undefined, metadata: this.metadataFor(owner!.userId) })).id;
    const open = (customer: string) => this.stripe.billingPortal.sessions.create({ customer, return_url: returnUrl });
    if (!owner) return { url: (await open(customerId)).url };
    const { result, customerId: used } = await this.withCustomer(customerId, newCustomer, open);
    return { url: result.url, ...(used !== customerId ? { customerId: used } : {}) };
  }

  constructEvent(payload: string, signature: string): StripeWebhookEvent | null {
    let event: Stripe.Event;
    try {
      event = this.stripe.webhooks.constructEvent(payload, signature, this.opts.webhookSecret);
    } catch {
      return null; // invalid/forged signature
    }
    const obj = event.data.object as unknown as Record<string, unknown>;
    // [P44-3] The billing period is the SUBSCRIPTION's (seconds → ms below): on its first item since API 2025-03-31,
    // else the legacy top-level field. An invoice's own period_start/period_end are NEVER read as the subscription
    // period: Stripe documents them as looking back one period on a renewal (reproduced with a test clock).
    const isSubscription = obj.object === 'subscription' || event.type.startsWith('customer.subscription.');
    const { start: periodStartSec, end: periodEndSec } = isSubscription ? subscriptionPeriodSec(obj) : { start: undefined, end: undefined };
    // [VAT] invoice fields on invoice.* events: id, total (fils = Stripe's smallest-unit amount),
    // the customer's country (for zero-rating), and the supply date.
    const isInvoice = event.type.startsWith('invoice.');
    const custAddr = obj.customer_address as { country?: unknown } | null | undefined;
    const totalMinor = typeof obj.total === 'number' ? obj.total : typeof obj.amount_paid === 'number' ? obj.amount_paid : undefined;
    const createdSec = typeof obj.created === 'number' ? obj.created : undefined;
    // [USAGE-ALLOWANCE · D12] checkout mode + the top-up option id (session or payment_intent metadata).
    const meta = (obj.metadata as Record<string, unknown> | null | undefined) ?? undefined;
    const topUpOptionId = meta && typeof meta.topup_option_id === 'string' ? meta.topup_option_id : undefined;
    const mode = obj.mode === 'payment' || obj.mode === 'subscription' ? obj.mode : undefined;
    // [BILLING-DUNNING · ruling 2] On invoice.payment_failed: the hosted page (pay + 3DS) and the failure
    // code. Stripe puts the decline code on the invoice's last_finalization_error, or on the attached
    // PaymentIntent's last_payment_error; 'authentication_required' means 3DS is needed.
    const hostedInvoiceUrl = typeof obj.hosted_invoice_url === 'string' ? obj.hosted_invoice_url : undefined;
    // [P44-2] revenue: the invoice line's service period (the top-level period looks back one period on renewal),
    // and a completed Checkout session's id + amount paid.
    const firstLine = ((obj.lines as { data?: unknown[] } | undefined)?.data?.[0] ?? undefined) as { period?: { start?: unknown } } | undefined;
    const linePeriodStartSec = typeof firstLine?.period?.start === 'number' ? firstLine.period.start : undefined;
    const linePeriodEndSec = typeof (firstLine?.period as { end?: unknown } | undefined)?.end === 'number' ? (firstLine!.period as { end: number }).end : undefined;
    const isCheckout = event.type === 'checkout.session.completed';
    const finErr = obj.last_finalization_error as { code?: unknown } | null | undefined;
    const payErr = (obj.last_payment_error ?? (obj.payment_intent as { last_payment_error?: unknown } | undefined)?.last_payment_error) as { code?: unknown } | null | undefined;
    const paymentFailureCode = typeof payErr?.code === 'string' ? payErr.code : typeof finErr?.code === 'string' ? finErr.code : undefined;
    // [P96] the plan a subscription checkout was opened for, and the tag of a plan-raise invoice (both set by the server)
    const plan = planFromMeta(meta);
    const planChange = isInvoice ? planChangeFromMeta(meta) : undefined;
    return {
      id: event.id,
      type: event.type,
      userId: typeof obj.client_reference_id === 'string' ? obj.client_reference_id
        : meta && typeof meta.tovira_user_id === 'string' ? meta.tovira_user_id : undefined,
      customerId: typeof obj.customer === 'string' ? obj.customer : undefined,
      subscriptionId: typeof obj.subscription === 'string' ? obj.subscription : isSubscription && typeof obj.id === 'string' ? obj.id : undefined,
      ...(periodEndSec !== undefined ? { currentPeriodEnd: periodEndSec * 1000 } : {}),
      ...(periodStartSec !== undefined ? { currentPeriodStart: periodStartSec * 1000 } : {}),
      ...(isInvoice && typeof obj.id === 'string' ? { invoiceId: obj.id } : {}),
      ...(isInvoice && totalMinor !== undefined ? { invoiceTotalFils: totalMinor } : {}),
      ...(isInvoice && custAddr && typeof custAddr.country === 'string' ? { invoiceCountry: custAddr.country } : {}),
      ...(isInvoice && createdSec !== undefined ? { invoiceIssuedAtMs: createdSec * 1000 } : {}),
      ...(mode ? { mode } : {}),
      ...(topUpOptionId ? { topUpOptionId } : {}),
      ...(hostedInvoiceUrl ? { hostedInvoiceUrl } : {}),
      ...(isInvoice && typeof obj.currency === 'string' ? { invoiceCurrency: obj.currency } : {}),
      ...(isInvoice && linePeriodStartSec !== undefined ? { invoiceLinePeriodStart: linePeriodStartSec * 1000 } : {}),
      ...(isInvoice && linePeriodEndSec !== undefined ? { invoiceLinePeriodEnd: linePeriodEndSec * 1000 } : {}),
      ...(isSubscription && typeof obj.cancel_at_period_end === 'boolean' ? { cancelAtPeriodEnd: obj.cancel_at_period_end } : {}),
      ...(isCheckout && typeof obj.id === 'string' ? { checkoutSessionId: obj.id } : {}),
      ...(isCheckout && typeof obj.amount_total === 'number' ? { amountTotalFils: obj.amount_total } : {}),
      ...(isCheckout && typeof obj.currency === 'string' ? { checkoutCurrency: obj.currency } : {}),
      ...(paymentFailureCode ? { paymentFailureCode } : {}),
      ...(isCheckout && plan ? plan : {}),
      ...(planChange ? { planChange } : {}),
    };
  }

  // [P14-2] Server-side success confirmation. A session is 'paid' when Stripe reports payment_status
  // 'paid' (or 'no_payment_required') / status 'complete'. The id ties back to our user via
  // client_reference_id (set at checkout). Returns null when Stripe can't find/parse the session.
  async retrieveCheckoutSession(sessionId: string): Promise<CheckoutSessionInfo | null> {
    if (!sessionId) return null;
    try {
      const s = await this.stripe.checkout.sessions.retrieve(sessionId);
      const customerId = typeof s.customer === 'string' ? s.customer : s.customer?.id ?? null;
      const subscriptionId = typeof s.subscription === 'string' ? s.subscription : s.subscription?.id ?? null;
      const paid = s.payment_status === 'paid' || s.payment_status === 'no_payment_required' || s.status === 'complete';
      const topUpOptionId = s.metadata && typeof s.metadata.topup_option_id === 'string' ? s.metadata.topup_option_id : undefined;
      return {
        userId: s.client_reference_id ?? null,
        paid,
        mode: s.mode === 'payment' ? 'payment' : 'subscription',
        customerId,
        subscriptionId,
        ...(topUpOptionId ? { topUpOptionId } : {}),
        ...(planFromMeta(s.metadata ?? undefined) ?? {}),
      };
    } catch {
      return null; // unknown / invalid session id
    }
  }
}

/** [P96] The plan in a checkout's metadata: a whole number of messages and 'month' or 'year'; else nothing. */
function planFromMeta(meta: Record<string, unknown> | undefined): { planMessages: number; planInterval: PlanInterval } | undefined {
  const n = meta && typeof meta.plan_messages === 'string' ? Number(meta.plan_messages) : Number.NaN;
  const interval = meta?.plan_interval;
  return Number.isInteger(n) && n > 0 && (interval === 'month' || interval === 'year') ? { planMessages: n, planInterval: interval } : undefined;
}
/** [P96] The tag of a plan-raise invoice; undefined for any other invoice. */
function planChangeFromMeta(meta: Record<string, unknown> | undefined): PlanChangeTag | undefined {
  if (!meta || meta.tovira_plan_change !== '1' || typeof meta.tovira_user_id !== 'string') return undefined;
  const to = Number(meta.to_messages);
  const interval = meta.plan_interval;
  if (!Number.isInteger(to) || (interval !== 'month' && interval !== 'year')) return undefined;
  const effectiveAt = typeof meta.effective_at === 'string' ? Number(meta.effective_at) : undefined;
  return { userId: meta.tovira_user_id, toMessages: to, interval, start: meta.start === 'next' ? 'next' : 'now', ...(effectiveAt !== undefined && Number.isFinite(effectiveAt) ? { effectiveAt } : {}) };
}
