import { describe, it, expect } from 'vitest';
import {
  PRICE_CURRENCY, PLAN_PRICING, PLAN_MESSAGES, PLAN_RATE_CENTS_PER_1000, PACK_PRICES, CUSTOM_PACK_BANDS, customPackPriceCents,
  customPackRateCentsPer1000, packPriceCents, planPriceLabel, planPriceCents, planUnits, planMessagesCheck, snapPlanMessages, formatUsd,
} from './prices.js';
import { CUSTOM_PACK, TOP_UP_PACKS, customPackCheck } from '../../config.js';

/**
 * [P92 · owner, Prompt 89, 28 Nov] "Monthly is USD 69. Yearly is USD 690." "Message packs move to US dollars. These are
 * my prices; do not round or adjust them." This file is the one place a price is set: the checkout guard, the pack
 * checkout, the screens and the health view all read it.
 */
// [P96 · owner, Prompt 91, 30 Nov] "The fixed $69 plan is replaced. Under the new model 10,000 messages costs $49 a
// month." The pins below moved from USD 69 / USD 690 / USD 6.90 per 1,000 with that instruction.
describe('[P96] choose your messages: the plan price', () => {
  it('monthly = USD 19.00 + USD 0.30 per 100 messages; yearly = USD 190.00 + USD 3.00 per 100 (ten times monthly)', () => {
    expect(PRICE_CURRENCY).toBe('usd');
    expect(PLAN_PRICING.monthly).toEqual({ baseCents: 1900, unitCents: 30, interval: 'month' });
    expect(PLAN_PRICING.annual).toEqual({ baseCents: 19000, unitCents: 300, interval: 'year' });
    expect(PLAN_MESSAGES).toEqual({ min: 1000, max: 50_000, step: 100, default: 10_000 });
  });
  it("the owner's examples: 1,000 = $22, 5,000 = $34, 10,000 = $49, 25,000 = $94, 50,000 = $169; yearly at 10,000 = $490", () => {
    expect([1000, 5000, 10_000, 25_000, 50_000].map((n) => planPriceCents('monthly', n))).toEqual([2200, 3400, 4900, 9400, 16_900]);
    expect(planPriceCents('annual', 10_000)).toBe(49_000);
    expect(planPriceLabel('monthly', 10_000)).toBe('$49 a month');
    expect(planPriceLabel('annual', 10_000)).toBe('$490 a year');
    expect(planPriceLabel('monthly', 1000)).toBe('$22 a month');
    expect(planPriceLabel('monthly', 1100)).toBe('$22.30 a month');
  });
  it('every level from 1,000 to 50,000: a whole number of cents, the yearly price exactly ten times the monthly', () => {
    let levels = 0;
    for (let n = PLAN_MESSAGES.min; n <= PLAN_MESSAGES.max; n += PLAN_MESSAGES.step) {
      const m = planPriceCents('monthly', n);
      expect(Number.isInteger(m)).toBe(true);
      expect(m).toBe(1900 + (n / 100) * 30);
      expect(planPriceCents('annual', n)).toBe(m * 10);
      expect(planUnits(n)).toBe(n / 100);
      levels += 1;
    }
    expect(levels).toBe(491);
  });
  it('NEGATIVE: 999, 1,050, 50,100, a fraction and a non-number are refused, never rounded by the server', () => {
    for (const bad of [999, 1050, 50_100, 0, -1000, 1000.5, Number.NaN, Infinity, '10000', null, undefined]) {
      expect(planMessagesCheck(bad).ok).toBe(false);
      expect(() => planPriceCents('monthly', bad as number)).toThrow();
    }
    expect((planMessagesCheck(50_100) as { message: string }).message).toContain('hello@tovira.io');
    for (const good of [1000, 1100, 7500, 50_000]) expect(planMessagesCheck(good)).toEqual({ ok: true });
  });
  it('the picker snaps a typed number to the nearest 100 and keeps it between 1,000 and 50,000', () => {
    expect([1050, 1049, 999, 12, 50_100, 7449, 7450, 99_999].map(snapPlanMessages)).toEqual([1100, 1000, 1000, 1000, 50_000, 7400, 7500, 50_000]);
    expect(snapPlanMessages(Number.NaN)).toBe(10_000);
  });
  it('the rate for more messages is USD 3.00 per 1,000', () => {
    expect(PLAN_RATE_CENTS_PER_1000).toBe(300);
    expect(planPriceCents('monthly', 2000) - planPriceCents('monthly', 1000)).toBe(PLAN_RATE_CENTS_PER_1000);
  });
});

