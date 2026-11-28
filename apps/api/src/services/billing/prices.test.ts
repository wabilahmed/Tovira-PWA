import { describe, it, expect } from 'vitest';
import {
  PRICE_CURRENCY, PLAN_PRICES, PLAN_RATE_CENTS_PER_1000, PACK_PRICES, CUSTOM_PACK_BANDS, customPackPriceCents,
  customPackRateCentsPer1000, packPriceCents, legacyPackPriceFils, planPriceLabel, formatUsd,
} from './prices.js';
import { CUSTOM_PACK, MONTHLY_MESSAGES, TOP_UP_PACKS, customPackCheck } from '../../config.js';

/**
 * [P92 · owner, Prompt 89, 28 Nov] "Monthly is USD 69. Yearly is USD 690." "Message packs move to US dollars. These are
 * my prices; do not round or adjust them." This file is the one place a price is set: the checkout guard, the pack
 * checkout, the screens and the health view all read it.
 */
describe('[P92] the plan prices', () => {
  it('USD 69.00 every month, USD 690.00 every year', () => {
    expect(PRICE_CURRENCY).toBe('usd');
    expect(PLAN_PRICES.monthly).toEqual({ cents: 6900, interval: 'month' });
    expect(PLAN_PRICES.annual).toEqual({ cents: 69000, interval: 'year' });
    expect(planPriceLabel('monthly')).toBe('$69 a month');
    expect(planPriceLabel('annual')).toBe('$690 a year');
  });
  it('the plan is USD 6.90 per 1,000 messages', () => {
    expect(PLAN_RATE_CENTS_PER_1000).toBe(690);
    expect((PLAN_PRICES.monthly.cents * 1000) / MONTHLY_MESSAGES).toBe(690);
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
  // The rule kept from P83: "a pack is never cheaper per message than the plan. The plan is now USD 6.90 per 1,000."
  it('RULE: no pack, fixed or custom, is ever cheaper per message than the plan', () => {
    for (const p of PACK_PRICES) expect((p.cents * 1000) / p.messages).toBeGreaterThanOrEqual(PLAN_RATE_CENTS_PER_1000);
    for (const b of CUSTOM_PACK_BANDS) expect(b.centsPer1000).toBeGreaterThanOrEqual(PLAN_RATE_CENTS_PER_1000);
    for (let n = CUSTOM_PACK.min; n <= CUSTOM_PACK.max; n += CUSTOM_PACK.step) {
      expect((customPackPriceCents(n) * 1000) / n).toBeGreaterThanOrEqual(PLAN_RATE_CENTS_PER_1000);
    }
  });
  it('a custom checkout opened before the change (in dirhams) keeps its old price, so it can still be credited', () => {
    expect(legacyPackPriceFils('custom_2000')).toBe(6600);
    expect(legacyPackPriceFils('custom_10000')).toBe(30_000);
    expect(legacyPackPriceFils('custom_1250')).toBeNull();
    expect(legacyPackPriceFils('topup_50')).toBeNull();
  });
});

describe('[P92] dollars as shown', () => {
  it('whole dollars for a plan, always two decimals for a pack', () => {
    expect(formatUsd(6900, { whole: true })).toBe('$69');
    expect(formatUsd(69000, { whole: true })).toBe('$690');
    expect(formatUsd(1400)).toBe('$14.00');
    expect(formatUsd(4510)).toBe('$45.10');
    expect(formatUsd(4_100_000)).toBe('$41,000.00');
  });
});
