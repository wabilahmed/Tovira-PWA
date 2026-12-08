import { describe, it, expect } from 'vitest';
import { SpendService } from './spend-service.js';
import { InMemorySpendLedgerRepository } from '../../adapters/spend/in-memory-spend-ledger-repository.js';
import { InMemorySpendOverrideRepository } from '../../adapters/spend/in-memory-spend-override-repository.js';

/**
 * [P99 · owner, Prompt 92, 8 Dec] Pins moved. This file used to pin the per-rep spending failsafe: state ok / warn /
 * capped, `canSpend` false once capped, the 80% warning, an ops override that "uncapped" a rep, and a tighter trial
 * cap. The owner removed the per-rep AI cost stop entirely: "A rep is limited only by their messages." So the service
 * now only RECORDS what a rep's calls cost and tells the owner when the cost passes the alert line (AED 9 per 1,000
 * messages the rep is entitled to). The recording tests are unchanged; the cap tests are replaced by their opposites.
 */
const SONNET = 'claude-sonnet-5';
// A period key fixed for one rep so the test controls the window.
const period = async () => 'p:2026-09';

function make(entitledMessages = 5000) { // 5,000 messages → an alert line of AED 45
  const ledger = new InMemorySpendLedgerRepository();
  const alerts: Array<{ userId: string; periodKey: string; spentAed: number; alertLineAed: number; entitledMessages: number; dominantClass: string | null }> = [];
  const overrides = new InMemorySpendOverrideRepository();
  const svc = new SpendService(ledger, period, { alertAedPerThousand: 9 }, () => 0, (u, pk) => overrides.effectiveCap(u, pk), async (e) => { alerts.push(e); }, async () => entitledMessages);
  return { ledger, svc, alerts, overrides };
}

describe('SpendService: records what a rep\'s Claude calls cost', () => {
  it('records a Claude call as AED into the rep\'s current period', async () => {
    const { svc } = make();
    // 1,000,000 input tokens · Sonnet 5 $2/MTok = $2 → ×3.6725 = AED 7.345
    await svc.record('rep-A', 'extraction', SONNET, { inputTokens: 1_000_000, outputTokens: 0 });
    const s = await svc.status('rep-A');
    expect(s.spentAed).toBeCloseTo(7.345, 3);
    expect(s.periodKey).toBe('p:2026-09');
  });

  it('sums across cost classes and reports the dominant one', async () => {
    const { svc } = make();
    await svc.recordAed('rep-A', 'recall', 5);
    await svc.recordAed('rep-A', 'extraction', 20);
    await svc.recordAed('rep-A', 'import', 3);
    const s = await svc.status('rep-A');
    expect(s.spentAed).toBeCloseTo(28, 6);
    expect(s.dominantClass).toBe('extraction');
  });

  it('never records embedding/transcription (only the caller\'s Claude classes) and ignores zero cost', async () => {
    const { svc, ledger } = make();
    await svc.record('rep-A', 'extraction', SONNET, { inputTokens: 0, outputTokens: 0 });
    expect((await ledger.getForPeriod('rep-A', 'p:2026-09')).totalAed).toBe(0);
  });

  it('isolates reps: one rep\'s cost never counts against another', async () => {
    const { svc } = make();
    await svc.recordAed('rep-A', 'extraction', 50);
    expect((await svc.status('rep-B')).spentAed).toBe(0);
    expect((await svc.status('rep-B')).state).toBe('ok');
  });
});

describe('[P99-A] SpendService stops nothing', () => {
  it('NEGATIVE: there is no canSpend, and no "capped" or "warn" state: only ok, or over the alert line', async () => {
    const { svc } = make(5000);
    expect('canSpend' in svc).toBe(false);
    await svc.recordAed('rep-A', 'extraction', 30);
    expect((await svc.status('rep-A')).state).toBe('ok');
    await svc.recordAed('rep-A', 'extraction', 15); // exactly at the line (AED 45)
    expect((await svc.status('rep-A')).state).toBe('ok');
    await svc.recordAed('rep-A', 'extraction', 500); // far past it: still recorded, nothing refused
    expect(await svc.status('rep-A')).toMatchObject({ spentAed: 545, alertLineAed: 45, state: 'over' });
  });

  it('NEGATIVE: a trial period has no tighter line of its own: the line is always AED 9 per 1,000 entitled messages', async () => {
    const ledger = new InMemorySpendLedgerRepository();
    const trial = new SpendService(ledger, async () => 't:1791072000000', { alertAedPerThousand: 9 }, () => 0, undefined, undefined, async () => 5000);
    expect((await trial.status('rep')).alertLineAed).toBe(45);
  });
});

describe('[P99-A4] the owner alert line', () => {
  it('fires exactly once, on the call that first passes the line', async () => {
    const { svc, alerts } = make(5000); // line at AED 45
    await svc.recordAed('rep-A', 'extraction', 30);
    expect(alerts).toHaveLength(0);
    await svc.recordAed('rep-A', 'extraction', 16); // 46 > 45: the crossing call
    expect(alerts).toHaveLength(1);
    await svc.recordAed('rep-A', 'recall', 5); // already over: no second alert
    expect(alerts).toHaveLength(1);
  });

  it('the alert names the rep, the cost, the line, the messages, the period and the dominant cost class', async () => {
    const { svc, alerts } = make(5000);
    await svc.recordAed('rep-A', 'import', 50);
    expect(alerts[0]).toMatchObject({ userId: 'rep-A', periodKey: 'p:2026-09', dominantClass: 'import', alertLineAed: 45, entitledMessages: 5000 });
    expect(alerts[0]!.spentAed).toBeCloseTo(50, 6);
  });

  it('NEGATIVE: does not fire while the cost stays at or below the line', async () => {
    const { svc, alerts } = make(5000);
    await svc.recordAed('rep-A', 'recall', 45);
    expect(alerts).toHaveLength(0);
  });

  it('ops can set a different line for one rep and period; it is scoped to that period', async () => {
    const { svc, overrides } = make(5000);
    await svc.recordAed('rep-A', 'import', 50);
    expect((await svc.status('rep-A')).state).toBe('over');
    await overrides.set({ userId: 'rep-A', periodKey: 'other-period', capAed: 200, raisedBy: 'ops', reason: 'x' });
    expect((await svc.status('rep-A')).alertLineAed).toBe(45); // another period's line does not apply
    await overrides.set({ userId: 'rep-A', periodKey: 'p:2026-09', capAed: 90, raisedBy: 'ops', reason: 'onboarding a large brokerage' });
    expect(await svc.status('rep-A')).toMatchObject({ alertLineAed: 90, state: 'ok' });
  });

  it('the report gives each rep\'s cost against their line, dearest first', async () => {
    const { svc } = make(5000);
    await svc.recordAed('rep-A', 'import', 10);
    await svc.recordAed('rep-B', 'import', 60);
    const rows = await svc.report(['rep-A', 'rep-B']);
    expect(rows.map((r) => [r.userId, r.spentAed, r.alertLineAed, r.state])).toEqual([['rep-B', 60, 45, 'over'], ['rep-A', 10, 45, 'ok']]);
  });
});
