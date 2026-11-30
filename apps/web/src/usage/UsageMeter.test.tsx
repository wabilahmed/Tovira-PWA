import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { UsageMeter, type UsageMeterApi } from './UsageMeter.js';
import type { AllowanceStatus } from './allowanceClient.js';

/**
 * [USAGE-ALLOWANCE → P83 · owner, 21 Nov] Settings → Subscription. Pins moved by the owner's decision from a percentage
 * to messages: "2,340 of 10,000 messages read this month · resets 5 Dec", the run-out line "You've read your 10,000
 * messages this month. Resets 5 Dec." then the three packs and "Choose your own amount". This is the purchase screen:
 * the one place (with checkout) a price appears. The custom amount is priced live as the rep types; the server sets the
 * price at checkout.
 *
 * [P96 · owner, Prompt 91, 30 Nov] moved: the meter line is "7,660 of 10,000 plan messages left this month", with "Plan
 * messages refill on 5 Dec. Unused ones do not carry over." under it (it used to expect "2,340 of 10,000 messages read
 * this month · resets 5 Dec"); the run-out line is unchanged.
 */
const OPTIONS = [
  { id: 'topup_50', label: '+1,500 messages', messages: 1500, priceCents: 1400 },
  { id: 'topup_100', label: '+3,000 messages', messages: 3000, priceCents: 2700 },
  { id: 'topup_150', label: '+5,000 messages', messages: 5000, priceCents: 4100 },
];
// [P92 · owner, Prompt 89, 28 Nov] moved: the packs and the custom bands in US dollars, as the server sends them (USD 14 / 27 / 41; USD 9.00
// per 1,000 below 5,000 and USD 8.20 from 5,000). They were AED 50 / 100 / 150 and AED 33 / 30 per 1,000.
const CUSTOM = { min: 1000, max: 50_000, step: 500, bands: [{ from: 1000, centsPer1000: 900 }, { from: 5000, centsPer1000: 820 }] };
function status(over: Partial<AllowanceStatus> = {}): AllowanceStatus {
  return {
    messagesAllowance: 10_000, messagesUsed: 2340, messagesTotal: 10_000, messagesLeft: 7660, packMessagesLeft: 0, lastTopupMessages: null,
    exhausted: false, messagesExhausted: false, resetAt: '2026-12-05T00:00:00.000Z', canTopUp: true, options: OPTIONS, custom: CUSTOM, ...over,
  };
}
const OUT = { messagesUsed: 10_000, messagesLeft: 0, exhausted: true, messagesExhausted: true };
function makeApi(s: AllowanceStatus, over: Partial<UsageMeterApi> = {}): UsageMeterApi {
  return {
    status: vi.fn().mockResolvedValue(s),
    topUp: vi.fn().mockResolvedValue('https://checkout.stripe.test/topup'),
    topUpCustom: vi.fn().mockResolvedValue({ url: 'https://checkout.stripe.test/custom' }),
    ...over,
  };
}

beforeEach(() => { try { localStorage.clear(); } catch { /* ignore */ } });

