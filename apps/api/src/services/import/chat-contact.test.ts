import { describe, it, expect } from 'vitest';
import type { ImportedMessage } from '../../ports/note-repository.js';
import { lastClientMessageMs, chatContactClock } from './chat-contact.js';

/**
 * [P104 · owner, 23 Dec] "Going quiet, for chats: use the date of the client's last message in the chat, not the
 * import day." Every person here is invented.
 */
const NOW = Date.parse('2026-12-23T10:00:00Z');
const DAY = 86_400_000;
const msg = (role: ImportedMessage['role'], sentAt: string | null, extra: Partial<ImportedMessage> = {}): ImportedMessage =>
  ({ sentAt, sender: role === 'rep' ? 'Tomas Reed' : 'Mira Solberg', body: 'hello', media: false, role, ...extra });

describe('[P104] the date of the client\'s last message in a chat', () => {
  it('is the latest message the CLIENT sent, whatever order the messages are in', () => {
    const messages = [msg('client', '2026-09-10T08:30:00'), msg('client', '2026-09-01T12:00:00'), msg('rep', '2026-09-02T09:00:00')];
    expect(lastClientMessageMs(messages, NOW)).toBe(Date.parse('2026-09-10T08:30:00Z'));
  });
  it('NEGATIVE: a later message from the rep is not the client\'s last message', () => {
    const messages = [msg('client', '2026-09-10T08:30:00'), msg('rep', '2026-12-20T09:00:00'), msg('rep', '2026-12-22T09:00:00')];
    expect(lastClientMessageMs(messages, NOW)).toBe(Date.parse('2026-09-10T08:30:00Z'));
  });
  it('NEGATIVE: a message whose speaker is not known is not counted as the client\'s', () => {
    const messages = [msg('client', '2026-09-10T08:30:00'), msg('unknown', '2026-12-20T09:00:00')];
    expect(lastClientMessageMs(messages, NOW)).toBe(Date.parse('2026-09-10T08:30:00Z'));
  });
  it('NEGATIVE: a client message held by the sensitive screen is not used', () => {
    const messages = [msg('client', '2026-09-10T08:30:00'), msg('client', '2026-12-20T09:00:00', { excluded: true })];
    expect(lastClientMessageMs(messages, NOW)).toBe(Date.parse('2026-09-10T08:30:00Z'));
  });
  it('NEGATIVE: a client message with no date, or a date that does not read, is not used', () => {
    const messages = [msg('client', '2026-09-10T08:30'), msg('client', null), msg('client', 'last week')];
    expect(lastClientMessageMs(messages, NOW)).toBe(Date.parse('2026-09-10T08:30:00Z'));
  });
  it('NEGATIVE: no client message with a usable date gives no date at all (never a guess)', () => {
    expect(lastClientMessageMs([], NOW)).toBeNull();
    expect(lastClientMessageMs([msg('rep', '2026-12-20T09:00:00')], NOW)).toBeNull();
    expect(lastClientMessageMs([msg('client', null), msg('rep', '2026-12-20T09:00:00')], NOW)).toBeNull();
    expect(lastClientMessageMs([msg('client', '2026-12-20T09:00:00', { excluded: true })], NOW)).toBeNull();
    expect(lastClientMessageMs([msg('unknown', '2026-12-20T09:00:00')], NOW)).toBeNull();
  });
  it('a wall clock Tovira wrote in a known time zone is read in that zone (the feed)', () => {
    // 09:00 on a clock four hours ahead of UTC is 05:00 UTC
    expect(lastClientMessageMs([msg('client', '2026-12-23T09:00:00')], NOW, 'Asia/Dubai')).toBe(Date.parse('2026-12-23T05:00:00Z'));
  });
  it('NEGATIVE: read without a zone, the same wall clock is taken as UTC, and is still never after now', () => {
    expect(lastClientMessageMs([msg('client', '2026-12-23T09:00:00')], NOW)).toBe(Date.parse('2026-12-23T09:00:00Z'));
    expect(lastClientMessageMs([msg('client', '2026-12-23T13:00:00')], NOW)).toBe(NOW);
  });
  it('NEGATIVE: a client message dated after now never gives a date in the future', () => {
    const messages = [msg('client', '2026-09-10T08:30:00'), msg('client', '2027-03-01T09:00:00')];
    expect(lastClientMessageMs(messages, NOW)).toBe(NOW);
  });
});

describe('[P104] what a chat does to the client\'s going-quiet date', () => {
  const old = [msg('client', '2026-09-10T08:30:00'), msg('rep', '2026-12-22T09:00:00')];
  const oldMs = Date.parse('2026-09-10T08:30:00Z');

  it('a client with nothing else on record takes the date of their last message, not the import day', () => {
    const client = { createdAt: NOW - 1000, lastTouchedAt: NOW - 1000 }; // made a moment ago, for this import
    expect(chatContactClock(client, old, NOW)).toBe(oldMs);
  });
  it('a client who had gone quiet moves forward to their last message, not to the import day', () => {
    const client = { createdAt: NOW - 200 * DAY, lastTouchedAt: NOW - 150 * DAY };
    expect(chatContactClock(client, old, NOW)).toBe(oldMs);
  });
  it('NEGATIVE: an old chat never moves the date back past later contact already on record', () => {
    const client = { createdAt: NOW - 200 * DAY, lastTouchedAt: NOW - 2 * DAY }; // for example a voice note two days ago
    expect(chatContactClock(client, old, NOW)).toBe(NOW - 2 * DAY);
  });
  it('NEGATIVE: with no usable client message the answer is "no date": the caller keeps what it did before', () => {
    const client = { createdAt: NOW - 1000, lastTouchedAt: NOW - 1000 };
    expect(chatContactClock(client, [msg('rep', '2026-12-22T09:00:00')], NOW)).toBeNull();
    expect(chatContactClock(client, [msg('client', '2026-12-22T09:00:00', { excluded: true })], NOW)).toBeNull();
  });
  it('NEGATIVE: the result is never in the future', () => {
    const fresh = { createdAt: NOW - 1000, lastTouchedAt: NOW - 1000 };
    const quiet = { createdAt: NOW - 200 * DAY, lastTouchedAt: NOW - 150 * DAY };
    const future = [msg('client', '2027-03-01T09:00:00')];
    expect(chatContactClock(fresh, future, NOW)).toBe(NOW);
    expect(chatContactClock(quiet, future, NOW)).toBe(NOW);
  });
});
