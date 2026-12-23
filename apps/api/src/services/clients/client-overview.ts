import type { ClientRepository } from '../../ports/client-repository.js';
import type { NoteRepository } from '../../ports/note-repository.js';
import type { RequirementRepository } from '../../ports/requirement-repository.js';
import type { FactsRepository, PromiseRecord } from '../../ports/facts-repository.js';
import type { MeetingRepository } from '../../ports/meeting-repository.js';
import type { ContactAliasRepository } from '../../ports/contact-alias-repository.js';
import { withReceipt } from '../receipts/receipt.js';
import { isStalePromise } from '../facts/promise-lifecycle.js';
import { summarizeRequirements, currentRequirements } from './requirement-summary.js';
import { caresAbout, topCare, type CareItem } from './cares-about.js';
import { listForClients } from '../notes/list-for-clients.js';

/**
 * [P36-5] Everything the client page's header and sections summarise, read from the stored record — no model
 * call, nothing guessed. [P36-7] It also carries the status the EXISTING inference would suggest (going cold
 * past COLD_THRESHOLD_DAYS of silence, or the nightly lost_inferred outcome) — as a suggestion only: nothing
 * here writes a status; only the rep's tap does.
 */
export interface ClientOverviewDeps {
  clients: ClientRepository;
  notes: NoteRepository;
  requirements: RequirementRepository;
  facts: FactsRepository;
  meetings?: MeetingRepository;
  /** [P36-6] learned per-client aliases — shown for search on the Clients list. */
  aliases?: Pick<ContactAliasRepository, 'listByUser'>;
  /** The going-cold threshold the Today / Monday alerts use (config.coldThresholdDays). */
  coldThresholdDays: number;
  /** Overdue past this many days → stale (off the active count, still listed). Default 90. */
  promiseStaleThresholdDays?: number;
  /** [P101] What each note used, in messages. Optional (old wiring: not shown). */
  messagesUsed?: (userId: string, noteIds: string[]) => Promise<Map<string, number>>;
  /** [P105 · owner, Prompt 98] Days of silence after which an old last message can SUGGEST a lost deal (the nightly
   *  rule's threshold). Absent → only the nightly mark suggests it, as before. */
  lostThresholdDays?: number;
  /** [P105] "First import is calm": clients whose suggestion is shown on their own page only, not as a card. */
  calmIds?: (userId: string) => Promise<Set<string>>;
}

export type ConversationKind = 'whatsapp' | 'voice' | 'paste' | 'note' | 'email' | 'call';
export interface ConversationEntry {
  noteId: string;
  kind: ConversationKind;
  /** Messages in an imported chat; null for a voice note / pasted message (one piece of text). */
  messageCount: number | null;
  /** The latest message's time ("YYYY-MM-DDTHH:MM"), or null when the note has no per-message times. */
  lastAt: string | null;
  /** When it was captured / imported (ms). */
  createdAt: number;
  /** [P101 · owner, Prompt 96] The messages this item used (any kind); absent until it has been counted. */
  messagesUsed?: number;
}
export interface StatusSuggestion {
  status: 'cold' | 'done';
  /** With 'done': the outcome the inference points at. */
  outcome?: 'lost';
  /** One plain sentence, e.g. "No reply in 34 days." */
  reason: string;
  /** [P105] True for a client in the calm summary: shown on the client's own page, never as a card to answer. */
  calm?: boolean;
}
export interface ClientRowSummary { listLine: string | null; lastMessageAt: string | null; overduePromises: number; aliases: string[] }

export interface ClientOverview {
  /** [P69 · owner] What the client has said they care about (details, asks, worries), each with its source. */
  caresAbout: CareItem[];
  lastMessageAt: string | null;
  openPromises: number;
  overduePromises: number;
  wants: {
    summary: string | null;
    listLine: string | null;
    budgets: string[];
    items: Array<{ id: string; text: string; quote: string; noteId: string; statedOn: string | null }>;
  };
  promises: Array<ReturnType<typeof withReceipt<PromiseRecord>> & { overdue: boolean; stale: boolean }>;
  nextMeeting: { id: string; datetime: string; title: string | null; confirmed: boolean } | null;
  meetingsCount: number;
  conversations: ConversationEntry[];
  statusSuggestion: StatusSuggestion | null;
}

