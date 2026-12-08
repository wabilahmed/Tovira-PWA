import { describe, it, expect } from 'vitest';
import { BillingService, AlreadySubscribedError } from './billing-service.js';
import { InMemorySubscriptionRepository, InMemoryTrialGrantRepository, InMemoryWebhookEventRepository } from '../../adapters/billing/in-memory.js';
import { StubStripeGateway } from '../../adapters/billing/stub-stripe.js';
import { InMemoryAiAllowanceRepository } from '../../adapters/spend/in-memory-ai-allowance-repository.js';
import { AllowanceStatusService } from '../spend/allowance-status.js';
import { SpendService } from '../spend/spend-service.js';
import { InMemorySpendLedgerRepository } from '../../adapters/spend/in-memory-spend-ledger-repository.js';
import { periodKeyFrom } from '../spend/period.js';
import { allowanceWindow } from '../spend/ai-period.js';
import { createPackCreditor } from './credit-pack.js';
import { planGateAed } from '../../config.js';
import { planPriceCents } from './prices.js';
import type { PlanInterval } from '../../ports/billing.js';

/**
 * [P96 · owner, Prompt 91, 30 Nov] "Choose your messages", through the billing service, the stub Stripe and the real
 * allowance ledger: subscribing at a number, raising now and next month, lowering, the yearly plan, switching, a failed
 * payment, a double tap, a repeated webhook, and plan messages against pack messages.
 */
const DAY = 86_400_000;
const T0 = Date.UTC(2026, 10, 28, 14, 3); // the payment: 28 Nov 2026 14:03 UTC
const M1 = Date.UTC(2026, 11, 28, 14, 3); // the monthly renewal
const Y1 = Date.UTC(2027, 10, 28, 14, 3); // the yearly renewal
const SIG = 'whsec_test';

function make() {
  let clock = T0;
  const subs = new InMemorySubscriptionRepository();
  const events = new InMemoryWebhookEventRepository();
  const stripe = new StubStripeGateway(SIG);
  const billing = new BillingService(subs, new InMemoryTrialGrantRepository(), events, stripe, 14, undefined, undefined, undefined, () => clock);
  const allowance = new InMemoryAiAllowanceRepository();
  const windowIn = async (u: string) => { const e = await billing.entitlement(u, clock); return { status: e.status, trialEndsAt: e.trialEndsAt, renewsAt: e.renewsAt, periodStart: e.periodStart }; };
  const planFor = async (u: string) => { const e = await billing.entitlement(u, clock); return e.planMessages != null ? { messages: e.planMessages, aed: planGateAed(e.planMessages, 60, 10_000) } : null; };
  const status = new AllowanceStatusService({ allowance, allowanceAed: 60, messagesAllowance: 10_000, trialAllowanceAed: 30, trialMessagesAllowance: 5000, planFor, billingWindowFor: windowIn, now: () => clock });
  const creditPack = createPackCreditor({ allowance, monthlyAllowanceAed: 60, monthlyMessages: 10_000, windowFor: async (u) => { const w = allowanceWindow(await windowIn(u), clock); return { key: w.key, startMs: w.startMs }; }, warn: () => {} });
  billing.setTopUpHandler(async (id, u, opt, paid, cur) => { await creditPack(id, u, opt, paid, cur); });
  const hook = (o: object) => billing.handleWebhook(JSON.stringify(o), SIG);
  /** Subscribe `u` at `messages`, the way Stripe reports it: the checkout's webhook, with the plan in its metadata. */
  const subscribe = async (messages: number, interval: PlanInterval = 'month', u = 'u') => {
    await billing.onSignup(u, `${u}@x.com`, T0 - 3 * DAY);
    const plan = interval === 'year' ? 'annual' : 'monthly';
    await billing.checkout(u, `${u}@x.com`, plan, messages);
    const end = interval === 'year' ? Y1 : M1;
    stripe.setSubscriptionPeriod(`sub_${u}`, T0, end);
    await hook({ id: `evt_co_${u}`, type: 'checkout.session.completed', mode: 'subscription', userId: u, customerId: `cus_test_${u}`, subscriptionId: `sub_${u}`, planMessages: messages, planInterval: interval });
  };
  /** The renewal, as Stripe reports it: the subscription's period moves on, and the renewal invoice is paid. */
  const renew = async (start: number, end: number, u = 'u') => {
    stripe.setSubscriptionPeriod(`sub_${u}`, start, end);
    clock = start + 60_000;
    await hook({ id: `evt_inv_${start}`, type: 'invoice.paid', customerId: `cus_test_${u}`, subscriptionId: `sub_${u}`, invoiceId: `in_${start}` });
  };
  return { billing, subs, events, stripe, allowance, status, hook, subscribe, renew, at: (ms: number) => { clock = ms; }, now: () => clock };
}
const month = (messages: number) => ({ messages, interval: 'month' as const });
const year = (messages: number) => ({ messages, interval: 'year' as const });

