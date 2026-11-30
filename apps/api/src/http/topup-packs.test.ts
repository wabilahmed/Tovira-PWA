import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { createApiServer } from '../server.js';
import { buildInMemoryDeps, type TestDeps } from './test-deps.js';
import { TOP_UP_PACKS, TOP_UP_OPTIONS, packMessages, packGateAed, DEFAULT_MONTHLY_AI_ALLOWANCE_AED, MONTHLY_MESSAGES } from '../config.js';
import { listenForTest } from '../test-support/listen.js';

/**
 * [P37 · owner, 20 Oct] Top-up packs: "AED 1 buys 1% of your monthly allowance". Exactly three — AED 50 (+50%),
 * AED 100 (+100%), AED 150 (+150%) — kept in config as {price_aed, percent}; the credit is percent × the monthly
 * allowance at the time of purchase. The AED 65 / 85 / 120 packs are gone: refused at checkout. A checkout
 * already opened under a retired pack id still credits what it was sold for (no paid credit is lost), and
 * top-ups already credited are untouched.
 *
 * [P83 · owner, 21 Nov] Pins moved by the owner's decision: the packs are now messages (+1,500 / +3,000 / +5,000 at the
 * same AED 50 / 100 / 150), each also adding gate headroom at the plan ratio (AED 0.006 a message). A retired pack still
 * credits its share of the month, now in messages, with the same AED headroom it had.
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
async function signup(email: string): Promise<{ token: string; userId: string }> {
  const b = (await (await fetch(`${base}/auth/signup`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: 'password123', consent: true }) })).json()) as { token: string; user: { id: string } };
  return { token: b.token, userId: b.user.id };
}
async function subscribe(userId: string): Promise<void> {
  await fetch(`${base}/billing/webhook`, { method: 'POST', headers: { 'stripe-signature': 'whsec_test', 'content-type': 'application/json' }, body: JSON.stringify({ id: `evt_sub_${userId}`, type: 'checkout.session.completed', userId }) });
}
const credit = (id: string, userId: string, optionId: string) => fetch(`${base}/billing/webhook`, { method: 'POST', headers: { 'stripe-signature': 'whsec_test', 'content-type': 'application/json' }, body: JSON.stringify({ id, type: 'checkout.session.completed', mode: 'payment', userId, topUpOptionId: optionId }) });

describe('[P37] the top-up packs', () => {
  // [P92 · owner, Prompt 89] The packs are now sold in US dollars from services/billing/prices.ts (USD 14 / 27 / 41).
  // config.ts still carries the old dirham numbers, unused for charging: it is a gated file, so removing them is held
  // (BLOCKERS [P92]). This pin stays so they are not changed by accident meanwhile.
  // [P96 · owner, Prompt 91, 30 Nov] the old dirham plan and pack numbers are removed from config.ts ("removing the old dirham plan and pack numbers"); the dollar prices are pinned in services/billing/prices.test.ts. This pin moved from 50/1,500, 100/3,000, 150/5,000 to the messages alone.
  it('config: exactly three packs of 1,500, 3,000 and 5,000 messages, with no dirham price left', () => {
    expect(TOP_UP_PACKS.map((p) => [p.id, p.messages])).toEqual([['topup_50', 1500], ['topup_100', 3000], ['topup_150', 5000]]);
    expect(TOP_UP_OPTIONS.map((o) => o.label)).toEqual(['+1,500 messages', '+3,000 messages', '+5,000 messages']);
    expect(JSON.stringify([TOP_UP_PACKS, TOP_UP_OPTIONS])).not.toMatch(/aed|fils/i);
  });

  it('each credits its messages and the matching gate headroom (the rule holds if the allowance changes)', () => {
    for (const p of TOP_UP_PACKS) {
      expect(packMessages(p.id)).toBe(p.messages);
      expect(packGateAed(p.messages, 60, 10_000)).toBeCloseTo(p.messages * 0.006, 9);
      expect(packGateAed(p.messages, 80, 10_000)).toBeCloseTo(p.messages * 0.008, 9);
    }
  });

  it('a subscriber is offered exactly the three packs', async () => {
    const { token, userId } = await signup('packs-offer@example.com');
    await subscribe(userId);
    // [P92 · owner, Prompt 89] moved: in US dollars, "+1,500 messages: USD 14, +3,000: USD 27, +5,000: USD 41" (was AED 50 / 100 / 150)
    const s = (await (await fetch(`${base}/allowance/status`, { headers: H(token) })).json()) as { currency: string; options: Array<{ id: string; label: string; priceCents: number }> };
    expect(s.currency).toBe('usd');
    expect(s.options.map((o) => [o.priceCents, o.label])).toEqual([[1400, '+1,500 messages'], [2700, '+3,000 messages'], [4100, '+5,000 messages']]);
  });

  it('the webhook credits +5,000 messages (and AED 30 of gate headroom)', async () => {
    const { userId } = await signup('packs-150@example.com');
    await subscribe(userId);
    expect((await credit('evt_pack150', userId, 'topup_150')).status).toBe(200);
    const st = await deps.allowanceStatus.status(userId);
    expect(st.packMessagesLeft).toBe(5000);
    expect(st.topupAed).toBeCloseTo(packGateAed(5000, DEFAULT_MONTHLY_AI_ALLOWANCE_AED, MONTHLY_MESSAGES), 9);
  });

  // [P92 · owner, Prompt 89] moved: what can be charged is USD 14 / 27 / 41 (was AED 50 / 100 / 150), read from what Stripe was asked for
  it('the retired packs are refused at checkout; only the three packs on sale can be charged, at USD 14 / 27 / 41', async () => {
    const { token, userId } = await signup('packs-retired@example.com');
    await subscribe(userId);
    for (const retired of ['topup_15', 'topup_25', 'topup_75']) {
      const res = await fetch(`${base}/billing/top-up`, { method: 'POST', headers: H(token), body: JSON.stringify({ optionId: retired }) });
      expect([retired, res.status]).toEqual([retired, 400]);
    }
    const charged: number[] = [];
    for (const o of TOP_UP_OPTIONS) {
      const res = await fetch(`${base}/billing/top-up`, { method: 'POST', headers: H(token), body: JSON.stringify({ optionId: o.id }) });
      expect(res.status).toBe(200);
      const sent = deps.stripeStub.topUps[deps.stripeStub.topUps.length - 1]!;
      expect([sent.topUpOptionId, sent.currency]).toEqual([o.id, 'usd']);
      charged.push(sent.amountCents);
    }
    expect(charged.sort((a, b) => a - b)).toEqual([1400, 2700, 4100]);
  });

  it('a past top-up keeps exactly what it credited; a retired pack bought before the change still credits its old amount', async () => {
    const { userId } = await signup('packs-past@example.com');
    await subscribe(userId);
    expect((await credit('evt_old_25', userId, 'topup_25')).status).toBe(200); // a +25% bought before the change
    const before = await deps.allowanceStatus.status(userId);
    expect(before.topupAed).toBeCloseTo(0.25 * DEFAULT_MONTHLY_AI_ALLOWANCE_AED, 9); // the same AED 15 as before
    expect(before.packMessagesLeft).toBe(2500); // 25% of the month, in messages
    expect((await credit('evt_new_50', userId, 'topup_50')).status).toBe(200);
    expect((await deps.allowanceStatus.status(userId)).packMessagesLeft).toBe(2500 + 1500);
  });
});

describe('[P37] a balance is for subscribers only', () => {
  it('a balance left on a lapsed account is kept but not usable: AI is refused while unsubscribed', async () => {
    const { token, userId } = await signup('packs-lapsed@example.com');
    await subscribe(userId);
    expect((await credit('evt_lapse_bal', userId, 'topup_100')).status).toBe(200);
    // The subscription ends (the dunning clock's day-30 end).
    const subs = (deps.billing as unknown as { subs: { update(id: string, p: Record<string, unknown>): Promise<void> } }).subs;
    await subs.update(userId, { status: 'canceled' });
    // [P39-7] POST /recall is gone; "Add a note" (POST /captures) is the AI capture a rep can trigger directly.
    const ask = await fetch(`${base}/captures`, { method: 'POST', headers: H(token), body: JSON.stringify({ clientId: 'any', statement: "Sara's budget is 2M" }) });
    expect(ask.status).toBe(402);
    const s = (await (await fetch(`${base}/allowance/status`, { headers: H(token) })).json()) as { canTopUp: boolean; options: unknown[]; packMessagesLeft: number };
    expect(s.packMessagesLeft).toBe(3000); // still on the account
    expect(s.canTopUp).toBe(false); // and no picker
    expect(s.options).toEqual([]);
  });

  it('the top-up checkout refuses every non-subscribed state (trial, lapsed, payment failed)', async () => {
    const subs = (deps.billing as unknown as { subs: { update(id: string, p: Record<string, unknown>): Promise<void> } }).subs;
    const trial = await signup('packs-no-trial@example.com');
    const lapsed = await signup('packs-no-lapsed@example.com');
    await subscribe(lapsed.userId);
    await subs.update(lapsed.userId, { status: 'canceled' });
    const failed = await signup('packs-no-failed@example.com');
    await subscribe(failed.userId);
    await subs.update(failed.userId, { billingState: 'payment_failed' });
    for (const who of [trial, lapsed, failed]) {
      const res = await fetch(`${base}/billing/top-up`, { method: 'POST', headers: H(who.token), body: JSON.stringify({ optionId: 'topup_50' }) });
      expect(res.status).toBe(403);
    }
  });
});
