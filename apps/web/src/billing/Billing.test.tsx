import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Billing, type BillingApi } from './Billing.js';
import type { Entitlement } from './billingClient.js';

// [P91 · owner, 28 Nov] The annual tests moved to monthly in P90-3 are restored as they were, and run with the annual
// switch turned on here, so the annual path stays covered whatever the app shows. The hidden state is pinned in
// billing/annual-hidden-p90.test.tsx.
vi.mock('./plans.js', async (importOriginal) => ({ ...(await importOriginal<typeof import('./plans.js')>()), ANNUAL_AVAILABLE: true }));

const NOW = Date.parse('2026-07-15T00:00:00Z');
const DAY = 24 * 60 * 60 * 1000;

// [P96 · owner, Prompt 91, 30 Nov] moved: the api also quotes and makes a plan change (it used to be status, checkout and
// portal only). Nothing in this file changes a plan, so both refuse; billing/choose-your-messages.test.tsx covers them.
function makeApi(status: Entitlement | null, url: string | null = 'https://checkout.test/x', portalUrl: string | null = 'https://portal.test/x'): BillingApi {
  return {
    status: vi.fn().mockResolvedValue(status),
    checkout: vi.fn().mockResolvedValue(url),
    portal: vi.fn().mockResolvedValue(portalUrl),
    quotePlan: vi.fn().mockResolvedValue({ ok: false, message: 'not used here' }),
    changePlan: vi.fn().mockResolvedValue({ ok: false, message: 'not used here' }),
  };
}

