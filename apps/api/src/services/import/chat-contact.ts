import type { ClientRecord, ClientRepository } from '../../ports/client-repository.js';
import type { ImportedMessage } from '../../ports/note-repository.js';
import { zonedWallClockToInstant } from '../time/zone.js';

/**
 * [P104 · owner, 23 Dec] "Going quiet, for chats: use the date of the client's last message in the chat, not the
 * import day."
 *
 * "Going quiet" is read everywhere from one stored date, clients.last_touched_at. Until now every chat (an export,
 * several exports at once, the Connect WhatsApp feed) set that date to the moment Tovira stored it. A chat now sets
 * it from the CLIENT's own last message.
 *
 * What counts: a message the client sent (role 'client'), not held by the sensitive screen, with a date that reads.
 * The rep's messages, a speaker Tovira could not identify and a held message are never used. Nothing is guessed:
 * with no such message there is no date, and the caller keeps what it did before (the moment of the import).
 *
 * A message's time is a wall clock with no zone. For an export it is read as UTC, the same way an email's or a
 * call's is (sources/source-import.ts, lastDateMs): the zone of the phone that made the export is not recorded.
 * For the Connect WhatsApp feed Tovira wrote that wall clock itself, in the rep's time zone, so the caller passes
 * the zone and the time is exact. A date after now is brought back to now: never a date in the future.
 */
function sentMs(sentAt: string | null, timeZone?: string): number | null {
  if (!sentAt) return null;
  const m = /^(\d{4}-\d{2}-\d{2})(?:T(\d{2}:\d{2})(:\d{2})?)?$/.exec(sentAt);
  if (!m) return null;
  const wall = `${m[1]}T${m[2] ?? '00:00'}${m[3] ?? ':00'}`;
  let ms: number;
  try { ms = timeZone ? zonedWallClockToInstant(wall, timeZone).getTime() : Date.parse(`${wall}Z`); } catch { return null; }
  return Number.isFinite(ms) ? ms : null;
}

/** The time of the client's last message in these messages, never after `nowMs`; null when there is none to use. */
export function lastClientMessageMs(messages: readonly ImportedMessage[], nowMs: number, timeZone?: string): number | null {
  let last: number | null = null;
  for (const m of messages) {
    if (m.role !== 'client' || m.excluded) continue;
    const ms = sentMs(m.sentAt, timeZone);
    if (ms !== null && (last === null || ms > last)) last = ms;
  }
  return last === null ? null : Math.min(last, nowMs);
}

/**
 * The going-quiet date a client should have after this chat is stored, or null when the chat gives no date.
 *   - Nothing has happened on the client since it was made (it was made for this chat, or never used): the date of
 *     the client's last message, even though that is before the client existed in Tovira.
 *   - Otherwise the later of that message and the date already on record: an old chat never hides later contact
 *     (a voice note, a meeting, an email), and a newer message moves a quiet client forward to the message, not to today.
 */
export function chatContactClock(client: Pick<ClientRecord, 'createdAt' | 'lastTouchedAt'>, messages: readonly ImportedMessage[], nowMs: number, timeZone?: string): number | null {
  const last = lastClientMessageMs(messages, nowMs, timeZone);
  if (last === null) return null;
  if (client.lastTouchedAt === client.createdAt) return last;
  return Math.min(Math.max(last, client.lastTouchedAt), nowMs);
}

/** Store a chat's effect on going quiet. With no usable client message: what was done before (the moment of the
 *  import). Returns the date it stored, or null when it fell back to the moment of the import. */
export async function recordChatContact(
  clients: Pick<ClientRepository, 'touch' | 'setLastTouched'>,
  userId: string,
  client: Pick<ClientRecord, 'id' | 'createdAt' | 'lastTouchedAt'>,
  messages: readonly ImportedMessage[],
  nowMs: number,
  /** Only when Tovira wrote the messages' wall clock itself in this zone (the feed). An export has no zone. */
  timeZone?: string,
): Promise<number | null> {
  const at = chatContactClock(client, messages, nowMs, timeZone);
  if (at === null) await clients.touch(userId, client.id);
  else await clients.setLastTouched(userId, client.id, at);
  return at;
}