const DAY_MS = 86_400_000;
const KIND: Record<string, ConversationKind> = { whatsapp_export: 'whatsapp', voice: 'voice', paste: 'paste', email: 'email', call_transcript: 'call' };

export class ClientOverviewService {
  constructor(private readonly deps: ClientOverviewDeps) {}

  async forClient(userId: string, clientId: string, nowMs: number): Promise<ClientOverview | null> {
    const client = await this.deps.clients.findByIdForUser(userId, clientId);
    if (!client) return null;
    const [notes, reqs, promisesAll, meetingsAll, keyDatesAll] = await Promise.all([
      this.deps.notes.listByClient(userId, clientId),
      this.deps.requirements.listByClient(userId, clientId),
      this.deps.facts.listPromisesByUser(userId),
      this.deps.meetings ? this.deps.meetings.listByUser(userId) : Promise.resolve([]),
      this.deps.facts.listKeyDatesByUser(userId),
    ]);

    // Last message: the latest timed message in any of the client's chats (either side); else the latest note.
    let lastMessageAt: string | null = null;
    let lastClientMessageAt: string | null = null;
    const conversations: ConversationEntry[] = [];
    for (const n of notes) {
      let last: string | null = null;
      for (const m of n.messages ?? []) {
        if (m.excluded || !m.sentAt) continue;
        if (!last || m.sentAt > last) last = m.sentAt;
        if (m.role === 'client' && (!lastClientMessageAt || m.sentAt > lastClientMessageAt)) lastClientMessageAt = m.sentAt;
      }
      if (last && (!lastMessageAt || last > lastMessageAt)) lastMessageAt = last;
      conversations.push({ noteId: n.id, kind: KIND[n.source] ?? 'note', messageCount: n.messages && n.messages.length > 0 ? n.messages.length : null, lastAt: last, createdAt: n.createdAt });
    }
    if (this.deps.messagesUsed && notes.length > 0) {
      const usedBy = await this.deps.messagesUsed(userId, notes.map((n) => n.id)).catch(() => new Map<string, number>());
      for (const c of conversations) { const u = usedBy.get(c.noteId); if (u !== undefined) c.messagesUsed = u; }
    }
    if (!lastMessageAt && notes.length > 0) lastMessageAt = new Date(Math.max(...notes.map((n) => n.createdAt))).toISOString().slice(0, 16);
    conversations.sort((a, b) => (b.lastAt ?? new Date(b.createdAt).toISOString()).localeCompare(a.lastAt ?? new Date(a.createdAt).toISOString()));

    const today = new Date(nowMs).toISOString().slice(0, 10);
    const threshold = this.deps.promiseStaleThresholdDays ?? 90;
    const promises = promisesAll
      .filter((p) => p.clientId === clientId)
      .map((p) => ({ ...withReceipt(p), overdue: !p.done && p.dueDate !== null && p.dueDate < today, stale: !p.done && isStalePromise(p, nowMs, threshold) }))
      .sort((a, b) => Number(a.done) - Number(b.done) || (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999'));
    const active = promises.filter((p) => !p.done && !p.stale);

    const open = currentRequirements(reqs.filter((r) => r.status === 'open')).sort((a, b) => (a.statedOn ?? '').localeCompare(b.statedOn ?? '') || a.createdAt - b.createdAt);
    const s = summarizeRequirements(open);

    const meetings = meetingsAll.filter((m) => m.clientId === clientId);
    const upcoming = meetings
      .filter((m): m is typeof m & { datetime: string } => m.datetime !== null && Date.parse(m.datetime) >= nowMs)
      .sort((a, b) => a.datetime.localeCompare(b.datetime))[0];

    return {
      caresAbout: caresAbout({ clientName: client.name, notes, requirements: reqs, keyDates: keyDatesAll.filter((d) => d.clientId === clientId), nowMs }),
      lastMessageAt,
      openPromises: active.length,
      overduePromises: active.filter((p) => p.overdue).length,
      wants: {
        summary: s.summary,
        listLine: s.listLine,
        budgets: s.budgets,
        items: open.map((r) => ({ id: r.id, text: r.text, quote: r.requirementRaw, noteId: r.noteId, statedOn: r.statedOn })),
      },
      promises,
      nextMeeting: upcoming ? { id: upcoming.id, datetime: upcoming.datetime, title: upcoming.title, confirmed: upcoming.confirmed } : null,
      meetingsCount: meetings.length,
      conversations,
      statusSuggestion: this.suggest(client, nowMs),
    };
  }

  /** [P69 · owner] The one "Cares about" line per client, for Today (read from the stored record, restriction-filtered
   *  repos). Clients with nothing on file are absent. */
  async careLines(userId: string, clients: ReadonlyMap<string, string>): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    const keyDatesAll = await this.deps.facts.listKeyDatesByUser(userId);
    for (const [clientId, clientName] of clients) {
      const [notes, reqs] = await Promise.all([this.deps.notes.listByClient(userId, clientId), this.deps.requirements.listByClient(userId, clientId)]);
      const line = topCare(caresAbout({ clientName, notes, requirements: reqs, keyDates: keyDatesAll.filter((d) => d.clientId === clientId) }));
      if (line) out.set(clientId, line);
    }
    return out;
  }

  /** [P36-6] One line of facts per client for the Clients list: the wants line (stored requirements), the last
   *  message, the overdue promises (active, not stale) and the learned aliases (for search). */
  async rowSummaries(userId: string, nowMs: number): Promise<Record<string, ClientRowSummary>> {
    const [clients, reqs, promises, aliases] = await Promise.all([
      this.deps.clients.listByUser(userId),
      this.deps.requirements.listOpenByUser(userId),
      this.deps.facts.listPromisesByUser(userId),
      this.deps.aliases ? this.deps.aliases.listByUser(userId) : Promise.resolve([]),
    ]);
    const today = new Date(nowMs).toISOString().slice(0, 10);
    const threshold = this.deps.promiseStaleThresholdDays ?? 90;
    const out: Record<string, ClientRowSummary> = {};
    const notesBy = await listForClients(this.deps.notes, userId, clients.map((c) => c.id)); // [P86] one read, not one per client
    for (const c of clients) {
      let last: string | null = null;
      for (const n of notesBy.get(c.id) ?? []) {
        for (const m of n.messages ?? []) if (!m.excluded && m.sentAt && (!last || m.sentAt > last)) last = m.sentAt;
      }
      out[c.id] = {
        listLine: summarizeRequirements(currentRequirements(reqs.filter((r) => r.clientId === c.id))).listLine,
        lastMessageAt: last,
        overduePromises: promises.filter((p) => p.clientId === c.id && !p.done && p.dueDate !== null && p.dueDate < today && !isStalePromise(p, nowMs, threshold)).length,
        aliases: aliases.filter((a) => a.clientId === c.id).map((a) => a.alias),
      };
    }
    return out;
  }

  /** [P36-7] Every client whose status the existing inference would change — To Confirm cards. Reads only. */
  async suggestions(userId: string, nowMs: number): Promise<Array<StatusSuggestion & { clientId: string; clientName: string }>> {
    const out: Array<StatusSuggestion & { clientId: string; clientName: string }> = [];
    const calm = this.deps.calmIds ? await this.deps.calmIds(userId) : new Set<string>();
    for (const c of await this.deps.clients.listByUser(userId)) {
      const s = this.suggest(c, nowMs);
      if (s) out.push({ clientId: c.id, clientName: c.name, ...s, ...(calm.has(c.id) ? { calm: true } : {}) });
    }
    return out;
  }

  /** The status the existing inference points at, if the rep hasn't already said so. Never applied here. */
  private suggest(client: { outcome: string; leadStatus: string | null; lastTouchedAt: number }, nowMs: number): StatusSuggestion | null {
    if (client.leadStatus === 'done') return null;
    const silentDays = Math.floor((nowMs - client.lastTouchedAt) / DAY_MS);
    if (client.outcome === 'lost_inferred') return { status: 'done', outcome: 'lost', reason: `No reply in ${silentDays} days. This deal looks lost.` };
    if (client.outcome !== 'open') return null;
    // [P105 · owner] An old last message can suggest a lost deal; nothing is marked, only the rep can set it.
    if (this.deps.lostThresholdDays !== undefined && silentDays >= this.deps.lostThresholdDays) return { status: 'done', outcome: 'lost', reason: `No reply in ${silentDays} days. This deal looks lost.` };
    if (client.leadStatus === 'cold') return null;
    if (silentDays > this.deps.coldThresholdDays) return { status: 'cold', reason: `No reply in ${silentDays} days.` };
    return null;
  }
}
