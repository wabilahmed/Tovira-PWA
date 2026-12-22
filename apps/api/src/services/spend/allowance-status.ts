import type { AiAllowanceRepository } from '../../ports/ai-allowance-repository.js';
import { allowanceWindow, openAllowanceWindow, windowAllowance, type AllowanceWindowInput, type PlanAllowance } from './ai-period.js';

/**
 * The rep's messages for this window: the plan's, the packs', how many were read, how many are left.
 *
 * [P99 · owner, Prompt 92, 8 Dec] Messages are the only limit a rep has. The AED figures below are bookkeeping for
 * the owner's cost report; nothing a rep does is stopped by them, and no "AI stopped" state is derived from them.
 */
export interface AllowanceStatus {
  allowanceAed: number;
  topupAed: number;
  spentAed: number;
  reservedAed: number;
  availableAed: number;
  /** When this window's allowance resets (ms) — the "paused until …" banner date (D9). */
  resetAtMs: number;
  /** [P37] The top-up balance still unspent, as a whole % of the monthly allowance (rounded down) — "Extra
   *  usage: +80% left (never expires)". The month is used first, so this only falls once the month is spent. */
  extraPercentLeft: number;
  /** [P83] Messages: the plan's messages this window (10,000). */
  messagesAllowance: number;
  /** [P83] Messages read from imported chats this window. */
  messagesUsed: number;
  /** [P83] Plan + pack messages available this window. */
  messagesTotal: number;
  /** [P83] Messages left (the month's first, then packs). */
  messagesLeft: number;
  /** [P83] Pack messages still unused (never expire): "Extra messages: 1,500 left". */
  packMessagesLeft: number;
  /** [P83] No messages left: imports stop until a pack or the reset. */
  messagesExhausted: boolean;
  /** [P83] "+N messages added" by the last pack this window, or null. */
  lastTopupMessages: number | null;
  /** [P84-5] This is the trial's window (5,000 messages, no monthly reset). */
  trial: boolean;
}

export interface AllowanceStatusDeps {
  allowance: AiAllowanceRepository;
  allowanceAed: number;
  /** [P83] Messages a month on the plan (config.monthlyMessages). Default 10,000. */
  messagesAllowance?: number;
  /** [P84-5] The trial window's AED gate (AED 30) and messages (5,000). Absent → the plan's. */
  trialAllowanceAed?: number;
  trialMessagesAllowance?: number;
  /** [P96 · owner, Prompt 91] The rep's chosen plan (messages and its AED gate), or null when they have none. */
  planFor?: (userId: string) => Promise<PlanAllowance | null>;
  billingWindowFor: (userId: string) => Promise<AllowanceWindowInput>;
  now?: () => number;
}

export class AllowanceStatusService {
  private readonly now: () => number;
  constructor(private readonly deps: AllowanceStatusDeps) {
    this.now = deps.now ?? (() => Date.now());
  }

  /** Open (or read) this window's row with the right figures: the trial's for a trial window, else the plan's. */
  private async open(userId: string, w: { key: string; startMs: number }) {
    const defaults = { aed: this.deps.allowanceAed, messages: this.deps.messagesAllowance };
    const trial = { aed: this.deps.trialAllowanceAed, messages: this.deps.trialMessagesAllowance };
    await openAllowanceWindow(this.deps.allowance, userId, w, defaults, trial, this.deps.planFor);
    const a = windowAllowance(w.key, defaults, trial);
    return this.deps.allowance.ensureMonth(userId, w.key, w.startMs, a.aed, a.messages); // already open: read back as it is
  }

  async status(userId: string): Promise<AllowanceStatus> {
    const w = allowanceWindow(await this.deps.billingWindowFor(userId), this.now());
    const m = await this.open(userId, w);
    const availableAed = m.allowanceAed + m.topupAed;
    return {
      allowanceAed: m.allowanceAed,
      topupAed: m.topupAed,
      spentAed: m.spentAed,
      reservedAed: m.reservedAed,
      availableAed,
      resetAtMs: w.endMs,
      extraPercentLeft: m.allowanceAed > 0
        ? Math.floor((Math.max(0, m.topupAed - Math.max(0, m.spentAed - m.allowanceAed)) / m.allowanceAed) * 100 + 1e-9)
        : 0,
      messagesAllowance: m.messagesAllowance,
      messagesUsed: m.messagesUsed,
      messagesTotal: m.messagesAllowance + m.messagesTopup,
      messagesLeft: Math.max(0, m.messagesAllowance + m.messagesTopup - m.messagesUsed),
      packMessagesLeft: Math.max(0, m.messagesTopup - Math.max(0, m.messagesUsed - m.messagesAllowance)),
      messagesExhausted: m.messagesUsed >= m.messagesAllowance + m.messagesTopup,
      lastTopupMessages: m.lastTopupMessages,
      trial: w.key.startsWith('trial:'),
    };
  }

  /** [P83] May a chat with `messages` to read be imported now? Only when enough messages are left (month + packs).
   *  [P99 · owner] Nothing else is asked: there is no cost stop. A chat with nothing to read always may. */
  async canRead(userId: string, messages: number): Promise<{ ok: boolean; messagesLeft: number; status: AllowanceStatus }> {
    const status = await this.status(userId);
    return { ok: messages <= 0 || messages <= status.messagesLeft, messagesLeft: status.messagesLeft, status };
  }

  /** [P83] Count a capture's messages, once per note (the month's first, then packs): a chat's messages to read, or
   *  1 for a voice note or a typed note [P99 · owner]. True when counted now or already counted; false when not
   *  enough are left (the capture then waits, unread). */
  async chargeMessages(userId: string, noteId: string, messages: number): Promise<boolean> {
    if (messages <= 0) return true;
    const w = allowanceWindow(await this.deps.billingWindowFor(userId), this.now());
    await this.open(userId, w);
    return (await this.deps.allowance.chargeMessages(userId, w.key, noteId, messages)) !== 'insufficient';
  }

  /** [P84-6] Reading a chat failed for good: give its messages back (once). Returns how many. */
  refundMessages(userId: string, noteId: string): Promise<number> {
    return this.deps.allowance.refundMessages(userId, noteId);
  }

  /** [P84-9] Were this chat's messages already counted? */
  isCharged(userId: string, noteId: string): Promise<boolean> {
    return this.deps.allowance.isCharged(userId, noteId);
  }

  /** [P101] What each of these items used, in messages (absent: not counted yet). */
  chargedMessages(userId: string, noteIds: string[]): Promise<Map<string, number>> {
    return this.deps.allowance.chargedMessages(userId, noteIds);
  }
}
