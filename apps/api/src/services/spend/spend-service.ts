import type { SpendLedgerRepository, SpendClass } from '../../ports/spend-ledger-repository.js';
import { callCostUsd, USD_TO_AED, type CallUsage } from '../metrics/model-budget.js';

export type SpendState = 'ok' | 'warn' | 'capped';

export interface SpendStatus {
  periodKey: string;
  spentAed: number;
  capAed: number;
  fraction: number;
  state: SpendState;
  dominantClass: SpendClass | null;
}

/** Resolve a rep's current BILLING-period key (so the cap window matches the invoice window). */
export type PeriodKeyFor = (userId: string, nowMs: number) => Promise<string>;

/** Notified when a rep first crosses the warn threshold in a period (CAP-WARN). Idempotency is the
 *  handler's concern (one ops alert per rep per period). */
export type WarnHandler = (e: { userId: string; periodKey: string; spentAed: number; capAed: number; dominantClass: SpendClass | null }) => Promise<void>;

/** Per-account override of the cap for a period (CAP-OVERRIDE). Returns null → the config cap holds. */
export type OverrideFor = (userId: string, periodKey: string) => Promise<number | null>;

/**
 * [SPEND-CAP] The per-account Claude-spend failsafe. Accumulates real AED per rep per billing period
 * (durable), reports how close a rep is to the cap, and answers `canSpend` for the enforcement gate.
 * A hard ceiling protects against a runaway rep or a defect costing more than the account earns;
 * enforcement DEGRADES rather than blocks (see the sweep/recall gates) — this service only measures
 * and classifies. Embeddings and transcription are not Claude spend and are never recorded here.
 */
export class SpendService {
  constructor(
    private readonly ledger: SpendLedgerRepository,
    private readonly periodKeyFor: PeriodKeyFor,
    private readonly cfg: { capAed: number; warnFraction: number; trialCapAed?: number },
    private readonly now: () => number = () => Date.now(),
    /** CAP-OVERRIDE: raises the cap for a named rep+period. Optional. */
    private readonly overrideFor?: OverrideFor,
    /** CAP-WARN: fired the first time a rep crosses the warn line in a period. Optional. */
    private readonly onWarn?: WarnHandler,
    /** [P83] The AED a rep's packs added to the gate this window: a paid period's failsafe rises by the same amount,
     *  so the failsafe and the gate stop at the same line. Optional. */
    private readonly packAedFor?: (userId: string) => Promise<number>,
    /** [P96 · owner, Prompt 91] "The failsafe scales the same way." The failsafe of a rep's paid period before packs:
     *  the AED gate of their chosen plan (AED 6 per 1,000 messages), times twelve for a yearly period (the ledger's
     *  period is the whole year). Null or absent → the configured cap. */
    private readonly planCapFor?: (userId: string) => Promise<number | null>,
  ) {}

  /**
   * [TRIAL-FARM] The cap for this (rep, period), status-aware. A TRIAL period (periodKey `t:…`, set by
   * periodKeyFrom for a trialing account) uses the tighter `trialCapAed` — a 14-day trial must not be
   * allowed to burn most of a paying month's COGS. Paid/expired periods use the full `capAed`. An ops
   * override still wins over either base (it can raise a specific rep+period).
   */
  /** [P44-2] The cap this (rep, period) is held to, for the ops cost report: the same rule as enforcement. */
  capForPeriod(userId: string, periodKey: string): Promise<number> {
    return this.capFor(userId, periodKey);
  }

  private async capFor(userId: string, periodKey: string): Promise<number> {
    const trial = periodKey.startsWith('t:');
    const extra = !trial && this.packAedFor ? Math.max(0, await this.packAedFor(userId).catch(() => 0)) : 0;
    const planCap = !trial && this.planCapFor ? await this.planCapFor(userId).catch(() => null) : null;
    const base = trial ? (this.cfg.trialCapAed ?? this.cfg.capAed) : (planCap ?? this.cfg.capAed) + extra;
    return (await this.overrideFor?.(userId, periodKey)) ?? base;
  }

  /** Record a real Claude call's cost (computed from usage). Zero-cost calls are ignored. */
  async record(userId: string, costClass: SpendClass, model: string, usage: CallUsage): Promise<void> {
    await this.recordAed(userId, costClass, callCostUsd(model, usage) * USD_TO_AED);
  }

  /** Record a pre-computed AED cost (e.g. a summed multi-call import). */
  async recordAed(userId: string, costClass: SpendClass, aed: number): Promise<void> {
    if (!(aed > 0)) return;
    const periodKey = await this.periodKeyFor(userId, this.now());
    const before = (await this.ledger.getForPeriod(userId, periodKey)).totalAed;
    await this.ledger.add(userId, periodKey, costClass, aed);
    // CAP-WARN: fire once, on the call that first crosses the warn line (before < warn ≤ after).
    if (this.onWarn) {
      const capAed = await this.capFor(userId, periodKey);
      const warnAt = capAed * this.cfg.warnFraction;
      const after = before + aed;
      if (before < warnAt && after >= warnAt) {
        const spend = await this.ledger.getForPeriod(userId, periodKey);
        await this.onWarn({ userId, periodKey, spentAed: spend.totalAed, capAed, dominantClass: dominant(spend.byClass) });
      }
    }
  }

  /** The rep's spend state for their current period. */
  async status(userId: string): Promise<SpendStatus> {
    const periodKey = await this.periodKeyFor(userId, this.now());
    const spend = await this.ledger.getForPeriod(userId, periodKey);
    const capAed = await this.capFor(userId, periodKey);
    const fraction = capAed > 0 ? spend.totalAed / capAed : 0;
    const state: SpendState = spend.totalAed >= capAed ? 'capped' : fraction >= this.cfg.warnFraction ? 'warn' : 'ok';
    return { periodKey, spentAed: spend.totalAed, capAed, fraction, state, dominantClass: dominant(spend.byClass) };
  }

  /** The enforcement predicate: false only once the rep is capped. */
  async canSpend(userId: string): Promise<boolean> {
    return (await this.status(userId)).state !== 'capped';
  }

  /** Compact cap config for /health (ops watches this next to the rolling cost metrics). */
  snapshot(): { capAed: number; warnFraction: number; trialCapAed: number } {
    return { capAed: this.cfg.capAed, warnFraction: this.cfg.warnFraction, trialCapAed: this.cfg.trialCapAed ?? this.cfg.capAed };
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
    const capAed = await this.capFor(userId, periodKey);
    const fraction = capAed > 0 ? spend.totalAed / capAed : 0;
    const state: SpendState = spend.totalAed >= capAed ? 'capped' : fraction >= this.cfg.warnFraction ? 'warn' : 'ok';
    return {
      userId,
      periodKey,
      spentAed: spend.totalAed,
      spentUsd: aedToUsd(spend.totalAed),
      capAed,
      capUsd: aedToUsd(capAed),
      fraction,
      state,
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
  capAed: number;
  capUsd: number;
  fraction: number;
  state: SpendState;
  calls: number;
  byClass: Array<{ costClass: SpendClass; aed: number; usd: number; calls: number }>;
}

/** AED → USD at the same pegged rate the cost model uses, rounded to cents. */
function aedToUsd(aed: number): number {
  return Math.round((aed / USD_TO_AED) * 100) / 100;
}

function dominant(byClass: Array<{ costClass: SpendClass; aed: number }>): SpendClass | null {
  if (byClass.length === 0) return null;
  return byClass.reduce((a, b) => (b.aed > a.aed ? b : a)).costClass;
}