describe('[P96] subscribing at a chosen number', () => {
  it('a new monthly subscriber at 7,500: Stripe is asked for the base plus 75 units ($41.50), and the month has 7,500 messages', async () => {
    const t = make();
    await t.subscribe(7500);
    expect(t.stripe.checkouts).toEqual([{ userId: 'u', plan: 'monthly', messages: 7500, units: 75, cents: 4150 }]);
    const e = await t.billing.entitlement('u', t.now());
    expect([e.status, e.planMessages, e.planInterval, e.pendingPlan]).toEqual(['active', 7500, 'month', null]);
    const s = await t.status.status('u');
    expect([s.messagesAllowance, s.messagesLeft, s.allowanceAed]).toEqual([7500, 7500, 45]);
  });
  it('every level from 1,000 to 50,000, monthly and yearly: the price shown equals what Stripe is asked to charge', async () => {
    const t = make();
    let n = 0;
    for (let messages = 1000; messages <= 50_000; messages += 100) {
      for (const plan of ['monthly', 'annual'] as const) {
        await t.billing.checkout(`u${n}`, 'x@x.com', plan, messages);
        const c = t.stripe.checkouts.at(-1)!;
        const base = plan === 'annual' ? 19_000 : 1900;
        const unit = plan === 'annual' ? 300 : 30;
        expect(base + c.units * unit).toBe(planPriceCents(plan, messages)); // what Stripe bills: base x 1 + unit x quantity
        expect(c.cents).toBe(planPriceCents(plan, messages));
        n += 1;
      }
    }
    expect(n).toBe(982);
  });
  it('NEGATIVE: 999, 1,050 and 50,100 open no checkout', async () => {
    const t = make();
    for (const bad of [999, 1050, 50_100]) await expect(t.billing.checkout('u', 'u@x.com', 'monthly', bad)).rejects.toThrow();
    expect(t.stripe.checkouts).toEqual([]);
  });
  it('NEGATIVE: an account with a live subscription cannot open a second checkout (it would be charged twice)', async () => {
    const t = make();
    await t.subscribe(5000);
    await expect(t.billing.checkout('u', 'u@x.com', 'monthly', 10_000)).rejects.toBeInstanceOf(AlreadySubscribedError);
    expect(t.stripe.checkouts).toHaveLength(1);
  });
  it('the success page arriving before the webhook stores the plan that was paid for, so the first month opens with its number', async () => {
    const t = make();
    await t.billing.onSignup('u', 'u@x.com', T0 - DAY);
    const { url } = await t.billing.checkout('u', 'u@x.com', 'monthly', 2500);
    expect(url).toContain('messages=2500');
    await t.billing.confirmCheckoutSession('u', 'cs_test_u');
    expect((await t.status.status('u')).messagesAllowance).toBe(2500);
  });
  it('the trial is unchanged: 5,000 messages, and no chosen number', async () => {
    const t = make();
    await t.billing.onSignup('u', 'u@x.com', T0);
    const e = await t.billing.entitlement('u', T0 + DAY);
    expect([e.status, e.planMessages]).toEqual(['trialing', null]);
    const s = await t.status.status('u');
    expect([s.trial, s.messagesAllowance, s.allowanceAed]).toEqual([true, 5000, 30]);
  });
});

