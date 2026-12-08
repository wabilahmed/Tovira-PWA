import type { SpendLedgerRepository, SpendClass } from '../../ports/spend-ledger-repository.js';
import { callCostUsd, USD_TO_AED, type CallUsage } from '../metrics/model-budget.js';

/** 'over': the rep's AI cost has passed the owner's alert line for the period. Nothing is stopped by it. */
export type SpendState = 'ok' | 'over';

export interface SpendStatus {
  periodKey: string;
  spentAed: number;
  /** The owner's alert line for this period, AED (Infinity when the rep's messages are not known). */
  alertLineAed: number;
  fraction: number;
  state: SpendState;
  dominantClass: SpendClass | null;
}

/** Resolve a rep's current BILLING-period key (so the window matches the invoice window). */
export type PeriodKeyFor = (userId: string, nowMs: number) => Promise<string>;

/** Told when a rep's AI cost first passes the alert line in a period. Sending it once is the handler's concern. */
export type CostAlertHandler = (e: { userId: string; periodKey: string; spentAed: number; alertLineAed: number; entitledMessages: number; dominantClass: SpendClass | null }) => Promise<void>;

/** Per-account override of the alert line for a period (ops). Returns null → the computed line holds. */
export type OverrideFor = (userId: string, periodKey: string) => Promise<number | null>;

/** [P99 · owner, Prompt 92, 8 Dec] The owner is told when a rep's AI cost passes AED 9 per 1,000 messages they are
 *  entitled to (plan messages plus pack messages), and when a single job costs more than AED 30. Both are alerts to
 *  the owner only: nothing is blocked, and the rep is told nothing. */
export const COST_ALERT_AED_PER_1000_MESSAGES = 9;
export const JOB_COST_ALERT_AED = 30;

/**
 * Records what each rep's Claude calls cost, per billing period (durable), and tells the owner when a rep's cost
 * passes the alert line.
 *
 * [P99 · owner, Prompt 92, 8 Dec] This was the per-rep spending failsafe ("the cap"). There is no cap now: a rep is
 * limited only by their messages, and this service stops nothing and answers no "may this rep spend?" question. It
 * measures, and it alerts the owner. Embeddings and transcription are not Claude spend and are not recorded here.
 */
export class SpendService {
  constructor(
    private readonly ledger: SpendLedgerRepository,
    private readonly periodKeyFor: PeriodKeyFor,
    private readonly cfg: { alertAedPerThousand: number } = { alertAedPerThousand: COST_ALERT_AED_PER_1000_MESSAGES },
    private readonly now: () => number = () => Date.now(),
    /** Ops: a different alert line for a named rep+period. Optional. */
    private readonly overrideFor?: OverrideFor,
    /** Fired the first time a rep's cost passes the alert line in a period. Optional. */
    private readonly onAlert?: CostAlertHandler,
    /** The messages the rep is entitled to in this ledger period: plan messages (times twelve for a yearly period,
     *  whose ledger period is the whole year) plus pack messages. Absent or failing → no line, so no alert. */
    private readonly entitledMessagesFor?: (userId: string, periodKey: string) => Promise<number>,
  ) {}

  /** The alert line this (rep, period) is measured against, for the admin cost report. */
  async alertLineForPeriod(userId: string, periodKey: string): Promise<number> {
    return (await this.lineFor(userId, periodKey)).lineAed;
  }

  private async lineFor(userId: string, periodKey: string): Promise<{ lineAed: number; entitledMessages: number }> {
    const entitledMessages = this.entitledMessagesFor ? await this.entitledMessagesFor(userId, periodKey).catch(() => NaN) : NaN;
    const base = Number.isFinite(entitledMessages) && entitledMessages > 0 ? (entitledMessages / 1000) * this.cfg.alertAedPerThousand : Infinity;
    return { lineAed: (await this.overrideFor?.(userId, periodKey)) ?? base, entitledMessages: Number.isFinite(entitledMessages) ? entitledMessages : 0 };
  }

  /** Record a real Claude call's cost (computed from usage). Zero-cost calls are ignored. */
  async record(userId: string, costClass: SpendClass, model: string, usage: CallUsage): Promise<void> {
    await this.recordAed(userId, costClass, callCostUsd(model, usage) * USD_TO_AED);
  }

