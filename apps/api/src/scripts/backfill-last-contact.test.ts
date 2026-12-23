import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  planLastContact, formatLastContact, runLastContactBackfill, parseLastContactArgs,
  CLIENTS_SQL, NOTES_SQL, UPDATE_SQL, type ClientRow, type NoteRow,
} from './backfill-last-contact.js';

/**
 * [P105 · owner, Prompt 98] "Going-quiet backfill: write the script that corrects existing clients to their real
 * last-message date, with a dry run that prints counts only and sends nothing."
 *
 * Until 23 Dec an imported chat, email thread or call stamped clients.last_touched_at with the moment of the import.
 * The script moves that date back to the real last message, only where the import stamp is still the date on record.
 * Invented data only.
 */
const DAY = 86_400_000;
const NOW = Date.parse('2026-12-23T12:00:00Z');
const USER_A = '11111111-1111-4111-8111-111111111111';
const USER_B = '22222222-2222-4222-8222-222222222222';
const SECRET_BODY = 'Zebra lantern quote for the harbour unit';
const SECRET_NAME = 'Orla Quillfeather';

const wall = (ms: number): string => new Date(ms).toISOString().slice(0, 16);
const msg = (role: 'client' | 'rep' | 'unknown', atMs: number | null, o: Record<string, unknown> = {}) => ({ sentAt: atMs === null ? null : wall(atMs), sender: role === 'client' ? SECRET_NAME : 'Rep', body: SECRET_BODY, media: false, role, ...o });
const client = (id: string, lastTouchedAt: number, o: Partial<ClientRow> = {}): ClientRow => ({ id, userId: USER_A, lastTouchedAt, createdAt: lastTouchedAt, accountCreatedAt: NOW - 300 * DAY, ...o });
const note = (clientId: string, source: string, createdAt: number, messages: unknown[] | null = null): NoteRow => ({ clientId, source, createdAt, messages: messages as NoteRow['messages'] });

/** A chat stored `storedDaysAgo` days ago whose client last wrote `messageDaysAgo` days ago; the import stamped the date. */
const importedChat = (id: string, storedDaysAgo: number, messageDaysAgo: number, o: Partial<ClientRow> = {}): { c: ClientRow; n: NoteRow } => {
  const stored = NOW - storedDaysAgo * DAY;
  return { c: client(id, stored + 400, o), n: note(id, 'whatsapp_export', stored, [msg('client', NOW - messageDaysAgo * DAY)]) };
};