describe('[P96] monthly: raising with "Start now"', () => {
  it('charges the full difference now, adds the extra messages to this month, and leaves the renewal date alone', async () => {
    const t = make();
    await t.subscribe(5000);
    t.at(T0 + 10 * DAY);
    expect(await t.status.chargeMessages('u', 'note-1', 1200)).toBe(true); // 1,200 already used this month
    const q = await t.billing.quotePlan('u', month(10_000), true);
    expect(q).toMatchObject({ ok: true, kind: 'raise_now', chargeNowCents: 1500, messagesAddedNow: 5000, priceFrom: M1 });
    const r = await t.billing.changePlan('u', month(10_000), true, 1500);
    expect(r).toMatchObject({ status: 'changed', chargedCents: 1500 });
    expect(t.stripe.planCharges.map((c) => [c.amountCents, c.customerId, c.subscriptionId])).toEqual([[1500, 'cus_test_u', 'sub_u']]);
    expect(t.stripe.quantities).toEqual([{ subscriptionId: 'sub_u', plan: 'monthly', messages: 10_000 }]); // the new price from the next renewal
    const e = await t.billing.entitlement('u', t.now());
    expect([e.planMessages, e.pendingPlan, e.renewsAt, e.periodStart]).toEqual([10_000, null, M1, T0]);
    const s = await t.status.status('u');
    expect([s.messagesAllowance, s.messagesUsed, s.messagesLeft, s.allowanceAed]).toEqual([10_000, 1200, 8800, 60]); // 3,800 left + 5,000
  });
  it('NEGATIVE: a failed payment changes nothing, and the rep is told plainly', async () => {
    const t = make();
    await t.subscribe(5000);
    for (const outcome of ['declined', 'authentication_required', 'no_card'] as const) {
      t.stripe.planChargeOutcome = () => outcome;
      const r = await t.billing.changePlan('u', month(10_000), true, 1500);
      expect(r.status).toBe('charge_failed');
      expect((r as { message: string }).message).toContain('Nothing has changed');
    }
    expect(t.stripe.planCharges).toEqual([]);
    expect(t.stripe.quantities).toEqual([]);
    const e = await t.billing.entitlement('u', t.now());
    expect([e.planMessages, e.pendingPlan, e.status, e.billingState]).toEqual([5000, null, 'active', 'active']);
    expect((await t.status.status('u')).messagesAllowance).toBe(5000);
    // and the account is not left locked: the next try goes through
    t.stripe.planChargeOutcome = () => 'paid';
    expect((await t.billing.changePlan('u', month(10_000), true, 1500)).status).toBe('changed');
  });
  it('NEGATIVE: a double tap charges once (two taps at the same moment, and a second tap after the first finished)', async () => {
    const t = make();
    await t.subscribe(5000);
    const [a, b] = await Promise.all([t.billing.changePlan('u', month(10_000), true, 1500), t.billing.changePlan('u', month(10_000), true, 1500)]);
    expect([a.status, b.status].sort()).toEqual(['changed', 'in_progress']);
    expect((await t.billing.changePlan('u', month(10_000), true, 1500)).status).toBe('none');
    expect(t.stripe.planCharges).toHaveLength(1);
    expect((await t.status.status('u')).messagesAllowance).toBe(10_000);
  });
  it('NEGATIVE: the amount on the button must be the server\'s amount, or nothing is charged', async () => {
    const t = make();
    await t.subscribe(5000);
    for (const wrong of [0, 1499, 1, -1]) expect(await t.billing.changePlan('u', month(10_000), true, wrong)).toMatchObject({ status: 'refused', error: 'quote_changed' });
    expect(t.stripe.planCharges).toEqual([]);
    expect((await t.billing.entitlement('u', t.now())).planMessages).toBe(5000);
  });
  it('NEGATIVE: the raise invoice\'s webhooks, repeated, never credit twice, never move the period, never start the failed-payment clock', async () => {
    const t = make();
    await t.subscribe(5000);
    await t.billing.changePlan('u', month(10_000), true, 1500);
    const tag = { userId: 'u', toMessages: 10_000, interval: 'month', start: 'now' };
    for (const id of ['evt_a', 'evt_a', 'evt_b']) {
      expect(await t.hook({ id, type: 'invoice.paid', customerId: 'cus_test_u', invoiceId: 'in_planchange_1', invoiceTotalFils: 1500, invoiceCurrency: 'usd', invoiceLinePeriodStart: T0 + 5 * DAY, invoiceLinePeriodEnd: T0 + 5 * DAY, planChange: tag })).toBe(200);
    }
    expect(await t.hook({ id: 'evt_c', type: 'invoice.payment_succeeded', customerId: 'cus_test_u', invoiceId: 'in_planchange_1', planChange: tag })).toBe(200);
    // a failed attempt on a raise invoice (it is voided) is not a failed renewal
    expect(await t.hook({ id: 'evt_f', type: 'invoice.payment_failed', customerId: 'cus_test_u', invoiceId: 'in_other', planChange: tag })).toBe(200);
    const e = await t.billing.entitlement('u', t.now());
    expect([e.planMessages, e.periodStart, e.renewsAt, e.status, e.billingState]).toEqual([10_000, T0, M1, 'active', 'active']);
    expect((await t.status.status('u')).messagesAllowance).toBe(10_000);
    expect(t.stripe.quantities).toHaveLength(1);
  });
  it('a raise that was paid but not applied (the request died) is applied by the invoice\'s webhook, once', async () => {
    const t = make();
    await t.subscribe(5000);
    const tag = { userId: 'u', toMessages: 10_000, interval: 'month', start: 'now' };
    await t.hook({ id: 'evt_1', type: 'invoice.paid', customerId: 'cus_test_u', invoiceId: 'in_lost', invoiceTotalFils: 1500, invoiceCurrency: 'usd', planChange: tag });
    await t.hook({ id: 'evt_2', type: 'invoice.paid', customerId: 'cus_test_u', invoiceId: 'in_lost', invoiceTotalFils: 1500, invoiceCurrency: 'usd', planChange: tag });
    expect((await t.billing.entitlement('u', t.now())).planMessages).toBe(10_000);
    expect(t.stripe.quantities).toEqual([{ subscriptionId: 'sub_u', plan: 'monthly', messages: 10_000 }]);
  });
});

