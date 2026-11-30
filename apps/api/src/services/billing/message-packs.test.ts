import { describe, it, expect } from 'vitest';
import * as config from '../../config.js';
import {
  MONTHLY_MESSAGES, TOP_UP_PACKS, TOP_UP_OPTIONS, CUSTOM_PACK,
  customPackCheck, customPackId, packMessages, packGateAed, purchasableTopUp, loadConfig,
} from '../../config.js';

/**
 * [P83 · owner, 21 Nov] Messages are what a rep buys. AED 299 = 10,000 messages a month. Packs: +1,500 for AED 50,
 * +3,000 for AED 100, +5,000 for AED 150. A custom pack: 1,000 to 50,000 messages in steps of 500, at AED 33 per 1,000
 * up to 4,999 and AED 30 per 1,000 from 5,000, the exact price (no rounding). Nothing is ever cheaper per message than
 * the plan's AED 30 per 1,000.
 */

// [P92 · owner, Prompt 89, 28 Nov] Prices are in US dollars and live in services/billing/prices.ts.
// [P96 · owner, Prompt 91, 30 Nov] the old dirham plan and pack numbers are removed from config.ts ("removing the old dirham plan and pack numbers"); the dollar prices are pinned in services/billing/prices.test.ts. The pins on AED 299, AED 50 / 100 / 150 and AED 33 / 30 per 1,000 below were removed with them; the rule "no
// pack is cheaper per message than the plan" is tested in prices.test.ts in dollars.
describe('[P83] the plan and the fixed packs', () => {
  it('an account with no chosen number has 10,000 messages a month', () => {
    expect(MONTHLY_MESSAGES).toBe(10_000);
    expect(loadConfig({ DATABASE_URL: 'postgres://x' }).monthlyMessages).toBe(10_000);
  });
  it('exactly three packs: +1,500, +3,000, +5,000', () => {
    expect(TOP_UP_PACKS.map((p) => p.messages)).toEqual([1500, 3000, 5000]);
    expect(TOP_UP_OPTIONS.map((o) => o.label)).toEqual(['+1,500 messages', '+3,000 messages', '+5,000 messages']);
  });
  it('NEGATIVE [P96]: no dirham price is left in config.ts', () => {
    for (const gone of ['PLAN_PRICE_AED', 'PLAN_RATE_AED_PER_1000', 'customPackPriceFils', 'customPackRateFilsPer1000', 'packPriceFils']) expect(gone in config).toBe(false);
    expect(JSON.stringify([TOP_UP_PACKS, TOP_UP_OPTIONS, CUSTOM_PACK])).not.toMatch(/aed|fils/i);
  });
  it('[P96] the AED gate of a plan: AED 6 per 1,000 messages (10,000 keeps AED 60, the 5,000 trial AED 30)', () => {
    expect([1000, 5000, 10_000, 25_000, 50_000].map((n) => config.planGateAed(n, 60, 10_000))).toEqual([6, 30, 60, 150, 300]);
  });
  it('a pack credits its messages, and gate headroom at the plan ratio (AED 60 per 10,000 = AED 0.006 a message)', () => {
    expect(packMessages('topup_50')).toBe(1500);
    expect(packMessages('topup_150')).toBe(5000);
    expect(packGateAed(1500, 60, 10_000)).toBeCloseTo(9, 9);
    expect(packGateAed(5000, 60, 10_000)).toBeCloseTo(30, 9);
  });
  it('a retired pack id still credits what it was sold for (its share of the month, in messages)', () => {
    expect(packMessages('topup_15')).toBe(1500);
    expect(packMessages('topup_25')).toBe(2500);
    expect(packMessages('topup_75')).toBe(7500);
    expect(purchasableTopUp('topup_15')).toBeUndefined();
  });
  it('NEGATIVE: an unknown id credits nothing', () => {
    expect(packMessages('topup_999')).toBeNull();
    expect(packMessages('custom_abc')).toBeNull();
  });
});

describe('[P83] the custom pack price', () => {
  it('the range is 1,000 to 50,000 in steps of 500', () => {
    expect([CUSTOM_PACK.min, CUSTOM_PACK.max, CUSTOM_PACK.step]).toEqual([1000, 50_000, 500]);
  });
  it('4,999 is not a valid amount (steps of 500), so it can never be charged', () => {
    expect(customPackCheck(4999)).toEqual({ ok: false, message: 'Choose a number in steps of 500 (for example 4,500 or 5,000).' });
  });
  it('NEGATIVE: out of range, not a whole number, or off the step is refused with a clear message', () => {
    expect(customPackCheck(500)).toEqual({ ok: false, message: 'The smallest amount is 1,000 messages.' });
    expect(customPackCheck(50_500)).toEqual({ ok: false, message: 'The largest amount is 50,000 messages.' });
    expect(customPackCheck(1250)).toEqual({ ok: false, message: 'Choose a number in steps of 500 (for example 1,000 or 1,500).' });
    expect(customPackCheck(Number.NaN)).toEqual({ ok: false, message: 'Type how many messages you want, from 1,000 to 50,000.' });
    expect(customPackCheck(1500.5).ok).toBe(false);
    expect(customPackCheck(1500)).toEqual({ ok: true });
    expect(customPackCheck(50_000)).toEqual({ ok: true });
  });
  it('a custom pack id carries its message count, and credits exactly that', () => {
    expect(customPackId(2500)).toBe('custom_2500');
    expect(packMessages('custom_2500')).toBe(2500);
    expect(packMessages('custom_1250')).toBeNull(); // off the step: never credited
    expect(packMessages('custom_60000')).toBeNull(); // out of range
  });
});
