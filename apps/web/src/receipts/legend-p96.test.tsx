import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ReceiptThread, ReceiptsProvider, clearMark } from './ReceiptThread.js';
import type { Bubble, ReceiptRef, ReceiptSource, ReceiptsApi } from './receiptsClient.js';

/**
 * [P96-6B · owner, Prompt 91, 30 Nov] The legend shows only the kinds present in its group of bubbles: no "You" when no
 * bubble in the group is the rep's, no "Client" when none is the client's. "Where this came from" is unchanged: only
 * while a bubble in the group is marked. A group of bubbles still always has a legend above it.
 */
const b = (o: Partial<Bubble> & { text: string }): Bubble => ({ sender: 'Sara Khan', side: 'other', at: '2026-03-02T10:00', source: false, ...o });
const src = (noteId: string, bubbles: Bubble[], o: Partial<ReceiptSource> = {}): ReceiptSource => ({ kind: 'chat', noteId, repKnown: true, bubbles, hasMore: false, ...o });
const byNote = (m: Record<string, ReceiptSource>): ReceiptsApi => ({
  source: vi.fn(async (r: ReceiptRef) => m[r.noteId ?? ''] ?? null),
  thread: vi.fn(async (r: ReceiptRef) => m[r.noteId ?? ''] ?? null),
  conversation: vi.fn(async (id: string) => (m[id] ? { source: m[id], from: 0 } : null)),
}) as never;
const MIXED = src('mixed', [
  b({ text: 'Any news on the villa?' }),
  b({ text: 'I will send the plans', sender: 'Wabil', side: 'rep' }),
  b({ text: 'We need it by June', source: true }),
]);
// the import never identified the rep: everyone is on the client's side
const UNKNOWN = src('unknown', [
  b({ text: 'Any news on the villa?' }),
  b({ text: 'I will send the plans', sender: 'Wabil' }),
  b({ text: 'We need it by June', source: true }),
], { repKnown: false });
const MINE = src('mine', [
  b({ text: 'typed note', sender: 'Your note', side: 'rep', source: true }),
  b({ text: 'spoken note', sender: 'Voice note', side: 'other', voice: true }),
], { kind: 'note' });
const bubbles = (): HTMLElement[] => screen.getAllByTestId('bubble');
const bubbleOf = (text: string): HTMLElement => bubbles().find((x) => x.textContent?.includes(text))!;
const legends = (): HTMLElement[] => screen.queryAllByTestId('bubble-legend');
const items = (l: HTMLElement): string[] => [...l.querySelectorAll('.tov-legend__item')].map((x) => x.textContent ?? '');
const dots = (l: HTMLElement): string[] => [...l.querySelectorAll('.tov-legend__dot')].map((x) => x.className.replace('tov-legend__dot ', ''));
const show = (m: Record<string, ReceiptSource>, props: (n: string) => Record<string, unknown>): void => {
  render(<ReceiptsProvider api={byNote(m)}>{Object.keys(m).map((n) => <ReceiptThread key={n} refInfo={{ noteId: n }} {...props(n)} />)}</ReceiptsProvider>);
};

beforeEach(() => clearMark());

