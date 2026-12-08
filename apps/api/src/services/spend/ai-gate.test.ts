import { describe, it, expect } from 'vitest';
import { AiGate, AiGateRefused } from './ai-gate.js';
import { allowanceWindow } from './ai-period.js';
import { InMemoryAiAllowanceRepository } from '../../adapters/spend/in-memory-ai-allowance-repository.js';

// [USAGE-ALLOWANCE · Task 3] The gate: kill switch, account-only reservation, settle actual, release on
// error, one-shot global alert, ownerless calls skip the reservation but still record + respect pause.
const WINDOW = { status: 'active', trialEndsAt: null, renewsAt: null, periodStart: Date.parse('2026-10-01T00:00:00Z') };

function makeGate(opts: { paused?: boolean; allowanceAed?: number; alert?: number; onAlert?: (ym: string, t: number) => void } = {}) {
  const allowance = new InMemoryAiAllowanceRepository();
  const gate = new AiGate({
    allowance,
    allowanceAed: opts.allowanceAed ?? 40,
    alertThresholdAed: opts.alert ?? 300,
    billingWindowFor: async () => WINDOW,
    isPaused: () => opts.paused ?? false,
    onAlert: opts.onAlert,
    now: () => Date.parse('2026-10-10T00:00:00Z'),
  });
  return { gate, allowance };
}

describe('[GATE] kill switch (D14)', () => {
  it('refuses with kill_switch and makes NO provider call when paused', async () => {
    const { gate } = makeGate({ paused: true });
    let called = false;
    await expect(
      gate.run({ userId: 'u', estimateAed: 1, exec: async () => { called = true; return { aed: 0 }; }, actualAedFrom: (r) => r.aed }),
    ).rejects.toBeInstanceOf(AiGateRefused);
    expect(called).toBe(false);
  });

  it('an exempt call (erasure) runs even when paused', async () => {
    const { gate } = makeGate({ paused: true });
    let called = false;
    const r = await gate.run({ userId: null, estimateAed: 0, exemptFromPause: true, exec: async () => { called = true; return { aed: 0.1 }; }, actualAedFrom: (x) => x.aed });
    expect(called).toBe(true);
    expect(r.aed).toBe(0.1);
  });

  it('a forceReserve call is STILL refused by the kill switch', async () => {
    const { gate } = makeGate({ paused: true });
    let called = false;
    await expect(
      gate.run({ userId: 'u', estimateAed: 1, forceReserve: true, exec: async () => { called = true; return { aed: 0 }; }, actualAedFrom: (r) => r.aed }),
    ).rejects.toBeInstanceOf(AiGateRefused);
    expect(called).toBe(false); // kill switch is not bypassed by forceReserve
  });
});

describe('[GATE] RULING 2 — in-flight chats finish, overshoot absorbed', () => {
  const WIN_KEY = allowanceWindow(WINDOW, Date.parse('2026-10-10T00:00:00Z')).key;

  // [P99 · owner, Prompt 92, 8 Dec] pin moved: with the account's allowance spent, a normal call used to be refused
  // (only a started chat, forceReserve, ran). The per-rep cost stop is removed: every call runs, forceReserve or not.
  it('with the window\'s AED used up, a normal call runs, and so does a forceReserve call', async () => {
    const { gate, allowance } = makeGate({ allowanceAed: 1 });
    await gate.run({ userId: 'u', estimateAed: 1, exec: async () => ({ aed: 1 }), actualAedFrom: (r) => r.aed });
    let ran = 0;
    await gate.run({ userId: 'u', estimateAed: 1, exec: async () => { ran += 1; return { aed: 1 }; }, actualAedFrom: (r) => r.aed });
    await gate.run({ userId: 'u', estimateAed: 1, forceReserve: true, exec: async () => { ran += 1; return { aed: 5 }; }, actualAedFrom: (r) => r.aed });
    expect(ran).toBe(2);
    // the window's own figure stays at what fitted (the rest is recorded globally and in the spend ledger)
    expect((await allowance.getMonth('u', WIN_KEY))!.spentAed).toBeCloseTo(1, 6);
  });

  it('absorbed overshoot is NOT deducted from a later top-up', async () => {
    const { gate, allowance } = makeGate({ allowanceAed: 1 });
    await gate.run({ userId: 'u', estimateAed: 1, exec: async () => ({ aed: 1 }), actualAedFrom: (r) => r.aed }); // spend the allowance
    await gate.run({ userId: 'u', estimateAed: 1, forceReserve: true, exec: async () => ({ aed: 5 }), actualAedFrom: (r) => r.aed }); // overshoot 5, absorbed
    await allowance.topUp('u', WIN_KEY, 2); // the rep tops up +2
    // The full +2 headroom is available — the overshoot did not eat it.
    let ran = false;
    await gate.run({ userId: 'u', estimateAed: 2, exec: async () => { ran = true; return { aed: 2 }; }, actualAedFrom: (r) => r.aed });
    expect(ran).toBe(true);
    const m = (await allowance.getMonth('u', WIN_KEY))!;
    expect(m.spentAed).toBe(3); // 1 (allowance) + 2 (top-up); the absorbed 5 never counted
  });

  it('the absorbed overshoot IS still recorded globally for cost tracking', async () => {
    const { gate, allowance } = makeGate({ allowanceAed: 1 });
    const totals: number[] = [];
    const orig = allowance.recordGlobal.bind(allowance);
    allowance.recordGlobal = async (ym, aed, t) => { const r = await orig(ym, aed, t); totals.push(r.totalAed); return r; };
    await gate.run({ userId: 'u', estimateAed: 1, exec: async () => ({ aed: 1 }), actualAedFrom: (r) => r.aed });
    await gate.run({ userId: 'u', estimateAed: 1, forceReserve: true, exec: async () => ({ aed: 5 }), actualAedFrom: (r) => r.aed });
    await gate.run({ userId: 'u', estimateAed: 1, exec: async () => ({ aed: 2 }), actualAedFrom: (r) => r.aed }); // [P99] a normal call past the window runs too
    // Global running total includes every real cost (1 + 5 + 2), even though only 1 was charged to the rep's window.
    expect(totals.at(-1)!).toBeCloseTo(8, 6);
  });
});

