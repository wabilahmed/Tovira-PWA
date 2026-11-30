import { describe, it, expect, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ImportReview, type ReviewResult } from './ImportReview.js';

// [P91 · owner, 28 Nov] The annual tests moved to monthly in P90-3 are restored as they were, and run with the annual
// switch turned on here, so the annual path stays covered whatever the app shows. The hidden state is pinned in
// billing/annual-hidden-p90.test.tsx.
vi.mock('../billing/plans.js', async (importOriginal) => ({ ...(await importOriginal<typeof import('../billing/plans.js')>()), ANNUAL_AVAILABLE: true }));

function result(over: Partial<ReviewResult> = {}): ReviewResult {
  return { repName: 'Wabil', needsRepId: false, rows: [], ...over };
}
const row = (o: Partial<ReviewResult['rows'][number]> & { fileName: string; state: ReviewResult['rows'][number]['state'] }) =>
  ({ platform: 'android' as const, counterpart: null, ...o });

describe('<ImportReview>', () => {
  it('renders one row per file and imports the clear-name rows with no action needed', async () => {
    const onImport = vi.fn();
    render(<ImportReview result={result({ rows: [
      row({ fileName: 'a.txt', state: 'new', counterpart: 'Layla' }),
      row({ fileName: 'b.txt', state: 'new', counterpart: 'Omar' }),
    ] })} onImport={onImport} />);
    expect(screen.getAllByTestId(/^review-row-/)).toHaveLength(2);
    const importBtn = screen.getByRole('button', { name: /^import/i });
    expect(importBtn).toBeEnabled();
    await userEvent.click(importBtn);
    expect(onImport).toHaveBeenCalledWith([
      { fileName: 'a.txt', action: 'new', name: 'Layla' },
      { fileName: 'b.txt', action: 'new', name: 'Omar' },
    ]);
  });

  it('[FOLLOW-UP 2] shows the truncation notice on a very long chat\'s row', () => {
    render(<ImportReview result={result({ rows: [
      row({ fileName: 'a.txt', state: 'new', counterpart: 'Layla', truncated: true }),
    ] })} onImport={vi.fn()} />);
    expect(within(screen.getByTestId('review-row-a.txt')).getByText(/very long chat: only the most recent part was imported\./i)).toBeInTheDocument();
  });

  it('a possible match blocks Import until the rep answers Same person?; Yes merges, No makes a new client', async () => {
    const onImport = vi.fn();
    render(<ImportReview result={result({ rows: [
      row({ fileName: 'a.txt', state: 'possible_match', counterpart: 'Ahmed', matchClientId: 'c1', matchClientName: 'Ahmed' }),
    ] })} onImport={onImport} />);
    const importBtn = screen.getByRole('button', { name: /^import/i });
    expect(importBtn).toBeDisabled();
    // The disabled reason is announced (accessibility).
    expect(screen.getByTestId('import-disabled-reason')).toHaveTextContent(/1 .*needs? (a choice|your answer)/i);
    // Choose "Yes, same person" → merge.
    await userEvent.click(screen.getByRole('radio', { name: /same person/i }));
    expect(importBtn).toBeEnabled();
    await userEvent.click(importBtn);
    expect(onImport).toHaveBeenCalledWith([{ fileName: 'a.txt', action: 'merge', clientId: 'c1' }]);
  });

  it('an existing-client match auto-attaches with no question, showing the new-message count', async () => {
    const onImport = vi.fn();
    render(<ImportReview result={result({ rows: [
      row({ fileName: 'a.txt', state: 'existing', counterpart: 'Khalid', matchClientId: 'c1', matchClientName: 'Khalid', matchKind: 'phone', newMessageCount: 7 }),
    ] })} onImport={onImport} />);
    expect(screen.getByText(/existing client, 7 new messages/i)).toBeInTheDocument();
    expect(screen.queryByRole('radio')).toBeNull(); // no "Same person?" question
    expect(screen.getByRole('button', { name: /^import/i })).toBeEnabled();
    await userEvent.click(screen.getByRole('button', { name: /^import/i }));
    expect(onImport).toHaveBeenCalledWith([{ fileName: 'a.txt', action: 'merge', clientId: 'c1' }]);
  });

  it('an existing-client match with no new messages reads "Already up to date" and is not imported', async () => {
    const onImport = vi.fn();
    render(<ImportReview result={result({ rows: [
      row({ fileName: 'a.txt', state: 'existing', counterpart: 'Khalid', matchClientId: 'c1', matchClientName: 'Khalid', matchKind: 'phone', newMessageCount: 0 }),
      row({ fileName: 'b.txt', state: 'new', counterpart: 'Omar' }),
    ] })} onImport={onImport} />);
    expect(within(screen.getByTestId('review-row-a.txt')).getByText(/already up to date/i)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /^import/i }));
    expect(onImport).toHaveBeenCalledWith([{ fileName: 'b.txt', action: 'new', name: 'Omar' }]); // up-to-date row excluded
  });

  it('a possible match answered No imports as a new client under the chat name', async () => {
    const onImport = vi.fn();
    render(<ImportReview result={result({ rows: [
      row({ fileName: 'a.txt', state: 'possible_match', counterpart: 'Ahmed', matchClientId: 'c1', matchClientName: 'Ahmed' }),
    ] })} onImport={onImport} />);
    await userEvent.click(screen.getByRole('radio', { name: /different|new|no/i }));
    await userEvent.click(screen.getByRole('button', { name: /^import/i }));
    expect(onImport).toHaveBeenCalledWith([{ fileName: 'a.txt', action: 'new', name: 'Ahmed' }]);
  });

  it('an unsaved number with an intro suggestion must be confirmed or edited before Import', async () => {
    const onImport = vi.fn();
    render(<ImportReview result={result({ rows: [
      row({ fileName: 'a.txt', state: 'unsaved_intro', counterpart: '+971 50 123 4567', suggestedName: 'Khalid' }),
    ] })} onImport={onImport} />);
    const importBtn = screen.getByRole('button', { name: /^import/i });
    expect(importBtn).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: /use.*khalid/i })); // confirm the suggestion
    expect(importBtn).toBeEnabled();
    await userEvent.click(importBtn);
    expect(onImport).toHaveBeenCalledWith([{ fileName: 'a.txt', action: 'new', name: 'Khalid' }]);
  });

  it('an unsaved number with no intro is optional — Import works, keeping the number as the name', async () => {
    const onImport = vi.fn();
    render(<ImportReview result={result({ rows: [
      row({ fileName: 'a.txt', state: 'unsaved_no_intro', counterpart: '+971501234567' }),
    ] })} onImport={onImport} />);
    const importBtn = screen.getByRole('button', { name: /^import/i });
    expect(importBtn).toBeEnabled(); // optional, does not block
    await userEvent.click(importBtn);
    expect(onImport).toHaveBeenCalledWith([{ fileName: 'a.txt', action: 'new', name: '+971501234567' }]);
  });

  it('a group chat is skipped by default (not imported) and does not block Import', async () => {
    const onImport = vi.fn();
    render(<ImportReview result={result({ rows: [
      row({ fileName: 'g.txt', state: 'group', counterpart: null, participants: ['Wabil', 'Khalid', 'Sara'] }),
      row({ fileName: 'b.txt', state: 'new', counterpart: 'Omar' }),
    ] })} onImport={onImport} />);
    const gRow = screen.getByTestId('review-row-g.txt');
    expect(within(gRow).getByText(/group chat\. skipped/i)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /^import/i }));
    expect(onImport).toHaveBeenCalledWith([{ fileName: 'b.txt', action: 'new', name: 'Omar' }]); // group excluded
  });

  it('a duplicate is shown once, references the kept row, and is not imported', async () => {
    const onImport = vi.fn();
    render(<ImportReview result={result({ rows: [
      row({ fileName: 'orig.txt', state: 'new', counterpart: 'Khalid' }),
      row({ fileName: 'again.txt', state: 'duplicate', counterpart: 'Khalid', duplicateOfFileName: 'orig.txt' }),
    ] })} onImport={onImport} />);
    expect(within(screen.getByTestId('review-row-again.txt')).getByText(/same chat as orig\.txt/i)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /^import/i }));
    expect(onImport).toHaveBeenCalledWith([{ fileName: 'orig.txt', action: 'new', name: 'Khalid' }]);
  });

  it('an unparseable file is shown as excluded and does not block Import', async () => {
    const onImport = vi.fn();
    render(<ImportReview result={result({ rows: [
      row({ fileName: 'junk.txt', state: 'unparseable', counterpart: null }),
      row({ fileName: 'b.txt', state: 'new', counterpart: 'Omar' }),
    ] })} onImport={onImport} />);
    expect(within(screen.getByTestId('review-row-junk.txt')).getByText(/could not read/i)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /^import/i }));
    expect(onImport).toHaveBeenCalledWith([{ fileName: 'b.txt', action: 'new', name: 'Omar' }]);
  });

  // [P37] The picker lives only in Settings → Subscription. [P83 · owner] pins moved to messages: the packs by their
  // messages (the recommended one highlighted) and "Choose your own amount", each opening the purchase screen; no price.
  it('shows the pack upsell before Import when the batch has more messages to read than are left', async () => {
    const onOpenSubscription = vi.fn();
    render(<ImportReview
      result={result({ rows: [row({ fileName: 'a.txt', state: 'new', counterpart: 'Layla' })] })}
      onImport={vi.fn()}
      onOpenSubscription={onOpenSubscription}
      upsell={{ shortfall: true, n: 8, canTopUp: true, recommendedOptionId: 'topup_100', messagesToRead: 3000, messagesLeft: 500, options: [
        { id: 'topup_50', label: '+1,500 messages', messages: 1500 },
        { id: 'topup_100', label: '+3,000 messages', messages: 3000 },
      ] }}
    />);
    expect(screen.getByText('These 8 chats have 3,000 messages to read. You have 500 left this month.')).toBeInTheDocument();
    expect(screen.getByTestId('upsell-custom')).toHaveTextContent('Choose your own amount');
    expect(screen.getByTestId('bulk-upsell').textContent).not.toMatch(/AED|%/);
    const rec = screen.getByTestId('topup-recommended');
    expect(rec).toHaveTextContent('+3,000 messages');
    await userEvent.click(rec);
    expect(onOpenSubscription).toHaveBeenCalled();
    expect(screen.getByRole('button', { name: /^import/i })).toBeEnabled(); // Import still allowed without topping up
  });

  it('a trial sees Subscribe (not top-up prices) when the batch exceeds the allowance', async () => {
    const onSubscribe = vi.fn();
    render(<ImportReview
      result={result({ rows: [row({ fileName: 'a.txt', state: 'new', counterpart: 'Layla' })] })}
      onImport={vi.fn()}
      onSubscribe={onSubscribe}
      upsell={{ shortfall: true, n: 3, canTopUp: false, recommendedOptionId: null, options: [] }}
    />);
    // [P96 · owner, Prompt 91, 30 Nov] moved: "From $22 a month. You choose how many messages you get each month." and one
    // "Choose your plan" action (it used to expect 'Subscribing gives you 10,000 messages a month.' and two buttons,
    // subscribe-annual and subscribe-monthly, each calling onSubscribe with its plan). Earlier: [P37 · owner] "…to the
    // full AED 60."; [P83] in messages.
    expect(screen.getByTestId('subscribe-upsell')).toHaveTextContent('From $22 a month. You choose how many messages you get each month.');
    expect(screen.queryByTestId('subscribe-annual')).toBeNull();
    expect(screen.queryByTestId('subscribe-monthly')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Choose your plan' }));
    expect(onSubscribe).toHaveBeenLastCalledWith('monthly');
    expect(onSubscribe).toHaveBeenCalledTimes(1);
    // NEGATIVE: the only price is the "From" price
    expect((screen.getByTestId('subscribe-upsell').textContent ?? '').match(/\$[\d,.]*\d/g)).toEqual(['$22']);
    expect(screen.queryByText(/\+\d+%/)).toBeNull(); // no top-up option (percentage) buttons for a trial — the tell of a top-up price
  });

  it('no upsell banner when the batch fits the allowance', () => {
    render(<ImportReview
      result={result({ rows: [row({ fileName: 'a.txt', state: 'new', counterpart: 'Layla' })] })}
      onImport={vi.fn()}
      upsell={{ shortfall: false, n: 1, canTopUp: true, recommendedOptionId: null, options: [] }}
    />);
    expect(screen.queryByText(/needs more usage/i)).toBeNull();
  });

  it('needs_rep_id: asks "which of these is you?" once, and Import is blocked until the rep answers', async () => {
    const onImport = vi.fn();
    render(<ImportReview result={result({ repName: null, needsRepId: true, rows: [
      row({ fileName: 'a.txt', state: 'needs_rep_id', counterpart: null, participants: ['Wabil', 'Khalid'] }),
    ] })} onImport={onImport} />);
    const importBtn = screen.getByRole('button', { name: /^import/i });
    expect(importBtn).toBeDisabled();
    expect(screen.getByText(/which of these is you/i)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('radio', { name: 'Wabil' })); // the rep picks themselves
    expect(importBtn).toBeEnabled();
    await userEvent.click(importBtn);
    expect(onImport).toHaveBeenCalledWith([{ fileName: 'a.txt', action: 'new', name: 'Khalid' }]); // the OTHER sender is the counterpart
  });
});
