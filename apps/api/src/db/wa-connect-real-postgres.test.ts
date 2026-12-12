import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { loadMigrations, runMigrations } from './migrate.js';
import { PgUserRepository } from '../adapters/auth/pg-user-repository.js';
import { PgClientRepository } from '../adapters/clients/pg-client-repository.js';
import { PgWaConnectStore } from '../adapters/whatsapp/pg-connect-store.js';
import { InMemoryWaConnectStore } from '../adapters/whatsapp/in-memory-connect-store.js';
import type { NewFeedMessage, WaConnectStore, WaConnection } from '../ports/wa-connect.js';

/**
 * [P100 · owner, Prompt 94] The Connect WhatsApp store on REAL Postgres (migrations 0125 to 0127): the in-memory store the other
 * tests use never runs this SQL. The same script runs against both stores and must give the same answers. Gated on
 * MIGRATIONS_TEST_DB_URL (CI sets it). The test makes its own database under a fresh name and leaves it behind: the
 * Postgres it runs on is thrown away with the job.
 */
const ADMIN_URL = process.env.MIGRATIONS_TEST_DB_URL;
const suite = ADMIN_URL ? describe : describe.skip;
const DB = `tovira_p100_connect_${randomBytes(4).toString('hex')}`;
const T0 = Date.UTC(2026, 11, 1, 6, 0, 0);
const MIN = 60_000;

const conn = (userId: string, phoneNumberId: string): WaConnection => ({ userId, wabaId: 'W1', phoneNumberId, displayNumber: '+1 555', tokenEnc: 'w1.a.b.c', status: 'connected', disconnectedBy: null, connectedAt: T0, contactsRequestedAt: null, contactsSeenAt: null, historyRequestedAt: null, historyState: 'none', historyProgress: null, historyLastChunkAt: null, historyCounts: null, pickRemindedAt: null });
const m = (id: string, key: string, state: NewFeedMessage['state'], at = T0): NewFeedMessage => ({ messageId: id, contactKey: key, sentAtMs: at, fromRep: false, kind: 'text', body: `body ${id}`, mediaId: null, origin: state === 'held' ? 'history' : 'live', state });

