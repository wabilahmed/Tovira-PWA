import type { ImportedMessage } from '../../ports/note-repository.js';
import type { ParsedEmailThread, ParsedPerson, ParsedTranscript } from './types.js';
import { isGenericSpeaker } from './transcript-parse.js';

/**
 * [P101 · owner, Prompt 96, 22 Dec] An email thread and a call transcript become the same stored thread a chat is: one
 * message per email, one per speaker turn, each with its own sender and time. So the screen, redaction, the erasure
 * restriction, receipts, briefs, promises and Find all work on them unchanged.
 *
 * Rules that cannot be broken (owner):
 *  - Never guess who is the client or who is the rep. The rep is recognised only by their own sign-in address in an
 *    email thread; otherwise they are asked. The client is always the rep's answer.
 *  - Never guess a date. An email with no date, or a call with no date in the file, is not stored until the rep says
 *    when it happened.
 *  - A person is who their address says they are: two people with the same name and different addresses stay two.
 */

/** A stable key for a person in a thread: the address when there is one, else the name. */
export function personKey(p: ParsedPerson): string {
  return p.email ? `e:${p.email.toLowerCase()}` : `n:${(p.name ?? '').trim().toLowerCase().replace(/\s+/g, ' ')}`;
}

export interface EmailParticipant {
  key: string;
  name: string | null;
  email: string | null;
  /** How many emails in the thread this person wrote. */
  wrote: number;
  /** True when they wrote nothing and were only copied in (cc): recorded as a person, never as the client. */
  copiedOnly: boolean;
  /** True only when their address is the rep's own sign-in address. */
  isYou: boolean;
}

export function emailParticipants(thread: ParsedEmailThread, repEmail: string | null): EmailParticipant[] {
  const you = repEmail?.trim().toLowerCase() || null;
  const byKey = new Map<string, EmailParticipant & { inTo: boolean }>();
  const see = (p: ParsedPerson, how: 'from' | 'to' | 'cc'): void => {
    if (!p.email && !p.name?.trim()) return;
    const key = personKey(p);
    const cur = byKey.get(key) ?? { key, name: p.name?.trim() || null, email: p.email?.toLowerCase() ?? null, wrote: 0, copiedOnly: false, isYou: !!you && p.email?.toLowerCase() === you, inTo: false };
    if (!cur.name && p.name?.trim()) cur.name = p.name.trim();
    if (how === 'from') cur.wrote += 1;
    if (how === 'to') cur.inTo = true;
    byKey.set(key, cur);
  };
  // writers first (in thread order), then the people written to, then the people copied in
  for (const e of thread.emails) see(e.from, 'from');
  for (const e of thread.emails) for (const p of e.to) see(p, 'to');
  for (const e of thread.emails) for (const p of e.cc) see(p, 'cc');
  return [...byKey.values()].map(({ inTo, ...p }) => ({ ...p, copiedOnly: p.wrote === 0 && !inTo }));
}

export type SourceQuestion =
  | { kind: 'client' }
  | { kind: 'rep' }
  | { kind: 'date'; emailIndex?: number }
  | { kind: 'speakers'; labels: string[] };

/** What the rep must answer before an email thread is stored, in the order it is asked. */
export function emailQuestions(thread: ParsedEmailThread, repEmail: string | null): SourceQuestion[] {
  const q: SourceQuestion[] = [{ kind: 'client' }];
  if (!emailParticipants(thread, repEmail).some((p) => p.isYou)) q.push({ kind: 'rep' });
  thread.emails.forEach((e, i) => { if (!e.sentAt) q.push({ kind: 'date', emailIndex: i }); });
  return q;
}

const DATE = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2}))?)?$/;
/** A date the rep gave, 'YYYY-MM-DD' or 'YYYY-MM-DDTHH:MM[:SS]', as a stored time; null when it is not a real date. */
export function repDate(raw: string | null | undefined): string | null {
  const m = DATE.exec((raw ?? '').trim());
  if (!m) return null;
  const [y, mo, d, h, mi] = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4] ?? 0), Number(m[5] ?? 0)];
  const t = new Date(Date.UTC(y, mo - 1, d, h, mi));
  if (t.getUTCFullYear() !== y || t.getUTCMonth() !== mo - 1 || t.getUTCDate() !== d || h > 23 || mi > 59) return null;
  return `${m[1]}-${m[2]}-${m[3]}T${m[4] ?? '00'}:${m[5] ?? '00'}${m[6] ? `:${m[6]}` : ''}`;
}

export interface EmailAnswers {
  clientKey: string;
  repKey: string;
  /** The rep's date for each email that carries none, by its index in the thread. */
  dates: Record<number, string>;
}

export type MessagesResult =
  | { ok: true; messages: ImportedMessage[]; copiedIn: ParsedPerson[] }
  | { ok: false; reason: 'client_needed' | 'rep_needed' | 'date_needed' | 'speakers_needed'; emailIndex?: number };