describe('<UsageMeter> in messages', () => {
  // [P96 · owner, Prompt 91, 30 Nov] moved: "7,660 of 10,000 plan messages left this month" and, on its own line, "Plan
  // messages refill on 5 Dec. Unused ones do not carry over." (it used to expect the one line '2,340 of 10,000 messages
  // read this month · resets 5 Dec').
  it('shows the plan messages left and the refill day; no price, no percentage, no tokens while nothing is being bought', async () => {
    render(<UsageMeter api={makeApi(status())} />);
    expect((await screen.findByTestId('usage-used')).textContent).toBe('7,660 of 10,000 plan messages left this month');
    expect(screen.getByTestId('usage-refill').textContent).toBe('Plan messages refill on 5 Dec. Unused ones do not carry over.');
    expect(screen.queryByTestId('usage-extra')).toBeNull(); // no pack messages, no pack line
    expect(screen.getByTestId('usage-bar')).toHaveAttribute('aria-valuenow', '2340');
    expect(screen.getByTestId('usage-bar')).toHaveAttribute('aria-valuemax', '10000');
    const body = screen.getByTestId('usage-meter').textContent ?? '';
    expect(body).not.toMatch(/AED|\$|USD|%|token|cost/i);
  });

  // [P96 · owner, Prompt 91, 30 Nov] moved: "1,500 extra messages (these carry over)", apart from the plan messages (it
  // used to expect 'Extra messages: 1,500 left (never expire)').
  it('unused pack messages: "1,500 extra messages (these carry over)"; the last pack: "+1,500 messages added"', async () => {
    render(<UsageMeter api={makeApi(status({ messagesTotal: 11_500, packMessagesLeft: 1500, lastTopupMessages: 1500 }))} />);
    expect((await screen.findByTestId('usage-extra')).textContent).toBe('1,500 extra messages (these carry over)');
    expect(screen.getByTestId('usage-used').textContent).toBe('7,660 of 10,000 plan messages left this month'); // the pack is not counted as plan messages
    expect(screen.getByTestId('usage-added')).toHaveTextContent('+1,500 messages added');
  });

  it('[AUDIT] the bar track and fill use theme tokens (dark mode)', async () => {
    render(<UsageMeter api={makeApi(status(OUT))} />);
    const bar = await screen.findByTestId('usage-bar');
    expect(bar.getAttribute('style') ?? '').toMatch(/var\(--/);
    // [P95 · owner] "Alert ... is allowed on ... a used-up messages bar and its label." The fill was --claret, then ink
    // for one day (P94: "used only for overdue items and failed payments"); it is now alert, through the one class the
    // brand guard allows as a fill. Pin moved.
    expect(bar.firstElementChild as HTMLElement).toHaveClass('ui-meter-used');
    expect((bar.firstElementChild as HTMLElement).getAttribute('style') ?? '').not.toMatch(/background/);
    expect(screen.getByTestId('usage-used')).toHaveClass('ui-danger'); // its label
  });

  it('the 80% and 95% lines speak in messages, and a dismissed one stays hidden this month', async () => {
    const api = makeApi(status({ messagesUsed: 8200, messagesLeft: 1800 }));
    const { unmount } = render(<UsageMeter api={api} />);
    expect(await screen.findByTestId('usage-warn-80')).toHaveTextContent("You've read 8,200 of your 10,000 messages this month.");
    await userEvent.click(screen.getByRole('button', { name: /dismiss/i }));
    unmount();
    render(<UsageMeter api={api} />);
    await screen.findByTestId('usage-used');
    expect(screen.queryByTestId('usage-warn-80')).toBeNull();
  });
  it('95% supersedes 80%', async () => {
    render(<UsageMeter api={makeApi(status({ messagesUsed: 9600, messagesLeft: 400 }))} />);
    expect(await screen.findByTestId('usage-warn-95')).toBeInTheDocument();
    expect(screen.queryByTestId('usage-warn-80')).toBeNull();
  });

  it('run out: the owner line, then the three packs and "Choose your own amount" (prices on this purchase screen)', async () => {
    render(<UsageMeter api={makeApi(status(OUT))} />);
    expect(await screen.findByTestId('usage-paused')).toHaveTextContent("You've read your 10,000 messages this month. Resets 5 Dec.");
    expect(screen.getByTestId('topup-topup_50')).toHaveTextContent('+1,500 messages · $14.00');
    expect(screen.getByTestId('topup-topup_100')).toHaveTextContent('+3,000 messages · $27.00');
    expect(screen.getByTestId('topup-topup_150')).toHaveTextContent('+5,000 messages · $41.00');
    expect(screen.getByTestId('custom-pack')).toHaveTextContent('Choose your own amount');
    expect(screen.queryByTestId('subscribe-annual')).toBeNull();
  });

  it('a trial rep who runs out sees Subscribe, no packs (D10)', async () => {
    const onSubscribe = vi.fn();
    // [P84-5 · owner, 22 Nov] pin moved: a trial has 5,000 messages and names them
    render(<UsageMeter api={makeApi(status({ ...OUT, canTopUp: false, options: [], custom: null, subscription: 'trialing', trial: true, messagesAllowance: 5000 }))} onSubscribe={onSubscribe} />);
    expect(await screen.findByTestId('usage-paused')).toHaveTextContent("You've read your 5,000 trial messages. Subscribe to keep importing.");
    expect(screen.queryByTestId('topup-sheet')).toBeNull();
    // [P96 · owner, Prompt 91, 30 Nov] moved: one "Choose your plan" action with "From $22 a month" (it used to click a
    // subscribe-monthly button); a trial has no refill line
    expect(screen.queryByTestId('subscribe-monthly')).toBeNull();
    expect(screen.queryByTestId('subscribe-annual')).toBeNull();
    expect(screen.getByTestId('subscribe-from')).toHaveTextContent('From $22 a month');
    expect(screen.queryByTestId('usage-refill')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Choose your plan' }));
    expect(onSubscribe).toHaveBeenLastCalledWith('monthly');
    expect(onSubscribe).toHaveBeenCalledTimes(1);
  });

  it('buying a fixed pack redirects to its checkout', async () => {
    const onRedirect = vi.fn();
    const api = makeApi(status(OUT));
    render(<UsageMeter api={api} onRedirect={onRedirect} />);
    await userEvent.click(await screen.findByTestId('topup-topup_100'));
    await waitFor(() => expect(onRedirect).toHaveBeenCalledWith('https://checkout.stripe.test/topup'));
    expect(api.topUp).toHaveBeenCalledWith('topup_100');
  });
});

describe('[P83] the custom amount on the purchase screen', () => {
  const open = async (api = makeApi(status(OUT)), onRedirect = vi.fn()) => {
    render(<UsageMeter api={api} onRedirect={onRedirect} />);
    const input = await screen.findByLabelText('How many messages?');
    return { api, onRedirect, input };
  };
  const type = (input: HTMLElement, v: string) => fireEvent.change(input, { target: { value: v } });

  it('the price updates live as the rep types, exact to 2 decimals', async () => {
    const { input } = await open();
    type(input, '1500');
    expect(screen.getByTestId('custom-price').textContent).toBe('$13.50');
    type(input, '2000');
    expect(screen.getByTestId('custom-price').textContent).toBe('$18.00');
    type(input, '4500');
    expect(screen.getByTestId('custom-price').textContent).toBe('$40.50');
    type(input, '5000');
    expect(screen.getByTestId('custom-price').textContent).toBe('$41.00');
    type(input, '5500');
    expect(screen.getByTestId('custom-price').textContent).toBe('$45.10');
    type(input, '50000');
    expect(screen.getByTestId('custom-price').textContent).toBe('$410.00');
  });

  it('NEGATIVE: out of range or off the step shows a clear error, no price, and Buy is disabled', async () => {
    const { input } = await open();
    for (const [v, msg] of [['500', 'The smallest amount is 1,000 messages.'], ['60000', 'The largest amount is 50,000 messages.'], ['4999', 'Choose a number in steps of 500 (for example 4,500 or 5,000).']]) {
      type(input, v!);
      expect(screen.getByTestId('custom-error')).toHaveTextContent(msg!);
      expect(screen.queryByTestId('custom-price')).toBeNull();
      expect(screen.getByTestId('custom-buy')).toBeDisabled();
    }
  });

  it('checkout sends ONLY the message count (the server sets the price) and redirects', async () => {
    const { api, onRedirect, input } = await open();
    type(input, '2500');
    await userEvent.click(screen.getByTestId('custom-buy'));
    expect(api.topUpCustom).toHaveBeenCalledWith(2500);
    await waitFor(() => expect(onRedirect).toHaveBeenCalledWith('https://checkout.stripe.test/custom'));
  });

  it('NEGATIVE: a refusal from the server is shown, no redirect', async () => {
    const api = makeApi(status(OUT), { topUpCustom: vi.fn().mockResolvedValue({ error: 'The largest amount is 50,000 messages.' }) });
    const { onRedirect, input } = await open(api);
    type(input, '2500');
    await userEvent.click(screen.getByTestId('custom-buy'));
    expect(await screen.findByTestId('custom-error')).toHaveTextContent('The largest amount is 50,000 messages.');
    expect(onRedirect).not.toHaveBeenCalled();
  });

  it('a subscriber with messages left can open the purchase screen any time', async () => {
    render(<UsageMeter api={makeApi(status())} />);
    expect(screen.queryByTestId('topup-sheet')).toBeNull();
    await userEvent.click(await screen.findByRole('button', { name: 'Add messages' }));
    expect(screen.getByTestId('topup-sheet')).toBeInTheDocument();
  });
});
