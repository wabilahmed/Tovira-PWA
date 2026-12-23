import { loadJson, type LoadFailed } from '../ui/load.js';
/** Client for the hero features: today, cross-client patterns, risk (P4b-*). */

export interface GateState {
  unlocked: boolean;
  counts: { clients: number; notes: number };
  needed: { clients: number; notes: number };
  /** [P34-6] The server's configured gate. Absent on older payloads → derived as counts + needed. */
  thresholds?: { clients: number; notes: number };
  message: string;
}

export interface Pattern {
  id: string;
  title: string;
  description: string;
  confidence: 'observed' | 'tentative';
  evidence: Array<{ clientId: string; name: string }>;
}

export interface RiskItem {
  clientId: string;
  name: string;
  reasons: string[];
  /** [P39-5] Each reason with its receipt (null = no message proves it → not shown). Absent on older servers. */
  details?: Array<{ reason: string; receipt: TodayReceipt | null }>;
}

export interface TodayReceipt { quote: string | null; source: 'message' | 'capture' | 'none' | 'contact'; at: string | null; noteId?: string }

export interface TodayAction {
  // 'match' (INV-MATCH) enters at priority 0 — below every fact — carrying the client's quoted
  // requirement + date in its subline (a suggestion never appears on the register without its receipt).
  kind: 'promise' | 'meeting' | 'cold' | 'risk' | 'match';
  priority: number;
  text: string;
  clientId: string | null;
  /** A dated fact — the reason this is on the register (server-computed). */
  subline?: string;
  /** [P69 · owner] What the client said they care about (one line, from the stored record); absent when nothing is on file. */
  cares?: string;
  /** [P34-2] The client's name; null = genuinely no client ("Your note"); absent on older payloads. */
  clientName?: string | null;
  /** [P34-2] The bare action (no "Due soon:" prefix — the date is in the subline). */
  title?: string;
  /** [P34-2] Whose action — a client-owned promise reads "<name> promised: …". */
  owner?: 'rep' | 'client';
  refId?: string;
  /** [P39-5] A promise's due date (YYYY-MM-DD) — the Overdue / Due today / Due Thu badge. */
  dueDate?: string;
  /** [P34-7] Where it came from, sent with the list. Absent on a list cached before this field existed. */
  receipt?: TodayReceipt;
}

/** [P105 · owner, Prompt 98] The one summary for clients who were already quiet when their chat, email or call was added. */
export interface QuietSummary { count: number; clients: Array<{ id: string; name: string; silentDays: number }> }
type TodayBody = { actions: TodayAction[]; refreshesRemaining?: number; quietSummary?: unknown };
/** The summary as the server sent it, or nothing when it is absent or not in the expected shape. */
function quietOf(body: TodayBody): { quietSummary?: QuietSummary } {
  const q = body.quietSummary as QuietSummary | undefined;
  return q && typeof q.count === 'number' && q.count > 0 && Array.isArray(q.clients) ? { quietSummary: q } : {};
}

export class HeroClient {
  constructor(private readonly baseUrl: string = '') {}

  private async get<T>(path: string, pick: (body: unknown) => T, fallback: T): Promise<T> {
    try {
      const res = await fetch(`${this.baseUrl}${path}`, { credentials: 'include' });
      if (res.status !== 200) return fallback;
      return pick(await res.json());
    } catch {
      return fallback;
    }
  }

  status(): Promise<GateState | null> {
    return this.get('/hero/status', (b) => b as GateState, null);
  }
  patterns(): Promise<Pattern[]> {
    return this.get('/hero/patterns', (b) => (b as { patterns: Pattern[] }).patterns, []);
  }
  risk(): Promise<RiskItem[]> {
    return this.get('/hero/risk', (b) => (b as { atRisk: RiskItem[] }).atRisk, []);
  }
  /** [P34-5] The day's list plus how many manual refreshes are left (null if the server didn't say). */
  today(): Promise<{ actions: TodayAction[]; refreshesRemaining: number | null; quietSummary?: QuietSummary }> {
    return this.get(
      '/today',
      (b) => {
        const body = b as TodayBody;
        return { actions: body.actions, refreshesRemaining: typeof body.refreshesRemaining === 'number' ? body.refreshesRemaining : null, ...quietOf(body) };
      },
      { actions: [], refreshesRemaining: null },
    );
  }

  /** [P90-1] Today's list, or LOAD_FAILED when it did not come back. A 402 (the list is paused) is the empty list. */
  todayResult(): Promise<{ actions: TodayAction[]; refreshesRemaining: number | null; quietSummary?: QuietSummary } | LoadFailed> {
    return loadJson(`${this.baseUrl}/today`, (b) => {
      const body = b as TodayBody;
      return { actions: body.actions, refreshesRemaining: typeof body.refreshesRemaining === 'number' ? body.refreshesRemaining : null, ...quietOf(body) };
    }, { actions: [], refreshesRemaining: null });
  }

  /** [P47-2] Today showed these going-quiet cards: the alert reached the rep (the server re-checks each). Best effort. */
  async coldShown(clientIds: string[]): Promise<void> {
    try {
      await fetch(`${this.baseUrl}/today/cold-shown`, { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ clientIds }) });
    } catch { /* best effort: a missed report only means no win-back credit */ }
  }

  /** [P106 · owner, Prompt 99] "Got it" on the first-import summary: kept with the account, so it stays gone. */
  async dismissQuietSummary(): Promise<boolean> {
    try {
      const res = await fetch(`${this.baseUrl}/today/quiet-summary/dismiss`, { method: 'POST', credentials: 'include' });
      return res.ok;
    } catch { return false; }
  }

  /** Manual refresh of today's priorities (rate-limited server-side). */
  async refreshToday(): Promise<{ actions: TodayAction[]; refreshesRemaining: number; quietSummary?: QuietSummary } | 'rate_limited' | null> {
    try {
      const res = await fetch(`${this.baseUrl}/today/refresh`, { method: 'POST', credentials: 'include' });
      if (res.status === 429) return 'rate_limited';
      if (res.status !== 200) return null;
      const body = (await res.json()) as TodayBody & { refreshesRemaining: number };
      return { actions: body.actions, refreshesRemaining: body.refreshesRemaining, ...quietOf(body) };
    } catch {
      return null;
    }
  }
}
