import { packMessages } from '../../config.js';
import type { RevenueEvent } from '../../ports/cost-report.js';
import type { StripeWebhookEvent } from '../../ports/billing.js';
import type {
  BillingState,
  CustomerDetails,
  Plan,
  StripeGateway,
  SubscriptionRepository,
  TrialGrantRepository,
  WebhookEventRepository,
} from '../../ports/billing.js';
import type { InvoiceTaxRepository } from '../../ports/invoice-tax-repository.js';
import type { VatPolicy } from './vat.js';
import { normalizeTrialEmailKey } from './trial-email-key.js';
import { allowanceWindow } from '../spend/ai-period.js';
import type { PlanChangeTag, PlanInterval, SubscriptionRecord } from '../../ports/billing.js';
import { currentPlan, pendingStarted, planOf, quotePlanChange, type PendingPlan, type PlanQuote, type PlanRefusal } from './plan-change.js';
import { formatUsd, planMessagesCheck } from './prices.js';

const DAY_MS = 24 * 60 * 60 * 1000;
/** [P96] No change pending, no switch scheduled. */
const CLEAR_PENDING = { pendingPlanMessages: null, pendingPlanInterval: null, pendingEffectiveAt: null, planScheduleId: null } as const;

/** [P96] Thrown when an account that already has a subscription asks for a new checkout. */
export class AlreadySubscribedError extends Error {
  constructor() { super('This account already has a subscription. Change the plan instead.'); this.name = 'AlreadySubscribedError'; }
}

/**
 * Lifecycle-email hook the webhook fires (payment failed / subscription
 * confirmed / canceled). Keyed by the Stripe event id for idempotency; a failing
 * send must never break the webhook (isolated by BillingService).
 */
export interface BillingEmailHook {
  paymentFailed(userId: string, eventId: string): Promise<void>;
  subscriptionConfirmed(userId: string, eventId: string, renewsAt: number | null): Promise<void>;
  subscriptionCanceled(userId: string, eventId: string): Promise<void>;
  /** [BILLING-DUNNING · D4–D8] Dunning-job emails (templates in Task 4). Optional so existing hook
   *  implementations keep compiling; the daily runner calls them when present. */
  dailyReminder?(userId: string): Promise<void>;
  suspended?(userId: string): Promise<void>;
  subscriptionEnded?(userId: string): Promise<void>;
  deletionWarning?(userId: string, daysLeft: 30 | 7): Promise<void>;
}

export interface Entitlement {
  entitled: boolean;
  status: string;
  trialEndsAt: number;
  /** Next renewal date (epoch ms), straight from the webhook. Null when unknown
   *  — the UI shows a renewal line only when this is set (P5-2). */
  renewsAt: number | null;
  /** START of the current billing period (epoch ms) — the spend-cap bucket anchor.
   *  Null for trials / pre-change subs; the caller falls back explicitly (BILLING-PERIOD). */
  periodStart: number | null;
  /** [BILLING-DUNNING] The failed-payment lifecycle state, so the gate + the in-app banner can react. */
  billingState: BillingState;
  /** [BILLING-DUNNING · ruling 2] The Stripe hosted invoice page to pay the open invoice + do 3DS —
   *  the link every failed-payment banner/email uses. Null when there's nothing to pay. */
  hostedInvoiceUrl: string | null;
  /** [P72-2] Set only while the account has free access from Admin (no Stripe subscription behind it): the
   *  Subscription page says "Free access from Tovira" and offers no renewal date, Manage or Subscribe. */
  freeAccess?: true;
  /** [P96 · owner, Prompt 91] "Choose your messages": the messages a month this subscription has now and how it is
   *  billed; null when it has no chosen number (a trial, free access, a subscription from before the change). */
  planMessages?: number | null;
  planInterval?: PlanInterval | null;
  /** [P96] A change that has been set and has not started yet (a lower number, "Start next month", a switch to yearly). */
  pendingPlan?: PendingPlan | null;
}

/** [P96] What changing a plan answered. 'changed' = done (and what was charged); 'none' = already on that plan. */
export type PlanChangeResult =
  | { status: 'changed'; quote: PlanQuote; chargedCents: number }
  | { status: 'none' }
  | { status: 'refused'; error: string; message: string }
  | { status: 'charge_failed'; message: string }
  | { status: 'in_progress'; message: string };

/** How long a plan-change lock is honoured: a request that died holding it frees the account after this. */
const PLAN_CHANGE_LOCK_MS = 2 * 60 * 1000;

/**
 * Free trial + subscription state (P5-1/P5-2). Webhooks are the ONLY thing that
 * flips a subscription to active — a client-side success redirect never grants
 * access. Trials are tied to a durable email grant so deleting/recreating an
 * account can't farm a fresh trial.
 */
export class BillingService {
  constructor(
    private readonly subs: SubscriptionRepository,
    private readonly trials: TrialGrantRepository,
    private readonly events: WebhookEventRepository,
    private readonly stripe: StripeGateway,
    private readonly trialDays: number,
    private readonly emailHook?: BillingEmailHook,
    /** [VAT-READY] the tax policy (off by default) — gates customer-TRN collection + treats invoices. */
    private readonly vat?: VatPolicy,
    /** [VAT-BOUNDARY] the frozen per-invoice tax-treatment store. */
    private readonly invoiceTax?: InvoiceTaxRepository,
    private readonly now: () => number = () => Date.now(),
    /** [BILLING-DUNNING · ruling 1] Raise an ops alert to the owner — used when Stripe cancels a
     *  subscription BEFORE our day-30 end (we must never depend on Stripe cancelling). */
    private readonly opsAlert?: (event: string, detail: Record<string, unknown>) => Promise<void> | void,
  ) {}

