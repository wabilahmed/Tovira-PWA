import { dollars, groupMessages, type Plan } from './plans.js';

/**
 * [P96 · owner, Prompt 91, 30 Nov] The words of a plan change: "one plain sentence saying exactly what happens and
 * when", and a confirm button that names the amount. Built from the server's quote (every amount and date is the
 * server's; nothing here is worked out in the browser).
 */
export interface PlanQuote {
  kind: 'none' | 'keep' | 'raise_now' | 'raise_next' | 'lower' | 'switch_to_yearly';
  interval: 'month' | 'year';
  fromMessages: number;
  toMessages: number;
  fromPriceCents: number;
  toPriceCents: number;
  chargeNowCents: number;
  messagesAddedNow: number;
  messagesFrom: number | null;
  priceFrom: number | null;
  monthsCharged?: number;
}

export const NO_REFUNDS = 'Payments are not refunded.';
export const START_NOW = 'Start now';
export const START_NEXT = 'Start next month';

/** "28 Dec", or "28 Nov 2027" when the year is not this one. */
export function dayLabel(ms: number, now: number = Date.now(), timeZone?: string | null): string {
  const fmt = (tz: string): string => {
    const year = (d: number): string => new Intl.DateTimeFormat('en-GB', { timeZone: tz, year: 'numeric' }).format(d);
    const parts = new Intl.DateTimeFormat('en-GB', { timeZone: tz, day: 'numeric', month: 'short' }).formatToParts(ms);
    const dm = `${parts.find((p) => p.type === 'day')!.value} ${parts.find((p) => p.type === 'month')!.value}`;
    return year(ms) === year(now) ? dm : `${dm} ${year(ms)}`;
  };
  try { return fmt(timeZone || 'UTC'); } catch { return fmt('UTC'); }
}

const per = (interval: 'month' | 'year'): string => (interval === 'year' ? 'a year' : 'a month');
const months = (n: number): string => `${n} month${n === 1 ? '' : 's'}`;
export const planOf = (interval: 'month' | 'year'): Plan => (interval === 'year' ? 'annual' : 'monthly');

/** "10,000 messages a month · $49 a month" */
export function planLine(messages: number, priceCents: number, interval: 'month' | 'year'): string {
  return `${groupMessages(messages)} messages a month · ${dollars(priceCents)} ${per(interval)}`;
}

/** The one sentence: exactly what happens, and when. */
export function changeSentence(q: PlanQuote, now: number = Date.now(), timeZone?: string | null): string {
  const d = (ms: number | null): string => (ms == null ? 'your next renewal' : dayLabel(ms, now, timeZone));
  const price = `${dollars(q.toPriceCents)} ${per(q.interval)}`;
  const to = groupMessages(q.toMessages);
  switch (q.kind) {
    case 'raise_now':
      return q.interval === 'month'
        ? `You'll pay ${dollars(q.chargeNowCents)} today and get ${groupMessages(q.messagesAddedNow)} more messages now. From ${d(q.priceFrom)} you'll pay ${price}.`
        : `You'll pay ${dollars(q.chargeNowCents)} today for the ${months(q.monthsCharged ?? 0)} left in your year and get ${groupMessages(q.messagesAddedNow)} more messages a month from now. From ${d(q.priceFrom)} you'll pay ${price}.`;
    case 'raise_next':
      if (q.interval === 'month') return `Nothing changes this month. From ${d(q.messagesFrom)} you'll have ${to} messages for ${price}.`;
      return q.chargeNowCents > 0
        ? `You'll pay ${dollars(q.chargeNowCents)} today for the ${months(q.monthsCharged ?? 0)} left after this one. From ${d(q.messagesFrom)} you'll have ${to} messages a month. From ${d(q.priceFrom)} you'll pay ${price}.`
        : `Nothing changes this year. From ${d(q.messagesFrom)} you'll have ${to} messages a month for ${price}.`;
    case 'lower':
      return q.interval === 'month'
        ? `Nothing changes this month. From ${d(q.messagesFrom)} you'll have ${to} messages for ${price}.`
        : `Nothing changes this year. From ${d(q.messagesFrom)} you'll have ${to} messages a month for ${price}.`;
    case 'switch_to_yearly':
      return `Nothing changes this month. From ${d(q.messagesFrom)} you'll pay ${price} for ${to} messages a month.`;
    case 'keep':
      return `You'll keep ${to} messages for ${price}. The change you had set will not happen.`;
    default:
      return `You already have ${to} messages for ${price}.`;
  }
}

/** The confirm button names the amount: "Pay $15 and add 5,000 messages". With nothing to pay it names the change. */
export function confirmLabel(q: PlanQuote, now: number = Date.now(), timeZone?: string | null): string {
  const d = (ms: number | null): string => (ms == null ? 'your next renewal' : dayLabel(ms, now, timeZone));
  if (q.chargeNowCents > 0) {
    return q.kind === 'raise_now'
      ? `Pay ${dollars(q.chargeNowCents)} and add ${groupMessages(q.messagesAddedNow)} messages`
      : `Pay ${dollars(q.chargeNowCents)} and change to ${groupMessages(q.toMessages)} messages from ${d(q.messagesFrom)}`;
  }
  if (q.kind === 'switch_to_yearly') return `Switch to yearly from ${d(q.messagesFrom)}`;
  if (q.kind === 'keep') return `Keep ${groupMessages(q.toMessages)} messages`;
  return `Change to ${groupMessages(q.toMessages)} messages from ${d(q.messagesFrom)}`;
}

/** What the screen says once the change is made. */
export function doneLine(q: PlanQuote, chargedCents: number, now: number = Date.now(), timeZone?: string | null): string {
  const d = (ms: number | null): string => (ms == null ? 'your next renewal' : dayLabel(ms, now, timeZone));
  if (q.kind === 'raise_now') return `You paid ${dollars(chargedCents)}. You now have ${groupMessages(q.toMessages)} messages a month.`;
  if (q.kind === 'keep') return `You're keeping ${groupMessages(q.toMessages)} messages a month.`;
  if (q.kind === 'switch_to_yearly') return `Your plan switches to yearly on ${d(q.messagesFrom)}.`;
  const paid = chargedCents > 0 ? `You paid ${dollars(chargedCents)}. ` : '';
  return `${paid}Your plan changes to ${groupMessages(q.toMessages)} messages a month on ${d(q.messagesFrom)}.`;
}
