import type { Pool } from 'pg';
import type { NewFeedMessage, WaConnectStore, WaConnection, WaContact, WaFeedMessage } from '../../ports/wa-connect.js';
import { withTenant } from '../../db/tenant.js';

/**
 * [P100 · owner, Prompt 94] Connect WhatsApp in Postgres (migrations 0125 to 0127). wa_connections and wa_connect_windows are
 * read before any tenant is known (the signed webhook, the one-time sign-up page), so they use the pool directly;
 * wa_contacts and wa_feed_messages are tenant tables and every statement runs inside withTenant (RLS).
 */
const ms = (v: unknown): number | null => (v === null || v === undefined ? null : new Date(v as string).getTime());
const iso = (v: number | null): string | null => (v === null ? null : new Date(v).toISOString());

interface ConnRow { user_id: string; waba_id: string; phone_number_id: string; display_number: string | null; token_enc: string | null; status: 'connected' | 'disconnected'; disconnected_by: 'you' | 'whatsapp' | null; connected_at: string; contacts_requested_at: string | null; contacts_seen_at: string | null; history_requested_at: string | null; history_state: WaConnection['historyState']; history_progress: number | null; history_last_chunk_at: string | null; history_counts: Record<string, number> | null; pick_reminded_at: string | null }
const conn = (r: ConnRow): WaConnection => ({
  userId: r.user_id, wabaId: r.waba_id, phoneNumberId: r.phone_number_id, displayNumber: r.display_number, tokenEnc: r.token_enc, status: r.status, disconnectedBy: r.disconnected_by,
  connectedAt: ms(r.connected_at)!, contactsRequestedAt: ms(r.contacts_requested_at), contactsSeenAt: ms(r.contacts_seen_at), historyRequestedAt: ms(r.history_requested_at),
  historyState: r.history_state, historyProgress: r.history_progress, historyLastChunkAt: ms(r.history_last_chunk_at), historyCounts: r.history_counts, pickRemindedAt: ms(r.pick_reminded_at),
});
interface MsgRow { user_id: string; message_id: string; contact_key: string; sent_at: string; from_rep: boolean; kind: WaFeedMessage['kind']; body: string | null; media_id: string | null; origin: WaFeedMessage['origin']; state: WaFeedMessage['state']; note_id: string | null; received_at: string }
const msg = (r: MsgRow): WaFeedMessage => ({ userId: r.user_id, messageId: r.message_id, contactKey: r.contact_key, sentAtMs: ms(r.sent_at)!, fromRep: r.from_rep, kind: r.kind, body: r.body, mediaId: r.media_id, origin: r.origin, state: r.state, noteId: r.note_id, receivedAtMs: ms(r.received_at)! });

export class PgWaConnectStore implements WaConnectStore {
  constructor(private readonly pool: Pool) {}

  async putWindow(tokenHash: string, userId: string, expiresAt: number): Promise<void> {
    await this.pool.query(`INSERT INTO wa_connect_windows (token_hash, user_id, expires_at) VALUES ($1, $2, $3::timestamptz)`, [tokenHash, userId, iso(expiresAt)]);
  }
  async peekWindow(tokenHash: string, nowMs: number): Promise<string | null> {
    const { rows } = await this.pool.query(`SELECT user_id FROM wa_connect_windows WHERE token_hash = $1 AND used_at IS NULL AND expires_at > $2::timestamptz`, [tokenHash, iso(nowMs)]);
    return (rows as Array<{ user_id: string }>)[0]?.user_id ?? null;
  }
  async takeWindow(tokenHash: string, nowMs: number): Promise<string | null> {
    const { rows } = await this.pool.query(`UPDATE wa_connect_windows SET used_at = $2::timestamptz WHERE token_hash = $1 AND used_at IS NULL AND expires_at > $2::timestamptz RETURNING user_id`, [tokenHash, iso(nowMs)]);
    return (rows as Array<{ user_id: string }>)[0]?.user_id ?? null;
  }

