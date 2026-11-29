import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ReceiptThread, ReceiptsProvider, REP_LABELS, clearMark, isMarked, isRepBubble } from './ReceiptThread.js';
import { MARKED_MESSAGE } from '../ui/Marker.js';
import type { Bubble, ReceiptRef, ReceiptSource, ReceiptsApi } from './receiptsClient.js';

/**
 * [P94 · owner, 30 Nov] Follow-ups to the recolour.
 *  1. "On Today, the first card shows a yellow Marker bubble labelled 'Your note'. You said the Marker never marks the
 *     rep's own message ... add a test that a bubble can never be both yellow and labelled as the rep's." (The colour
 *     was wrong: a quote shown before, or without, its stored note was drawn as the client's.)
 *  2. "On any screen, only the source message the rep has opened or tapped is marked. Every other source message uses
 *     the plain grey bubble. No screen shows more than two yellow marks."
 *  3. "Rep's own source messages: remove the ink outline. Plain grey bubble, same as other context messages, with the
 *     'Your note' label keeping them distinct."
 */
const b = (o: Partial<Bubble> & { text: string }): Bubble => ({ sender: 'Sara Khan', side: 'other', at: '2026-03-02T10:00', source: false, ...o });
const chat = (bubbles: Bubble[], o: Partial<ReceiptSource> = {}): ReceiptSource => ({ kind: 'chat', noteId: 'n1', repKnown: true, bubbles, hasMore: false, ...o });
const never = (): ReceiptsApi => ({ source: vi.fn().mockReturnValue(new Promise(() => undefined)), thread: vi.fn().mockResolvedValue(null) }) as never;
/** Answers each receipt by its note id. */
const byNote = (m: Record<string, ReceiptSource>): ReceiptsApi => ({ source: vi.fn(async (r: ReceiptRef) => m[r.noteId ?? ''] ?? null), thread: vi.fn(async (r: ReceiptRef) => m[r.noteId ?? ''] ?? null) }) as never;
const bubbles = (): HTMLElement[] => screen.getAllByTestId('bubble');
const marked = (): HTMLElement[] => bubbles().filter((x) => x.classList.contains(MARKED_MESSAGE));
const bubbleOf = (text: string): HTMLElement => bubbles().find((x) => x.textContent?.includes(text))!;
const CSS = (f: string): string => readFileSync(resolve(process.cwd(), f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

beforeEach(() => clearMark());

describe('[P94-1] a bubble is never both yellow and the rep\'s', () => {
  it('the rule: no bubble that is the rep\'s (by side, by voice, or by label) can be marked, opened or not', () => {
    for (const side of ['rep', 'other'] as const) for (const sender of ['Sara Khan', 'Wabil', 'Source', ...REP_LABELS, ' Your note ']) for (const voice of [true, false]) for (const source of [true, false]) for (const active of [true, false]) {
      const bubble = { side, sender, voice, source };
      const mine = side === 'rep' || voice || REP_LABELS.includes(sender.trim());
      expect(isRepBubble(bubble), JSON.stringify(bubble)).toBe(mine);
      if (mine) expect(isMarked(bubble, active), `rep's and marked: ${JSON.stringify(bubble)}`).toBe(false);
      expect(isMarked(bubble, active)).toBe(active && source && !mine);
    }
  });

  it('Today\'s card: a quote labelled "Your note" (the stored note not loaded) is the rep\'s, on the rep\'s side, and stays grey when tapped', async () => {
    render(<ReceiptsProvider api={never()}><ReceiptThread refInfo={{ noteId: 'n9', quote: 'Send Sara the floor plans by Thursday', sender: 'Your note' }} /></ReceiptsProvider>);
    const note = bubbleOf('floor plans');
    expect(screen.getByTestId('bubble-name')).toHaveTextContent('Your note');
    expect(note).toHaveAttribute('data-mine', 'true');
    expect(note.className).toMatch(/tov-bubble--rep/);
    expect(note).toHaveAttribute('data-side', 'right');
    await userEvent.click(note);
    expect(marked()).toEqual([]);
  });

  it('NEGATIVE: every way a bubble is the rep\'s, tapped and opened: a note, a voice note, the rep\'s chat message, a mislabelled side', async () => {
    const api = byNote({
      note: { kind: 'note', noteId: 'note', repKnown: true, hasMore: false, bubbles: [b({ text: 'typed note', sender: 'Your note', side: 'rep', source: true })] },
      voice: { kind: 'voice', noteId: 'voice', repKnown: true, hasMore: false, bubbles: [b({ text: 'spoken note', sender: 'Voice note', side: 'rep', source: true, voice: true })] },
      chat: chat([b({ text: 'client context' }), b({ text: 'I will send it', sender: 'Wabil', side: 'rep', source: true })]),
      wrong: chat([b({ text: 'labelled as mine', sender: 'Your note', side: 'other', source: true })], { noteId: 'wrong' }),
    });
    render(<ReceiptsProvider api={api}>{['note', 'voice', 'chat', 'wrong'].map((n) => <ReceiptThread key={n} compact={false} refInfo={{ noteId: n }} />)}</ReceiptsProvider>);
    await waitFor(() => expect(bubbles()).toHaveLength(5));
    for (const text of ['typed note', 'spoken note', 'I will send it', 'labelled as mine']) {
      await userEvent.click(bubbleOf(text));
      expect(marked(), text).toEqual([]);
    }
    // on any render: nothing is both marked and the rep's
    for (const x of bubbles()) expect(x.classList.contains(MARKED_MESSAGE) && x.getAttribute('data-mine') === 'true').toBe(false);
  });
});

describe('[P94-2] only the source message the rep opened or tapped is marked', () => {
  const api = (): ReceiptsApi => byNote({
    a: chat([b({ text: 'context A' }), b({ text: 'We need the villa by June', source: true })], { noteId: 'a' }),
    b: chat([b({ text: 'context B' }), b({ text: 'Budget is two million', source: true })], { noteId: 'b' }),
    c: chat([b({ text: 'context C' }), b({ text: 'My wife decides', source: true })], { noteId: 'c' }),
  });

  it('nothing is marked until the rep acts: every source message is a plain bubble', async () => {
    render(<ReceiptsProvider api={api()}>{['a', 'b', 'c'].map((n) => <ReceiptThread key={n} refInfo={{ noteId: n }} />)}</ReceiptsProvider>);
    await waitFor(() => expect(bubbles()).toHaveLength(3));
    expect(bubbles().every((x) => x.getAttribute('data-source') === 'true')).toBe(true);
    expect(marked()).toEqual([]);
  });

  it('a tap marks that message; a tap on another moves the mark (never two receipts at once)', async () => {
    render(<ReceiptsProvider api={api()}>{['a', 'b', 'c'].map((n) => <ReceiptThread key={n} refInfo={{ noteId: n }} />)}</ReceiptsProvider>);
    await waitFor(() => expect(bubbles()).toHaveLength(3));
    await userEvent.click(bubbleOf('villa by June'));
    expect(marked().map((x) => x.textContent)).toEqual([expect.stringContaining('villa by June')]);
    await userEvent.click(bubbleOf('two million'));
    expect(marked().map((x) => x.textContent)).toEqual([expect.stringContaining('two million')]);
    await userEvent.click(bubbleOf('wife decides'));
    expect(marked()).toHaveLength(1);
    expect(marked().length).toBeLessThanOrEqual(2); // "No screen shows more than two yellow marks."
  });

  it('"Show the conversation" opens a receipt and marks its source; the context around it is never marked', async () => {
    render(<ReceiptsProvider api={api()}>{['a', 'b'].map((n) => <ReceiptThread key={n} refInfo={{ noteId: n }} />)}</ReceiptsProvider>);
    await waitFor(() => expect(bubbles()).toHaveLength(2));
    await userEvent.click(screen.getAllByRole('button', { name: /show the conversation/i })[1]!);
    expect(marked().map((x) => x.textContent)).toEqual([expect.stringContaining('two million')]);
    expect(bubbleOf('context B').classList.contains(MARKED_MESSAGE)).toBe(false);
    await userEvent.click(bubbleOf('context B')); // a context message is not a source: tapping it marks nothing new
    expect(marked().map((x) => x.textContent)).toEqual([expect.stringContaining('two million')]);
  });

  it('a receipt inside a disclosure is marked when the rep opens the disclosure: the first one in it, only', async () => {
    render(<ReceiptsProvider api={api()}><details data-testid="why"><summary>why</summary>{['a', 'b'].map((n) => <ReceiptThread key={n} compact={false} refInfo={{ noteId: n }} />)}</details></ReceiptsProvider>);
    await waitFor(() => expect(bubbles()).toHaveLength(4));
    expect(marked()).toEqual([]);
    const d = screen.getByTestId('why') as HTMLDetailsElement;
    d.open = true;
    fireEvent(d, new Event('toggle'));
    expect(marked().map((x) => x.textContent)).toEqual([expect.stringContaining('villa by June')]);
  });

  it('a receipt that leaves the screen gives the mark up', async () => {
    const view = render(<ReceiptsProvider api={api()}><ReceiptThread refInfo={{ noteId: 'a' }} /></ReceiptsProvider>);
    await waitFor(() => expect(bubbles()).toHaveLength(1));
    await userEvent.click(bubbleOf('villa by June'));
    expect(marked()).toHaveLength(1);
    view.unmount();
    render(<ReceiptsProvider api={api()}><ReceiptThread refInfo={{ noteId: 'a' }} /></ReceiptsProvider>);
    await waitFor(() => expect(bubbles()).toHaveLength(1));
    expect(marked()).toEqual([]);
  });

  it('NEGATIVE: twelve receipts on one screen, each tapped in turn: never more than one mark', async () => {
    const m = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`n${i}`, chat([b({ text: `detail ${i} here`, source: true })], { noteId: `n${i}` })]));
    render(<ReceiptsProvider api={byNote(m)}>{Object.keys(m).map((n) => <ReceiptThread key={n} compact={false} refInfo={{ noteId: n }} />)}</ReceiptsProvider>);
    await waitFor(() => expect(bubbles()).toHaveLength(12));
    for (const x of bubbles()) { await userEvent.click(x); expect(marked()).toEqual([x]); }
  });
});

