/**
 * [BULK-IMPORT · Task 4 / RULING 2] The service behind the bulk endpoint.
 *
 * `parse` runs the deterministic local parse (parseBatch, Task 2) — NO model call (D2) — and returns the
 * review rows plus the up-front spend estimate as a % of the allowance.
 *
 * `importConfirmed` does the cheap deterministic work up front (parse, redact/screen, dedupe) to decide
 * which decisions are real imports, then hands those to the BulkExtractionOrchestrator. Persistence is
 * DEFERRED into the orchestrator's `start` callback so that a chat which never starts (allowance
 * exhausted) leaves nothing behind — its content is discarded, not stored (RULING 2). A started chat
 * always finishes; the gate absorbs any overshoot.
 */
import type { ClientRecord, ClientRepository } from '../../ports/client-repository.js';
import type { NoteRepository, ImportedMessage } from '../../ports/note-repository.js';
import type { RepNameRepository } from '../../ports/contact-alias-repository.js';
import type { ExtractOutcome } from '../extraction/extraction-service.js';
import type { Requirement } from '../extraction/types.js';
import { currentRequirements, type RequirementLike } from '../clients/requirement-summary.js';
import { parseWhatsAppExport, type ParsedMessage } from './whatsapp.js';
import { parseBatch, type BulkInputFile, type BulkClient, type BulkParseResult, type RowState } from './bulk-parse.js';
import { dedupeMessages as dedupeExact, renderThread } from './dedup.js';
import { withoutFeedCopies } from '../wa-connect/feed-messages.js';
import type { ImportedMessage as Msg } from '../../ports/note-repository.js';

/** [P100] A re-export's overlap, and also what Connect WhatsApp already brought for the same chat. */
const dedupeMessages = (existing: Msg[], incoming: Msg[]): Msg[] => withoutFeedCopies(existing, dedupeExact(existing, incoming));
import { assignSpeakerRoles } from './unanswered.js';
import { redactMessages } from '../redaction/redact.js';
import { screenPrecise } from '../screening/precise-screen.js';
import { estimateBulkAed } from './bulk-estimate.js';
import { messagesToRead, piecesFor, minutesFor, readingLine } from './reading-estimate.js';
import { isTooLong } from './long-chat.js';
import { BulkExtractionOrchestrator, type ChatJob } from './bulk-extraction.js';
import { listForClients } from '../notes/list-for-clients.js';
import { recordChatContact } from './chat-contact.js';
export type { ChatJob } from './bulk-extraction.js';

export type BulkDecision =
  | { fileName: string; action: 'new'; name: string }
  | { fileName: string; action: 'merge'; clientId: string };

export interface BulkImportDeps {
  clients: ClientRepository;
  notes: NoteRepository;
  /** Extract one persisted note (ExtractionService.extractNote, with the started-chat allowance bypass). */
  extract: (userId: string, noteId: string, today: string) => Promise<ExtractOutcome>;
  /** Kill switch — stops new chats from starting. */
  isPaused?: () => Promise<boolean>;
  concurrency: number;
  allowanceAed: number;
  modelId: string;
  repNames?: RepNameRepository;
  /** [P28] The client's confirmed aliases, so a chat merged into an aliased client gets speaker roles. */
  aliases?: { listByClient: (userId: string, clientId: string) => Promise<string[]>; listByUser?: (userId: string) => Promise<Array<{ clientId: string; alias: string }>> };
  /** [P20-3 / BULK-08] Register/unregister a note as belonging to the in-flight batch, so its per-note
   *  import_complete notification is suppressed in favour of the one aggregate below. */
  bulkNotes?: { add: (noteId: string) => void; remove: (noteId: string) => void };
  /** [P20-3 / BULK-08] Emit the ONE aggregate "Imported N chats …" notification at batch end. */
  onBatchComplete?: (userId: string, summary: BulkImportSummary) => Promise<void>;
  /** [P81-2] The chats are read through the Message Batches API: no one-chat warm-up (it would cost a batch round). */
  batch?: boolean;
  /** [P67-1] The most messages one chat may have to read; null = no limit (windowed extraction). Absent = none. */
  longChatLimit?: number | null;
  /** [P85-1] The stored requirements, so the summary counts only the current ones (a replaced count is not counted,
   *  even when the later count is in a note the client already had). Absent → read from the batch's chats alone. */
  requirements?: { listByClient: (userId: string, clientId: string) => Promise<Array<RequirementLike & { noteId: string }>> };
}

