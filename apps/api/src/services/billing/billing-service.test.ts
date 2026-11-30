import { describe, it, expect, vi } from 'vitest';
import { BillingService } from './billing-service.js';
import { InMemorySubscriptionRepository, InMemoryTrialGrantRepository, InMemoryWebhookEventRepository } from '../../adapters/billing/in-memory.js';
import { StubStripeGateway } from '../../adapters/billing/stub-stripe.js';
import { VatPolicy } from './vat.js';
import { InMemoryInvoiceTaxRepository } from '../../adapters/billing/in-memory-invoice-tax-repository.js';
import type { InvoiceTaxRepository } from '../../ports/invoice-tax-repository.js';

const NOW = Date.parse('2026-07-09T00:00:00Z');
const DAY = 24 * 60 * 60 * 1000;

function make() {
  const subs = new InMemorySubscriptionRepository();
  const trials = new InMemoryTrialGrantRepository();
  const events = new InMemoryWebhookEventRepository();
  const stripe = new StubStripeGateway('whsec_test');
  const billing = new BillingService(subs, trials, events, stripe, 14); // [TRIAL-14] flat 14-day trial
  return { subs, trials, events, billing, stripe };
}
const evt = (o: object) => JSON.stringify(o);

// [BILLING-ANCHOR · D1/D2] The cycle anchors at the PAYMENT MOMENT. The app never computes renewal
// dates — Stripe sends the anchored period on the webhook (same day+time next month / next year) and the
// app stores and surfaces it verbatim. The usage-allowance window follows the SAME anchor (periodStart).
describe('[BILLING-ANCHOR · D1/D2] cycle + allowance anchor at payment time', () => {
  const PAID = Date.parse('2026-07-09T14:23:00Z'); // the exact payment instant
  const MONTHLY_END = Date.parse('2026-08-09T14:23:00Z'); // Stripe: same day + time next month
  const ANNUAL_END = Date.parse('2027-07-09T14:23:00Z'); // Stripe: same day + time next year

  it('monthly: stores and surfaces Stripe\'s anchored period verbatim (renewsAt = next month, same time)', async () => {
    const { billing } = make();
    await billing.onSignup('u', 'rep@x.com', PAID);
    await billing.handleWebhook(evt({ id: 'evt_m', type: 'checkout.session.completed', mode: 'subscription', userId: 'u', customerId: 'cus_u', subscriptionId: 'sub_u', currentPeriodStart: PAID, currentPeriodEnd: MONTHLY_END }), 'whsec_test');
    const e = await billing.entitlement('u', PAID + DAY);
    expect(e.status).toBe('active');
    expect(e.periodStart).toBe(PAID); // anchored at the payment moment
    expect(e.renewsAt).toBe(MONTHLY_END); // same day + time next month, straight from Stripe
  });

  it('annual: renewsAt is the same day + time next year, straight from Stripe', async () => {
    const { billing } = make();
    await billing.onSignup('u', 'rep@x.com', PAID);
    await billing.handleWebhook(evt({ id: 'evt_a', type: 'checkout.session.completed', mode: 'subscription', userId: 'u', customerId: 'cus_u', currentPeriodStart: PAID, currentPeriodEnd: ANNUAL_END }), 'whsec_test');
    const e = await billing.entitlement('u', PAID + DAY);
    expect(e.periodStart).toBe(PAID);
    expect(e.renewsAt).toBe(ANNUAL_END);
  });

  it('paying mid-trial ends the trial at that moment and starts the paid period then', async () => {
    const { billing } = make();
    await billing.onSignup('u', 'rep@x.com', NOW); // trialing, 14-day window
    const payMidTrial = NOW + 5 * DAY;
    expect((await billing.entitlement('u', payMidTrial)).status).toBe('trialing');
    await billing.handleWebhook(evt({ id: 'evt_t', type: 'checkout.session.completed', mode: 'subscription', userId: 'u', customerId: 'cus_u', currentPeriodStart: payMidTrial, currentPeriodEnd: payMidTrial + 30 * DAY }), 'whsec_test');
    const e = await billing.entitlement('u', payMidTrial);
    expect(e.status).toBe('active'); // trial ended the moment they paid
    expect(e.periodStart).toBe(payMidTrial); // the paid period starts at the payment instant, not the trial start
  });

  it('D2: the allowance window resets on the billing ANCHOR DAY (from periodStart), not the calendar 1st', async () => {
    const { allowanceWindow } = await import('../spend/ai-period.js');
    const w = allowanceWindow({ status: 'active', trialEndsAt: 0, renewsAt: MONTHLY_END, periodStart: PAID }, PAID + DAY);
    expect(w.anchorDay).toBe(new Date(PAID).getUTCDate()); // resets on the 9th (the payment day), not the 1st
    expect(w.startMs).toBe(Date.UTC(2026, 6, 9)); // this window opened on the anchor day of the current month
    expect(w.startMs).not.toBe(Date.UTC(2026, 6, 1)); // NOT the calendar month start
  });
});

describe('[P5-1 · TRIAL-14] free trial (flat 14 days, no usage gate)', () => {
  it('a trial started today grants full access and expires on day 14', async () => {
    const { billing } = make();
    await billing.onSignup('u', 'rep@x.com', NOW);
    const e = await billing.entitlement('u', NOW);
    expect(e.entitled).toBe(true);
    expect(e.status).toBe('trialing');
    expect(e.trialEndsAt).toBe(NOW + 14 * DAY); // flat 14 days
    // Still trialing at day 13; expired at day 15 — the window is exactly 14 days.
    expect((await billing.entitlement('u', NOW + 13 * DAY)).entitled).toBe(true);
  });

  // NEGATIVE: day 15 unpaid → locked (the flat window ended on day 14).
  it('locks access after the 14-day trial ends with no payment', async () => {
    const { billing } = make();
    await billing.onSignup('u', 'rep@x.com', NOW);
    const e = await billing.entitlement('u', NOW + 15 * DAY);
    expect(e.entitled).toBe(false);
    expect(e.status).toBe('trial_expired');
  });

  // [TRIAL-14] An in-flight trial created under the OLD 7-day rule is NEITHER retroactively shortened
  // NOR silently extended when the length changes to 14 — the stored trialEndsAt is authoritative and
  // is never recomputed. (onSignup stamps the end once; entitlement only reads it.)
  it('does not retroactively change an in-flight trial created under the old 7-day rule', async () => {
    const subs = new InMemorySubscriptionRepository();
    const trials = new InMemoryTrialGrantRepository();
    const stripe = new StubStripeGateway('whsec_test');
    // A subscription created while the trial was 7 days: its end is NOW + 7d, stored.
    const billing7 = new BillingService(subs, trials, new InMemoryWebhookEventRepository(), stripe, 7);
    await billing7.onSignup('legacy', 'old@x.com', NOW);
    const original = (await billing7.entitlement('legacy', NOW)).trialEndsAt;
    expect(original).toBe(NOW + 7 * DAY);

    // The service is now 14-day, sharing the same store. Reading the in-flight trial does NOT move it.
    const billing14 = new BillingService(subs, trials, new InMemoryWebhookEventRepository(), stripe, 14);
    expect((await billing14.entitlement('legacy', NOW)).trialEndsAt).toBe(original); // unchanged: not 14d, not shortened
    // And it still expires on its ORIGINAL day 7, not a silently-extended day 14.
    expect((await billing14.entitlement('legacy', NOW + 8 * DAY)).entitled).toBe(false);
  });

  // NEGATIVE: deleting/recreating an account doesn't grant a fresh trial (anchored to the first grant).
  it('does not grant a fresh trial for a re-used email (no trial farming)', async () => {
    const { billing } = make();
    await billing.onSignup('u1', 'rep@x.com', NOW);
    // "delete" u1, sign up again with the same email a week later.
    await billing.onSignup('u2', 'REP@x.com', NOW + 7 * DAY);
    // Anchored to the FIRST grant (ends NOW+14d), so it's expired by NOW+15d — a fresh trial from the
    // re-signup would still be active (NOW+7d+14d = NOW+21d). Expired here proves no fresh window.
    expect((await billing.entitlement('u2', NOW + 15 * DAY)).entitled).toBe(false);
  });
});

