/**
 * [USAGE-ALLOWANCE] The AI-allowance ledger (Task 2). Per-account, per-monthly-window usage with an
 * atomic reservation protocol, plus a global calendar-month spend record for the email alert only
 * (never a wall — D13 removed). All AED.
 *
 * A window row holds: the monthly `allowanceAed` (D1), the `topupAed` available this window (carried-in
 * remainder + purchases, D7/D8), settled `spentAed`, and in-flight `reservedAed`. Available this window
 * = allowanceAed + topupAed. The gate (Task 3) reserves worst-case BEFORE a call and settles the actual
 * AFTER, so two parallel calls can never both fit the same headroom.
 */
export interface AiMonth {
  userId: string;
  periodKey: string;
  periodStartMs: number;
  allowanceAed: number;
  topupAed: number;
  spentAed: number;
  reservedAed: number;
  /** [USAGE-ALLOWANCE · sticky exhaustion] Set true the moment a reserve is REFUSED for insufficient
   *  allowance this window; the meter then reads 100% even if settled spend is below the allowance
   *  (the worst-case estimate over-locks). Cleared by a top-up (and reset by a new window). */
  displayExhausted: boolean;
  /** [P83] The plan's messages this window (10,000). */
  messagesAllowance: number;
  /** [P83] Pack messages available this window: carried in (packs never expire) + bought. */
  messagesTopup: number;
  /** [P83] Messages read from imported chats this window (stripped of chatter). Notes never count. */
  messagesUsed: number;
  /** [P83] The messages the last pack added this window ("+1,500 messages added"), or null. */
  lastTopupMessages: number | null;
}

/** [P83] The outcome of counting a chat's messages: counted now, already counted (a retry), or not enough left. */
export type MessageChargeResult = 'charged' | 'already' | 'insufficient';

export interface ReserveResult {
  ok: boolean;
  reservationId?: string;
}

export interface GlobalSpendResult {
  totalAed: number;
  /** True ONLY on the settle that pushes the calendar-month total across the alert threshold — one-shot. */
  crossedAlert: boolean;
}

export interface AiAllowanceRepository {
  /** Ensure this window's row exists, carrying forward the previous window's REMAINING top-up (D7/D8).
   *  Idempotent: an existing row is returned unchanged. */
  ensureMonth(userId: string, periodKey: string, periodStartMs: number, allowanceAed: number, messagesAllowance?: number): Promise<AiMonth>;

  /** [P83] Count an imported chat's messages against this window, ONCE per note, atomically: succeeds only if
   *  used + messages <= allowance + topup. A note already counted returns 'already' and changes nothing. */
  chargeMessages(userId: string, periodKey: string, noteId: string, messages: number): Promise<MessageChargeResult>;

  /** [P84-6] Give back what was counted for this note (to the window it was counted in), once: the charge row goes, so a
   *  later Try again counts it afresh. Returns the messages given back (0 when nothing was counted). */
  refundMessages(userId: string, noteId: string): Promise<number>;

  /** [P84-9] Have this note's messages already been counted? (A counted chat never waits for messages.) */
  isCharged(userId: string, noteId: string): Promise<boolean>;

  /** [P101 · owner, Prompt 96] The messages counted for each of these notes (absent: not counted), so the rep can see
   *  what an item used. */
  chargedMessages(userId: string, noteIds: string[]): Promise<Map<string, number>>;

  /** Atomically reserve `estimateAed` against this window. Succeeds ONLY if
   *  spent + reserved + estimate <= allowance + topup, as a single conditional update. On success the
   *  reservation is recorded (open, with `expiresAtMs`) so it can be settled or expired later. */
  reserve(userId: string, periodKey: string, estimateAed: number, expiresAtMs: number): Promise<ReserveResult>;

  /** Settle an open reservation: release its estimate from `reserved` and add `actualAed` to `spent`. */
  settle(userId: string, reservationId: string, actualAed: number): Promise<void>;

  /** Release an open reservation WITHOUT charging (a refused/aborted call). Frees its estimate. */
  release(userId: string, reservationId: string): Promise<void>;

  /** Expire every open reservation past its expiry (a crashed mid-call), freeing its estimate. Returns
   *  the number expired. */
  expireStale(nowMs: number): Promise<number>;

  /** Credit a confirmed top-up to this window (D6/D12): raises available, so the meter's % drops (D8). */
  topUp(userId: string, periodKey: string, addedAed: number, addedMessages?: number): Promise<void>;

  /** [FIX 5] Credit a top-up EXACTLY ONCE for a Stripe event, atomically. In ONE transaction: record the
   *  event as processed (insert-gated on `eventId`) AND credit the window. Returns true if it credited,
   *  false if the event was already processed (idempotent replay). If the credit fails the whole
   *  transaction rolls back — the event is NOT recorded — so the caller returns a non-2xx and Stripe's
   *  retry credits it. This replaces record-before-process for the top-up path, so a credit is never lost. */
  creditTopUpOnce(
    eventId: string,
    userId: string,
    periodKey: string,
    periodStartMs: number,
    allowanceAed: number,
    addedAed: number,
    /** [P83] The pack's messages (also recorded as the window's lastTopupMessages). */
    addedMessages?: number,
  ): Promise<boolean>;

  /** [P96 · owner, Prompt 91] Set this window's plan figures to the rep's chosen plan: its messages and its AED gate
   *  (absolute, never "add", so a repeat changes nothing). A raise with "Start now" lifts the month this way; what was
   *  used stays used. A raise clears the sticky stop. Returns the row, or null if the window does not exist. */
  setPlanAllowance(userId: string, periodKey: string, allowanceAed: number, messagesAllowance: number): Promise<AiMonth | null>;

  /** The current window row, for the meter. null if none yet. */
  getMonth(userId: string, periodKey: string): Promise<AiMonth | null>;

  /** Add settled spend to the GLOBAL calendar-month (`ym` = 'YYYY-MM') total. Flags the single crossing
   *  of `alertThresholdAed` so exactly one alert email is sent; never blocks. */
  recordGlobal(ym: string, aed: number, alertThresholdAed: number): Promise<GlobalSpendResult>;
}
