import { describe, it, expect } from 'vitest';
import { currentPlan, quotePlanChange, yearMonthIndex, type PlanQuote, type PlanRefusal, type QuoteInput } from './plan-change.js';
import type { SubscriptionRecord } from '../../ports/billing.js';

/**
 * [P96 · owner, Prompt 91, 30 Nov] The rules for changing a plan (section 2 of the prompt), as numbers.
 */
const START = Date.UTC(2026, 10, 28, 14, 3); // 28 Nov 2026 14:03 UTC
const MONTH_END = Date.UTC(2026, 11, 28, 14, 3);
const YEAR_END = Date.UTC(2027, 10, 28, 14, 3);
const monthly = (over: Partial<QuoteInput>): QuoteInput => ({ current: { messages: 5000, interval: 'month' }, hasPending: false, periodStart: START, periodEnd: MONTH_END, nowMs: START + 5 * 86_400_000, to: { messages: 10_000, interval: 'month' }, startNow: true, ...over });
const yearly = (over: Partial<QuoteInput>): QuoteInput => ({ current: { messages: 10_000, interval: 'year' }, hasPending: false, periodStart: START, periodEnd: YEAR_END, nowMs: START + 5 * 86_400_000, to: { messages: 20_000, interval: 'year' }, startNow: true, ...over });
const ok = (q: PlanQuote | PlanRefusal): PlanQuote => { if (!q.ok) throw new Error(q.message); return q; };

describe('[P96] monthly plan: raising the number', () => {
  it('Start now: the full difference between the new and old monthly price, the extra messages now, the new price from the renewal', () => {
    const q = ok(quotePlanChange(monthly({})));
    expect(q).toMatchObject({ kind: 'raise_now', fromPriceCents: 3400, toPriceCents: 4900, chargeNowCents: 1500, messagesAddedNow: 5000, messagesFrom: null, priceFrom: MONTH_END });
  });
  it('NEGATIVE: no day-based proration: the same charge on the first day and on the last', () => {
    const first = ok(quotePlanChange(monthly({ nowMs: START + 1000 })));
    const last = ok(quotePlanChange(monthly({ nowMs: MONTH_END - 1000 })));
    expect([first.chargeNowCents, last.chargeNowCents]).toEqual([1500, 1500]);
  });
  it('Start next month: no charge now, nothing added now, the new number and price from the next renewal', () => {
    const q = ok(quotePlanChange(monthly({ startNow: false })));
    expect(q).toMatchObject({ kind: 'raise_next', chargeNowCents: 0, messagesAddedNow: 0, messagesFrom: MONTH_END, priceFrom: MONTH_END, toPriceCents: 4900 });
  });
});

describe('[P96] monthly plan: lowering the number', () => {
  it('this month stays as it is; the lower number and price apply from the next renewal, whatever the checkbox says', () => {
    for (const startNow of [true, false]) {
      const q = ok(quotePlanChange(monthly({ current: { messages: 10_000, interval: 'month' }, to: { messages: 5000, interval: 'month' }, startNow })));
      expect(q).toMatchObject({ kind: 'lower', chargeNowCents: 0, messagesAddedNow: 0, messagesFrom: MONTH_END, priceFrom: MONTH_END, fromPriceCents: 4900, toPriceCents: 3400 });
    }
  });
  it('NEGATIVE: no refund and no negative charge, ever', () => {
    for (let to = 1000; to <= 50_000; to += 700) {
      const q = quotePlanChange(monthly({ current: { messages: 25_000, interval: 'month' }, to: { messages: to - (to % 100), interval: 'month' } }));
      expect(q.ok && q.chargeNowCents >= 0).toBe(true);
    }
  });
});