describe('[P5-2] billing via webhooks (source of truth)', () => {
  it('activates only on the webhook, not on a client success redirect', async () => {
    const { billing } = make();
    await billing.onSignup('u', 'rep@x.com', NOW);
    await billing.checkout('u', 'rep@x.com', 'monthly', 10_000); // client would be redirected here
    // No webhook yet → still just trialing, NOT active.
    expect((await billing.entitlement('u', NOW)).status).toBe('trialing');

    expect(await billing.handleWebhook(evt({ id: 'e1', type: 'checkout.session.completed', userId: 'u', customerId: 'cus_1' }), 'whsec_test')).toBe(200);
    const after = await billing.entitlement('u', NOW + 30 * DAY); // even past trial, active
    expect(after.entitled).toBe(true);
    expect(after.status).toBe('active');
  });

  it('rejects an invalid webhook signature (400)', async () => {
    const { billing } = make();
    expect(await billing.handleWebhook(evt({ id: 'e1', type: 'checkout.session.completed', userId: 'u' }), 'wrong-sig')).toBe(400);
  });

  it('processes a replayed webhook idempotently', async () => {
    const { billing, subs } = make();
    await billing.onSignup('u', 'rep@x.com', NOW);
    const payload = evt({ id: 'e1', type: 'checkout.session.completed', userId: 'u', customerId: 'cus_1' });
    await billing.handleWebhook(payload, 'whsec_test');
    await billing.handleWebhook(payload, 'whsec_test'); // replay
    expect((await subs.get('u'))!.status).toBe('active'); // no double-provision, still active
  });

  it('enters payment_failed on a failed charge; a CLEAN cancel (no failed-payment clock) downgrades to canceled', async () => {
    const { billing } = make();
    await billing.onSignup('u', 'rep@x.com', NOW);
    await billing.handleWebhook(evt({ id: 'a', type: 'checkout.session.completed', userId: 'u', customerId: 'cus_1' }), 'whsec_test');
    await billing.handleWebhook(evt({ id: 'b', type: 'invoice.payment_failed', customerId: 'cus_1' }), 'whsec_test');
    expect((await billing.entitlement('u', NOW)).status).toBe('payment_failed'); // D3: the failed-payment state
    // Recover, then a deliberate cancel with no running clock → canceled (the ordinary end-of-subscription).
    await billing.handleWebhook(evt({ id: 'r', type: 'invoice.payment_succeeded', customerId: 'cus_1' }), 'whsec_test');
    await billing.handleWebhook(evt({ id: 'c', type: 'customer.subscription.deleted', customerId: 'cus_1' }), 'whsec_test');
    expect((await billing.entitlement('u', NOW)).status).toBe('canceled');
  });

  // [BILLING-DUNNING · ruling 1] We end subscriptions at day 30 — never depend on Stripe cancelling. A
  // delete that arrives WHILE the failed-payment clock is still running is NOT treated as ended/canceled;
  // it is ops-alerted and the account stays payment_failed. MUTATION-PROVEN (guard, below the make()):
  it('GUARD: a subscription.deleted before day 30 does NOT end the account — it alerts ops and stays payment_failed', async () => {
    const subs = new InMemorySubscriptionRepository();
    const ops = vi.fn();
    const billing = new BillingService(subs, new InMemoryTrialGrantRepository(), new InMemoryWebhookEventRepository(), new StubStripeGateway('whsec_test'), 14, undefined, undefined, undefined, () => NOW, ops);
    await billing.onSignup('u', 'rep@x.com', NOW);
    await billing.handleWebhook(evt({ id: 'a', type: 'checkout.session.completed', userId: 'u', customerId: 'cus_1' }), 'whsec_test');
    await billing.handleWebhook(evt({ id: 'b', type: 'invoice.payment_failed', customerId: 'cus_1' }), 'whsec_test');
    await billing.handleWebhook(evt({ id: 'c', type: 'customer.subscription.deleted', customerId: 'cus_1' }), 'whsec_test');
    expect((await billing.entitlement('u', NOW)).status).toBe('payment_failed'); // NOT canceled/ended
    expect(ops).toHaveBeenCalledWith('stripe_cancelled_before_day30', expect.objectContaining({ userId: 'u' }));
  });
});

// [P14-2] A paid checkout must register even when the account has NO subscription row — subs.update is a
// no-op without a row, so a rep who reached checkout with no row (e.g. a pre-P14-0 invited rep) would pay
// and never activate. The webhook now creates the row if missing.
describe('[P14-2] payment registers even with no pre-existing subscription row', () => {
  it('a checkout.session.completed for a user with NO subscription row still activates (webhook upsert)', async () => {
    const { billing } = make();
    expect((await billing.entitlement('u', NOW)).status).toBe('none'); // no onSignup → no row at all
    expect(await billing.handleWebhook(evt({ id: 'e1', type: 'checkout.session.completed', userId: 'u', customerId: 'cus_1' }), 'whsec_test')).toBe(200);
    const after = await billing.entitlement('u', NOW);
    expect(after.status).toBe('active');
    expect(after.entitled).toBe(true);
  });
});

