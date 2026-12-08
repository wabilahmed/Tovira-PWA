import type { OpsAlertRepository } from '../../ports/ops-alert-repository.js';
import { COST_ALERT_AED_PER_1000_MESSAGES, JOB_COST_ALERT_AED } from './spend-service.js';

/**
 * [P99 · owner, Prompt 92, 8 Dec] The owner's two cost alerts. They replace the per-rep cost stop:
 *   1. a rep's AI cost passes AED 9 per 1,000 messages they are entitled to (plan messages plus pack messages);
 *   2. a single job costs more than AED 30.
 * Each goes to the owner (every address in ADMIN_EMAILS) and names the account and the figure. Neither blocks
 * anything, and the rep is told nothing. Each is also kept as an ops alert (shown on /health); the per-rep one is sent
 * once per rep per period.
 */
export interface CostAlertDeps {
  opsAlerts: Pick<OpsAlertRepository, 'createIfAbsent'>;
  /** Sends to every admin address. */
  send: (m: { subject: string; text: string }) => Promise<void>;
  /** The account's email address, to name it. */
  emailFor: (userId: string) => Promise<string | null>;
  now?: () => number;
}

const aed = (n: number): string => `AED ${n.toFixed(2)}`;
const NOTHING_BLOCKED = 'This is an alert only. Nothing was paused or blocked, and the rep was not told.';

export function createCostAlerts(deps: CostAlertDeps) {
  const name = async (userId: string): Promise<string> => (await deps.emailFor(userId).catch(() => null)) ?? `account ${userId}`;
  return {
    /** A rep's AI cost passed their alert line for the period. Once per rep per period. */
    async repOverLine(e: { userId: string; periodKey: string; spentAed: number; alertLineAed: number; entitledMessages: number }): Promise<void> {
      const created = await deps.opsAlerts.createIfAbsent({
        kind: 'cost_alert_rep',
        userId: e.userId,
        dedupeKey: `costline:${e.userId}:${e.periodKey}`,
        detail: { spentAed: round2(e.spentAed), alertLineAed: round2(e.alertLineAed), entitledMessages: e.entitledMessages, aedPerThousandMessages: COST_ALERT_AED_PER_1000_MESSAGES },
      });
      if (!created) return;
      const who = await name(e.userId);
      await deps.send({
        subject: `Tovira cost alert: ${who} has passed AED ${COST_ALERT_AED_PER_1000_MESSAGES} per 1,000 messages`,
        text: `${who} has an AI cost of ${aed(e.spentAed)} this period. Their line is ${aed(e.alertLineAed)}: AED ${COST_ALERT_AED_PER_1000_MESSAGES} for every 1,000 of the ${e.entitledMessages.toLocaleString('en-US')} messages they are entitled to (plan messages plus pack messages). ${NOTHING_BLOCKED}`,
      });
    },
    /** One job (one chat read) finished and cost more than AED 30. */
    async job(e: { userId: string; costAed: number; calls?: number }): Promise<void> {
      if (!(e.costAed > JOB_COST_ALERT_AED)) return;
      const at = (deps.now ?? Date.now)();
      await deps.opsAlerts.createIfAbsent({ kind: 'cost_alert_job', userId: e.userId, dedupeKey: `costjob:${e.userId}:${at}:${Math.random().toString(36).slice(2, 8)}`, detail: { costAed: round2(e.costAed), calls: e.calls ?? null, lineAed: JOB_COST_ALERT_AED } });
      const who = await name(e.userId);
      await deps.send({
        subject: `Tovira cost alert: one job cost ${aed(e.costAed)} (${who})`,
        text: `A single job for ${who} cost ${aed(e.costAed)}, more than the AED ${JOB_COST_ALERT_AED} line for one job${e.calls ? ` (${e.calls} model calls)` : ''}. ${NOTHING_BLOCKED}`,
      });
    },
  };
}
export type CostAlerts = ReturnType<typeof createCostAlerts>;

function round2(n: number): number { return Math.round(n * 100) / 100; }
