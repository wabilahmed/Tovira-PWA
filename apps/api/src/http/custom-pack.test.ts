import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { createApiServer } from '../server.js';
import { buildInMemoryDeps, type TestDeps } from './test-deps.js';
import { listenForTest } from '../test-support/listen.js';

/**
 * [P83 · owner, 21 Nov] Packs and the custom pack. The rep types how many messages; the SERVER prices it and opens a
 * one-off Stripe payment at that price. Anything the browser says about the price is ignored. The messages are added
 * only when Stripe confirms the payment (the webhook), exactly like the fixed packs.
 *
 * [P92 · owner, Prompt 89, 28 Nov] moved: "Message packs move to US dollars. These are my prices; do not round or
 * adjust them." +1,500 for USD 14, +3,000 for USD 27, +5,000 for USD 41; custom USD 9.00 per 1,000 below 5,000 messages
 * and USD 8.20 per 1,000 from 5,000, exact to the cent. Every dirham pin below moved to the dollar price (was AED 33 /
 * AED 30 per 1,000, and AED 50 / 100 / 150). What is tested is unchanged: the server sets the price, the webhook credits.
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
async function subscriber(email: string): Promise<{ token: string; userId: string }> {
  const b = (await (await fetch(`${base}/auth/signup`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: 'password123', consent: true }) })).json()) as { token: string; user: { id: string } };
  await fetch(`${base}/billing/webhook`, { method: 'POST', headers: { 'stripe-signature': 'whsec_test', 'content-type': 'application/json' }, body: JSON.stringify({ id: `evt_sub_${b.user.id}`, type: 'checkout.session.completed', userId: b.user.id }) });
  return { token: b.token, userId: b.user.id };
}
const buy = (token: string, body: unknown) => fetch(`${base}/billing/top-up`, { method: 'POST', headers: H(token), body: JSON.stringify(body) });
const paid = (id: string, userId: string, optionId: string, amountTotalFils: number, checkoutCurrency: string | undefined = 'usd') => fetch(`${base}/billing/webhook`, {
  method: 'POST', headers: { 'stripe-signature': 'whsec_test', 'content-type': 'application/json' },
  body: JSON.stringify({ id, type: 'checkout.session.completed', mode: 'payment', userId, topUpOptionId: optionId, amountTotalFils, ...(checkoutCurrency ? { checkoutCurrency } : {}) }),
});
const lastCheckout = () => deps.stripeStub.topUps[deps.stripeStub.topUps.length - 1]!;
const status = async (token: string) => (await (await fetch(`${base}/allowance/status`, { headers: H(token) })).json()) as Record<string, unknown>;

describe('[P83] the custom pack checkout', () => {
  it('the server prices it at the boundaries: 1,000 = USD 9.00, 4,500 = USD 40.50, 5,000 = USD 41.00, 50,000 = USD 410.00', async () => {
    const { token } = await subscriber('custom-bounds@example.com');
    for (const [messages, cents] of [[1000, 900], [4500, 4050], [5000, 4100], [50_000, 41_000]] as const) {
      expect((await buy(token, { messages })).status).toBe(200);
      expect(lastCheckout()).toEqual({ userId: expect.any(String), topUpOptionId: `custom_${messages}`, amountCents: cents, currency: 'usd' });
    }
  });

  it('exact to the cent: 1,500 = USD 13.50, 2,000 = USD 18.00, 5,500 = USD 45.10', async () => {
    const { token } = await subscriber('custom-exact@example.com');
    await buy(token, { messages: 1500 });
    expect(lastCheckout().amountCents).toBe(1350);
    await buy(token, { messages: 2000 });
    expect(lastCheckout().amountCents).toBe(1800);
    await buy(token, { messages: 5500 });
    expect(lastCheckout().amountCents).toBe(4510);
  });

  it('NEGATIVE: a price sent by the browser is ignored; the server recalculates from the message count', async () => {
    const { token } = await subscriber('custom-tamper@example.com');
    expect((await buy(token, { messages: 2000, priceAed: 1, amountAed: 1, price: 1, amountFils: 100, priceCents: 1, amountCents: 1, currency: 'aed' })).status).toBe(200);
    expect(lastCheckout()).toMatchObject({ amountCents: 1800, currency: 'usd' });
  });

  it('NEGATIVE: out of range or off the step is refused with a clear message, and no checkout is opened', async () => {
    const { token } = await subscriber('custom-range@example.com');
    const before = deps.stripeStub.topUps.length;
    for (const [messages, message] of [
      [999, 'The smallest amount is 1,000 messages.'],
      [50_500, 'The largest amount is 50,000 messages.'],
      [4999, 'Choose a number in steps of 500 (for example 4,500 or 5,000).'],
      ['lots', 'Type how many messages you want, from 1,000 to 50,000.'],
    ] as const) {
      const res = await buy(token, { messages });
      expect(res.status).toBe(400);
      expect(((await res.json()) as { message: string }).message).toBe(message);
    }
    expect(deps.stripeStub.topUps.length).toBe(before);
  });

  it('NEGATIVE: a trial account cannot buy a custom pack', async () => {
    const b = (await (await fetch(`${base}/auth/signup`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'custom-trial@example.com', password: 'password123', consent: true }) })).json()) as { token: string };
    expect((await buy(b.token, { messages: 2000 })).status).toBe(403);
  });

  it('messages are added only after the webhook confirms payment, and the Subscription page shows "+N messages added"', async () => {
    const { token, userId } = await subscriber('custom-webhook@example.com');
    const before = await status(token);
    await buy(token, { messages: 2500 });
    expect(await status(token)).toMatchObject({ messagesTotal: before.messagesTotal, lastTopupMessages: null }); // checkout alone adds nothing
    expect((await paid('evt_custom_2500', userId, 'custom_2500', 2250)).status).toBe(200); // USD 22.50
    const after = await status(token);
    expect(after).toMatchObject({ messagesTotal: 12_500, packMessagesLeft: 2500, lastTopupMessages: 2500 });
    expect((await paid('evt_custom_2500', userId, 'custom_2500', 2250)).status).toBe(200); // a replay adds nothing
    expect((await status(token)).messagesTotal).toBe(12_500);
  });

  it('NEGATIVE: a custom pack whose payment does not match the server price is never credited', async () => {
    const { token, userId } = await subscriber('custom-mismatch@example.com');
    await paid('evt_custom_cheap', userId, 'custom_5000', 100);
    expect((await status(token)).messagesTotal).toBe(10_000);
  });

  it('NEGATIVE: the right number in the wrong currency is never credited (4,100 fils is not USD 41.00)', async () => {
    const { token, userId } = await subscriber('custom-currency@example.com');
    await paid('evt_custom_aed', userId, 'custom_5000', 4100, 'aed');
    expect((await status(token)).messagesTotal).toBe(10_000);
    await paid('evt_custom_nocur', userId, 'custom_5000', 4100, '');
    expect((await status(token)).messagesTotal).toBe(10_000);
  });

  // [P96 · owner, Prompt 91, 30 Nov] moved: "removing the old dirham plan and pack numbers". The old dirham price of a
  // custom pack is gone with them (a checkout lasts a day; none opened before 28 Nov is left), so a dirham payment is
  // no longer credited. This test used to expect AED 150.00 for 5,000 to be credited.
  it('NEGATIVE: a custom pack paid in dirhams at its old price is not credited', async () => {
    const { token, userId } = await subscriber('custom-legacy@example.com');
    await paid('evt_custom_legacy', userId, 'custom_5000', 15_000, 'aed');
    expect(await status(token)).toMatchObject({ messagesTotal: 10_000, lastTopupMessages: null });
  });

  it('a fixed pack adds its messages after the webhook (+1,500 for USD 14, +3,000 for USD 27, +5,000 for USD 41)', async () => {
    const { token, userId } = await subscriber('fixed-pack@example.com');
    for (const [id, cents] of [['topup_50', 1400], ['topup_100', 2700], ['topup_150', 4100]] as const) {
      expect((await buy(token, { optionId: id, priceAed: 1, priceCents: 1 })).status).toBe(200);
      expect(lastCheckout()).toMatchObject({ topUpOptionId: id, amountCents: cents, currency: 'usd' });
    }
    await paid('evt_fixed_50', userId, 'topup_50', 1400);
    expect(await status(token)).toMatchObject({ messagesTotal: 11_500, lastTopupMessages: 1500 });
  });

  it('the success page names what was bought: "+N messages added"', async () => {
    const { token, userId } = await subscriber('custom-receipt@example.com');
    const r = (await (await fetch(`${base}/billing/success?session_id=cs_topup_${userId}_custom_3500`, { headers: H(token) })).json()) as { paid: boolean; messagesAdded?: number };
    expect(r).toMatchObject({ paid: true, messagesAdded: 3500 });
  });

  // [P92 · owner, Prompt 89] "Add a test that the plan and pack prices shown match what Stripe will charge."
  it('[P92] what the purchase screen is sent is what the checkout charges: every fixed pack, and every custom amount on sale', async () => {
    const { token } = await subscriber('shown-is-charged@example.com');
    const s = (await status(token)) as { currency: string; options: Array<{ id: string; priceCents: number }>; custom: { min: number; max: number; step: number; bands: Array<{ from: number; centsPer1000: number }> } };
    for (const o of s.options) {
      expect((await buy(token, { optionId: o.id })).status).toBe(200);
      expect(lastCheckout()).toMatchObject({ topUpOptionId: o.id, amountCents: o.priceCents, currency: s.currency });
    }
    // the screen prices a custom amount from the bands it was sent: the same sum the server charges
    const shown = (n: number): number => { let r = s.custom.bands[0]!.centsPer1000; for (const b of s.custom.bands) if (n >= b.from) r = b.centsPer1000; return (n * r) / 1000; };
    for (let n = s.custom.min; n <= s.custom.max; n += s.custom.step) {
      expect((await buy(token, { messages: n })).status).toBe(200);
      expect(lastCheckout()).toMatchObject({ topUpOptionId: `custom_${n}`, amountCents: shown(n), currency: s.currency });
    }
  });

  it('the status carries the packs and the custom range (no percentages)', async () => {
    const { token } = await subscriber('custom-status@example.com');
    const s = await status(token);
    expect(s.currency).toBe('usd');
    expect(s.options).toEqual([
      { id: 'topup_50', label: '+1,500 messages', messages: 1500, priceCents: 1400 },
      { id: 'topup_100', label: '+3,000 messages', messages: 3000, priceCents: 2700 },
      { id: 'topup_150', label: '+5,000 messages', messages: 5000, priceCents: 4100 },
    ]);
    expect(s.custom).toEqual({ min: 1000, max: 50_000, step: 500, bands: [{ from: 1000, centsPer1000: 900 }, { from: 5000, centsPer1000: 820 }] });
    expect(JSON.stringify(s)).not.toMatch(/priceAed|filsPer1000|aed/i);
    for (const k of ['percentUsed', 'rawPercentUsed', 'extraPercentLeft']) expect(s).not.toHaveProperty(k);
  });
});