export function emailMessages(thread: ParsedEmailThread, a: EmailAnswers): MessagesResult {
  const people = emailParticipants(thread, null);
  const keys = new Set(people.map((p) => p.key));
  if (!keys.has(a.clientKey)) return { ok: false, reason: 'client_needed' };
  if (!keys.has(a.repKey) || a.repKey === a.clientKey) return { ok: false, reason: 'rep_needed' };
  // the same display name on two addresses: show the address too, so the two are never read as one person
  const nameCount = new Map<string, number>();
  for (const p of people) if (p.name) nameCount.set(p.name.toLowerCase(), (nameCount.get(p.name.toLowerCase()) ?? 0) + 1);
  const label = (p: ParsedPerson): string => {
    const name = p.name?.trim();
    if (!name) return p.email ?? 'Unknown sender';
    return (nameCount.get(name.toLowerCase()) ?? 0) > 1 && p.email ? `${name} <${p.email.toLowerCase()}>` : name;
  };
  const messages: ImportedMessage[] = [];
  for (let i = 0; i < thread.emails.length; i++) {
    const e = thread.emails[i]!;
    const sentAt = e.sentAt ?? repDate(a.dates[i]);
    if (!sentAt) return { ok: false, reason: 'date_needed', emailIndex: i };
    const key = personKey(e.from);
    messages.push({ sentAt, sender: label(e.from), body: e.body, media: false, role: key === a.clientKey ? 'client' : key === a.repKey ? 'rep' : 'unknown', ...(e.from.email ? { senderEmail: e.from.email.toLowerCase() } : {}) });
  }
  const copiedIn = people.filter((p) => p.copiedOnly).map((p) => ({ name: p.name, email: p.email }));
  // the names of people only copied in travel with the thread, so they are recorded as people when it is read
  const names = copiedIn.map((p) => p.name?.trim() ?? '').filter(Boolean);
  if (names.length > 0 && messages[0]) messages[0] = { ...messages[0], copiedIn: names };
  return { ok: true, messages, copiedIn };
}

/** What the rep must answer before a call transcript is stored, in the order it is asked. */
export function transcriptQuestions(t: ParsedTranscript): SourceQuestion[] {
  const q: SourceQuestion[] = [];
  const unnamed = t.speakers.filter(isGenericSpeaker);
  if (unnamed.length > 0) q.push({ kind: 'speakers', labels: unnamed });
  q.push({ kind: 'client' }, { kind: 'rep' });
  if (!t.callDate) q.push({ kind: 'date' });
  return q;
}

export interface TranscriptAnswers {
  /** The rep's name for each speaker the file only numbers ("Speaker 1"). */
  speakerNames: Record<string, string>;
  /** The speaker label (as in the file) who is the client, and the one who is the rep. */
  clientSpeaker: string;
  repSpeaker: string;
  /** The rep's answer when the file gives no date ('YYYY-MM-DD'). The file's own date wins when it has one. */
  callDate: string | null;
  callStartTime: string | null;
}

const two = (n: number): string => String(n).padStart(2, '0');

export function transcriptMessages(t: ParsedTranscript, a: TranscriptAnswers): MessagesResult {
  const nameOf = new Map<string, string>();
  for (const label of t.speakers) {
    if (!isGenericSpeaker(label)) { nameOf.set(label, label); continue; }
    const given = (a.speakerNames[label] ?? '').trim().replace(/\s+/g, ' ');
    if (!given || isGenericSpeaker(given)) return { ok: false, reason: 'speakers_needed' };
    nameOf.set(label, given);
  }
  if (!nameOf.has(a.clientSpeaker)) return { ok: false, reason: 'client_needed' };
  if (!nameOf.has(a.repSpeaker) || a.repSpeaker === a.clientSpeaker) return { ok: false, reason: 'rep_needed' };
  const day = (t.callDate ?? repDate(a.callDate)?.slice(0, 10)) || null;
  if (!day || !repDate(day)) return { ok: false, reason: 'date_needed' };
  const startRaw = t.callStartTime ?? a.callStartTime;
  const sm = /^(\d{1,2}):(\d{2})$/.exec(startRaw ?? '');
  const startSeconds = sm && Number(sm[1]) < 24 && Number(sm[2]) < 60 ? Number(sm[1]) * 3600 + Number(sm[2]) * 60 : 0;
  const at = (turn: ParsedTranscript['turns'][number]): string => {
    if (turn.offsetSeconds === null) {
      const c = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(turn.clockTime ?? '');
      return c ? `${day}T${two(Number(c[1]))}:${c[2]}${c[3] ? `:${c[3]}` : ''}` : `${day}T${two(Math.floor(startSeconds / 3600))}:${two(Math.floor((startSeconds % 3600) / 60))}`;
    }
    const s = Math.min(startSeconds + Math.max(0, Math.floor(turn.offsetSeconds)), 86_399); // a call stays on its own day
    return `${day}T${two(Math.floor(s / 3600))}:${two(Math.floor((s % 3600) / 60))}:${two(s % 60)}`;
  };
  const messages: ImportedMessage[] = t.turns.map((turn) => ({
    sentAt: at(turn),
    sender: nameOf.get(turn.speaker) ?? turn.speaker,
    body: turn.text,
    media: false,
    role: turn.speaker === a.clientSpeaker ? 'client' : turn.speaker === a.repSpeaker ? 'rep' : 'unknown',
  }));
  return { ok: true, messages, copiedIn: [] };
}

/** The time of the last dated message, for "going quiet" (the real date of the email or call, never the upload). */
export function lastDateMs(messages: ImportedMessage[]): number | null {
  let last: number | null = null;
  for (const m of messages) {
    if (!m.sentAt) continue;
    const ms = Date.parse(`${m.sentAt.length === 16 ? `${m.sentAt}:00` : m.sentAt}Z`);
    if (Number.isFinite(ms) && (last === null || ms > last)) last = ms;
  }
  return last;
}
