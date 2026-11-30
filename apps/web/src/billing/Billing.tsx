import { useEffect, useState } from 'react';
import type { ChangeResult, Entitlement, QuoteResult } from './billingClient.js';
import { formatStamp } from '../format/dates.js';
import { PLAN_MESSAGES, planPriceCents, type Plan } from './plans.js';
import { PlanPicker } from './PlanPicker.js';
import { PlanChange } from './PlanChange.js';
import { dayLabel, doneLine, planLine, planOf, type PlanQuote } from './planCopy.js';

export interface BillingApi {
  status(): Promise<Entitlement | null>;
  /** [P96] the plan and the number of messages the rep chose */
  checkout(plan: Plan, messages: number): Promise<string | null>;
  /** [TASK 3] Open the Stripe Customer Portal (manage subscription). Null when unavailable. */
  portal(): Promise<string | null>;
  /** [P96 · owner, Prompt 91] what a plan change would do, and making it */
  quotePlan(plan: Plan, messages: number, startNow: boolean): Promise<QuoteResult>;
  changePlan(plan: Plan, messages: number, startNow: boolean, expectChargeCents: number): Promise<ChangeResult>;
}

const DAY = 24 * 60 * 60 * 1000;

/** Trial + subscription surface (P5-1/P5-2). Access is decided server-side by
 *  webhooks; this reads status and starts Stripe Checkout.
 *  [P96 · owner, Prompt 91, 30 Nov] "Choose your messages": the picker (Subscribe for a new subscriber, Update plan for
 *  an existing one) and, for a change, the plan now, the plan after and the one sentence, before the rep confirms. */
