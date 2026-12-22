import { describe, it, expect } from 'vitest';
import { CHARS_PER_MESSAGE, ITEM_MAX_MESSAGES, ITEM_MAX_CHARS, messagesForChars, charsToRead, messagesToCharge, itemOverCap, usesLine, ITEM_TOO_LONG_MESSAGE } from './reading-estimate.js';
import type { ImportedMessage } from '../../ports/note-repository.js';

/**
 * [P101 · owner, Prompt 96, 22 Dec] The counting rule for everything that is not a WhatsApp chat: an email, a call
 * transcript, a typed note and a voice note count 1 message per 140 characters of the text Tovira reads, rounded up,
 * never less than 1. One item can use at most 3,000 messages (420,000 characters). A WhatsApp chat is unchanged:
 * one chat message counts as 1, after chatter is stripped.
 * This REPLACES "every typed note and voice note counts as 1 message" [P99] and the 5,000-character note limit.
 */
const msg = (body: string, extra: Partial<ImportedMessage> = {}): ImportedMessage => ({ sentAt: '2026-11-03T09:14', sender: 'Layla Haddad', body, media: false, role: 'client', ...extra });

describe('[P101] 1 message per 140 characters, rounded up, minimum 1', () => {
  it('the numbers are the owner\'s', () => {
    expect(CHARS_PER_MESSAGE).toBe(140);
    expect(ITEM_MAX_MESSAGES).toBe(3_000);
    expect(ITEM_MAX_CHARS).toBe(420_000);
  });
  it('139, 140 and 141 characters', () => {
    expect(messagesForChars(139)).toBe(1);
    expect(messagesForChars(140)).toBe(1);
    expect(messagesForChars(141)).toBe(2);
  });
  it('a short note is 1, never 0; NEGATIVE: an empty text is still 1 (the minimum)', () => {
    expect(messagesForChars(1)).toBe(1);
    expect(messagesForChars(0)).toBe(1);
  });
  it('420,000 characters is exactly the cap; one more is over it', () => {
    expect(messagesForChars(420_000)).toBe(3_000);
    expect(itemOverCap(420_000)).toBe(false);
    expect(messagesForChars(420_001)).toBe(3_001);
    expect(itemOverCap(420_001)).toBe(true);
  });
});

describe('[P101] what is counted for each kind of item', () => {
  it('a typed note: the characters of its text', () => {
    expect(messagesToCharge({ source: 'paste', rawText: 'x'.repeat(141), messages: null })).toBe(2);
    expect(messagesToCharge({ source: 'paste', rawText: 'x'.repeat(140), messages: null })).toBe(1);
  });
  it('a voice note: the characters of its transcript; before it is transcribed, the minimum', () => {
    expect(messagesToCharge({ source: 'voice', rawText: 'y'.repeat(1_400), messages: null })).toBe(10);
    expect(messagesToCharge({ source: 'voice', rawText: null, messages: null })).toBe(1);
  });
  it('a held note ("Add a note") counts the same way', () => {
    expect(messagesToCharge({ source: 'ask_conversation', rawText: 'z'.repeat(281), messages: null })).toBe(3);
  });
  it('an email thread: the characters of the emails Tovira reads, added up, then divided once', () => {
    const emails = [msg('a'.repeat(100)), msg('b'.repeat(100))]; // 200 characters in all: 2 messages, not 1 + 1 rounded each
    expect(charsToRead({ source: 'email', rawText: 'ignored', messages: emails })).toBe(200);
    expect(messagesToCharge({ source: 'email', rawText: 'ignored', messages: emails })).toBe(2);
  });
  it('a call transcript: the characters of the turns Tovira reads', () => {
    const turns = [msg('c'.repeat(139)), msg('d', { role: 'rep', sender: 'Sam Karimi' })];
    expect(messagesToCharge({ source: 'call_transcript', rawText: '', messages: turns })).toBe(1);
    expect(messagesToCharge({ source: 'call_transcript', rawText: '', messages: [...turns, msg('e')] })).toBe(2);
  });
  it('NEGATIVE: a part held by the sensitive screen is never read, so it is never counted', () => {
    const emails = [msg('a'.repeat(140)), msg('b'.repeat(500), { excluded: true })];
    expect(messagesToCharge({ source: 'email', rawText: '', messages: emails })).toBe(1);
  });
  it('NEGATIVE: a WhatsApp chat is unchanged: one message is 1 however long, chatter is not counted', () => {
    const chat = [msg('We need four bedrooms and a garden, and parking for two cars. '.repeat(10)), msg('ok'), msg('Can you send the floor plan by Friday?', { role: 'client' })];
    expect(messagesToCharge({ source: 'whatsapp_export', rawText: '', messages: chat })).toBe(2);
  });
});

describe('[P101] the rep is told in messages, before the read', () => {
  it('"This will use about 96 messages. You have 4,200 left."', () => {
    expect(usesLine(96, 4_200)).toBe('This will use about 96 messages. You have 4,200 left.');
    expect(usesLine(1, 1)).toBe('This will use about 1 message. You have 1 left.');
  });
  it('over the cap the words are kind, keep the text and offer to split; never money', () => {
    expect(ITEM_TOO_LONG_MESSAGE).toBe('This is longer than Tovira can read in one go. Your text is still here. Split it into two or more parts and add each one.');
    expect(ITEM_TOO_LONG_MESSAGE).not.toMatch(/AED|USD|\$|cost|—/);
  });
});