describe('[P105] going-quiet backfill: the rule', () => {
  it('a chat imported 10 days ago whose client last wrote 200 days ago is corrected to that message', () => {
    const { c, n } = importedChat('c1', 10, 200);
    const plan = planLastContact([c], [n], NOW);
    expect(plan.corrections).toEqual([{ clientId: 'c1', fromMs: c.lastTouchedAt, toMs: Date.parse(`${wall(NOW - 200 * DAY)}:00Z`) }]);
    expect(plan.counts.corrected).toBe(1);
  });

  it('NEGATIVE: the rep\'s own later message in the chat is not used, nor a held message, nor an unknown speaker', () => {
    const stored = NOW - 10 * DAY;
    const n = note('c1', 'whatsapp_export', stored, [
      msg('client', NOW - 200 * DAY), msg('rep', NOW - 40 * DAY), msg('unknown', NOW - 30 * DAY), msg('client', NOW - 20 * DAY, { excluded: true }),
    ]);
    const plan = planLastContact([client('c1', stored)], [n], NOW);
    expect(plan.corrections[0]!.toMs).toBe(Date.parse(`${wall(NOW - 200 * DAY)}:00Z`));
  });

  it('NEGATIVE: a client with a typed note stored after the import is left alone', () => {
    const { c, n } = importedChat('c1', 10, 200);
    const typedAt = NOW - 3 * DAY;
    const plan = planLastContact([{ ...c, lastTouchedAt: typedAt }], [n, note('c1', 'text', typedAt)], NOW);
    expect(plan.corrections).toEqual([]);
    expect(plan.counts.alreadyRight).toBe(1);
  });

  it('NEGATIVE: a "still in touch" tap after the import (the date is later than the import stamp) is left alone', () => {
    const { c, n } = importedChat('c1', 10, 200);
    const plan = planLastContact([{ ...c, lastTouchedAt: NOW - 2 * DAY }], [n], NOW);
    expect(plan.corrections).toEqual([]);
    expect(plan.counts.laterActivity).toBe(1);
  });

  it('NEGATIVE: the stamp window is created_at minus 5 seconds to plus 120 seconds, no wider', () => {
    const { c, n } = importedChat('c1', 10, 200);
    const stored = n.createdAt;
    const at = (lastTouchedAt: number): number => planLastContact([{ ...c, lastTouchedAt }], [n], NOW).corrections.length;
    expect(at(stored - 5_000)).toBe(1);
    expect(at(stored + 120_000)).toBe(1);
    expect(at(stored - 5_001)).toBe(0);
    expect(at(stored + 120_001)).toBe(0);
  });

  it('NEGATIVE: a client whose date is already the message date is left alone (under 60 seconds apart)', () => {
    const stored = NOW - 10 * DAY;
    const last = Date.parse(`${wall(NOW - 200 * DAY)}:00Z`);
    const n = note('c1', 'whatsapp_export', stored, [msg('client', last)]);
    for (const lastTouchedAt of [last, last + 59_000]) {
      const plan = planLastContact([client('c1', lastTouchedAt)], [n], NOW);
      expect(plan.corrections).toEqual([]);
      expect(plan.counts.alreadyRight).toBe(1);
    }
  });

  it('NEGATIVE: a date is never moved forward', () => {
    const stored = NOW - 10 * DAY;
    // The date on record is older than anything stored: nothing here may move it later.
    const plan = planLastContact([client('c1', NOW - 250 * DAY)], [note('c1', 'whatsapp_export', stored, [msg('client', NOW - 200 * DAY)])], NOW);
    expect(plan.corrections).toEqual([]);
  });

  // [P106 · owner, Prompt 99, 23 Dec] "Going quiet for emails: count from the client's last message, as chats do, not
  // the last message from anyone. Calls keep the call date." Pin moved: the email was the rep's later one (120 days).
  it('an email thread uses the client\'s own last email; a call keeps its last dated turn, whoever spoke', () => {
    const stored = NOW - 10 * DAY;
    const email = note('c1', 'email', stored, [msg('client', NOW - 150 * DAY), msg('rep', NOW - 120 * DAY), msg('rep', null)]);
    const call = note('c2', 'call_transcript', stored, [msg('unknown', NOW - 95 * DAY)]);
    const plan = planLastContact([client('c1', stored), client('c2', stored + 2_000)], [email, call], NOW);
    expect(plan.corrections.map((x) => [x.clientId, x.toMs])).toEqual([
      ['c1', Date.parse(`${wall(NOW - 150 * DAY)}:00Z`)],
      ['c2', Date.parse(`${wall(NOW - 95 * DAY)}:00Z`)],
    ]);
  });

  it('NEGATIVE: a chat with no dated client message is kept as it is, and counted', () => {
    const stored = NOW - 10 * DAY;
    const n = note('c1', 'whatsapp_export', stored, [msg('client', null), msg('rep', NOW - 200 * DAY)]);
    const plan = planLastContact([client('c1', stored + 300)], [n], NOW);
    expect(plan.corrections).toEqual([]);
    expect(plan.counts.noDatedChat).toBe(1);
    expect(plan.counts.alreadyRight).toBe(0);
  });

  it('NEGATIVE: a future-dated message never produces a future date (and so nothing to correct)', () => {
    const stored = NOW - 10 * DAY;
    const n = note('c1', 'whatsapp_export', stored, [msg('client', NOW - 200 * DAY), msg('client', NOW + 30 * DAY)]);
    const plan = planLastContact([client('c1', stored)], [n], NOW);
    expect(plan.corrections).toEqual([]);
    for (const x of planLastContact([client('c1', NOW)], [note('c1', 'email', NOW - 1_000, [msg('client', NOW + 5 * DAY)])], NOW).corrections) expect(x.toMs).toBeLessThanOrEqual(NOW);
  });

  it('the latest of several notes wins: an old chat never hides a later email', () => {
    const stored = NOW - 10 * DAY;
    const notes = [note('c1', 'email', NOW - 60 * DAY, [msg('client', NOW - 70 * DAY)]), note('c1', 'whatsapp_export', stored, [msg('client', NOW - 200 * DAY)])];
    const plan = planLastContact([client('c1', stored)], notes, NOW);
    // The email was stored 60 days ago, but its last dated message is 70 days old: that is the real last contact.
    expect(plan.corrections[0]!.toMs).toBe(Date.parse(`${wall(NOW - 70 * DAY)}:00Z`));
  });

  it('a client with no note is left alone', () => {
    const plan = planLastContact([client('c1', NOW - 5 * DAY)], [], NOW);
    expect(plan.corrections).toEqual([]);
    expect(plan.counts.alreadyRight).toBe(1);
  });

  it('the counts: calm, not calm, 90 days, and every client lands in exactly one group', () => {
    const calmOld = importedChat('calm-old', 10, 200); // more than 30 days old when added: calm, and 90 days or more
    const calmFirstWeek = importedChat('calm-first', 20, 35, { accountCreatedAt: NOW - 22 * DAY }); // added in the first 7 days
    const notCalm = importedChat('not-calm', 20, 35); // 15 days old when added, 35 days quiet now, an old account
    const recent = importedChat('recent', 3, 12); // corrected, not yet quiet for 30 days
    const later = importedChat('later', 10, 200); later.c.lastTouchedAt = NOW - DAY;
    const right = client('right', NOW - 4 * DAY);
    const undated = client('undated', NOW - 6 * DAY);
    const plan = planLastContact(
      [calmOld.c, calmFirstWeek.c, notCalm.c, recent.c, later.c, right, undated, client('empty', NOW - DAY, { userId: USER_B })],
      [calmOld.n, calmFirstWeek.n, notCalm.n, recent.n, later.n, note('right', 'text', NOW - 4 * DAY), note('undated', 'whatsapp_export', NOW - 6 * DAY, [msg('client', null)])],
      NOW,
    );
    expect(plan.counts).toEqual({ accounts: 2, clients: 8, corrected: 4, quietCalm: 2, quietNotCalm: 1, ninetyDays: 1, laterActivity: 1, alreadyRight: 2, noDatedChat: 1 });
    const c = plan.counts;
    expect(c.corrected + c.laterActivity + c.alreadyRight + c.noDatedChat).toBe(c.clients);
  });
});