describe('[P96] monthly: "Start next month" and lowering', () => {
  it('raise next month: no charge now, this month unchanged; the new number and price from the next renewal', async () => {
    const t = make();
    await t.subscribe(5000);
    const r = await t.billing.changePlan('u', month(10_000), false, 0);
    expect(r).toMatchObject({ status: 'changed', chargedCents: 0, quote: { kind: 'raise_next', messagesFrom: M1 } });
    expect(t.stripe.planCharges).toEqual([]);
    expect(t.stripe.quantities).toEqual([{ subscriptionId: 'sub_u', plan: 'monthly', messages: 10_000 }]);
    const e = await t.billing.entitlement('u', t.now());
    expect([e.planMessages, e.pendingPlan]).toEqual([5000, { messages: 10_000, interval: 'month', effectiveAt: M1 }]);
    expect((await t.status.status('u')).messagesAllowance).toBe(5000);
    await t.renew(M1, Date.UTC(2027, 0, 28, 14, 3));
    const after = await t.billing.entitlement('u', t.now());
    expect([after.planMessages, after.pendingPlan]).toEqual([10_000, null]);
    expect((await t.status.status('u')).messagesAllowance).toBe(10_000);
  });
  it('lower: this month stays as it is; the lower number applies from the renewal (even before its webhook arrives)', async () => {
    const t = make();
    await t.subscribe(10_000);
    t.at(T0 + 3 * DAY);
    const r = await t.billing.changePlan('u', month(5000), true, 0);
    expect(r).toMatchObject({ status: 'changed', chargedCents: 0, quote: { kind: 'lower', toPriceCents: 3400, messagesFrom: M1 } });
    expect(t.stripe.planCharges).toEqual([]);
    expect((await t.status.status('u')).messagesAllowance).toBe(10_000);
    t.at(M1 - DAY);
    expect((await t.status.status('u')).messagesAllowance).toBe(10_000);
    t.at(M1 + 1000); // the new month has begun; the renewal webhook has not arrived yet
    expect((await t.status.status('u')).messagesAllowance).toBe(5000);
    await t.renew(M1, Date.UTC(2027, 0, 28, 14, 3));
    expect((await t.billing.entitlement('u', t.now())).planMessages).toBe(5000);
    expect((await t.status.status('u')).messagesAllowance).toBe(5000);
  });
  it('changing your mind: going back to the current number undoes a change that has not started', async () => {
    const t = make();
    await t.subscribe(10_000);
    await t.billing.changePlan('u', month(5000), true, 0);
    expect(await t.billing.changePlan('u', month(10_000), true, 0)).toMatchObject({ status: 'changed', quote: { kind: 'keep' } });
    expect((await t.billing.entitlement('u', t.now())).pendingPlan).toBeNull();
    expect(t.stripe.quantities.at(-1)).toEqual({ subscriptionId: 'sub_u', plan: 'monthly', messages: 10_000 });
    expect(t.stripe.planCharges).toEqual([]);
  });
});

