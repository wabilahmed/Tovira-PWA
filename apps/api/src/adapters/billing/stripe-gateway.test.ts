import { describe, it, expect, vi } from 'vitest';
import { StripeGatewayImpl, type StripeLike } from './stripe-gateway.js';

const opts = { secretKey: 'sk_test_x', webhookSecret: 'whsec_x', planPrices: { monthlyBase: 'price_mb', monthlyUnit: 'price_mu', yearlyBase: 'price_yb', yearlyUnit: 'price_yu' }, successUrl: 'http://s', cancelUrl: 'http://c' };

// [P92 · owner, Prompt 89] moved: a plan's Stripe price must match the amount and currency too, so the fake price carries
// them. [P96 · owner, Prompt 91, 30 Nov] moved again: a plan is four prices (the base and the unit, monthly and yearly):
// USD 19.00 and USD 0.30 every month, USD 190.00 and USD 3.00 every year. Every checkout below is for 10,000 messages.
const FOUR: Record<string, { recurring: { interval: string; interval_count: number; usage_type?: string }; unit_amount: number | null; currency: string; livemode: boolean }> = {
  price_mb: { recurring: { interval: 'month', interval_count: 1, usage_type: 'licensed' }, unit_amount: 1900, currency: 'usd', livemode: false },
  price_mu: { recurring: { interval: 'month', interval_count: 1, usage_type: 'licensed' }, unit_amount: 30, currency: 'usd', livemode: false },
  price_yb: { recurring: { interval: 'year', interval_count: 1, usage_type: 'licensed' }, unit_amount: 19000, currency: 'usd', livemode: false },
  price_yu: { recurring: { interval: 'year', interval_count: 1, usage_type: 'licensed' }, unit_amount: 300, currency: 'usd', livemode: false },
};
const usdPrice = (id: string) => { const p = FOUR[id]; if (!p) throw new Error(`No such price: ${id}`); return p; };
const M = 10_000;