describe('[P94-3] a source message is a plain grey bubble: no outline, the rep\'s or anyone\'s', () => {
  const theme = CSS('apps/web/src/styles/theme.css');
  const rules = [...theme.matchAll(/([^{}@]+)\{([^}]*)\}/g)].map((m) => ({ sel: m[1]!.trim(), body: m[2]! }));
  it('no rule outlines or borders a source bubble', () => {
    const source = rules.filter((r) => /tov-bubble--source/.test(r.sel));
    for (const r of source) expect(r.body, r.sel).not.toMatch(/outline|border|box-shadow|background/);
  });
  // [P95 · owner] "Message bubbles: three kinds ... This replaces the 'plain grey bubble for everything' instruction."
  // The client's bubble is still the plain grey; the rep's is now ink (bubbles-p95.test.tsx holds the three kinds). What
  // this test still pins from P94: no bubble rule draws an outline, the source or any other.
  it('no bubble is outlined; the client\'s is the plain grey (surface-sunk)', () => {
    for (const r of rules.filter((x) => /tov-bubble/.test(x.sel))) expect(r.body, r.sel).not.toMatch(/outline/);
    expect(rules.find((r) => r.sel === '.tov-bubble--other')?.body).toMatch(/background: var\(--bubble-fill, var\(--surface-sunk\)\)/);
  });
  it('the rep\'s source message keeps its "Your note" label and its "Source message" name for a screen reader', async () => {
    const api = byNote({ n: { kind: 'note', noteId: 'n', repKnown: true, hasMore: false, bubbles: [b({ text: 'typed note', sender: 'Your note', side: 'rep', source: true })] } });
    render(<ReceiptsProvider api={api}><ReceiptThread refInfo={{ noteId: 'n' }} /></ReceiptsProvider>);
    await waitFor(() => expect(bubbleOf('typed note').className).toMatch(/tov-bubble--rep/));
    expect(screen.getByTestId('bubble-name')).toHaveTextContent('Your note');
    expect(bubbleOf('typed note').getAttribute('aria-label')).toMatch(/Your note.*Source message/);
  });
});
