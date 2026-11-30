import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { createApiServer } from '../server.js';
import { buildInMemoryDeps, type TestDeps } from './test-deps.js';
import { BillingService } from '../services/billing/billing-service.js';
import { InMemorySubscriptionRepository, InMemoryTrialGrantRepository, InMemoryWebhookEventRepository } from '../adapters/billing/in-memory.js';
import { StubStripeGateway } from '../adapters/billing/stub-stripe.js';
import { listenForTest } from '../test-support/listen.js';

let server: Server;
let base: string;
let deps: TestDeps;
let subs: InMemorySubscriptionRepository;

beforeAll(async () => {
  subs = new InMemorySubscriptionRepository();
  const billing = new BillingService(subs, new InMemoryTrialGrantRepository(), new InMemoryWebhookEventRepository(), new StubStripeGateway('whsec_test'), 14);
  deps = buildInMemoryDeps({ billing });
  server = createApiServer(deps);
  await listenForTest(server);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  await new Promise<void>((r) => server.close(() => r()));
});

async function signup(email: string): Promise<{ token: string; userId: string }> {
  const res = await fetch(`${base}/auth/signup`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: 'password123' }) });
  const b = (await res.json()) as { token: string; user: { id: string } };
  return { token: b.token, userId: b.user.id };
}
async function client(token: string): Promise<string> {
  const res = await fetch(`${base}/clients`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ name: 'C' }) });
  return ((await res.json()) as { id: string }).id;
}

describe('[P5-1/P5-2] trial + billing over HTTP', () => {
  it('a new signup is trialing with full access to paid features', async () => {
    const { token } = await signup('trial-http@example.com');
    const status = (await (await fetch(`${base}/billing/status`, { headers: { authorization: `Bearer ${token}` } })).json()) as { entitled: boolean; status: string };
    expect(status.entitled).toBe(true);
    expect(status.status).toBe('trialing');
    const clientId = await client(token);
    expect((await fetch(`${base}/clients/${clientId}/brief`, { headers: { authorization: `Bearer ${token}` } })).status).toBe(200);
  });

  // NEGATIVE: a client success redirect (no webhook) must NOT grant paid access.
  it('locks paid features once the trial expires with no webhook', async () => {
    const { token, userId } = await signup('expire-http@example.com');
    // Force the trial into the past.
    (await subs.get(userId))!.trialEndsAt = Date.now() - 1000;
    const clientId = await client(token);
    expect((await fetch(`${base}/clients/${clientId}/brief`, { headers: { authorization: `Bearer ${token}` } })).status).toBe(402);
  });

  it('a webhook (source of truth) flips the account to active', async () => {
    const { token, userId } = await signup('webhook-http@example.com');
    (await subs.get(userId))!.trialEndsAt = Date.now() - 1000; // trial over
    const evt = JSON.stringify({ id: 'evt_http_1', type: 'checkout.session.completed', userId, customerId: 'cus_http_1' });
    const wh = await fetch(`${base}/billing/webhook`, { method: 'POST', headers: { 'stripe-signature': 'whsec_test' }, body: evt });
    expect(wh.status).toBe(200);
    const status = (await (await fetch(`${base}/billing/status`, { headers: { authorization: `Bearer ${token}` } })).json()) as { entitled: boolean; status: string };
    expect(status.entitled).toBe(true);
    expect(status.status).toBe('active');
  });

  it('rejects a webhook with a bad signature (400)', async () => {
    const evt = JSON.stringify({ id: 'evt_bad', type: 'checkout.session.completed', userId: 'x' });
    expect((await fetch(`${base}/billing/webhook`, { method: 'POST', headers: { 'stripe-signature': 'nope' }, body: evt })).status).toBe(400);
  });

  it('returns a checkout url and requires auth for status', async () => {
    const { token } = await signup('checkout-http@example.com');
    // [P96 · owner, Prompt 91, 30 Nov] moved: a checkout is for the number of messages the rep chose
    const url = (await (await fetch(`${base}/billing/checkout`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ messages: 10_000 }) })).json()) as { url: string };
    expect(url.url).toContain('checkout.stripe.test');
    expect((await fetch(`${base}/billing/status`)).status).toBe(401);
  });

  // [P5-5] annual plan flows through checkout; monthly is the default.
  it('starts an annual checkout when plan=annual, monthly by default', async () => {
    const { token } = await signup('annual@example.com');
    const auth = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
    const annual = (await (await fetch(`${base}/billing/checkout`, { method: 'POST', headers: auth, body: JSON.stringify({ plan: 'annual', messages: 10_000 }) })).json()) as { url: string };
    expect(annual.url).toContain('plan=annual');
    const monthly = (await (await fetch(`${base}/billing/checkout`, { method: 'POST', headers: auth, body: JSON.stringify({ messages: 7500 }) })).json()) as { url: string };
    expect(monthly.url).toContain('plan=monthly');
    expect(monthly.url).toContain('messages=7500');
    // [P96] NEGATIVE: no number, or one that may not be sold, opens no checkout
    for (const body of [{}, { messages: 999 }, { messages: 1050 }, { messages: 50_100 }, { messages: '10000' }]) {
      expect((await fetch(`${base}/billing/checkout`, { method: 'POST', headers: auth, body: JSON.stringify(body) })).status).toBe(400);
    }
  });

  // [TASK 3] The Stripe Customer Portal (manage subscription) — only once there is a Stripe customer.
  it('opens a Customer Portal session for a subscriber, and 409s before there is one', async () => {
    const { token, userId } = await signup('portal-http@example.com');
    const authH = { authorization: `Bearer ${token}` };
    // No Stripe customer yet → 409 (subscribe first), never a dead link.
    expect((await fetch(`${base}/billing/portal`, { method: 'POST', headers: authH })).status).toBe(409);
    // Give them a customer (as a real checkout/webhook would) and retry.
    await subs.update(userId, { stripeCustomerId: 'cus_portal_1' });
    const res = await fetch(`${base}/billing/portal`, { method: 'POST', headers: authH });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { url: string }).url).toContain('billing.stripe.test/portal');
    // Auth is required.
    expect((await fetch(`${base}/billing/portal`, { method: 'POST' })).status).toBe(401);
  });

  // [TRIAL-14] The extension-incentive endpoint (/billing/incentive) is removed with the usage-gated
  // extension — a flat 14-day trial has no "earn more days" state. Its HTTP tests are deleted here.

  // [P5-4] consent
  it('rejects signup when consent is explicitly refused', async () => {
    const res = await fetch(`${base}/auth/signup`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'noconsent@example.com', password: 'password123', consent: false }) });
    expect(res.status).toBe(400);
  });
});