describe('[P96] yearly plans', () => {
  it('a new yearly subscriber: the same messages every month, refilled monthly on the same day', async () => {
    const t = make();
    await t.subscribe(10_000, 'year');
    expect(t.stripe.checkouts[0]).toMatchObject({ plan: 'annual', units: 100, cents: 49_000 });
    expect(await t.status.chargeMessages('u', 'n1', 4000)).toBe(true);
    expect((await t.status.status('u')).messagesLeft).toBe(6000);
    t.at(Date.UTC(2026, 11, 28, 0, 1)); // the next monthly refill, with no payment and no webhook
    const s = await t.status.status('u');
    expect([s.messagesAllowance, s.messagesUsed, s.messagesLeft]).toEqual([10_000, 0, 10_000]);
  });
  it('raise mid-year, Start now: the yearly difference for the months left, the messages now, the renewal unmoved', async () => {
    const t = make();
    await t.subscribe(10_000, 'year');
    t.at(Date.UTC(2027, 4, 2)); // the sixth month: 7 left, counting this one
    const q = await t.billing.quotePlan('u', year(20_000), true);
    expect(q).toMatchObject({ ok: true, kind: 'raise_now', chargeNowCents: 17_500, monthsCharged: 7 });
    expect(await t.billing.changePlan('u', year(20_000), true, 17_500)).toMatchObject({ status: 'changed', chargedCents: 17_500 });
    expect(t.stripe.planCharges.map((c) => c.amountCents)).toEqual([17_500]);
    expect(t.stripe.quantities).toEqual([{ subscriptionId: 'sub_u', plan: 'annual', messages: 20_000 }]);
    const e = await t.billing.entitlement('u', t.now());
    expect([e.planMessages, e.planInterval, e.renewsAt]).toEqual([20_000, 'year', Y1]);
    expect((await t.status.status('u')).messagesAllowance).toBe(20_000);
  });
  it('raise mid-year, Start next month: charged now for the months after this one; the messages rise at the next refill', async () => {
    const t = make();
    await t.subscribe(10_000, 'year');
    t.at(Date.UTC(2027, 4, 2));
    expect(await t.billing.changePlan('u', year(20_000), false, 15_000)).toMatchObject({ status: 'changed', chargedCents: 15_000 });
    expect((await t.status.status('u')).messagesAllowance).toBe(10_000);
    expect((await t.billing.entitlement('u', t.now())).pendingPlan).toEqual({ messages: 20_000, interval: 'year', effectiveAt: Date.UTC(2027, 4, 28) });
    t.at(Date.UTC(2027, 4, 28, 0, 1));
    expect((await t.status.status('u')).messagesAllowance).toBe(20_000);
  });
  it('lower: nothing changes until the yearly renewal', async () => {
    const t = make();
    await t.subscribe(10_000, 'year');
    t.at(Date.UTC(2027, 1, 1));
    expect(await t.billing.changePlan('u', year(5000), true, 0)).toMatchObject({ status: 'changed', chargedCents: 0, quote: { kind: 'lower', messagesFrom: Y1 } });
    t.at(Date.UTC(2027, 8, 1));
    expect((await t.status.status('u')).messagesAllowance).toBe(10_000);
    await t.renew(Y1, Date.UTC(2028, 10, 28, 14, 3));
    expect((await t.status.status('u')).messagesAllowance).toBe(5000);
    expect(t.stripe.planCharges).toEqual([]);
  });
  it('NEGATIVE: a yearly holder cannot take a monthly level before the year ends', async () => {
    const t = make();
    await t.subscribe(10_000, 'year');
    for (const n of [10_000, 5000, 20_000]) {
      expect(await t.billing.quotePlan('u', month(n), true)).toMatchObject({ ok: false, error: 'yearly_to_monthly' });
      expect(await t.billing.changePlan('u', month(n), true, 0)).toMatchObject({ status: 'refused', error: 'yearly_to_monthly' });
    }
    expect([t.stripe.planCharges, t.stripe.quantities, t.stripe.schedules]).toEqual([[], [], []]);
    expect((await t.billing.entitlement('u', t.now())).planInterval).toBe('year');
  });
});