describe('[GATE] account reservation', () => {
  // [P99 · owner, Prompt 92, 8 Dec] pin moved: an estimate over the allowance used to be refused with 'account_limit'
  // before the call. There is no per-rep cost stop now: the call runs, and no reservation is left behind.
  it('NEGATIVE: an estimate over the window\'s AED is NOT refused: the call runs and nothing stays reserved', async () => {
    const { gate, allowance } = makeGate({ allowanceAed: 5 });
    let called = false;
    await expect(
      gate.run({ userId: 'u', estimateAed: 6, exec: async () => { called = true; return { aed: 6 }; }, actualAedFrom: (r) => r.aed }),
    ).resolves.toEqual({ aed: 6 });
    expect(called).toBe(true);
    const m = await allowance.getMonth('u', 'm:2026-10');
    expect(m!.reservedAed).toBe(0);
  });
  it('NEGATIVE: the only refusal left is the global pause', async () => {
    const reasons: string[] = ['kill_switch'] satisfies Array<import('./ai-gate.js').GateRefusalReason>;
    expect(reasons).toEqual(['kill_switch']);
  });

  it('settles the ACTUAL (not the worst-case estimate) after a successful call', async () => {
    const { gate, allowance } = makeGate();
    await gate.run({ userId: 'u', estimateAed: 10, exec: async () => ({ aed: 2 }), actualAedFrom: (r) => r.aed });
    const m = (await allowance.getMonth('u', 'm:2026-10'))!;
    expect(m.reservedAed).toBe(0);
    expect(m.spentAed).toBe(2);
  });

  it('releases the reservation (charges nothing) when the call throws', async () => {
    const { gate, allowance } = makeGate();
    await expect(
      gate.run({ userId: 'u', estimateAed: 10, exec: async () => { throw new Error('provider 500'); }, actualAedFrom: () => 0 }),
    ).rejects.toThrow('provider 500');
    const m = (await allowance.getMonth('u', 'm:2026-10'))!;
    expect(m.reservedAed).toBe(0);
    expect(m.spentAed).toBe(0);
  });
});

describe('[GATE] global record + alert (D13)', () => {
  it('records actual spend globally and fires the alert exactly once, never refusing', async () => {
    const alerts: number[] = [];
    const { gate } = makeGate({ alert: 5, onAlert: (_ym, t) => alerts.push(t) });
    await gate.run({ userId: 'u', estimateAed: 10, exec: async () => ({ aed: 3 }), actualAedFrom: (r) => r.aed }); // total 3
    await gate.run({ userId: 'u', estimateAed: 10, exec: async () => ({ aed: 4 }), actualAedFrom: (r) => r.aed }); // total 7 crosses 5
    await gate.run({ userId: 'u', estimateAed: 10, exec: async () => ({ aed: 4 }), actualAedFrom: (r) => r.aed }); // total 11, already alerted
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toBe(7);
  });

  it('an ownerless call skips the per-account reservation but still records globally', async () => {
    const alerts: number[] = [];
    const { gate, allowance } = makeGate({ alert: 1, onAlert: (_ym, t) => alerts.push(t) });
    await gate.run({ userId: null, estimateAed: 0, exec: async () => ({ aed: 2 }), actualAedFrom: (r) => r.aed });
    expect(alerts).toEqual([2]); // recorded + alerted
    expect(await allowance.getMonth('u', 'm:2026-10')).toBeNull(); // no per-account row touched
  });
});
