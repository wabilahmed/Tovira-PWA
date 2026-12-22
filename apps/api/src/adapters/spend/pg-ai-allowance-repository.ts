import type { Pool } from 'pg';
import { withTenant } from '../../db/tenant.js';
import type {
  AiAllowanceRepository,
  AiMonth,
  GlobalSpendResult,
  MessageChargeResult,
  ReserveResult,
} from '../../ports/ai-allowance-repository.js';
import { MONTHLY_MESSAGES } from '../../config.js';

interface MonthRow {
  user_id: string;
  period_key: string;
  period_start_ms: string;
  allowance_aed: string;
  topup_aed: string;
  spent_aed: string;
  reserved_aed: string;
  display_exhausted: boolean;
  messages_allowance: number;
  messages_topup: number;
  messages_used: number;
  last_topup_messages: number | null;
}

function toMonth(r: MonthRow): AiMonth {
  return {
    userId: r.user_id,
    periodKey: r.period_key,
    periodStartMs: Number(r.period_start_ms),
    allowanceAed: Number(r.allowance_aed),
    topupAed: Number(r.topup_aed),
    spentAed: Number(r.spent_aed),
    reservedAed: Number(r.reserved_aed),
    displayExhausted: r.display_exhausted,
    messagesAllowance: Number(r.messages_allowance),
    messagesTopup: Number(r.messages_topup),
    messagesUsed: Number(r.messages_used),
    lastTopupMessages: r.last_topup_messages == null ? null : Number(r.last_topup_messages),
  };
}

const MONTH_COLS = 'user_id, period_key, period_start_ms, allowance_aed, topup_aed, spent_aed, reserved_aed, display_exhausted, messages_allowance, messages_topup, messages_used, last_topup_messages';

/** The previous window's REMAINING top-up, in AED and in messages (D7/D8, P83): the month is used first. */
const PREV_SQL = `SELECT allowance_aed, topup_aed, spent_aed, messages_allowance, messages_topup, messages_used FROM ai_usage_month
         WHERE user_id = $1 AND period_start_ms < $2 ORDER BY period_start_ms DESC LIMIT 1`;
function carriedFrom(row: unknown): { aed: number; messages: number } {
  if (!row) return { aed: 0, messages: 0 };
  const p = row as { allowance_aed: string; topup_aed: string; spent_aed: string; messages_allowance: number; messages_topup: number; messages_used: number };
  return {
    aed: Math.max(0, Number(p.topup_aed) - Math.max(0, Number(p.spent_aed) - Number(p.allowance_aed))),
    messages: Math.max(0, Number(p.messages_topup) - Math.max(0, Number(p.messages_used) - Number(p.messages_allowance))),
  };
}
const INSERT_MONTH_SQL = `INSERT INTO ai_usage_month (user_id, period_key, period_start_ms, allowance_aed, topup_aed, messages_allowance, messages_topup)
         VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT (user_id, period_key) DO NOTHING`;

/**
 * [USAGE-ALLOWANCE] Postgres AI-allowance ledger. Per-account ops run as the app role under RLS
 * (withTenant). The reservation is a SINGLE conditional UPDATE — atomic at the DB, so parallel reserves
 * can never both fit the same headroom. Cross-tenant ops (the stale-reservation sweep and the global
 * record) run on the SUPERUSER pool so they see every tenant / the un-scoped global row.
 */
export class PgAiAllowanceRepository implements AiAllowanceRepository {
  constructor(private readonly appPool: Pool, private readonly adminPool: Pool) {}

  async ensureMonth(userId: string, periodKey: string, periodStartMs: number, allowanceAed: number, messagesAllowance: number = MONTHLY_MESSAGES): Promise<AiMonth> {
    return withTenant(this.appPool, userId, async (c) => {
      const existing = await c.query(`SELECT ${MONTH_COLS} FROM ai_usage_month WHERE user_id = $1 AND period_key = $2`, [userId, periodKey]);
      if (existing.rows[0]) return toMonth(existing.rows[0] as unknown as MonthRow);
      // Carry forward the previous window's REMAINING top-up (D7/D8), in AED and in messages (P83).
      const carried = carriedFrom((await c.query(PREV_SQL, [userId, periodStartMs])).rows[0]);
      await c.query(INSERT_MONTH_SQL, [userId, periodKey, periodStartMs, allowanceAed, carried.aed, messagesAllowance, carried.messages]);
      const row = await c.query(`SELECT ${MONTH_COLS} FROM ai_usage_month WHERE user_id = $1 AND period_key = $2`, [userId, periodKey]);
      return toMonth(row.rows[0] as unknown as MonthRow);
    });
  }

