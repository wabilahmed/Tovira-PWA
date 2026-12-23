import { describe, it, expect } from 'vitest';
import { resolveFromItemDate, resolveItemDates } from './item-dates.js';
import type { Extraction } from '../extraction/types.js';

// [P104 · owner, Prompt 96 follow-up, 23 Dec] "When an item has a firm date of its own (an email's sent date, a call's
// date), work out 'next Thursday', 'tomorrow' and a day and month with no year from that date. Keep asking the rep only
// when it is truly unclear. Zero guessed dates still applies."
// 2026: 4 Nov is a Wednesday, 12 Nov a Thursday, 13 Nov a Friday, 16 Nov a Monday.
const WED = '2026-11-04T09:05:00+04:00';
const FRI = '2026-11-13T10:00:00+04:00';
const MON = '2026-11-16T10:00:00+04:00';

describe('[P104] a day and month with no year, worked out from the item\'s own date', () => {
  it('the coming one, when it is close', () => {
    expect(resolveFromItemDate('12 November', WED)).toBe('2026-11-12');
    expect(resolveFromItemDate('by November 12th', WED)).toBe('2026-11-12');
    expect(resolveFromItemDate('on the 12th of November', WED)).toBe('2026-11-12');
    expect(resolveFromItemDate('12 Nov', WED)).toBe('2026-11-12');
    expect(resolveFromItemDate('4 November', WED)).toBe('2026-11-04'); // the same day
  });
  it('a named weekday that agrees confirms it', () => {
    expect(resolveFromItemDate('by Thursday 12 November', WED)).toBe('2026-11-12');
    expect(resolveFromItemDate('Thursday, November 12', WED)).toBe('2026-11-12');
  });
  it('it crosses the new year when the date is close', () => {
    expect(resolveFromItemDate('8 January', '2026-12-20')).toBe('2027-01-08');
  });
  it('a weekday names a recent past day exactly (a key date, not a deadline)', () => {
    expect(resolveFromItemDate('Monday 2 November', WED, 'event')).toBe('2026-11-02');
    expect(resolveFromItemDate('Friday 20 November', WED, 'event')).toBe('2026-11-20');
  });
  it('NEGATIVE: a weekday that contradicts the date is unclear, never corrected', () => {
    expect(resolveFromItemDate('Friday 12 November', WED)).toBeNull();
  });
  it('NEGATIVE: a date more than six months ahead is not assumed (it may be a past one)', () => {
    expect(resolveFromItemDate('3 October', WED)).toBeNull();
    expect(resolveFromItemDate('2 November', WED)).toBeNull(); // two days ago: without a weekday, not assumed
  });
  it('NEGATIVE: a past day is never a deadline', () => {
    expect(resolveFromItemDate('Monday 2 November', WED)).toBeNull();
  });
  it('NEGATIVE: a key date with no weekday may be a past one ("we opened on 3 March"): never assumed', () => {
    expect(resolveFromItemDate('3 March', WED, 'event')).toBeNull();
    expect(resolveFromItemDate('20 November', WED, 'event')).toBeNull();
  });
  it('NEGATIVE: a day that does not exist, a day with no month, a vague phrase', () => {
    expect(resolveFromItemDate('31 November', WED)).toBeNull();
    expect(resolveFromItemDate('29 February', '2026-12-01')).toBeNull(); // 2027 has none
    expect(resolveFromItemDate('the 12th', WED)).toBeNull();
    expect(resolveFromItemDate('mid November', WED)).toBeNull();
    expect(resolveFromItemDate('around 12 November or so', WED)).toBeNull();
    expect(resolveFromItemDate('12 or 13 November', WED)).toBeNull();
  });
  it('NEGATIVE: no firm date on the item, nothing is worked out', () => {
    expect(resolveFromItemDate('12 November', null)).toBeNull();
    expect(resolveFromItemDate('12 November', 'not a date')).toBeNull();
  });
});