// [PAY-04] When the plan's Stripe price has the wrong interval, checkout must refuse with a calm,
// retryable message — never a charge on a mismatched price.
describe('[PAY-04] checkout refuses a mismatched price interval (no charge)', () => {
  it('returns 503 "Billing is being set up" instead of opening a mismatched-price checkout', async () => {
    const { PriceIntervalMismatchError } = await import('../ports/billing.js');
    class ThrowingGateway extends StubStripeGateway {
      override async createCheckoutSession(): Promise<never> {
        throw new PriceIntervalMismatchError('price_annual', 'year', 'month');
      }
    }
    const billing = new BillingService(new InMemorySubscriptionRepository(), new InMemoryTrialGrantRepository(), new InMemoryWebhookEventRepository(), new ThrowingGateway('whsec_test'), 14);
    const s = createApiServer(buildInMemoryDeps({ billing }));
    await listenForTest(s);
    const b = `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
    try {
      const token = ((await (await fetch(`${b}/auth/signup`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'pay04@example.com', password: 'password123' }) })).json()) as { token: string }).token;
      const res = await fetch(`${b}/billing/checkout`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ plan: 'annual', messages: 10_000 }) });
      expect(res.status).toBe(503);
      const body = (await res.json()) as { error: string; message: string };
      expect(body.error).toBe('billing_setup');
      expect(body.message).toMatch(/being set up/i);
    } finally {
      await new Promise<void>((r) => s.close(() => r()));
    }
  });
});

// [P14-2] GET /billing/success is the safety net for a delayed/lost webhook: it confirms the payment
// server-side from the Stripe session. It must only activate (and only claim "paid") for a PAID session
// that belongs to the signed-in rep — the return URL alone is never trusted.
describe('[P14-2] GET /billing/success confirms a paid session server-side', () => {
  it('a paid session for THIS user activates the account and reports paid:true', async () => {
    const { token, userId } = await signup('success-ok@example.com');
    const res = await fetch(`${base}/billing/success?session_id=cs_test_${userId}`, { headers: { authorization: `Bearer ${token}` } });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { paid: boolean; entitlement: { status: string } };
    expect(body.paid).toBe(true);
    expect(body.entitlement.status).toBe('active');
  });

  it('a session belonging to ANOTHER user never activates this account (paid:false)', async () => {
    const victim = await signup('success-victim@example.com');
    const attacker = await signup('success-attacker@example.com');
    const res = await fetch(`${base}/billing/success?session_id=cs_test_${attacker.userId}`, { headers: { authorization: `Bearer ${victim.token}` } });
    const body = (await res.json()) as { paid: boolean; entitlement: { status: string } };
    expect(body.paid).toBe(false);
    expect(body.entitlement.status).toBe('trialing'); // victim is untouched (still trialing, NOT active)
  });

  it('a missing session_id reports paid:false (the success page must not claim payment)', async () => {
    const { token } = await signup('success-none@example.com');
    const res = await fetch(`${base}/billing/success`, { headers: { authorization: `Bearer ${token}` } });
    const body = (await res.json()) as { paid: boolean };
    expect(body.paid).toBe(false);
  });
});