  // [P83] Count a chat once: the charge row is insert-gated on the note id, and the count is a single conditional
  // UPDATE (atomic, like reserve). Not enough left → the transaction rolls back, so the charge row is not kept.
  async chargeMessages(userId: string, periodKey: string, noteId: string, messages: number): Promise<MessageChargeResult> {
    return withTenant(this.appPool, userId, async (c) => {
      const ins = await c.query(
        `INSERT INTO ai_message_charge (note_id, user_id, period_key, messages) VALUES ($1, $2, $3, $4)
         ON CONFLICT (note_id) DO NOTHING RETURNING note_id`,
        [noteId, userId, periodKey, messages],
      );
      if (ins.rows.length === 0) return 'already';
      const upd = await c.query(
        `UPDATE ai_usage_month SET messages_used = messages_used + $3, updated_at = now()
         WHERE user_id = $1 AND period_key = $2 AND messages_used + $3 <= messages_allowance + messages_topup
         RETURNING user_id`,
        [userId, periodKey, messages],
      );
      if (upd.rows.length === 0) {
        await c.query('DELETE FROM ai_message_charge WHERE note_id = $1', [noteId]);
        return 'insufficient';
      }
      return 'charged';
    });
  }

  // [P84-6] Give a permanently failed chat's count back, once: delete its charge row (RLS: only the rep's own) and take
  // the same messages off the window it was counted in, in one transaction.
  async refundMessages(userId: string, noteId: string): Promise<number> {
    return withTenant(this.appPool, userId, async (c) => {
      const del = await c.query(`DELETE FROM ai_message_charge WHERE note_id = $1 AND user_id = $2 RETURNING period_key, messages`, [noteId, userId]);
      const row = del.rows[0] as { period_key: string; messages: number } | undefined;
      if (!row) return 0;
      await c.query(
        `UPDATE ai_usage_month SET messages_used = GREATEST(0, messages_used - $3), updated_at = now() WHERE user_id = $1 AND period_key = $2`,
        [userId, row.period_key, row.messages],
      );
      return Number(row.messages);
    });
  }

  async isCharged(userId: string, noteId: string): Promise<boolean> {
    return withTenant(this.appPool, userId, async (c) =>
      (await c.query(`SELECT 1 FROM ai_message_charge WHERE note_id = $1 AND user_id = $2`, [noteId, userId])).rows.length > 0);
  }

  async chargedMessages(userId: string, noteIds: string[]): Promise<Map<string, number>> {
    if (noteIds.length === 0) return new Map();
    return withTenant(this.appPool, userId, async (c) => {
      const r = await c.query(`SELECT note_id, messages FROM ai_message_charge WHERE user_id = $1 AND note_id = ANY($2::uuid[])`, [userId, noteIds]);
      return new Map((r.rows as Array<{ note_id: string; messages: number }>).map((x) => [x.note_id, Number(x.messages)]));
    });
  }

  async reserve(userId: string, periodKey: string, estimateAed: number, expiresAtMs: number): Promise<ReserveResult> {
    return withTenant(this.appPool, userId, async (c) => {
      const upd = await c.query(
        `UPDATE ai_usage_month SET reserved_aed = reserved_aed + $3, updated_at = now()
         WHERE user_id = $1 AND period_key = $2
           AND spent_aed + reserved_aed + $3 <= allowance_aed + topup_aed
         RETURNING user_id`,
        [userId, periodKey, estimateAed],
      );
      if (upd.rows.length === 0) {
        // [sticky] pin the meter to 100% until allowance is added.
        await c.query(`UPDATE ai_usage_month SET display_exhausted = true, updated_at = now() WHERE user_id = $1 AND period_key = $2`, [userId, periodKey]);
        return { ok: false };
      }
      const ins = await c.query(
        `INSERT INTO ai_reservation (user_id, period_key, estimate_aed, status, expires_at)
         VALUES ($1, $2, $3, 'open', to_timestamp($4 / 1000.0)) RETURNING id`,
        [userId, periodKey, estimateAed, expiresAtMs],
      );
      return { ok: true, reservationId: String((ins.rows[0] as { id: string }).id) };
    });
  }