// [P14-2] The /billing/success safety net. If the webhook is delayed or lost, the rep lands back on the
// app and we confirm the payment server-side by retrieving the session from Stripe — but ONLY a PAID
// session that belongs to THIS user may activate (never trust the return URL). Idempotent with the webhook.
describe('[P14-2] confirmCheckoutSession — server-side success confirmation', () => {
  it('activates from a PAID session belonging to the user, even if the webhook never arrived', async () => {
    const { billing, stripe } = make();
    await billing.onSignup('u', 'rep@x.com', NOW);
    const { sessionId } = await stripe.createCheckoutSession('u', 'rep@x.com', 'monthly', 10_000);
    const r = await billing.confirmCheckoutSession('u', sessionId);
    expect(r.paid).toBe(true);
    expect(r.entitlement.status).toBe('active');
  });

  it('works even with no subscription row (creates it) — the exact missed-webhook + pre-P14-0 case', async () => {
    const { billing, stripe } = make();
    const { sessionId } = await stripe.createCheckoutSession('u', 'rep@x.com', 'monthly', 10_000);
    const r = await billing.confirmCheckoutSession('u', sessionId);
    expect(r.paid).toBe(true);
    expect(r.entitlement.status).toBe('active');
  });

  it('NEVER activates or claims payment for a session belonging to ANOTHER user', async () => {
    const { billing, stripe } = make();
    const other = await stripe.createCheckoutSession('attacker', 'a@x.com', 'monthly', 10_000);
    const r = await billing.confirmCheckoutSession('victim', other.sessionId);
    expect(r.paid).toBe(false);
    expect(r.entitlement.status).toBe('none'); // victim is untouched
  });

  it('does not activate for an unpaid/incomplete session', async () => {
    const { billing } = make();
    const r = await billing.confirmCheckoutSession('u', 'cs_unpaid_u');
    expect(r.paid).toBe(false);
    expect(r.entitlement.status).toBe('none');
  });

  it('an unknown session id is not paid and activates nothing', async () => {
    const { billing } = make();
    const r = await billing.confirmCheckoutSession('u', 'cs_not_a_real_session');
    expect(r.paid).toBe(false);
    expect(r.entitlement.status).toBe('none');
  });

  it('is idempotent — repeated confirms keep the account active', async () => {
    const { billing, stripe } = make();
    const { sessionId } = await stripe.createCheckoutSession('u', 'rep@x.com', 'monthly', 10_000);
    await billing.confirmCheckoutSession('u', sessionId);
    const r = await billing.confirmCheckoutSession('u', sessionId);
    expect(r.paid).toBe(true);
    expect(r.entitlement.status).toBe('active');
  });
});

describe('[P5-2] renewal date (from the webhook, source of truth)', () => {
  const RENEW = Date.parse('2026-09-14T00:00:00Z');
  // [P44 · owner] the period comes from the SUBSCRIPTION Stripe holds (a checkout session carries none of its own)
  it('stores current_period_end from the activation webhook and exposes it as renewsAt', async () => {
    const { billing, stripe } = make();
    await billing.onSignup('u', 'rep@x.com', NOW);
    stripe.setSubscriptionPeriod('sub_1', RENEW - 31 * DAY, RENEW);
    await billing.handleWebhook(evt({ id: 'e1', type: 'checkout.session.completed', userId: 'u', customerId: 'cus_1', subscriptionId: 'sub_1' }), 'whsec_test');
    expect((await billing.entitlement('u', NOW)).renewsAt).toBe(RENEW);
  });

  // [P44 · owner] a renewal invoice's period is its LINE's (Stripe's top-level invoice period looks back one period)
  it('advances renewsAt on a renewal invoice (the webhook is the source of truth)', async () => {
    const { billing, stripe } = make();
    await billing.onSignup('u', 'rep@x.com', NOW);
    stripe.setSubscriptionPeriod('sub_1', RENEW - 31 * DAY, RENEW);
    await billing.handleWebhook(evt({ id: 'e1', type: 'checkout.session.completed', userId: 'u', customerId: 'cus_1', subscriptionId: 'sub_1' }), 'whsec_test');
    const next = RENEW + 30 * DAY;
    await billing.handleWebhook(evt({ id: 'e2', type: 'invoice.payment_succeeded', customerId: 'cus_1', invoiceLinePeriodStart: RENEW, invoiceLinePeriodEnd: next }), 'whsec_test');
    const ent = await billing.entitlement('u', NOW);
    expect(ent.status).toBe('active'); // a successful renewal keeps access
    expect(ent.renewsAt).toBe(next);
  });

  // NEGATIVE: no period end in the event → renewsAt stays null. Never guess a date.
  it('leaves renewsAt null when the webhook carries no period end', async () => {
    const { billing } = make();
    await billing.onSignup('u', 'rep@x.com', NOW);
    await billing.handleWebhook(evt({ id: 'e1', type: 'checkout.session.completed', userId: 'u', customerId: 'cus_1' }), 'whsec_test');
    expect((await billing.entitlement('u', NOW)).renewsAt).toBeNull();
  });
});

describe('[BILLING-PERIOD] current_period_start — the spend-cap bucket anchor', () => {
  const START = Date.parse('2026-08-14T00:00:00Z');
  const END = Date.parse('2026-09-14T00:00:00Z');

  it('stores current_period_start from the activation webhook and exposes it as periodStart', async () => {
    const { billing } = make();
    await billing.onSignup('u', 'rep@x.com', NOW);
    await billing.handleWebhook(evt({ id: 'e1', type: 'checkout.session.completed', userId: 'u', customerId: 'cus_1', currentPeriodStart: START, currentPeriodEnd: END }), 'whsec_test');
    expect((await billing.entitlement('u', NOW)).periodStart).toBe(START);
  });

  it('a plan change starts a NEW bucket (new start) without losing the old — old start is not restored', async () => {
    const { billing } = make();
    await billing.onSignup('u', 'rep@x.com', NOW);
    await billing.handleWebhook(evt({ id: 'e1', type: 'checkout.session.completed', userId: 'u', customerId: 'cus_1', currentPeriodStart: START, currentPeriodEnd: END }), 'whsec_test');
    // Rep switches monthly → annual: Stripe issues a new period via a renewal invoice.
    const newStart = END;
    const newEnd = END + 365 * DAY;
    // [P44 · owner] the new period is the invoice LINE's (its top-level period looks back one period)
    await billing.handleWebhook(evt({ id: 'e2', type: 'invoice.payment_succeeded', customerId: 'cus_1', invoiceLinePeriodStart: newStart, invoiceLinePeriodEnd: newEnd }), 'whsec_test');
    const ent = await billing.entitlement('u', NOW);
    expect(ent.periodStart).toBe(newStart); // the anchor moved forward → the new bucket starts clean
    expect(ent.status).toBe('active');
  });

  // NEGATIVE: never invent a start. A trial has none; an event without one leaves it null.
  it('leaves periodStart null for a trialing account and when the webhook carries none', async () => {
    const { billing } = make();
    await billing.onSignup('u', 'rep@x.com', NOW);
    expect((await billing.entitlement('u', NOW)).periodStart).toBeNull(); // trialing → no paid period
    await billing.handleWebhook(evt({ id: 'e1', type: 'checkout.session.completed', userId: 'u', customerId: 'cus_1', currentPeriodEnd: END }), 'whsec_test');
    expect((await billing.entitlement('u', NOW)).periodStart).toBeNull(); // end present, start absent → not invented
  });

  it('a replayed webhook does not shift the anchor (idempotent)', async () => {
    const { billing } = make();
    await billing.onSignup('u', 'rep@x.com', NOW);
    const payload = evt({ id: 'e1', type: 'checkout.session.completed', userId: 'u', customerId: 'cus_1', currentPeriodStart: START, currentPeriodEnd: END });
    await billing.handleWebhook(payload, 'whsec_test');
    // A replay of the SAME event id (even if it somehow carried a different start) must be a no-op.
    await billing.handleWebhook(evt({ id: 'e1', type: 'checkout.session.completed', userId: 'u', customerId: 'cus_1', currentPeriodStart: START + 999 * DAY, currentPeriodEnd: END }), 'whsec_test');
    expect((await billing.entitlement('u', NOW)).periodStart).toBe(START); // unchanged
  });
});

