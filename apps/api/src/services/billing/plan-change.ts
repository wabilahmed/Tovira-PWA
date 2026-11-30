import type { PlanInterval, SubscriptionRecord } from '../../ports/billing.js';
import { allowanceWindow } from '../spend/ai-period.js';
import { planMessagesCheck, planPriceCents, type PricedPlan } from './prices.js';

/**
 * [P96 · owner, Prompt 91, 30 Nov] "Choose your messages": the rules for changing a plan, as pure functions. What a
 * change costs today, what it adds now, and when the new number and price start. The service (billing-service.ts)
 * charges and stores exactly what a quote says; the screen shows the same quote before the rep confirms.
 *
 *  Monthly, raise: "Start now" charges the full difference between the new and old monthly price, with no day-based
 *    proration, and adds the extra messages now; the renewal date does not move. "Start next month" charges nothing;
 *    the new number and price apply from the next renewal.
 *  Monthly, lower: this month stays as it is; the lower number and price apply from the next renewal.
 *  Yearly, raise: the difference between the new and old yearly price, only for the months left in the year (counting
 *    the current month with "Start now", otherwise from next month). Messages rise from the month chosen.
 *  Yearly, lower: at the yearly renewal.
 *  Monthly to yearly: allowed, at the end of the current month, at the same number of messages.
 *  Yearly to monthly: only when the year ends. No refunds in any case.
 */
export const planOf = (interval: PlanInterval): PricedPlan => (interval === 'year' ? 'annual' : 'monthly');

const DAY_MS = 24 * 60 * 60 * 1000;
const utcDayStart = (ms: number): number => Math.floor(ms / DAY_MS) * DAY_MS;

export interface PendingPlan { messages: number; interval: PlanInterval; effectiveAt: number }
export interface CurrentPlan { messages: number; interval: PlanInterval; pending: PendingPlan | null }

/** A pending change has started once the month it starts in has begun: the allowance month opens at 00:00 UTC on the
 *  renewal day, so the change counts from that instant (never later than the renewal itself). */
export function pendingStarted(s: Pick<SubscriptionRecord, 'pendingPlanMessages' | 'pendingEffectiveAt'>, nowMs: number): boolean {
  return s.pendingPlanMessages != null && s.pendingEffectiveAt != null && nowMs >= utcDayStart(s.pendingEffectiveAt);
}

/** The plan this subscription has NOW (a pending change that has started counts), and any change still to come. Null
 *  when it has no chosen number (a trial, free access, a subscription from before the change). */
export function currentPlan(s: SubscriptionRecord, nowMs: number): CurrentPlan | null {
  if (s.planMessages == null || s.planInterval == null) return null;
  if (pendingStarted(s, nowMs)) return { messages: s.pendingPlanMessages!, interval: s.pendingPlanInterval ?? s.planInterval, pending: null };
  const pending = s.pendingPlanMessages != null && s.pendingEffectiveAt != null
    ? { messages: s.pendingPlanMessages, interval: s.pendingPlanInterval ?? s.planInterval, effectiveAt: s.pendingEffectiveAt }
    : null;
  return { messages: s.planMessages, interval: s.planInterval, pending };
}

/** How many of the year's twelve monthly refills have begun before the current one (0 in the first month, 11 in the
 *  last), counted on the same monthly windows the allowance uses. */
export function yearMonthIndex(periodStart: number, nowMs: number): number {
  const w = new Date(allowanceWindow({ status: 'active', trialEndsAt: null, renewsAt: null, periodStart }, nowMs).startMs);
  const p = new Date(periodStart);
  const idx = (w.getUTCFullYear() - p.getUTCFullYear()) * 12 + (w.getUTCMonth() - p.getUTCMonth());
  return Math.min(11, Math.max(0, idx));
}

