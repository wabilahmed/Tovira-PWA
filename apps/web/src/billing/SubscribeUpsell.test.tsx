import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SubscribeNow, ALLOWANCE_RESET_LINE } from './SubscribeUpsell.js';
import { FROM_PRICE, PLAN_MESSAGES, planPriceLabel } from './plans.js';

// [P91 · owner, 28 Nov] The annual tests moved to monthly in P90-3 are restored as they were, and run with the annual
// switch turned on here, so the annual path stays covered whatever the app shows. The hidden state is pinned in
// billing/annual-hidden-p90.test.tsx.
vi.mock('./plans.js', async (importOriginal) => ({ ...(await importOriginal<typeof import('./plans.js')>()), ANNUAL_AVAILABLE: true }));

describe('<SubscribeNow>', () => {
  // [P96 · owner, Prompt 91, 30 Nov] moved: one action, "Choose your plan", which opens the plans (it used to expect two
  // buttons, "$690 a year · save $138" as the primary one and "$69 a month", each starting checkout for its own plan,
  // and the line "Subscribing gives you 10,000 messages a month.").
  it('offers one action, "Choose your plan", that opens the plans, with the line about choosing your messages', async () => {
    const onSubscribe = vi.fn();
    render(<SubscribeNow onSubscribe={onSubscribe} />);

    const choose = screen.getByRole('button', { name: 'Choose your plan' });
    expect(choose).toBe(screen.getByTestId('subscribe-choose'));
    // the one action is the visually primary one
    expect(choose).toHaveClass('tov-primary');
    expect(ALLOWANCE_RESET_LINE).toBe('You choose how many messages you get each month.');
    expect(screen.getByTestId('subscribe-upsell')).toHaveTextContent('From $22 a month. You choose how many messages you get each month.');

    await userEvent.click(choose);
    expect(onSubscribe).toHaveBeenLastCalledWith('monthly');
    expect(onSubscribe).toHaveBeenCalledTimes(1);

    // NEGATIVE: no plan is chosen here, so there is no button per plan and no other button at all
    expect(screen.getAllByRole('button')).toHaveLength(1);
    expect(screen.queryByTestId('subscribe-annual')).toBeNull();
    expect(screen.queryByTestId('subscribe-monthly')).toBeNull();
    expect(onSubscribe).not.toHaveBeenCalledWith('annual');
  });

  // [P96 · owner, Prompt 91, 30 Nov] moved: the one price is "From $22 a month", from the shared source (it used to expect
  // PLANS.monthly.price, PLANS.annual.price and PLANS.annual.save to be '$69 a month', '$690 a year' and 'save $138',
  // each on a button; PLANS no longer exists).
  it('shows its one price from the shared plans source (no divergent hardcoded numbers)', () => {
    render(<SubscribeNow onSubscribe={vi.fn()} />);
    // a dollar sign is not a pattern: the price is matched as plain text
    expect(screen.getByTestId('subscribe-from').textContent).toBe(FROM_PRICE);
    expect(FROM_PRICE).toBe(`From ${planPriceLabel('monthly', PLAN_MESSAGES.min)}`);
    expect([FROM_PRICE, PLAN_MESSAGES.min]).toEqual(['From $22 a month', 1000]);
    // NEGATIVE: no other price, no old price, no dirhams, no yearly figure, no saving
    const text = screen.getByTestId('subscribe-upsell').textContent ?? '';
    expect(text.match(/\$[\d,.]*\d/g)).toEqual(['$22']);
    expect(text).not.toMatch(/AED|\$69|690|a year|save/i);
    expect(screen.getByRole('button').textContent).not.toMatch(/\$|\d/);
  });
});