describe('[INVOICE-DATA] the app supplies customer name + traceable metadata', () => {
  it('checkout creates a customer carrying the name (and stores it + the customer id)', async () => {
    const { billing, subs, stripe } = make();
    await billing.onSignup('u', 'rep@x.com', NOW);
    await billing.checkout('u', 'rep@x.com', 'monthly', 10_000, { name: 'Ahmed Kareem', company: 'Kareem Realty' });
    expect(stripe.customers).toHaveLength(1);
    expect(stripe.customers[0]).toMatchObject({ userId: 'u', details: { name: 'Ahmed Kareem', company: 'Kareem Realty' } });
    const s = await subs.get('u');
    expect(s?.stripeCustomerId).toBe('cus_test_u'); // stored before the webhook, so a sync can target it
    expect(s?.billingName).toBe('Ahmed Kareem');
  });

  it('a name change in Settings syncs to the Stripe customer', async () => {
    const { billing, stripe } = make();
    await billing.onSignup('u', 'rep@x.com', NOW);
    await billing.checkout('u', 'rep@x.com', 'monthly', 10_000, { name: 'Ahmed' }); // establishes the customer
    await billing.setBillingName('u', { name: 'Ahmed Al Habtoor', company: 'Al Habtoor Group' });
    expect(stripe.updates.at(-1)).toEqual({ customerId: 'cus_test_u', details: { name: 'Ahmed Al Habtoor', company: 'Al Habtoor Group' } });
  });

  it('setting a name before any customer exists stores it but does not call Stripe (checkout carries it)', async () => {
    const { billing, subs, stripe } = make();
    await billing.onSignup('u', 'rep@x.com', NOW);
    await billing.setBillingName('u', { name: 'Ahmed' });
    expect(stripe.updates).toHaveLength(0); // no customer yet → nothing to sync
    expect((await subs.get('u'))?.billingName).toBe('Ahmed');
  });
});

