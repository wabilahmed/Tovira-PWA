import { describe, it, expect } from 'vitest';
import { COST_ALERT_AED_PER_1000_MESSAGES, SpendService } from './spend-service.js';
import { InMemorySpendLedgerRepository } from '../../adapters/spend/in-memory-spend-ledger-repository.js';

/**
 * [P99 · owner, Prompt 92, 8 Dec] Pins moved. This file pinned "the ledger failsafe matches the gate" (P83): the
 * failsafe flagged at AED 60 a month plus the AED headroom the rep's packs added, and a trial kept its own failsafe.
 * The owner removed both the gate's per-rep stop and the failsafe. What remains is one line, for the owner's alert
 * only: AED 9 per 1,000 messages the rep is entitled to, plan messages plus pack messages. Nothing stops at it.
 */
const svcFor = (entitled: number, periodKey = 'p:2026-11') =>
  new SpendService(new InMemorySpendLedgerRepository(), async () => periodKey, { alertAedPerThousand: COST_ALERT_AED_PER_1000_MESSAGES }, () => 0, undefined, undefined, async () => entitled);

describe('[P99] one alert line, from the messages the rep is entitled to', () => {
  it('the line is AED 9 per 1,000 messages: 10,000 messages is AED 90', async () => {
    expect(COST_ALERT_AED_PER_1000_MESSAGES).toBe(9);
    expect((await svcFor(10_000).status('u')).alertLineAed).toBe(90);
  });
  it('a pack raises the line by AED 9 per 1,000 of its messages', async () => {
    const svc = svcFor(11_500); // 10,000 plan + a 1,500 pack
    await svc.recordAed('u', 'extraction', 100);
    const s = await svc.status('u');
    expect([s.alertLineAed, s.state]).toEqual([103.5, 'ok']);
  });
  it('NEGATIVE: with no pack, AED 90.01 is over the line and AED 90 is not; neither is stopped', async () => {
    const svc = svcFor(10_000);
    await svc.recordAed('u', 'extraction', 90);
    expect((await svc.status('u')).state).toBe('ok');
    await svc.recordAed('u', 'extraction', 0.01);
    expect((await svc.status('u')).state).toBe('over');
    await svc.recordAed('u', 'extraction', 1000); // still recorded
    expect((await svc.status('u')).spentAed).toBeCloseTo(1090.01, 6);
  });
  it('NEGATIVE: a trial period has no line of its own: 5,000 trial messages is AED 45', async () => {
    expect((await svcFor(5000, 't:123').status('u')).alertLineAed).toBe(45);
  });
});
