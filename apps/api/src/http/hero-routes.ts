import type { IncomingMessage, ServerResponse } from 'node:http';
import type { AuthService } from '../services/auth/auth-service.js';
import { liveNames } from '../services/clients/live-names.js';
import { withClientNames, type HeroService, type TodayAction } from '../services/hero/hero-service.js';
import type { ClientRepository } from '../ports/client-repository.js';
import { PrioritiesService, RefreshLimitError } from '../services/hero/priorities-service.js';
import type { BillingService } from '../services/billing/billing-service.js';
import { extractToken, sendJson, requireEntitled } from './helpers.js';

export interface HeroRouteDeps {
  auth: AuthService;
  hero: HeroService;
  priorities: PrioritiesService;
  billing: BillingService;
  /** [P34-2] Names for a cached list that predates clientName (optional: absent → served as cached). */
  clients?: Pick<ClientRepository, 'listByUser' | 'listRenamesByUser'>;
  /** [P47] Applies an erasure restriction opened after the cached list was computed. Optional for older wiring. */
  withholdRestricted?: (userId: string, actions: TodayAction[]) => Promise<TodayAction[]>;
  /** [P69 · owner] One "Cares about" line per client (clientId → line). Optional: absent → no line. */
  careLines?: (userId: string, clients: ReadonlyMap<string, string>) => Promise<Map<string, string>>;
  /** [P105 · owner, Prompt 98] "First import is calm": no going-cold card for these clients, one summary instead. */
  quiet?: { calmIds(userId: string): Promise<Set<string>>; summary(userId: string, nowMs: number, dismissedAtMs?: number | null): Promise<{ count: number; clients: Array<{ id: string; name: string; silentDays: number }> }>; dismissMark(userId: string, nowMs: number): Promise<number> };
  /** [P106 · owner, Prompt 99] "Got it" on that summary, kept with the account: once dismissed it stays gone. */
  quietDismiss?: { get(userId: string): Promise<number | null>; set(userId: string, atMs: number): Promise<void> };
}

const GET_PATHS = ['/hero/status', '/hero/patterns', '/hero/risk', '/today'];