describe('[P105] going-quiet backfill: what it prints', () => {
  const { c, n } = importedChat('9f3c1a52-0000-4000-8000-00000000c0de', 10, 200);
  const plan = planLastContact([c], [n], NOW);

  it('the dry run prints these lines, in plain words', () => {
    expect(formatLastContact(plan.counts, false)).toEqual([
      'DRY RUN: nothing written, nothing sent.',
      'Accounts checked: 1. Clients checked: 1.',
      'Clients that would be corrected to their real last-message date: 1',
      '  of those, quiet for more than 30 days after the correction and in the one calm summary (no going-cold alert): 1',
      '  of those, quiet for more than 30 days and not calm (a normal going-cold alert on the next nightly scan): 0',
      '  of those, last contact 90 days or more ago (the correction does not mark them "looks lost"; only the rep can): 1',
      'Clients left alone because something happened after the import: 0',
      'Clients left alone because the date is already right (under 60 seconds apart) or there is no note: 0',
      'Clients with no dated client message in any chat (kept as they are): 0',
      'Re-run with --apply to write these dates.',
    ]);
  });

  it('--apply prints the same counts with "corrected"', () => {
    const lines = formatLastContact(plan.counts, true);
    expect(lines[0]).toBe('APPLIED: dates written in one transaction, nothing sent.');
    expect(lines[2]).toBe('Clients corrected to their real last-message date: 1');
    expect(lines.join('\n')).not.toMatch(/would be/);
    expect(lines).toHaveLength(9);
  });

  it('NEGATIVE: counts only: no name, id, email or message text, and no em-dash', () => {
    const out = formatLastContact(plan.counts, false).join('\n');
    for (const secret of [SECRET_NAME, 'Orla', SECRET_BODY, 'Zebra', c.id, 'c0de', USER_A, '@']) expect(out).not.toContain(secret);
    expect(out).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/i);
    expect(out).not.toContain('\u2014');
  });
});

