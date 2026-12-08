import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ProcessingCard } from './ProcessingCard.js';
import type { ProcessingItem } from './processingClient.js';

// [P69 · owner] "Reading…" → "Analysing…" everywhere (one voice): the pinned wording below changed by owner decision.

// [P65-3 · owner] The status card at the top of the client page: in progress (the real stage, never a fake bar), the
// summary when done (each count opens its section; counts from what was saved), plainly when nothing was found, and why
// it failed, with Try again or the top-up link.
const base: ProcessingItem = { noteId: 'n1', clientId: 'c1', clientName: 'Anjali Mehra', kind: 'chat', state: 'working', startedAt: 0, settledAt: null };
const item = (o: Partial<ProcessingItem>): ProcessingItem => ({ ...base, ...o });
beforeEach(() => { try { localStorage.clear(); } catch { /* ignore */ } });
function show(items: ProcessingItem[], extra: { packs?: Array<{ id: string; label: string }> } = {}) {
  const props = { items, onOpenSection: vi.fn(), onRetry: vi.fn(async () => true), onTopUp: vi.fn(), ...extra };
  render(<ProcessingCard {...props} />);
  return props;
}

describe('[P65-3] while it is working', () => {
  it('"Tovira is analysing this chat." Usually about N minutes, you can leave, and the real stage', () => {
    show([item({ stage: 'reading', messageCount: 3400, etaMinutes: 2 })]);
    const c = screen.getByTestId('processing-n1');
    expect(c).toHaveTextContent('Tovira is analysing this chat.');
    expect(c).toHaveTextContent('Usually about 2 minutes. You can leave this page.');
    expect(within(c).getByTestId('processing-stage')).toHaveTextContent('Analysing 3,400 messages');
  });
  it('a voice note says Transcribing; a note waiting for its turn says so; a short note is about a minute', () => {
    show([item({ noteId: 'v', kind: 'voice', stage: 'transcribing', etaMinutes: 2 }), item({ noteId: 't', kind: 'typed', stage: 'waiting', etaMinutes: 1 })]);
    expect(screen.getByTestId('processing-v')).toHaveTextContent('Tovira is analysing this voice note.');
    expect(within(screen.getByTestId('processing-v')).getByTestId('processing-stage')).toHaveTextContent('Transcribing');
    expect(screen.getByTestId('processing-t')).toHaveTextContent('Usually about a minute.');
    expect(within(screen.getByTestId('processing-t')).getByTestId('processing-stage')).toHaveTextContent('Waiting to start');
  });
  it('NEGATIVE: never a progress bar or a made-up percentage', () => {
    show([item({ stage: 'reading', messageCount: 3400, etaMinutes: 2 })]);
    expect(screen.queryByRole('progressbar')).toBeNull();
    expect(screen.getByTestId('processing-n1').textContent).not.toMatch(/%/);
  });
});

describe('[P65-3] when it is done', () => {
  it('the summary: only what was found, each a link to its section, and what needs an answer', async () => {
    const p = show([item({ state: 'done', found: { promises: 4, overduePromises: 1, dates: 2, requirements: 3, people: 2, needsAnswer: 2 } })]);
    const c = screen.getByTestId('processing-n1');
    expect(c).toHaveTextContent('Done. From this chat Tovira found: 4 promises (1 overdue), 2 dates, 3 requirements, 2 people.');
    expect(c).toHaveTextContent('2 things need your answer.');
    const user = userEvent.setup();
    await user.click(within(c).getByRole('button', { name: '4 promises (1 overdue)' }));
    await user.click(within(c).getByRole('button', { name: '2 dates' }));
    await user.click(within(c).getByRole('button', { name: '3 requirements' }));
    await user.click(within(c).getByRole('button', { name: '2 people' }));
    expect(p.onOpenSection.mock.calls.map((x: unknown[]) => x[0])).toEqual(['promises', 'meetings', 'wants', 'people']);
  });
  it('one of each reads in the singular, and a zero count is left out', () => {
    show([item({ state: 'done', found: { promises: 1, overduePromises: 0, dates: 0, requirements: 0, people: 1, needsAnswer: 1 } })]);
    expect(screen.getByTestId('processing-n1')).toHaveTextContent('Done. From this chat Tovira found: 1 promise, 1 person.1 thing needs your answer.');
  });
  it('NEGATIVE: nothing found is said plainly, with a hint; never a silent empty card', () => {
    show([item({ state: 'done', found: { promises: 0, overduePromises: 0, dates: 0, requirements: 0, people: 0, needsAnswer: 0 } })]);
    const c = screen.getByTestId('processing-n1');
    expect(c).toHaveTextContent("Done. Tovira didn't find any promises or dates in this chat.");
    expect(c).toHaveTextContent('Try a chat where you discussed next steps.');
  });
  it('a finished card can be dismissed, and stays dismissed', async () => {
    show([item({ state: 'done', found: { promises: 1, overduePromises: 0, dates: 0, requirements: 0, people: 0, needsAnswer: 0 } })]);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByTestId('processing-n1')).toBeNull();
  });
});

