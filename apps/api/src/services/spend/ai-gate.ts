import type { AiAllowanceRepository } from '../../ports/ai-allowance-repository.js';
import type { AiPauseRepository } from '../../ports/ai-pause-repository.js';
import { allowanceWindow, openAllowanceWindow, type AllowanceWindowInput, type PlanAllowance } from './ai-period.js';

/**
 * [USAGE-ALLOWANCE · D14 runtime kill switch] Reads the DB pause flag with a cache of at most `ttlMs`
 * (default 30s), so the gate stays fast but a runtime pause takes effect within the window. The
 * `envForced` boot flag (AI_PAUSED env) forces pause ON regardless of the DB. On a read error the last
 * known value is kept (fail to the last-good state, never crash a call).
 */
export class PauseFlagCache {
  private cached = false;
  private at = -Infinity;
  constructor(
    private readonly repo: AiPauseRepository,
    private readonly envForced = false,
    private readonly ttlMs = 30_000,
    private readonly now: () => number = () => Date.now(),
  ) {}
  async paused(): Promise<boolean> {
    if (this.envForced) return true;
    if (this.now() - this.at >= this.ttlMs) {
      try { this.cached = await this.repo.getPaused(); this.at = this.now(); } catch { /* keep last good */ }
    }
    return this.cached;
  }
}

/**
 * [USAGE-ALLOWANCE · Task 3] THE GATE. Every paid model call goes through `run()`. Nothing else may
 * reach a provider.
 *
 * [P99 · owner, Prompt 92, 8 Dec] There is NO per-rep cost stop. A rep is limited only by their messages (plan
 * messages plus pack messages), which are counted before a chat or a note is read; a rep with messages left is never
 * refused here for what their AI calls cost. What stays: the global pause switch (below), the limits on a single job
 * (the longest chat that is read, the output ceiling of one call), and the owner's alerts, which block nothing.
 *
 * Before the call: refuse if the kill switch is on (except an exempt call); estimate the WORST-CASE cost and note it
 * against the account's window (bookkeeping only: when the window has no room left, the call runs all the same).
 * After the call: settle the ACTUAL cost and record it in the global monthly total for the email alert (which never
 * blocks).
 *
 * OWNERLESS calls (the canary, erasure re-summarisation) have no account, so the per-account reservation
 * is skipped — but they still pass through the gate (kill-switch check + global record), so the
 * "no ungated provider calls" guard still covers them.
 */

/** Why a call was refused BEFORE reaching the provider. [P99 · owner] Only the global pause: 'account_limit' (the
 *  per-rep cost stop) is gone. */
export type GateRefusalReason = 'kill_switch';

export class AiGateRefused extends Error {
  override name = 'AiGateRefused';
  constructor(readonly reason: GateRefusalReason) {
    super(`AI call refused: ${reason}`);
  }
}

/**
 * The longest legitimate single call is a 2-attempt WhatsApp-import extraction at EXTRACTION_MAX_TOKENS;
 * each attempt is bounded by the model-fetch timeout (~60s) so a real call finishes within ~2 minutes.
 * 5 minutes sits safely above that and far above the ~15s sweep interval, so the stale-reservation sweep
 * frees a crashed call's reservation promptly WITHOUT ever expiring one that is still running.
 */
export const AI_RESERVATION_TTL_MS = 5 * 60 * 1000;
/** [P81-2] A batched call: up to ~6 min waiting, a cancel, then a live read of what the batch did not finish (~15 min
 *  worst case). 30 minutes sits above that, so a running batched call never loses its reservation. */
export const BATCH_RESERVATION_TTL_MS = 30 * 60 * 1000;

export interface AiGateDeps {
  allowance: AiAllowanceRepository;
  /** The monthly allowance (D1), in AED. */
  allowanceAed: number;
  /** [P83/P84-5] The plan's messages, and the trial window's AED gate and messages, so a window the gate opens first
   *  opens with the same figures the status would give it. Absent → the plan's / the repository default. */
  messagesAllowance?: number;
  trialAllowanceAed?: number;
  trialMessagesAllowance?: number;
  /** [P96 · owner, Prompt 91] The rep's chosen plan (messages and its AED gate), or null when they have none. */
  planFor?: (userId: string) => Promise<PlanAllowance | null>;
  /** The global email-alert threshold (D13), in AED. */
  alertThresholdAed: number;
  /** The rep's billing window, to derive the monthly allowance period. */
  billingWindowFor: (userId: string) => Promise<AllowanceWindowInput>;
  /** The manual kill switch (D14). May be async (it reads the cached runtime flag). */
  isPaused: () => boolean | Promise<boolean>;
  /** Fired ONCE when the global monthly total crosses the alert threshold. */
  onAlert?: (ym: string, totalAed: number) => void | Promise<void>;
  now?: () => number;
  reservationTtlMs?: number;
}

