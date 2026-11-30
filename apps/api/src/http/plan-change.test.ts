import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createApiServer } from '../server.js';
import { buildInMemoryDeps, type TestDeps } from './test-deps.js';
import { listenForTest } from '../test-support/listen.js';

/**
 * [P96 · owner, Prompt 91, 30 Nov] "Choose your messages" over HTTP: subscribe at a number, see it on the status, see what
 * a change would do, make it. The server works out every amount; the browser sends the number, monthly or yearly, and
 * the Start now choice.
 */
let server: Server;
let base: string;
let deps: TestDeps;
beforeAll(async () => {
  deps = buildInMemoryDeps();
  server = createApiServer(deps);
  await listenForTest(server);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => { await new Promise<void>((r) => server.close(() => r())); });

const H = (t: string) => ({ authorization: `Bearer ${t}`, 'content-type': 'application/json' });
const post = (path: string, token: string, body: unknown) => fetch(`${base}${path}`, { method: 'POST', headers: H(token), body: JSON.stringify(body) });
const get = async (path: string, token: string) => (await (await fetch(`${base}${path}`, { headers: H(token) })).json()) as Record<string, unknown>;
const hook = (o: object) => fetch(`${base}/billing/webhook`, { method: 'POST', headers: { 'stripe-signature': 'whsec_test', 'content-type': 'application/json' }, body: JSON.stringify(o) });

async function subscriber(email: string, messages: number, plan: 'monthly' | 'annual' = 'monthly'): Promise<{ token: string; userId: string; start: number; end: number }> {
  const b = (await (await fetch(`${base}/auth/signup`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: 'password123', consent: true }) })).json()) as { token: string; user: { id: string } };
  expect((await post('/billing/checkout', b.token, { plan, messages })).status).toBe(200);
  const start = Date.now() - 3 * 86_400_000;
  const d = new Date(start);
  const end = plan === 'annual' ? Date.UTC(d.getUTCFullYear() + 1, d.getUTCMonth(), d.getUTCDate(), d.getUTCHours()) : Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), d.getUTCHours());
  deps.stripeStub.setSubscriptionPeriod(`sub_${b.user.id}`, start, end);
  await hook({ id: `evt_sub_${b.user.id}`, type: 'checkout.session.completed', mode: 'subscription', userId: b.user.id, customerId: `cus_test_${b.user.id}`, subscriptionId: `sub_${b.user.id}`, planMessages: messages, planInterval: plan === 'annual' ? 'year' : 'month' });
  return { token: b.token, userId: b.user.id, start, end };
}

