import { describe, it, expect } from 'vitest';
import { InMemorySpendLedgerRepository } from '../../adapters/spend/in-memory-spend-ledger-repository.js';
import { InMemoryOpsAlertRepository } from '../../adapters/spend/in-memory-ops-alert-repository.js';
import { COST_ALERT_AED_PER_1000_MESSAGES, JOB_COST_ALERT_AED, SpendService } from './spend-service.js';
import { createCostAlerts } from './cost-alerts.js';

/**
 * [P99-A4 · owner, Prompt 92, 8 Dec] The owner (not the rep) is told when a rep's AI cost passes AED 9 per 1,000
 * messages they are entitled to, and when a single job costs more than AED 30. The alert names the account and the
 * figure. It blocks nothing.
 */
function make(entitled = 10_000) {
  const sent: Array<{ subject: string; text: string }> = [];
  const alerts = createCostAlerts({ opsAlerts: new InMemoryOpsAlertRepository(), send: async (m) => { sent.push(m); }, emailFor: async (u) => `${u}@example.com` });
  const spend = new SpendService(new InMemorySpendLedgerRepository(), async () => 'p:2026-12', { alertAedPerThousand: COST_ALERT_AED_PER_1000_MESSAGES }, () => 0, undefined, (e) => alerts.repOverLine(e), async () => entitled);
  return { sent, alerts, spend };
}

describe('[P99-A4] the owner is alerted about cost; nothing is blocked', () => {
  it('the lines are AED 9 per 1,000 messages and AED 30 for one job', () => {
    expect([COST_ALERT_AED_PER_1000_MESSAGES, JOB_COST_ALERT_AED]).toEqual([9, 30]);
  });
  it('a rep entitled to 10,000 messages: no alert at AED 90, one alert once past it, naming the account and the figure', async () => {
    const { sent, spend } = make(10_000);
    await spend.recordAed('rep1', 'import', 60);
    await spend.recordAed('rep1', 'import', 30); // exactly AED 90: at the line, not past it
    expect(sent).toHaveLength(0);
    await spend.recordAed('rep1', 'import', 0.5);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.subject).toBe('Tovira cost alert: rep1@example.com has passed AED 9 per 1,000 messages');
    expect(sent[0]!.text).toContain('rep1@example.com has an AI cost of AED 90.50 this period.');
    expect(sent[0]!.text).toContain('Their line is AED 90.00: AED 9 for every 1,000 of the 10,000 messages they are entitled to (plan messages plus pack messages).');
    expect(sent[0]!.text).toContain('Nothing was paused or blocked');
  });
  it('it is sent once per rep per period, however far past the line they go', async () => {
    const { sent, spend } = make(1_000);
    for (let i = 0; i < 6; i++) await spend.recordAed('rep1', 'import', 5);
    expect(sent).toHaveLength(1);
  });
  it('packs raise the line: 10,000 plan messages plus a 5,000 pack is AED 135', async () => {
    const { sent, spend } = make(15_000);
    await spend.recordAed('rep1', 'import', 134);
    expect(sent).toHaveLength(0);
    await spend.recordAed('rep1', 'import', 2);
    expect(sent[0]!.text).toContain('Their line is AED 135.00');
  });
  it('NEGATIVE: it blocks nothing. The service has no way to refuse a rep, and the cost past the line is still recorded', async () => {
    const { spend } = make(1_000);
    await spend.recordAed('rep1', 'import', 500);
    await spend.recordAed('rep1', 'import', 500);
    const s = await spend.status('rep1');
    expect(s).toMatchObject({ spentAed: 1000, alertLineAed: 9, state: 'over' });
    expect('canSpend' in spend).toBe(false);
  });
  it('NEGATIVE: a failing alert never fails the recording of a cost', async () => {
    const ledger = new InMemorySpendLedgerRepository();
    const spend = new SpendService(ledger, async () => 'p', undefined, () => 0, undefined, async () => { throw new Error('mail down'); }, async () => 1000);
    await expect(spend.recordAed('rep1', 'import', 50)).resolves.toBeUndefined();
    expect((await ledger.getForPeriod('rep1', 'p')).totalAed).toBe(50);
  });
  it('a single job over AED 30 alerts the owner, naming the account and the figure', async () => {
    const { sent, alerts } = make();
    await alerts.job({ userId: 'rep2', costAed: 30 }); // at the line: not more than it
    expect(sent).toHaveLength(0);
    await alerts.job({ userId: 'rep2', costAed: 41.257, calls: 12 });
    expect(sent).toHaveLength(1);
    expect(sent[0]!.subject).toBe('Tovira cost alert: one job cost AED 41.26 (rep2@example.com)');
    expect(sent[0]!.text).toContain('A single job for rep2@example.com cost AED 41.26, more than the AED 30 line for one job (12 model calls).');
    expect(sent[0]!.text).toContain('Nothing was paused or blocked');
  });
  it('every job over the line alerts (two jobs, two alerts)', async () => {
    const { sent, alerts } = make();
    await alerts.job({ userId: 'rep2', costAed: 31 });
    await alerts.job({ userId: 'rep2', costAed: 32 });
    expect(sent).toHaveLength(2);
  });
});