async function script(store: WaConnectStore, a: string, b: string, clientId: string, clock: { now: number }): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = {};
  await store.putWindow(`h1-${store.constructor.name}`, a, T0 + 30 * MIN);
  const h = `h1-${store.constructor.name}`;
  out.peek = [await store.peekWindow(h, T0), await store.peekWindow(h, T0 + 31 * MIN), await store.peekWindow('nope', T0)].map((x) => x === a);
  out.take = [await store.takeWindow(h, T0), await store.takeWindow(h, T0)].map((x) => x === a);

  out.saved = [await store.saveConnection(conn(a, 'P1')), await store.saveConnection(conn(b, 'P1')), await store.saveConnection(conn(b, 'P2'))];
  await store.patchConnection(a, { historyState: 'ready', historyCounts: { k1: 12 }, historyProgress: 100, contactsSeenAt: T0 });
  const ca = (await store.byPhoneNumberId('P1'))!;
  out.conn = [ca.userId === a, ca.historyState, ca.historyCounts, ca.historyProgress, ca.contactsSeenAt, ca.connectedAt, (await store.byWabaId('W1')) !== null, await store.byPhoneNumberId('zzz')];
  out.live = (await store.liveConnections()).length;
  await store.patchConnection(b, { status: 'disconnected', disconnectedBy: 'whatsapp', tokenEnc: null });
  out.liveAfter = (await store.liveConnections()).map((c) => c.userId === a);
  out.released = await store.saveConnection({ ...conn(a, 'P2'), wabaId: 'W2' }); // b's disconnected row releases P2
  await store.saveConnection(conn(a, 'P1'));

  await store.upsertContacts(a, [{ key: 'k2', phone: '2', waUserId: null, name: 'beta Two' }, { key: 'k1', phone: '1', waUserId: null, name: 'Alpha One' }, { key: 'k3', phone: null, waUserId: 'U3', name: 'Gamma Three' }]);
  await store.upsertContacts(a, [{ key: 'k1', phone: null, waUserId: 'U1', name: 'Alpha Renamed' }]);
  await store.setFollowed(a, 'k1', { followed: true, clientId, createdClient: true, followedAt: T0 });
  await store.removeContacts(a, ['k1', 'k2']); // a followed contact is kept
  out.contacts = (await store.listContacts(a)).map((c) => [c.key, c.name, c.phone, c.waUserId, c.followed, c.clientId === clientId, c.createdClient, c.followedAt]);
  out.otherTenant = (await store.listContacts(b)).length;

  clock.now = T0;
  out.added = [await store.addMessages(a, [m('m1', 'k1', 'pending'), m('m2', 'k1', 'pending'), m('h1', 'k1', 'held'), m('h2', 'k3', 'held'), m('m3', 'k3', 'pending')]), await store.addMessages(a, [m('m1', 'k1', 'pending')])];
  await store.editUnread(a, 'm2', 'edited');
  await store.dropUnread(a, 'm3');
  out.pending = (await store.listUnread(a, 'pending')).map((x) => [x.messageId, x.body, x.sentAtMs]).sort();
  out.held = (await store.listUnread(a, 'held')).map((x) => x.messageId).sort();
  out.tooSoon = (await store.claimQuiet(a, T0 + 10 * MIN, 30 * MIN, 360 * MIN, 15 * MIN)).length;
  const claimed = await store.claimQuiet(a, T0 + 31 * MIN, 30 * MIN, 360 * MIN, 15 * MIN);
  out.claimed = claimed.map((x) => [x.messageId, x.state]).sort();
  out.claimedAgain = (await store.claimQuiet(a, T0 + 32 * MIN, 30 * MIN, 360 * MIN, 15 * MIN)).length;
  out.reclaimedStale = (await store.claimQuiet(a, T0 + 50 * MIN, 30 * MIN, 360 * MIN, 15 * MIN)).length;
  await store.unclaim(a, ['m1']);
  await store.markRead(a, ['m2'], '11111111-1111-4111-8111-111111111111');
  await store.editUnread(a, 'm2', 'too late');
  await store.dropUnread(a, 'm2');
  out.noteIds = [await store.noteIds(a), await store.noteIds(a, 'k1'), await store.noteIds(a, 'k3')];
  await store.releaseHeld(a, ['k1']);
  out.afterRelease = [(await store.listUnread(a, 'held')).length, (await store.listUnread(a, 'pending')).map((x) => x.messageId).sort()];
  await store.forgetUnread(a, 'k1');
  out.afterForgetUnread = [(await store.listUnread(a, 'pending')).length, (await store.noteIds(a)).length];
  await store.forgetMessages(a);
  out.afterForget = (await store.noteIds(a)).length;
  // [Prompt 94 follow-up] read on demand claims one contact only; the reminder stamp; the two number lists
  await store.addMessages(a, [m('n1', 'k1', 'pending'), m('n2', 'k3', 'pending')]);
  out.onlyOne = (await store.claimQuiet(a, T0 + MIN, 0, 0, 15 * MIN, ['k3'])).map((x) => x.messageId);
  out.restStillPending = (await store.listUnread(a, 'pending')).map((x) => x.messageId);
  await store.forgetMessages(a);
  await store.patchConnection(a, { pickRemindedAt: T0 + 5 * MIN });
  out.reminded = (await store.getConnection(a))!.pickRemindedAt;
  await store.addUnsaved(a, ['777', '555', '555'], 3);
  await store.addUnsaved(a, ['666', '888', '555'], 3); // the cap: one more fits, the lowest of the new ones
  out.unsaved = await store.listUnsaved(a);
  out.unsavedOther = await store.listUnsaved(b);
  await store.removeUnsaved(a, ['555']);
  out.unsavedLess = await store.listUnsaved(a);
  // [Prompt 94 small fixes] a hidden number leaves the list, stays hidden when it is added again, and frees its place
  out.hid = [await store.hideUnsaved(a, '666'), await store.hideUnsaved(a, '666'), await store.hideUnsaved(a, 'nope'), await store.hideUnsaved(b, '777')];
  await store.addUnsaved(a, ['666', '999', '888'], 3);
  out.afterHide = await store.listUnsaved(a);
  await store.removeUnsaved(a);
  await store.addUnsaved(a, ['666'], 3); // disconnecting forgot what was hidden
  out.afterClear = await store.listUnsaved(a);
  await store.removeUnsaved(a);
  out.unsavedNone = await store.listUnsaved(a);
  await store.addBlocked(a, ['f2', 'f1', 'f1']);
  out.blocked = [await store.listBlocked(a), await store.listBlocked(b)];
  await store.forgetContacts(a);
  out.noContacts = (await store.listContacts(a)).length;
  return out;
}