export type PlanChangeKind = 'none' | 'keep' | 'raise_now' | 'raise_next' | 'lower' | 'switch_to_yearly';
export interface PlanQuote {
  ok: true;
  kind: PlanChangeKind;
  interval: PlanInterval;
  fromMessages: number;
  toMessages: number;
  /** the price of the current and the new plan, per month or per year (cents) */
  fromPriceCents: number;
  toPriceCents: number;
  /** what is charged today (cents); 0 when nothing is */
  chargeNowCents: number;
  /** messages added to this month when the payment succeeds; 0 when none are */
  messagesAddedNow: number;
  /** when the new number starts (epoch ms); null when it starts now or nothing changes */
  messagesFrom: number | null;
  /** when the new price is first charged at a renewal (epoch ms) */
  priceFrom: number | null;
  /** a yearly raise: the months of the year the charge covers */
  monthsCharged?: number;
}
export interface PlanRefusal { ok: false; error: string; message: string }

export interface QuoteInput {
  current: { messages: number; interval: PlanInterval };
  /** a change already set for later (it is replaced by this one) */
  hasPending: boolean;
  periodStart: number;
  periodEnd: number;
  nowMs: number;
  to: { messages: number; interval: PlanInterval };
  /** "Start now" (true) or "Start next month" (false); read only when raising */
  startNow: boolean;
}

const day = (ms: number): string => new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

export function quotePlanChange(i: QuoteInput): PlanQuote | PlanRefusal {
  const check = planMessagesCheck(i.to.messages);
  if (!check.ok) return { ok: false, error: 'validation', message: check.message };
  const { current, to } = i;
  const fromPriceCents = planPriceCents(planOf(current.interval), current.messages);
  const base = { ok: true as const, fromMessages: current.messages, toMessages: to.messages, fromPriceCents, chargeNowCents: 0, messagesAddedNow: 0 };

  if (to.interval !== current.interval) {
    if (current.interval === 'year') {
      return { ok: false, error: 'yearly_to_monthly', message: `You can move to a monthly plan only when your year ends, on ${day(i.periodEnd)}.` };
    }
    if (to.messages !== current.messages) {
      return { ok: false, error: 'switch_same_messages', message: 'Switching to yearly keeps the number of messages you have now. Change the number before or after the switch.' };
    }
    return { ...base, kind: 'switch_to_yearly', interval: 'year', toPriceCents: planPriceCents('annual', to.messages), messagesFrom: i.periodEnd, priceFrom: i.periodEnd };
  }

  const interval = current.interval;
  const toPriceCents = planPriceCents(planOf(interval), to.messages);
  const same = { ...base, interval, toPriceCents };
  if (to.messages === current.messages) return { ...same, kind: i.hasPending ? 'keep' : 'none', messagesFrom: null, priceFrom: null };
  if (to.messages < current.messages) return { ...same, kind: 'lower', messagesFrom: i.periodEnd, priceFrom: i.periodEnd };

  const diff = toPriceCents - fromPriceCents;
  if (interval === 'month') {
    return i.startNow
      ? { ...same, kind: 'raise_now', chargeNowCents: diff, messagesAddedNow: to.messages - current.messages, messagesFrom: null, priceFrom: i.periodEnd }
      : { ...same, kind: 'raise_next', messagesFrom: i.periodEnd, priceFrom: i.periodEnd };
  }
  // Yearly: only the months left in the year. The yearly difference is a multiple of USD 3.00, so a twelfth of it is a
  // whole number of cents: nothing is rounded.
  const idx = yearMonthIndex(i.periodStart, i.nowMs);
  const monthsCharged = i.startNow ? 12 - idx : 12 - idx - 1;
  const charge = (diff * monthsCharged) / 12;
  if (!Number.isInteger(charge)) throw new Error(`yearly raise of ${diff} cents over ${monthsCharged} months is not a whole number of cents`);
  if (i.startNow) return { ...same, kind: 'raise_now', chargeNowCents: charge, messagesAddedNow: to.messages - current.messages, messagesFrom: null, priceFrom: i.periodEnd, monthsCharged };
  const nextRefill = allowanceWindow({ status: 'active', trialEndsAt: null, renewsAt: null, periodStart: i.periodStart }, i.nowMs).endMs;
  return { ...same, kind: 'raise_next', chargeNowCents: charge, messagesFrom: Math.min(nextRefill, i.periodEnd), priceFrom: i.periodEnd, monthsCharged };
}