describe('[VAT-READY] VAT off by default; on, date-driven; the boundary is immutable', () => {
  const REG = Date.parse('2026-11-01T00:00:00Z'); // registration date
  const beforeReg = Date.parse('2026-10-15T00:00:00Z');
  const afterReg = Date.parse('2026-11-15T00:00:00Z');

  function makeVat(opts: { registered: boolean; from?: number }, invoiceTax: InvoiceTaxRepository = new InMemoryInvoiceTaxRepository()) {
    const subs = new InMemorySubscriptionRepository();
    const stripe = new StubStripeGateway('whsec_test');
    const vat = new VatPolicy({ registered: opts.registered, trn: opts.registered ? '100xxxxxxxxxxxx' : null, rate: 0.05, registeredFromMs: opts.from ?? null });
    const billing = new BillingService(subs, new InMemoryTrialGrantRepository(), new InMemoryWebhookEventRepository(), stripe, 7, undefined, vat, invoiceTax);
    return { billing, subs, stripe, invoiceTax };
  }
  const paidInvoice = (o: { id: string; total: number; country: string; at: number; customerId: string; eventId: string }) =>
    evt({ id: o.eventId, type: 'invoice.payment_succeeded', customerId: o.customerId, invoiceId: o.id, invoiceTotalFils: o.total, invoiceCountry: o.country, invoiceIssuedAtMs: o.at });

  // [VAT-INVOICE] customer TRN collection is gated on registration.
  it('collects the customer TRN at checkout ONLY when VAT is registered', async () => {
    const off = makeVat({ registered: false });
    await off.billing.onSignup('u', 'r@x.com', NOW);
    await off.billing.checkout('u', 'r@x.com', 'monthly', 10_000);
    expect(off.stripe.taxIdCollected.at(-1)).toBe(false);

    const on = makeVat({ registered: true, from: REG });
    await on.billing.onSignup('u', 'r@x.com', NOW);
    await on.billing.checkout('u', 'r@x.com', 'monthly', 10_000);
    expect(on.stripe.taxIdCollected.at(-1)).toBe(true);
  });

  it('records a UAE invoice after registration as an inclusive tax invoice (284.76 + 14.24)', async () => {
    const { billing } = makeVat({ registered: true, from: REG });
    await billing.onSignup('u', 'r@x.com', NOW);
    await billing.checkout('u', 'r@x.com', 'monthly', 10_000); // establishes customer cus_test_u
    await billing.handleWebhook(paidInvoice({ id: 'in_1', total: 29900, country: 'AE', at: afterReg, customerId: 'cus_test_u', eventId: 'e_inv1' }), 'whsec_test');
    const rec = await billing.invoiceTaxRecord('in_1');
    expect(rec).toMatchObject({ taxInvoice: true, zeroRated: false, netFils: 28476, vatFils: 1424, trn: '100xxxxxxxxxxxx' });
  });

  // [PROMO-CODES] A discounted invoice (Stripe applied a promotion code) records the tax treatment
  // decomposed from the DISCOUNTED total — the webhook state reflects the discounted amount, not the list.
  it('records a DISCOUNTED UAE invoice with VAT decomposed from the discounted total', async () => {
    const { billing } = makeVat({ registered: true, from: REG });
    await billing.onSignup('u', 'r@x.com', NOW);
    await billing.checkout('u', 'r@x.com', 'monthly', 10_000);
    // 44%-off forever coupon → Stripe sends total 16744 (post-discount).
    await billing.handleWebhook(paidInvoice({ id: 'in_disc', total: 16744, country: 'AE', at: afterReg, customerId: 'cus_test_u', eventId: 'e_disc' }), 'whsec_test');
    const rec = await billing.invoiceTaxRecord('in_disc');
    expect(rec).toMatchObject({ taxInvoice: true, zeroRated: false, totalFils: 16744, netFils: 15947, vatFils: 797 });
  });

  // [VAT-BOUNDARY] the most important tests — they protect a tax record.
  it('an invoice dated BEFORE the registration date is a non-VAT invoice, even with VAT on', async () => {
    const { billing } = makeVat({ registered: true, from: REG });
    await billing.onSignup('u', 'r@x.com', NOW);
    await billing.checkout('u', 'r@x.com', 'monthly', 10_000);
    await billing.handleWebhook(paidInvoice({ id: 'in_old', total: 29900, country: 'AE', at: beforeReg, customerId: 'cus_test_u', eventId: 'e_old' }), 'whsec_test');
    expect(await billing.invoiceTaxRecord('in_old')).toMatchObject({ taxInvoice: false, vatFils: 0, netFils: 29900 });
  });

  it('an invoice on the boundary date itself is a tax invoice', async () => {
    const { billing } = makeVat({ registered: true, from: REG });
    await billing.onSignup('u', 'r@x.com', NOW);
    await billing.checkout('u', 'r@x.com', 'monthly', 10_000);
    await billing.handleWebhook(paidInvoice({ id: 'in_b', total: 29900, country: 'AE', at: REG, customerId: 'cus_test_u', eventId: 'e_b' }), 'whsec_test');
    expect((await billing.invoiceTaxRecord('in_b'))?.taxInvoice).toBe(true);
  });

  it('flipping VAT OFF does NOT strip VAT from an invoice issued while it was on (frozen record)', async () => {
    const store = new InMemoryInvoiceTaxRepository();
    const on = makeVat({ registered: true, from: REG }, store);
    await on.billing.onSignup('u', 'r@x.com', NOW);
    await on.billing.checkout('u', 'r@x.com', 'monthly', 10_000);
    await on.billing.handleWebhook(paidInvoice({ id: 'in_1', total: 29900, country: 'AE', at: afterReg, customerId: 'cus_test_u', eventId: 'e1' }), 'whsec_test');
    // Config flips off (a new process/config), SAME durable store.
    const off = makeVat({ registered: false }, store);
    expect((await off.billing.invoiceTaxRecord('in_1'))?.taxInvoice).toBe(true); // unchanged — never stripped
    expect((await off.billing.invoiceTaxRecord('in_1'))?.vatFils).toBe(1424);
  });

  it('a re-delivered webhook never rewrites a frozen record (config change cannot mutate it)', async () => {
    const { billing } = makeVat({ registered: true, from: REG });
    await billing.onSignup('u', 'r@x.com', NOW);
    await billing.checkout('u', 'r@x.com', 'monthly', 10_000);
    await billing.handleWebhook(paidInvoice({ id: 'in_1', total: 29900, country: 'AE', at: afterReg, customerId: 'cus_test_u', eventId: 'e1' }), 'whsec_test');
    // A different event id (so idempotency doesn't short-circuit) re-delivering the same invoice with a
    // different country must NOT change the frozen treatment.
    await billing.handleWebhook(paidInvoice({ id: 'in_1', total: 29900, country: 'GB', at: afterReg, customerId: 'cus_test_u', eventId: 'e2' }), 'whsec_test');
    expect((await billing.invoiceTaxRecord('in_1'))?.zeroRated).toBe(false); // still the original UAE treatment
    expect((await billing.invoiceTaxRecord('in_1'))?.vatFils).toBe(1424);
  });
});

// [TRIAL-14] The usage-gated trial extension (old [P5-1]/[P5-1-UI] +7-day incentive) is REMOVED — the
// trial is a flat 14 days. Its tests are deleted with the logic; the flat-length expiry is covered in
// billing-service trial tests (task 4).

describe('[EMAIL-HOOKS 1b] webhook lifecycle emails', () => {
  const RENEW = Date.parse('2026-09-14T00:00:00Z');
  function withHook(hook: { paymentFailed?: unknown; subscriptionConfirmed?: unknown; subscriptionCanceled?: unknown }) {
    const subs = new InMemorySubscriptionRepository();
    const stripe = new StubStripeGateway('whsec_test');
    const billing = new BillingService(subs, new InMemoryTrialGrantRepository(), new InMemoryWebhookEventRepository(), stripe, 7, hook as never);
    return { subs, billing, stripe };
  }

  it('fires confirmed/failed/canceled, with the renewal date only when supplied', async () => {
    const hook = { paymentFailed: vi.fn(), subscriptionConfirmed: vi.fn(), subscriptionCanceled: vi.fn() };
    const { billing, stripe } = withHook(hook);
    await billing.onSignup('u', 'u@x.com', NOW);
    // [P44 · owner] the renewal date comes from the subscription Stripe holds
    stripe.setSubscriptionPeriod('sub_1', RENEW - 31 * DAY, RENEW);
    await billing.handleWebhook(evt({ id: 'e1', type: 'checkout.session.completed', userId: 'u', customerId: 'cus_1', subscriptionId: 'sub_1' }), 'whsec_test');
    expect(hook.subscriptionConfirmed).toHaveBeenCalledWith('u', 'e1', RENEW);
    await billing.handleWebhook(evt({ id: 'e2', type: 'invoice.payment_failed', customerId: 'cus_1' }), 'whsec_test');
    expect(hook.paymentFailed).toHaveBeenCalledWith('u', 'e2');
    // A CLEAN cancellation (no running failed-payment clock) fires the canceled email. (A delete DURING
    // the clock is ops-alerted instead — ruling 1, covered by its own guard above.) Recover first.
    await billing.handleWebhook(evt({ id: 'er', type: 'invoice.payment_succeeded', customerId: 'cus_1' }), 'whsec_test');
    await billing.handleWebhook(evt({ id: 'e3', type: 'customer.subscription.deleted', customerId: 'cus_1' }), 'whsec_test');
    expect(hook.subscriptionCanceled).toHaveBeenCalledWith('u', 'e3');
  });

  it('a confirmation without a period end passes renewsAt null (never invented)', async () => {
    const hook = { paymentFailed: vi.fn(), subscriptionConfirmed: vi.fn(), subscriptionCanceled: vi.fn() };
    const { billing } = withHook(hook);
    await billing.onSignup('u', 'u@x.com', NOW);
    await billing.handleWebhook(evt({ id: 'e1', type: 'checkout.session.completed', userId: 'u', customerId: 'cus_1' }), 'whsec_test');
    expect(hook.subscriptionConfirmed).toHaveBeenCalledWith('u', 'e1', null);
  });

  it('is idempotent per Stripe event id (a replayed webhook sends nothing twice)', async () => {
    const hook = { paymentFailed: vi.fn(), subscriptionConfirmed: vi.fn(), subscriptionCanceled: vi.fn() };
    const { billing } = withHook(hook);
    await billing.onSignup('u', 'u@x.com', NOW);
    const payload = evt({ id: 'e1', type: 'checkout.session.completed', userId: 'u', customerId: 'cus_1' });
    await billing.handleWebhook(payload, 'whsec_test');
    await billing.handleWebhook(payload, 'whsec_test'); // replay
    expect(hook.subscriptionConfirmed).toHaveBeenCalledTimes(1);
  });

  // [1d] a failing email never breaks the webhook — state still changes, still 200.
  it('isolates a failing lifecycle email from the webhook', async () => {
    const hook = { paymentFailed: vi.fn().mockRejectedValue(new Error('SES')), subscriptionConfirmed: vi.fn().mockRejectedValue(new Error('SES')), subscriptionCanceled: vi.fn() };
    const { subs, billing } = withHook(hook);
    await billing.onSignup('u', 'u@x.com', NOW);
    expect(await billing.handleWebhook(evt({ id: 'e1', type: 'checkout.session.completed', userId: 'u', customerId: 'cus_1' }), 'whsec_test')).toBe(200);
    expect((await subs.get('u'))!.status).toBe('active'); // business action succeeded regardless
  });
});

