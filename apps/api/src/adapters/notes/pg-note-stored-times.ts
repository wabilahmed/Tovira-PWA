import type { Pool } from 'pg';
import type { NoteStoredTimes } from '../../ports/note-stored-times.js';
import { withTenant } from '../../db/tenant.js';

/** [P105] Postgres (RLS-scoped): one grouped read, no note text. */
export class PgNoteStoredTimes implements NoteStoredTimes {
  constructor(private readonly pool: Pool) {}
  async latestByClient(userId: string): Promise<Map<string, number>> {
    return withTenant(this.pool, userId, async (c) => {
      const { rows } = await c.query('SELECT client_id, max(created_at) AS latest FROM notes WHERE user_id = $1 GROUP BY client_id', [userId]);
      return new Map((rows as Array<{ client_id: string; latest: Date }>).map((r) => [r.client_id, r.latest.getTime()]));
    });
  }
}
