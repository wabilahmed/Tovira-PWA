import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { HeroInsights, type HeroApi } from './HeroInsights.js';
import type { QuietSummary } from './heroClient.js';

/**
 * [P105 · owner, Prompt 98] "First import is calm ... Show one summary instead, in the coach voice, for example
 * '7 clients haven't heard from you in over a month. Here they are.'" Every name here is invented.
 */
const people = (n: number): QuietSummary => ({ count: n, clients: Array.from({ length: n }, (_, i) => ({ id: `c${i + 1}`, name: `Client ${i + 1}`, silentDays: 200 - i })) });
function api(quietSummary?: QuietSummary): HeroApi {
  return {
    status: vi.fn().mockResolvedValue({ unlocked: true, counts: { clients: 9, notes: 30 }, needed: { clients: 0, notes: 0 }, message: '' }),
    patterns: vi.fn().mockResolvedValue([]),
    risk: vi.fn().mockResolvedValue([]),
    today: vi.fn().mockResolvedValue({ actions: [], refreshesRemaining: 3, ...(quietSummary ? { quietSummary } : {}) }),
    refreshToday: vi.fn().mockResolvedValue(null),
  };
}

describe('[P105] Today: the one summary for clients who were already quiet when they were added', () => {
  it('says how many, in one sentence, and lists them with how long', async () => {
    render(<HeroInsights api={api(people(7))} onOpenClient={() => undefined} />);
    const card = await screen.findByTestId('quiet-summary');
    expect(card.textContent).toContain('7 clients haven’t heard from you in over a month. Here they are.');
    expect(screen.getAllByTestId('quiet-summary-row')).toHaveLength(5); // the first five; the rest one tap away
    expect(screen.getAllByTestId('quiet-summary-row')[0]!.textContent).toContain('Client 1');
    expect(screen.getAllByTestId('quiet-summary-row')[0]!.textContent).toContain('200 days');
    fireEvent.click(screen.getByRole('button', { name: 'Show all 7' }));
    expect(screen.getAllByTestId('quiet-summary-row')).toHaveLength(7);
  });

  it('one client reads as one', async () => {
    render(<HeroInsights api={api(people(1))} onOpenClient={() => undefined} />);
    expect((await screen.findByTestId('quiet-summary')).textContent).toContain('1 client hasn’t heard from you in over a month.');
    expect(screen.queryByRole('button', { name: /Show all/ })).toBeNull();
  });

  it('a row opens the client', async () => {
    const open = vi.fn();
    render(<HeroInsights api={api(people(2))} onOpenClient={open} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Open Client 2' }));
    expect(open).toHaveBeenCalledWith('c2');
  });

  it('the day is not called empty while the summary is there', async () => {
    render(<HeroInsights api={api(people(2))} />);
    await screen.findByTestId('quiet-summary');
    expect(screen.queryByText(/Nothing for today yet/)).toBeNull();
  });

  it('NEGATIVE: with no such client there is no summary', async () => {
    render(<HeroInsights api={api()} />);
    await waitFor(() => expect(screen.getByText(/Nothing for today yet/)).toBeTruthy());
    expect(screen.queryByTestId('quiet-summary')).toBeNull();
  });

  it('NEGATIVE: no currency, no exclamation mark, and nothing is called cold or lost', async () => {
    render(<HeroInsights api={api(people(3))} />);
    const text = (await screen.findByTestId('quiet-summary')).textContent ?? '';
    expect(text).not.toMatch(/[!$]|AED|cold|lost/i);
  });
});
