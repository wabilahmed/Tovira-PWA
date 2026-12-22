import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ReceiptThread, ReceiptsProvider, clearMark } from './ReceiptThread.js';
import { MARKED_MESSAGE } from '../ui/Marker.js';
import type { Bubble, ReceiptRef, ReceiptSource, ReceiptsApi } from './receiptsClient.js';

/**
 * [P95 · owner] "Message bubbles: three kinds, always with a legend."
 *  - Client's message: grey fill (surface-sunk), ink text, left side, tight corner bottom-left. On a grey panel it is
 *    white with a 1px line border instead, so a bubble never matches the surface behind it.
 *  - Rep's own message or note (including voice notes): ink fill, white text, right side, tight corner bottom-right.
 *  - The message Tovira took a detail from: yellow fill, ink text. Only ever a client's message, and only once the rep
 *    has opened or tapped it.
 *  - Legend: wherever one or more bubbles appear, a small legend above them: a grey dot "Client", a black dot "You", and
 *    a yellow dot "Where this came from" only when a bubble is marked. Once per group of bubbles, not once per bubble.
 *  - Keep each bubble's own label for screen readers. Side and colour must both distinguish them.
 * (What the browser paints, and the three guards, are in e2e/brand-app.spec.ts.)
 */
const b = (o: Partial<Bubble> & { text: string }): Bubble => ({ sender: 'Sara Khan', side: 'other', at: '2026-03-02T10:00', source: false, ...o });
const src = (noteId: string, bubbles: Bubble[], o: Partial<ReceiptSource> = {}): ReceiptSource => ({ kind: 'chat', noteId, repKnown: true, bubbles, hasMore: false, ...o });
const byNote = (m: Record<string, ReceiptSource>): ReceiptsApi => ({
  source: vi.fn(async (r: ReceiptRef) => m[r.noteId ?? ''] ?? null),
  thread: vi.fn(async (r: ReceiptRef) => m[r.noteId ?? ''] ?? null),
  conversation: vi.fn(async (id: string) => (m[id] ? { source: m[id], from: 0 } : null)),
}) as never;
const CHAT = src('chat', [
  b({ text: 'Any news on the villa?' }),
  b({ text: 'I will send the plans', sender: 'Wabil', side: 'rep' }),
  b({ text: 'We need it by June', source: true }),
]);
const NOTE = src('note', [b({ text: 'typed note', sender: 'Your note', side: 'rep', source: true })], { kind: 'note' });
const VOICE = src('voice', [b({ text: 'spoken note', sender: 'Voice note', side: 'rep', source: true, voice: true })], { kind: 'voice' });
const bubbles = (): HTMLElement[] => screen.getAllByTestId('bubble');
const bubbleOf = (text: string): HTMLElement => bubbles().find((x) => x.textContent?.includes(text))!;
const legends = (): HTMLElement[] => screen.queryAllByTestId('bubble-legend');
const strip = (f: string): string => readFileSync(resolve(process.cwd(), f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const rules = (f: string): { sel: string; body: string }[] => [...strip(f).matchAll(/([^{}@]+)\{([^}]*)\}/g)].map((m) => ({ sel: m[1]!.trim(), body: m[2]! }));
const THEME = rules('apps/web/src/styles/theme.css');
const body = (sel: string): string => THEME.filter((r) => r.sel === sel).map((r) => r.body).join(';');

beforeEach(() => clearMark());

describe('[P95] three kinds of bubble: side and colour both tell them apart', () => {
  it('the client\'s is on the left, the rep\'s own on the right; a note and a voice note are the rep\'s', async () => {
    render(<ReceiptsProvider api={byNote({ chat: CHAT, note: NOTE, voice: VOICE })}>{['chat', 'note', 'voice'].map((n) => <ReceiptThread key={n} compact={false} refInfo={{ noteId: n }} />)}</ReceiptsProvider>);
    await waitFor(() => expect(bubbles()).toHaveLength(5));
    for (const text of ['Any news on the villa?', 'We need it by June']) {
      expect(bubbleOf(text).className, text).toMatch(/tov-bubble--other/);
      expect(bubbleOf(text).className, text).toMatch(/tov-bubble--left/);
      expect(bubbleOf(text).className, text).not.toMatch(/tov-bubble--rep|tov-bubble--right/);
    }
    for (const text of ['I will send the plans', 'typed note', 'spoken note']) {
      expect(bubbleOf(text).className, text).toMatch(/tov-bubble--rep/);
      expect(bubbleOf(text).className, text).toMatch(/tov-bubble--right/);
      expect(bubbleOf(text).className, text).not.toMatch(/tov-bubble--other|tov-bubble--left/);
    }
  });
  it('NEGATIVE: no bubble is ever both kinds, or on the wrong side for its kind (a rep-labelled bubble given the client\'s side too)', async () => {
    const wrong = src('wrong', [b({ text: 'labelled mine', sender: 'Your note', side: 'other', source: true }), b({ text: 'a voice one', sender: 'Sara Khan', side: 'other', voice: true })]);
    render(<ReceiptsProvider api={byNote({ chat: CHAT, wrong })}>{['chat', 'wrong'].map((n) => <ReceiptThread key={n} compact={false} refInfo={{ noteId: n }} />)}</ReceiptsProvider>);
    await waitFor(() => expect(bubbles()).toHaveLength(5));
    for (const x of bubbles()) {
      const mine = x.getAttribute('data-mine') === 'true';
      expect(x.classList.contains('tov-bubble--rep')).toBe(mine);
      expect(x.classList.contains('tov-bubble--other')).toBe(!mine);
      expect(x.getAttribute('data-side')).toBe(mine ? 'right' : 'left');
    }
    expect(bubbleOf('labelled mine')).toHaveAttribute('data-mine', 'true');
    expect(bubbleOf('a voice one')).toHaveAttribute('data-mine', 'true');
  });
  it('the styles: client grey with ink text and the tight corner bottom-left; the rep\'s ink with white text and the tight corner bottom-right', () => {
    expect(body('.tov-bubble--other')).toMatch(/background: var\(--bubble-fill, var\(--surface-sunk\)\); border: 1px solid var\(--bubble-line, transparent\); color: var\(--ink\); border-bottom-left-radius: var\(--space-1\)/);
    expect(body('.tov-bubble--rep')).toMatch(/background: var\(--ink\); border: 1px solid var\(--ink\); color: var\(--on-ink\); border-bottom-right-radius: var\(--space-1\)/);
    expect(body('.tov-bubble--left')).toMatch(/justify-self: start/);
    expect(body('.tov-bubble--right')).toMatch(/justify-self: end/);
    // one tight corner each, and it is the bottom one: no rule tightens a top corner any more
    for (const r of THEME.filter((x) => /tov-bubble/.test(x.sel))) expect(r.body, r.sel).not.toMatch(/border-top-(left|right)-radius/);
    // what sits inside the rep's ink bubble is white or the soft white, never ink or grey on ink
    expect(body('.tov-bubble--rep .tov-bubble__name, .tov-bubble--rep .tov-bubble__readmore')).toMatch(/color: var\(--on-ink\)/);
    expect(body('.tov-bubble--rep .tov-bubble__voice, .tov-bubble--rep .tov-bubble__time')).toMatch(/color: var\(--on-ink-soft\)/);
    expect(body('.tov-bubble--rep.tov-bubble--context, .tov-bubble--rep.tov-bubble--context .tov-bubble__name')).toMatch(/color: var\(--on-ink-soft\)/);
  });
  it('on a grey panel the client\'s bubble is white with a 1px line: every grey panel says so', () => {
    const panel = THEME.find((r) => /--bubble-fill:/.test(r.body))!;
    expect(panel.body).toMatch(/--bubble-fill: var\(--surface\); --bubble-line: var\(--line\);/);
    expect(panel.sel.split(',').map((x) => x.trim())).toEqual(['.tov-confirm-chit', '.ui-card--warning', '.ui-banner--warning', '.ui-banner--danger', '.ui-banner--success', '.tov-on-grey']);
  });
  it('each bubble keeps its own label for a screen reader: who, when, and "Source message"', async () => {
    render(<ReceiptsProvider api={byNote({ chat: CHAT })}><ReceiptThread compact={false} refInfo={{ noteId: 'chat' }} /></ReceiptsProvider>);
    await waitFor(() => expect(bubbles()).toHaveLength(3));
    expect(bubbleOf('Any news').getAttribute('aria-label')).toBe('Sara Khan, 10:00');
    expect(bubbleOf('send the plans').getAttribute('aria-label')).toBe('Wabil, 10:00');
    expect(bubbleOf('by June').getAttribute('aria-label')).toBe('Sara Khan, 10:00, Source message');
  });
});

describe('[P95] the legend: once per group of bubbles', () => {
  it('a receipt shows one legend above its bubbles: a grey dot "Client", a black dot "You"; no yellow entry until one is marked', async () => {
    render(<ReceiptsProvider api={byNote({ chat: CHAT })}><ReceiptThread compact={false} refInfo={{ noteId: 'chat' }} /></ReceiptsProvider>);
    await waitFor(() => expect(bubbles()).toHaveLength(3));
    expect(legends()).toHaveLength(1); // three bubbles, one legend
    const legend = legends()[0]!;
    expect([...legend.querySelectorAll('.tov-legend__item')].map((x) => x.textContent)).toEqual(['Client', 'You']);
    expect([...legend.querySelectorAll('.tov-legend__dot')].map((x) => x.className)).toEqual(['tov-legend__dot tov-legend__dot--client', 'tov-legend__dot tov-legend__dot--you']);
    // above the bubbles, inside the same group
    const thread = screen.getByTestId('receipt-thread');
    expect(thread.firstElementChild).toBe(legend);
    expect(legend.compareDocumentPosition(bubbles()[0]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(legend).toHaveAttribute('aria-hidden', 'true'); // a key for the eye; the bubbles carry their own labels
  });
  it('"Where this came from" appears with its yellow dot only while a bubble of that group is marked, and only in that group', async () => {
    const other = src('other', [b({ text: 'Budget is two million', source: true })]);
    render(<ReceiptsProvider api={byNote({ chat: CHAT, other })}>{['chat', 'other'].map((n) => <ReceiptThread key={n} compact={false} refInfo={{ noteId: n }} />)}</ReceiptsProvider>);
    await waitFor(() => expect(bubbles()).toHaveLength(4));
    expect(legends()).toHaveLength(2);
    expect(screen.queryAllByTestId('legend-marked')).toEqual([]);
    await userEvent.click(bubbleOf('by June'));
    expect(screen.getAllByTestId('legend-marked')).toHaveLength(1);
    expect(within(legends()[0]!).getByTestId('legend-marked')).toHaveTextContent('Where this came from');
    expect(legends()[0]!.querySelector('.tov-legend__dot--marked')).not.toBeNull();
    expect(legends()[1]!.querySelector('.tov-legend__dot--marked')).toBeNull();
    await userEvent.click(bubbleOf('two million')); // the mark moves, and its legend entry with it
    expect(within(legends()[1]!).getByTestId('legend-marked')).toBeInTheDocument();
    expect(legends()[0]!.querySelector('[data-testid="legend-marked"]')).toBeNull();
  });
  it('NEGATIVE: the rep\'s own note, tapped: never yellow, and no yellow legend entry', async () => {
    render(<ReceiptsProvider api={byNote({ note: NOTE, voice: VOICE })}>{['note', 'voice'].map((n) => <ReceiptThread key={n} refInfo={{ noteId: n }} />)}</ReceiptsProvider>);
    await waitFor(() => expect(bubbleOf('typed note').className).toMatch(/tov-bubble--rep/));
    for (const text of ['typed note', 'spoken note']) {
      await userEvent.click(bubbleOf(text));
      expect(bubbles().filter((x) => x.classList.contains(MARKED_MESSAGE))).toEqual([]);
      expect(screen.queryAllByTestId('legend-marked')).toEqual([]);
    }
    expect(legends()).toHaveLength(2); // a single bubble still has its legend
  });
  it('every place bubbles show has a legend: a compact receipt, a quote shown before its note loads, a whole conversation', async () => {
    const never: ReceiptsApi = { source: vi.fn().mockReturnValue(new Promise(() => undefined)), thread: vi.fn().mockResolvedValue(null) } as never;
    const one = render(<ReceiptsProvider api={never}><ReceiptThread refInfo={{ noteId: 'x', quote: 'a quote' }} /></ReceiptsProvider>);
    expect(bubbles()).toHaveLength(1);
    expect(legends()).toHaveLength(1);
    one.unmount();
    render(<ReceiptsProvider api={byNote({ chat: CHAT })}><ReceiptThread conversation="chat" refInfo={{ noteId: 'chat' }} /></ReceiptsProvider>);
    await waitFor(() => expect(bubbles()).toHaveLength(3));
    expect(legends()).toHaveLength(1);
    expect(legends()[0]!.compareDocumentPosition(bubbles()[0]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
  it('NEGATIVE: no bubbles, no legend (a receipt with no source, a conversation that failed to load)', async () => {
    const none: ReceiptsApi = { source: vi.fn().mockResolvedValue(null), thread: vi.fn().mockResolvedValue(null), conversation: vi.fn().mockResolvedValue(null) } as never;
    render(<ReceiptsProvider api={none}><ReceiptThread refInfo={{}} emptyText="No source quote was saved for this fact" /><ReceiptThread conversation="gone" refInfo={{ noteId: 'gone' }} /></ReceiptsProvider>);
    await screen.findByText(/couldn't be loaded/);
    expect(screen.queryAllByTestId('bubble')).toEqual([]);
    expect(legends()).toEqual([]);
  });
  it('the legend\'s dots: grey for the client (white with a line on a grey panel, as the bubble is), ink for the rep, and the yellow one has an ink outline', () => {
    expect(body('.tov-legend__dot--client')).toMatch(/background: var\(--bubble-fill, var\(--surface-sunk\)\)/);
    expect(body('.tov-legend__dot--you')).toMatch(/background: var\(--ink\)/);
    const marker = rules('apps/web/src/styles/marker.css').find((r) => r.sel === '.tov-legend__dot--marked')!.body;
    expect(marker).toMatch(/background: var\(--highlight\); border: 1\.5px solid var\(--ink\); border-radius: 50%/);
  });
});

/**
 * [P101 · owner, Prompt 96, 22 Dec] Two new sources, an email thread and a call. They are stored like a chat (messages
 * with a sender, a time, the text and a side), so the source view is the same bubbles, mark and legend. Invented people.
 */
describe('[P101] an email source and a call source read as bubbles', () => {
  const EMAIL = src('email', [
    b({ sender: 'Layla Haddad', text: 'Could you send the revised quote?', at: '2026-12-01T09:15', source: true }),
    b({ sender: 'Sam Karimi', side: 'rep', text: 'I will send it on Thursday.', at: '2026-12-01T11:40' }),
  ], { kind: 'email' });
  const CALL = src('call', [
    b({ sender: 'Sam Karimi', side: 'rep', text: 'Thanks for making time.', at: '2026-12-03T14:00' }),
    b({ sender: 'Layla Haddad', text: 'We need delivery before March.', at: '2026-12-03T14:01', source: true }),
  ], { kind: 'call' });
  for (const [name, source, marked, own] of [['an email', EMAIL, 'revised quote', 'on Thursday'], ['a call', CALL, 'before March', 'making time']] as const) {
    it(`${name}: the sender, the time, the marked part and the legend`, async () => {
      render(<ReceiptsProvider api={byNote({ [source.noteId!]: source })}><ReceiptThread compact={false} refInfo={{ noteId: source.noteId }} /></ReceiptsProvider>);
      await waitFor(() => expect(bubbles()).toHaveLength(2));
      // who and when, on each bubble
      expect(within(bubbleOf(marked)).getByTestId('bubble-name')).toHaveTextContent('Layla Haddad');
      expect(within(bubbleOf(marked)).getByTestId('bubble-time').textContent).toMatch(/^\d{1,2}:\d{2}$/);
      expect(within(bubbleOf(own)).getByTestId('bubble-time').textContent).toMatch(/^\d{1,2}:\d{2}$/);
      expect(bubbleOf(marked).getAttribute('aria-label')).toMatch(/^Layla Haddad, \d{1,2}:\d{2}, Source message$/);
      // sides: the client's on the left, the rep's own on the right
      expect(bubbleOf(marked).className).toMatch(/tov-bubble--other/);
      expect(bubbleOf(own).className).toMatch(/tov-bubble--rep/);
      // the legend, and the mark once the rep taps the part the detail came from
      expect([...legends()[0]!.querySelectorAll('.tov-legend__item')].map((x) => x.textContent)).toEqual(['Client', 'You']);
      await userEvent.click(bubbleOf(marked));
      expect(bubbleOf(marked).classList.contains(MARKED_MESSAGE)).toBe(true);
      expect(within(legends()[0]!).getByTestId('legend-marked')).toHaveTextContent('Where this came from');
      expect(bubbles().filter((x) => x.classList.contains(MARKED_MESSAGE))).toHaveLength(1);
      expect(screen.getByTestId('receipt-thread').textContent).not.toMatch(/WhatsApp/i);
    });
  }
  it('NEGATIVE: an email where Tovira was not told which one is the rep names every bubble, as an unidentified chat does', async () => {
    const unknown = src('email', [b({ sender: 'Layla Haddad', text: 'First line' }), b({ sender: 'Layla Haddad', text: 'Second line' })], { kind: 'email', repKnown: false });
    render(<ReceiptsProvider api={byNote({ email: unknown })}><ReceiptThread compact={false} refInfo={{ noteId: 'email' }} /></ReceiptsProvider>);
    await waitFor(() => expect(bubbles()).toHaveLength(2));
    expect(screen.getAllByTestId('bubble-name')).toHaveLength(2);
  });
});