/** GET /hero/status, /hero/patterns, /hero/risk, /today; POST /today/refresh, /today/quiet-summary/dismiss. */
export async function handleHeroRoute(
  req: IncomingMessage,
  res: ServerResponse,
  deps: HeroRouteDeps,
): Promise<boolean> {
  const method = req.method ?? 'GET';
  const path = (req.url ?? '/').split('?')[0]!;
  const isGet = method === 'GET' && GET_PATHS.includes(path);
  const isRefresh = method === 'POST' && path === '/today/refresh';
  const isQuietDismiss = method === 'POST' && path === '/today/quiet-summary/dismiss';
  if (!isGet && !isRefresh && !isQuietDismiss) return false;

  const identity = await deps.auth.authenticate(extractToken(req));
  if (!identity) {
    sendJson(res, 401, { error: 'unauthorized' });
    return true;
  }
  const userId = identity.userId;
  // Today's register + patterns/risk are premium — a lapsed trial gets a 402.
  if (!(await requireEntitled(deps.billing, userId, res))) return true;
  const now = Date.now();
  // [P106 · owner, Prompt 99] "Got it" on the first-import summary: once dismissed it stays gone.
  const dismissedAt = deps.quietDismiss ? await deps.quietDismiss.get(userId) : null;

  if (isQuietDismiss) {
    if (deps.quiet && deps.quietDismiss) await deps.quietDismiss.set(userId, await deps.quiet.dismissMark(userId, now));
    sendJson(res, 200, { dismissed: true });
    return true;
  }

  if (isRefresh) {
    try {
      const fresh = await deps.priorities.refresh(userId, now);
      // [P105] first import is calm: the same rule as GET /today
      const calmNow = deps.quiet ? await deps.quiet.calmIds(userId) : new Set<string>();
      const actions = fresh.filter((a) => !(a.kind === 'cold' && a.clientId && calmNow.has(a.clientId)));
      const quietSummary = deps.quiet ? await deps.quiet.summary(userId, now, dismissedAt) : null;
      sendJson(res, 200, { actions, refreshesRemaining: await deps.priorities.refreshesRemaining(userId, now), ...(quietSummary && quietSummary.count > 0 ? { quietSummary } : {}) });
    } catch (err) {
      if (err instanceof RefreshLimitError) {
        sendJson(res, 429, { error: 'rate_limited', message: 'You’ve hit today’s refresh limit. Your list updates again tomorrow.' });
      } else throw err;
    }
    return true;
  }

  if (path === '/hero/status') sendJson(res, 200, await deps.hero.status(userId));
  else if (path === '/hero/patterns') sendJson(res, 200, { patterns: await deps.hero.patterns(userId, now) });
  else if (path === '/hero/risk') {
    // [P105] first import is calm: the silence of an old chat that was added is not a risk reason (a deal is still
    // listed when two other reasons stand)
    const calm = deps.quiet ? await deps.quiet.calmIds(userId) : new Set<string>();
    const atRisk = (await deps.hero.risk(userId, now))
      .map((r) => {
        if (!calm.has(r.clientId)) return r;
        const details = r.details.filter((d) => !d.reason.startsWith('No contact in '));
        return { ...r, details, reasons: details.map((d) => d.reason) };
      })
      .filter((r) => r.reasons.length >= 2);
    sendJson(res, 200, { atRisk });
  }
  // /today serves the PRECOMPUTED cache (cost-guard #3); zero model calls here. [NOTIF-REWORK Task 5]
  // [AUDIT item 3] The `groups` grouping was computed on every Today load via hero.patterns()+risk(),
  // each a full per-client signals scan — a 400-client rep paid for it on every app open — and the web
  // only ever reads `actions`. Dropped. `actions` (the flat feed) and `refreshesRemaining` are unchanged.
  else {
    const cached = await deps.priorities.getForToday(userId, now);
    // [P34-2] A list cached before clientName existed gets names here (one client list, no model call). [P49] And a list
    // cached before a rename shows the client's current name: in clientName and wherever the old name sits in the text.
    // The receipt quote is never rewritten.
    let named = cached;
    if (deps.clients) {
      const live = await liveNames(deps.clients, userId);
      named = withClientNames(cached, new Map((await deps.clients.listByUser(userId)).map((c) => [c.id, c.name]))).map((a) => (a.clientId ? {
        ...a,
        clientName: live.name(a.clientId) ?? a.clientName,
        text: live.rewrite(a.clientId, a.text),
        ...(a.title !== undefined && a.title !== null ? { title: live.rewrite(a.clientId, a.title) } : {}),
        ...(a.subline ? { subline: live.rewrite(a.clientId, a.subline) } : {}),
      } : a));
    }
    // [P47] the list may predate an erasure restriction: apply it now
    const shown = deps.withholdRestricted ? await deps.withholdRestricted(userId, named) : named;
    // [P105] first import is calm: the list may have been computed with a card per old chat. One summary instead.
    const calm = deps.quiet ? await deps.quiet.calmIds(userId) : new Set<string>();
    const kept = calm.size > 0 ? shown.filter((a) => !(a.kind === 'cold' && a.clientId && calm.has(a.clientId))) : shown;
    // [P69 · owner] under each client, what they said they care about (computed now, from the current record)
    let actions = kept;
    if (deps.careLines) {
      const ids = new Map<string, string>();
      for (const a of kept) if (a.clientId && !ids.has(a.clientId)) ids.set(a.clientId, a.clientName ?? '');
      const lines = ids.size > 0 ? await deps.careLines(userId, ids).catch(() => new Map<string, string>()) : new Map<string, string>();
      actions = kept.map((a) => {
        const line = a.clientId ? lines.get(a.clientId) : undefined;
        return line ? { ...a, cares: line } : a;
      });
    }
    const quietSummary = deps.quiet ? await deps.quiet.summary(userId, now, dismissedAt) : null;
    sendJson(res, 200, { actions, refreshesRemaining: await deps.priorities.refreshesRemaining(userId, now), ...(quietSummary && quietSummary.count > 0 ? { quietSummary } : {}) });
  }
  return true;
}