  async settle(userId: string, reservationId: string, actualAed: number): Promise<void> {
    await withTenant(this.appPool, userId, async (c) => {
      const r = await c.query(
        `UPDATE ai_reservation SET status = 'settled' WHERE id = $1 AND user_id = $2 AND status = 'open'
         RETURNING period_key, estimate_aed`,
        [reservationId, userId],
      );
      if (r.rows.length === 0) return;
      const { period_key, estimate_aed } = r.rows[0] as { period_key: string; estimate_aed: string };
      await c.query(
        `UPDATE ai_usage_month SET reserved_aed = GREATEST(0, reserved_aed - $3), spent_aed = spent_aed + $4, updated_at = now()
         WHERE user_id = $1 AND period_key = $2`,
        [userId, period_key, Number(estimate_aed), Math.max(0, actualAed)],
      );
    });
  }

  async release(userId: string, reservationId: string): Promise<void> {
    await withTenant(this.appPool, userId, async (c) => {
      const r = await c.query(
        `UPDATE ai_reservation SET status = 'released' WHERE id = $1 AND user_id = $2 AND status = 'open'
         RETURNING period_key, estimate_aed`,
        [reservationId, userId],
      );
      if (r.rows.length === 0) return;
      const { period_key, estimate_aed } = r.rows[0] as { period_key: string; estimate_aed: string };
      await c.query(
        `UPDATE ai_usage_month SET reserved_aed = GREATEST(0, reserved_aed - $3), updated_at = now()
         WHERE user_id = $1 AND period_key = $2`,
        [userId, period_key, Number(estimate_aed)],
      );
    });
  }

  /** Cross-tenant sweep on the SUPERUSER pool (RLS would hide other reps' stale reservations). */
  async expireStale(nowMs: number): Promise<number> {
    const client = await this.adminPool.connect();
    try {
      await client.query('BEGIN');
      const exp = await client.query(
        `UPDATE ai_reservation SET status = 'expired'
         WHERE status = 'open' AND expires_at <= to_timestamp($1 / 1000.0)
         RETURNING user_id, period_key, estimate_aed`,
        [nowMs],
      );
      const byMonth = new Map<string, { userId: string; periodKey: string; est: number }>();
      for (const row of exp.rows as Array<{ user_id: string; period_key: string; estimate_aed: string }>) {
        const k = `${row.user_id}\u0000${row.period_key}`;
        const agg = byMonth.get(k) ?? { userId: row.user_id, periodKey: row.period_key, est: 0 };
        agg.est += Number(row.estimate_aed);
        byMonth.set(k, agg);
      }
      for (const a of byMonth.values()) {
        await client.query(
          `UPDATE ai_usage_month SET reserved_aed = GREATEST(0, reserved_aed - $3), updated_at = now()
           WHERE user_id = $1 AND period_key = $2`,
          [a.userId, a.periodKey, a.est],
        );
      }
      await client.query('COMMIT');
      return exp.rows.length;
    } catch (err) {
      try { await client.query('ROLLBACK'); } catch { /* doomed tx */ }
      throw err;
    } finally {
      client.release();
    }
  }

  async setPlanAllowance(userId: string, periodKey: string, allowanceAed: number, messagesAllowance: number): Promise<AiMonth | null> {
    return withTenant(this.appPool, userId, async (c) => {
      const { rows } = await c.query(
        `UPDATE ai_usage_month SET
           display_exhausted = CASE WHEN $4 > messages_allowance OR $3 > allowance_aed THEN false ELSE display_exhausted END,
           allowance_aed = $3, messages_allowance = $4, updated_at = now()
         WHERE user_id = $1 AND period_key = $2 RETURNING ${MONTH_COLS}`,
        [userId, periodKey, allowanceAed, Math.floor(messagesAllowance)],
      );
      return rows[0] ? toMonth(rows[0] as unknown as MonthRow) : null;
    });
  }