  async getConnection(userId: string): Promise<WaConnection | null> {
    const { rows } = await this.pool.query(`SELECT * FROM wa_connections WHERE user_id = $1`, [userId]);
    return rows[0] ? conn(rows[0] as ConnRow) : null;
  }
  async byPhoneNumberId(phoneNumberId: string): Promise<WaConnection | null> {
    const { rows } = await this.pool.query(`SELECT * FROM wa_connections WHERE phone_number_id = $1`, [phoneNumberId]);
    return rows[0] ? conn(rows[0] as ConnRow) : null;
  }
  async byWabaId(wabaId: string): Promise<WaConnection | null> {
    const { rows } = await this.pool.query(`SELECT * FROM wa_connections WHERE waba_id = $1 ORDER BY connected_at DESC LIMIT 1`, [wabaId]);
    return rows[0] ? conn(rows[0] as ConnRow) : null;
  }
  private args(c: WaConnection): unknown[] {
    return [c.userId, c.wabaId, c.phoneNumberId, c.displayNumber, c.tokenEnc, c.status, c.disconnectedBy, iso(c.connectedAt), iso(c.contactsRequestedAt), iso(c.contactsSeenAt), iso(c.historyRequestedAt), c.historyState, c.historyProgress, iso(c.historyLastChunkAt), c.historyCounts === null ? null : JSON.stringify(c.historyCounts), iso(c.pickRemindedAt)];
  }
  async saveConnection(c: WaConnection): Promise<boolean> {
    try {
      // A number that sits on another account's DISCONNECTED row is released to the new owner first.
      await this.pool.query(`DELETE FROM wa_connections WHERE phone_number_id = $1 AND user_id <> $2 AND status = 'disconnected'`, [c.phoneNumberId, c.userId]);
      await this.pool.query(
        `INSERT INTO wa_connections (user_id, waba_id, phone_number_id, display_number, token_enc, status, disconnected_by, connected_at, contacts_requested_at, contacts_seen_at, history_requested_at, history_state, history_progress, history_last_chunk_at, history_counts, pick_reminded_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8::timestamptz, $9::timestamptz, $10::timestamptz, $11::timestamptz, $12, $13, $14::timestamptz, $15::jsonb, $16::timestamptz)
         ON CONFLICT (user_id) DO UPDATE SET waba_id = EXCLUDED.waba_id, phone_number_id = EXCLUDED.phone_number_id, display_number = EXCLUDED.display_number, token_enc = EXCLUDED.token_enc, status = EXCLUDED.status,
           disconnected_by = EXCLUDED.disconnected_by, connected_at = EXCLUDED.connected_at, contacts_requested_at = EXCLUDED.contacts_requested_at, contacts_seen_at = EXCLUDED.contacts_seen_at,
           history_requested_at = EXCLUDED.history_requested_at, history_state = EXCLUDED.history_state, history_progress = EXCLUDED.history_progress, history_last_chunk_at = EXCLUDED.history_last_chunk_at, history_counts = EXCLUDED.history_counts, pick_reminded_at = EXCLUDED.pick_reminded_at`,
        this.args(c),
      );
      return true;
    } catch (err) {
      if ((err as { code?: string }).code === '23505') return false; // that number is connected to another account
      throw err;
    }
  }
  async patchConnection(userId: string, patch: Partial<Omit<WaConnection, 'userId'>>): Promise<void> {
    const cur = await this.getConnection(userId);
    if (!cur) return;
    await this.pool.query(
      `UPDATE wa_connections SET waba_id = $2, phone_number_id = $3, display_number = $4, token_enc = $5, status = $6, disconnected_by = $7, connected_at = $8::timestamptz, contacts_requested_at = $9::timestamptz,
         contacts_seen_at = $10::timestamptz, history_requested_at = $11::timestamptz, history_state = $12, history_progress = $13, history_last_chunk_at = $14::timestamptz, history_counts = $15::jsonb, pick_reminded_at = $16::timestamptz WHERE user_id = $1`,
      this.args({ ...cur, ...patch }),
    );
  }
  async liveConnections(): Promise<WaConnection[]> {
    const { rows } = await this.pool.query(`SELECT * FROM wa_connections WHERE status = 'connected'`);
    return (rows as ConnRow[]).map(conn);
  }

