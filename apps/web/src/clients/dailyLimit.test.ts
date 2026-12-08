import { describe, it, expect, vi, afterEach } from 'vitest';
import { ClientsClient, isDailyLimit } from './clientsClient.js';

/**
 * [P99 · owner, Prompt 92, 8 Dec] The two daily limits (50 follow-up drafts, 200 brief opens) reach the screen as the
 * server's own kind line, never as a generic failure and never as the paid lock.
 */
afterEach(() => vi.unstubAllGlobals());
const answer = (status: number, body: unknown) => vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })));

describe('[P99-C] a daily limit, on the client', () => {
  it('a 429 on a follow-up draft carries the server\'s line', async () => {
    answer(429, { error: 'daily_limit', message: "You've drafted 50 follow-ups today, the most for one day. It resets tomorrow." });
    const r = await new ClientsClient('').draftFollowUp('n1');
    expect(isDailyLimit(r)).toBe(true);
    expect(r).toEqual({ dailyLimit: "You've drafted 50 follow-ups today, the most for one day. It resets tomorrow." });
  });
  it('a 429 on a brief carries the server\'s line', async () => {
    answer(429, { error: 'daily_limit', message: "You've opened 200 briefs today, the most for one day. It resets tomorrow." });
    expect(await new ClientsClient('').getBrief('c1')).toEqual({ dailyLimit: "You've opened 200 briefs today, the most for one day. It resets tomorrow." });
  });
  it('with no line from the server it still says it resets tomorrow', async () => {
    answer(429, {});
    expect(await new ClientsClient('').draftFollowUp('n1')).toEqual({ dailyLimit: "You've reached today's limit. It resets tomorrow." });
  });
  it('NEGATIVE: a draft, a locked answer and a failure are not daily limits', () => {
    for (const v of ['a draft', null, undefined, { status: 'locked' }, Symbol('x')]) expect(isDailyLimit(v)).toBe(false);
  });
});