export interface GateCall<T> {
  /** The rep's id, or null for an ownerless system/legal call (canary, erasure). */
  userId: string | null;
  /** Worst-case cost of this call, AED. Never below the real cost (guaranteed by the estimators). */
  estimateAed: number;
  /** True ONLY for the erasure re-summarisation (a legal obligation) — exempt from the kill switch. */
  exemptFromPause?: boolean;
  /** [P99 · owner] No longer has any effect: no call is refused for the account's cost, started or not. Kept so the
   *  callers that still pass it compile. */
  forceReserve?: boolean;
  /** [P81-2] How long the reservation lives before the stale sweep frees it. Default AI_RESERVATION_TTL_MS (5 min);
   *  a batched call (minutes waiting on the Message Batches API) asks for BATCH_RESERVATION_TTL_MS. */
  reservationTtlMs?: number;
  /** The provider call itself. */
  exec: () => Promise<T>;
  /** The EXACT cost of the call, AED, from its result. */
  actualAedFrom: (result: T) => number;
}

export class AiGate {
  private readonly now: () => number;
  private readonly ttl: number;
  constructor(private readonly deps: AiGateDeps) {
    this.now = deps.now ?? (() => Date.now());
    this.ttl = deps.reservationTtlMs ?? AI_RESERVATION_TTL_MS;
  }

  async run<T>(call: GateCall<T>): Promise<T> {
    // 1. Kill switch — refuse before anything, unless this call is exempt (erasure).
    if (!call.exemptFromPause && (await this.deps.isPaused())) throw new AiGateRefused('kill_switch');

    // 2–4. Reserve the worst case against the account's OWN allowance (ownerless calls skip this).
    let reservationId: string | null = null;
    if (call.userId) {
      const w = allowanceWindow(await this.deps.billingWindowFor(call.userId), this.now());
      await openAllowanceWindow(this.deps.allowance, call.userId, w, { aed: this.deps.allowanceAed, messages: this.deps.messagesAllowance }, { aed: this.deps.trialAllowanceAed, messages: this.deps.trialMessagesAllowance }, this.deps.planFor);
      const r = await this.deps.allowance.reserve(call.userId, w.key, call.estimateAed, this.now() + (call.reservationTtlMs ?? this.ttl));
      // [P99 · owner, Prompt 92] No per-rep cost stop: with no room left in the window the call runs all the same.
      // It then has no reservation, so its actual is left out of the window's settle below; every call's real cost
      // is still recorded in the spend ledger (the owner's alert reads that) and in the global total.
      if (r.ok) reservationId = r.reservationId!;
    }

    // 5–7. Run the call, then settle the ACTUAL (or release on error — the provider charged nothing we
    // can see), and record the spend in the global monthly total for the alert.
    let result: T;
    try {
      result = await call.exec();
    } catch (err) {
      if (call.userId && reservationId) await safe(() => this.deps.allowance.release(call.userId!, reservationId!));
      throw err;
    }
    const actual = Math.max(0, call.actualAedFrom(result));
    if (call.userId && reservationId) await safe(() => this.deps.allowance.settle(call.userId!, reservationId!, actual));
    if (actual > 0) {
      const ym = new Date(this.now()).toISOString().slice(0, 7);
      const g = await safeVal(() => this.deps.allowance.recordGlobal(ym, actual, this.deps.alertThresholdAed));
      if (g?.crossedAlert) await safe(() => Promise.resolve(this.deps.onAlert?.(ym, g.totalAed)));
    }
    return result;
  }
}

/** Settle/record must never turn a successful provider call into a thrown error (the spend is already
 *  incurred; losing a ledger write is acceptable, breaking the rep's result is not). */
async function safe(fn: () => Promise<unknown>): Promise<void> {
  try { await fn(); } catch (err) {
    console.warn(`[ai-gate] post-call bookkeeping failed (call result unaffected): ${err instanceof Error ? err.message : String(err)}`);
  }
}
async function safeVal<T>(fn: () => Promise<T>): Promise<T | null> {
  try { return await fn(); } catch (err) {
    console.warn(`[ai-gate] global-record failed (call result unaffected): ${err instanceof Error ? err.message : String(err)}`);
    return null;
  }
}

/**
 * The single process-wide gate (mirrors metered.ts's setSpendSink idiom). Set ONCE at boot (index.ts);
 * the gated provider wrappers read it. When unset (unit tests that build services directly), the
 * wrappers pass straight through — the wiring guard asserts prod actually sets it, so a boot that forgot
 * can never ship dark.
 */
let gate: AiGate | null = null;
export function setAiGate(g: AiGate | null): void {
  gate = g;
}
export function currentAiGate(): AiGate | null {
  return gate;
}