  /** Record a pre-computed AED cost (e.g. a summed multi-call import). Never throws for the alert: recording a cost
   *  must not fail because telling the owner did. */
  async recordAed(userId: string, costClass: SpendClass, aed: number): Promise<void> {
    if (!(aed > 0)) return;
    const periodKey = await this.periodKeyFor(userId, this.now());
    const before = (await this.ledger.getForPeriod(userId, periodKey)).totalAed;
    await this.ledger.add(userId, periodKey, costClass, aed);
    if (!this.onAlert) return;
    try {
      // fire once, on the call that first passes the line (before <= line < after)
      const { lineAed, entitledMessages } = await this.lineFor(userId, periodKey);
      const after = before + aed;
      if (before <= lineAed && after > lineAed) {
        const spend = await this.ledger.getForPeriod(userId, periodKey);
        await this.onAlert({ userId, periodKey, spentAed: spend.totalAed, alertLineAed: lineAed, entitledMessages, dominantClass: dominant(spend.byClass) });
      }
    } catch (err) {
      console.warn(`[cost-alert] could not alert the owner (the cost is recorded): ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  /** The rep's recorded cost for their current period, against the alert line. */
  async status(userId: string): Promise<SpendStatus> {
    const periodKey = await this.periodKeyFor(userId, this.now());
    const spend = await this.ledger.getForPeriod(userId, periodKey);
    const { lineAed } = await this.lineFor(userId, periodKey);
    return { periodKey, spentAed: spend.totalAed, alertLineAed: lineAed, fraction: fractionOf(spend.totalAed, lineAed), state: spend.totalAed > lineAed ? 'over' : 'ok', dominantClass: dominant(spend.byClass) };
  }

  /** The alert figures for /health. */
  snapshot(): { alertAedPerThousandMessages: number; jobAlertAed: number } {
    return { alertAedPerThousandMessages: this.cfg.alertAedPerThousand, jobAlertAed: JOB_COST_ALERT_AED };
  }

  /**
   * [SPEND-REPORT] Per-rep Claude spend for THIS billing period — the ops readout of "what is each
   * rep costing". Each rep is scored on their OWN current period (billing windows differ per rep),
   * with the per-class breakdown and BOTH currencies (the ledger stores AED; ops funds the account in
   * USD). Sorted most-expensive first. Durable spend (survives restarts), unlike the rolling /health
   * cost metrics. Cross-tenant, so it is only reachable behind the ops token.
   */
  async report(userIds: string[]): Promise<RepSpend[]> {
    const rows = await Promise.all(userIds.map((userId) => this.reportOne(userId)));
    return rows.sort((a, b) => b.spentAed - a.spentAed);
  }

  private async reportOne(userId: string): Promise<RepSpend> {
    const periodKey = await this.periodKeyFor(userId, this.now());
    const spend = await this.ledger.getForPeriod(userId, periodKey);
    const { lineAed } = await this.lineFor(userId, periodKey);
    const line = Number.isFinite(lineAed) ? lineAed : null;
    return {
      userId,
      periodKey,
      spentAed: spend.totalAed,
      spentUsd: aedToUsd(spend.totalAed),
      alertLineAed: line,
      alertLineUsd: line === null ? null : aedToUsd(line),
      fraction: fractionOf(spend.totalAed, lineAed),
      state: spend.totalAed > lineAed ? 'over' : 'ok',
      calls: spend.byClass.reduce((n, c) => n + c.calls, 0),
      byClass: spend.byClass
        .map((c) => ({ costClass: c.costClass, aed: c.aed, usd: aedToUsd(c.aed), calls: c.calls }))
        .sort((a, b) => b.aed - a.aed),
    };
  }
}

/** One rep's Claude spend this billing period (SPEND-REPORT), AED + USD, with the per-class split. */
export interface RepSpend {
  userId: string;
  periodKey: string;
  spentAed: number;
  spentUsd: number;
  /** The owner's alert line for the period (null when the rep's messages are not known). Nothing is stopped by it. */
  alertLineAed: number | null;
  alertLineUsd: number | null;
  fraction: number;
  state: SpendState;
  calls: number;
  byClass: Array<{ costClass: SpendClass; aed: number; usd: number; calls: number }>;
}

/** AED → USD at the same pegged rate the cost model uses, rounded to cents. */
function aedToUsd(aed: number): number {
  return Math.round((aed / USD_TO_AED) * 100) / 100;
}

function fractionOf(spentAed: number, lineAed: number): number {
  return Number.isFinite(lineAed) && lineAed > 0 ? spentAed / lineAed : 0;
}

function dominant(byClass: Array<{ costClass: SpendClass; aed: number }>): SpendClass | null {
  if (byClass.length === 0) return null;
  return byClass.reduce((a, b) => (b.aed > a.aed ? b : a)).costClass;
}