/** [P20-3 / BULK-08] The one summary shown on the finished screen + in the aggregate notification. */
export interface BulkImportSummary {
  chatsImported: number;
  promises: number;
  requirements: number;
}

export interface BulkParseOutcome {
  result: BulkParseResult;
  estimateAed: number;
  /** [P82-B] What the rep sees before Import: the stripped messages to read and the minutes, as one line. */
  reading?: { messages: number; minutes: number; chats: number; line: string };
}

export interface BulkImportOutcome {
  jobs: ChatJob[];
  created: number;
  skipped: number;
  /** [P20-3 / BULK-08] Aggregate for the finished screen + the one notification. */
  summary: BulkImportSummary;
}

/** A real import, ready to persist — the cheap deterministic work is already done. */
interface PlanItem {
  decision: BulkDecision;
  fresh: ImportedMessage[];
}

const NON_IMPORTABLE: ReadonlySet<RowState> = new Set<RowState>(['group', 'duplicate', 'unparseable', 'too_long']);

export class BulkImportService {
  constructor(private readonly deps: BulkImportDeps) {}

  async parse(userId: string, files: BulkInputFile[], storedRepName?: string | null): Promise<BulkParseOutcome> {
    const existing = await this.deps.clients.listByUser(userId);
    // [P49-2] with every alias (learned, or a previous name a rename replaced), so a chat labelled the way WhatsApp still
    // shows the client links to them instead of becoming a new client. Before P49 bulk matched on the name alone.
    const aliasRows = this.deps.aliases?.listByUser ? await this.deps.aliases.listByUser(userId) : [];
    const bulkClients: BulkClient[] = existing.map((c) => ({ id: c.id, name: c.name, phone: c.phone, aliases: aliasRows.filter((a) => a.clientId === c.id).map((a) => a.alias) }));
    const repName = storedRepName ?? (this.deps.repNames ? await this.deps.repNames.get(userId) : null);
    const result = parseBatch(files, bulkClients, repName);

    // [RULING 2 item 4] Enrich with stored-note knowledge (parseBatch has none): detect a same-chat
    // re-export (message overlap → auto-attach, even without a phone/name match), and compute how many
    // messages are NEW vs already stored for an auto-attached client (0 → "already up to date").
    const byName = new Map(files.map((f) => [f.name, f]));
    const storedCache = new Map<string, ImportedMessage[]>();
    const storedFor = async (clientId: string): Promise<ImportedMessage[]> => {
      const hit = storedCache.get(clientId);
      if (hit) return hit;
      const msgs = (await this.deps.notes.listByClient(userId, clientId)).flatMap((n) => n.messages ?? []);
      storedCache.set(clientId, msgs);
      return msgs;
    };

    const rows = [];
    for (const row of result.rows) {
      const r = { ...row };
      const file = byName.get(r.fileName);
      const parsed = file ? parseWhatsAppExport(file.content) : null;
      const msgs = parsed && parsed.ok ? this.screen(parsed.messages) : [];

      // Same-chat re-export: a new/name-match row whose messages overlap an existing client attaches to it.
      if (msgs.length > 0 && (r.state === 'new' || r.state === 'possible_match')) {
        const overlap = await this.overlapClient(msgs, existing, storedFor, r.matchClientId);
        if (overlap) { r.state = 'existing'; r.matchClientId = overlap.id; r.matchClientName = overlap.name; }
      }
      // [P82-B · owner] Counted STRIPPED: the messages Tovira will read (not held by the screen, not chatter).
      const fresh = r.state === 'existing' && r.matchClientId ? dedupeMessages(await storedFor(r.matchClientId), msgs) : msgs;
      const toRead = messagesToRead(fresh);
      if (r.state === 'existing' && r.matchClientId) r.newMessageCount = toRead;
      r.messagesToRead = toRead;
      // [P67-1] Refused before it is read: more messages to read than one pass can take.
      if (!NON_IMPORTABLE.has(r.state) && isTooLong(toRead, this.deps.longChatLimit ?? null)) {
        r.state = 'too_long';
        r.messageCount = toRead;
        r.limit = this.deps.longChatLimit!;
      }
      rows.push(r);
    }
    result.rows = rows;

    // Estimate only over chats that will actually extract: importable, and not an already-up-to-date attach.
    const chats = result.rows
      .filter((r) => !NON_IMPORTABLE.has(r.state) && !(r.state === 'existing' && r.newMessageCount === 0))
      .map((r) => byName.get(r.fileName)?.content ?? '');
    const estimateAed = estimateBulkAed(chats, this.deps.modelId);
    // [P82-B] "These 3 chats have 3,200 messages to read. About 9 minutes." (batched: minutes per batch round)
    const reading = result.rows.filter((r) => !NON_IMPORTABLE.has(r.state) && !(r.state === 'existing' && r.newMessageCount === 0));
    const messages = reading.reduce((n, r) => n + (r.messagesToRead ?? 0), 0);
    const pieces = reading.reduce((n, r) => n + piecesFor(r.messagesToRead ?? 0), 0);
    const minutes = minutesFor(pieces, this.deps.batch ? 'batch' : 'live');
    const readingSummary = { messages, minutes, chats: reading.length, line: readingLine({ messages, minutes }, reading.length) };
    return { result, estimateAed, reading: readingSummary }; // [P83] no percentage of an allowance leaves the server
  }

