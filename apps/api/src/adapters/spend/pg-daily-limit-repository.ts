import type { Pool } from 'pg';
import type { DailyLimitRepository } from '../../ports/daily-limit-repository.js';
import { withTenant } from '../../db/tenant.js';

/** [P99 · owner, Prompt 92] daily_limits (migration 0124). One statement counts and checks, so two taps at once can
 *  never both take the last one. */
export class PgDailyLimitRepository implements DailyLimitRepository {
  constructor(private readonly pool: Pool) {}

  async tryCount(userId: string, day: string, kind: string, limit: number): Promise<boolean> {
    if (limit <= 0) return false;
    return withTenant(this.pool, userId, async (c) => {
      const { rows } = await c.query(
        `INSERT INTO daily_limits (user_id, day, kind, count) VALUES ($1, $2, $3, 1)
         ON CONFLICT (user_id, day, kind) DO UPDATE SET count = daily_limits.count + 1 WHERE daily_limits.count < $4
         RETURNING count`,
        [userId, day, kind, limit],
      );
      return rows.length > 0;
    });
  }

  async count(userId: string, day: string, kind: string): Promise<number> {
    return withTenant(this.pool, userId, async (c) => {
      const { rows } = await c.query(`SELECT count FROM daily_limits WHERE user_id = $1 AND day = $2 AND kind = $3`, [userId, day, kind]);
      return (rows as Array<{ count: number }>)[0]?.count ?? 0;
    });
  }
}
