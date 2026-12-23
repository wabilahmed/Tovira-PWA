import type { Pool } from 'pg';
import { withTenant } from '../../db/tenant.js';
import type { NoteMoveTx, MoveOutcome, UndoOutcome } from '../../ports/note-move-tx.js';
import type { NoteMoveCounts } from '../../ports/note-move-audit-repository.js';
import type { ImportedMessage } from '../../ports/note-repository.js';
import { clientContactMs } from '../../services/clients/contact-clock.js';

/**
 * Postgres NoteMoveTx (MOVE-ATOMIC, B1). The whole move / undo — every derived row, the note, both
 * clients' last-contact, and the audit insert — runs inside ONE `withTenant` transaction, which
 * BEGINs, COMMITs on success and ROLLBACKs on any error. So a fault partway through leaves nothing
 * changed on either client: a partial move is impossible at the DB. Tenant isolation holds because
 * `withTenant` sets `app.user_id` and RLS + the composite (user_id, client_id) FKs enforce that a
 * note can only move between two clients of the same rep.
 */
export class PgNoteMoveTx implements NoteMoveTx {
  constructor(private readonly pool: Pool) {}

  async move(userId: string, noteId: string, toClientId: string): Promise<MoveOutcome> {
    return withTenant(this.pool, userId, async (c): Promise<MoveOutcome> => {
      const noteRes = await c.query('SELECT client_id, messages FROM notes WHERE id = $1 FOR UPDATE', [noteId]);
      if (noteRes.rows.length === 0) return { ok: false, error: 'note_not_found' };
      const from = (noteRes.rows[0] as { client_id: string }).client_id;
      const messages = (noteRes.rows[0] as { messages: unknown[] | null }).messages;
      if (from === toClientId) return { ok: false, error: 'same_client' };
      const target = await c.query('SELECT 1 FROM clients WHERE id = $1', [toClientId]);
      if (target.rows.length === 0) return { ok: false, error: 'target_not_found' };

      const p = await c.query('UPDATE promises SET client_id = $1 WHERE note_id = $2 RETURNING id', [toClientId, noteId]);
      const k = await c.query('UPDATE key_dates SET client_id = $1 WHERE note_id = $2 RETURNING id', [toClientId, noteId]);
      const m = await c.query('UPDATE meetings SET client_id = $1 WHERE note_id = $2 RETURNING id', [toClientId, noteId]);
      // INV-MATCH: requirements + their inventory matches follow the note (pairing/dismissal
      // preserved — only the client attribution moves, correcting both match views).
      const rq = await c.query('UPDATE requirements SET client_id = $1 WHERE note_id = $2 RETURNING id', [toClientId, noteId]);
      const reqIds = (rq.rows as unknown as Array<{ id: string }>).map((r) => r.id);
      if (reqIds.length > 0) await c.query('UPDATE inventory_matches SET client_id = $1 WHERE requirement_id = ANY($2::uuid[])', [toClientId, reqIds]);
      await c.query('UPDATE notes SET client_id = $1, move_suggestion = NULL WHERE id = $2', [toClientId, noteId]);
      // Recompute last-contact on BOTH clients from the notes they now own (created_at is the signal).
      await this.recompute(c, from);
      await this.recompute(c, toClientId);
      const counts: NoteMoveCounts = { messages: Array.isArray(messages) ? messages.length : 0, promises: p.rows.length, keyDates: k.rows.length, meetings: m.rows.length, requirements: rq.rows.length };
      await c.query(
        `INSERT INTO note_move_audit (user_id, note_id, kind, from_client_id, to_client_id, counts)
         VALUES ($1, $2, 'move', $3, $4, $5::jsonb)`,
        [userId, noteId, from, toClientId, JSON.stringify(counts)],
      );
      return { ok: true, fromClientId: from, counts };
    });
  }

  async undo(userId: string, noteId: string): Promise<UndoOutcome> {
    return withTenant(this.pool, userId, async (c): Promise<UndoOutcome> => {
      const noteRes = await c.query('SELECT client_id, messages FROM notes WHERE id = $1 FOR UPDATE', [noteId]);
      if (noteRes.rows.length === 0) return { ok: false, error: 'note_not_found' };
      const from = (noteRes.rows[0] as { client_id: string }).client_id;
      const messages = (noteRes.rows[0] as { messages: unknown[] | null }).messages;
      const p = await c.query('DELETE FROM promises WHERE note_id = $1 RETURNING id', [noteId]);
      const k = await c.query('DELETE FROM key_dates WHERE note_id = $1 RETURNING id', [noteId]);
      const m = await c.query('DELETE FROM meetings WHERE note_id = $1 RETURNING id', [noteId]);
      // Requirements go too; their inventory matches cascade via the FK (0049 ON DELETE CASCADE).
      const rq = await c.query('DELETE FROM requirements WHERE note_id = $1 RETURNING id', [noteId]);
      await c.query('DELETE FROM notes WHERE id = $1', [noteId]); // extraction log survives (0045, no FK)
      await this.recompute(c, from);
      const counts: NoteMoveCounts = { messages: Array.isArray(messages) ? messages.length : 0, promises: p.rows.length, keyDates: k.rows.length, meetings: m.rows.length, requirements: rq.rows.length };
      await c.query(
        `INSERT INTO note_move_audit (user_id, note_id, kind, from_client_id, to_client_id, counts)
         VALUES ($1, $2, 'undo', $3, NULL, $4::jsonb)`,
        [userId, noteId, from, JSON.stringify(counts)],
      );
      return { ok: true, fromClientId: from, counts };
    });
  }

  private async recompute(c: { query: (q: string, p?: unknown[]) => Promise<{ rows: unknown[] }> }, clientId: string): Promise<void> {
    // [P105 · owner, Prompt 98] last_touched_at = the client's real last contact over the notes it now owns: a chat's
    // last client message, an email's or call's own date, else the moment the note was added (contact-clock.ts).
    // Fallback with no note: the client's own created_at. It was max(created_at) for every kind before.
    const { rows } = await c.query('SELECT source, created_at, messages FROM notes WHERE client_id = $1', [clientId]);
    const notes = (rows as Array<{ source: string; created_at: Date; messages: ImportedMessage[] | null }>).map((r) => ({ source: r.source, createdAt: r.created_at.getTime(), messages: r.messages }));
    const at = clientContactMs(notes, Date.now());
    if (at === null) await c.query('UPDATE clients SET last_touched_at = created_at WHERE id = $1', [clientId]);
    else await c.query('UPDATE clients SET last_touched_at = to_timestamp($2 / 1000.0) WHERE id = $1', [clientId, at]);
  }
}
