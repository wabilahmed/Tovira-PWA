import { describe, it, expect } from 'vitest';
import { AllowanceStatusService } from './allowance-status.js';
import { InMemoryAiAllowanceRepository } from '../../adapters/spend/in-memory-ai-allowance-repository.js';

/**
 * [P99 · owner, Prompt 92, 8 Dec] Pins moved. This file used to pin the AED meter: a percentage rounded down, never
 * 100% until AI "actually stops", `exhausted` when spent + reserved left no headroom, the sticky 100% after a refused
 * call, and a top-up clearing it. The owner removed the per-rep AI cost stop, so there is no stopped state to derive
 * from the AED figures: the status keeps them as bookkeeping only, and a rep is limited by messages alone.
 */
const WINDOW = { status: 'active', trialEndsAt: null, renewsAt: null, periodStart: Date.parse('2026-10-01T00:00:00Z') };

function make(allowance: InMemoryAiAllowanceRepository, allowanceAed = 40) {
  return new AllowanceStatusService({ allowance, allowanceAed, billingWindowFor: async () => WINDOW, now: () => Date.parse('2026-10-10T00:00:00Z') });
}

async function seed(spent: number, topup = 0): Promise<InMemoryAiAllowanceRepository> {
  const repo = new InMemoryAiAllowanceRepository();
  await repo.ensureMonth('u', 'm:2026-10', WINDOW.periodStart, 40);
  if (topup) await repo.topUp('u', 'm:2026-10', topup);
  if (spent) { const r = await repo.reserve('u', 'm:2026-10', spent, Date.now() + 1000); await repo.settle('u', r.reservationId!, spent); }
  return repo;
}

describe('[P99] allowance status: AED is bookkeeping, messages are the limit', () => {
  it('keeps the window\'s AED figures (spent, available) for the owner\'s cost report', async () => {
    const s = await make(await seed(25, 10)).status('u');
    expect([s.allowanceAed, s.topupAed, s.spentAed, s.availableAed]).toEqual([40, 10, 25, 50]);
  });

  it('NEGATIVE: there is no percentage and no stopped state, whatever was spent', async () => {
    for (const spent of [0.2, 39.9, 40]) {
      const s = await make(await seed(spent)).status('u');
      expect('percentUsed' in s || 'rawPercentUsed' in s || 'exhausted' in s).toBe(false);
    }
    expect('isExhausted' in make(await seed(40))).toBe(false);
  });

  it('NEGATIVE: with the AED window fully used, a rep with messages left may still read a chat', async () => {
    const svc = make(await seed(40));
    const r = await svc.canRead('u', 500);
    expect(r).toMatchObject({ ok: true, messagesLeft: 10_000 });
  });

  it('NEGATIVE: a call that did not fit the AED window leaves no mark a rep can hit', async () => {
    const repo = new InMemoryAiAllowanceRepository();
    await repo.ensureMonth('u', 'm:2026-10', WINDOW.periodStart, 40);
    expect((await repo.reserve('u', 'm:2026-10', 50, Date.now() + 1000)).ok).toBe(false); // 50 does not fit 40
    const svc = make(repo);
    expect((await svc.status('u')).messagesExhausted).toBe(false);
    expect((await svc.canRead('u', 10_000)).ok).toBe(true);
  });

  it('messages are the limit: a chat bigger than what is left may not be read; one that fits may', async () => {
    const svc = make(await seed(0));
    expect(await svc.chargeMessages('u', 'n1', 9_900)).toBe(true);
    expect((await svc.canRead('u', 101)).ok).toBe(false);
    expect((await svc.canRead('u', 100)).ok).toBe(true);
    expect(await svc.chargeMessages('u', 'n2', 100)).toBe(true);
    const s = await svc.status('u');
    expect([s.messagesLeft, s.messagesExhausted]).toEqual([0, true]);
    expect(await svc.chargeMessages('u', 'n3', 1)).toBe(false); // a note (1 message) waits
  });
});