describe('[P65-3] when it fails', () => {
  // [P84-6 · owner, 22 Nov] pin moved: a chat that can't be read says its messages weren't used (they are given back);
  // a typed note keeps the old words (it never used messages).
  it('on our side: the reason in plain words, and Try again', async () => {
    const p = show([item({ state: 'failed', failure: { reason: 'ours', canRetry: true } })]);
    const c = screen.getByTestId('processing-n1');
    expect(c).toHaveTextContent("Couldn't read this chat. Your messages weren't used.");
    await userEvent.setup().click(within(c).getByRole('button', { name: 'Try again' }));
    expect(p.onRetry).toHaveBeenCalledWith('n1');
  });
  it('a typed note on our side: "Tovira couldn\'t analyse this note." Something went wrong on our side.', () => {
    show([item({ noteId: 't1', kind: 'typed', state: 'failed', failure: { reason: 'ours', canRetry: true } })]);
    const c = screen.getByTestId('processing-t1');
    expect(c).toHaveTextContent('Something went wrong on our side.');
  });
  // [P83 · owner] pins moved to messages. [P99 · owner, Prompt 92, 8 Dec] pin moved again: the 'allowance' hold (the
  // per-rep AI cost stop) is gone. No messages left is the 'messages' hold, for a chat, a voice note or a typed note
  // (each note counts as 1 message): what it is waiting for, that it is saved, and the way to add more.
  it('no messages left: a typed note waits for messages, is saved, and offers the packs', async () => {
    const p = show([item({ kind: 'typed', state: 'held', hold: 'messages' })], { packs: [{ id: 'topup_50', label: '+1,500 messages' }] });
    const c = screen.getByTestId('processing-n1');
    expect(c).toHaveTextContent('Waiting for messages: add messages to read this note');
    expect(c).toHaveTextContent('It’s saved. Tovira reads it as soon as you add messages or the month resets.');
    expect(c.textContent).not.toMatch(/paused|allowance|AED|\$/i);
    await userEvent.setup().click(within(c).getByRole('button', { name: '+1,500 messages' }));
    expect(p.onTopUp).toHaveBeenCalled();
  });
  it('no messages left: a voice note says "this voice note", a chat "this chat"', () => {
    show([item({ noteId: 'v', kind: 'voice', state: 'held', hold: 'messages' }), item({ noteId: 'c', kind: 'chat', state: 'held', hold: 'messages' })]);
    expect(screen.getByTestId('processing-v')).toHaveTextContent('Waiting for messages: add messages to read this voice note');
    expect(screen.getByTestId('processing-c')).toHaveTextContent('Waiting for messages: add messages to read this chat');
  });
  it('NEGATIVE: a recording that never arrived offers no Try again (there is nothing to read)', () => {
    show([item({ kind: 'voice', state: 'failed', failure: { reason: 'recording_missing', canRetry: false } })]);
    const c = screen.getByTestId('processing-n1');
    expect(c).toHaveTextContent("Tovira couldn't analyse this voice note.");
    expect(c).toHaveTextContent('The recording was not found');
    expect(within(c).queryByRole('button', { name: 'Try again' })).toBeNull();
  });
  it('NEGATIVE: a held or working card cannot be dismissed (it is not finished)', () => {
    show([item({ state: 'held', hold: 'messages' }), item({ noteId: 'n2' })]);
    expect(screen.queryByRole('button', { name: 'Dismiss' })).toBeNull();
  });
});