describe('StripeGatewayImpl', () => {
  function fakeStripe(over: Partial<StripeLike> = {}) {
    const sessionCreate = vi.fn(async (_p: Record<string, unknown>) => ({ url: 'https://checkout.stripe.com/abc', id: 'cs_1' }));
    const customerCreate = vi.fn(async (_p: Record<string, unknown>) => ({ id: 'cus_new' }));
    const customerUpdate = vi.fn(async (_id: string, _p: Record<string, unknown>) => ({ id: 'cus_new' }));
    // [PAY-04] The interval guard looks the price up before checkout. By default a price id mentioning
    // "annual" is a yearly price, anything else monthly — so the existing monthly/annual flows verify clean.
    const priceRetrieve = vi.fn(async (id: string) => usdPrice(id));
    const stripe = {
      checkout: { sessions: { create: sessionCreate } },
      customers: { create: customerCreate, update: customerUpdate },
      prices: { retrieve: priceRetrieve },
      webhooks: { constructEvent: () => ({}) },
      ...over,
    } as unknown as StripeLike;
    return { stripe, sessionCreate, customerCreate, customerUpdate, priceRetrieve };
  }

  it('creates a subscription checkout session tagged with the user id', async () => {
    const { stripe, sessionCreate } = fakeStripe();
    const g = new StripeGatewayImpl({ ...opts, stripe });
    const out = await g.createCheckoutSession('user-1', 'a@b.com', 'monthly', M);
    expect(out.url).toContain('checkout.stripe.com');
    expect(sessionCreate.mock.calls[0]![0].client_reference_id).toBe('user-1');
    expect(sessionCreate.mock.calls[0]![0].mode).toBe('subscription');
  });

  // [BILLING-ANCHOR · D1] The subscription must anchor at the PAYMENT MOMENT — Stripe's default when the
  // session sets NO trial and NO explicit anchor. This guard fails if anyone adds a trial_period_days or a
  // billing_cycle_anchor (which would move the renewal off the payment instant). Renewal dates are Stripe's;
  // the app never computes them. MUTATION-PROVEN: add `subscription_data: { trial_period_days: 14 }` to the
  // session params in stripe-gateway.ts → this goes RED.
  it('D1: the session sets no trial and no billing anchor — Stripe anchors the cycle at payment time', async () => {
    const { stripe, sessionCreate } = fakeStripe();
    for (const plan of ['monthly', 'annual'] as const) {
      await new StripeGatewayImpl({ ...opts, stripe }).createCheckoutSession('user-1', 'a@b.com', plan, M);
    }
    for (const call of sessionCreate.mock.calls) {
      const p = call[0] as Record<string, unknown>;
      expect(p.trial_period_days).toBeUndefined();
      expect(p.billing_cycle_anchor).toBeUndefined();
      const subData = (p.subscription_data ?? {}) as Record<string, unknown>;
      expect(subData.trial_period_days).toBeUndefined();
      expect(subData.billing_cycle_anchor).toBeUndefined();
    }
  });

  // INVOICE-DATA: the customer carries the name + the tovira user-id metadata; only that + email.
  it('creates a customer with the name and the user-id metadata, and nothing more', async () => {
    const { stripe, sessionCreate, customerCreate } = fakeStripe();
    const out = await new StripeGatewayImpl({ ...opts, stripe }).createCheckoutSession('user-1', 'a@b.com', 'monthly', M, { name: 'Ahmed Kareem', company: 'Kareem Realty' });
    const params = customerCreate.mock.calls[0]![0] as { email?: string; name?: string; metadata?: Record<string, string> };
    expect(params.email).toBe('a@b.com');
    expect(params.name).toBe('Ahmed Kareem');
    expect(params.metadata).toEqual({ tovira_user_id: 'user-1', company: 'Kareem Realty' });
    // No PII beyond email + name + our own metadata.
    expect(Object.keys(params).sort()).toEqual(['email', 'metadata', 'name']);
    // The session uses the created customer (not a bare customer_email), and reports its id.
    expect(sessionCreate.mock.calls[0]![0].customer).toBe('cus_new');
    expect(out.customerId).toBe('cus_new');
  });

  it('reuses an existing customer instead of creating a duplicate', async () => {
    const { stripe, customerCreate, sessionCreate } = fakeStripe();
    const out = await new StripeGatewayImpl({ ...opts, stripe }).createCheckoutSession('user-1', 'a@b.com', 'monthly', M, { existingCustomerId: 'cus_old' });
    expect(customerCreate).not.toHaveBeenCalled();
    expect(sessionCreate.mock.calls[0]![0].customer).toBe('cus_old');
    expect(out.customerId).toBe('cus_old');
  });

  it('updateCustomer syncs a name/company change to Stripe', async () => {
    const { stripe, customerUpdate } = fakeStripe();
    await new StripeGatewayImpl({ ...opts, stripe }).updateCustomer('cus_1', { name: 'New Name', company: 'NewCo' });
    expect(customerUpdate.mock.calls[0]![0]).toBe('cus_1');
    expect(customerUpdate.mock.calls[0]![1]).toEqual({ name: 'New Name', metadata: { company: 'NewCo' } });
  });

  // [VAT-INVOICE] tax-id (TRN) collection is enabled on the session only when asked.
  it('enables tax_id_collection AND requires a billing address only when collectTaxId is set', async () => {
    const on = fakeStripe();
    await new StripeGatewayImpl({ ...opts, stripe: on.stripe }).createCheckoutSession('u', 'a@b.com', 'monthly', M, { collectTaxId: true });
    expect(on.sessionCreate.mock.calls[0]![0].tax_id_collection).toEqual({ enabled: true });
    // The country decides UAE-taxed vs non-UAE zero-rated — it must be captured when VAT is on.
    expect(on.sessionCreate.mock.calls[0]![0].billing_address_collection).toBe('required');

    const off = fakeStripe();
    await new StripeGatewayImpl({ ...opts, stripe: off.stripe }).createCheckoutSession('u', 'a@b.com', 'monthly', M, { collectTaxId: false });
    expect(off.sessionCreate.mock.calls[0]![0].tax_id_collection).toBeUndefined();
    expect(off.sessionCreate.mock.calls[0]![0].billing_address_collection).toBeUndefined();
  });

  // [PROMO-CODES] Stripe-hosted Checkout accepts + enforces the promotion code; we enable the field
  // and forward NO code ourselves, so a bad/exhausted code can never block creating the session.
  it('enables promotion codes on the session and forwards no discount of its own', async () => {
    const { stripe, sessionCreate } = fakeStripe();
    const out = await new StripeGatewayImpl({ ...opts, stripe }).createCheckoutSession('u', 'a@b.com', 'monthly', M);
    const params = sessionCreate.mock.calls[0]![0] as Record<string, unknown>;
    expect(params.allow_promotion_codes).toBe(true);
    expect(params.discounts).toBeUndefined(); // we never pass a code → creation can't be rejected for one
    expect(out.url).toContain('checkout.stripe.com'); // full-price checkout always succeeds
  });

  // [PROMO-CODES] A discount lands in the invoice TOTAL (post-discount); Stripe's subtotal is the list
  // price. We must read `total`, so VAT later decomposes from the discounted amount, not the list.
  it('reads the DISCOUNTED invoice total (not the pre-discount subtotal)', async () => {
    const stripe = {
      checkout: { sessions: { create: async () => ({ url: '', id: '' }) } },
      customers: { create: async () => ({ id: 'c' }), update: async () => ({ id: 'c' }) },
      // list 29900, a 44% off coupon → total 16744; subtotal stays at the list price.
      webhooks: { constructEvent: () => ({ id: 'evt_d', type: 'invoice.payment_succeeded', data: { object: { id: 'in_d', customer: 'cus_1', subtotal: 29900, total: 16744, created: 1_762_000_000, customer_address: { country: 'AE' } } } }) },
    } as unknown as StripeLike;
    const event = new StripeGatewayImpl({ ...opts, stripe }).constructEvent('{}', 'sig');
    expect(event!.invoiceTotalFils).toBe(16744); // the discounted total, not 29900
  });

  // [P44-2] revenue: a renewal invoice's top-level period looks back one period; the LINE period is the one paid for.
  it('[P44-2] reads the invoice currency and the first line\'s service period start', async () => {
    const stripe = {
      checkout: { sessions: { create: async () => ({ url: '', id: '' }) } },
      customers: { create: async () => ({ id: 'c' }), update: async () => ({ id: 'c' }) },
      webhooks: { constructEvent: () => ({ id: 'evt_r', type: 'invoice.paid', data: { object: { id: 'in_r', customer: 'cus_1', total: 29900, currency: 'aed', created: 1_762_000_000, period_start: 1_759_000_000, lines: { data: [{ period: { start: 1_762_000_000, end: 1_764_600_000 } }] } } } }) },
    } as unknown as StripeLike;
    const event = new StripeGatewayImpl({ ...opts, stripe }).constructEvent('{}', 'sig');
    expect(event).toMatchObject({ invoiceCurrency: 'aed', invoiceLinePeriodStart: 1_762_000_000_000 });
  });

  it('[P44-2] reads a completed Checkout session\'s id, amount paid and currency (top-up revenue)', async () => {
    const stripe = {
      checkout: { sessions: { create: async () => ({ url: '', id: '' }) } },
      customers: { create: async () => ({ id: 'c' }), update: async () => ({ id: 'c' }) },
      webhooks: { constructEvent: () => ({ id: 'evt_t', type: 'checkout.session.completed', data: { object: { id: 'cs_9', mode: 'payment', client_reference_id: 'u1', amount_total: 4900, currency: 'aed', metadata: { topup_option_id: 'pack_50' } } } }) },
    } as unknown as StripeLike;
    const event = new StripeGatewayImpl({ ...opts, stripe }).constructEvent('{}', 'sig');
    expect(event).toMatchObject({ checkoutSessionId: 'cs_9', amountTotalFils: 4900, checkoutCurrency: 'aed', topUpOptionId: 'pack_50', mode: 'payment' });
  });

  // [P44-3] Since API 2025-03-31 the subscription's period lives on its items, not the subscription; and an invoice's
  // top-level period looks back one period on a renewal, so it is never the subscription period.
  it('[P44-3] a subscription event reads its period from the item (clover/dahlia shape), else the legacy top level', async () => {
    const mk = (object: object) => ({
      checkout: { sessions: { create: async () => ({ url: '', id: '' }) } },
      customers: { create: async () => ({ id: 'c' }), update: async () => ({ id: 'c' }) },
      webhooks: { constructEvent: () => ({ id: 'evt_s', type: 'customer.subscription.updated', data: { object } }) },
    }) as unknown as StripeLike;
    const item = new StripeGatewayImpl({ ...opts, stripe: mk({ id: 'sub_1', object: 'subscription', customer: 'cus_1', status: 'active', cancel_at_period_end: true, items: { data: [{ current_period_start: 1_793_015_392, current_period_end: 1_795_693_792 }] } }) }).constructEvent('{}', 'sig');
    expect(item).toMatchObject({ subscriptionId: 'sub_1', customerId: 'cus_1', currentPeriodStart: 1_793_015_392_000, currentPeriodEnd: 1_795_693_792_000, cancelAtPeriodEnd: true });
    const legacy = new StripeGatewayImpl({ ...opts, stripe: mk({ id: 'sub_1', object: 'subscription', customer: 'cus_1', current_period_start: 1_793_015_392, current_period_end: 1_795_693_792 }) }).constructEvent('{}', 'sig');
    expect(legacy).toMatchObject({ currentPeriodStart: 1_793_015_392_000, currentPeriodEnd: 1_795_693_792_000 });
  });

  it('[P44-3] NEGATIVE: an invoice\'s top-level (look-back) period is never read as the subscription period', async () => {
    const stripe = {
      checkout: { sessions: { create: async () => ({ url: '', id: '' }) } },
      customers: { create: async () => ({ id: 'c' }), update: async () => ({ id: 'c' }) },
      webhooks: { constructEvent: () => ({ id: 'evt_r', type: 'invoice.paid', data: { object: { id: 'in_r', customer: 'cus_1', subscription: 'sub_1', total: 29900, period_start: 1_790_000_000, period_end: 1_793_015_392, lines: { data: [{ period: { start: 1_793_015_392, end: 1_795_693_792 } }] } } } }) },
    } as unknown as StripeLike;
    const e = new StripeGatewayImpl({ ...opts, stripe }).constructEvent('{}', 'sig')!;
    expect(e.currentPeriodStart).toBeUndefined();
    expect(e.currentPeriodEnd).toBeUndefined();
    expect(e).toMatchObject({ invoiceLinePeriodStart: 1_793_015_392_000, invoiceLinePeriodEnd: 1_795_693_792_000 });
  });

  it('[P44-3] subscriptionPeriod fetches the subscription and reads its item period', async () => {
    const stripe = {
      checkout: { sessions: { create: async () => ({ url: '', id: '' }) } },
      customers: { create: async () => ({ id: 'c' }), update: async () => ({ id: 'c' }) },
      subscriptions: { retrieve: async (id: string) => (id === 'sub_1' ? { id, items: { data: [{ current_period_start: 1_793_015_392, current_period_end: 1_795_693_792 }] } } : Promise.reject(new Error('No such subscription'))) },
    } as unknown as StripeLike;
    const g = new StripeGatewayImpl({ ...opts, stripe });
    expect(await g.subscriptionPeriod('sub_1')).toEqual({ start: 1_793_015_392_000, end: 1_795_693_792_000 });
    expect(await g.subscriptionPeriod('sub_missing')).toBeNull();
  });

  // [VAT] invoice.* events surface the id, total (fils), customer country, and supply date.
  it('extracts invoice fields (id, total, country, supply date) from an invoice event', async () => {
    const stripe = {
      checkout: { sessions: { create: async () => ({ url: '', id: '' }) } },
      customers: { create: async () => ({ id: 'c' }), update: async () => ({ id: 'c' }) },
      webhooks: { constructEvent: () => ({ id: 'evt_9', type: 'invoice.payment_succeeded', data: { object: { id: 'in_9', customer: 'cus_1', total: 29900, created: 1_762_000_000, customer_address: { country: 'AE' } } } }) },
    } as unknown as StripeLike;
    const event = new StripeGatewayImpl({ ...opts, stripe }).constructEvent('{}', 'sig');
    expect(event).toMatchObject({ invoiceId: 'in_9', invoiceTotalFils: 29900, invoiceCountry: 'AE', invoiceIssuedAtMs: 1_762_000_000_000 });
  });

  it('maps a verified webhook to our event shape', async () => {
    const stripe = {
      checkout: { sessions: { create: async () => ({ url: '', id: '' }) } },
      webhooks: { constructEvent: () => ({ id: 'evt_1', type: 'checkout.session.completed', data: { object: { client_reference_id: 'user-1', customer: 'cus_1', subscription: 'sub_1' } } }) },
    } as unknown as StripeLike;
    const event = new StripeGatewayImpl({ ...opts, stripe }).constructEvent('{}', 'sig');
    expect(event).toEqual({ id: 'evt_1', type: 'checkout.session.completed', userId: 'user-1', customerId: 'cus_1', subscriptionId: 'sub_1' });
  });

  // NEGATIVE: a forged/unsigned event fails verification → null (rejected).
  it('returns null when signature verification throws', async () => {
    const stripe = {
      checkout: { sessions: { create: async () => ({ url: '', id: '' }) } },
      webhooks: { constructEvent: () => { throw new Error('bad signature'); } },
    } as unknown as StripeLike;
    expect(new StripeGatewayImpl({ ...opts, stripe }).constructEvent('{}', 'forged')).toBeNull();
  });

  // [BILL-13] The success URL carries the plan (so the return page can name it) and the top-up tags itself.
  it('appends the plan to the subscription success_url, and topup=1 to the top-up success_url', async () => {
    const { stripe, sessionCreate } = fakeStripe();
    const g = new StripeGatewayImpl({ ...opts, stripe });
    await g.createCheckoutSession('u', 'a@b.com', 'annual', M);
    expect(String(sessionCreate.mock.calls.at(-1)![0].success_url)).toMatch(/[?&]plan=annual/);
    await g.createTopUpCheckout('u', 'a@b.com', 'tier-25', 65);
    expect(String(sessionCreate.mock.calls.at(-1)![0].success_url)).toMatch(/[?&]topup=1/);
  });

  // [P37] The Stripe line item reads as the product the rep bought: "Tovira extra usage: +50%".
  it('names the top-up line item "Tovira extra usage: +50%" (inline price_data, nothing to create in Stripe)', async () => {
    const { stripe, sessionCreate } = fakeStripe();
    const g = new StripeGatewayImpl({ ...opts, stripe });
    // [P92 · owner, Prompt 89] moved: packs are charged in US dollars, the amount in cents (was AED 50 → 5,000 fils)
    await g.createTopUpCheckout('u', 'a@b.com', 'topup_50', 1400, { productName: 'Tovira extra usage: +50%' });
    const item = (sessionCreate.mock.calls.at(-1)![0] as { line_items: Array<{ price_data: unknown }> }).line_items[0]!;
    expect(item.price_data).toMatchObject({ currency: 'usd', unit_amount: 1400, product_data: { name: 'Tovira extra usage: +50%' } });
  });

  // [PAY-04] NEVER create a checkout on a price that is not the one shown. On a mismatch we refuse BEFORE creating a
  // customer or a session: nothing is charged.
  // [P96 · owner, Prompt 91, 30 Nov] "Extend the health check to all four: amount, currency, interval and mode. Refuse
  // checkout if any is wrong." The pins below moved from the two USD 69 / USD 690 prices to the four.
  describe('[P96] the four plan prices', () => {
    const withPrices = (prices: Record<string, unknown>) => fakeStripe({ prices: { retrieve: vi.fn(async (id: string) => (id in prices ? prices[id] : usdPrice(id))) } } as unknown as Partial<StripeLike>);
    const gw = (stripe: StripeLike) => new StripeGatewayImpl({ ...opts, stripe });

    it('a subscription is the base price (quantity 1) plus the unit price with quantity = messages / 100', async () => {
      const { stripe, sessionCreate } = withPrices({});
      await gw(stripe).createCheckoutSession('u', 'a@b.com', 'monthly', 7500);
      await gw(stripe).createCheckoutSession('u', 'a@b.com', 'annual', 10_000);
      expect(sessionCreate.mock.calls.map((c) => c[0].line_items)).toEqual([
        [{ price: 'price_mb', quantity: 1 }, { price: 'price_mu', quantity: 75 }],
        [{ price: 'price_yb', quantity: 1 }, { price: 'price_yu', quantity: 100 }],
      ]);
      // the plan is carried on the session and on the subscription, so what was paid for is what is stored
      expect(sessionCreate.mock.calls[0]![0].metadata).toEqual({ tovira_user_id: 'u', plan_messages: '7500', plan_interval: 'month' });
      expect((sessionCreate.mock.calls[1]![0].subscription_data as { metadata: unknown }).metadata).toEqual({ tovira_user_id: 'u', plan_messages: '10000', plan_interval: 'year' });
    });
    it('NEGATIVE: 999, 1,050 and 50,100 messages open no checkout and create no customer', async () => {
      const { stripe, sessionCreate, customerCreate } = withPrices({});
      for (const n of [999, 1050, 50_100]) await expect(gw(stripe).createCheckoutSession('u', 'a@b.com', 'monthly', n)).rejects.toThrow();
      expect(sessionCreate).not.toHaveBeenCalled();
      expect(customerCreate).not.toHaveBeenCalled();
    });
    it('NEGATIVE: if ANY of the four is wrong, no checkout opens on either plan (amount, currency, interval, count, metered, no amount)', async () => {
      const wrongs: Array<Record<string, unknown>> = [
        { price_mb: { ...FOUR.price_mb, unit_amount: 6900 } }, // the old USD 69.00
        { price_mu: { ...FOUR.price_mu, unit_amount: 3 } },
        { price_yb: { ...FOUR.price_yb, currency: 'aed', unit_amount: 299000 } },
        { price_yu: { ...FOUR.price_yu, recurring: { interval: 'month', interval_count: 1, usage_type: 'licensed' } } }, // a yearly price billed monthly
        { price_mb: { ...FOUR.price_mb, recurring: { interval: 'month', interval_count: 3, usage_type: 'licensed' } } },
        { price_mu: { ...FOUR.price_mu, recurring: { interval: 'month', interval_count: 1, usage_type: 'metered' } } }, // metered: a quantity cannot be set
        { price_yu: { ...FOUR.price_yu, unit_amount: null } }, // tiered: no fixed amount
        { price_yb: { ...FOUR.price_yb, recurring: null } }, // a one-time price
      ];
      for (const wrong of wrongs) {
        const { stripe, sessionCreate, customerCreate } = withPrices(wrong);
        for (const plan of ['monthly', 'annual'] as const) await expect(gw(stripe).createCheckoutSession('u', 'a@b.com', plan, M)).rejects.toMatchObject({ name: 'PriceIntervalMismatchError' });
        expect(sessionCreate).not.toHaveBeenCalled();
        expect(customerCreate).not.toHaveBeenCalled();
        expect((await gw(stripe).verifyPlanPrices()).filter((c) => !c.ok)).toHaveLength(1);
      }
    });
    it('NEGATIVE: a price id that is not set, or cannot be read, refuses the checkout and is named in the health view', async () => {
      const { stripe, sessionCreate } = withPrices({});
      const g = new StripeGatewayImpl({ ...opts, planPrices: { monthlyBase: 'price_mb', monthlyUnit: 'price_mu', yearlyBase: 'price_yb' }, stripe });
      await expect(g.createCheckoutSession('u', 'a@b.com', 'monthly', M)).rejects.toMatchObject({ name: 'PriceIntervalMismatchError' });
      expect(sessionCreate).not.toHaveBeenCalled();
      expect((await g.verifyPlanPrices()).find((c) => !c.ok)).toMatchObject({ plan: 'annual', part: 'unit', setting: 'STRIPE_YEARLY_UNIT_PRICE_ID', error: 'missing', ok: false });
      const none = new StripeGatewayImpl({ ...opts, planPrices: {}, stripe });
      expect((await none.verifyPlanPrices()).map((c) => [c.setting, c.error])).toEqual([['STRIPE_MONTHLY_BASE_PRICE_ID', 'missing'], ['STRIPE_MONTHLY_UNIT_PRICE_ID', 'missing'], ['STRIPE_YEARLY_BASE_PRICE_ID', 'missing'], ['STRIPE_YEARLY_UNIT_PRICE_ID', 'missing']]);
      const dead = fakeStripe({ prices: { retrieve: vi.fn(async () => { throw new Error('No such price'); }) } } as unknown as Partial<StripeLike>);
      const checks = await gw(dead.stripe).verifyPlanPrices();
      expect(checks.every((c) => c.ok === false && c.error === 'lookup_failed' && c.unitAmount === null && c.currency === null)).toBe(true);
    });
    it('the health view: all four, each with what Stripe holds (amount, currency, interval, mode) and what it must be', async () => {
      const { stripe } = withPrices({ price_yb: { recurring: { interval: 'year', interval_count: 1 }, unit_amount: 69000, currency: 'usd', livemode: true } });
      const checks = await gw(stripe).verifyPlanPrices();
      expect(checks.map((c) => [c.plan, c.part, c.priceId, c.currency, c.unitAmount, c.interval, c.intervalCount, c.livemode, c.expectedUnitAmount, c.ok])).toEqual([
        ['monthly', 'base', 'price_mb', 'usd', 1900, 'month', 1, false, 1900, true],
        ['monthly', 'unit', 'price_mu', 'usd', 30, 'month', 1, false, 30, true],
        ['annual', 'base', 'price_yb', 'usd', 69000, 'year', 1, true, 19000, false],
        ['annual', 'unit', 'price_yu', 'usd', 300, 'year', 1, false, 300, true],
      ]);
    });
  });

  // [P96 · owner, Prompt 91] Changing a plan in Stripe.
  describe('[P96] changing a plan', () => {
    function planStripe(over: { pay?: () => Promise<{ status: string | null }>; pm?: string | null } = {}) {
      const calls: Array<[string, unknown, unknown?]> = [];
      const sub = { id: 'sub_1', default_payment_method: over.pm === undefined ? 'pm_1' : over.pm, items: { data: [{ id: 'si_base', quantity: 1, price: { id: 'price_mb' } }, { id: 'si_unit', quantity: 50, price: { id: 'price_mu' } }] } };
      const base = fakeStripe();
      const stripe = {
        ...base.stripe,
        subscriptions: { retrieve: async () => sub, update: async (id: string, p: unknown) => { calls.push(['subscriptions.update', id, p]); return {}; } },
        invoiceItems: { create: async (p: unknown) => { calls.push(['invoiceItems.create', p]); return { id: 'ii_1' }; } },
        invoices: {
          create: async (p: unknown) => { calls.push(['invoices.create', p]); return { id: 'in_1' }; },
          finalizeInvoice: async (id: string) => { calls.push(['invoices.finalize', id]); return { id }; },
          pay: async (id: string, p: unknown) => { calls.push(['invoices.pay', id, p]); return (over.pay ?? (async () => ({ status: 'paid' })))(); },
          voidInvoice: async (id: string) => { calls.push(['invoices.void', id]); return {}; },
          del: async (id: string) => { calls.push(['invoices.del', id]); return {}; },
        },
        subscriptionSchedules: {
          create: async (p: unknown) => { calls.push(['schedules.create', p]); return { id: 'sub_sched_1', phases: [{ start_date: 1000, end_date: 2000, items: [{ price: 'price_mb', quantity: 1 }, { price: 'price_mu', quantity: 50 }] }] }; },
          update: async (id: string, p: unknown) => { calls.push(['schedules.update', id, p]); return {}; },
          release: async (id: string) => { calls.push(['schedules.release', id]); return {}; },
        },
      } as unknown as StripeLike;
      return { g: new StripeGatewayImpl({ ...opts, stripe }), calls };
    }
    const change = { userId: 'u', toMessages: 10_000, interval: 'month' as const, start: 'now' as const };

    it('the number billed from the next renewal: the unit item quantity, with no proration (no charge now, the renewal date unmoved)', async () => {
      const { g, calls } = planStripe();
      await g.setPlanQuantity('sub_1', 'monthly', 10_000);
      expect(calls).toEqual([['subscriptions.update', 'sub_1', { items: [{ id: 'si_unit', quantity: 100 }], proration_behavior: 'none' }]]);
    });
    it('a raise is charged as one invoice of exactly the amount, paid with the subscription card, tagged so it is never taken for a renewal', async () => {
      const { g, calls } = planStripe();
      const r = await g.chargePlanChange({ customerId: 'cus_1', subscriptionId: 'sub_1', amountCents: 1500, description: 'Tovira: 10,000 messages a month (was 5,000)', change });
      expect(r).toEqual({ status: 'paid', invoiceId: 'in_1' });
      expect(calls.map((c) => c[0])).toEqual(['invoices.create', 'invoiceItems.create', 'invoices.finalize', 'invoices.pay']);
      expect(calls[0]![1]).toMatchObject({ customer: 'cus_1', currency: 'usd', auto_advance: false, pending_invoice_items_behavior: 'exclude', metadata: { tovira_plan_change: '1', tovira_user_id: 'u', to_messages: '10000', plan_interval: 'month', start: 'now' } });
      expect((calls[0]![1] as Record<string, unknown>).subscription).toBeUndefined();
      expect(calls[1]![1]).toMatchObject({ customer: 'cus_1', invoice: 'in_1', amount: 1500, currency: 'usd' });
      expect(calls[3]).toEqual(['invoices.pay', 'in_1', { payment_method: 'pm_1', off_session: true }]);
    });
    it('NEGATIVE: a declined card, or one that needs the bank, is "failed": the invoice is voided and the subscription is not touched', async () => {
      for (const [err, reason] of [[Object.assign(new Error('declined'), { type: 'StripeCardError', code: 'card_declined' }), 'declined'], [Object.assign(new Error('3ds'), { type: 'StripeCardError', code: 'authentication_required' }), 'authentication_required']] as const) {
        const { g, calls } = planStripe({ pay: async () => { throw err; } });
        expect(await g.chargePlanChange({ customerId: 'cus_1', subscriptionId: 'sub_1', amountCents: 1500, description: 'x', change })).toEqual({ status: 'failed', reason });
        expect(calls.at(-1)).toEqual(['invoices.void', 'in_1']);
        expect(calls.some((c) => c[0] === 'subscriptions.update')).toBe(false);
      }
      const open = planStripe({ pay: async () => ({ status: 'open' }) });
      expect(await open.g.chargePlanChange({ customerId: 'cus_1', subscriptionId: 'sub_1', amountCents: 1500, description: 'x', change })).toEqual({ status: 'failed', reason: 'declined' });
      expect(open.calls.at(-1)).toEqual(['invoices.void', 'in_1']);
    });
    it('NEGATIVE: no card on the subscription: nothing is created; a zero or fractional amount is never charged', async () => {
      const { g, calls } = planStripe({ pm: null });
      expect(await g.chargePlanChange({ customerId: 'cus_1', subscriptionId: 'sub_1', amountCents: 1500, description: 'x', change })).toEqual({ status: 'failed', reason: 'no_card' });
      expect(calls).toEqual([]);
      for (const bad of [0, -5, 12.5]) await expect(planStripe().g.chargePlanChange({ customerId: 'cus_1', subscriptionId: 'sub_1', amountCents: bad, description: 'x', change })).rejects.toThrow();
    });
    it('monthly to yearly: a schedule keeps this month as it is, then starts the yearly prices at its end; nothing is prorated', async () => {
      const { g, calls } = planStripe();
      expect(await g.scheduleSwitchToYearly('sub_1', 5000)).toEqual({ scheduleId: 'sub_sched_1', effectiveAt: 2_000_000 });
      expect(calls[0]).toEqual(['schedules.create', { from_subscription: 'sub_1' }]);
      expect(calls[1]).toEqual(['schedules.update', 'sub_sched_1', {
        end_behavior: 'release', proration_behavior: 'none',
        phases: [
          { start_date: 1000, end_date: 2000, proration_behavior: 'none', items: [{ price: 'price_mb', quantity: 1 }, { price: 'price_mu', quantity: 50 }] },
          { start_date: 2000, proration_behavior: 'none', items: [{ price: 'price_yb', quantity: 1 }, { price: 'price_yu', quantity: 50 }] },
        ],
      }]);
      await g.releaseSchedule('sub_sched_1');
      expect(calls.at(-1)).toEqual(['schedules.release', 'sub_sched_1']);
    });
    it('a plan-raise invoice event carries its tag; a renewal invoice carries none', () => {
      const ev = (metadata: Record<string, string>) => new StripeGatewayImpl({ ...opts, stripe: { webhooks: { constructEvent: () => ({ id: 'evt_1', type: 'invoice.paid', data: { object: { id: 'in_1', customer: 'cus_1', total: 1500, currency: 'usd', metadata } } }) } } as unknown as StripeLike }).constructEvent('{}', 'sig');
      expect(ev({ tovira_plan_change: '1', tovira_user_id: 'u', to_messages: '10000', plan_interval: 'year', start: 'next', effective_at: '5000' })!.planChange).toEqual({ userId: 'u', toMessages: 10_000, interval: 'year', start: 'next', effectiveAt: 5000 });
      expect(ev({})!.planChange).toBeUndefined();
      expect(ev({ tovira_plan_change: '1', tovira_user_id: 'u', to_messages: 'lots', plan_interval: 'year' })!.planChange).toBeUndefined();
    });
  });
});