export function Billing({
  api,
  now = Date.now(),
  timeZone,
  onChanged,
  onRedirect = (url) => {
    window.location.href = url;
  },
}: {
  api: BillingApi;
  now?: number;
  timeZone?: string | null;
  /** [P96] the plan changed: whoever shows the messages left reads them again */
  onChanged?: () => void;
  onRedirect?: (url: string) => void;
}): JSX.Element {
  const [ent, setEnt] = useState<Entitlement | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // [P96] what the picker holds, and the change being reviewed
  const [choice, setChoice] = useState<{ messages: number; plan: Plan }>({ messages: PLAN_MESSAGES.default, plan: 'monthly' });
  const [review, setReview] = useState<{ quote: PlanQuote; startNow: boolean } | null>(null);
  const [quoting, setQuoting] = useState(false);
  const [done, setDone] = useState<string | null>(null);

  const held = ent?.status === 'active' && ent.freeAccess !== true && ent.planMessages != null && ent.planInterval != null
    ? { messages: ent.planMessages, plan: planOf(ent.planInterval) }
    : null;

  function take(e: Entitlement | null): void {
    setEnt(e);
    // an existing subscriber's picker opens on what they have
    if (e?.status === 'active' && e.planMessages != null && e.planInterval != null) setChoice({ messages: e.planMessages, plan: planOf(e.planInterval) });
  }
  useEffect(() => {
    let live = true;
    void api.status().then((e) => {
      if (!live) return;
      take(e);
      setLoading(false);
    });
    return () => {
      live = false;
    };
  }, [api]);

  async function subscribe(): Promise<void> {
    setBusy(true);
    setError(null);
    const url = await api.checkout(choice.plan, choice.messages);
    setBusy(false);
    if (url) onRedirect(url);
    else setError('Could not start checkout. Please try again.');
  }

  async function manage(): Promise<void> {
    setBusy(true);
    setError(null);
    const url = await api.portal();
    setBusy(false);
    if (url) onRedirect(url);
    else setError('Could not open the billing portal. Please try again.');
  }

  /** Ask the server what the change would do; the review shows exactly its answer. */
  async function quote(to: { messages: number; plan: Plan }, startNow: boolean): Promise<void> {
    setQuoting(true);
    setError(null);
    setDone(null);
    const r = await api.quotePlan(to.plan, to.messages, startNow);
    setQuoting(false);
    if (!r.ok) { setError(r.message); return; }
    setReview({ quote: r.quote, startNow });
  }

  async function confirm(): Promise<void> {
    if (!review || busy) return;
    setBusy(true);
    setError(null);
    const to = { messages: review.quote.toMessages, plan: planOf(review.quote.interval) };
    const r = await api.changePlan(to.plan, to.messages, review.startNow, review.quote.chargeNowCents);
    if (!r.ok) { setBusy(false); setError(r.message); return; }
    const line = doneLine(r.quote ?? review.quote, r.chargedCents, now, timeZone);
    take(await api.status());
    setBusy(false);
    setReview(null);
    setDone(line);
    onChanged?.();
  }

  /** Undo a change that has not started (a lower number, Start next month, a switch to yearly): back to the plan now. */
  async function keepCurrent(): Promise<void> {
    if (!held || busy) return;
    await quote(held, true);
  }

  if (loading) return <p>Loading your plan…</p>;

  const status = ent?.status ?? 'none';
  const daysLeft = ent ? Math.max(0, Math.ceil((ent.trialEndsAt - now) / DAY)) : 0;

  return (
    <section aria-label="Your plan">
      <h3 style={{ marginTop: 0 }}>Your plan</h3>
      {ent?.freeAccess === true && status === 'active' ? (
        /* [P72-2 · owner] Free access from Admin: active, with no renewal date and no Manage (no Stripe subscription). */
        <p data-testid="free-access">Free access from Tovira</p>
      ) : status === 'active' ? (
        <>
          <p>You're subscribed. Thank you for keeping your book with Tovira.</p>
          {held && <p data-testid="plan-current" className="ui-strong">{planLine(held.messages, planPriceCents(held.plan, held.messages), ent!.planInterval!)}</p>}
          {held && ent?.pendingPlan && (
            <p data-testid="plan-pending" className="ui-secondary">
              From {dayLabel(ent.pendingPlan.effectiveAt, now, timeZone)}: {planLine(ent.pendingPlan.messages, planPriceCents(planOf(ent.pendingPlan.interval), ent.pendingPlan.messages), ent.pendingPlan.interval)}.{' '}
              <button type="button" className="tov-link" data-testid="plan-keep" disabled={busy || quoting} onClick={() => void keepCurrent()}>Keep my plan as it is</button>
            </p>
          )}
          {!held && <p data-testid="plan-legacy" className="ui-secondary">Your plan is from before our new prices. Write to <a href="mailto:hello@tovira.io">hello@tovira.io</a> to choose your own number of messages.</p>}
          {ent?.renewsAt != null && (
            <p data-testid="renews-at">Renews <span className="tov-mono">{formatStamp(ent.renewsAt)}</span></p>
          )}
          {/* [TASK 3] Manage subscription via the Stripe Customer Portal: cancel (at period end), update
              the card, and see past invoices. This is what makes "cancel anytime from Billing" true. */}
          <button className="tov-link" onClick={() => void manage()} disabled={busy}>
            {busy && !review ? 'Opening…' : 'Manage subscription'}
          </button>
        </>
      ) : status === 'trialing' ? (
        <p data-testid="trial-status">Free trial: <span className="tov-mono">{daysLeft}</span> day{daysLeft === 1 ? '' : 's'} left.</p>
      ) : status === 'past_due' || status === 'payment_failed' ? (
        <>
          <p data-testid="past-due" className="ui-alert">Your last payment failed. Update your card to keep access.</p>
          <button className="tov-link" onClick={() => void manage()} disabled={busy}>{busy ? 'Opening…' : 'Update your card'}</button>
        </>
      ) : status === 'canceled' ? (
        <p data-testid="canceled">Your subscription is canceled. Your book is preserved. Resubscribe to reopen it.</p>
      ) : (
        <p data-testid="expired">Your trial has ended. Subscribe to keep your memory bank.</p>
      )}

      {done && <p role="status" data-testid="plan-done">{done}</p>}
      {error && !review && <p role="alert" className="ui-danger">{error}</p>}

      {/* [P96] An existing subscriber: the picker opens on their plan; "Update plan" shows what the change does first. */}
      {held && !review && (() => {
        const yearly = held.plan === 'annual';
        const switching = !yearly && choice.plan === 'annual';
        const unchanged = choice.plan === held.plan && choice.messages === held.messages;
        return (
          <PlanPicker
            messages={switching ? held.messages : choice.messages}
            plan={choice.plan}
            onChange={(next) => { setDone(null); setChoice(next.plan === 'annual' && !yearly ? { messages: held.messages, plan: 'annual' } : next); }}
            cta="Update plan"
            busy={quoting}
            submitDisabled={unchanged}
            onSubmit={() => void quote(switching ? { messages: held.messages, plan: 'annual' } : choice, true)}
            {...(yearly ? { lockedPlan: 'monthly' as const, lockedPlanNote: ent?.renewsAt != null ? `You can move to a monthly plan when your year ends, on ${dayLabel(ent.renewsAt, now, timeZone)}.` : 'You can move to a monthly plan when your year ends.' } : {})}
            {...(switching ? { lockedMessagesNote: 'Switching to yearly keeps the number of messages you have now. You can change the number before or after.' } : {})}
          />
        );
      })()}
      {held && review && (
        <PlanChange
          quote={review.quote}
          startNow={review.startNow}
          onStartNow={(startNow) => {
            // the choice shows at once; the sentence and the button follow when the server has answered (the confirm waits)
            setReview({ quote: review.quote, startNow });
            void quote({ messages: review.quote.toMessages, plan: planOf(review.quote.interval) }, startNow);
          }}
          onConfirm={() => void confirm()}
          onBack={() => { setReview(null); setError(null); }}
          busy={busy}
          loading={quoting}
          error={error}
          now={now}
          timeZone={timeZone}
        />
      )}

      {/* A failed payment updates its card (above) — subscribing again would start a second subscription. */}
      {status !== 'active' && status !== 'past_due' && status !== 'payment_failed' && ent?.freeAccess !== true && (
        <>
          {/* [P96 · owner, Prompt 91] One picker, one button: the number of messages, monthly or yearly, the price. */}
          <PlanPicker messages={choice.messages} plan={choice.plan} onChange={setChoice} cta="Subscribe" busy={busy} onSubmit={() => void subscribe()} />
          {/* [TASK 3] Checkout disclosure beside the plans. Grounded in the real behaviour: prices are in US dollars
              ([P92 · owner, Prompt 89]; they were in dirhams)
              and nothing is added on top ([P32] Prospera is not VAT-registered, so no VAT wording — the
              dormant VAT switch, vat.ts, stays off); subscriptions renew at
              the same date and time (Terms 6.3); you can cancel anytime from Billing via the Customer
              Portal; and access continues until the end of the paid period (Terms 6.5). */}
          <p data-testid="checkout-disclosure" className="standard" style={{ marginTop: 'var(--space-3)', fontSize: 'var(--text-secondary-size)', color: 'var(--text-secondary)' }}>
            Prices are in US dollars. Your subscription renews automatically at the same date and
            time each period — monthly plans each month, yearly plans each year — until you cancel. Your plan
            gives you the number of messages you choose, every month; messages you do not use do not carry over,
            and you can change the number or buy more anytime. You can cancel anytime
            from Billing; your access continues until the end of the period you have paid for.{' '}
            <a href="/terms" target="_blank" rel="noopener">See Terms</a>.
          </p>
        </>
      )}
    </section>
  );
}