  async upsertContacts(userId: string, contacts: Array<{ key: string; phone: string | null; waUserId: string | null; name: string }>): Promise<void> {
    if (contacts.length === 0) return;
    await withTenant(this.pool, userId, async (c) => {
      await c.query(
        `INSERT INTO wa_contacts (user_id, contact_key, phone, wa_user_id, name)
         SELECT $1, x.key, x.phone, x.wa_user_id, x.name FROM jsonb_to_recordset($2::jsonb) AS x(key text, phone text, wa_user_id text, name text)
         ON CONFLICT (user_id, contact_key) DO UPDATE SET name = EXCLUDED.name, phone = COALESCE(EXCLUDED.phone, wa_contacts.phone), wa_user_id = COALESCE(EXCLUDED.wa_user_id, wa_contacts.wa_user_id)`,
        [userId, JSON.stringify(contacts.map((x) => ({ key: x.key, phone: x.phone, wa_user_id: x.waUserId, name: x.name })))],
      );
    });
  }
  async removeContacts(userId: string, keys: string[]): Promise<void> {
    if (keys.length === 0) return;
    await withTenant(this.pool, userId, async (c) => { await c.query(`DELETE FROM wa_contacts WHERE user_id = $1 AND contact_key = ANY($2::text[]) AND followed = false`, [userId, keys]); });
  }
  async listContacts(userId: string): Promise<WaContact[]> {
    return withTenant(this.pool, userId, async (c) => {
      const { rows } = await c.query(`SELECT contact_key, phone, wa_user_id, name, followed, client_id, created_client, followed_at FROM wa_contacts WHERE user_id = $1 ORDER BY lower(name), contact_key`, [userId]);
      return (rows as Array<{ contact_key: string; phone: string | null; wa_user_id: string | null; name: string; followed: boolean; client_id: string | null; created_client: boolean; followed_at: string | null }>)
        .map((r) => ({ userId, key: r.contact_key, phone: r.phone, waUserId: r.wa_user_id, name: r.name, followed: r.followed, clientId: r.client_id, createdClient: r.created_client, followedAt: ms(r.followed_at) }));
    });
  }
  async setFollowed(userId: string, key: string, f: { followed: boolean; clientId: string | null; createdClient: boolean; followedAt: number | null }): Promise<void> {
    await withTenant(this.pool, userId, async (c) => {
      await c.query(`UPDATE wa_contacts SET followed = $3, client_id = $4, created_client = $5, followed_at = $6::timestamptz WHERE user_id = $1 AND contact_key = $2`, [userId, key, f.followed, f.clientId, f.createdClient, iso(f.followedAt)]);
    });
  }