describe('[P96-6B] the legend shows only the kinds present in its group', () => {
  it('a chat where the rep was never identified: every bubble is on the client\'s side, so the legend says "Client" only', async () => {
    show({ unknown: UNKNOWN }, () => ({ compact: false }));
    await waitFor(() => expect(bubbles()).toHaveLength(3));
    for (const x of bubbles()) expect(x).toHaveAttribute('data-mine', 'false');
    expect(legends()).toHaveLength(1);
    expect(items(legends()[0]!)).toEqual(['Client']);
    expect(dots(legends()[0]!)).toEqual(['tov-legend__dot--client']);
  });
  it('only the rep\'s own bubbles (a note, a voice note): the legend says "You" only', async () => {
    show({ mine: MINE }, () => ({ compact: false }));
    await waitFor(() => expect(bubbles()).toHaveLength(2));
    for (const x of bubbles()) expect(x).toHaveAttribute('data-mine', 'true');
    expect(legends()).toHaveLength(1);
    expect(items(legends()[0]!)).toEqual(['You']);
    expect(dots(legends()[0]!)).toEqual(['tov-legend__dot--you']);
  });
  it('a mixed group is unchanged: "Client" then "You"', async () => {
    show({ mixed: MIXED }, () => ({ compact: false }));
    await waitFor(() => expect(bubbles()).toHaveLength(3));
    expect(items(legends()[0]!)).toEqual(['Client', 'You']);
    expect(dots(legends()[0]!)).toEqual(['tov-legend__dot--client', 'tov-legend__dot--you']);
  });
  it('the legend follows the bubbles shown, not the whole chat: a compact receipt lists its one bubble\'s kind, then both once opened', async () => {
    show({ mixed: MIXED }, () => ({}));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Show the conversation' })).toBeInTheDocument());
    expect(bubbles()).toHaveLength(1);
    expect(items(legends()[0]!)).toEqual(['Client']);
    await userEvent.click(screen.getByRole('button', { name: 'Show the conversation' }));
    expect(bubbles()).toHaveLength(3);
    expect(items(legends()[0]!)).toEqual(['Client', 'You', 'Where this came from']);
  });
  it('a quote shown before its note loads: "Your note" is the rep\'s ("You" only); any other quote is the client\'s ("Client" only)', () => {
    const never: ReceiptsApi = { source: vi.fn().mockReturnValue(new Promise(() => undefined)), thread: vi.fn().mockResolvedValue(null) } as never;
    render(<ReceiptsProvider api={never}><ReceiptThread refInfo={{ noteId: 'a', quote: 'my own words', sender: 'Your note' }} /><ReceiptThread refInfo={{ noteId: 'b', quote: 'their words' }} /></ReceiptsProvider>);
    expect(legends().map(items)).toEqual([['You'], ['Client']]);
  });
  it('a whole conversation: each group lists its own kinds', async () => {
    render(<ReceiptsProvider api={byNote({ unknown: UNKNOWN, mine: MINE, mixed: MIXED })}>{['unknown', 'mine', 'mixed'].map((n) => <ReceiptThread key={n} conversation={n} refInfo={{ noteId: n }} />)}</ReceiptsProvider>);
    await waitFor(() => expect(bubbles()).toHaveLength(8));
    expect(legends().map(items)).toEqual([['Client'], ['You'], ['Client', 'You']]);
  });
  it('"Where this came from" stays as it was: only while a bubble of the group is marked, after the kinds present', async () => {
    show({ unknown: UNKNOWN, mine: MINE }, () => ({ compact: false }));
    await waitFor(() => expect(bubbles()).toHaveLength(5));
    expect(legends().map(items)).toEqual([['Client'], ['You']]);
    await userEvent.click(bubbleOf('by June'));
    expect(legends().map(items)).toEqual([['Client', 'Where this came from'], ['You']]);
    await userEvent.click(bubbleOf('typed note')); // the rep's own is never marked; the mark stays where it was
    expect(items(legends()[1]!)).toEqual(['You']);
  });
  it('NEGATIVE: a legend never names a kind its group does not hold, and a group of bubbles never has an empty legend', async () => {
    show({ unknown: UNKNOWN, mine: MINE, mixed: MIXED }, () => ({ compact: false }));
    await waitFor(() => expect(bubbles()).toHaveLength(8));
    const threads = screen.getAllByTestId('receipt-thread');
    expect(threads).toHaveLength(3);
    for (const t of threads) {
      const legend = t.querySelector<HTMLElement>('[data-testid="bubble-legend"]')!;
      const kinds = [...t.querySelectorAll('[data-testid="bubble"]')].map((x) => x.getAttribute('data-mine') === 'true');
      expect(items(legend).includes('You')).toBe(kinds.includes(true));
      expect(items(legend).includes('Client')).toBe(kinds.includes(false));
      expect(items(legend).length).toBeGreaterThan(0);
      expect(t.firstElementChild).toBe(legend); // still above the bubbles
    }
  });
});