  /** Redact + screen each message exactly as the import pipeline does, so dedupe compares like-for-like. */
  private screen(messages: ParsedMessage[]): ImportedMessage[] {
    // [P50-0] redactMessages also blanks a card number split over consecutive messages from one sender.
    return redactMessages(messages).messages.map((m) => {
      const flags = screenPrecise(m.body) /* [P55-3 · owner] the precise list; the broad screen no longer withholds automatically */;
      return { ...m, ...(flags.length > 0 ? { sensitive: flags, excluded: true } : {}) } as ImportedMessage;
    });
  }

  /** The client this chat is a re-export of: prefer the already-matched client if its stored messages
   *  overlap, else the first client with any overlap. Null when the chat shares nothing with any client. */
  private async overlapClient(
    msgs: ImportedMessage[],
    clients: Array<{ id: string; name: string }>,
    storedFor: (clientId: string) => Promise<ImportedMessage[]>,
    preferId?: string,
  ): Promise<{ id: string; name: string } | null> {
    const overlaps = async (clientId: string): Promise<boolean> => dedupeMessages(await storedFor(clientId), msgs).length < msgs.length;
    if (preferId) {
      const pc = clients.find((c) => c.id === preferId);
      if (pc && (await overlaps(pc.id))) return pc;
    }
    for (const c of clients) {
      if (c.id === preferId) continue;
      if (await overlaps(c.id)) return c;
    }
    return null;
  }

