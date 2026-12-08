import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { createApiServer } from '../server.js';
import { buildInMemoryDeps, type TestDeps } from './test-deps.js';
import { packGateAed, packMessages, DEFAULT_MONTHLY_AI_ALLOWANCE_AED, MONTHLY_MESSAGES } from '../config.js';
import { listenForTest } from '../test-support/listen.js';

// +25% of the AED 60 allowance = AED 15. Read from config so this can never drift from the top-up amount.
// [P83] the retired +25% pack now credits 2,500 messages, and the same AED 15 of gate headroom (2,500 × AED 0.006).
const TOPUP25 = packGateAed(packMessages('topup_25')!, DEFAULT_MONTHLY_AI_ALLOWANCE_AED, MONTHLY_MESSAGES);

/**
 * [USAGE-ALLOWANCE · D6/D10/D12] Top-ups: the meter status, the checkout (trial refused, subscribed
 * allowed), and the webhook crediting the allowance exactly once on a replayed event.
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
/** Drive the rep to subscribed via a (stub) subscription webhook. */
async function subscribe(userId: string): Promise<void> {
  await fetch(`${base}/billing/webhook`, { method: 'POST', headers: { 'stripe-signature': 'whsec_test', 'content-type': 'application/json' }, body: JSON.stringify({ id: `evt_sub_${userId}`, type: 'checkout.session.completed', userId }) });
}
async function topUpEvent(id: string, userId: string, optionId: string): Promise<number> {
  const r = await fetch(`${base}/billing/webhook`, { method: 'POST', headers: { 'stripe-signature': 'whsec_test', 'content-type': 'application/json' }, body: JSON.stringify({ id, type: 'checkout.session.completed', mode: 'payment', userId, topUpOptionId: optionId }) });
  return r.status;
}

describe('[USAGE-ALLOWANCE · D3/D10] the meter status', () => {
  // [P83 · owner] messages, not a percentage (pin moved by the owner's decision)
  it('a trial rep sees messages read, no top-up option, and a reset date', async () => {
    const { token } = await signup('meter-trial@example.com');
    const s = (await (await fetch(`${base}/allowance/status`, { headers: H(token) })).json()) as { messagesUsed: number; exhausted: boolean; canTopUp: boolean; options: unknown[]; resetAt: string };
    expect(s.messagesUsed).toBe(0);
    expect(s.exhausted).toBe(false);
    expect(s.canTopUp).toBe(false); // D10 — no top-ups in trial
    expect(s.options).toEqual([]);
    expect(typeof s.resetAt).toBe('string');
  });

  // [P37 · owner, 20 Oct] three packs (AED 50 / 100 / 150), was five.
  it('a subscribed rep sees the three top-up options', async () => {
    const { token, userId } = await signup('meter-sub@example.com');
    await subscribe(userId);
    const s = (await (await fetch(`${base}/allowance/status`, { headers: H(token) })).json()) as { canTopUp: boolean; options: unknown[] };
    expect(s.canTopUp).toBe(true);
    expect(s.options).toHaveLength(3);
  });

  // [P99 · owner, Prompt 92, 8 Dec] pin moved: "exhausted" means no messages left, and nothing else. Reaching the old
  // AI cost line no longer sets it (there is no cost stop).
  it('shows exhausted once the messages are used up', async () => {
    const { token, userId } = await signup('meter-exhausted@example.com');
    await deps.useAllMessages(userId);
    const s = (await (await fetch(`${base}/allowance/status`, { headers: H(token) })).json()) as { exhausted: boolean };
    expect(s.exhausted).toBe(true);
  });
  it('NEGATIVE: a rep past the old AI cost line with messages left is not exhausted', async () => {
    const { token, userId } = await signup('meter-cost@example.com');
    await deps.exhaustAllowance(userId);
    const s = (await (await fetch(`${base}/allowance/status`, { headers: H(token) })).json()) as { exhausted: boolean };
    expect(s.exhausted).toBe(false);
  });
});

describe('[USAGE-ALLOWANCE · D6/D10] top-up checkout', () => {
  it('a trial rep is refused (403) — no card on file', async () => {
    const { token } = await signup('topup-trial@example.com');
    const res = await fetch(`${base}/billing/top-up`, { method: 'POST', headers: H(token), body: JSON.stringify({ optionId: 'topup_25' }) });
    expect(res.status).toBe(403);
    expect((await res.json() as { error: string }).error).toBe('top_up_requires_subscription');
  });

  it('a subscribed rep gets a checkout url for the chosen option', async () => {
    const { token, userId } = await signup('topup-sub@example.com');
    await subscribe(userId);
    const res = await fetch(`${base}/billing/top-up`, { method: 'POST', headers: H(token), body: JSON.stringify({ optionId: 'topup_50' }) });
    expect(res.status).toBe(200);
    expect((await res.json() as { url: string }).url).toContain('topup_50');
  });

  it('rejects an unknown option', async () => {
    const { token, userId } = await signup('topup-bad@example.com');
    await subscribe(userId);
    const res = await fetch(`${base}/billing/top-up`, { method: 'POST', headers: H(token), body: JSON.stringify({ optionId: 'topup_999' }) });
    expect(res.status).toBe(400);
  });
});

describe('[USAGE-ALLOWANCE · D12] the top-up webhook credits exactly once', () => {
  it('a replayed webhook event credits the allowance only once', async () => {
    const { userId } = await signup('topup-webhook@example.com');
    // +25% = AED 15 credited (TOPUP25, derived from the allowance).
    expect(await topUpEvent('evt_topup_once', userId, 'topup_25')).toBe(200);
    const after = (await deps.allowanceStatus.status(userId)).topupAed;
    expect(after).toBe(TOPUP25);
    // Replay the SAME event id — must NOT credit again (D12).
    expect(await topUpEvent('evt_topup_once', userId, 'topup_25')).toBe(200);
    expect((await deps.allowanceStatus.status(userId)).topupAed).toBe(TOPUP25);
  });

  // [FIX 5] A credit failure must not lose the top-up: the event is NOT recorded, the webhook returns
  // non-2xx, and Stripe's retry credits it exactly once.
  it('a credit failure leaves the event un-recorded; the retry credits once', async () => {
    const { userId } = await signup('topup-retry@example.com');
    // Fail the first credit (simulate a DB blip mid-transaction), succeed on the retry.
    const realTopUp = deps.aiAllowance.topUp.bind(deps.aiAllowance);
    let failedOnce = false;
    deps.aiAllowance.topUp = async (u, pk, aed, messages) => {
      if (!failedOnce) { failedOnce = true; throw new Error('db blip mid-credit'); }
      return realTopUp(u, pk, aed, messages);
    };
    try {
      const first = await topUpEvent('evt_topup_retry', userId, 'topup_25');
      expect(first).toBe(500); // non-2xx → Stripe will retry
      expect((await deps.allowanceStatus.status(userId)).topupAed).toBe(0); // nothing credited, event not recorded
      // Stripe retries the SAME event id → now it credits (the event was never recorded as processed).
      const retry = await topUpEvent('evt_topup_retry', userId, 'topup_25');
      expect(retry).toBe(200);
      expect((await deps.allowanceStatus.status(userId)).topupAed).toBe(TOPUP25);
    } finally {
      deps.aiAllowance.topUp = realTopUp;
    }
  });
});
