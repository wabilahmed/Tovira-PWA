import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SubscribeNow, ALLOWANCE_RESET_LINE } from './SubscribeUpsell.js';
import { PLANS } from './plans.js';

// [P91 · owner, 28 Nov] The annual tests moved to monthly in P90-3 are restored as they were, and run with the annual
// switch turned on here, so the annual path stays covered whatever the app shows. The hidden state is pinned in
// billing/annual-hidden-p90.test.tsx.
vi.mock('./plans.js', async (importOriginal) => ({ ...(await importOriginal<typeof import('./plans.js')>()), ANNUAL_AVAILABLE: true }));

describe('<SubscribeNow>', () => {
  it('offers both plans, each starting checkout for the right plan, with the reset line', async () => {
    const onSubscribe = vi.fn();
    render(<SubscribeNow onSubscribe={onSubscribe} />);

    // [P92 · owner, Prompt 89, 28 Nov] moved: "$690 a year · save $138" and "$69 a month" (was AED 2,990 / year · save AED 598, AED 299 / month)
    const yearly = screen.getByRole('button', { name: '$690 a year · save $138' });
    const monthly = screen.getByRole('button', { name: '$69 a month' });
    // the yearly plan is the visually primary action
    expect(yearly).toHaveClass('tov-primary');
    expect(monthly).not.toHaveClass('tov-primary');
    expect(screen.getByTestId('subscribe-upsell')).toHaveTextContent(ALLOWANCE_RESET_LINE);

    await userEvent.click(yearly);
    expect(onSubscribe).toHaveBeenLastCalledWith('annual');
    await userEvent.click(monthly);
    expect(onSubscribe).toHaveBeenLastCalledWith('monthly');
  });

  it('shows the prices from the shared PLANS source (no divergent hardcoded numbers)', () => {
    render(<SubscribeNow onSubscribe={vi.fn()} />);
    // [P92 · owner, Prompt 89, 28 Nov] a dollar sign is not a pattern: the names are matched as plain text
    expect(screen.getByRole('button', { name: (n) => n === PLANS.monthly.price })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: (n) => n.startsWith(PLANS.annual.price) })).toBeInTheDocument();
    expect([PLANS.monthly.price, PLANS.annual.price, PLANS.annual.save]).toEqual(['$69 a month', '$690 a year', 'save $138']);
  });
});