  async addMessages(userId: string, messages: NewFeedMessage[]): Promise<number> {
    if (messages.length === 0) return 0;
    return withTenant(this.pool, userId, async (c) => {
      const { rows } = await c.query(
        `INSERT INTO wa_feed_messages (user_id, message_id, contact_key, sent_at, from_rep, kind, body, media_id, origin, state)
         SELECT $1, x.message_id, x.contact_key, to_timestamp(x.sent_at_ms / 1000.0), x.from_rep, x.kind, x.body, x.media_id, x.origin, x.state
         FROM jsonb_to_recordset($2::jsonb) AS x(message_id text, contact_key text, sent_at_ms double precision, from_rep boolean, kind text, body text, media_id text, origin text, state text)
         ON CONFLICT (user_id, message_id) DO NOTHING RETURNING message_id`,
        [userId, JSON.stringify(messages.map((m) => ({ message_id: m.messageId, contact_key: m.contactKey, sent_at_ms: m.sentAtMs, from_rep: m.fromRep, kind: m.kind, body: m.body, media_id: m.mediaId, origin: m.origin, state: m.state })))],
      );
      return rows.length;
    });
  }
  async editUnread(userId: string, messageId: string, body: string): Promise<void> {
    await withTenant(this.pool, userId, async (c) => { await c.query(`UPDATE wa_feed_messages SET body = $3 WHERE user_id = $1 AND message_id = $2 AND state <> 'read'`, [userId, messageId, body]); });
  }
  async dropUnread(userId: string, messageId: string): Promise<void> {
    await withTenant(this.pool, userId, async (c) => { await c.query(`DELETE FROM wa_feed_messages WHERE user_id = $1 AND message_id = $2 AND state <> 'read'`, [userId, messageId]); });
  }
  async listUnread(userId: string, state: 'held' | 'pending'): Promise<WaFeedMessage[]> {
    return withTenant(this.pool, userId, async (c) => {
      const { rows } = await c.query(`SELECT user_id, message_id, contact_key, sent_at, from_rep, kind, body, media_id, origin, state, note_id, received_at FROM wa_feed_messages WHERE user_id = $1 AND state = $2 ORDER BY sent_at`, [userId, state]);
      return (rows as unknown as MsgRow[]).map(msg);
    });
  }
  async releaseHeld(userId: string, keep: string[]): Promise<void> {
    await withTenant(this.pool, userId, async (c) => {
      await c.query(`DELETE FROM wa_feed_messages WHERE user_id = $1 AND state = 'held' AND NOT (contact_key = ANY($2::text[]))`, [userId, keep]);
      await c.query(`UPDATE wa_feed_messages SET state = 'pending', received_at = now() WHERE user_id = $1 AND state = 'held'`, [userId]);
    });
  }
  async claimQuiet(userId: string, nowMs: number, quietMs: number, maxWaitMs: number, staleMs: number, onlyKeys?: string[]): Promise<WaFeedMessage[]> {
    return withTenant(this.pool, userId, async (c) => {
      await c.query(`UPDATE wa_feed_messages SET state = 'pending', claimed_at = NULL WHERE user_id = $1 AND state = 'reading' AND claimed_at <= $2::timestamptz`, [userId, iso(nowMs - staleMs)]);
      const { rows } = await c.query(
        `UPDATE wa_feed_messages m SET state = 'reading', claimed_at = $2::timestamptz
         WHERE m.user_id = $1 AND m.state = 'pending' AND m.contact_key IN (
           SELECT contact_key FROM wa_feed_messages WHERE user_id = $1 AND state = 'pending' AND ($5::text[] IS NULL OR contact_key = ANY($5::text[])) GROUP BY contact_key
           HAVING max(received_at) <= $3::timestamptz OR min(received_at) <= $4::timestamptz)
         RETURNING user_id, message_id, contact_key, sent_at, from_rep, kind, body, media_id, origin, state, note_id, received_at`,
        [userId, iso(nowMs), iso(nowMs - quietMs), iso(nowMs - maxWaitMs), onlyKeys ?? null],
      );
      return (rows as unknown as MsgRow[]).map(msg);
    });
  }
  async markRead(userId: string, messageIds: string[], noteId: string | null): Promise<void> {
    if (messageIds.length === 0) return;
    await withTenant(this.pool, userId, async (c) => {
      await c.query(`UPDATE wa_feed_messages SET state = 'read', body = NULL, media_id = NULL, claimed_at = NULL, note_id = $3 WHERE user_id = $1 AND message_id = ANY($2::text[])`, [userId, messageIds, noteId]);
    });
  }
  async unclaim(userId: string, messageIds: string[]): Promise<void> {
    if (messageIds.length === 0) return;
    await withTenant(this.pool, userId, async (c) => {
      await c.query(`UPDATE wa_feed_messages SET state = 'pending', claimed_at = NULL WHERE user_id = $1 AND message_id = ANY($2::text[]) AND state = 'reading'`, [userId, messageIds]);
    });
  }
  async noteIds(userId: string, contactKey?: string): Promise<string[]> {
    return withTenant(this.pool, userId, async (c) => {
      const { rows } = await c.query(`SELECT DISTINCT note_id FROM wa_feed_messages WHERE user_id = $1 AND note_id IS NOT NULL AND ($2::text IS NULL OR contact_key = $2)`, [userId, contactKey ?? null]);
      return (rows as Array<{ note_id: string }>).map((r) => r.note_id);
    });
  }
  async forgetMessages(userId: string, contactKey?: string): Promise<void> {
    await withTenant(this.pool, userId, async (c) => { await c.query(`DELETE FROM wa_feed_messages WHERE user_id = $1 AND ($2::text IS NULL OR contact_key = $2)`, [userId, contactKey ?? null]); });
  }
  async forgetUnread(userId: string, contactKey?: string): Promise<void> {
    await withTenant(this.pool, userId, async (c) => { await c.query(`DELETE FROM wa_feed_messages WHERE user_id = $1 AND state <> 'read' AND ($2::text IS NULL OR contact_key = $2)`, [userId, contactKey ?? null]); });
  }
  async forgetContacts(userId: string): Promise<void> {
    await withTenant(this.pool, userId, async (c) => { await c.query(`DELETE FROM wa_contacts WHERE user_id = $1`, [userId]); });
  }