describe('[P92] the message packs', () => {
  it('+1,500 for USD 14, +3,000 for USD 27, +5,000 for USD 41 (the pack ids and messages are unchanged)', () => {
    expect(PACK_PRICES).toEqual([
      { id: 'topup_50', messages: 1500, cents: 1400 },
      { id: 'topup_100', messages: 3000, cents: 2700 },
      { id: 'topup_150', messages: 5000, cents: 4100 },
    ]);
    // the messages a pack credits still come from config (unchanged): the two lists agree
    expect(PACK_PRICES.map((p) => [p.id, p.messages])).toEqual(TOP_UP_PACKS.map((p) => [p.id, p.messages]));
  });
  it('custom: USD 9.00 per 1,000 below 5,000 messages, USD 8.20 per 1,000 from 5,000', () => {
    expect(CUSTOM_PACK_BANDS).toEqual([{ from: 1000, centsPer1000: 900 }, { from: 5000, centsPer1000: 820 }]);
    expect(customPackRateCentsPer1000(1000)).toBe(900);
    expect(customPackRateCentsPer1000(4500)).toBe(900);
    expect(customPackRateCentsPer1000(5000)).toBe(820);
    expect(customPackRateCentsPer1000(50_000)).toBe(820);
  });
  it('custom: the exact price to the cent, for every amount on sale (no rounding)', () => {
    expect(customPackPriceCents(1000)).toBe(900);
    expect(customPackPriceCents(1500)).toBe(1350); // USD 13.50
    expect(customPackPriceCents(4500)).toBe(4050); // USD 40.50
    expect(customPackPriceCents(5000)).toBe(4100); // USD 41.00
    expect(customPackPriceCents(5500)).toBe(4510); // USD 45.10
    expect(customPackPriceCents(50_000)).toBe(41_000);
    for (let n = CUSTOM_PACK.min; n <= CUSTOM_PACK.max; n += CUSTOM_PACK.step) {
      const cents = customPackPriceCents(n);
      expect(Number.isInteger(cents)).toBe(true);
      expect(cents * 1000).toBe(n * customPackRateCentsPer1000(n)); // exact, never rounded
    }
  });
  it('NEGATIVE: an amount that is not on sale has no price', () => {
    for (const n of [0, 500, 999, 1250, 50_500, 1000.5, Number.NaN]) {
      expect(customPackCheck(n).ok).toBe(false);
      expect(() => customPackPriceCents(n)).toThrow();
    }
    expect(packPriceCents('custom_1250')).toBeNull();
    expect(packPriceCents('topup_15')).toBeNull(); // a retired pack is never sold
    expect(packPriceCents('nonsense')).toBeNull();
  });
  it('packPriceCents: a fixed pack or a valid custom pack, as the server sets it', () => {
    expect(packPriceCents('topup_50')).toBe(1400);
    expect(packPriceCents('topup_100')).toBe(2700);
    expect(packPriceCents('topup_150')).toBe(4100);
    expect(packPriceCents('custom_2000')).toBe(1800);
    expect(packPriceCents('custom_10000')).toBe(8200);
  });
  // The rule kept from P83: "a pack is never cheaper per message than the plan. The plan is now USD 6.90 per 1,000." [P96] now USD 3.00 per 1,000.
  it('RULE: no pack, fixed or custom, is ever cheaper per message than the plan', () => {
    for (const p of PACK_PRICES) expect((p.cents * 1000) / p.messages).toBeGreaterThanOrEqual(PLAN_RATE_CENTS_PER_1000);
    for (const b of CUSTOM_PACK_BANDS) expect(b.centsPer1000).toBeGreaterThanOrEqual(PLAN_RATE_CENTS_PER_1000);
    for (let n = CUSTOM_PACK.min; n <= CUSTOM_PACK.max; n += CUSTOM_PACK.step) {
      expect((customPackPriceCents(n) * 1000) / n).toBeGreaterThanOrEqual(PLAN_RATE_CENTS_PER_1000);
    }
  });
  // [P96 · owner, Prompt 91] the dirham numbers are removed: a checkout lasts a day, so none opened before 28 Nov is left.
});

describe('[P92] dollars as shown', () => {
  it('whole dollars for a plan, always two decimals for a pack', () => {
    expect(formatUsd(4900, { whole: true })).toBe('$49');
    expect(formatUsd(49000, { whole: true })).toBe('$490');
    expect(formatUsd(2230, { whole: true })).toBe('$22.30');
    expect(formatUsd(1400)).toBe('$14.00');
    expect(formatUsd(4510)).toBe('$45.10');
    expect(formatUsd(4_100_000)).toBe('$41,000.00');
  });
});
