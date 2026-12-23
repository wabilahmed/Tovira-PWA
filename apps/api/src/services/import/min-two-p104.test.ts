import { describe, it, expect } from 'vitest';
import { messagesForChars, messagesToCharge, ITEM_MIN_MESSAGES, ITEM_MAX_MESSAGES } from './reading-estimate.js';
import type { ImportedMessage } from '../../ports/note-repository.js';

// [P104 · owner, Prompt 96 follow-up, 23 Dec] MINIMUM PER ITEM: "every email thread, call transcript, typed note and
// voice note uses at least 2 messages. Chats unchanged."
const msg = (body: string, over: Record<string, unknown> = {}): ImportedMessage => ({ sender: 'Layla Haddad', sentAt: '2026-11-03T10:00:00Z', body, ...over } as unknown as ImportedMessage);

describe('[P104] every item that is not a chat uses at least 2 messages', () => {
  it('the minimum is 2', () => expect(ITEM_MIN_MESSAGES).toBe(2));
  it('1, 139, 140 and 280 characters use 2; 281 uses 3', () => {
    expect(messagesForChars(1)).toBe(2);
    expect(messagesForChars(139)).toBe(2);
    expect(messagesForChars(140)).toBe(2);
    expect(messagesForChars(141)).toBe(2);
    expect(messagesForChars(280)).toBe(2);
    expect(messagesForChars(281)).toBe(3);
  });
  it('above the minimum nothing changes: 1 per 140 characters, rounded up, to the cap', () => {
    expect(messagesForChars(1_400)).toBe(10);
    expect(messagesForChars(420_000)).toBe(ITEM_MAX_MESSAGES);
  });
  it('a typed note, a voice note, an email and a call each use at least 2', () => {
    expect(messagesToCharge({ source: 'paste', messages: null, rawText: 'Called, no answer.' })).toBe(2);
    expect(messagesToCharge({ source: 'voice', messages: null, rawText: 'Short voice note.' })).toBe(2);
    expect(messagesToCharge({ source: 'email', messages: [msg('Thanks, see you then.')] })).toBe(2);
    expect(messagesToCharge({ source: 'call_transcript', messages: [msg('Hello.'), msg('Hi.', { fromRep: true })] })).toBe(2);
  });
  it('NEGATIVE: a chat is unchanged, one short message is still 1', () => {
    expect(messagesToCharge({ source: 'whatsapp_export', messages: [msg('Can you send the revised quote for the oak desk please?')] })).toBe(1);
  });
});