describe('[BILLING-DUNNING · guards 3/4] reactivation + the day-0 clock', () => {
  const DAY = 24 * 60 * 60 * 1000;
  async function paidThenFailed(firstFailAt: number) {
    const subs = new InMemorySubscriptionRepository();
    const now = { ms: firstFailAt };
    const billing = new BillingService(subs, new InMemoryTrialGrantRepository(), new InMemoryWebhookEventRepository(), new StubStripeGateway('whsec_test'), 14, undefined, undefined, undefined, () => now.ms);
    await billing.onSignup('u', 'rep@x.com', firstFailAt);
    await billing.handleWebhook(evt({ id: 'ck', type: 'checkout.session.completed', userId: 'u', customerId: 'cus_1' }), 'whsec_test');
    await billing.handleWebhook(evt({ id: 'f1', type: 'invoice.payment_failed', customerId: 'cus_1', invoiceId: 'in_1', hostedInvoiceUrl: 'https://pay.stripe.test/in_1' }), 'whsec_test');
    return { subs, billing, now };
  }

  // GUARD 4 — a replayed/repeat failure never restarts the 7-day clock. MUTATION-PROVEN: change the
  // webhook's `firstFailedAt: s.firstFailedAt ?? this.now()` to `this.now()` → the clock moves → RED.
  it('GUARD 4: a repeat invoice.payment_failed does NOT move first_failed_at', async () => {
    const { subs, billing, now } = await paidThenFailed(NOW);
    expect((await subs.get('u'))!.firstFailedAt).toBe(NOW);
    now.ms = NOW + 3 * DAY;
    await billing.handleWebhook(evt({ id: 'f2', type: 'invoice.payment_failed', customerId: 'cus_1', invoiceId: 'in_1' }), 'whsec_test');
    expect((await subs.get('u'))!.firstFailedAt).toBe(NOW); // unchanged — the clock did not restart
    expect((await subs.get('u'))!.hardDeclineCount).toBe(2); // both failures counted
  });

  // GUARD 3 — a successful payment in a non-active state reactivates immediately and clears the clock, so
  // the async sweep (canSpend → aiPausedForState) resumes and transcribes waiting notes. MUTATION-PROVEN:
  // drop `billingState: 'active'` from the payment_succeeded branch → still payment_failed → RED.
  it('GUARD 3: a payment success reactivates and clears the failed-payment clock', async () => {
    const { subs, billing, now } = await paidThenFailed(NOW);
    expect((await subs.get('u'))!.billingState).toBe('payment_failed');
    now.ms = NOW + 4 * DAY;
    await billing.handleWebhook(evt({ id: 'ok', type: 'invoice.payment_succeeded', customerId: 'cus_1' }), 'whsec_test');
    const s = (await subs.get('u'))!;
    expect(s.billingState).toBe('active'); // reactivated
    expect(s.firstFailedAt).toBeNull(); // clock cleared
    expect(s.openInvoiceId).toBeNull();
    expect((await billing.entitlement('u', now.ms)).status).toBe('active');
  });

  // Ruling 2 — authentication_required (3DS) is counted apart from hard declines.
  it('counts authentication_required (3DS) failures separately from hard declines', async () => {
    const subs = new InMemorySubscriptionRepository();
    const billing = new BillingService(subs, new InMemoryTrialGrantRepository(), new InMemoryWebhookEventRepository(), new StubStripeGateway('whsec_test'), 14, undefined, undefined, undefined, () => NOW);
    await billing.onSignup('u', 'rep@x.com', NOW);
    await billing.handleWebhook(evt({ id: 'ck', type: 'checkout.session.completed', userId: 'u', customerId: 'cus_1' }), 'whsec_test');
    await billing.handleWebhook(evt({ id: 'f1', type: 'invoice.payment_failed', customerId: 'cus_1', invoiceId: 'in_1', paymentFailureCode: 'authentication_required' }), 'whsec_test');
    const s = (await subs.get('u'))!;
    expect(s.authRequiredCount).toBe(1);
    expect(s.hardDeclineCount).toBe(0);
    expect(s.hostedInvoiceUrl).toBeNull(); // this event carried no hosted url; stays null
  });
});

