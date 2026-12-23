import type { ImportedMessage, NoteRecord } from '../../ports/note-repository.js';
import { filterChatter } from './chatter-filter.js';
import { planWindows } from '../extraction/windowed.js';

/**
 * [P82-B · owner, 21 Nov] Messages are the only currency a rep sees, and they are counted STRIPPED: the messages
 * Tovira reads, after the sensitive screen (held messages are never read) and the chatter pre-filter, never the raw
 * export count. Shown before an import: "This chat has 1,240 messages to read. About 3 minutes." No cost, ever.
 *
 * Minutes, measured (19-21 Nov, Sonnet 5, 120-message pieces): live, 4 pieces are read at once and a round takes about
 * 1.7 minutes (8-10 pieces in 3.7-5.8 min); a batched bulk import sends up to 16 pieces per round (4 chats x 4) and a
 * batch round takes about 3 minutes (165-184 s measured).
 */
export const LIVE_LANES = 4;
export const LIVE_MINUTES_PER_ROUND = 1.7;
export const BATCH_PIECES_PER_ROUND = 16;
export const BATCH_MINUTES_PER_ROUND = 3;
const WINDOW = { threshold: 150, size: 120, overlap: 20 };

/** The messages Tovira will read: not held by the screen, and not chatter. */
export function messagesToRead(messages: ImportedMessage[]): number {
  return filterChatter(messages.filter((m) => !m.excluded)).kept.length;
}

/**
 * [P101 · owner, Prompt 96, 22 Dec] What an item counts for.
 *   - A WhatsApp chat: unchanged. One chat message counts as 1, after chatter is stripped.
 *   - An email thread, a call transcript, a typed note and a voice note: 1 message per 140 characters of the text
 *     Tovira reads, rounded up, never less than 2 [P104, below; it said 1]. A voice note counts the characters of its transcript.
 *   - One item can use at most 3,000 messages (420,000 characters).
 * This replaces "every typed note and voice note counts as 1 message" [P99] and the 5,000-character note limit.
 * [P104 · owner, Prompt 96 follow-up, 23 Dec] MINIMUM PER ITEM: every email thread, call transcript, typed note and
 * voice note uses at least 2 messages. Chats unchanged. (Reading one costs a fixed amount however short it is.)
 */
export const ITEM_MIN_MESSAGES = 2;
export const CHARS_PER_MESSAGE = 140;
export const ITEM_MAX_MESSAGES = 3_000;
export const ITEM_MAX_CHARS = ITEM_MAX_MESSAGES * CHARS_PER_MESSAGE; // 420,000
export const ITEM_TOO_LONG_MESSAGE = 'This is longer than Tovira can read in one go. Your text is still here. Split it into two or more parts and add each one.';

export function messagesForChars(chars: number): number {
  return Math.max(ITEM_MIN_MESSAGES, Math.ceil(chars / CHARS_PER_MESSAGE));
}
export function itemOverCap(chars: number): boolean {
  return chars > ITEM_MAX_CHARS;
}

type Countable = Pick<NoteRecord, 'source' | 'messages'> & { rawText?: string | null };

/** The characters Tovira reads from an item that is not a chat: for an email thread or a call transcript, the
 *  emails or turns the screen did not hold, added up; for a note, its text (a voice note: its transcript). */
export function charsToRead(n: Countable): number {
  if (n.source === 'email' || n.source === 'call_transcript') {
    return (n.messages ?? []).filter((m) => !m.excluded).reduce((sum, m) => sum + m.body.trim().length, 0);
  }
  return (n.rawText ?? '').trim().length;
}

export function messagesToCharge(n: Countable): number {
  return n.source === 'whatsapp_export' ? messagesToRead(n.messages ?? []) : messagesForChars(charsToRead(n));
}

/** "This will use about 96 messages. You have 4,200 left." Shown before a read wherever the length is known. */
export function usesLine(messages: number, left: number): string {
  const n = (x: number) => x.toLocaleString('en-US');
  return `This will use about ${n(messages)} ${messages === 1 ? 'message' : 'messages'}. You have ${n(left)} left.`;
}

export interface ReadingEstimate { messages: number; pieces: number; minutes: number }

export function piecesFor(messages: number): number {
  return messages === 0 ? 0 : (planWindows(messages, WINDOW)?.length ?? 1);
}

export function minutesFor(pieces: number, mode: 'live' | 'batch'): number {
  if (pieces === 0) return 0;
  if (mode === 'batch') return Math.ceil(pieces / BATCH_PIECES_PER_ROUND) * BATCH_MINUTES_PER_ROUND;
  if (pieces === 1) return 1; // one call: about a minute
  return Math.max(1, Math.round(Math.ceil(pieces / LIVE_LANES) * LIVE_MINUTES_PER_ROUND));
}

export function readingEstimate(messages: ImportedMessage[], mode: 'live' | 'batch'): ReadingEstimate {
  const n = messagesToRead(messages);
  const pieces = piecesFor(n);
  return { messages: n, pieces, minutes: minutesFor(pieces, mode) };
}

const plural = (n: number, one: string, many: string) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;

/** "This chat has 1,240 messages to read. About 3 minutes." (or "These 3 chats have …" for a multi-file import). */
export function readingLine(e: { messages: number; minutes: number }, chats = 1): string {
  const head = chats > 1 ? `These ${chats} chats have` : 'This chat has';
  return `${head} ${plural(e.messages, 'message', 'messages')} to read. About ${plural(Math.max(1, e.minutes), 'minute', 'minutes')}.`;
}
