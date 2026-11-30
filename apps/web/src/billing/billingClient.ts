import type { PlanQuote } from './planCopy.js';

/** Client for the trial + subscription (P5-1/P5-2). Webhooks are the server's
 *  source of truth — this only reads status and starts checkout. */

export interface Entitlement {
  entitled: boolean;
  status: string; // 'none'|'trialing'|'active'|'payment_failed'|'suspended'|'ended'|'canceled'
  trialEndsAt: number;
  /** Next renewal date (epoch ms) from the webhook, or null when unknown (P5-2). */
  renewsAt?: number | null;
  /** [BILLING-DUNNING] the failed-payment lifecycle state, drives the in-app banner. */
  billingState?: 'active' | 'payment_failed' | 'suspended' | 'ended';
  /** [BILLING-DUNNING] Stripe hosted page to pay the open invoice + do 3DS; the banner links to it. */
  hostedInvoiceUrl?: string | null;
  /** [P72-2] free access given in Admin (no Stripe subscription behind it) */
  freeAccess?: boolean;
  /** [P96 · owner, Prompt 91] The messages a month the subscription has now, and how it is billed; null when it has no
   *  chosen number (a trial, free access, a subscription from before the change). */
  planMessages?: number | null;
  planInterval?: 'month' | 'year' | null;
  /** [P96] A change that has been set and has not started yet. */
  pendingPlan?: { messages: number; interval: 'month' | 'year'; effectiveAt: number } | null;
}

/** [P96] What the server answered to a plan question: its quote, or its plain reason for refusing. */
export type QuoteResult = { ok: true; quote: PlanQuote } | { ok: false; message: string };
export type ChangeResult = { ok: true; quote: PlanQuote | null; chargedCents: number } | { ok: false; message: string };
const TRY_AGAIN = 'Something went wrong. Nothing has changed. Please try again.';

// [TRIAL-14] The usage-gated trial-extension incentive is removed — the trial is a flat 14 days, so
// there is no "earn more days" state to render and no /billing/incentive endpoint to read.

export class BillingClient {
  constructor(private readonly baseUrl: string = '') {}

  async status(): Promise<Entitlement | null> {
    try {
      const res = await fetch(`${this.baseUrl}/billing/status`, { credentials: 'include' });
      if (res.status !== 200) return null;
      return (await res.json()) as Entitlement;
    } catch {
      return null;
    }
  }

  /** [P14-2/P14-4a] Confirm a Checkout success redirect server-side. The server retrieves the session
   *  from Stripe and activates ONLY when it is PAID and belongs to this rep (the return URL is never
   *  trusted). `paid` tells the success page whether it may say "payment received". Returns null on error. */
  async confirmSuccess(sessionId: string): Promise<{ paid: boolean; entitlement: Entitlement } | null> {
    try {
      const q = sessionId ? `?session_id=${encodeURIComponent(sessionId)}` : '';
      const res = await fetch(`${this.baseUrl}/billing/success${q}`, { credentials: 'include' });
      if (res.status !== 200) return null;
      return (await res.json()) as { paid: boolean; entitlement: Entitlement };
    } catch {
      return null;
    }
  }

  /** [P96] What a plan change would do: the server's quote (amount today, messages now, dates), or why it is refused. */
  async quotePlan(plan: 'monthly' | 'annual', messages: number, startNow: boolean): Promise<QuoteResult> {
    try {
      const res = await fetch(`${this.baseUrl}/billing/plan/quote`, { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ plan, messages, startNow }) });
      const body = (await res.json().catch(() => ({}))) as PlanQuote & { message?: string };
      return res.status === 200 ? { ok: true, quote: body } : { ok: false, message: body.message ?? TRY_AGAIN };
    } catch {
      return { ok: false, message: TRY_AGAIN };
    }
  }

  /** [P96] Make the change. `expectChargeCents` is the amount the confirm button named; the server charges only that. */
  async changePlan(plan: 'monthly' | 'annual', messages: number, startNow: boolean, expectChargeCents: number): Promise<ChangeResult> {
    try {
      const res = await fetch(`${this.baseUrl}/billing/plan/change`, { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ plan, messages, startNow, expectChargeCents }) });
      const body = (await res.json().catch(() => ({}))) as { status?: string; quote?: PlanQuote; chargedCents?: number; message?: string };
      if (res.status !== 200) return { ok: false, message: body.message ?? TRY_AGAIN };
      return { ok: true, quote: body.quote ?? null, chargedCents: body.chargedCents ?? 0 };
    } catch {
      return { ok: false, message: TRY_AGAIN };
    }
  }

  /** Start Stripe Checkout for the chosen plan and number of messages; returns the URL to send the rep to. */
  async checkout(plan: 'monthly' | 'annual', messages: number): Promise<string | null> {
    try {
      const res = await fetch(`${this.baseUrl}/billing/checkout`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ plan, messages }),
      });
      if (res.status !== 200) return null;
      return ((await res.json()) as { url: string }).url;
    } catch {
      return null;
    }
  }

  /** [TASK 3] Open a Stripe Customer Portal session to manage the subscription (cancel at period end,
   *  update the card, invoice history). Returns the portal URL, or null if not available. */
  async portal(): Promise<string | null> {
    try {
      const res = await fetch(`${this.baseUrl}/billing/portal`, { method: 'POST', credentials: 'include' });
      if (res.status !== 200) return null;
      return ((await res.json()) as { url: string }).url;
    } catch {
      return null;
    }
  }

  /** [INVOICE-DATA] Set the billing name (+ optional company) for the Stripe customer, so invoices
   *  carry a name. Best-effort; returns whether it saved. */
  async setCustomer(name: string, company?: string): Promise<boolean> {
    try {
      const res = await fetch(`${this.baseUrl}/billing/customer`, {
        method: 'PATCH',
        credentials: 'include',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name, ...(company ? { company } : {}) }),
      });
      return res.status === 200;
    } catch {
      return false;
    }
  }
}