  async topUp(userId: string, periodKey: string, addedAed: number, addedMessages = 0): Promise<void> {
    await withTenant(this.appPool, userId, async (c) => {
      await c.query(
        `UPDATE ai_usage_month SET topup_aed = topup_aed + $3, messages_topup = messages_topup + $4,
           last_topup_messages = CASE WHEN $4 > 0 THEN $4 ELSE last_topup_messages END, display_exhausted = false, updated_at = now()
         WHERE user_id = $1 AND period_key = $2`,
        [userId, periodKey, Math.max(0, addedAed), Math.max(0, Math.floor(addedMessages))],
      );
    });
  }

  // [FIX 5] Record the Stripe event AND credit the window in ONE transaction. The webhook_events insert
  // is the idempotency gate (ON CONFLICT DO NOTHING → already processed → no credit). If any step throws,
  // withTenant ROLLS BACK — including the event insert — so the caller returns non-2xx and Stripe's
  // retry credits it. A replay after success is a no-op. The credit is therefore never lost nor doubled.
  async creditTopUpOnce(eventId: string, userId: string, periodKey: string, periodStartMs: number, allowanceAed: number, addedAed: number, addedMessages = 0): Promise<boolean> {
    return withTenant(this.appPool, userId, async (c) => {
      const ins = await c.query('INSERT INTO webhook_events (id) VALUES ($1) ON CONFLICT (id) DO NOTHING RETURNING id', [eventId]);
      if (ins.rows.length === 0) return false; // already processed → do not credit again
      // Ensure the window row (carrying forward the previous window's remaining top-up), inline.
      const existing = await c.query('SELECT 1 FROM ai_usage_month WHERE user_id = $1 AND period_key = $2', [userId, periodKey]);
      if (existing.rows.length === 0) {
        const carried = carriedFrom((await c.query(PREV_SQL, [userId, periodStartMs])).rows[0]);
        await c.query(INSERT_MONTH_SQL, [userId, periodKey, periodStartMs, allowanceAed, carried.aed, MONTHLY_MESSAGES, carried.messages]);
      }
      const m = Math.max(0, Math.floor(addedMessages));
      await c.query(
        `UPDATE ai_usage_month SET topup_aed = topup_aed + $3, messages_topup = messages_topup + $4,
           last_topup_messages = CASE WHEN $4 > 0 THEN $4 ELSE last_topup_messages END, display_exhausted = false, updated_at = now()
         WHERE user_id = $1 AND period_key = $2`,
        [userId, periodKey, Math.max(0, addedAed), m],
      );
      return true;
    });
  }

  async getMonth(userId: string, periodKey: string): Promise<AiMonth | null> {
    return withTenant(this.appPool, userId, async (c) => {
      const r = await c.query(`SELECT ${MONTH_COLS} FROM ai_usage_month WHERE user_id = $1 AND period_key = $2`, [userId, periodKey]);
      return r.rows[0] ? toMonth(r.rows[0] as unknown as MonthRow) : null;
    });
  }

  /** Global record on the SUPERUSER pool (the row is not tenant-scoped). One-shot alert flag. */
  async recordGlobal(ym: string, aed: number, alertThresholdAed: number): Promise<GlobalSpendResult> {
    const client = await this.adminPool.connect();
    try {
      await client.query('BEGIN');
      const up = await client.query(
        `INSERT INTO ai_global_month (ym, spent_aed) VALUES ($1, $2)
         ON CONFLICT (ym) DO UPDATE SET spent_aed = ai_global_month.spent_aed + EXCLUDED.spent_aed, updated_at = now()
         RETURNING spent_aed, alert_sent`,
        [ym, Math.max(0, aed)],
      );
      const { spent_aed, alert_sent } = up.rows[0] as { spent_aed: string; alert_sent: boolean };
      const total = Number(spent_aed);
      const before = total - Math.max(0, aed);
      const crossed = !alert_sent && before < alertThresholdAed && total >= alertThresholdAed;
      if (crossed) await client.query(`UPDATE ai_global_month SET alert_sent = true WHERE ym = $1`, [ym]);
      await client.query('COMMIT');
      return { totalAed: total, crossedAlert: crossed };
    } catch (err) {
      try { await client.query('ROLLBACK'); } catch { /* doomed tx */ }
      throw err;
    } finally {
      client.release();
    }
  }
}
