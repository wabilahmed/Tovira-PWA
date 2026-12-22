import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { ProcessingCard, waitingForMessages, usesMessages } from './ProcessingCard.js';
import { NOUN, readingToast, readyToast, type ProcessingItem } from './processingClient.js';

/**
 * [P101 · owner, Prompt 96, 22 Dec] Two new sources, an email and a call, on the status card; and the counting rule:
 * an email, a call, a typed note and a voice note use 1 message per 140 characters, so the card says how many messages
 * the item uses (a voice note: once it is transcribed). A read the rep cannot cover waits as "Waiting for messages".
 */
const item = (o: Partial<ProcessingItem>): ProcessingItem => ({ noteId: 'n1', clientId: 'c1', clientName: 'Layla Haddad', kind: 'email', state: 'working', stage: 'reading', startedAt: 0, settledAt: null, ...o });
const show = (items: ProcessingItem[], packs: Array<{ id: string; label: string }> = [{ id: 'p', label: '+1,500 messages' }]) =>
  render(<ProcessingCard items={items} onOpenSection={vi.fn()} onRetry={vi.fn(async () => true)} onTopUp={vi.fn()} packs={packs} />);
beforeEach(() => { try { localStorage.clear(); } catch { /* ignore */ } });

describe('[P101] an email and a call on the status card', () => {
  it('the nouns: "email" and "call"', () => {
    expect(NOUN.email).toBe('email');
    expect(NOUN.call).toBe('call');
    show([item({ noteId: 'e', kind: 'email' }), item({ noteId: 'c', kind: 'call' })]);
    expect(screen.getByTestId('processing-e')).toHaveTextContent('Tovira is analysing this email.');
    expect(screen.getByTestId('processing-c')).toHaveTextContent('Tovira is analysing this call.');
  });
  it('the toasts name them', () => {
    expect(readingToast('email', 'Layla Haddad')).toBe('Analysing your email with Layla Haddad…');
    expect(readingToast('call', 'Layla Haddad')).toBe('Analysing your call with Layla Haddad…');
    expect(readyToast(item({ kind: 'call', state: 'failed' }))).toBe("Tovira couldn't analyse your call for Layla Haddad.");
  });
  it('waiting for messages: each says what it is', () => {
    expect(waitingForMessages('email')).toBe('Waiting for messages: add messages to read this email');
    expect(waitingForMessages('call')).toBe('Waiting for messages: add messages to read this call');
    show([item({ noteId: 'e', kind: 'email', state: 'held', hold: 'messages' }), item({ noteId: 'c', kind: 'call', state: 'held', hold: 'messages' })]);
    expect(screen.getByTestId('processing-e')).toHaveTextContent('Waiting for messages: add messages to read this email');
    expect(screen.getByTestId('processing-c')).toHaveTextContent('Waiting for messages: add messages to read this call');
  });
  it('NEGATIVE: a failed email keeps its own words, never the chat line', () => {
    show([item({ kind: 'email', state: 'failed', failure: { reason: 'ours', canRetry: true } })]);
    const c = screen.getByTestId('processing-n1');
    expect(c).toHaveTextContent("Tovira couldn't analyse this email.");
    expect(c).not.toHaveTextContent('this chat');
  });
});

describe('[P101] the card says how many messages an item uses', () => {
  it('the line, in messages: singular for 1', () => {
    expect(usesMessages('voice', 5)).toBe('This voice note uses 5 messages.');
    expect(usesMessages('typed', 1)).toBe('This note uses 1 message.');
    expect(usesMessages('email', 1240)).toBe('This email uses 1,240 messages.');
    expect(usesMessages('call', 12)).toBe('This call uses 12 messages.');
  });
  it('held for messages: a voice note, a note, an email and a call each say how many they need', () => {
    show([
      item({ noteId: 'v', kind: 'voice', state: 'held', hold: 'messages', messageCount: 5 }),
      item({ noteId: 't', kind: 'typed', state: 'held', hold: 'messages', messageCount: 1 }),
      item({ noteId: 'e', kind: 'email', state: 'held', hold: 'messages', messageCount: 96 }),
      item({ noteId: 'c', kind: 'call', state: 'held', hold: 'messages', messageCount: 12 }),
    ]);
    expect(within(screen.getByTestId('processing-v')).getByTestId('processing-uses')).toHaveTextContent('This voice note uses 5 messages.');
    expect(within(screen.getByTestId('processing-t')).getByTestId('processing-uses')).toHaveTextContent('This note uses 1 message.');
    expect(within(screen.getByTestId('processing-e')).getByTestId('processing-uses')).toHaveTextContent('This email uses 96 messages.');
    expect(within(screen.getByTestId('processing-c')).getByTestId('processing-uses')).toHaveTextContent('This call uses 12 messages.');
    expect(screen.getByTestId('processing-cards').textContent).not.toMatch(/AED|USD|\$|cost|%/i);
  });
  it('a voice note being read (transcribed, so its length is known) says it too', () => {
    show([item({ kind: 'voice', state: 'working', stage: 'reading', messageCount: 5 })]);
    expect(screen.getByTestId('processing-uses')).toHaveTextContent('This voice note uses 5 messages.');
  });
  it('NEGATIVE: no count from the server (a voice note not transcribed yet): no line, never a guessed number', () => {
    show([item({ noteId: 'v', kind: 'voice', state: 'working', stage: 'transcribing' }), item({ noteId: 'h', kind: 'voice', state: 'held', hold: 'messages' })]);
    expect(screen.queryByTestId('processing-uses')).toBeNull();
  });
  it('NEGATIVE: a chat is unchanged: no "uses" line, the same waiting words, "Analysing 1,240 messages" while it is read', () => {
    show([item({ noteId: 'h', kind: 'chat', state: 'held', hold: 'messages', messageCount: 1240 }), item({ noteId: 'w', kind: 'chat', state: 'working', stage: 'reading', messageCount: 1240 })]);
    expect(screen.queryByTestId('processing-uses')).toBeNull();
    expect(screen.getByTestId('processing-h')).toHaveTextContent('Waiting for messages: add messages to read this chat');
    expect(screen.getByTestId('processing-w')).toHaveTextContent('Analysing 1,240 messages');
  });
});
