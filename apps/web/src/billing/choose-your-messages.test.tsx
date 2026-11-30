import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { Billing, type BillingApi } from './Billing.js';
import { PlanPicker } from './PlanPicker.js';
import type { Entitlement } from './billingClient.js';
import type { PlanQuote } from './planCopy.js';
import { FROM_PRICE, planPriceLabel, type Plan } from './plans.js';
import { SubscribeNow } from './SubscribeUpsell.js';

/**
 * [P96 · owner, Prompt 91, 30 Nov] "Choose your messages" on the Subscription screen: the picker (section 3 of the
 * prompt), and changing a plan (the plan now, the plan after, the one sentence, the choice of when, the confirm that
 * names the amount).
 */
const NOW = Date.UTC(2026, 11, 3);
const DEC28 = Date.UTC(2026, 11, 28, 14, 3);
const DAY = 86_400_000;

function Harness({ start = { messages: 10_000, plan: 'monthly' as Plan }, cta = 'Subscribe', onSubmit = () => {} }: { start?: { messages: number; plan: Plan }; cta?: string; onSubmit?: (c: { messages: number; plan: Plan }) => void }): JSX.Element {
  const [c, setC] = useState(start);
  return <PlanPicker messages={c.messages} plan={c.plan} onChange={setC} cta={cta} onSubmit={() => onSubmit(c)} />;
}
const number = (): HTMLInputElement => screen.getByTestId('plan-messages') as HTMLInputElement;
const price = (): string => screen.getByTestId('plan-price').textContent ?? '';

describe('[P96] the picker', () => {
  it('opens on 10,000 with its hint, a Monthly / Yearly switch ("2 months free"), the price, and one button', () => {
    render(<Harness />);
    expect([number().value, price()]).toEqual(['10,000', '$49 a month']);
    expect(screen.getByText('Not sure? Start with 10,000. You can change it any time.')).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Monthly' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('radio', { name: 'Yearly 2 months free' })).toHaveAttribute('aria-checked', 'false');
    expect(within(screen.getByTestId('plan-picker')).getAllByRole('button').map((b) => b.textContent)).toEqual(['−1,000', '−500', '−100', '+100', '+500', '+1,000', 'Subscribe']);
  });
  it('minus and plus for 100, 500 and 1,000 move the number, and the price updates as it changes', async () => {
    render(<Harness />);
    for (const name of ['Add 1,000 messages', 'Add 500 messages', 'Add 100 messages']) await userEvent.click(screen.getByRole('button', { name }));
    expect([number().value, price()]).toEqual(['11,600', planPriceLabel('monthly', 11_600)]);
    for (const name of ['Remove 1,000 messages', 'Remove 500 messages', 'Remove 100 messages']) await userEvent.click(screen.getByRole('button', { name }));
    expect([number().value, price()]).toEqual(['10,000', '$49 a month']);
  });
  it("the owner's examples, typed: $22, $34, $49, $94, $169 a month; yearly at 10,000 is $490 a year", async () => {
    render(<Harness />);
    for (const [n, p] of [['1000', '$22 a month'], ['5000', '$34 a month'], ['10000', '$49 a month'], ['25000', '$94 a month'], ['50000', '$169 a month']] as const) {
      await userEvent.clear(number());
      await userEvent.type(number(), `${n}{Enter}`);
      expect(price()).toBe(p);
    }
    await userEvent.clear(number());
    await userEvent.type(number(), '10000{Enter}');
    await userEvent.click(screen.getByRole('radio', { name: /Yearly/ }));
    expect(price()).toBe('$490 a year');
  });
  it('a typed number snaps to the nearest 100 (1,050 becomes 1,100) and stays between 1,000 and 50,000', async () => {
    const onSubmit = vi.fn();
    render(<Harness onSubmit={onSubmit} />);
    await userEvent.clear(number());
    await userEvent.type(number(), '1050');
    expect(price()).toBe(planPriceLabel('monthly', 1100)); // the price follows as it is typed
    await userEvent.tab();
    expect(number().value).toBe('1,100');
    for (const [typed, becomes] of [['999', '1,000'], ['50100', '50,000'], ['7449', '7,400'], ['x', '7,400']] as const) {
      await userEvent.clear(number());
      await userEvent.type(number(), `${typed}{Enter}`);
      expect(number().value).toBe(becomes);
    }
    await userEvent.click(screen.getByTestId('plan-submit'));
    expect(onSubmit).toHaveBeenLastCalledWith({ messages: 7400, plan: 'monthly' });
  });
  it('NEGATIVE: at 50,000 it stops and offers the sales team; at 1,000 it cannot go lower', async () => {
    render(<Harness start={{ messages: 49_900, plan: 'monthly' }} />);
    expect(screen.queryByTestId('plan-more')).toBeNull();
    expect(screen.getByRole('button', { name: 'Add 500 messages' })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: 'Add 100 messages' }));
    expect(number().value).toBe('50,000');
    expect(screen.getByRole('button', { name: 'Add 100 messages' })).toBeDisabled();
    expect(screen.getByTestId('plan-more')).toHaveTextContent('Need more than 50,000? Contact our sales team.');
    expect(screen.getByRole('link', { name: 'Contact our sales team.' })).toHaveAttribute('href', 'mailto:hello@tovira.io');
    await userEvent.clear(number());
    await userEvent.type(number(), '1000{Enter}');
    for (const name of ['Remove 100 messages', 'Remove 500 messages', 'Remove 1,000 messages']) expect(screen.getByRole('button', { name })).toBeDisabled();
  });
});

