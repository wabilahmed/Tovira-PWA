import type { ImportedMessage } from '../../ports/note-repository.js';
import { lastClientMessageMs } from '../import/chat-contact.js';
import { lastDateMs } from '../sources/source-import.js';

/**
 * [P105 · owner, Prompt 98] One reading of "when was this client last in contact", from what is stored, for every
 * place that works the date out again (a moved note, an undone import, the correction of existing clients).
 *
 *   - a chat: the client's own last message [P104]; with none that reads, the moment the chat was stored;
 *   - an email thread: the client's own last email, as chats do [P106 · owner, Prompt 99]; with none, the moment it
 *     was stored;
 *   - a call: the call's date, its last dated turn [P101 D4]; with none, the moment it was stored;
 *   - a typed note, a voice note, a pasted message, a picture: the moment the rep added it.
 * Never a message date after `nowMs`. Nothing is guessed: a message with no date that reads is not used.
 */
export interface ContactNote { source: string; createdAt: number; messages?: readonly ImportedMessage[] | null }

const DAY_MS = 86_400_000;
export const CALM_FIRST_DAYS = 7;
/** A date this much older than the stored moment was read from messages, not stamped when the item was stored. */
export const IMPORT_GAP_MS = 60_000;

export function noteContactMs(note: ContactNote, nowMs: number): number {
  const messages = (note.messages ?? []) as ImportedMessage[];
  let at: number | null = null;
  if (note.source === 'whatsapp_export') at = lastClientMessageMs(messages, nowMs);
  else if (note.source === 'email') at = lastClientMessageMs(messages, nowMs); // [P106 · owner] as chats do
  else if (note.source === 'call_transcript') at = lastDateMs(messages);
  // a message's date is never taken past now; the moment the note itself was stored is a fact and is kept as it is
  return at !== null ? Math.min(at, nowMs) : note.createdAt;
}

/** The client's last contact over all its notes; null with no note (the caller keeps the client's own first day). */
export function clientContactMs(notes: readonly ContactNote[], nowMs: number): number | null {
  let last: number | null = null;
  for (const n of notes) { const at = noteContactMs(n, nowMs); if (last === null || at > last) last = at; }
  return last;
}

/**
 * Where a client's last-contact date comes from, read from two stored facts: the date itself and the moment the
 * newest item of the client was stored.
 *   fromImport     the date is more than a minute older than that moment: it was read from the messages of something added later (an old
 *                  chat, an email thread, a call), not from the rep doing something on that day.
 *   observedSince  since when Tovira itself has watched the silence: the moment that item was stored. The nightly
 *                  "looks lost" rule counts from here, so adding an old chat never marks a deal lost.
 *   calm           [owner] no going-cold alert for it: the item was added in the rep's first 7 days, or its last message
 *                  was already more than `coldDays` old when it was added. Any later activity moves the date past the
 *                  stored moment, and the normal alerts start again.
 */
export interface QuietBasis { fromImport: boolean; observedSinceMs: number; calm: boolean }
export function quietBasis(lastTouchedAt: number, latestStoredMs: number | null, accountCreatedMs: number | null, coldDays: number): QuietBasis {
  const fromImport = latestStoredMs !== null && latestStoredMs - lastTouchedAt > IMPORT_GAP_MS;
  if (!fromImport) return { fromImport: false, observedSinceMs: lastTouchedAt, calm: false };
  const firstDays = accountCreatedMs !== null && latestStoredMs - accountCreatedMs < CALM_FIRST_DAYS * DAY_MS;
  const oldWhenAdded = latestStoredMs - lastTouchedAt > coldDays * DAY_MS;
  return { fromImport: true, observedSinceMs: latestStoredMs, calm: firstDays || oldWhenAdded };
}