describe('[P96] the plan over HTTP', () => {
  it('a new monthly subscriber at 7,500: the status and the allowance both say 7,500', async () => {
    const { token } = await subscriber('p96-new@example.com', 7500);
    expect(await get('/billing/status', token)).toMatchObject({ status: 'active', planMessages: 7500, planInterval: 'month', pendingPlan: null });
    expect(await get('/allowance/status', token)).toMatchObject({ messagesAllowance: 7500, messagesLeft: 7500, packMessagesLeft: 0 });
    expect(deps.stripeStub.checkouts.at(-1)).toMatchObject({ messages: 7500, units: 75, cents: 4150 });
  });

  it('raise to 10,000 with Start now: the quote names the amount, the change charges exactly it, the month has the extra messages', async () => {
    const { token, end } = await subscriber('p96-raise@example.com', 7500);
    const q = await (await post('/billing/plan/quote', token, { plan: 'monthly', messages: 10_000, startNow: true })).json();
    expect(q).toMatchObject({ ok: true, kind: 'raise_now', fromMessages: 7500, toMessages: 10_000, fromPriceCents: 4150, toPriceCents: 4900, chargeNowCents: 750, messagesAddedNow: 2500, priceFrom: end });
    const before = deps.stripeStub.planCharges.length;
    const r = await post('/billing/plan/change', token, { plan: 'monthly', messages: 10_000, startNow: true, expectChargeCents: 750 });
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ status: 'changed', chargedCents: 750 });
    expect(deps.stripeStub.planCharges.slice(before).map((c) => c.amountCents)).toEqual([750]);
    expect(await get('/billing/status', token)).toMatchObject({ planMessages: 10_000, renewsAt: end });
    expect(await get('/allowance/status', token)).toMatchObject({ messagesAllowance: 10_000, messagesLeft: 10_000 });
    // a second tap finds nothing to do and charges nothing
    expect(await (await post('/billing/plan/change', token, { plan: 'monthly', messages: 10_000, startNow: true, expectChargeCents: 750 })).json()).toEqual({ status: 'none' });
    expect(deps.stripeStub.planCharges.length).toBe(before + 1);
  });

  it('lower to 5,000: nothing charged, this month unchanged, the change shown as pending from the renewal', async () => {
    const { token, end } = await subscriber('p96-lower@example.com', 10_000);
    const before = deps.stripeStub.planCharges.length;
    const r = await post('/billing/plan/change', token, { plan: 'monthly', messages: 5000, startNow: true, expectChargeCents: 0 });
    expect(await r.json()).toMatchObject({ status: 'changed', chargedCents: 0, quote: { kind: 'lower', toPriceCents: 3400, messagesFrom: end } });
    expect(deps.stripeStub.planCharges.length).toBe(before);
    expect(await get('/billing/status', token)).toMatchObject({ planMessages: 10_000, pendingPlan: { messages: 5000, interval: 'month', effectiveAt: end } });
    expect(await get('/allowance/status', token)).toMatchObject({ messagesAllowance: 10_000 });
  });

  it('NEGATIVE: a failed payment answers 402, says nothing changed, and changes nothing', async () => {
    const { token } = await subscriber('p96-fail@example.com', 5000);
    deps.stripeStub.planChargeOutcome = () => 'declined';
    try {
      const r = await post('/billing/plan/change', token, { plan: 'monthly', messages: 10_000, startNow: true, expectChargeCents: 1500 });
      expect(r.status).toBe(402);
      const body = (await r.json()) as { error: string; message: string };
      expect(body.error).toBe('charge_failed');
      expect(body.message).toContain('Nothing has changed');
    } finally {
      deps.stripeStub.planChargeOutcome = () => 'paid';
    }
    expect(await get('/billing/status', token)).toMatchObject({ status: 'active', billingState: 'active', planMessages: 5000, pendingPlan: null });
    expect(await get('/allowance/status', token)).toMatchObject({ messagesAllowance: 5000 });
  });

  it('NEGATIVE: the limits: 999 and 50,100 are refused, 1,050 is refused by the server (the picker snaps it before it is sent)', async () => {
    const { token } = await subscriber('p96-limits@example.com', 5000);
    for (const messages of [999, 1050, 50_100, '10000', null]) {
      for (const path of ['/billing/plan/quote', '/billing/plan/change']) {
        const r = await post(path, token, { plan: 'monthly', messages, startNow: true, expectChargeCents: 0 });
        expect([path, messages, r.status]).toEqual([path, messages, 400]);
      }
    }
    expect(((await (await post('/billing/plan/quote', token, { plan: 'monthly', messages: 50_100 })).json()) as { message: string }).message).toContain('hello@tovira.io');
  });

  it('NEGATIVE: a yearly holder trying a monthly level is refused (409), and a monthly holder cannot jump to another yearly number', async () => {
    const y = await subscriber('p96-yearly@example.com', 10_000, 'annual');
    const r = await post('/billing/plan/change', y.token, { plan: 'monthly', messages: 10_000, startNow: true, expectChargeCents: 0 });
    expect(r.status).toBe(409);
    expect(await r.json()).toMatchObject({ error: 'yearly_to_monthly' });
    expect(await get('/billing/status', y.token)).toMatchObject({ planInterval: 'year', planMessages: 10_000, pendingPlan: null });
    const m = await subscriber('p96-monthly@example.com', 10_000);
    expect((await post('/billing/plan/change', m.token, { plan: 'annual', messages: 20_000, startNow: true, expectChargeCents: 0 })).status).toBe(409);
  });

  it('NEGATIVE: the browser cannot set the amount: a wrong expectChargeCents charges nothing, and a subscriber cannot open a second checkout', async () => {
    const { token } = await subscriber('p96-amount@example.com', 5000);
    const before = deps.stripeStub.planCharges.length;
    for (const expectChargeCents of [0, 1, 1499, undefined, '1500']) {
      const r = await post('/billing/plan/change', token, { plan: 'monthly', messages: 10_000, startNow: true, expectChargeCents, amountCents: 1, price: 1 });
      expect(r.status).toBe(409);
    }
    expect(deps.stripeStub.planCharges.length).toBe(before);
    const again = await post('/billing/checkout', token, { plan: 'monthly', messages: 10_000 });
    expect(again.status).toBe(409);
    expect(await again.json()).toMatchObject({ error: 'already_subscribed' });
  });

  it('NEGATIVE: signed out, or on a trial, nothing can be changed', async () => {
    expect((await fetch(`${base}/billing/plan/change`, { method: 'POST', body: '{}' })).status).toBe(401);
    const b = (await (await fetch(`${base}/auth/signup`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'p96-trial@example.com', password: 'password123', consent: true }) })).json()) as { token: string };
    const r = await post('/billing/plan/change', b.token, { plan: 'monthly', messages: 10_000, startNow: true, expectChargeCents: 0 });
    expect(r.status).toBe(409);
    expect(await r.json()).toMatchObject({ error: 'no_subscription' });
  });
});
