/**
 * [P105 · owner, Prompt 98] One-off, idempotent: correct existing clients to their real last-message date.
 *
 * "Going quiet" is read from one stored date, clients.last_touched_at. Until 23 Dec an imported chat, email thread or
 * call transcript stamped that date with the moment of the import, so a client whose last message was months old
 * looked freshly contacted. New imports are right [P101 D4, P104]; this corrects the clients stored before that.
 *
 * A client is corrected only when BOTH hold:
 *   a. the date on record is still an import stamp: the newest-stored note of the client is a chat, an email thread
 *      or a call, and the date lies between that note's stored moment minus 5 seconds and plus 120 seconds. Anything
 *      the rep did later (a typed note, a meeting, a "still in touch" tap) put the date later than that, and the
 *      client is left alone;
 *   b. the real last contact over all the client's notes (services/clients/contact-clock.ts, the one shared rule) is
 *      earlier than the date on record by more than 60 seconds.
 * Then the date becomes that last contact. Never a date after now, never a date moved forward. Nothing else is
 * touched: not the outcome ("looks lost" stays the rep's call), not the lead status. Nothing is sent: no alert, no
 * email, no push. The one write statement is the date itself.
 *
 * It prints COUNTS ONLY: no name, no id, no address, no message text.
 *   Dry run (default, READ ONLY, rolled back):  DATABASE_URL=… npx tsx apps/api/src/scripts/backfill-last-contact.ts [--only-user <uuid>]
 *   Apply (one transaction):                    DATABASE_URL=… npx tsx apps/api/src/scripts/backfill-last-contact.ts [--only-user <uuid>] --apply
 *   In prod:  scripts/ops/run-backfill.sh --script last-contact [--only-user <uuid>] [--apply]
 */
import { pathToFileURL } from 'node:url';
import { createPool } from '../db/pool.js';
import type { ImportedMessage } from '../ports/note-repository.js';
import { clientContactMs, quietBasis } from '../services/clients/contact-clock.js';
import { lastClientMessageMs } from '../services/import/chat-contact.js';
import { parseBackfillArgs } from './backfill-promise-dates.js';

export const CLIENTS_SQL = `
SELECT c.id, c.user_id, c.last_touched_at, c.created_at, u.created_at AS account_created_at
  FROM clients c
  JOIN users u ON u.id = c.user_id
 WHERE ($1::uuid IS NULL OR c.user_id = $1::uuid)
 ORDER BY c.user_id, c.created_at`;

export const NOTES_SQL = `
SELECT n.client_id, n.source, n.created_at, n.messages
  FROM notes n
 WHERE ($1::uuid IS NULL OR n.user_id = $1::uuid)
 ORDER BY n.created_at`;

/** The one write. The second condition holds "never forward" at the database too, whatever changed since the read. */
export const UPDATE_SQL = `UPDATE clients SET last_touched_at = to_timestamp($2 / 1000.0) WHERE id = $1 AND last_touched_at > to_timestamp($2 / 1000.0)`;

const DAY_MS = 86_400_000;
const IMPORT_SOURCES: ReadonlySet<string> = new Set(['whatsapp_export', 'email', 'call_transcript']);
/** The import stamped the date right when it stored the note: a little before (clock order inside one request) to two minutes after. */
const STAMP_BEFORE_MS = 5_000;
const STAMP_AFTER_MS = 120_000;
/** Under this the date is already right. */
const SAME_MS = 60_000;
const COLD_DAYS = 30;
const LOST_DAYS = 90;

export interface ClientRow { id: string; userId: string; lastTouchedAt: number; createdAt: number; accountCreatedAt: number | null }
export interface NoteRow { clientId: string; source: string; createdAt: number; messages: ImportedMessage[] | null }
export interface Correction { clientId: string; fromMs: number; toMs: number }
export interface LastContactCounts {
  accounts: number;
  clients: number;
  corrected: number;
  /** Of the corrected: quiet more than 30 days after it, and calm (they join the one summary; no alert). */
  quietCalm: number;
  /** Of the corrected: quiet more than 30 days and not calm (a normal alert on the next nightly scan). */
  quietNotCalm: number;
  /** Of the corrected: last contact 90 days or more before now. The correction does not mark them lost. */
  ninetyDays: number;
  /** Left alone: the rep did something after the import. */
  laterActivity: number;
  /** Left alone: the date is already right, or the client has no note. */
  alreadyRight: number;
  /** Left alone: the client has a chat, and no chat of theirs holds a dated client message. */
  noDatedChat: number;
}
export interface LastContactPlan { corrections: Correction[]; counts: LastContactCounts }
interface Queryable { query: (sql: string, params?: unknown[]) => Promise<{ rows: Array<Record<string, unknown>>; rowCount?: number | null }> }

export const parseLastContactArgs = parseBackfillArgs;

