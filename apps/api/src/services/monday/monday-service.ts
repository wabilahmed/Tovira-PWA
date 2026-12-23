import type { ClientRepository } from '../../ports/client-repository.js';
import type { NoteRepository } from '../../ports/note-repository.js';
import type { FactsRepository } from '../../ports/facts-repository.js';
import type { NotificationRepository } from '../../ports/notification-repository.js';
import type { PushDispatchService } from '../push/push-dispatch-service.js';
import type { UnansweredQuestion } from '../import/unanswered.js';
import { zonedTodayIso, zonedWeekdayHour, zonedWallClockToInstant } from '../time/zone.js';
import { listForClients } from '../notes/list-for-clients.js';

/** The slice of the matching engine the digest needs — the week's still-unacted strong suggestions. */
export interface MondayMatchSource {
  suggestionsSurfacedSince(userId: string, sinceMs: number): Promise<Array<{
    itemTitle: string; clientId: string; receipt: { requirementRaw: string; statedOn: string | null; noteId: string };
  }>>;
}

/**
 * Monday Morning Scan (P3-8): a weekly digest that sets up the rep's week —
 * promises due this week, cooling clients, unanswered client questions, upcoming
 * dates. Viewable in-app regardless of push. A light week is stated honestly
 * ("clear week"), never padded with stale or fabricated items.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

export interface MondayDigest {
  weekOf: string;
  promisesDue: Array<{ id: string; text: string; dueDate: string | null; clientId: string }>;
  coolingClients: Array<{ id: string; name: string; lastTouchedAt: number }>;
  unansweredQuestions: Array<{ clientId: string; question: string; date: string | null }>;
  upcomingDates: Array<{ clientId: string; description: string; date: string }>;
  /** [INV-MATCH] Strong inventory suggestions surfaced this week the rep has not acted on (neither
   *  shared nor dismissed) — a retrospective nudge, each carrying the client's quoted requirement. */
  surfacedNotActed: Array<{ clientId: string; itemTitle: string; requirementRaw: string; statedOn: string | null; noteId: string }>;
  isLight: boolean;
}

