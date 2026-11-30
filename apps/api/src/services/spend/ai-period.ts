/**
 * [USAGE-ALLOWANCE] The MONTHLY allowance window (D1, D11). The AI allowance (AED 60/month by default —
 * DEFAULT_MONTHLY_AI_ALLOWANCE_AED in config) resets monthly — even for an annual subscriber, who resets on their billing ANCHOR DAY each month
 * (D11), NOT once a year. This is distinct from the spend-cap billing-period key (period.ts), which is
 * the whole Stripe period (a year for annual).
 *
 * The window containing `now` runs [anchor-day this cycle, anchor-day next cycle). The anchor day is the
 * day-of-month of the subscription's period start (or renewal date; else the 1st), clamped to the
 * month's length so a 31st anchor lands on the last day of a short month. A trial is ONE window keyed to
 * its end (D10). Keys are sortable so the ledger can find the previous window to carry top-ups forward.
 */
export interface AllowanceWindowInput {
  status: string;
  trialEndsAt: number | null;
  renewsAt: number | null;
  periodStart: number | null;
}

export interface AllowanceWindow {
  key: string;
  startMs: number;
  endMs: number;
  /** 1-28..31, the day-of-month the allowance resets. null for a trial. */
  anchorDay: number | null;
}

const MONTH_KEY = (y: number, m0: number) => `${y}-${String(m0 + 1).padStart(2, '0')}`;

/** The UTC instant of `anchorDay` in year/month0, clamped to the month's real length. */
function anchorInstant(year: number, month0: number, anchorDay: number): number {
  const lastDay = new Date(Date.UTC(year, month0 + 1, 0)).getUTCDate();
  return Date.UTC(year, month0, Math.min(anchorDay, lastDay));
}

export function allowanceWindow(w: AllowanceWindowInput, nowMs: number): AllowanceWindow {
  // Trial: the whole trial is one allowance window (D10), keyed to its end.
  if (w.status === 'trialing' && w.trialEndsAt) {
    return { key: `trial:${w.trialEndsAt}`, startMs: w.trialEndsAt - 31 * 24 * 60 * 60 * 1000, endMs: w.trialEndsAt, anchorDay: null };
  }

  // Active (monthly or annual) or fallback: a calendar-ish month anchored on the billing day.
  const anchorSource = w.periodStart ?? w.renewsAt ?? null;
  const anchorDay = anchorSource ? new Date(anchorSource).getUTCDate() : 1;
  const prefix = w.periodStart || w.renewsAt ? 'm' : 'cal';

  const now = new Date(nowMs);
  let y = now.getUTCFullYear();
  let m0 = now.getUTCMonth();
  // Step back to the window whose anchor instant is <= now.
  if (nowMs < anchorInstant(y, m0, anchorDay)) {
    m0 -= 1;
    if (m0 < 0) { m0 = 11; y -= 1; }
  }
  const startMs = anchorInstant(y, m0, anchorDay);
  let ny = y;
  let nm0 = m0 + 1;
  if (nm0 > 11) { nm0 = 0; ny += 1; }
  const endMs = anchorInstant(ny, nm0, anchorDay);

  return { key: `${prefix}:${MONTH_KEY(y, m0)}`, startMs, endMs, anchorDay };
}

/** [P96 · owner, Prompt 91] A rep's chosen plan as the allowance sees it: its messages a month and its AED gate (AED 6
 *  per 1,000 messages). */
export interface PlanAllowance { messages: number; aed: number }

/**
 * [P96] Open (or read) a window with the right figures. A trial window has the trial's; any other has the rep's chosen
 * plan when there is one (`planFor`), else the default. A window that is already open is brought to the chosen plan
 * if it differs (a raise with "Start now"; a subscription whose first read came before its plan was stored): the set
 * is absolute, so it is safe to repeat. A change set for later is not the plan yet, so the month keeps its number.
 */
export async function openAllowanceWindow(
  repo: {
    ensureMonth(userId: string, periodKey: string, periodStartMs: number, allowanceAed: number, messagesAllowance?: number): Promise<{ allowanceAed: number; messagesAllowance: number }>;
    setPlanAllowance(userId: string, periodKey: string, allowanceAed: number, messagesAllowance: number): Promise<unknown>;
  },
  userId: string,
  w: { key: string; startMs: number },
  defaults: { aed: number; messages?: number },
  trial: { aed?: number; messages?: number } | undefined,
  planFor?: (userId: string) => Promise<PlanAllowance | null>,
): Promise<void> {
  const isTrial = w.key.startsWith('trial:');
  const plan = !isTrial && planFor ? await planFor(userId) : null;
  const a = plan ? { aed: plan.aed, messages: plan.messages } : windowAllowance(w.key, defaults, trial);
  const row = await repo.ensureMonth(userId, w.key, w.startMs, a.aed, a.messages);
  if (plan && (row.messagesAllowance !== plan.messages || Math.abs(row.allowanceAed - plan.aed) > 1e-9)) {
    await repo.setPlanAllowance(userId, w.key, plan.aed, plan.messages);
  }
}

/** [P84-5] The allowance a window opens with: a trial window (one per trial, keyed 'trial:…') has the trial's AED gate and
 *  messages; any other window has the plan's. */
export function windowAllowance(key: string, plan: { aed: number; messages?: number }, trial?: { aed?: number; messages?: number }): { aed: number; messages: number | undefined } {
  return key.startsWith('trial:') && trial
    ? { aed: trial.aed ?? plan.aed, messages: trial.messages ?? plan.messages }
    : { aed: plan.aed, messages: plan.messages };
}
