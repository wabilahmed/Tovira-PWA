import { describe, it, expect } from 'vitest';
import { InMemoryDailyLimitRepository } from '../../adapters/spend/in-memory-daily-limit-repository.js';
import { DAILY_LIMITS, DAILY_LIMIT_MESSAGE, DailyLimitService } from './daily-limits.js';

/** [P99 · owner, Prompt 92] 50 follow-up drafts and 200 brief opens a day per rep; the count resets on the rep's next day. */
function make(tz = 'Asia/Dubai') {
  let nowMs = Date.parse('2026-12-08T08:00:00Z');
  const svc = new DailyLimitService({ repo: new InMemoryDailyLimitRepository(), timezoneFor: async () => tz, now: () => nowMs });
  return { svc, set: (iso: string) => { nowMs = Date.parse(iso); } };
}

describe('[P99-C] daily limits', () => {
  it('the limits are 50 follow-up drafts and 200 brief opens', () => {
    expect(DAILY_LIMITS).toEqual({ follow_up_draft: 50, brief_open: 200 });
  });
  it('the 50th draft is allowed; NEGATIVE: the 51st is not, and is not counted', async () => {
    const { svc } = make();
    for (let i = 0; i < 50; i++) expect(await svc.take('u1', 'follow_up_draft')).toBe(true);
    expect(await svc.take('u1', 'follow_up_draft')).toBe(false);
    expect(await svc.used('u1', 'follow_up_draft')).toBe(50);
  });
  it('the 200th brief is allowed; NEGATIVE: the 201st is not', async () => {
    const { svc } = make();
    for (let i = 0; i < 200; i++) expect(await svc.take('u1', 'brief_open')).toBe(true);
    expect(await svc.take('u1', 'brief_open')).toBe(false);
  });
  it('it resets the next day, and the day is the rep\'s own (Dubai turns over at 20:00 UTC)', async () => {
    const { svc, set } = make('Asia/Dubai');
    for (let i = 0; i < 50; i++) await svc.take('u1', 'follow_up_draft');
    set('2026-12-08T19:59:00Z'); // still 8 Dec in Dubai
    expect(await svc.take('u1', 'follow_up_draft')).toBe(false);
    set('2026-12-08T20:01:00Z'); // 9 Dec in Dubai
    expect(await svc.take('u1', 'follow_up_draft')).toBe(true);
  });
  it('NEGATIVE: one rep reaching a limit does not touch another rep, or the other limit', async () => {
    const { svc } = make();
    for (let i = 0; i < 50; i++) await svc.take('u1', 'follow_up_draft');
    expect(await svc.take('u2', 'follow_up_draft')).toBe(true);
    expect(await svc.take('u1', 'brief_open')).toBe(true);
  });
  it('the words are kind, say it resets tomorrow, and never mention money', () => {
    for (const m of Object.values(DAILY_LIMIT_MESSAGE)) {
      expect(m).toMatch(/It resets tomorrow\.$/);
      expect(m).not.toMatch(/AED|USD|\$|cost|spend|allowance|price|pay/i);
      expect(m).not.toContain('—');
    }
    expect(DAILY_LIMIT_MESSAGE.follow_up_draft).toBe("You've drafted 50 follow-ups today, the most for one day. It resets tomorrow.");
    expect(DAILY_LIMIT_MESSAGE.brief_open).toBe("You've opened 200 briefs today, the most for one day. It resets tomorrow.");
  });
});