  async addUnsaved(userId: string, phones: string[], cap: number): Promise<void> {
    if (phones.length === 0) return;
    await withTenant(this.pool, userId, async (c) => {
      await c.query(
        `INSERT INTO wa_unsaved_numbers (user_id, phone)
         SELECT $1, p FROM (SELECT DISTINCT p FROM unnest($2::text[]) AS p WHERE p NOT IN (SELECT phone FROM wa_unsaved_numbers WHERE user_id = $1) ORDER BY p LIMIT GREATEST($3 - (SELECT count(*) FROM wa_unsaved_numbers WHERE user_id = $1 AND hidden = false), 0)) AS x
         ON CONFLICT (user_id, phone) DO NOTHING`,
        [userId, phones, cap],
      );
    });
  }
  async listUnsaved(userId: string): Promise<string[]> {
    return withTenant(this.pool, userId, async (c) => ((await c.query(`SELECT phone FROM wa_unsaved_numbers WHERE user_id = $1 AND hidden = false ORDER BY phone`, [userId])).rows as Array<{ phone: string }>).map((r) => r.phone));
  }
  async hideUnsaved(userId: string, phone: string): Promise<boolean> {
    return withTenant(this.pool, userId, async (c) => (await c.query(`UPDATE wa_unsaved_numbers SET hidden = true WHERE user_id = $1 AND phone = $2 AND hidden = false RETURNING phone`, [userId, phone])).rows.length > 0);
  }
  async removeUnsaved(userId: string, phones?: string[]): Promise<void> {
    await withTenant(this.pool, userId, async (c) => { await c.query(`DELETE FROM wa_unsaved_numbers WHERE user_id = $1 AND ($2::text[] IS NULL OR phone = ANY($2::text[]))`, [userId, phones ?? null]); });
  }
  async addBlocked(userId: string, fingerprints: string[]): Promise<void> {
    if (fingerprints.length === 0) return;
    await withTenant(this.pool, userId, async (c) => { await c.query(`INSERT INTO wa_blocked_numbers (user_id, fingerprint) SELECT $1, f FROM unnest($2::text[]) AS f ON CONFLICT (user_id, fingerprint) DO NOTHING`, [userId, fingerprints]); });
  }
  async listBlocked(userId: string): Promise<string[]> {
    return withTenant(this.pool, userId, async (c) => ((await c.query(`SELECT fingerprint FROM wa_blocked_numbers WHERE user_id = $1 ORDER BY fingerprint`, [userId])).rows as Array<{ fingerprint: string }>).map((r) => r.fingerprint));
  }
}
