import { describe, it, expect } from 'vitest';
import { changeSentence, confirmLabel, dayLabel, doneLine, planLine, type PlanQuote } from './planCopy.js';

/**
 * [P96 · owner, Prompt 91, 30 Nov] "One plain sentence saying exactly what happens and when", and "a confirm button that
 * names the amount". The first two sentences and the button are the owner's own examples, word for word.
 */
const NOW = Date.UTC(2026, 11, 3);
const DEC28 = Date.UTC(2026, 11, 28, 14, 3);
const NOV28_2027 = Date.UTC(2027, 10, 28, 14, 3);
const q = (over: Partial<PlanQuote>): PlanQuote => ({ kind: 'raise_now', interval: 'month', fromMessages: 5000, toMessages: 10_000, fromPriceCents: 3400, toPriceCents: 4900, chargeNowCents: 1500, messagesAddedNow: 5000, messagesFrom: null, priceFrom: DEC28, ...over });

describe('[P96] the sentence of a plan change', () => {
  it('raise now (the owner\'s example): what is paid today, what is added now, the price from the renewal', () => {
    expect(changeSentence(q({}), NOW)).toBe("You'll pay $15 today and get 5,000 more messages now. From 28 Dec you'll pay $49 a month.");
    expect(confirmLabel(q({}), NOW)).toBe('Pay $15 and add 5,000 messages');
  });
  it('lower (the owner\'s example): nothing changes this month', () => {
    const lower = q({ kind: 'lower', fromMessages: 10_000, toMessages: 5000, fromPriceCents: 4900, toPriceCents: 3400, chargeNowCents: 0, messagesAddedNow: 0, messagesFrom: DEC28 });
    expect(changeSentence(lower, NOW)).toBe("Nothing changes this month. From 28 Dec you'll have 5,000 messages for $34 a month.");
    expect(confirmLabel(lower, NOW)).toBe('Change to 5,000 messages from 28 Dec');
  });
  it('raise next month: no charge named, the new number and price from the renewal', () => {
    const next = q({ kind: 'raise_next', chargeNowCents: 0, messagesAddedNow: 0, messagesFrom: DEC28 });
    expect(changeSentence(next, NOW)).toBe("Nothing changes this month. From 28 Dec you'll have 10,000 messages for $49 a month.");
    expect(confirmLabel(next, NOW)).toBe('Change to 10,000 messages from 28 Dec');
  });
  it('a yearly raise names the months it charges for, and a date in another year carries its year', () => {
    const y = q({ interval: 'year', fromMessages: 10_000, toMessages: 20_000, fromPriceCents: 49_000, toPriceCents: 79_000, chargeNowCents: 17_500, messagesAddedNow: 10_000, monthsCharged: 7, priceFrom: NOV28_2027 });
    expect(changeSentence(y, NOW)).toBe("You'll pay $175 today for the 7 months left in your year and get 10,000 more messages a month from now. From 28 Nov 2027 you'll pay $790 a year.");
    expect(confirmLabel(y, NOW)).toBe('Pay $175 and add 10,000 messages');
    const next = { ...y, kind: 'raise_next' as const, chargeNowCents: 15_000, messagesAddedNow: 0, monthsCharged: 6, messagesFrom: Date.UTC(2026, 11, 28) };
    expect(changeSentence(next, NOW)).toBe("You'll pay $150 today for the 6 months left after this one. From 28 Dec you'll have 20,000 messages a month. From 28 Nov 2027 you'll pay $790 a year.");
    expect(confirmLabel(next, NOW)).toBe('Pay $150 and change to 20,000 messages from 28 Dec');
    expect(changeSentence({ ...y, monthsCharged: 1, chargeNowCents: 2500 }, NOW)).toContain('for the 1 month left in your year');
  });
  it('a yearly lower waits for the yearly renewal; a switch to yearly waits for the end of the month', () => {
    const lower = q({ kind: 'lower', interval: 'year', fromMessages: 10_000, toMessages: 5000, toPriceCents: 34_000, chargeNowCents: 0, messagesAddedNow: 0, messagesFrom: NOV28_2027, priceFrom: NOV28_2027 });
    expect(changeSentence(lower, NOW)).toBe("Nothing changes this year. From 28 Nov 2027 you'll have 5,000 messages a month for $340 a year.");
    const sw = q({ kind: 'switch_to_yearly', interval: 'year', fromMessages: 10_000, toMessages: 10_000, toPriceCents: 49_000, chargeNowCents: 0, messagesAddedNow: 0, messagesFrom: DEC28 });
    expect(changeSentence(sw, NOW)).toBe("Nothing changes this month. From 28 Dec you'll pay $490 a year for 10,000 messages a month.");
    expect(confirmLabel(sw, NOW)).toBe('Switch to yearly from 28 Dec');
  });
  it('cents are shown when the amount is not whole dollars', () => {
    expect(confirmLabel(q({ chargeNowCents: 750, messagesAddedNow: 2500 }), NOW)).toBe('Pay $7.50 and add 2,500 messages');
  });
  it('NEGATIVE: a change with nothing to pay never names a payment', () => {
    for (const kind of ['raise_next', 'lower', 'switch_to_yearly', 'keep'] as const) {
      const text = changeSentence(q({ kind, chargeNowCents: 0, messagesAddedNow: 0, messagesFrom: DEC28 }), NOW) + confirmLabel(q({ kind, chargeNowCents: 0, messagesAddedNow: 0, messagesFrom: DEC28 }), NOW);
      expect(text).not.toMatch(/pay \$\d+(\.\d+)? today|^Pay /i);
    }
  });
  it('the lines around it', () => {
    expect(planLine(10_000, 4900, 'month')).toBe('10,000 messages a month · $49 a month');
    expect(dayLabel(DEC28, NOW)).toBe('28 Dec');
    expect(dayLabel(DEC28, NOW, 'Asia/Dubai')).toBe('28 Dec');
    expect(dayLabel(Date.UTC(2026, 11, 28, 22), NOW, 'Asia/Dubai')).toBe('29 Dec');
    expect(doneLine(q({}), 1500, NOW)).toBe('You paid $15. You now have 10,000 messages a month.');
    expect(doneLine(q({ kind: 'lower', toMessages: 5000, chargeNowCents: 0, messagesFrom: DEC28 }), 0, NOW)).toBe('Your plan changes to 5,000 messages a month on 28 Dec.');
  });
});
