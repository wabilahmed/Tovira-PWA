import type { IncomingMessage, ServerResponse } from 'node:http';
import type { AuthService } from '../services/auth/auth-service.js';
import type { BillingService } from '../services/billing/billing-service.js';
import { extractToken, readJsonBody, readRawBody, sendJson } from './helpers.js';
import { purchasableTopUp, customPackCheck, customPackId, groupNumber } from '../config.js';
import { customPackPriceCents, packOptions, packPriceCents, planMessagesCheck } from '../services/billing/prices.js';
import { PriceIntervalMismatchError } from '../ports/billing.js';
import { AlreadySubscribedError } from '../services/billing/billing-service.js';

export interface BillingRouteDeps {
  auth: AuthService;
  billing: BillingService;
  /** [TASK 3] Public app base URL — the Stripe Customer Portal returns the rep here (the Billing page). */
  appBaseUrl?: string;
}

export async function handleBillingRoute(
  req: IncomingMessage,
  res: ServerResponse,
  deps: BillingRouteDeps,
): Promise<boolean> {
  const method = req.method ?? 'GET';
  const path = (req.url ?? '/').split('?')[0]!;

  // Webhook is UNAUTHENTICATED (Stripe calls it) but signature-verified.
  if (method === 'POST' && path === '/billing/webhook') {
    const payload = (await readRawBody(req)).toString('utf8');
    const signature = String(req.headers['stripe-signature'] ?? '');
    sendJson(res, await deps.billing.handleWebhook(payload, signature), { ok: true });
    return true;
  }

  const isCheckout = method === 'POST' && path === '/billing/checkout';
  const isStatus = method === 'GET' && path === '/billing/status';
  const isSuccess = method === 'GET' && path === '/billing/success';
  const isCustomer = method === 'PATCH' && path === '/billing/customer';
  const isTopUp = method === 'POST' && path === '/billing/top-up';
  const isPortal = method === 'POST' && path === '/billing/portal';
  // [P96 · owner, Prompt 91] changing a plan: what it would do (quote), and doing it (change)
  const isPlanQuote = method === 'POST' && path === '/billing/plan/quote';
  const isPlanChange = method === 'POST' && path === '/billing/plan/change';
  if (!isCheckout && !isStatus && !isSuccess && !isCustomer && !isTopUp && !isPortal && !isPlanQuote && !isPlanChange) return false;

  const identity = await deps.auth.authenticate(extractToken(req));
  if (!identity) {
    sendJson(res, 401, { error: 'unauthorized' });
    return true;
  }
  const userId = identity.userId;

  if (isStatus) {
    sendJson(res, 200, await deps.billing.entitlement(userId, Date.now()));
    return true;
  }

  // [P14-2] The Stripe success redirect lands here with ?session_id=… — confirm the payment server-side
  // (safety net for a delayed/lost webhook). Only a PAID session belonging to this rep activates; the
  // response's `paid` tells the page whether it may say "payment received" (else it sends them to Settings).
  if (isSuccess) {
    const sessionId = new URL(req.url ?? '/', 'http://localhost').searchParams.get('session_id') ?? '';
    sendJson(res, 200, await deps.billing.confirmCheckoutSession(userId, sessionId)); // [P83] carries messagesAdded for a pack
    return true;
  }

  // [P96 · owner, Prompt 91] Change the number of messages, or switch a monthly plan to yearly. The server works out
  // every amount (the browser sends only the number, monthly or yearly, and the Start now choice); the change is made
  // only if the amount the confirm button named is the server's amount.
  if (isPlanQuote || isPlanChange) {
    const body = (await readJsonBody(req).catch(() => ({}))) as { messages?: unknown; plan?: unknown; startNow?: unknown; expectChargeCents?: unknown };
    const messages = typeof body.messages === 'number' ? body.messages : Number.NaN;
    const to = { messages, interval: body.plan === 'annual' ? ('year' as const) : ('month' as const) };
    const startNow = body.startNow !== false;
    const refuse = (r: { error: string; message: string }): void => sendJson(res, r.error === 'validation' ? 400 : 409, { error: r.error, message: r.message });
    try {
      if (isPlanQuote) {
        const q = await deps.billing.quotePlan(userId, to, startNow);
        if (!q.ok) refuse(q); else sendJson(res, 200, q);
        return true;
      }
      const expect = typeof body.expectChargeCents === 'number' && Number.isInteger(body.expectChargeCents) ? body.expectChargeCents : -1;
      const r = await deps.billing.changePlan(userId, to, startNow, expect);
      if (r.status === 'refused') refuse(r);
      else if (r.status === 'charge_failed') sendJson(res, 402, { error: 'charge_failed', message: r.message });
      else if (r.status === 'in_progress') sendJson(res, 409, { error: 'in_progress', message: r.message });
      else sendJson(res, 200, r);
    } catch (err) {
      if (err instanceof PriceIntervalMismatchError) {
        sendJson(res, 503, { error: 'billing_setup', message: 'Billing is being set up. Please try again shortly.' });
        return true;
      }
      throw err;
    }
    return true;
  }

  // [TASK 3] Open the Stripe Customer Portal (manage subscription: cancel at period end, update card,
  // invoice history). Only a subscriber has a Stripe customer — otherwise 409 with a clear message.
  if (isPortal) {
    const returnUrl = `${deps.appBaseUrl ?? ''}/billing`;
    const portalUser = await deps.auth.getPublicUser(userId);
    const session = await deps.billing.portalSession(userId, returnUrl, portalUser?.email ?? '');
    if (!session) {
      sendJson(res, 409, { error: 'no_subscription', message: 'Subscribe first to manage your subscription.' });
      return true;
    }
    sendJson(res, 200, session);
    return true;
  }

  // [USAGE-ALLOWANCE · D6/D10/D12] One-time top-up checkout. Trial accounts (no card on file) can't buy
  // top-ups — refuse with a message pointing to subscribing instead.
  if (isTopUp) {
    const ent = await deps.billing.entitlement(userId, Date.now());
    if (ent.status !== 'active') {
      sendJson(res, 403, { error: 'top_up_requires_subscription', message: 'Top-ups are available once you subscribe. During the trial, subscribe to add usage.' });
      return true;
    }
    // [P83 · owner] A fixed pack ({optionId}) or a custom amount ({messages}). The price is ALWAYS the server's: any
    // price the browser sends is ignored, and a custom amount is recalculated here from its message count.
    const body = (await readJsonBody(req).catch(() => ({}))) as { optionId?: unknown; messages?: unknown };
    const user = await deps.auth.getPublicUser(userId);
    if (body.messages !== undefined) {
      const n = typeof body.messages === 'number' ? body.messages : typeof body.messages === 'string' && body.messages.trim() !== '' ? Number(body.messages) : Number.NaN;
      const check = customPackCheck(n);
      if (!check.ok) {
        sendJson(res, 400, { error: 'validation', message: check.message });
        return true;
      }
      // [P92 · owner, Prompt 89] US dollars, exact to the cent (services/billing/prices.ts)
      sendJson(res, 200, await deps.billing.topUpCheckout(userId, user?.email ?? '', customPackId(n), customPackPriceCents(n), `Tovira: +${groupNumber(n)} messages`));
      return true;
    }
    const option = typeof body.optionId === 'string' ? purchasableTopUp(body.optionId) : undefined; // [P37] retired packs refused
    const cents = option ? packPriceCents(option.id) : null;
    if (!option || cents === null) {
      sendJson(res, 400, { error: 'validation', message: 'Choose a pack.', options: packOptions() });
      return true;
    }
    sendJson(res, 200, await deps.billing.topUpCheckout(userId, user?.email ?? '', option.id, cents, `Tovira: ${option.label}`));
    return true;
  }

  // INVOICE-DATA: set the billing name/company (Settings) and sync it to the Stripe customer.
  if (isCustomer) {
    const body = (await readJsonBody(req).catch(() => ({}))) as { name?: unknown; company?: unknown };
    const details: { name?: string; company?: string } = {};
    if (typeof body.name === 'string') details.name = body.name.trim();
    if (typeof body.company === 'string') details.company = body.company.trim();
    await deps.billing.setBillingName(userId, details);
    sendJson(res, 200, { ok: true });
    return true;
  }

  const user = await deps.auth.getPublicUser(userId);
  const body = (await readJsonBody(req).catch(() => ({}))) as { plan?: unknown; messages?: unknown; name?: unknown; company?: unknown };
  const plan = body.plan === 'annual' ? 'annual' : 'monthly';
  // [P96 · owner, Prompt 91] the rep's chosen number: a multiple of 100 from 1,000 to 50,000, or no checkout opens
  const check = planMessagesCheck(body.messages);
  if (!check.ok) {
    sendJson(res, 400, { error: 'validation', message: check.message });
    return true;
  }
  const messages = body.messages as number;
  // Collect a name/company at checkout so the very first invoice carries them (INVOICE-DATA).
  const details: { name?: string; company?: string } = {};
  if (typeof body.name === 'string' && body.name.trim()) details.name = body.name.trim();
  if (typeof body.company === 'string' && body.company.trim()) details.company = body.company.trim();
  try {
    sendJson(res, 200, await deps.billing.checkout(userId, user?.email ?? '', plan, messages, details));
  } catch (err) {
    // [PAY-04] A price whose interval doesn't match the plan must never charge the rep. Refuse with a
    // calm, retryable message (the owner fixes the price id); the mismatch is already logged server-side.
    if (err instanceof PriceIntervalMismatchError) {
      sendJson(res, 503, { error: 'billing_setup', message: 'Billing is being set up. Please try again shortly.' });
      return true;
    }
    if (err instanceof AlreadySubscribedError) {
      sendJson(res, 409, { error: 'already_subscribed', message: 'You already have a subscription. Use Update plan to change it.' });
      return true;
    }
    throw err;
  }
  return true;
}