describe('[P104] "next <weekday>", only when one day can be meant', () => {
  it('said on the same weekday: a week later', () => {
    expect(resolveFromItemDate('next Friday', FRI)).toBe('2026-11-20');
  });
  it('the day falls in the following week whichever day the week starts on: that day', () => {
    expect(resolveFromItemDate('next Tuesday', FRI)).toBe('2026-11-17');
    expect(resolveFromItemDate('by next Monday', FRI)).toBe('2026-11-16');
    expect(resolveFromItemDate('next Thursday morning', FRI)).toBe('2026-11-19');
  });
  it('NEGATIVE: said early in the week it could be this week or the one after: left for the rep', () => {
    expect(resolveFromItemDate('next Thursday', MON)).toBeNull();
    expect(resolveFromItemDate('next Friday', '2026-10-26')).toBeNull(); // a Monday
    expect(resolveFromItemDate('next Sunday', FRI)).toBeNull(); // two days away, or nine
    expect(resolveFromItemDate('next Monday', '2026-11-15')).toBeNull(); // said on a Sunday
  });
  it('NEGATIVE: "next week", "next month" are not a day', () => {
    expect(resolveFromItemDate('next week', FRI)).toBeNull();
    expect(resolveFromItemDate('next month', FRI)).toBeNull();
  });
});

const base = (): Extraction => ({ people: [], promises: [], key_dates: [], requirements: [], facts: [], meeting: null } as unknown as Extraction);
const promise = (over: Record<string, unknown>) => ({ owner: 'rep', text: 'Send the quote', due_raw: null, due_date: null, resolved_due_date: null, resolution: null, confidence: 'high', source_span: null, source_message_at: WED, ...over });

describe('[P104] applied to an email or a call after the usual resolver', () => {
  it('fills only what the usual resolver left empty', () => {
    const e = base();
    e.promises.push(promise({ due_raw: 'Thursday 12 November' }) as never, promise({ due_raw: 'Friday', resolved_due_date: '2026-11-06', resolution: 'relative' }) as never);
    e.key_dates.push({ description: 'Board meets', date_raw: 'Friday 20 November', date: null, resolved_date: null, resolution: null, source_span: null, source_message_at: WED } as never);
    expect(resolveItemDates(e)).toBe(2);
    expect(e.promises[0]!.resolved_due_date).toBe('2026-11-12');
    expect(e.promises[0]!.resolution).toBe('relative');
    expect(e.promises[1]!.resolved_due_date).toBe('2026-11-06');
    expect(e.key_dates[0]!.resolved_date).toBe('2026-11-20');
  });
  it('NEGATIVE: an item with no date of its own is left alone', () => {
    const e = base();
    e.promises.push(promise({ due_raw: '12 November', source_message_at: null }) as never);
    expect(resolveItemDates(e)).toBe(0);
    expect(e.promises[0]!.resolved_due_date).toBeNull();
  });
  it('NEGATIVE: an unclear phrase stays empty and keeps its words', () => {
    const e = base();
    e.promises.push(promise({ due_raw: 'next Thursday', source_message_at: MON }) as never);
    expect(resolveItemDates(e)).toBe(0);
    expect(e.promises[0]!.due_raw).toBe('next Thursday');
    expect(e.promises[0]!.resolved_due_date).toBeNull();
  });
  it('a past key date with its weekday is kept; a promise is never due before it was made', () => {
    const e = base();
    e.key_dates.push({ description: 'Site visit', date_raw: 'Monday 2 November', date: null, resolved_date: null, resolution: null, source_span: null, source_message_at: WED } as never);
    e.promises.push(promise({ due_raw: 'Monday 2 November' }) as never);
    expect(resolveItemDates(e)).toBe(1);
    expect(e.key_dates[0]!.resolved_date).toBe('2026-11-02');
    expect(e.promises[0]!.resolved_due_date).toBeNull();
  });
});
