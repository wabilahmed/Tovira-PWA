import { describe, it, expect, vi, beforeEach } from 'vitest';
import { BillingClient } from './billingClient.js';

const fetchMock = vi.fn();
beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('BillingClient', () => {
  it('reads the entitlement status on 200', async () => {
    fetchMock.mockResolvedValueOnce(json(200, { entitled: true, status: 'trialing', trialEndsAt: 123 }));
    const s = await new BillingClient('http://api.test').status();
    expect(s).toMatchObject({ status: 'trialing', entitled: true });
    expect(String(fetchMock.mock.calls[0]![0])).toBe('http://api.test/billing/status');
  });

  it('returns null status on a non-200 or throw', async () => {
    fetchMock.mockResolvedValueOnce(json(401, {}));
    expect(await new BillingClient().status()).toBeNull();
    fetchMock.mockRejectedValueOnce(new Error('offline'));
    expect(await new BillingClient().status()).toBeNull();
  });

  it('starts checkout and returns the URL (POST)', async () => {
    fetchMock.mockResolvedValueOnce(json(200, { url: 'https://checkout.stripe.test/abc' }));
    // [P96 · owner, Prompt 91, 30 Nov] moved: checkout takes the plan and the number of messages and posts both (it used
    // to be called with nothing, and only the POST was checked)
    expect(await new BillingClient('http://api.test').checkout('annual', 7500)).toBe('https://checkout.stripe.test/abc');
    expect(String(fetchMock.mock.calls[0]![0])).toBe('http://api.test/billing/checkout');
    const init = fetchMock.mock.calls[0]![1] as RequestInit;
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual({ plan: 'annual', messages: 7500 });
  });

  it('returns null checkout URL on failure', async () => {
    fetchMock.mockResolvedValueOnce(json(500, {}));
    expect(await new BillingClient().checkout('monthly', 10_000)).toBeNull(); // [P96 · owner, Prompt 91, 30 Nov] moved: called with a plan and a number (it used to be called with nothing)
  });

  // [INVOICE-DATA] set the billing name/company for the Stripe customer.
  it('sets the billing customer name (PATCH /billing/customer)', async () => {
    fetchMock.mockResolvedValueOnce(json(200, { ok: true }));
    expect(await new BillingClient('http://api.test').setCustomer('Ahmed Kareem', 'Kareem Realty')).toBe(true);
    expect(String(fetchMock.mock.calls[0]![0])).toBe('http://api.test/billing/customer');
    const init = fetchMock.mock.calls[0]![1] as RequestInit;
    expect(init.method).toBe('PATCH');
    expect(JSON.parse(String(init.body))).toEqual({ name: 'Ahmed Kareem', company: 'Kareem Realty' });
  });

  it('setCustomer returns false on failure', async () => {
    fetchMock.mockResolvedValueOnce(json(500, {}));
    expect(await new BillingClient().setCustomer('X')).toBe(false);
  });
});