// ─── the Subscription screen ───────────────────────────────────────────────────────────────────────────────────────
const active = (over: Partial<Entitlement> = {}): Entitlement => ({ entitled: true, status: 'active', trialEndsAt: 0, renewsAt: DEC28, billingState: 'active', planMessages: 5000, planInterval: 'month', pendingPlan: null, ...over });
const quoteOf = (over: Partial<PlanQuote> = {}): PlanQuote => ({ kind: 'raise_now', interval: 'month', fromMessages: 5000, toMessages: 10_000, fromPriceCents: 3400, toPriceCents: 4900, chargeNowCents: 1500, messagesAddedNow: 5000, messagesFrom: null, priceFrom: DEC28, ...over });
function makeApi(first: Entitlement | null, over: Partial<BillingApi> = {}): BillingApi & { status: ReturnType<typeof vi.fn> } {
  return {
    status: vi.fn().mockResolvedValue(first),
    checkout: vi.fn().mockResolvedValue('https://checkout.test/x'),
    portal: vi.fn().mockResolvedValue('https://portal.test/x'),
    quotePlan: vi.fn().mockResolvedValue({ ok: true, quote: quoteOf() }),
    changePlan: vi.fn().mockResolvedValue({ ok: true, quote: quoteOf(), chargedCents: 1500 }),
    ...over,
  } as BillingApi & { status: ReturnType<typeof vi.fn> };
}

describe('[P96] a new subscriber', () => {
  it('a trial sees the picker and "Subscribe"; the checkout is for the number and plan chosen', async () => {
    const api = makeApi({ entitled: true, status: 'trialing', trialEndsAt: NOW + 3 * DAY });
    const onRedirect = vi.fn();
    render(<Billing api={api} now={NOW} onRedirect={onRedirect} />);
    expect(await screen.findByTestId('trial-status')).toHaveTextContent(/3 days left/i);
    expect([number().value, price()]).toEqual(['10,000', '$49 a month']);
    for (let i = 0; i < 2; i++) await userEvent.click(screen.getByRole('button', { name: 'Remove 1,000 messages' }));
    await userEvent.click(screen.getByRole('button', { name: 'Remove 500 messages' }));
    expect(price()).toBe('$41.50 a month');
    await userEvent.click(screen.getByRole('button', { name: 'Subscribe' }));
    expect(api.checkout).toHaveBeenCalledWith('monthly', 7500);
    await waitFor(() => expect(onRedirect).toHaveBeenCalledWith('https://checkout.test/x'));
  });
  it('yearly: the same number, the yearly price', async () => {
    const api = makeApi({ entitled: false, status: 'trial_expired', trialEndsAt: 0 });
    render(<Billing api={api} now={NOW} onRedirect={vi.fn()} />);
    await screen.findByTestId('expired');
    await userEvent.click(screen.getByRole('radio', { name: /Yearly/ }));
    expect(price()).toBe('$490 a year');
    await userEvent.click(screen.getByRole('button', { name: 'Subscribe' }));
    expect(api.checkout).toHaveBeenCalledWith('annual', 10_000);
  });
});

