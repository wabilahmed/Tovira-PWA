import { describe, it, expect } from 'vitest';
import { clientContactMs, noteContactMs, quietBasis } from './contact-clock.js';

const DAY = 86_400_000;
const NOW = Date.parse('2026-12-23T12:00:00Z');
const msg = (sentAt: string | null, role: 'client' | 'rep' | 'unknown', excluded = false) => ({ sentAt, sender: role, body: 'x', media: false, role, ...(excluded ? { excluded: true } : {}) });

describe('[P105] the real last-contact date of a stored item', () => {
  it('a chat: the client\'s own last message, never the rep\'s', () => {
    const note = { source: 'whatsapp_export', createdAt: NOW, messages: [msg('2026-08-01T10:00', 'client'), msg('2026-12-20T10:00', 'rep')] };
    expect(noteContactMs(note, NOW)).toBe(Date.parse('2026-08-01T10:00:00Z'));
  });
  it('NEGATIVE: a chat with no dated client message is not guessed: the moment it was stored', () => {
    expect(noteContactMs({ source: 'whatsapp_export', createdAt: NOW - DAY, messages: [msg(null, 'client'), msg('2026-08-01T10:00', 'rep'), msg('2026-09-01T10:00', 'client', true)] }, NOW)).toBe(NOW - DAY);
  });
  // [P106 · owner, Prompt 99, 23 Dec] "Going quiet for emails: count from the client's last message, as chats do, not
  // the last message from anyone. Calls keep the call date." Pin moved: it was the last dated email from anyone [P101 D4].
  it('an email thread: the client\'s own last email, not the last email from anyone', () => {
    expect(noteContactMs({ source: 'email', createdAt: NOW, messages: [msg('2026-03-03T16:40', 'client'), msg('2026-03-04T09:05', 'rep')] }, NOW)).toBe(Date.parse('2026-03-03T16:40:00Z'));
    expect(noteContactMs({ source: 'email', createdAt: NOW, messages: [msg('2026-03-03T16:40', 'client'), msg('2026-03-05T10:00', 'unknown'), msg('2026-03-06T08:00', 'client')] }, NOW)).toBe(Date.parse('2026-03-06T08:00:00Z'));
  });
  it('NEGATIVE: an email thread with no email from the client gives no message date: the moment it was stored', () => {
    expect(noteContactMs({ source: 'email', createdAt: NOW - 5000, messages: [msg('2026-03-04T09:05', 'rep'), msg('2026-03-05T10:00', 'unknown')] }, NOW)).toBe(NOW - 5000);
  });
  it('a call keeps the call date, whoever spoke last', () => {
    expect(noteContactMs({ source: 'call_transcript', createdAt: NOW, messages: [msg('2026-05-02T11:00', 'client'), msg('2026-05-02T11:20', 'rep')] }, NOW)).toBe(Date.parse('2026-05-02T11:20:00Z'));
    expect(noteContactMs({ source: 'call_transcript', createdAt: NOW, messages: [msg('2026-05-02T11:00', 'rep')] }, NOW)).toBe(Date.parse('2026-05-02T11:00:00Z'));
  });
  it('a typed or voice note: the moment the rep added it', () => {
    expect(noteContactMs({ source: 'paste', createdAt: NOW - 3 * DAY }, NOW)).toBe(NOW - 3 * DAY);
    expect(noteContactMs({ source: 'voice', createdAt: NOW - 3 * DAY, messages: null }, NOW)).toBe(NOW - 3 * DAY);
  });
  it('NEGATIVE: never a date after now', () => {
    expect(noteContactMs({ source: 'whatsapp_export', createdAt: NOW, messages: [msg('2027-01-05T10:00', 'client')] }, NOW)).toBe(NOW);
  });
  it('a client: the latest over its notes; none with no note', () => {
    expect(clientContactMs([{ source: 'whatsapp_export', createdAt: NOW, messages: [msg('2026-08-01T10:00', 'client')] }, { source: 'paste', createdAt: NOW - 10 * DAY }], NOW)).toBe(NOW - 10 * DAY);
    expect(clientContactMs([], NOW)).toBeNull();
  });
});

describe('[P105] where a last-contact date comes from', () => {
  const created = NOW - 40 * DAY; // an account past its first 7 days
  it('an item whose last message was more than 30 days old when it was added is calm', () => {
    expect(quietBasis(NOW - 31 * DAY - 1, NOW, created, 30)).toEqual({ fromImport: true, observedSinceMs: NOW, calm: true });
  });
  it('NEGATIVE: exactly 30 days old when added is not calm', () => {
    expect(quietBasis(NOW - 30 * DAY, NOW, created, 30).calm).toBe(false);
  });
  it('anything added in the first 7 days is calm; on day 7 it is not', () => {
    expect(quietBasis(NOW - 2 * DAY, NOW, NOW - 7 * DAY + 1, 30).calm).toBe(true);
    expect(quietBasis(NOW - 2 * DAY, NOW, NOW - 7 * DAY, 30).calm).toBe(false);
  });
  it('NEGATIVE: activity after the item was stored ends it (the date is no longer older than the stored moment)', () => {
    expect(quietBasis(NOW, NOW - DAY, NOW - 2 * DAY, 30)).toEqual({ fromImport: false, observedSinceMs: NOW, calm: false });
    expect(quietBasis(NOW, NOW, NOW - 2 * DAY, 30).calm).toBe(false);
    expect(quietBasis(NOW - 60_000, NOW, NOW - 2 * DAY, 30).fromImport).toBe(false); // stamped as it was stored
    expect(quietBasis(NOW - 60_001, NOW, NOW - 2 * DAY, 30).fromImport).toBe(true);
  });
  it('NEGATIVE: a client with nothing stored is never calm', () => {
    expect(quietBasis(NOW - 100 * DAY, null, NOW, 30)).toEqual({ fromImport: false, observedSinceMs: NOW - 100 * DAY, calm: false });
  });
  it('NEGATIVE: an unknown account age uses only the "already old" rule', () => {
    expect(quietBasis(NOW - 2 * DAY, NOW, null, 30).calm).toBe(false);
  });
});