describe('[P96] monthly to yearly', () => {
  it('takes effect at the end of the current month, at the same number; nothing is charged now', async () => {
    const t = make();
    await t.subscribe(10_000);
    t.at(T0 + 4 * DAY);
    expect(await t.billing.changePlan('u', year(10_000), true, 0)).toMatchObject({ status: 'changed', chargedCents: 0, quote: { kind: 'switch_to_yearly', toPriceCents: 49_000, messagesFrom: M1 } });
    expect(t.stripe.schedules).toEqual([{ scheduleId: 'sub_sched_1', subscriptionId: 'sub_u', messages: 10_000, released: false }]);
    expect(t.stripe.planCharges).toEqual([]);
    const e = await t.billing.entitlement('u', t.now());
    expect([e.planInterval, e.pendingPlan]).toEqual(['month', { messages: 10_000, interval: 'year', effectiveAt: M1 }]);
    // while the switch is waiting, the number cannot be changed
    expect(await t.billing.changePlan('u', month(20_000), true, 3000)).toMatchObject({ status: 'refused', error: 'switch_pending' });
    await t.renew(M1, Date.UTC(2027, 11, 28, 14, 3));
    const after = await t.billing.entitlement('u', t.now());
    expect([after.planInterval, after.planMessages, after.pendingPlan]).toEqual(['year', 10_000, null]);
    expect(t.stripe.schedules[0]!.released).toBe(true); // an ordinary yearly subscription from here on
  });
  it('the rep can keep the monthly plan instead, before the month ends', async () => {
    const t = make();
    await t.subscribe(10_000);
    await t.billing.changePlan('u', year(10_000), true, 0);
    expect(await t.billing.changePlan('u', month(10_000), true, 0)).toMatchObject({ status: 'changed', quote: { kind: 'keep' } });
    expect(t.stripe.schedules[0]!.released).toBe(true);
    expect((await t.billing.entitlement('u', t.now())).pendingPlan).toBeNull();
  });
  it('NEGATIVE: not to another number in the same step', async () => {
    const t = make();
    await t.subscribe(10_000);
    expect(await t.billing.changePlan('u', year(20_000), true, 0)).toMatchObject({ status: 'refused', error: 'switch_same_messages' });
    expect(t.stripe.schedules).toEqual([]);
  });
});