describe('[BILLING-DUNNING] invoice.paid + invoice.payment_succeeded for ONE invoice → processed once', () => {
  it('deduped by invoice id: one reactivation, one email, the second event is a no-op', async () => {
    const subs = new InMemorySubscriptionRepository();
    const confirmed = vi.fn(async () => {});
    const hook = { paymentFailed: vi.fn(async () => {}), subscriptionConfirmed: confirmed, subscriptionCanceled: vi.fn(async () => {}) };
    const billing = new BillingService(subs, new InMemoryTrialGrantRepository(), new InMemoryWebhookEventRepository(), new StubStripeGateway('whsec_test'), 14, hook as never, undefined, undefined, () => NOW);
    await billing.onSignup('u', 'rep@x.com', NOW);
    await billing.handleWebhook(evt({ id: 'ck', type: 'checkout.session.completed', userId: 'u', customerId: 'cus_1' }), 'whsec_test');
    await billing.handleWebhook(evt({ id: 'f1', type: 'invoice.payment_failed', customerId: 'cus_1', invoiceId: 'in_1' }), 'whsec_test');
    confirmed.mockClear();

    // The SAME invoice reports success twice — invoice.payment_succeeded AND invoice.paid (distinct ids).
    // Different currentPeriodEnd so we can SEE whether the second re-processed: only the FIRST should land.
    const FIRST_END = NOW + 30 * 24 * 3600 * 1000;
    const SECOND_END = NOW + 999 * 24 * 3600 * 1000; // sentinel: must NOT be stored (second is deduped)
    // [P44 · owner] an invoice's period is its LINE's (its top-level period looks back one period)
    const r1 = await billing.handleWebhook(evt({ id: 'ok_succeeded', type: 'invoice.payment_succeeded', customerId: 'cus_1', invoiceId: 'in_9', invoiceLinePeriodStart: NOW, invoiceLinePeriodEnd: FIRST_END }), 'whsec_test');
    const r2 = await billing.handleWebhook(evt({ id: 'ok_paid', type: 'invoice.paid', customerId: 'cus_1', invoiceId: 'in_9', invoiceLinePeriodStart: NOW, invoiceLinePeriodEnd: SECOND_END }), 'whsec_test');

    expect(r1).toBe(200);
    expect(r2).toBe(200); // the second is accepted but a no-op
    expect((await subs.get('u'))!.billingState).toBe('active'); // one reactivation
    expect((await subs.get('u'))!.currentPeriodEnd).toBe(FIRST_END); // the SECOND event did not re-process
    expect(confirmed).toHaveBeenCalledTimes(1); // one reactivation email

    // And a THIRD, genuinely new invoice is processed normally (the dedupe is per invoice, not global).
    await billing.handleWebhook(evt({ id: 'f2', type: 'invoice.payment_failed', customerId: 'cus_1', invoiceId: 'in_2' }), 'whsec_test');
    confirmed.mockClear();
    await billing.handleWebhook(evt({ id: 'ok2', type: 'invoice.paid', customerId: 'cus_1', invoiceId: 'in_10' }), 'whsec_test');
    expect(confirmed).toHaveBeenCalledTimes(1); // a new invoice's success reactivates + emails again
  });
});

/** [P29] The portal hands back a fresh customer when the stored one was test-mode: the app stores it. */
describe('[P29] portal with a replaced (test-mode) customer stores the new id', () => {
  it('persists the customer id the gateway returns', async () => {
    const { subs, billing, stripe } = make();
    stripe.createPortalSession = async () => ({ url: 'https://billing.stripe.com/p/new', customerId: 'cus_LIVE1' });
    await subs.create('u1', NOW);
    await subs.update('u1', { stripeCustomerId: 'cus_TEST1' });
    expect(await billing.portalSession('u1', 'http://app/billing', 'a@b.com')).toEqual({ url: 'https://billing.stripe.com/p/new' });
    expect((await subs.get('u1'))!.stripeCustomerId).toBe('cus_LIVE1');
  });
});

// [P44-2] Revenue for the ops cost report: each paid subscription invoice and each paid top-up is recorded once,
// with the amount actually paid and the billing period it belongs to. A recorder failure never breaks the webhook.
describe('[P44-2] revenue recording from the webhook', () => {
  async function setup(fail = false) {
    const { billing, subs } = make();
    const recorded: Array<Record<string, unknown>> = [];
    billing.setRevenueRecorder({
      periodKeyFor: async () => 'p:1790000000000',
      record: async (e) => { if (fail) throw new Error('db down'); recorded.push(e as unknown as Record<string, unknown>); },
    });
    billing.setTopUpHandler(async () => {});
    await subs.create('u1', NOW);
    await subs.update('u1', { stripeCustomerId: 'cus_1', status: 'active' });
    return { billing, recorded };
  }
  const paid = (id: string, o: object = {}) => evt({ id, type: 'invoice.paid', customerId: 'cus_1', invoiceId: 'in_1', invoiceTotalFils: 29900, invoiceCurrency: 'aed', invoiceIssuedAtMs: NOW, invoiceLinePeriodStart: 1_791_000_000_000, ...o });

  it('a paid subscription invoice → one subscription row, period from the invoice line', async () => {
    const { billing, recorded } = await setup();
    expect(await billing.handleWebhook(paid('evt_1'), 'whsec_test')).toBe(200);
    expect(await billing.handleWebhook(paid('evt_2', { type: 'invoice.payment_succeeded' }), 'whsec_test')).toBe(200); // same invoice
    expect(recorded).toEqual([{ stripeId: 'in_1', userId: 'u1', kind: 'subscription', amountFils: 29900, currency: 'aed', paidAt: NOW, periodKey: 'p:1791000000000' }]);
  });

  it('a paid top-up → one topup row with the amount paid and the rep\'s current period', async () => {
    const { billing, recorded } = await setup();
    const topup = (id: string) => evt({ id, type: 'checkout.session.completed', mode: 'payment', userId: 'u1', topUpOptionId: 'pack_50', checkoutSessionId: 'cs_1', amountTotalFils: 4900, checkoutCurrency: 'aed' });
    expect(await billing.handleWebhook(topup('evt_3'), 'whsec_test')).toBe(200);
    expect(recorded).toEqual([expect.objectContaining({ stripeId: 'cs_1', userId: 'u1', kind: 'topup', amountFils: 4900, currency: 'aed', periodKey: 'p:1790000000000' })]);
  });

  // [P92 · owner, Prompt 89, 28 Nov] "Fix what reports revenue so it reads the real charged amount and currency."
  it('[P92] a dollar invoice and a dollar pack are recorded as dollars, in cents, exactly as Stripe charged', async () => {
    const { billing, recorded } = await setup();
    expect(await billing.handleWebhook(paid('evt_usd', { invoiceId: 'in_usd', invoiceTotalFils: 6900, invoiceCurrency: 'USD' }), 'whsec_test')).toBe(200);
    expect(await billing.handleWebhook(evt({ id: 'evt_pack', type: 'checkout.session.completed', mode: 'payment', userId: 'u1', topUpOptionId: 'topup_50', checkoutSessionId: 'cs_usd', amountTotalFils: 1400, checkoutCurrency: 'usd' }), 'whsec_test')).toBe(200);
    expect(recorded.map((r) => [r.stripeId, r.kind, r.amountFils, r.currency])).toEqual([['in_usd', 'subscription', 6900, 'usd'], ['cs_usd', 'topup', 1400, 'usd']]);
  });
  it('[P92] NEGATIVE: a payment with no currency on it is not recorded as revenue (never a guessed currency); the webhook still succeeds', async () => {
    const { billing, recorded } = await setup();
    expect(await billing.handleWebhook(paid('evt_nocur', { invoiceId: 'in_nocur', invoiceCurrency: undefined }), 'whsec_test')).toBe(200);
    expect(await billing.handleWebhook(evt({ id: 'evt_pack_nocur', type: 'checkout.session.completed', mode: 'payment', userId: 'u1', topUpOptionId: 'topup_50', checkoutSessionId: 'cs_nocur', amountTotalFils: 1400 }), 'whsec_test')).toBe(200);
    expect(recorded).toEqual([]);
  });
  it('[P92] the pack handler is told the amount and the currency Stripe charged', async () => {
    const { billing } = await setup();
    const seen: unknown[][] = [];
    billing.setTopUpHandler(async (...a) => { seen.push(a); });
    await billing.handleWebhook(evt({ id: 'evt_h', type: 'checkout.session.completed', mode: 'payment', userId: 'u1', topUpOptionId: 'custom_2000', checkoutSessionId: 'cs_h', amountTotalFils: 1800, checkoutCurrency: 'usd' }), 'whsec_test');
    expect(seen).toEqual([['evt_h', 'u1', 'custom_2000', 1800, 'usd']]);
  });

  it('NEGATIVE: a recorder failure never fails the webhook (Stripe is not made to retry a processed payment)', async () => {
    const { billing } = await setup(true);
    expect(await billing.handleWebhook(paid('evt_4'), 'whsec_test')).toBe(200);
  });
});

