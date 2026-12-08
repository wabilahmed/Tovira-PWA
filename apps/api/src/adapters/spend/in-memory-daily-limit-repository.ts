import type { DailyLimitRepository } from '../../ports/daily-limit-repository.js';

export class InMemoryDailyLimitRepository implements DailyLimitRepository {
  private readonly counts = new Map<string, number>();
  private key(userId: string, day: string, kind: string): string { return `${userId}|${day}|${kind}`; }

  async tryCount(userId: string, day: string, kind: string, limit: number): Promise<boolean> {
    const k = this.key(userId, day, kind);
    const n = this.counts.get(k) ?? 0;
    if (n >= limit) return false;
    this.counts.set(k, n + 1);
    return true;
  }

  async count(userId: string, day: string, kind: string): Promise<number> {
    return this.counts.get(this.key(userId, day, kind)) ?? 0;
  }
}