describe('[P96] who may change a plan', () => {
  it('NEGATIVE: a trial, a failed payment, and a subscription from before the change are refused, with nothing charged', async () => {
    const t = make();
    await t.billing.onSignup('trial', 't@x.com', T0);
    expect(await t.billing.changePlan('trial', month(10_000), true, 0)).toMatchObject({ status: 'refused', error: 'no_subscription' });
    await t.subscribe(5000, 'month', 'late');
    await t.hook({ id: 'evt_fail', type: 'invoice.payment_failed', customerId: 'cus_test_late', invoiceId: 'in_r' });
    expect(await t.billing.changePlan('late', month(10_000), true, 1500)).toMatchObject({ status: 'refused', error: 'payment_due' });
    await t.billing.onSignup('old', 'o@x.com', T0);
    t.stripe.setSubscriptionPeriod('sub_old', T0, M1);
    await t.hook({ id: 'evt_old', type: 'checkout.session.completed', mode: 'subscription', userId: 'old', customerId: 'cus_old', subscriptionId: 'sub_old' }); // no plan in its metadata
    expect(await t.billing.changePlan('old', month(5000), true, 0)).toMatchObject({ status: 'refused', error: 'legacy_plan' });
    expect((await t.status.status('old')).messagesAllowance).toBe(10_000); // it keeps the default
    expect(t.stripe.planCharges).toEqual([]);
  });
  it('NEGATIVE: 999, 1,050 and 50,100 are refused', async () => {
    const t = make();
    await t.subscribe(5000);
    for (const n of [999, 1050, 50_100]) expect(await t.billing.changePlan('u', month(n), true, 0)).toMatchObject({ status: 'refused', error: 'validation' });
  });
});

describe('[P96] plan messages and pack messages', () => {
  it('plan messages are used first; pack messages only when the month\'s plan messages run out', async () => {
    const t = make();
    await t.subscribe(1000);
    await t.status.status('u');
    await t.hook({ id: 'evt_pack', type: 'checkout.session.completed', mode: 'payment', userId: 'u', topUpOptionId: 'topup_50', amountTotalFils: 1400, checkoutCurrency: 'usd' });
    let s = await t.status.status('u');
    expect([s.messagesAllowance, s.packMessagesLeft, s.messagesLeft]).toEqual([1000, 1500, 2500]);
    expect(await t.status.chargeMessages('u', 'n1', 800)).toBe(true);
    s = await t.status.status('u');
    expect([s.messagesUsed, s.packMessagesLeft]).toEqual([800, 1500]); // the pack is untouched while plan messages remain
    expect(await t.status.chargeMessages('u', 'n2', 500)).toBe(true); // 200 of the plan's, then 300 of the pack's
    s = await t.status.status('u');
    expect([s.packMessagesLeft, s.messagesLeft]).toEqual([1200, 1200]);
  });
  it('plan messages reset at renewal and never carry over; pack messages survive it', async () => {
    const t = make();
    await t.subscribe(1000);
    await t.status.status('u');
    await t.hook({ id: 'evt_pack', type: 'checkout.session.completed', mode: 'payment', userId: 'u', topUpOptionId: 'topup_50', amountTotalFils: 1400, checkoutCurrency: 'usd' });
    await t.status.chargeMessages('u', 'n1', 400); // 600 plan messages unused, the pack untouched
    await t.renew(M1, Date.UTC(2027, 0, 28, 14, 3));
    let s = await t.status.status('u');
    expect([s.messagesAllowance, s.messagesUsed, s.packMessagesLeft, s.messagesLeft]).toEqual([1000, 0, 1500, 2500]); // not 3,100
    await t.status.chargeMessages('u', 'n2', 1300); // all of this month's plan, 300 of the pack
    await t.renew(Date.UTC(2027, 0, 28, 14, 3), Date.UTC(2027, 1, 28, 14, 3));
    s = await t.status.status('u');
    expect([s.messagesAllowance, s.packMessagesLeft, s.messagesLeft]).toEqual([1000, 1200, 2200]);
  });
});