  async importConfirmed(
    userId: string, files: BulkInputFile[], decisions: BulkDecision[], today: string, onProgress?: (jobs: ChatJob[]) => void,
    /** [P36-1] Called once a chat is STARTED (its client + note exist), before its extraction runs — lets the
     *  "New client from a chat" page open that client while the import is still running. */
    onStarted?: (fileName: string, ids: { clientId: string; noteId: string }) => void,
  ): Promise<BulkImportOutcome> {
    const byName = new Map(files.map((f) => [f.name, f]));
    const clientNameCache = new Map<string, string>();
    const plan: PlanItem[] = [];
    let skipped = 0;

    // Cheap deterministic pass — parse, redact/screen, dedupe. No model, no persistence, no client
    // creation yet, so a chat that is never started (allowance) leaves nothing behind.
    for (const decision of decisions) {
      const file = byName.get(decision.fileName);
      if (!file) { skipped += 1; continue; }
      const parsed = parseWhatsAppExport(file.content);
      if (!parsed.ok || parsed.messages.length === 0) { skipped += 1; continue; }

      const screened = this.screen(parsed.messages);

      const targetClientId = decision.action === 'merge' ? decision.clientId : null;
      const prior = targetClientId ? await this.deps.notes.listByClient(userId, targetClientId) : [];
      const fresh = dedupeMessages(prior.flatMap((n) => n.messages ?? []), screened);
      if (fresh.length === 0) { skipped += 1; continue; } // nothing new — a duplicate upload
      if (isTooLong(messagesToRead(fresh), this.deps.longChatLimit ?? null)) { skipped += 1; continue; } // [P67-1] never read; [P82-B] stripped

      plan.push({ decision, fresh });
    }

    let created = 0;
    const orchestrator = new BulkExtractionOrchestrator<PlanItem>({
      items: plan,
      keyOf: (it) => it.decision.fileName,
      isPaused: this.deps.isPaused,
      concurrency: this.deps.concurrency,
      warmUp: !this.deps.batch,
      onProgress,
      // Persist + extract — called ONLY once the start-gate passes, so an unstarted chat is never stored.
      start: async (it) => {
        let clientId: string;
        let clientName: string;
        let made: ClientRecord | null = null;
        if (it.decision.action === 'merge') {
          clientId = it.decision.clientId;
          clientName = await this.clientName(userId, clientId, clientNameCache);
        } else {
          const c = await this.deps.clients.create(userId, it.decision.name);
          made = c;
          clientId = c.id;
          clientName = c.name;
        }
        // [P28] Name, confirmed aliases (merge into an existing client), or elimination against the rep's name.
        const aliases = it.decision.action === 'merge' && this.deps.aliases ? await this.deps.aliases.listByClient(userId, clientId) : [];
        const repName = this.deps.repNames ? await this.deps.repNames.get(userId) : null;
        const messages = assignSpeakerRoles(it.fresh, clientName, { aliases, repName });
        const note = await this.deps.notes.create(userId, {
          clientId,
          source: 'whatsapp_export',
          rawText: renderThread(messages),
          audioKey: null,
          status: 'pending_extraction',
          messages,
        });
        // [P104 · owner, 23 Dec] going quiet: the date of the client's last message in the chat, not the import day.
        // An existing client is read again here: two chats of one batch can join the same client.
        const filed = made ?? (await this.deps.clients.listByUser(userId)).find((c) => c.id === clientId) ?? null;
        if (filed) await recordChatContact(this.deps.clients, userId, filed, messages, Date.now());
        else await this.deps.clients.touch(userId, clientId);
        created += 1;
        // [P20-3] Mark the note as part of this batch so the sweep's per-note import_complete is
        // suppressed (the batch emits one aggregate instead), even if the sweep wins the claim race.
        this.deps.bulkNotes?.add(note.id);
        onStarted?.(it.decision.fileName, { clientId, noteId: note.id });
        const outcome = await this.deps.extract(userId, note.id, today);
        return { noteId: note.id, outcome };
      },
    });

    const jobs = await orchestrator.run();

    // [P20-3 / BULK-08] One aggregate: count chats imported + facts found across the batch's notes, emit
    // ONE "Imported N chats …" notification, then unregister (the notes are terminal — no more per-note
    // settles). The finished screen reads the same summary.
    const noteIds = jobs.map((j) => j.noteId).filter((id): id is string => !!id);
    let promises = 0;
    let requirements = 0;
    // [P85-1 · owner] only CURRENT requirements are counted: one a later count replaced (P83-8) is not
    const batchNotes = new Set(noteIds);
    const byClient = new Map<string, Array<{ noteId: string; r: RequirementLike }>>();
    const batchClients = new Set<string>(); // [P86] collected here, so the batch's notes are read once (was twice)
    for (const id of noteIds) {
      const note = await this.deps.notes.findByIdForUser(userId, id);
      const ex = (note?.extracted ?? {}) as { promises?: unknown[]; requirements?: Array<Partial<Requirement>> };
      promises += ex.promises?.length ?? 0;
      if (note) batchClients.add(note.clientId);
      if (!note || this.deps.requirements) continue;
      const list = byClient.get(note.clientId) ?? [];
      (ex.requirements ?? []).forEach((q, i) => list.push({ noteId: id, r: { text: q.text ?? '', requirementRaw: q.requirement_raw ?? '', statedOn: q.stated_on ?? null, createdAt: list.length + i } }));
      byClient.set(note.clientId, list);
    }
    if (this.deps.requirements) {
      for (const rows of (await listForClients(this.deps.requirements, userId, batchClients)).values()) { // [P86] one read
        requirements += currentRequirements(rows).filter((r) => batchNotes.has(r.noteId)).length;
      }
    } else {
      for (const list of byClient.values()) { const keep = new Set(currentRequirements(list.map((x) => x.r))); requirements += list.filter((x) => keep.has(x.r)).length; }
    }
    const summary: BulkImportSummary = { chatsImported: jobs.filter((j) => j.state === 'done').length, promises, requirements };
    try { await this.deps.onBatchComplete?.(userId, summary); } finally { for (const id of noteIds) this.deps.bulkNotes?.remove(id); }

    return { jobs, created, skipped, summary };
  }

  private async clientName(userId: string, clientId: string, cache: Map<string, string>): Promise<string> {
    const hit = cache.get(clientId);
    if (hit !== undefined) return hit;
    const found = (await this.deps.clients.listByUser(userId)).find((c) => c.id === clientId);
    const name = found?.name ?? '';
    cache.set(clientId, name);
    return name;
  }
}