/**
 * [P29] Stripe goes LIVE: an account whose stored customer id came from TEST mode gets
 *   "No such customer: 'cus_…'; a similar object exists in test mode, but a live mode key was used…"
 * (resource_missing, param customer) from every live call that names it. Checkout, top-up and the portal now
 * create a fresh customer in the current mode, retry once, and hand back the new id for the app to store; a
 * Settings name sync on such a customer is a no-op (the next checkout carries the name). Anything else still throws.
 * (The fake key below is a test key on purpose — the mode mismatch comes from Stripe's error, not the key string.)
 */
describe('[P29] a test-mode customer id in live mode', () => {
  const opts = { secretKey: 'sk_test_x', webhookSecret: 'whsec_x', planPrices: { monthlyBase: 'price_mb', monthlyUnit: 'price_mu', yearlyBase: 'price_yb', yearlyUnit: 'price_yu' }, successUrl: 'http://s', cancelUrl: 'http://c' };
  const noSuchCustomer = () => Object.assign(new Error("No such customer: 'cus_TEST1'; a similar object exists in test mode, but a live mode key was used to make this request."), { type: 'StripeInvalidRequestError', code: 'resource_missing', param: 'customer', statusCode: 400 });
  function modeMismatch(over: { sessionCreate?: (p: Record<string, unknown>) => Promise<unknown>; portalCreate?: (p: Record<string, unknown>) => Promise<unknown>; customerUpdate?: () => Promise<unknown> } = {}) {
    const customerCreate = vi.fn(async (_p: Record<string, unknown>) => ({ id: 'cus_LIVE1' }));
    const sessionCreate = vi.fn(over.sessionCreate ?? (async (p: Record<string, unknown>) => {
      if (p.customer === 'cus_TEST1') throw noSuchCustomer();
      return { url: 'https://checkout.stripe.com/live', id: 'cs_live' };
    }));
    const portalCreate = vi.fn(over.portalCreate ?? (async (p: Record<string, unknown>) => {
      if (p.customer === 'cus_TEST1') throw noSuchCustomer();
      return { url: `https://billing.stripe.com/p/${String(p.customer)}` };
    }));
    const stripe = {
      checkout: { sessions: { create: sessionCreate } },
      customers: { create: customerCreate, update: vi.fn(over.customerUpdate ?? (async () => { throw noSuchCustomer(); })) },
      prices: { retrieve: async (id: string) => usdPrice(id) },
      billingPortal: { sessions: { create: portalCreate } },
      webhooks: { constructEvent: () => ({}) },
    } as unknown as StripeLike;
    return { g: new StripeGatewayImpl({ ...opts, stripe }), customerCreate, sessionCreate, portalCreate };
  }

  it('checkout: creates a fresh customer (name + user-id metadata), retries once, returns the new id', async () => {
    const { g, customerCreate, sessionCreate } = modeMismatch();
    const out = await g.createCheckoutSession('user-1', 'a@b.com', 'monthly', M, { existingCustomerId: 'cus_TEST1', name: 'Ahmed Kareem' });
    expect(out.customerId).toBe('cus_LIVE1');
    expect(out.url).toBe('https://checkout.stripe.com/live');
    expect(customerCreate).toHaveBeenCalledTimes(1);
    expect(customerCreate.mock.calls[0]![0]).toMatchObject({ email: 'a@b.com', name: 'Ahmed Kareem', metadata: { tovira_user_id: 'user-1' } });
    expect(sessionCreate.mock.calls.map((c) => c[0].customer)).toEqual(['cus_TEST1', 'cus_LIVE1']);
  });

  it('top-up: the same — fresh customer, one retry, new id returned', async () => {
    const { g, sessionCreate } = modeMismatch();
    const out = await g.createTopUpCheckout('user-1', 'a@b.com', 'topup_15', 50, { existingCustomerId: 'cus_TEST1' });
    expect(out.customerId).toBe('cus_LIVE1');
    expect(sessionCreate.mock.calls.map((c) => c[0].customer)).toEqual(['cus_TEST1', 'cus_LIVE1']);
  });

  it('portal: fresh customer, portal opened for it, new id returned', async () => {
    const { g, portalCreate } = modeMismatch();
    const out = await g.createPortalSession('cus_TEST1', 'http://app/billing', { userId: 'user-1', email: 'a@b.com' });
    expect(out).toEqual({ url: 'https://billing.stripe.com/p/cus_LIVE1', customerId: 'cus_LIVE1' });
    expect(portalCreate).toHaveBeenCalledTimes(2);
  });

  it('a Settings name sync on a test-mode customer does not fail the save', async () => {
    const { g } = modeMismatch();
    await expect(g.updateCustomer('cus_TEST1', { name: 'X' })).resolves.toBeUndefined();
  });

  it('NEGATIVE: any other Stripe error still throws, and no customer is created', async () => {
    const limited = Object.assign(new Error('rate limited'), { type: 'StripeRateLimitError', code: 'rate_limit' });
    const otherMissing = Object.assign(new Error("No such price: 'price_1'"), { type: 'StripeInvalidRequestError', code: 'resource_missing', param: 'line_items[0][price]' });
    for (const err of [limited, otherMissing]) {
      const { g, customerCreate } = modeMismatch({ sessionCreate: async () => { throw err; } });
      await expect(g.createCheckoutSession('user-1', 'a@b.com', 'monthly', M, { existingCustomerId: 'cus_TEST1' })).rejects.toBe(err);
      expect(customerCreate).not.toHaveBeenCalled();
    }
    const { g } = modeMismatch({ customerUpdate: async () => { throw limited; } });
    await expect(g.updateCustomer('cus_X', { name: 'X' })).rejects.toBe(limited);
  });

  it('NEGATIVE: retries ONCE — if the fresh customer is also refused, the error surfaces (no loop)', async () => {
    const { g, customerCreate, sessionCreate } = modeMismatch({ sessionCreate: async () => { throw noSuchCustomer(); } });
    await expect(g.createCheckoutSession('user-1', 'a@b.com', 'monthly', M, { existingCustomerId: 'cus_TEST1' })).rejects.toThrow(/No such customer/);
    expect(customerCreate).toHaveBeenCalledTimes(1);
    expect(sessionCreate).toHaveBeenCalledTimes(2);
  });
});

