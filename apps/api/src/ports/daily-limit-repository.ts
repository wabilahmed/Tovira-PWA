/**
 * [P99 · owner, Prompt 92] Counts per rep, per day, per kind, for the daily limits that guard against misuse.
 */
export interface DailyLimitRepository {
  /** Count one more for (rep, day, kind) unless `limit` is already reached. True when it was counted. Atomic. */
  tryCount(userId: string, day: string, kind: string, limit: number): Promise<boolean>;
  /** How many were counted for (rep, day, kind). */
  count(userId: string, day: string, kind: string): Promise<number>;
}