/** PURE: which clients to correct, to what, and the counts. Every client lands in exactly one group. */
export function planLastContact(clients: readonly ClientRow[], notes: readonly NoteRow[], nowMs: number): LastContactPlan {
  const byClient = new Map<string, NoteRow[]>();
  for (const n of notes) {
    const list = byClient.get(n.clientId);
    if (list) list.push(n); else byClient.set(n.clientId, [n]);
  }
  const counts: LastContactCounts = { accounts: new Set(clients.map((c) => c.userId)).size, clients: clients.length, corrected: 0, quietCalm: 0, quietNotCalm: 0, ninetyDays: 0, laterActivity: 0, alreadyRight: 0, noDatedChat: 0 };
  const corrections: Correction[] = [];

  for (const c of clients) {
    const own = byClient.get(c.id) ?? [];
    const contact = clientContactMs(own, nowMs);
    if (contact === null) { counts.alreadyRight += 1; continue; } // no note

    if (c.lastTouchedAt - contact <= SAME_MS) { // already right, or older than anything stored: never moved forward
      const chats = own.filter((n) => n.source === 'whatsapp_export');
      const noneDated = chats.length > 0 && chats.every((n) => lastClientMessageMs(n.messages ?? [], nowMs) === null);
      if (noneDated) counts.noDatedChat += 1; else counts.alreadyRight += 1;
      continue;
    }

    const newest = own.reduce((a, b) => (b.createdAt > a.createdAt ? b : a));
    const importStamp = IMPORT_SOURCES.has(newest.source)
      && c.lastTouchedAt >= newest.createdAt - STAMP_BEFORE_MS && c.lastTouchedAt <= newest.createdAt + STAMP_AFTER_MS;
    if (!importStamp) { counts.laterActivity += 1; continue; }

    const toMs = Math.min(contact, nowMs);
    corrections.push({ clientId: c.id, fromMs: c.lastTouchedAt, toMs });
    counts.corrected += 1;
    const quiet = nowMs - toMs;
    if (quiet > COLD_DAYS * DAY_MS) {
      if (quietBasis(toMs, newest.createdAt, c.accountCreatedAt, COLD_DAYS).calm) counts.quietCalm += 1; else counts.quietNotCalm += 1;
    }
    if (quiet >= LOST_DAYS * DAY_MS) counts.ninetyDays += 1;
  }
  return { corrections, counts };
}

/** Counts only. */
export function formatLastContact(c: LastContactCounts, applied: boolean): string[] {
  return [
    applied ? 'APPLIED: dates written in one transaction, nothing sent.' : 'DRY RUN: nothing written, nothing sent.',
    `Accounts checked: ${c.accounts}. Clients checked: ${c.clients}.`,
    `Clients ${applied ? 'corrected' : 'that would be corrected'} to their real last-message date: ${c.corrected}`,
    `  of those, quiet for more than ${COLD_DAYS} days after the correction and in the one calm summary (no going-cold alert): ${c.quietCalm}`,
    `  of those, quiet for more than ${COLD_DAYS} days and not calm (a normal going-cold alert on the next nightly scan): ${c.quietNotCalm}`,
    `  of those, last contact ${LOST_DAYS} days or more ago (the correction does not mark them "looks lost"; only the rep can): ${c.ninetyDays}`,
    `Clients left alone because something happened after the import: ${c.laterActivity}`,
    `Clients left alone because the date is already right (under 60 seconds apart) or there is no note: ${c.alreadyRight}`,
    `Clients with no dated client message in any chat (kept as they are): ${c.noDatedChat}`,
    ...(applied ? [] : ['Re-run with --apply to write these dates.']),
  ];
}

const ms = (v: unknown): number => new Date(v as Date | string).getTime();
const messagesOf = (v: unknown): ImportedMessage[] | null => {
  const parsed: unknown = typeof v === 'string' ? JSON.parse(v) : v;
  return Array.isArray(parsed) ? (parsed as ImportedMessage[]) : null;
};

export async function runLastContactBackfill(db: Queryable, opts: { apply: boolean; onlyUser: string | null }, nowMs: number = Date.now()): Promise<LastContactPlan> {
  await db.query(opts.apply ? 'BEGIN' : 'BEGIN TRANSACTION READ ONLY');
  try {
    const clients = (await db.query(CLIENTS_SQL, [opts.onlyUser])).rows.map((r): ClientRow => ({
      id: String(r.id), userId: String(r.user_id), lastTouchedAt: ms(r.last_touched_at), createdAt: ms(r.created_at),
      accountCreatedAt: r.account_created_at == null ? null : ms(r.account_created_at),
    }));
    const notes = (await db.query(NOTES_SQL, [opts.onlyUser])).rows.map((r): NoteRow => ({
      clientId: String(r.client_id), source: String(r.source), createdAt: ms(r.created_at), messages: messagesOf(r.messages),
    }));
    const plan = planLastContact(clients, notes, nowMs);
    if (!opts.apply) { await db.query('ROLLBACK'); return plan; }
    for (const x of plan.corrections) await db.query(UPDATE_SQL, [x.clientId, x.toMs]);
    await db.query('COMMIT');
    return plan;
  } catch (e) {
    await db.query('ROLLBACK').catch(() => undefined);
    throw e;
  }
}

async function main(): Promise<void> {
  const opts = parseLastContactArgs(process.argv.slice(2));
  const url = process.env.DATABASE_URL;
  if (!url) { console.error('DATABASE_URL is required.'); process.exit(1); }
  const pool = createPool(url);
  try {
    const client = await pool.connect(); // one connection, so the transaction holds
    try {
      const { counts } = await runLastContactBackfill(client, opts);
      for (const line of formatLastContact(counts, opts.apply)) console.log(`[last-contact] ${line}`);
    } finally {
      client.release();
    }
  } finally {
    await pool.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => { console.error('[last-contact] failed:', e instanceof Error ? e.message : e); process.exit(1); });
}