/** [P32] Not VAT-registered: with the VAT switch off, NO checkout (subscription or top-up) asks Stripe to
 *  compute, add or collect tax — no automatic_tax, no tax_rates, no tax-id collection — anywhere in the params. */
describe('[P32] checkout sends no tax parameters while the VAT switch is off', () => {
  it('subscription (monthly + annual) and top-up sessions carry no automatic_tax / tax_rates / tax_id_collection', async () => {
    const calls: Array<Record<string, unknown>> = [];
    const stripe = {
      checkout: { sessions: { create: async (p: Record<string, unknown>) => { calls.push(p); return { url: 'https://checkout.stripe.com/x', id: 'cs' }; } } },
      customers: { create: async () => ({ id: 'cus_1' }), update: async () => ({ id: 'cus_1' }) },
      prices: { retrieve: async (id: string) => usdPrice(id) },
      webhooks: { constructEvent: () => ({}) },
    } as unknown as StripeLike;
    const g = new StripeGatewayImpl({ secretKey: 'sk_test_x', webhookSecret: 'whsec_x', planPrices: { monthlyBase: 'price_mb', monthlyUnit: 'price_mu', yearlyBase: 'price_yb', yearlyUnit: 'price_yu' }, successUrl: 'http://s', cancelUrl: 'http://c', stripe });
    await g.createCheckoutSession('u', 'a@b.com', 'monthly', M, { collectTaxId: false });
    await g.createCheckoutSession('u', 'a@b.com', 'annual', M, { collectTaxId: false });
    await g.createTopUpCheckout('u', 'a@b.com', 'topup_15', 50);
    expect(calls).toHaveLength(3);
    for (const p of calls) expect(JSON.stringify(p)).not.toMatch(/automatic_tax|tax_rates|tax_id_collection|tax_behavior/);
  });
});