describe('[P105] going-quiet backfill: what it writes', () => {
  const fakeDb = (o: { failOn?: string } = {}) => {
    const sent: Array<{ sql: string; params?: unknown[] }> = [];
    const stored = NOW - 10 * DAY;
    const db = {
      query: async (sql: string, params?: unknown[]) => {
        sent.push({ sql, ...(params ? { params } : {}) });
        if (o.failOn && sql === o.failOn) throw new Error('boom');
        if (sql === CLIENTS_SQL) return { rows: [
          { id: 'c1', user_id: USER_A, last_touched_at: new Date(stored + 250), created_at: new Date(stored), account_created_at: new Date(NOW - 300 * DAY) },
          { id: 'c2', user_id: USER_A, last_touched_at: new Date(NOW - DAY).toISOString(), created_at: new Date(stored).toISOString(), account_created_at: new Date(NOW - 300 * DAY).toISOString() },
        ] };
        if (sql === NOTES_SQL) return { rows: [
          { client_id: 'c1', source: 'whatsapp_export', created_at: new Date(stored), messages: [msg('client', NOW - 200 * DAY)] },
          { client_id: 'c2', source: 'whatsapp_export', created_at: new Date(stored), messages: JSON.stringify([msg('client', NOW - 200 * DAY)]) },
          { client_id: 'c2', source: 'text', created_at: new Date(NOW - DAY), messages: null },
        ] };
        return { rows: [], rowCount: 1 };
      },
    };
    return { db, sent };
  };

  it('NEGATIVE: the dry run writes nothing: a read-only transaction, two reads, rolled back', async () => {
    const { db, sent } = fakeDb();
    const { counts } = await runLastContactBackfill(db, { apply: false, onlyUser: null }, NOW);
    expect(sent.map((s) => s.sql)).toEqual(['BEGIN TRANSACTION READ ONLY', CLIENTS_SQL, NOTES_SQL, 'ROLLBACK']);
    expect(sent.some((s) => /\b(UPDATE|INSERT|DELETE)\b/i.test(s.sql))).toBe(false);
    expect(counts.corrected).toBe(1);
    expect(counts.alreadyRight).toBe(1);
  });

  it('--apply issues only the one UPDATE on clients.last_touched_at, inside BEGIN and COMMIT', async () => {
    const { db, sent } = fakeDb();
    const { counts } = await runLastContactBackfill(db, { apply: true, onlyUser: null }, NOW);
    expect(sent.map((s) => s.sql)).toEqual(['BEGIN', CLIENTS_SQL, NOTES_SQL, UPDATE_SQL, 'COMMIT']);
    expect(sent[3]!.params).toEqual(['c1', Date.parse(`${wall(NOW - 200 * DAY)}:00Z`)]);
    expect(counts.corrected).toBe(1);
  });

  it('NEGATIVE: the only write statement sets last_touched_at and nothing else: no outcome, no lead status, no alert, email or push', () => {
    expect(UPDATE_SQL).toMatch(/^UPDATE clients SET last_touched_at = to_timestamp\(\$2 \/ 1000\.0\) WHERE id = \$1/);
    expect(UPDATE_SQL).toMatch(/last_touched_at > to_timestamp\(\$2 \/ 1000\.0\)/); // never forward, whatever changed meanwhile
    expect(UPDATE_SQL.match(/\bSET\b[^=]+=/g)).toHaveLength(1);
    expect(UPDATE_SQL).not.toMatch(/outcome|lead_status|,/i);
    for (const sql of [CLIENTS_SQL, NOTES_SQL]) expect(sql).not.toMatch(/\b(UPDATE|INSERT|DELETE)\b/i);
    const source = readFileSync(fileURLToPath(new URL('./backfill-last-contact.ts', import.meta.url)), 'utf8');
    expect(source.match(/\b(UPDATE|INSERT INTO|DELETE FROM)\s+[a-z_]+/g)).toEqual(['UPDATE clients']);
    expect(source).not.toMatch(/from '\.\.\/(services\/(push|email|notifications|alerts)|adapters\/(push|email))/);
    expect(source).not.toContain('\u2014');
  });

  it('NEGATIVE: an error rolls the whole run back and is thrown (the process exits non-zero)', async () => {
    const { db, sent } = fakeDb({ failOn: UPDATE_SQL });
    await expect(runLastContactBackfill(db, { apply: true, onlyUser: null }, NOW)).rejects.toThrow('boom');
    expect(sent.at(-1)!.sql).toBe('ROLLBACK');
    expect(sent.some((s) => s.sql === 'COMMIT')).toBe(false);
  });

  it('--only-user limits both reads to that account', async () => {
    const { db, sent } = fakeDb();
    await runLastContactBackfill(db, { apply: false, onlyUser: USER_B }, NOW);
    expect(sent[1]).toEqual({ sql: CLIENTS_SQL, params: [USER_B] });
    expect(sent[2]).toEqual({ sql: NOTES_SQL, params: [USER_B] });
    expect(CLIENTS_SQL).toMatch(/\$1::uuid IS NULL OR c\.user_id = \$1::uuid/);
    expect(NOTES_SQL).toMatch(/\$1::uuid IS NULL OR n\.user_id = \$1::uuid/);
    expect(CLIENTS_SQL).toMatch(/JOIN users u ON u\.id = c\.user_id/);
  });
});

describe('[P105] going-quiet backfill: arguments and the prod runner', () => {
  it('takes --apply and --only-user <uuid>; anything else is refused with a clear message', () => {
    expect(parseLastContactArgs([])).toEqual({ apply: false, onlyUser: null });
    expect(parseLastContactArgs(['--only-user', USER_A, '--apply'])).toEqual({ apply: true, onlyUser: USER_A });
    expect(() => parseLastContactArgs(['--force'])).toThrow(/unknown argument: --force/);
    expect(() => parseLastContactArgs(['--only-user'])).toThrow(/needs a user id/);
    expect(() => parseLastContactArgs(['--only-user', 'someone'])).toThrow(/uuid/);
  });

  it('the prod runner knows the script, and it is not on the read-only list', () => {
    const runner = readFileSync(fileURLToPath(new URL('../../../../scripts/ops/run-backfill.sh', import.meta.url)), 'utf8');
    expect(runner).toContain('last-contact) SCRIPT_IN_IMAGE="apps/api/src/scripts/backfill-last-contact.ts"');
    expect(runner).toContain('AWS_PROFILE=prospera scripts/ops/run-backfill.sh --script last-contact --apply');
    expect(runner.match(/\| last-contact\b/g)).toHaveLength(2); // both lists of names
    expect(runner).not.toContain('"$SCRIPT_NAME" = "last-contact"');
  });
});
