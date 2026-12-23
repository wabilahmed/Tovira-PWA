import type { Extraction } from '../extraction/types.js';

/**
 * [P104 · owner, Prompt 96 follow-up, 23 Dec] "When an item has a firm date of its own (an email's sent date, a call's
 * date), work out 'next Thursday', 'tomorrow' and a day and month with no year from that date. Keep asking the rep only
 * when it is truly unclear. Zero guessed dates still applies."
 *
 * This runs for an email or a call only, at write time, AFTER the certified resolver (services/extraction/
 * resolve-date.ts, unchanged), and fills only what that resolver left empty. "Tomorrow", a bare weekday and "in N days"
 * are already worked out there from the item's own date. This adds two phrases it refuses for a chat or a note:
 *
 *  1. A day and month with no year ("12 November", "Thursday 12 November").
 *     - A deadline (a promise): the coming one, when it is no more than six months ahead of the item's date. A named
 *       weekday must agree with it. Never a past day.
 *     - A key date: only with a named weekday, which must agree with exactly one such day within six months either
 *       side (a key date can be a past one: "we opened on 3 March" is never assumed to be next March).
 *  2. "Next <weekday>", only when one day can be meant: said on that same weekday (a week later), or when the coming
 *     one falls in the following week whichever day the week starts on (a Sunday and a Monday lie between). Said early
 *     in the week ("next Thursday" on a Monday) it can mean this week or the one after: left empty, the rep is asked.
 *
 * Anything else stays empty with its words kept (due_raw / date_raw), so the rep is asked, as before. Tovira never
 * changes a word here; it only fills a date it can prove.
 */
const DAY_MS = 24 * 60 * 60 * 1000;
const HALF_YEAR_DAYS = 183;
const WEEKDAYS: Record<string, number> = {
  sunday: 0, sun: 0, monday: 1, mon: 1, tuesday: 2, tue: 2, tues: 2, wednesday: 3, wed: 3, thursday: 4, thu: 4, thur: 4, thurs: 4, friday: 5, fri: 5, saturday: 6, sat: 6,
};
const MONTHS: Record<string, number> = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4, may: 5, jun: 6, june: 6, jul: 7, july: 7, aug: 8, august: 8,
  sep: 9, sept: 9, september: 9, oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12,
};
const WD = `(${Object.keys(WEEKDAYS).join('|')})\\.?`;
const MO = `(${Object.keys(MONTHS).join('|')})\\.?`;
const DAY = '(\\d{1,2})(?:st|nd|rd|th)?';
const LEAD = /^(?:(?:by|on|before|until|till|for|due|due on|due by|no later than|not later than)\s+)?(?:the\s+)?/;
const TAIL = /\s+(?:morning|afternoon|evening|at the latest|latest|eod|end of day|end of the day)$/;

export type ItemDateKind = 'deadline' | 'event';

function anchorDay(at: string | null | undefined): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec((at ?? '').trim());
  if (!m) return null;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return Number.isNaN(d.getTime()) || d.getUTCMonth() !== Number(m[2]) - 1 ? null : d;
}
const iso = (d: Date): string => d.toISOString().slice(0, 10);
function realDate(y: number, mo1: number, day: number): Date | null {
  const d = new Date(Date.UTC(y, mo1 - 1, day));
  return d.getUTCFullYear() === y && d.getUTCMonth() === mo1 - 1 && d.getUTCDate() === day ? d : null;
}

function nextWeekday(anchor: Date, dow: number): string | null {
  const delta = (dow - anchor.getUTCDay() + 7) % 7;
  if (delta === 0) return iso(new Date(anchor.getTime() + 7 * DAY_MS));
  let sunday = false; let monday = false;
  for (let i = 1; i <= delta; i++) {
    const w = (anchor.getUTCDay() + i) % 7;
    if (w === 0) sunday = true;
    if (w === 1) monday = true;
  }
  return sunday && monday ? iso(new Date(anchor.getTime() + delta * DAY_MS)) : null;
}

function dayAndMonth(anchor: Date, day: number, mo1: number, weekday: number | null, kind: ItemDateKind): string | null {
  const y = anchor.getUTCFullYear();
  const near = [y - 1, y, y + 1].map((yy) => realDate(yy, mo1, day)).filter((d): d is Date => d !== null)
    .filter((d) => Math.abs(d.getTime() - anchor.getTime()) <= HALF_YEAR_DAYS * DAY_MS);
  if (kind === 'deadline') {
    const ahead = near.filter((d) => d.getTime() >= anchor.getTime());
    if (ahead.length !== 1) return null;
    return weekday === null || ahead[0]!.getUTCDay() === weekday ? iso(ahead[0]!) : null;
  }
  if (weekday === null) return null;
  const agree = near.filter((d) => d.getUTCDay() === weekday);
  return agree.length === 1 ? iso(agree[0]!) : null;
}

/** The date a phrase means, worked out from the item's own date, or null when it cannot be proved. */
export function resolveFromItemDate(raw: string | null | undefined, itemDate: string | null | undefined, kind: ItemDateKind = 'deadline'): string | null {
  const anchor = anchorDay(itemDate);
  if (!anchor || !raw) return null;
  const p = raw.trim().toLowerCase().replace(/[.,]+$/, '').replace(/\s+/g, ' ').replace(LEAD, '').replace(TAIL, '').trim();
  if (/\b\d{4}\b/.test(p)) return null; // a year is written: the certified resolver's job
  let m = new RegExp(`^next ${WD}$`).exec(p);
  if (m) return nextWeekday(anchor, WEEKDAYS[m[1]!]!);
  const wd = (s: string | undefined): number | null => (s ? WEEKDAYS[s]! : null);
  m = new RegExp(`^(?:${WD},? )?(?:the )?${DAY} (?:of )?${MO}$`).exec(p);
  if (m) return dayAndMonth(anchor, Number(m[2]), MONTHS[m[3]!]!, wd(m[1]), kind);
  m = new RegExp(`^(?:${WD},? )?${MO} (?:the )?${DAY}$`).exec(p);
  if (m) return dayAndMonth(anchor, Number(m[3]), MONTHS[m[2]!]!, wd(m[1]), kind);
  return null;
}

/** Fill the dates the certified resolver left empty, for an email or a call. Returns how many were filled. */
export function resolveItemDates(extraction: Pick<Extraction, 'promises' | 'key_dates'>): number {
  let filled = 0;
  for (const p of extraction.promises) {
    if (p.resolved_due_date || !p.due_raw || !p.source_message_at) continue;
    const d = resolveFromItemDate(p.due_raw, p.source_message_at, 'deadline');
    if (!d) continue;
    p.resolved_due_date = d;
    p.resolution = 'relative';
    filled += 1;
  }
  for (const k of extraction.key_dates) {
    if (k.resolved_date || !k.date_raw || !k.source_message_at) continue;
    const d = resolveFromItemDate(k.date_raw, k.source_message_at, 'event');
    if (!d) continue;
    k.resolved_date = d;
    k.resolution = 'relative';
    filled += 1;
  }
  return filled;
}