function isoDate(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/** Date-string arithmetic on a YYYY-MM-DD (positional, no timezone drift — the input is already the
 *  rep's local calendar date). */
function addDaysIso(iso: string, days: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  return isoDate(Date.UTC(y!, m! - 1, d!) + days * DAY_MS);
}
/** The Monday (YYYY-MM-DD) of the week containing the given local date. */
function mondayOfIso(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  const offset = (new Date(Date.UTC(y!, m! - 1, d!)).getUTCDay() + 6) % 7; // days since Monday
  return addDaysIso(iso, -offset);
}

export class MondayDigestService {
  constructor(
    private readonly clients: ClientRepository,
    private readonly notes: NoteRepository,
    private readonly facts: FactsRepository,
    private readonly notifications: NotificationRepository,
    private readonly coldThresholdDays: number,
    private readonly pushDispatch: PushDispatchService,
    /** [TZ-BOUNDARY] resolve "this week" on the REP's calendar — Monday is Monday where they are. */
    private readonly timezoneFor?: (userId: string) => Promise<string>,
    /** [INV-MATCH] optional — supplies the week's still-unacted strong suggestions for the digest. */
    private readonly matching?: MondayMatchSource,
    /** [P105 · owner, Prompt 98] "First import is calm": these clients are not listed as cooling (see QuietView). */
    private readonly calmIds?: (userId: string) => Promise<Set<string>>,
  ) {}

  async build(userId: string, nowMs: number): Promise<MondayDigest> {
    // The rep's LOCAL date drives the week — a Dubai rep's "Monday" is not 00:00 UTC Monday.
    const tz = this.timezoneFor ? await this.timezoneFor(userId) : null;
    const today = tz ? zonedTodayIso(tz, new Date(nowMs)) : isoDate(nowMs);
    const weekEnd = addDaysIso(today, 7);
    const weekOf = mondayOfIso(today);
    // Start-of-week as an INSTANT (rep-local Monday 00:00 → epoch ms) to compare against match createdAt.
    const weekStartMs = tz
      ? zonedWallClockToInstant(`${weekOf}T00:00`, tz).getTime()
      : Date.parse(`${weekOf}T00:00:00Z`);

    const promisesDue = (await this.facts.listPromisesByUser(userId))
      .filter((p) => !p.done && p.dueDate && p.dueDate >= today && p.dueDate <= weekEnd)
      .map((p) => ({ id: p.id, text: p.text, dueDate: p.dueDate, clientId: p.clientId }));

    const calm = this.calmIds ? await this.calmIds(userId) : new Set<string>();
    const coolingClients = (await this.clients.listGoingCold(userId, nowMs - this.coldThresholdDays * DAY_MS)).filter((c) => !calm.has(c.id)).map((c) => ({ id: c.id, name: c.name, lastTouchedAt: c.lastTouchedAt }));

    const upcomingDates = (await this.facts.listKeyDatesByUser(userId))
      .filter((d) => d.date && d.date >= today && d.date <= weekEnd)
      .map((d) => ({ clientId: d.clientId, description: d.description, date: d.date! }));

    const clients = await this.clients.listByUser(userId);
    const unansweredQuestions: MondayDigest['unansweredQuestions'] = [];
    const notesBy = await listForClients(this.notes, userId, clients.map((c) => c.id)); // [P86] one read, not one per client
    for (const c of clients) {
      for (const n of notesBy.get(c.id) ?? []) {
        const ex = n.extracted as { unanswered_questions?: UnansweredQuestion[] } | null;
        for (const q of ex?.unanswered_questions ?? []) {
          if (q.question.trim()) unansweredQuestions.push({ clientId: c.id, question: q.question.trim(), date: q.sentAt });
        }
      }
    }

    // [INV-MATCH] Strong suggestions surfaced this week the rep never acted on (seeing ≠ acting).
    const surfacedNotActed = this.matching
      ? (await this.matching.suggestionsSurfacedSince(userId, weekStartMs)).map((s) => ({
          clientId: s.clientId, itemTitle: s.itemTitle,
          requirementRaw: s.receipt.requirementRaw, statedOn: s.receipt.statedOn, noteId: s.receipt.noteId,
        }))
      : [];

    // A "light" week is judged on OBLIGATIONS only — promises, cooling clients, questions, dates. A
    // week clear of duties still shows any surfaced opportunities as their own (non-obligatory) section.
    const isLight = promisesDue.length === 0 && coolingClients.length === 0 && upcomingDates.length === 0 && unansweredQuestions.length === 0;
    return { weekOf, promisesDue, coolingClients, unansweredQuestions, upcomingDates, surfacedNotActed, isLight };
  }

  /** Emit the weekly digest notification once per week (idempotent). */
  async notifyMonday(userId: string, nowMs: number): Promise<boolean> {
    const digest = await this.build(userId, nowMs);
    const body = digest.isLight
      ? 'A clear week. Nothing due, no one cooling.'
      : `${digest.promisesDue.length} promise(s) due, ${digest.coolingClients.length} cooling, ${digest.unansweredQuestions.length} open question(s).`;
    const alert = {
      type: 'monday_digest' as const,
      dedupeKey: `monday:${digest.weekOf}`,
      clientId: null,
      title: 'Your Monday scan',
      body,
    };
    // Record + gate on "new this week" (idempotent), then route the PUSH through
    // the silence budget — the Monday digest is ranked lowest and counts against
    // the 2/day cap like everything else (brand §10, no exceptions). Suppressed
    // from push is never lost: the in-app record above already stands.
    const isNew = await this.notifications.createIfAbsent(userId, alert);
    if (isNew) await this.pushDispatch.dispatch(userId, [alert], nowMs);
    return isNew;
  }

  /**
   * [TZ-SCHED] The scheduled Monday-digest driver. Runs frequently (hourly); fires a rep's digest
   * on THEIR local Monday morning, not 00:00 UTC. Idempotent per rep-local-week via the
   * monday:<weekOf> dedupe key — a restart mid-run, an extra tick, or a later tick the same Monday
   * all resolve to at most one digest per rep per local week.
   */
  async runScheduled(userIds: string[], nowMs: number, opts: { digestHour?: number } = {}): Promise<number> {
    const digestHour = opts.digestHour ?? 8; // ~08:00 local Monday, never 04:00 (or 00:00) local
    let sent = 0;
    for (const userId of userIds) {
      const tz = this.timezoneFor ? await this.timezoneFor(userId) : 'Etc/UTC';
      const { weekday, hour } = zonedWeekdayHour(tz, new Date(nowMs));
      if (weekday !== 1 || hour < digestHour) continue; // the rep's local Monday, morning onward
      if (await this.notifyMonday(userId, nowMs)) sent += 1;
    }
    return sent;
  }
}