  private readonly DUNNING_DAY_MS = 24 * 60 * 60 * 1000;

  /** [USAGE-ALLOWANCE · D12/FIX5] Credit a confirmed top-up to the rep's allowance, EXACTLY ONCE and
   *  transactionally (records the event + credits in one DB tx — see creditTopUpOnce). Set at boot after
   *  the allowance repo is built. MUST throw on a DB failure so the webhook returns non-2xx and Stripe
   *  retries (the credit is never lost); a replay after success is a no-op. */
  private onTopUp?: (eventId: string, userId: string, topUpOptionId: string, amountPaid?: number, currency?: string) => Promise<void>;
  /** [P44-2] Records paid revenue for the ops cost report; set at boot. */
  private revenue?: { periodKeyFor(userId: string): Promise<string | null>; record(e: RevenueEvent): Promise<void> };
  setRevenueRecorder(r: { periodKeyFor(userId: string): Promise<string | null>; record(e: RevenueEvent): Promise<void> }): void {
    this.revenue = r;
  }
  /** [P44-2] Never fails the webhook: the payment itself is already processed; a lost accounting row is logged. */
  private async recordRevenue(build: () => Promise<RevenueEvent | null>): Promise<void> {
    if (!this.revenue) return;
    try {
      const e = await build();
      if (e) await this.revenue.record(e);
    } catch (err) {
      console.warn(`[cost-report] revenue not recorded (payment unaffected): ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  setTopUpHandler(fn: (eventId: string, userId: string, topUpOptionId: string, amountPaid?: number, currency?: string) => Promise<void>): void {
    this.onTopUp = fn;
  }

  /** [USAGE-ALLOWANCE · D6/D10/D12] Open a one-time top-up checkout. Trial accounts (no card on file)
   *  cannot buy top-ups — the caller enforces D10 and this throws if reached in trial as a backstop. */
  async topUpCheckout(userId: string, email: string, topUpOptionId: string, amountCents: number, productName?: string): Promise<{ url: string }> {
    const existingCustomerId = (await this.subs.get(userId))?.stripeCustomerId ?? undefined;
    const session = await this.stripe.createTopUpCheckout(userId, email, topUpOptionId, amountCents, { existingCustomerId, ...(productName ? { productName } : {}) });
    if (session.customerId) await this.subs.update(userId, { stripeCustomerId: session.customerId });
    return { url: session.url };
  }

  /** Fire a lifecycle email without ever letting it break the caller (1d). */
  private async notify(fn: () => Promise<void>): Promise<void> {
    try {
      await fn();
    } catch (err) {
      console.warn(`[billing] lifecycle email failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  /** Every trialing account — drives the trial-ending/ended job (1a). */
  async listTrialing(): Promise<Array<{ userId: string; trialEndsAt: number }>> {
    return this.subs.listTrialing();
  }

  async onSignup(userId: string, email: string, nowMs: number): Promise<void> {
    // [TRIAL-14] Reuse the original grant for this email → no fresh trial on re-signup. The trial is
    // a FLAT config.trialDays (14); there is no usage-gated extension — a rep gets exactly this window.
    // [TRIAL-FARM] Normalise the grant key (plus-tags, Gmail dots/googlemail) so wabil+1@, wabil+2@ and
    // w.abil@gmail — the same inbox — cannot each farm a fresh trial. The account email is unchanged.
    const grantedAt = await this.trials.grantOrGet(normalizeTrialEmailKey(email), nowMs);
    await this.subs.create(userId, grantedAt + this.trialDays * DAY_MS);
  }

  /** [P62-1] When this inbox's trial ended (one trial per inbox, plus-tags and Gmail dots folded), or null when it never
   *  had one or it is still running. Read-only: it never records a grant. */
  async inboxTrialEndedAt(email: string, nowMs: number): Promise<number | null> {
    const granted = await this.trials.find(normalizeTrialEmailKey(email));
    if (granted === null) return null;
    const end = granted + this.trialDays * DAY_MS;
    return end <= nowMs ? end : null;
  }

  /** [P72-2 · owner] Admin "Give free access": paid until revoked. Giving it again keeps the first date and giver.
   *  An account with no subscription row gets one (its trial already over), so revoking leaves it unpaid. */
  async grantFreeAccess(userId: string, by: string): Promise<void> {
    const now = this.now();
    const s = (await this.subs.get(userId)) ?? (await this.subs.create(userId, now));
    if (s.freeAccessSince != null) return;
    await this.subs.update(userId, { freeAccessSince: now, freeAccessBy: by });
  }

  /** [P72-2] Revoke: the account goes back to exactly what its Stripe or trial state says. */
  async revokeFreeAccess(userId: string): Promise<void> {
    await this.subs.update(userId, { freeAccessSince: null, freeAccessBy: null });
  }

  /** [P72-2] Who has free access, since when and who gave it (oldest first). */
  async listFreeAccess(): Promise<Array<{ userId: string; since: number; by: string }>> {
    return this.subs.listFreeAccess();
  }

  /** Grant one free month (P5-6 referral) by pushing the trial end out 30 days.
   *  Returns false if the account doesn't exist — so an invalid referrer credits
   *  no one. */
  async grantReferralMonth(userId: string): Promise<boolean> {
    const s = await this.subs.get(userId);
    if (!s) return false;
    await this.subs.update(userId, { trialEndsAt: s.trialEndsAt + 30 * DAY_MS });
    return true;
  }

  async entitlement(userId: string, nowMs: number): Promise<Entitlement> {
    const s = await this.subs.get(userId);
    if (!s) return { entitled: false, status: 'none', trialEndsAt: 0, renewsAt: null, periodStart: null, billingState: 'active', hostedInvoiceUrl: null };
    // [P72-2 · owner] Free access from Admin: paid until revoked. A paid, healthy Stripe subscription takes over (it
    // is shown as itself); anything else (a trial, an ended trial, a failed, suspended or ended subscription) is
    // lifted while it lasts. The spend-cap and allowance month start on the day it was given and move on monthly,
    // exactly like a monthly subscriber's (periodStart = the start of this month's window, never one period forever).
    if (s.freeAccessSince != null && !(s.status === 'active' && s.billingState === 'active')) {
      const periodStart = allowanceWindow({ status: 'active', trialEndsAt: null, renewsAt: null, periodStart: s.freeAccessSince }, nowMs).startMs;
      return { entitled: true, status: 'active', trialEndsAt: s.trialEndsAt, renewsAt: null, periodStart, billingState: 'active', hostedInvoiceUrl: null, freeAccess: true };
    }
    const renewsAt = s.currentPeriodEnd;
    const periodStart = s.currentPeriodStart;
    const plan = currentPlan(s, nowMs); // [P96] the chosen number (a change that has started counts) and any change to come
    const base = { trialEndsAt: s.trialEndsAt, renewsAt, periodStart, billingState: s.billingState, hostedInvoiceUrl: s.hostedInvoiceUrl, planMessages: plan?.messages ?? null, planInterval: plan?.interval ?? null, pendingPlan: plan?.pending ?? null };
    if (s.status === 'active') {
      // [BILLING-DUNNING] A paid account in the failed-payment lifecycle. payment_failed stays ENTITLED —
      // only the AI (model) paths are paused, by the server chokepoint, not here (ruling 4). suspended/
      // ended are not entitled; the chokepoint still lets export + the payment page + auth through (D5).
      if (s.billingState === 'suspended' || s.billingState === 'ended') return { entitled: false, status: s.billingState, ...base };
      if (s.billingState === 'payment_failed') return { entitled: true, status: 'payment_failed', ...base };
      return { entitled: true, status: 'active', ...base };
    }
    if (s.status === 'trialing' && nowMs < s.trialEndsAt) return { entitled: true, status: 'trialing', ...base };
    const status = s.status === 'trialing' ? 'trial_expired' : s.status;
    return { entitled: false, status, ...base };
  }

  /** [PAY-04] Each plan's price-interval health, for the /health ops view. Delegates to the gateway. */
  verifyPlanPrices() {
    return this.stripe.verifyPlanPrices();
  }

  async checkout(userId: string, email: string, plan: Plan, messages: number, details: CustomerDetails = {}): Promise<{ url: string }> {
    // [P96 · owner, Prompt 91] An account with a live subscription changes its plan (changePlan); a second checkout
    // would start a second subscription and charge twice.
    const held = await this.subs.get(userId);
    if (held && held.status === 'active' && held.stripeSubscriptionId && held.billingState !== 'ended') throw new AlreadySubscribedError();
    // Reuse an existing customer (a returning subscriber) so we don't orphan its metadata/history.
    const existingCustomerId = (await this.subs.get(userId))?.stripeCustomerId ?? undefined;
    // [VAT-INVOICE] collect the customer's tax id (TRN) ONLY when VAT is on — deliberately off until
    // registration, so we never ask for a TRN we can't put on a (non-existent) tax invoice.
    const collectTaxId = this.vat?.registered === true;
    const session = await this.stripe.createCheckoutSession(userId, email, plan, messages, { ...details, existingCustomerId, collectTaxId });
    // Persist the customer id + name now (before the webhook lands) so a Settings change can sync.
    await this.subs.update(userId, {
      ...(session.customerId ? { stripeCustomerId: session.customerId } : {}),
      ...(details.name !== undefined ? { billingName: details.name } : {}),
      ...(details.company !== undefined ? { billingCompany: details.company } : {}),
    });
    return { url: session.url };
  }

  /**
   * [P14-2] Server-side confirmation of a Checkout success redirect — the safety net for a delayed or
   * lost webhook (the webhook stays the source of truth; this just stops a paying rep from being stranded
   * on "confirming…" or, worse, told "payment received" when nothing was paid). The return URL is NEVER
   * trusted: we retrieve the session from Stripe and activate ONLY when it is PAID and its
   * client_reference_id matches the signed-in rep. Idempotent — activating an already-active account is a
   * no-op, and it composes safely with the webhook (both only ever set active). A top-up session (mode
   * 'payment') is reported paid but changes no subscription state (the webhook credits the allowance).
   */
  async confirmCheckoutSession(userId: string, sessionId: string): Promise<{ paid: boolean; entitlement: Entitlement; messagesAdded?: number }> {
    const now = this.now();
    const info = sessionId ? await this.stripe.retrieveCheckoutSession(sessionId) : null;
    if (!info || !info.paid || info.userId !== userId) {
      return { paid: false, entitlement: await this.entitlement(userId, now) };
    }
    if (info.mode === 'subscription') {
      const s = await this.subs.get(userId);
      if (!s || s.status !== 'active' || s.billingState !== 'active') {
        if (!s) await this.subs.create(userId, now);
        await this.subs.update(userId, {
          status: 'active',
          billingState: 'active',
          ...(info.customerId ? { stripeCustomerId: info.customerId } : {}),
          ...(info.subscriptionId ? { stripeSubscriptionId: info.subscriptionId } : {}),
          // [P96] the plan that was paid for (the session's own metadata), so the first month opens with its number
          ...(info.planMessages !== undefined && info.planInterval ? { planMessages: info.planMessages, planInterval: info.planInterval, ...CLEAR_PENDING } : {}),
        });
      }
    }
    // [P83] A paid pack: name what it adds ("+1,500 messages added"). The messages themselves are credited by the webhook.
    const messagesAdded = info.mode === 'payment' && info.topUpOptionId ? packMessages(info.topUpOptionId) : null;
    return { paid: true, entitlement: await this.entitlement(userId, now), ...(messagesAdded ? { messagesAdded } : {}) };
  }

  /**
   * [TASK 3] Open a Stripe Customer Portal session for the rep to manage their subscription (cancel at
   * period end, update the card, see invoices). Returns null if the rep has no Stripe customer yet
   * (they have never checked out) — the UI only offers this once subscribed. `returnUrl` is the app's
   * Billing page, where Stripe sends them back.
   */
  async portalSession(userId: string, returnUrl: string, email = ''): Promise<{ url: string } | null> {
    const customerId = (await this.subs.get(userId))?.stripeCustomerId ?? undefined;
    if (!customerId) return null;
    // [P29] A test-mode customer id after the switch to live is replaced by a fresh one — store it.
    const session = await this.stripe.createPortalSession(customerId, returnUrl, { userId, email });
    if (session.customerId && session.customerId !== customerId) await this.subs.update(userId, { stripeCustomerId: session.customerId });
    return { url: session.url };
  }

  /** [VAT-BOUNDARY] Freeze the tax treatment of a paid invoice: computed from ITS date + the VAT
   *  config in force now, written once. A later config change never rewrites it (recordOnce). No-op
   *  until VAT is wired + the event carries invoice fields. */
  private async recordInvoiceTax(event: { invoiceId?: string; invoiceTotalFils?: number; invoiceCountry?: string; invoiceIssuedAtMs?: number }, userId: string | null): Promise<void> {
    if (!this.vat || !this.invoiceTax || !event.invoiceId || event.invoiceTotalFils === undefined) return;
    const issuedAtMs = event.invoiceIssuedAtMs ?? this.now();
    const t = this.vat.treat({ dateMs: issuedAtMs, country: event.invoiceCountry ?? null, totalFils: event.invoiceTotalFils });
    await this.invoiceTax.recordOnce({
      invoiceId: event.invoiceId, userId, issuedAtMs, country: event.invoiceCountry ?? null,
      totalFils: t.totalFils, taxInvoice: t.taxInvoice, zeroRated: t.zeroRated,
      netFils: t.netFils, vatFils: t.vatFils, rate: t.rate, trn: t.trn,
    });
  }

  /** Re-read a frozen invoice tax record (the treatment never changes when config flips). */
  invoiceTaxRecord(invoiceId: string): Promise<import('../../ports/invoice-tax-repository.js').InvoiceTaxRecord | null> {
    return this.invoiceTax ? this.invoiceTax.get(invoiceId) : Promise.resolve(null);
  }

  /** Set the billing name/company (Settings) and sync it to the Stripe customer so the invoice
   *  reflects it. No-op sync if no customer exists yet — checkout will carry it then (INVOICE-DATA). */
  async setBillingName(userId: string, details: CustomerDetails): Promise<void> {
    await this.subs.update(userId, {
      ...(details.name !== undefined ? { billingName: details.name } : {}),
      ...(details.company !== undefined ? { billingCompany: details.company } : {}),
    });
    const s = await this.subs.get(userId);
    if (s?.stripeCustomerId) await this.stripe.updateCustomer(s.stripeCustomerId, details);
  }

  /**
   * [P44-3] The rep's billing period, from the SUBSCRIPTION (the source of truth): fetched from Stripe when the
   * event names one, else the period a subscription event carries, else (an invoice) its line's service period.
   * NEVER an invoice's top-level period, which looks back one period on a renewal.
   */
  private async resolvePeriod(event: StripeWebhookEvent): Promise<{ start: number; end: number } | null> {
    if (event.subscriptionId) {
      const fetched = await this.stripe.subscriptionPeriod(event.subscriptionId).catch(() => null);
      if (fetched) return fetched;
    }
    if (event.type.startsWith('invoice.')) {
      // an invoice: its LINE's service period only (its top-level period looks back one period)
      return event.invoiceLinePeriodStart !== undefined && event.invoiceLinePeriodEnd !== undefined ? { start: event.invoiceLinePeriodStart, end: event.invoiceLinePeriodEnd } : null;
    }
    if (event.currentPeriodStart !== undefined && event.currentPeriodEnd !== undefined) return { start: event.currentPeriodStart, end: event.currentPeriodEnd };
    return null;
  }

  /** [P44-3] The period patch, never backwards: an out-of-order older event can't undo a renewal. A later start
   *  (a renewal, a plan change) moves it forward; the same start may update the end (e.g. a plan change). */
  private periodPatch(stored: { currentPeriodStart: number | null } | null, p: { start: number; end: number } | null): { currentPeriodStart?: number; currentPeriodEnd?: number } {
    if (!p) return {};
    if (stored?.currentPeriodStart != null && p.start < stored.currentPeriodStart) return {};
    return { currentPeriodStart: p.start, currentPeriodEnd: p.end };
  }

  // ───────────────────────── [P96 · owner, Prompt 91] choose your messages ─────────────────────────

  /** A pending change whose month has begun becomes the plan (durably), and the schedule behind a switch that has
   *  happened is let go, so the subscription is an ordinary yearly one from then on. Safe to call at any time. */
  private async promotePending(userId: string): Promise<SubscriptionRecord | null> {
    const s = await this.subs.get(userId);
    if (!s || !pendingStarted(s, this.now())) return s;
    const scheduleId = s.planScheduleId ?? null;
    await this.subs.update(userId, { planMessages: s.pendingPlanMessages!, planInterval: s.pendingPlanInterval ?? s.planInterval ?? null, ...CLEAR_PENDING });
    if (scheduleId) await this.stripe.releaseSchedule(scheduleId).catch((err: unknown) => console.warn(`[billing][P96] schedule ${scheduleId} not released: ${err instanceof Error ? err.message : String(err)}`));
    return this.subs.get(userId);
  }

  /** May this account change its plan, and from what? Refused (with a plain reason) for anything but a healthy
   *  subscription that has a chosen number. */
  private async changeable(userId: string): Promise<{ ok: true; s: SubscriptionRecord; plan: NonNullable<ReturnType<typeof currentPlan>> } | PlanRefusal> {
    const s = await this.promotePending(userId);
    if (!s || s.status !== 'active' || !s.stripeSubscriptionId || !s.stripeCustomerId) return { ok: false, error: 'no_subscription', message: 'Subscribe first, then you can change your plan.' };
    if (s.billingState !== 'active') return { ok: false, error: 'payment_due', message: 'Your last payment failed. Update your card first, then you can change your plan.' };
    const plan = currentPlan(s, this.now());
    if (!plan) return { ok: false, error: 'legacy_plan', message: 'Your plan is from before our new prices. Write to hello@tovira.io and we will move you to a plan with your own number of messages.' };
    if (s.currentPeriodStart == null || s.currentPeriodEnd == null) return { ok: false, error: 'period_unknown', message: 'We are still confirming your subscription. Please try again in a minute.' };
    return { ok: true, s, plan };
  }

  /** What a change would do, before the rep confirms: the same numbers changePlan charges and stores. */
  async quotePlan(userId: string, to: { messages: number; interval: PlanInterval }, startNow: boolean): Promise<PlanQuote | PlanRefusal> {
    const c = await this.changeable(userId);
    if (!c.ok) return c;
    if (c.s.planScheduleId && !(to.interval === 'month' && to.messages === c.plan.messages)) {
      return { ok: false, error: 'switch_pending', message: 'You are switching to a yearly plan at the end of this month. You can change your number after that, or keep your monthly plan instead.' };
    }
    return quotePlanChange({ current: c.plan, hasPending: c.plan.pending !== null, periodStart: c.s.currentPeriodStart!, periodEnd: c.s.currentPeriodEnd!, nowMs: this.now(), to, startNow });
  }

  /**
   * Change the plan. `expectChargeCents` is the amount the confirm button named: if the server's amount differs (the
   * month turned over meanwhile), nothing is charged and the rep is asked to look again. One change at a time per
   * account (a second tap is turned away while the first is in flight, and finds nothing left to do afterwards).
   * A payment that fails changes nothing.
   */
  async changePlan(userId: string, to: { messages: number; interval: PlanInterval }, startNow: boolean, expectChargeCents: number): Promise<PlanChangeResult> {
    const first = await this.quotePlan(userId, to, startNow);
    if (!first.ok) return { status: 'refused', error: first.error, message: first.message };
    if (first.kind === 'none') return { status: 'none' };
    const now = this.now();
    if (!(await this.subs.beginPlanChange(userId, now, now - PLAN_CHANGE_LOCK_MS))) return { status: 'in_progress', message: 'Your plan change is already being made. Please wait a moment.' };
    try {
      // Quoted again now that this request holds the lock: a second tap that waited behind the first finds the plan
      // already changed (nothing left to do) and can never charge on a stale quote.
      const q = await this.quotePlan(userId, to, startNow);
      if (!q.ok) return { status: 'refused', error: q.error, message: q.message };
      if (q.kind === 'none') return { status: 'none' };
      if (q.chargeNowCents !== expectChargeCents) return { status: 'refused', error: 'quote_changed', message: 'The amount has changed since you opened this screen. Please check it and confirm again.' };
      const s = (await this.subs.get(userId))!;
      const subscriptionId = s.stripeSubscriptionId!;
      const plan = planOf(q.interval);
      if (q.kind === 'switch_to_yearly') {
        const sched = await this.stripe.scheduleSwitchToYearly(subscriptionId, q.toMessages);
        await this.subs.update(userId, { pendingPlanMessages: q.toMessages, pendingPlanInterval: 'year', pendingEffectiveAt: sched.effectiveAt || q.messagesFrom!, planScheduleId: sched.scheduleId });
        return { status: 'changed', quote: q, chargedCents: 0 };
      }
      if (q.kind === 'keep') {
        // back to the plan as it is now: undo a scheduled switch, or put Stripe's next renewal back to this number
        if (s.planScheduleId) await this.stripe.releaseSchedule(s.planScheduleId);
        else await this.stripe.setPlanQuantity(subscriptionId, plan, q.toMessages);
        await this.subs.update(userId, CLEAR_PENDING);
        return { status: 'changed', quote: q, chargedCents: 0 };
      }
      if (q.chargeNowCents > 0) {
        const change: PlanChangeTag = { userId, toMessages: q.toMessages, interval: q.interval, start: q.kind === 'raise_now' ? 'now' : 'next', ...(q.kind === 'raise_next' && q.messagesFrom ? { effectiveAt: q.messagesFrom } : {}) };
        const description = `Tovira: ${q.toMessages.toLocaleString('en-US')} messages a month (was ${q.fromMessages.toLocaleString('en-US')})`;
        const charge = await this.stripe.chargePlanChange({ customerId: s.stripeCustomerId!, subscriptionId, amountCents: q.chargeNowCents, description, change });
        if (charge.status === 'failed') {
          const why = charge.reason === 'authentication_required' ? 'Your bank needs to approve this payment and we could not complete it.' : charge.reason === 'no_card' ? 'We could not find a card for your subscription.' : `Your card was declined for ${formatUsd(q.chargeNowCents)}.`;
          return { status: 'charge_failed', message: `${why} Nothing has changed. You can update your card in Manage subscription and try again${q.interval === 'month' ? ', or choose Start next month' : ''}.` };
        }
        await this.applyPaidRaise(charge.invoiceId, change);
        return { status: 'changed', quote: q, chargedCents: q.chargeNowCents };
      }
      // No charge now (a lower number, "Start next month", or a yearly raise in the year's last month): Stripe bills the
      // new number from the next renewal; the account keeps its current number until the change starts.
      await this.stripe.setPlanQuantity(subscriptionId, plan, q.toMessages);
      await this.subs.update(userId, { pendingPlanMessages: q.toMessages, pendingPlanInterval: null, pendingEffectiveAt: q.messagesFrom! });
      return { status: 'changed', quote: q, chargedCents: 0 };
    } finally {
      await this.subs.endPlanChange(userId);
    }
  }

  /** Apply a PAID raise, once per invoice: Stripe bills the new number from the next renewal, and the account has it
   *  now ('now') or from the next monthly refill ('next'). Called by the request that charged it and by the invoice's
   *  webhook; the writes are absolute (never "add"), so a repeat can never credit twice. */
  private async applyPaidRaise(invoiceId: string, change: PlanChangeTag): Promise<void> {
    if (await this.events.seen(`planchange:${invoiceId}`)) return;
    const s = await this.subs.get(change.userId);
    if (!s || !s.stripeSubscriptionId) throw new Error(`plan change ${invoiceId}: no subscription for ${change.userId}`);
    if (!planMessagesCheck(change.toMessages).ok) throw new Error(`plan change ${invoiceId}: ${change.toMessages} is not a plan`);
    await this.stripe.setPlanQuantity(s.stripeSubscriptionId, planOf(change.interval), change.toMessages);
    if (change.start === 'next' && change.effectiveAt !== undefined && change.effectiveAt > this.now()) {
      await this.subs.update(change.userId, { pendingPlanMessages: change.toMessages, pendingPlanInterval: null, pendingEffectiveAt: change.effectiveAt });
    } else {
      await this.subs.update(change.userId, { planMessages: change.toMessages, planInterval: change.interval, ...CLEAR_PENDING });
    }
    await this.events.record(`planchange:${invoiceId}`);
  }

  /** Process a Stripe webhook. Returns the HTTP status to reply with. */
  async handleWebhook(payload: string, signature: string): Promise<number> {
    const event = this.stripe.constructEvent(payload, signature);
    if (!event) return 400; // invalid signature → rejected

    // [USAGE-ALLOWANCE · D12/FIX5] A one-time top-up (mode:'payment') — handled BEFORE the generic
    // record-before-process dedupe, because the credit must record the event ONLY if the credit
    // succeeds, in one transaction (creditTopUpOnce). NOT swallowed: a DB failure throws → the webhook
    // returns non-2xx → Stripe retries and credits; a replay after success is a no-op.
    if (event.type === 'checkout.session.completed' && event.mode === 'payment' && event.userId && event.topUpOptionId) {
      if (this.onTopUp) await this.onTopUp(event.id, event.userId, event.topUpOptionId, event.amountTotalFils, event.checkoutCurrency); // [P83] the amount Stripe charged, [P92] and its currency
      const uid = event.userId;
      // [P92] revenue is recorded in the currency Stripe charged; with none on the event it is not recorded (never guessed)
      if (event.amountTotalFils !== undefined && !event.checkoutCurrency) console.warn(`[cost-report] pack payment ${event.checkoutSessionId ?? event.id} has no currency: revenue not recorded`);
      if (event.amountTotalFils !== undefined && event.checkoutCurrency) {
        await this.recordRevenue(async () => ({
          stripeId: event.checkoutSessionId ?? event.id, userId: uid, kind: 'topup', amountFils: event.amountTotalFils!,
          currency: event.checkoutCurrency!.toLowerCase(), paidAt: this.now(), periodKey: await this.revenue!.periodKeyFor(uid),
        }));
      }
      return 200;
    }

    // [P96 · owner, Prompt 91] The one-off invoice of a plan raise. It is not a renewal: it never moves the billing
    // period, and its failure never starts the failed-payment clock (the raise simply did not happen). When it is paid
    // the raise is applied here too, once, in case the request that charged it died before applying it; a failure to
    // apply throws, so Stripe retries.
    if (event.planChange) {
      if ((event.type === 'invoice.paid' || event.type === 'invoice.payment_succeeded') && event.invoiceId) {
        await this.applyPaidRaise(event.invoiceId, event.planChange);
        if (!(await this.events.seen(`rev:${event.invoiceId}`))) {
          await this.events.record(`rev:${event.invoiceId}`);
          const uid = event.planChange.userId;
          if (event.invoiceTotalFils !== undefined && event.invoiceCurrency) {
            await this.recordRevenue(async () => ({
              stripeId: event.invoiceId!, userId: uid, kind: 'subscription', amountFils: event.invoiceTotalFils!,
              currency: event.invoiceCurrency!.toLowerCase(), paidAt: event.invoiceIssuedAtMs ?? this.now(), periodKey: await this.revenue!.periodKeyFor(uid),
            }));
          }
        }
      }
      return 200;
    }

    // Generic dedupe for subscription/invoice events. (FIX5 note: this path still records-before-process;
    // left as-is because wrapping each subscription write + the event record in one tx is not a contained
    // change — listed in the batch report. Top-ups, where a lost credit = a lost payment, are fixed above.)
    if (await this.events.seen(event.id)) return 200; // idempotent replay
    await this.events.record(event.id);

    if (event.type === 'checkout.session.completed' && event.userId) {
      // [P14-2] subs.update is a no-op without a row, so an account that reached checkout with NO
      // subscription row (a pre-P14-0 invited rep, or any gap) would pay and never activate. Create the
      // row first if it is missing (never overwrite an existing one — that would wipe its trial/period).
      if (!(await this.subs.get(event.userId))) await this.subs.create(event.userId, this.now());
      const period = this.periodPatch(await this.subs.get(event.userId), await this.resolvePeriod(event));
      await this.subs.update(event.userId, {
        status: 'active',
        billingState: 'active', // a fresh subscription starts clean (no failed-payment clock)
        stripeCustomerId: event.customerId ?? null,
        stripeSubscriptionId: event.subscriptionId ?? null,
        // [P96] the plan the checkout was opened for; a new subscription starts with no change pending
        ...(event.planMessages !== undefined && event.planInterval ? { planMessages: event.planMessages, planInterval: event.planInterval } : {}),
        ...CLEAR_PENDING,
        // Only stamp the period when Stripe says what it is — never invented (P5-2 / BILLING-PERIOD). [P44-3] It is
        // the subscription's own period. A plan change issues a NEW period; stamping its start rolls the spend-cap
        // bucket forward cleanly (old spend stays in the old bucket, the new period starts at zero).
        ...period,
      });
      if (this.emailHook) await this.notify(() => this.emailHook!.subscriptionConfirmed(event.userId!, event.id, period.currentPeriodEnd ?? null));
    } else if ((event.type === 'invoice.payment_succeeded' || event.type === 'invoice.paid') && event.customerId) {
      // Stripe fires BOTH invoice.paid AND invoice.payment_succeeded for the SAME invoice, as two separate
      // events with different ids — so the event-id dedupe above lets both through. Dedupe by INVOICE id
      // so one successful payment is processed EXACTLY ONCE: one reactivation, one allowance reset, one
      // email. The first of the two to arrive records `paid:<invoiceId>`; the second returns a no-op.
      if (event.invoiceId) {
        if (await this.events.seen(`paid:${event.invoiceId}`)) return 200;
        await this.events.record(`paid:${event.invoiceId}`);
      }
      // [BILLING-DUNNING · D3/D6, guard 3] A successful charge/renewal REACTIVATES immediately: billing
      // back to active, the failed-payment clock cleared, the open invoice dropped. The async sweep's
      // canSpend un-pauses (aiPausedForState → false), so waiting voice notes transcribe on the next pass.
      const s = await this.subs.findByCustomerId(event.customerId);
      if (s) {
        const wasReactivation = s.billingState !== 'active'; // coming BACK from payment_failed/suspended
        const period = this.periodPatch(s, await this.resolvePeriod(event));
        await this.subs.update(s.userId, {
          status: 'active',
          billingState: 'active',
          firstFailedAt: null,
          openInvoiceId: null,
          hostedInvoiceUrl: null,
          endedAt: null,
          ...period, // [P44-3] the subscription's period (a renewal moves it forward exactly one cycle)
        });
        await this.promotePending(s.userId); // [P96] a change set for this renewal is now the plan
        await this.recordInvoiceTax(event, s.userId);
        if (event.invoiceId && event.invoiceTotalFils !== undefined && !event.invoiceCurrency) console.warn(`[cost-report] invoice ${event.invoiceId} has no currency: revenue not recorded`);
        if (event.invoiceId && event.invoiceTotalFils !== undefined && event.invoiceCurrency) {
          const uid = s.userId;
          await this.recordRevenue(async () => ({
            stripeId: event.invoiceId!, userId: uid, kind: 'subscription', amountFils: event.invoiceTotalFils!,
            currency: event.invoiceCurrency!.toLowerCase(), paidAt: event.invoiceIssuedAtMs ?? this.now(),
            periodKey: event.invoiceLinePeriodStart !== undefined ? `p:${event.invoiceLinePeriodStart}` : await this.revenue!.periodKeyFor(uid),
          }));
        }
        // Email only on REACTIVATION (payment recovered) — never on an ordinary renewal (that would be noise).
        if (wasReactivation && this.emailHook) await this.notify(() => this.emailHook!.subscriptionConfirmed(s.userId, event.id, period.currentPeriodEnd ?? s.currentPeriodEnd ?? null));
      }
    } else if ((event.type === 'customer.subscription.updated' || event.type === 'customer.subscription.created') && event.customerId) {
      // [P44-3] Renewals, a cancellation at period end and portal changes keep the stored period equal to Stripe's.
      // Only the period is taken from here: a cancel-at-period-end changes nothing until the period ends (the
      // deleted event below), and payment status stays with the invoice events.
      const s = await this.subs.findByCustomerId(event.customerId);
      if (s) {
        const period = this.periodPatch(s, await this.resolvePeriod(event));
        if (period.currentPeriodStart !== undefined) await this.subs.update(s.userId, period);
        await this.promotePending(s.userId); // [P96]
      }
    } else if (event.type === 'customer.subscription.deleted' && event.customerId) {
      const s = await this.subs.findByCustomerId(event.customerId);
      if (s) {
        // [BILLING-DUNNING · ruling 1] We end subscriptions ourselves at day 30 — never depend on Stripe
        // cancelling. A delete that arrives while our clock is still running (before day 30) is an
        // anomaly: log + ops-alert, and do NOT silently treat it as "ended".
        const clockRunning = s.firstFailedAt !== null && this.now() - s.firstFailedAt < 30 * this.DUNNING_DAY_MS;
        if (s.billingState !== 'ended' && clockRunning) {
          console.warn(`[billing] customer.subscription.deleted for ${s.userId} arrived before day 30 (billing_state=${s.billingState}) — NOT ending; alerting ops`);
          if (this.opsAlert) await this.notify(() => Promise.resolve(this.opsAlert!('stripe_cancelled_before_day30', { userId: s.userId, billingState: s.billingState, firstFailedAt: s.firstFailedAt })));
        } else {
          await this.subs.update(s.userId, { status: 'canceled', ...CLEAR_PENDING }); // [P96] a change set for later lapses with the subscription
          if (this.emailHook) await this.notify(() => this.emailHook!.subscriptionCanceled(s.userId, event.id));
        }
      }
    } else if (event.type === 'invoice.payment_failed' && event.customerId) {
      // [BILLING-DUNNING · D3, guards 1/4] First failure (or a repeat): enter payment_failed. The day-0
      // anchor is stamped ONCE — a replayed/repeat failure never restarts the 7/30-day clock. 3DS
      // (authentication_required) is counted apart from hard declines (ruling 2); the treatment is the same.
      const s = await this.subs.findByCustomerId(event.customerId);
      if (s) {
        const firstFailure = s.firstFailedAt === null;
        const isAuth = event.paymentFailureCode === 'authentication_required';
        // `status` stays 'active' (they have a paid subscription); billing_state is the authoritative
        // failed-payment lifecycle that entitlement() + the gate read.
        await this.subs.update(s.userId, {
          billingState: 'payment_failed',
          firstFailedAt: s.firstFailedAt ?? this.now(), // stamped once; never overwritten (guard 4)
          ...(event.invoiceId ? { openInvoiceId: event.invoiceId } : {}),
          ...(event.hostedInvoiceUrl ? { hostedInvoiceUrl: event.hostedInvoiceUrl } : {}),
          ...(isAuth ? { authRequiredCount: s.authRequiredCount + 1 } : { hardDeclineCount: s.hardDeclineCount + 1 }),
        });
        // Email only on the FIRST failure of an episode — the daily reminder (Task 4 job) handles the rest.
        if (firstFailure && this.emailHook) await this.notify(() => this.emailHook!.paymentFailed(s.userId, event.id));
      }
    }
    return 200;
  }
}