describe('<Billing>', () => {
  // [P96 · owner, Prompt 91, 30 Nov] moved: the picker, with Monthly and Yearly to choose between and one "Subscribe"
  // button (it used to expect two buttons, "Subscribe monthly" and "Subscribe annually").
  it('shows trial days remaining and the picker: Monthly and Yearly, and one Subscribe button', async () => {
    render(<Billing api={makeApi({ entitled: true, status: 'trialing', trialEndsAt: NOW + 3 * DAY })} now={NOW} />);
    expect(await screen.findByTestId('trial-status')).toHaveTextContent(/3 days left/i);
    const picker = within(screen.getByTestId('plan-picker'));
    expect(picker.getByRole('radio', { name: 'Monthly' })).toHaveAttribute('aria-checked', 'true');
    expect(picker.getByRole('radio', { name: /Yearly/ })).toHaveAttribute('aria-checked', 'false');
    expect((screen.getByTestId('plan-messages') as HTMLInputElement).value).toBe('10,000');
    expect(screen.getByTestId('plan-price')).toHaveTextContent('$49 a month');
    expect(screen.getAllByRole('button', { name: /subscribe/i })).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Subscribe' })).toBe(screen.getByTestId('plan-submit'));
    expect(screen.queryByRole('button', { name: /subscribe monthly|subscribe annually/i })).toBeNull();
  });

  // [P5-5] the annual price is shown as a yearly charge, never as a monthly one.
  // [P96 · owner, Prompt 91, 30 Nov] moved: "$490 a year" in the picker once Yearly is chosen, beside "2 months free", and
  // "$49 a month" on Monthly (it used to expect the buttons "Subscribe annually: $690 a year (2 months free)" and
  // "Subscribe monthly: $69 a month"). Earlier: [P92] "$690 a year" (was AED 2,990 / year).
  it('shows the annual price as yearly, never as a monthly charge', async () => {
    const user = userEvent.setup();
    render(<Billing api={makeApi({ entitled: false, status: 'none', trialEndsAt: 0 })} now={NOW} />);
    const price = await screen.findByTestId('plan-price');
    expect(price.textContent).toBe('$49 a month');
    expect(document.body.textContent).not.toMatch(/a year/); // on Monthly no yearly price is shown at all
    const yearly = screen.getByRole('radio', { name: 'Yearly 2 months free' });
    await user.click(yearly);
    expect(yearly).toHaveAttribute('aria-checked', 'true');
    expect(price.textContent).toBe('$490 a year');
    expect(document.body.textContent).not.toMatch(/490 a month|490 \/ month|\$49 a month/);
    await user.click(screen.getByRole('radio', { name: 'Monthly' }));
    expect(price.textContent).toBe('$49 a month');
    expect(document.body.textContent).not.toMatch(/AED|2,990|\b299\b|\$69|\b690\b/);
  });

  it('shows the subscribed state and hides Subscribe when active', async () => {
    render(<Billing api={makeApi({ entitled: true, status: 'active', trialEndsAt: 0 })} now={NOW} />);
    expect(await screen.findByText(/you're subscribed/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /subscribe/i })).toBeNull();
  });

  // [P5-2] the renewal date comes from the webhook and renders as a mono stamp.
  it('shows the renewal date when active and a period end is known', async () => {
    const renewsAt = Date.parse('2026-09-14T00:00:00Z');
    render(<Billing api={makeApi({ entitled: true, status: 'active', trialEndsAt: 0, renewsAt })} now={NOW} />);
    expect(await screen.findByTestId('renews-at')).toHaveTextContent(/Renews\s+14 SEP 2026/i);
  });

  // NEGATIVE: no period end → no invented renewal line.
  it('shows no renewal line when the period end is unknown', async () => {
    render(<Billing api={makeApi({ entitled: true, status: 'active', trialEndsAt: 0, renewsAt: null })} now={NOW} />);
    await screen.findByText(/you're subscribed/i);
    expect(screen.queryByTestId('renews-at')).toBeNull();
  });

  // [FLOWS/HOUSEKEEPING] canceled gets its OWN copy, distinct from "trial ended".
  it('shows a distinct canceled state, not the trial-ended copy', async () => {
    render(<Billing api={makeApi({ entitled: false, status: 'canceled', trialEndsAt: 0 })} now={NOW} />);
    expect(await screen.findByTestId('canceled')).toHaveTextContent(/subscription is canceled.*resubscribe/i);
    expect(screen.queryByTestId('expired')).toBeNull();
  });

  it('shows an expired state when the trial has ended', async () => {
    render(<Billing api={makeApi({ entitled: false, status: 'none', trialEndsAt: NOW - DAY })} now={NOW} />);
    expect(await screen.findByTestId('expired')).toBeInTheDocument();
  });

  it('flags a past-due payment', async () => {
    render(<Billing api={makeApi({ entitled: false, status: 'past_due', trialEndsAt: 0 })} now={NOW} />);
    expect(await screen.findByTestId('past-due')).toBeInTheDocument();
  });

  // POSITIVE: each plan starts checkout for that plan and redirects.
  // [P96 · owner, Prompt 91, 30 Nov] moved: one Subscribe button, checkout for the plan chosen in the picker and its number
  // of messages (it used to expect checkout('monthly') from "Subscribe monthly" and checkout('annual') from "Subscribe
  // annually", with no number).
  it('starts monthly and annual checkout for the chosen plan', async () => {
    const user = userEvent.setup();
    const onRedirect = vi.fn();
    const api = makeApi({ entitled: true, status: 'trialing', trialEndsAt: NOW + DAY }, 'https://checkout.test/go');
    render(<Billing api={api} now={NOW} onRedirect={onRedirect} />);
    await user.click(await screen.findByRole('button', { name: 'Subscribe' }));
    await waitFor(() => expect(api.checkout).toHaveBeenCalledWith('monthly', 10_000));
    await waitFor(() => expect(onRedirect).toHaveBeenCalledTimes(1));
    expect(api.checkout).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole('radio', { name: /Yearly/ }));
    expect(api.checkout).toHaveBeenCalledTimes(1); // choosing a plan starts nothing by itself
    await user.click(screen.getByRole('button', { name: 'Subscribe' }));
    await waitFor(() => expect(api.checkout).toHaveBeenLastCalledWith('annual', 10_000));
    expect(api.checkout).toHaveBeenCalledTimes(2);
    expect(onRedirect).toHaveBeenCalledWith('https://checkout.test/go');
  });

  // [TASK 3] The checkout disclosure renders beside the plans, with a working Terms link.
  // [P32] Owner, 2026-10-19: not VAT-registered — the disclosure states the prices' currency with no VAT wording
  // (it used to pin "include VAT").
  // [P92 · owner, Prompt 89, 28 Nov] moved: "Prices are in US dollars." (was "Prices are in AED.")
  it('shows the checkout disclosure beside the plans (US dollars, no VAT wording, renewal, cancellation, period-end) + a Terms link', async () => {
    render(<Billing api={makeApi({ entitled: false, status: 'none', trialEndsAt: 0 })} now={NOW} />);
    const disclosure = await screen.findByTestId('checkout-disclosure');
    expect(disclosure).toHaveTextContent(/Prices are in US dollars\./); // the price is just the price
    expect(disclosure).not.toHaveTextContent(/AED|dirham/i);
    expect(disclosure).not.toHaveTextContent(/VAT|inclusive/i);
    expect(disclosure).toHaveTextContent(/same date and time/i); // renews at the same date & time
    expect(disclosure).toHaveTextContent(/cancel anytime from Billing/i); // cancel from Billing
    expect(disclosure).toHaveTextContent(/until the end of the period you have paid for/i); // access to period end
    const terms = screen.getByRole('link', { name: /terms/i });
    expect(terms.getAttribute('href')).toBe('/terms');
  });

  // [TASK 3] When subscribed, a "Manage subscription" button opens the Stripe Customer Portal.
  it('offers Manage subscription when active and opens the portal', async () => {
    const user = userEvent.setup();
    const onRedirect = vi.fn();
    const api = makeApi({ entitled: true, status: 'active', trialEndsAt: 0 }, 'https://checkout.test/x', 'https://portal.test/go');
    render(<Billing api={api} now={NOW} onRedirect={onRedirect} />);
    const manage = await screen.findByRole('button', { name: /manage subscription/i });
    await user.click(manage);
    await waitFor(() => expect(api.portal).toHaveBeenCalled());
    expect(onRedirect).toHaveBeenCalledWith('https://portal.test/go');
  });

  // NEGATIVE: a failed checkout shows an error and does not redirect.
  it('shows an error when checkout fails', async () => {
    const user = userEvent.setup();
    const onRedirect = vi.fn();
    render(<Billing api={makeApi({ entitled: true, status: 'trialing', trialEndsAt: NOW + DAY }, null)} now={NOW} onRedirect={onRedirect} />);
    // [P96 · owner, Prompt 91, 30 Nov] moved: the picker's one "Subscribe" button (it used to click "Subscribe monthly")
    await user.click(await screen.findByRole('button', { name: 'Subscribe' }));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(onRedirect).not.toHaveBeenCalled();
  });
});
