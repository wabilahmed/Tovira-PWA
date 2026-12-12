import type { ImportedMessage } from '../../ports/note-repository.js';
import type { WaFeedMessage } from '../../ports/wa-connect.js';
import { redactMessages } from '../redaction/redact.js';
import { screenPrecise } from '../screening/precise-screen.js';
import { messagesToRead } from '../import/reading-estimate.js';

/**
 * [P100 · owner, Prompt 94] A connected chat's messages become the SAME thing an imported chat is: speaker-attributed
 * messages, Tier-1 redacted and passed through the precise sensitive screen BEFORE anything is stored as a note or sent
 * to a model, exactly as an import does. Briefs, promises, going quiet and Find then treat it like any imported chat.
 */

/** A message that came through the connection carries this mark, so an export of the same chat can be matched to it. */
export type FeedImportedMessage = ImportedMessage & { feed?: true };

/** 'YYYY-MM-DDTHH:MM:SS' on the rep's clock: the form the export parser writes. */
export function wallClock(ms: number, timeZone: string): string {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}`;
}

/** Feed rows → screened messages, oldest first. `texts` carries a voice note's transcript by message id. */
export function toImported(rows: WaFeedMessage[], who: { clientName: string; repName: string; timeZone: string }, texts: Map<string, string> = new Map()): FeedImportedMessage[] {
  const ordered = [...rows].sort((a, b) => a.sentAtMs - b.sentAtMs || a.messageId.localeCompare(b.messageId));
  const raw = ordered.map((r) => {
    const transcript = texts.get(r.messageId);
    return {
      sentAt: wallClock(r.sentAtMs, who.timeZone),
      sender: r.fromRep ? who.repName : who.clientName,
      body: transcript ?? r.body ?? '',
      media: r.kind !== 'text' && !transcript,
      role: (r.fromRep ? 'rep' : 'client') as ImportedMessage['role'],
      feed: true as const,
    };
  }).filter((m) => m.body.trim() !== '');
  return redactMessages(raw).messages.map((m) => {
    const flags = screenPrecise(m.body);
    return { ...m, ...(flags.length > 0 ? { sensitive: flags, excluded: true } : {}) };
  });
}

const squash = (s: string): string => s.replace(/\s+/g, ' ').trim();
const asMs = (sentAt: string | null): number | null => { if (!sentAt) return null; const t = Date.parse(`${sentAt}Z`); return Number.isFinite(t) ? t : null; };
const MINUTE = 60_000;

/**
 * The same message seen twice: once in an export and once through the connection. An export has the phone's clock
 * (sometimes no seconds) and the names in the rep's address book; the connection has the exact moment and Tovira's
 * names. So two messages are the same when the words match, the speaker does not disagree, and the times agree to the
 * minute, allowing for the phone having been on another time zone (a whole number of quarter hours, up to 14 hours).
 * Attachments compare by time and speaker only (one side may hold a transcript, the other a placeholder).
 */
function sameMessage(a: FeedImportedMessage, b: FeedImportedMessage): boolean {
  const ta = asMs(a.sentAt); const tb = asMs(b.sentAt);
  if (ta === null || tb === null) return false;
  if (a.role !== 'unknown' && b.role !== 'unknown' && a.role !== b.role) return false;
  if (!(a.media || b.media) && squash(a.body) !== squash(b.body)) return false;
  const diff = Math.abs(Math.floor(ta / MINUTE) - Math.floor(tb / MINUTE));
  if (diff > 14 * 60) return false;
  const off = diff % 15;
  return off <= 1 || off >= 14;
}

/** `incoming` without the messages `existing` already holds. Each existing message accounts for one incoming message.
 *  Used both ways: connection messages against what the client's notes hold, and an export against connection messages. */
export function withoutAlreadyHeld<M extends FeedImportedMessage>(existing: FeedImportedMessage[], incoming: M[]): M[] {
  const byBody = new Map<string, FeedImportedMessage[]>();
  const media: FeedImportedMessage[] = [];
  for (const e of existing) {
    if (e.media) media.push(e);
    const k = squash(e.body); const l = byBody.get(k); if (l) l.push(e); else byBody.set(k, [e]);
  }
  const used = new Set<FeedImportedMessage>();
  const out: M[] = [];
  for (const m of incoming) {
    const pool = m.media ? existing : [...(byBody.get(squash(m.body)) ?? []), ...media];
    const hit = pool.find((e) => !used.has(e) && sameMessage(e, m));
    if (hit) { used.add(hit); continue; }
    out.push(m);
  }
  return out;
}

/** The existing per-chat limit stays: when a chat has more to read than the limit, the newest messages are kept. */
export function newestWithin<M extends ImportedMessage>(messages: M[], limit: number | null): { kept: M[]; cut: number } {
  if (limit === null || messagesToRead(messages) <= limit) return { kept: messages, cut: 0 };
  let lo = 0; let hi = messages.length; // the smallest start index whose tail fits
  while (lo < hi) { const mid = (lo + hi) >> 1; if (messagesToRead(messages.slice(mid)) <= limit) hi = mid; else lo = mid + 1; }
  return { kept: messages.slice(lo), cut: lo };
}

/** An export arriving for a client whose chat also came through the connection: drop the messages the connection
 *  already brought. With no connection messages on the client this returns `incoming` untouched (imports as before). */
export function withoutFeedCopies<M extends ImportedMessage>(existing: ImportedMessage[], incoming: M[]): M[] {
  const fromFeed = existing.filter((m) => (m as FeedImportedMessage).feed === true);
  return fromFeed.length === 0 ? incoming : withoutAlreadyHeld(fromFeed, incoming);
}