describe('[P96] changing a plan', () => {
  it('an existing subscriber sees their plan, the picker opened on it, and "Update plan" (off until something changes)', async () => {
    render(<Billing api={makeApi(active())} now={NOW} />);
    expect(await screen.findByTestId('plan-current')).toHaveTextContent('5,000 messages a month · $34 a month');
    expect(number().value).toBe('5,000');
    expect(screen.getByRole('button', { name: 'Update plan' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Subscribe' })).toBeNull();
  });
  it('raising: the plan now, the plan after, the owner\'s sentence, Start now / Start next month, no refunds, and a button that names the amount', async () => {
    const api = makeApi(active());
    const onChanged = vi.fn();
    render(<Billing api={api} now={NOW} onChanged={onChanged} />);
    await screen.findByTestId('plan-current');
    await userEvent.clear(number());
    await userEvent.type(number(), '10000{Enter}');
    await userEvent.click(screen.getByRole('button', { name: 'Update plan' }));
    expect(api.quotePlan).toHaveBeenCalledWith('monthly', 10_000, true);
    expect(await screen.findByTestId('change-from')).toHaveTextContent('5,000 messages a month · $34 a month');
    expect(screen.getByTestId('change-to')).toHaveTextContent('10,000 messages a month · $49 a month');
    expect(screen.getByTestId('change-sentence')).toHaveTextContent("You'll pay $15 today and get 5,000 more messages now. From 28 Dec you'll pay $49 a month.");
    expect(screen.getByTestId('change-no-refunds')).toHaveTextContent('Payments are not refunded.');
    expect(screen.getByRole('radio', { name: 'Start now' })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'Start next month' })).not.toBeChecked();
    expect(api.changePlan).not.toHaveBeenCalled(); // nothing is charged before the confirm

    api.status.mockResolvedValue(active({ planMessages: 10_000 }));
    await userEvent.click(screen.getByRole('button', { name: 'Pay $15 and add 5,000 messages' }));
    expect(api.changePlan).toHaveBeenCalledWith('monthly', 10_000, true, 1500);
    expect(await screen.findByTestId('plan-done')).toHaveTextContent('You paid $15. You now have 10,000 messages a month.');
    expect(screen.getByTestId('plan-current')).toHaveTextContent('10,000 messages a month · $49 a month');
    expect(onChanged).toHaveBeenCalledTimes(1);
  });
  it('"Start next month" asks the server again and names no payment', async () => {
    const next = quoteOf({ kind: 'raise_next', chargeNowCents: 0, messagesAddedNow: 0, messagesFrom: DEC28 });
    const api = makeApi(active(), { quotePlan: vi.fn(async (_p: Plan, _m: number, startNow: boolean) => ({ ok: true as const, quote: startNow ? quoteOf() : next })), changePlan: vi.fn().mockResolvedValue({ ok: true, quote: next, chargedCents: 0 }) });
    render(<Billing api={api} now={NOW} />);
    await screen.findByTestId('plan-current');
    await userEvent.click(screen.getByRole('button', { name: 'Add 1,000 messages' }));
    await userEvent.click(screen.getByRole('button', { name: 'Update plan' }));
    await userEvent.click(await screen.findByRole('radio', { name: 'Start next month' }));
    await waitFor(() => expect(screen.getByTestId('change-sentence')).toHaveTextContent("Nothing changes this month. From 28 Dec you'll have 10,000 messages for $49 a month."));
    await userEvent.click(screen.getByRole('button', { name: 'Change to 10,000 messages from 28 Dec' }));
    expect(api.changePlan).toHaveBeenCalledWith('monthly', 10_000, false, 0);
    expect(await screen.findByTestId('plan-done')).toHaveTextContent('Your plan changes to 10,000 messages a month on 28 Dec.');
  });
  it('lowering: the owner\'s sentence, and NO Start now / Start next month choice', async () => {
    const lower = quoteOf({ kind: 'lower', fromMessages: 10_000, toMessages: 5000, fromPriceCents: 4900, toPriceCents: 3400, chargeNowCents: 0, messagesAddedNow: 0, messagesFrom: DEC28 });
    const api = makeApi(active({ planMessages: 10_000 }), { quotePlan: vi.fn().mockResolvedValue({ ok: true, quote: lower }), changePlan: vi.fn().mockResolvedValue({ ok: true, quote: lower, chargedCents: 0 }) });
    render(<Billing api={api} now={NOW} />);
    await screen.findByTestId('plan-current');
    await userEvent.clear(number());
    await userEvent.type(number(), '5000{Enter}');
    await userEvent.click(screen.getByRole('button', { name: 'Update plan' }));
    expect(await screen.findByTestId('change-sentence')).toHaveTextContent("Nothing changes this month. From 28 Dec you'll have 5,000 messages for $34 a month.");
    expect(screen.queryByTestId('change-when')).toBeNull();
    expect(screen.queryByRole('radio', { name: 'Start now' })).toBeNull();
    expect(screen.getByTestId('change-no-refunds')).toBeInTheDocument();
    api.status.mockResolvedValue(active({ planMessages: 10_000, pendingPlan: { messages: 5000, interval: 'month', effectiveAt: DEC28 } }));
    await userEvent.click(screen.getByRole('button', { name: 'Change to 5,000 messages from 28 Dec' }));
    expect(api.changePlan).toHaveBeenCalledWith('monthly', 5000, true, 0);
    expect(await screen.findByTestId('plan-pending')).toHaveTextContent('From 28 Dec: 5,000 messages a month · $34 a month.');
    expect(screen.getByTestId('plan-current')).toHaveTextContent('10,000 messages a month · $49 a month'); // this month stays as it is
  });
  it('NEGATIVE: a failed payment says so plainly, stays on the review, and reports no change', async () => {
    const api = makeApi(active(), { changePlan: vi.fn().mockResolvedValue({ ok: false, message: 'Your card was declined for $15.00. Nothing has changed. You can update your card in Manage subscription and try again, or choose Start next month.' }) });
    const onChanged = vi.fn();
    render(<Billing api={api} now={NOW} onChanged={onChanged} />);
    await screen.findByTestId('plan-current');
    await userEvent.click(screen.getByRole('button', { name: 'Add 1,000 messages' }));
    await userEvent.click(screen.getByRole('button', { name: 'Update plan' }));
    await userEvent.click(await screen.findByTestId('change-confirm'));
    expect(await screen.findByTestId('change-error')).toHaveTextContent('Nothing has changed');
    expect(screen.queryByTestId('plan-done')).toBeNull();
    expect(onChanged).not.toHaveBeenCalled();
    expect(screen.getByTestId('plan-current')).toHaveTextContent('5,000 messages a month');
    expect(screen.getByTestId('change-confirm')).toBeEnabled(); // they can try again
  });
  it('NEGATIVE: a double tap on the confirm sends one change', async () => {
    let release: (v: unknown) => void = () => {};
    const api = makeApi(active(), { changePlan: vi.fn(() => new Promise((r) => { release = r; })) as unknown as BillingApi['changePlan'] });
    render(<Billing api={api} now={NOW} />);
    await screen.findByTestId('plan-current');
    await userEvent.click(screen.getByRole('button', { name: 'Add 1,000 messages' }));
    await userEvent.click(screen.getByRole('button', { name: 'Update plan' }));
    const confirm = await screen.findByTestId('change-confirm');
    await userEvent.click(confirm);
    await userEvent.click(confirm);
    expect(confirm).toBeDisabled();
    expect(api.changePlan).toHaveBeenCalledTimes(1);
    release({ ok: true, quote: quoteOf(), chargedCents: 1500 });
    await screen.findByTestId('plan-done');
  });
  it('NEGATIVE: a refused change (the server\'s reason) is shown and nothing is reviewed', async () => {
    const api = makeApi(active(), { quotePlan: vi.fn().mockResolvedValue({ ok: false, message: 'Your last payment failed. Update your card first, then you can change your plan.' }) });
    render(<Billing api={api} now={NOW} />);
    await screen.findByTestId('plan-current');
    await userEvent.click(screen.getByRole('button', { name: 'Add 1,000 messages' }));
    await userEvent.click(screen.getByRole('button', { name: 'Update plan' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Update your card first');
    expect(screen.queryByTestId('plan-change')).toBeNull();
  });
  it('a monthly holder choosing Yearly keeps the number (the picker says so); a yearly holder cannot choose Monthly', async () => {
    const sw = quoteOf({ kind: 'switch_to_yearly', interval: 'year', toMessages: 5000, toPriceCents: 34_000, chargeNowCents: 0, messagesAddedNow: 0, messagesFrom: DEC28 });
    const api = makeApi(active(), { quotePlan: vi.fn().mockResolvedValue({ ok: true, quote: sw }) });
    const { unmount } = render(<Billing api={api} now={NOW} />);
    await screen.findByTestId('plan-current');
    await userEvent.click(screen.getByRole('button', { name: 'Add 1,000 messages' }));
    await userEvent.click(screen.getByRole('radio', { name: /Yearly/ }));
    expect(number().value).toBe('5,000');
    expect(number()).toBeDisabled();
    expect(screen.getByTestId('plan-number-note')).toHaveTextContent('Switching to yearly keeps the number of messages you have now.');
    expect(price()).toBe('$340 a year');
    await userEvent.click(screen.getByRole('button', { name: 'Update plan' }));
    expect(api.quotePlan).toHaveBeenCalledWith('annual', 5000, true);
    expect(await screen.findByTestId('change-sentence')).toHaveTextContent("Nothing changes this month. From 28 Dec you'll pay $340 a year for 5,000 messages a month.");
    expect(screen.getByRole('button', { name: 'Switch to yearly from 28 Dec' })).toBeInTheDocument();
    expect(screen.queryByTestId('change-when')).toBeNull();
    unmount();

    render(<Billing api={makeApi(active({ planInterval: 'year', planMessages: 10_000, renewsAt: Date.UTC(2027, 10, 28) }))} now={NOW} />);
    expect(await screen.findByTestId('plan-current')).toHaveTextContent('10,000 messages a month · $490 a year');
    expect(screen.getByRole('radio', { name: 'Monthly' })).toBeDisabled();
    expect(screen.getByTestId('plan-locked-note')).toHaveTextContent('You can move to a monthly plan when your year ends, on 28 Nov 2027.');
  });
  it('NEGATIVE: free access and a plan from before the change get no picker', async () => {
    const { unmount } = render(<Billing api={makeApi(active({ freeAccess: true, planMessages: null, planInterval: null }))} now={NOW} />);
    await screen.findByTestId('free-access');
    expect(screen.queryByTestId('plan-picker')).toBeNull();
    unmount();
    render(<Billing api={makeApi(active({ planMessages: null, planInterval: null }))} now={NOW} />);
    expect(await screen.findByTestId('plan-legacy')).toHaveTextContent('hello@tovira.io');
    expect(screen.queryByTestId('plan-picker')).toBeNull();
  });
});

describe('[P96] the only fixed price outside the picker', () => {
  it('every Subscribe prompt says "From $22 a month" and opens the plans; it names no other price', async () => {
    const onSubscribe = vi.fn();
    render(<SubscribeNow onSubscribe={onSubscribe} />);
    expect(FROM_PRICE).toBe('From $22 a month');
    expect(screen.getByTestId('subscribe-from')).toHaveTextContent('From $22 a month');
    expect(screen.getByTestId('subscribe-upsell').textContent!.match(/\$[\d,.]+/g)).toEqual(['$22']);
    await userEvent.click(screen.getByRole('button', { name: 'Choose your plan' }));
    expect(onSubscribe).toHaveBeenCalledTimes(1);
  });
});
