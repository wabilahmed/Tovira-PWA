import type { DailyLimitRepository } from '../../ports/daily-limit-repository.js';
import { zonedTodayIso } from '../time/zone.js';

/**
 * [P99 · owner, Prompt 92, 8 Dec] Daily limits. They guard against misuse; they are not sales limits. A rep may draft
 * 50 follow-ups and open 200 briefs in one day (their own day, in their time zone). At the limit the rep is told
 * kindly, and that it resets tomorrow. Never a currency, never a word about cost.
 */
export type DailyLimitKind = 'follow_up_draft' | 'brief_open';

export const DAILY_LIMITS: Record<DailyLimitKind, number> = { follow_up_draft: 50, brief_open: 200 };

export const DAILY_LIMIT_MESSAGE: Record<DailyLimitKind, string> = {
  follow_up_draft: `You've drafted ${DAILY_LIMITS.follow_up_draft} follow-ups today, the most for one day. It resets tomorrow.`,
  brief_open: `You've opened ${DAILY_LIMITS.brief_open} briefs today, the most for one day. It resets tomorrow.`,
};

export interface DailyLimitDeps {
  repo: DailyLimitRepository;
  /** The rep's IANA time zone: the day is the rep's own. */
  timezoneFor: (userId: string) => Promise<string>;
  now?: () => number;
  limits?: Partial<Record<DailyLimitKind, number>>;
}

export class DailyLimitService {
  constructor(private readonly deps: DailyLimitDeps) {}

  private async day(userId: string): Promise<string> {
    const nowMs = (this.deps.now ?? Date.now)();
    const tz = await this.deps.timezoneFor(userId).catch(() => 'UTC');
    try { return zonedTodayIso(tz, new Date(nowMs)); } catch { return new Date(nowMs).toISOString().slice(0, 10); }
  }

  /** Count one more of `kind` for the rep today. False when today's limit is already reached (nothing is counted). */
  async take(userId: string, kind: DailyLimitKind): Promise<boolean> {
    return this.deps.repo.tryCount(userId, await this.day(userId), kind, this.deps.limits?.[kind] ?? DAILY_LIMITS[kind]);
  }

  /** How many of `kind` the rep has used today. */
  async used(userId: string, kind: DailyLimitKind): Promise<number> {
    return this.deps.repo.count(userId, await this.day(userId), kind);
  }
}