suite('[P100] the Connect WhatsApp store behaves the same on real Postgres as in memory', () => {
  let admin: pg.Pool; let pool: pg.Pool;
  beforeAll(async () => {
    admin = new pg.Pool({ connectionString: ADMIN_URL });
    await admin.query(`CREATE DATABASE ${DB}`);
    const url = new URL(ADMIN_URL!); url.pathname = `/${DB}`;
    pool = new pg.Pool({ connectionString: url.toString() });
    pool.on('error', () => {});
    const c = await pool.connect();
    try { await runMigrations(c, loadMigrations(fileURLToPath(new URL('../../migrations', import.meta.url)))); } finally { c.release(); }
  }, 120_000);
  afterAll(async () => { await pool?.end(); await admin?.end(); });

  it('one script, both stores, the same answers', async () => {
    const users = new PgUserRepository(pool);
    const a = (await users.create({ email: 'p100a@example.com', passwordHash: 'x', referralCode: 'P100A' })).id;
    const b = (await users.create({ email: 'p100b@example.com', passwordHash: 'x', referralCode: 'P100B' })).id;
    const clientId = (await new PgClientRepository(pool).create(a, 'Alpha One')).id;
    // Postgres stamps received_at itself: move the rows to the script's clock so both stores see the same times.
    const pgStore = new PgWaConnectStore(pool);
    const add = pgStore.addMessages.bind(pgStore);
    pgStore.addMessages = async (u, list) => { const n = await add(u, list); await pool.query(`UPDATE wa_feed_messages SET received_at = $2::timestamptz WHERE user_id = $1`, [u, new Date(T0).toISOString()]); return n; };
    const clock = { now: T0 };
    const real = await script(pgStore, a, b, clientId, clock);
    const mem = await script(new InMemoryWaConnectStore(() => clock.now), a, b, clientId, clock);
    expect(real).toEqual(mem);
    expect(real.saved).toEqual([true, false, true]); // a number connects to one account only
    expect(real.claimed).toEqual([['m1', 'reading'], ['m2', 'reading']]);
    expect(real.tooSoon).toBe(0);
    expect(real.claimedAgain).toBe(0);
    expect(real.reclaimedStale).toBe(2);
    expect(real.onlyOne).toEqual(['n2']);
    expect(real.restStillPending).toEqual(['n1']);
    expect(real.unsaved).toEqual(['555', '666', '777']);
    expect(real.blocked).toEqual([['f1', 'f2'], []]);
    expect(real.hid).toEqual([true, false, false, false]);
    expect(real.afterHide).toEqual(['777', '888', '999']);
    expect(real.afterClear).toEqual(['666']);
  });

  it('deleting the user removes the connection, the contacts and every held message', async () => {
    const users = new PgUserRepository(pool);
    const u = (await users.create({ email: 'p100c@example.com', passwordHash: 'x', referralCode: 'P100C' })).id;
    const store = new PgWaConnectStore(pool);
    await store.putWindow('hx', u, T0 + MIN);
    await store.saveConnection(conn(u, 'P9'));
    await store.upsertContacts(u, [{ key: 'k', phone: '9', waUserId: null, name: 'Delta Nine' }]);
    await store.addMessages(u, [m('z1', 'k', 'pending')]);
    await store.addUnsaved(u, ['12345'], 10);
    await store.addBlocked(u, ['fp']);
    await users.delete(u); // the account-deletion path: every table goes by cascade
    for (const t of ['wa_connections', 'wa_connect_windows', 'wa_contacts', 'wa_feed_messages', 'wa_unsaved_numbers', 'wa_blocked_numbers']) {
      expect(Number((await pool.query(`SELECT count(*)::int AS n FROM ${t} WHERE user_id = $1`, [u])).rows[0].n), t).toBe(0);
    }
  });
});