// [P44-3] The billing period comes from the SUBSCRIPTION (fetched on invoice.paid, and on customer.subscription.*),
// never from the invoice's top-level period, which Stripe "looks back one period" on a renewal (reproduced with a
// test clock: the app stored the previous period after every renewal, and end = start after the first invoice).
describe('[P44-3] the billing period follows the subscription', () => {
  const MONTH = (n: number) => Date.UTC(2026, 9 + n, 26, 11, 49); // 26 Oct 2026 + n months
  async function setup() {
    const { billing, subs } = make();
    const stripe = (billing as unknown as { stripe: StubStripeGateway }).stripe;
    await subs.create('u1', NOW);
    await subs.update('u1', { stripeCustomerId: 'cus_1', stripeSubscriptionId: 'sub_1', status: 'active' });
    return { billing, subs, stripe };
  }
  // A renewal invoice as Stripe sends it: the top-level period is the PREVIOUS one; the line is the new one.
  const renewal = (id: string, n: number) => evt({ id, type: 'invoice.paid', customerId: 'cus_1', subscriptionId: 'sub_1', invoiceId: `in_${n}`, invoiceTotalFils: 29900, invoiceLinePeriodStart: MONTH(n), invoiceLinePeriodEnd: MONTH(n + 1) });
  const subUpdated = (id: string, n: number, extra: object = {}) => evt({ id, type: 'customer.subscription.updated', customerId: 'cus_1', subscriptionId: 'sub_1', currentPeriodStart: MONTH(n), currentPeriodEnd: MONTH(n + 1), ...extra });

  it('subscribe: the period is the subscription\'s (end is NOT the start)', async () => {
    const { billing, subs, stripe } = await setup();
    stripe.setSubscriptionPeriod('sub_1', MONTH(0), MONTH(1));
    await billing.handleWebhook(renewal('evt_0', 0), 'whsec_test');
    expect(await subs.get('u1')).toMatchObject({ currentPeriodStart: MONTH(0), currentPeriodEnd: MONTH(1) });
  });

  it('a renewal moves the period forward by exactly one cycle; two renewals by two', async () => {
    const { billing, subs, stripe } = await setup();
    stripe.setSubscriptionPeriod('sub_1', MONTH(0), MONTH(1));
    await billing.handleWebhook(renewal('evt_0', 0), 'whsec_test');
    stripe.setSubscriptionPeriod('sub_1', MONTH(1), MONTH(2));
    await billing.handleWebhook(subUpdated('evt_1u', 1), 'whsec_test');
    await billing.handleWebhook(renewal('evt_1', 1), 'whsec_test');
    expect(await subs.get('u1')).toMatchObject({ currentPeriodStart: MONTH(1), currentPeriodEnd: MONTH(2) });
    stripe.setSubscriptionPeriod('sub_1', MONTH(2), MONTH(3));
    await billing.handleWebhook(renewal('evt_2', 2), 'whsec_test'); // even without the subscription.updated
    expect(await subs.get('u1')).toMatchObject({ currentPeriodStart: MONTH(2), currentPeriodEnd: MONTH(3) });
    const e = await billing.entitlement('u1', MONTH(2) + 1000);
    expect(e.periodStart).toBe(MONTH(2)); // the spend-cap key and the allowance anchor read this
  });

  it('a cancellation at period end does not move the period early (and the account stays active)', async () => {
    const { billing, subs, stripe } = await setup();
    stripe.setSubscriptionPeriod('sub_1', MONTH(0), MONTH(1));
    await billing.handleWebhook(renewal('evt_0', 0), 'whsec_test');
    await billing.handleWebhook(subUpdated('evt_c', 0, { cancelAtPeriodEnd: true }), 'whsec_test');
    expect(await subs.get('u1')).toMatchObject({ status: 'active', currentPeriodStart: MONTH(0), currentPeriodEnd: MONTH(1) });
  });

  it('NEGATIVE: an out-of-order older subscription.updated never moves the period backwards', async () => {
    const { billing, subs, stripe } = await setup();
    stripe.setSubscriptionPeriod('sub_1', MONTH(1), MONTH(2));
    await billing.handleWebhook(renewal('evt_1', 1), 'whsec_test');
    await billing.handleWebhook(subUpdated('evt_old', 0), 'whsec_test');
    expect(await subs.get('u1')).toMatchObject({ currentPeriodStart: MONTH(1), currentPeriodEnd: MONTH(2) });
  });

  it('NEGATIVE: if the subscription can\'t be fetched, the invoice LINE period is used, never the look-back period', async () => {
    const { billing, subs } = await setup(); // no period set on the stub → fetch returns null
    await billing.handleWebhook(evt({ id: 'evt_x', type: 'invoice.paid', customerId: 'cus_1', subscriptionId: 'sub_1', invoiceId: 'in_x', invoiceTotalFils: 29900, currentPeriodStart: MONTH(0), currentPeriodEnd: MONTH(1), invoiceLinePeriodStart: MONTH(1), invoiceLinePeriodEnd: MONTH(2) }), 'whsec_test');
    expect(await subs.get('u1')).toMatchObject({ currentPeriodStart: MONTH(1), currentPeriodEnd: MONTH(2) });
  });
});