describe('[P96] what scales with what the rep has paid for (P99: the owner\'s alert line, not a stop)', () => {
  it('AED 6 per 1,000 messages entitled this month: the plan plus any pack messages', async () => {
    for (const [messages, aed] of [[1000, 6], [5000, 30], [10_000, 60], [25_000, 150], [50_000, 300]] as const) {
      const t = make();
      await t.subscribe(messages);
      expect((await t.status.status('u')).availableAed).toBeCloseTo(aed, 9);
      await t.hook({ id: 'evt_pack', type: 'checkout.session.completed', mode: 'payment', userId: 'u', topUpOptionId: 'topup_150', amountTotalFils: 4100, checkoutCurrency: 'usd' });
      expect((await t.status.status('u')).availableAed).toBeCloseTo(aed + 30, 9); // +5,000 messages = + AED 30
    }
  });
  // [P99 · owner, Prompt 92, 8 Dec] pins moved. These three used to pin the AI spending stop: a raise lifted it, and
  // the ledger failsafe scaled with the plan (AED 6 per 1,000 messages). The owner removed the per-rep cost stop. What
  // scales with the plan now is only the owner's ALERT line: AED 9 per 1,000 messages the rep is entitled to.
  it('a raise with Start now adds the messages; a window with no AED room left stops nothing', async () => {
    const t = make();
    await t.subscribe(1000);
    await t.status.status('u');
    expect((await t.allowance.reserve('u', 'm:2026-11', 7, T0 + DAY)).ok).toBe(false); // AED 7 does not fit AED 6
    const before = await t.status.status('u');
    expect('exhausted' in before).toBe(false); // no stopped state exists
    expect(before.messagesLeft).toBe(1000); // and every message is still there to use
    await t.billing.changePlan('u', month(5000), true, 1200);
    const s = await t.status.status('u');
    expect([s.messagesAllowance, s.messagesLeft]).toEqual([5000, 5000]);
  });
  it('the owner\'s alert line follows what the rep is entitled to: AED 9 per 1,000 (twelve months of them for a yearly period)', async () => {
    for (const [messages, interval, line] of [[1000, 'month', 9], [50_000, 'month', 450], [10_000, 'year', 1080]] as const) {
      const t = make();
      await t.subscribe(messages, interval);
      const spend = new SpendService(new InMemorySpendLedgerRepository(), async (u, now) => { const e = await t.billing.entitlement(u, now); return periodKeyFrom({ status: e.status, trialEndsAt: e.trialEndsAt, renewsAt: e.renewsAt, periodStart: e.periodStart }, now).key; },
        { alertAedPerThousand: 9 }, () => t.now(), undefined, undefined,
        async (u) => { const e = await t.billing.entitlement(u, t.now()); const st = await t.status.status(u); return st.messagesAllowance * (!st.trial && e.planInterval === 'year' ? 12 : 1) + (st.messagesTotal - st.messagesAllowance); });
      expect((await spend.status('u')).alertLineAed).toBe(line);
    }
  });
  it('NEGATIVE: with no messages known there is no line, so no rep is ever "over" and nothing can alert', async () => {
    const spend = new SpendService(new InMemorySpendLedgerRepository(), async () => 'p:1', { alertAedPerThousand: 9 }, () => 0);
    await spend.recordAed('u', 'import', 10_000);
    expect(await spend.status('u')).toMatchObject({ spentAed: 10_000, alertLineAed: Infinity, state: 'ok' });
  });
});