describe('[P96] yearly plan', () => {
  it('the month of the year: 0 in the first month, 11 in the last', () => {
    expect(yearMonthIndex(START, START + 1000)).toBe(0);
    expect(yearMonthIndex(START, Date.UTC(2026, 11, 28, 0, 0))).toBe(1); // the refill day itself
    expect(yearMonthIndex(START, Date.UTC(2026, 11, 27, 23, 59))).toBe(0);
    expect(yearMonthIndex(START, Date.UTC(2027, 4, 2))).toBe(5);
    expect(yearMonthIndex(START, YEAR_END - 1000)).toBe(11);
  });
  it('raise, Start now, at several points in the year: the yearly difference for the months left, counting this one', () => {
    // 10,000 to 20,000: USD 790 less USD 490 = USD 300 a year, USD 25 a month
    const at = (nowMs: number) => ok(quotePlanChange(yearly({ nowMs })));
    expect(at(START + 1000)).toMatchObject({ kind: 'raise_now', chargeNowCents: 30_000, monthsCharged: 12, messagesAddedNow: 10_000, priceFrom: YEAR_END });
    expect(at(Date.UTC(2027, 1, 10))).toMatchObject({ chargeNowCents: 25_000, monthsCharged: 10 }); // third month
    expect(at(Date.UTC(2027, 4, 2))).toMatchObject({ chargeNowCents: 17_500, monthsCharged: 7 });
    expect(at(YEAR_END - 1000)).toMatchObject({ chargeNowCents: 2500, monthsCharged: 1 });
  });
  it('raise, Start next month: the months left after this one; the messages rise at the next monthly refill', () => {
    const q = ok(quotePlanChange(yearly({ nowMs: Date.UTC(2027, 4, 2), startNow: false })));
    expect(q).toMatchObject({ kind: 'raise_next', chargeNowCents: 15_000, monthsCharged: 6, messagesAddedNow: 0, messagesFrom: Date.UTC(2027, 4, 28), priceFrom: YEAR_END });
    const lastMonth = ok(quotePlanChange(yearly({ nowMs: YEAR_END - 1000, startNow: false })));
    expect(lastMonth).toMatchObject({ kind: 'raise_next', chargeNowCents: 0, monthsCharged: 0, messagesFrom: YEAR_END });
  });
  it('every yearly raise, at every level and month, is a whole number of cents', () => {
    for (let to = 1100; to <= 50_000; to += 1300) {
      for (let m = 0; m < 12; m++) {
        const q = ok(quotePlanChange(yearly({ current: { messages: 1000, interval: 'year' }, to: { messages: to, interval: 'year' }, nowMs: Date.UTC(2026, 10 + m, 29) })));
        expect(Number.isInteger(q.chargeNowCents)).toBe(true);
        expect(q.chargeNowCents).toBe(((to - 1000) / 100) * 25 * (12 - m));
      }
    }
  });
  it('lower: nothing changes until the yearly renewal', () => {
    const q = ok(quotePlanChange(yearly({ to: { messages: 5000, interval: 'year' } })));
    expect(q).toMatchObject({ kind: 'lower', chargeNowCents: 0, messagesFrom: YEAR_END, priceFrom: YEAR_END, toPriceCents: 34_000 });
  });
});

describe('[P96] switching between monthly and yearly', () => {
  it('monthly to yearly: at the end of the current month, at the same number of messages, nothing charged now', () => {
    const q = ok(quotePlanChange(monthly({ to: { messages: 5000, interval: 'year' } })));
    expect(q).toMatchObject({ kind: 'switch_to_yearly', interval: 'year', chargeNowCents: 0, messagesFrom: MONTH_END, priceFrom: MONTH_END, toPriceCents: 34_000, fromMessages: 5000, toMessages: 5000 });
  });
  it('NEGATIVE: a monthly holder cannot take a yearly level at another number in one step', () => {
    expect(quotePlanChange(monthly({ to: { messages: 10_000, interval: 'year' } }))).toMatchObject({ ok: false, error: 'switch_same_messages' });
  });
  it('NEGATIVE: yearly to monthly is refused before the year ends, at any number', () => {
    for (const messages of [10_000, 5000, 20_000]) {
      const q = quotePlanChange(yearly({ to: { messages, interval: 'month' } }));
      expect(q).toMatchObject({ ok: false, error: 'yearly_to_monthly' });
      expect((q as PlanRefusal).message).toContain('28 Nov 2027');
    }
  });
});

describe('[P96] limits and no-ops', () => {
  it('NEGATIVE: 999, 1,050 and 50,100 are refused by the server (the picker snaps; the server never rounds)', () => {
    for (const messages of [999, 1050, 50_100]) expect(quotePlanChange(monthly({ to: { messages, interval: 'month' } }))).toMatchObject({ ok: false, error: 'validation' });
  });
  it('the same number: nothing to do; with a change already set, it is kept as it is now', () => {
    expect(ok(quotePlanChange(monthly({ to: { messages: 5000, interval: 'month' } }))).kind).toBe('none');
    expect(ok(quotePlanChange(monthly({ to: { messages: 5000, interval: 'month' }, hasPending: true }))).kind).toBe('keep');
  });
});

describe('[P96] the plan a subscription has now', () => {
  const sub = (over: Partial<SubscriptionRecord>): SubscriptionRecord => ({ planMessages: 10_000, planInterval: 'month', ...over } as SubscriptionRecord);
  it('no chosen number: null', () => {
    expect(currentPlan(sub({ planMessages: null }), START)).toBeNull();
  });
  it('a change set for the renewal starts when the renewal day begins (00:00 UTC), not before', () => {
    const s = sub({ pendingPlanMessages: 5000, pendingEffectiveAt: MONTH_END });
    expect(currentPlan(s, Date.UTC(2026, 11, 27, 23, 59))).toEqual({ messages: 10_000, interval: 'month', pending: { messages: 5000, interval: 'month', effectiveAt: MONTH_END } });
    expect(currentPlan(s, Date.UTC(2026, 11, 28, 0, 0))).toEqual({ messages: 5000, interval: 'month', pending: null });
  });
  it('a pending switch carries its interval', () => {
    const s = sub({ pendingPlanMessages: 10_000, pendingPlanInterval: 'year', pendingEffectiveAt: MONTH_END });
    expect(currentPlan(s, MONTH_END + 1)).toEqual({ messages: 10_000, interval: 'year', pending: null });
  });
});
