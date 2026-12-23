import type { CacheTtl, ModelClient } from '../../ports/model.js';
import type { ClientRepository } from '../../ports/client-repository.js';
import { isThreadSource, promptSourceOf, type NoteRepository, type NoteRecord } from '../../ports/note-repository.js';
import { addCopiedIn, checkTranscriptClarity } from '../sources/post-extract.js';
import { resolveItemDates } from '../sources/item-dates.js';
import type { FactsRepository } from '../../ports/facts-repository.js';
import type { Embedder } from '../../ports/embedder.js';
import type { ImportedMessage } from '../../ports/note-repository.js';
import type { ExtractionLogRepository, RejectionReason } from '../../ports/extraction-log-repository.js';
import type { RepGlossaryRepository } from '../../ports/rep-glossary-repository.js';
import type { MeetingRepository } from '../../ports/meeting-repository.js';
import type { RequirementRepository, RequirementInput } from '../../ports/requirement-repository.js';
import type { MatchingService } from '../inventory/matching-service.js';
import type { Meeting, Requirement, DealState, Pointer } from './types.js';
import type { ClientRecord } from '../../ports/client-repository.js';
import type { ClientPointerRepository } from '../../ports/client-pointer-repository.js';
import { checkPointers } from './pointer-postcheck.js';
import { dropNonVerbatimSpans, dropSensitiveSpans } from './receipt-postcheck.js';
import { cutPregnancy, cutPregnancyPointers } from '../privacy/pregnancy-cut.js';
import { POINTER_SYSTEM_PROMPT, POINTER_MAX_TOKENS, buildPointerUserMessage, parsePointers } from './pointer-prompt.js';
import { zonedWallClockToInstant, zonedTodayIso } from '../time/zone.js';
import { buildGlossary } from './glossary.js';
import { resolveExtractionDates } from './resolve-date.js';
import { factsProjection, trustedMeetingDatetime } from './date-policy.js';
import type { ModelRouter } from './model-router.js';
import type { ExtractionLimiter } from './limiter.js';
import { EXTRACTION_SYSTEM_PROMPT, PROMPT_VERSION, buildUserMessage } from './prompt.js';
import { filterChatter } from '../import/chatter-filter.js';
import { asExtraction } from './validate.js';
import { extractJsonObject } from './parse.js';
import { detectUnansweredQuestions } from '../import/unanswered.js';
import { modelSafeText, renderThread } from '../import/dedup.js';
import { planWindows, mergeWindowExtractions, type WindowConfig } from './windowed.js';
import { correctPromiseOwners, logOwnerCorrections } from './owner-check.js';
import { AiGateRefused } from '../spend/ai-gate.js';
import { restrictNote } from '../erasure/restrict-note.js';
import { NO_RESTRICTION, type Restriction } from '../erasure/restriction.js';
import { detectMisfilePostExtraction } from '../import/misfile.js';
import { listForClients } from '../notes/list-for-clients.js';
import type { ExtractionAlias } from '../clients/extraction-aliases.js';
import { callCostUsd, estimateEmbedUsd, USD_TO_AED } from '../metrics/model-budget.js';
import { dropSensitivePersonalFacts } from './health-filter.js';
import type { ImportCostRecord } from '../metrics/import-cost-metrics.js';
import type { Extraction, ExtractedPromise } from './types.js';

/** [POINTERS · D6] Days of silence after which an untouched OPEN deal is treated as going cold.
 *  Derivation: matches the scan's default cold threshold (ScanConfig.coldThresholdDays = 30) so the
 *  pointer sections and the going-cold nudge agree. Not wired to that config (a plain constant) — flagged;
 *  if the scan threshold becomes per-rep, thread it in here too. */
const POINTER_GOING_COLD_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

/** [POINTERS · D6] Map a client's stored outcome (+ silence) onto the deal state the extraction needs.
 *  A rep-confirmed loss → 'lost' (→ retrospective). A silence-inferred loss, or an open deal gone quiet,
 *  → 'going_cold' (never a retrospective — D6). */
function dealStateOf(client: ClientRecord, nowMs: number): DealState {
  if (client.outcome === 'won') return 'won';
  if (client.outcome === 'lost_confirmed') return 'lost';
  const cold = client.lastTouchedAt != null && nowMs - client.lastTouchedAt > POINTER_GOING_COLD_DAYS * DAY_MS;
  if (client.outcome === 'lost_inferred' || cold) return 'going_cold';
  return 'open';
}

/** [NO-TRAINING-RETENTION] Count the facts a model emitted (for the operational log's quality counts —
 *  a number, never content). Sums the extracted arrays + the single proposed meeting. */
function countFacts(ex: Extraction): number {
  const e = ex as unknown as Record<string, unknown>;
  const n = (v: unknown): number => (Array.isArray(v) ? v.length : 0);
  return (
    n(e.promises) + n(e.key_dates) + n(e.people) + n(e.personal_facts) +
    n(e.unanswered_questions) + n(e.requirements) + n(e.next_steps) + n(e.concerns) +
    (e.meeting ? 1 : 0)
  );
}

/**
 * [P68-1 · owner] "Thinking budget always below max output, so no starved pieces." Sonnet 5 takes no thinking budget
 * (adaptive thinking; budget_tokens is a 400), so the output ceiling is raised instead: 32,000, above the most thinking
 * measured in one call (19,994 on 19 Nov, which starved a piece at the old 20,000 and failed a 1,000-message chat).
 * The ceiling costs nothing unless it is used (billing is per token produced). Set here, not in prompt.ts
 * (EXTRACTION_MAX_TOKENS), which is part of the certified surface; the prompt bytes are unchanged.
 */
export const OUTPUT_CEILING = 32_000;

export interface ExtractOutcome {
  status: string;
  flagged?: boolean;
  /** A human-facing reason, set when a deferral needs the rep to act (e.g. verify email). */
  message?: string;
}

interface Attempt {
  parsed: unknown | null;
  raw: string | null;
  inputTokens: number;
  outputTokens: number;
  cacheCreationTokens: number;
  cacheReadTokens: number;
  /** [COST-REMEASURE] Reasoning tokens (billed as output; now known to dominate) — tracked and
   *  priced separately from text so cost figures aren't blind to the biggest line. */
  thinkingTokens: number;
  /** [EXTRACT-STOPREASON] The output budget was spent without a text answer — max_tokens hit with no
   *  text, or a thinking-only response. A DISTINCT failure (the model produced nothing), not
   *  malformed JSON. Never retried as invalid JSON; raised loud + counted. */
  /** [P23-B4] The usage gate refused the call (allowance / kill switch) — nothing was sent. */
  refused?: boolean;
  starved: boolean;
}

/** Parse a message timestamp (ISO or WhatsApp DD/MM/YYYY) to YYYY-MM-DD, or null. */
function parseMsgDate(sentAt: string | null | undefined): string | null {
  if (!sentAt) return null;
  const iso = /(\d{4})-(\d{2})-(\d{2})/.exec(sentAt);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const wa = /(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(sentAt); // DD/MM/YYYY (WhatsApp)
  if (wa) return `${wa[3]}-${wa[2]!.padStart(2, '0')}-${wa[1]!.padStart(2, '0')}`;
  return null;
}

/** [P50-1] The fold moved to its own file (on NARROW_SURFACE); re-exported for the callers that import it from here. */
export { normaliseCounterpart } from './counterpart.js';
import { normaliseCounterpart } from './counterpart.js';

/** DATE-REF: the reference date for resolving a note's relative dates is the date its
 *  CONTENT was created — for an imported chat, the latest message's timestamp (NOT the
 *  import date); for fresh capture, the note's creation date; falling back to `today`. */
export function referenceDateFor(note: { messages?: { sentAt: string | null }[] | null }, today: string): string {
  const msgDates = (note.messages ?? []).map((m) => parseMsgDate(m.sentAt)).filter((d): d is string => d !== null);
  // An imported chat resolves against its latest message date; fresh capture against the
  // caller's today (which IS the capture date). Never the import-time now for imports.
  return msgDates.length ? msgDates.sort().at(-1)! : today;
}

/**
 * Turn a note's raw text into structured facts (P1-6). The prompt is [cacheable
 * prefix] → [variable message with today's date]. On malformed/invalid output we
 * retry ONCE, then flag the note for review and write NOTHING structured. Every
 * extraction — success OR failure — writes exactly one operational log row (P1-8; no content).
 */
export class ExtractionService {
  private readonly now = () => Date.now();

  constructor(
    private readonly model: ModelClient,
    private readonly clients: ClientRepository,
    private readonly notes: NoteRepository,
    private readonly facts: FactsRepository,
    private readonly embedder: Embedder,
    private readonly logs: ExtractionLogRepository,
    /** Model id recorded in the log (e.g. 'stub' or 'claude-haiku-4-5-…'). */
    private readonly modelId: string = 'stub',
    /** [NO-TRAINING-RETENTION] The operational per-rep glossary (P4-9) — term pairs the rep has
     *  corrected, injected into the extraction call. Replaces the former corrections-derived glossary. */
    private readonly repGlossary?: RepGlossaryRepository,
    /** Per-account model routing (P5-7). Optional — falls back to model/modelId. */
    private readonly router?: ModelRouter,
    /** Trial extraction ceiling (P5-1). Optional — unlimited when absent. */
    private readonly limiter?: ExtractionLimiter,
    /** Prompt-cache lifetime for the (byte-identical) system prefix. Defaults to
     *  the cheaper-write 5-minute tier; production passes config ('1h'). */
    private readonly cacheTtl: CacheTtl = '5m',
    /** NUDGE-UNCONFIRMED: persist an extraction-proposed meeting (confirmed from the proposal),
     *  idempotently per note. Optional — extraction runs unchanged without it. */
    private readonly meetings?: Pick<MeetingRepository, 'findByNoteId' | 'create'>,
    /** Rep timezone, to resolve a proposed meeting's wall-clock to an absolute instant. */
    private readonly meetingTimezone?: (userId: string) => Promise<string>,
    /** INV-MATCH: the requirements spine. Optional — extraction runs unchanged without it. */
    private readonly requirements?: RequirementRepository,
    /** INV-MATCH: the matching engine, triggered on a new requirement (direction 1). Optional. */
    private readonly matching?: MatchingService,
    /** [COST-IMPORT-METRIC] rolling per-rep import cost sink. Optional — extraction runs unchanged. */
    private readonly importCost?: { record(r: ImportCostRecord): void },
    /** [P99 · owner, Prompt 92] Was the per-rep cost stop; removed. The place is kept so the arguments after it do
     *  not move. Always undefined. */
    _noCostStop?: undefined,
    /** [ALIAS-NORMALISE] learned aliases for a client, to normalise counterpart attribution. */
    private readonly aliasesFor?: (userId: string, clientId: string) => Promise<ExtractionAlias[]>,
    /** [EXTRACT-STOPREASON] observability sink for starved (no-text) extraction outputs. */
    private readonly health?: { recordStarvedOutput(): void },
    /** [TRIAL-FARM] Email-verification gate: extraction is the one paid, unbounded-cost operation,
     *  so it (and ONLY it) requires a verified email. Unverified → defer (note stays pending), never
     *  a model call, never a lost note. Optional — ungated when absent (reading/capture stay open). */
    private readonly verifiedGate?: { isVerified(userId: string): Promise<boolean> },
    /** [POINTERS · Task 3] the per-client pointer store (read current, save the post-checked set). */
    private readonly pointers?: ClientPointerRepository,
    /** [TASK 2] Active erasure-window restriction for this rep. A restricted counterparty's messages
     *  and facts are withheld from the model body (and embedding) during the review window. Absent →
     *  no restriction (older wiring / unit tests). */
    private readonly restriction?: { forUser(userId: string): Promise<Restriction> },
    /** [P23-B4 / EXT-10] EXTRACT_WINDOWED: an imported chat over `threshold` model-visible messages is
     *  extracted in overlapping windows through the same certified prompt + model, then merged. Absent or
     *  disabled → every note is a single pass, exactly as before. */
    private readonly windowing?: WindowConfig & { enabled: boolean },
    /** [P24-2] After a chat is saved, a delivered promise becomes a To Confirm suggestion (never done). */
    private readonly keptSuggestions?: { detect(userId: string, clientId: string, noteId: string, promises: ExtractedPromise[], messages: ImportedMessage[]): Promise<number> },
    /** [P50-2] After the fold: an unfolded person who shares a word with the client becomes a "same person?" card. */
    private readonly samePerson?: { noteLookalikes(userId: string, clientId: string, noteId: string | null, extraction: { people?: Array<{ name?: string | null; source_span?: string | null; source_message_at?: string | null }> }): Promise<number> },
  ) {}

  /** INV-MATCH: persist a note's requirements as spine rows, each with its own embedding, then
   *  trigger matching direction 1 (new requirement → existing stock) with the fresh vectors — pure
   *  vector retrieval, never a per-pairing model call. The embedding is Titan (one call per
   *  requirement), never Claude, and best-effort — a requirement with no vector is simply not
   *  matchable, never lost. Idempotent per note. */
  private async persistRequirements(userId: string, noteId: string, clientId: string, reqs: Requirement[]): Promise<void> {
    if (!this.requirements) return;
    const inputs: RequirementInput[] = [];
    const vectors: Array<number[] | null> = [];
    for (const r of reqs) {
      let embedding: number[] | null = null;
      try {
        embedding = await this.embedder.embed(userId, r.requirement_raw || r.text);
      } catch (err) {
        console.warn(`[requirements] embed failed for note ${noteId}; requirement stored without a vector`, err);
      }
      inputs.push({ text: r.text, requirementRaw: r.requirement_raw, statedOn: r.stated_on, confidence: r.confidence, embedding });
      vectors.push(embedding);
    }
    const saved = await this.requirements.saveForNote(userId, noteId, clientId, inputs);
    if (this.matching) {
      for (let i = 0; i < saved.length; i++) {
        try {
          await this.matching.matchRequirement(userId, saved[i]!, vectors[i] ?? null);
        } catch (err) {
          console.warn(`[inv-match] requirement-side match failed for note ${noteId}`, err);
        }
      }
    }
  }

  /** Persist a proposed meeting for a note (idempotent per note). `confirmed` comes from the
   *  proposal: a "locked in" meeting is confirmed:true (immediately nudgeable); a mere proposal is
   *  confirmed:false and waits for the rep. The wall-clock time is resolved on the rep's clock. */
  /** MISFILE-POST (B2): store a soft move-suggestion when this note's people point only at another
   *  client. Deterministic (extracted people vs known people), conservative (needs zero overlap
   *  with the filed client AND a positive match elsewhere). Runs after `extracted` is persisted, so
   *  this note's own people are excluded from the filed client's set. */
  private async detectAndStoreMisfile(userId: string, noteId: string, clientId: string, extraction: Extraction): Promise<void> {
    const notePeople = (extraction.people ?? [])
      .map((p) => p.name)
      .filter((n): n is string => typeof n === 'string' && n.trim().length > 0);
    // [P21-D / BOOK-08] A chat's non-rep SENDERS are the strongest signal of who it is with — the
    // counterpart is never in `people` (normaliseCounterpart drops the client themselves). The rep's own
    // messages and self-labels never count.
    const note = await this.notes.findByIdForUser(userId, noteId);
    for (const m of note?.messages ?? []) {
      const sender = m.sender?.trim();
      if (!sender || m.role === 'rep' || m.excluded || /^(me|you)$/i.test(sender)) continue;
      if (!notePeople.includes(sender)) notePeople.push(sender);
    }
    if (notePeople.length === 0) return;
    const namesOf = (notes: Array<{ id: string; extracted: unknown }>, excludeNoteId?: string): string[] => {
      const out = new Set<string>();
      for (const n of notes) {
        if (n.id === excludeNoteId) continue;
        const ex = n.extracted as { people?: Array<{ name?: unknown }> } | null;
        for (const p of ex?.people ?? []) if (typeof p.name === 'string' && p.name.trim()) out.add(p.name.trim());
      }
      return [...out];
    };
    const allClients = await this.clients.listByUser(userId);
    const filedName = allClients.find((c) => c.id === clientId)?.name ?? '';
    const otherClients = allClients.filter((c) => c.id !== clientId);
    // [P96] the filed client's notes and every other client's in ONE read (was one read per client after each extraction)
    const notesOf = await listForClients(this.notes, userId, [clientId, ...otherClients.map((c) => c.id)]);
    const filedOther = namesOf(notesOf.get(clientId) ?? [], noteId);
    const others = otherClients.map((c) => ({ id: c.id, name: c.name, people: namesOf(notesOf.get(c.id) ?? []) }));
    // [P18-7] Pass the filed client's real name so a note naming the client it's filed under counts as
    // overlap (correctly filed), and so a note naming another client by NAME is caught as a misfile.
    const result = detectMisfilePostExtraction({ notePeople, filedClient: { id: clientId, name: filedName }, filedClientOtherPeople: filedOther, others });
    const suggestion = result.status === 'suggest_move'
      ? { toClientId: result.to?.id ?? null, toClientName: result.to?.name ?? null, mentioned: result.mentioned, reason: result.reason, createdAt: this.now() }
      : null;
    await this.notes.update(userId, noteId, { moveSuggestion: suggestion });
  }

  private async persistProposedMeeting(userId: string, noteId: string, clientId: string, meeting: Meeting, captureAt: string): Promise<void> {
    if (!this.meetings) return;
    if (await this.meetings.findByNoteId(userId, noteId)) return; // already persisted — idempotent
    // [P18-3] Prefer the deterministically-resolved wall clock (message-anchored) over the model's own,
    // then convert it to a UTC instant in the rep's timezone (stored UTC, shown in their zone).
    // [P40-1] Never the model's own datetime: the resolver's, or null (the meeting stays unconfirmed, phrase kept).
    let datetime = trustedMeetingDatetime(meeting);
    if (datetime) {
      const tz = this.meetingTimezone ? await this.meetingTimezone(userId) : 'Asia/Dubai';
      try { datetime = zonedWallClockToInstant(datetime, tz).toISOString(); } catch { /* keep raw */ }
    }
    await this.meetings.create(userId, {
      clientId,
      datetime,
      datetimeRaw: meeting.datetime_raw,
      title: null,
      confirmed: meeting.confirmed,
      noteId,
      sourceSpan: meeting.source_span ?? null,
      sourceMessageAt: meeting.source_message_at ?? null,
      captureAt, // the note's conversation date (referenceDate), not the import/write time
      // [P40-1] no time the resolver could read → the rep is asked "When is the meeting with …?"
      dateStatus: datetime === null && meeting.datetime_raw?.trim() ? 'to_confirm' : null,
    });
  }

  async extractNote(userId: string, noteId: string, today: string, opts?: { holdForConfirmation?: boolean; forceAllowance?: boolean }): Promise<ExtractOutcome> {
    const note = await this.notes.findByIdForUser(userId, noteId);
    if (!note) return { status: 'not_found' };
    if (!note.rawText || !note.rawText.trim()) return { status: note.status };

    // [TRIAL-FARM] Verification gate — FIRST, before any bound or spend. Extraction is the one
    // operation that spends money on demand, so it is the one action gated on a verified email
    // (reading, browsing and capture stay open). Unverified → DEFER: the raw note is already stored
    // and simply stays pending; the sweep drains it once verified. Never a model call, never lost.
    if (this.verifiedGate && !(await this.verifiedGate.isVerified(userId))) {
      return { status: 'verification_required', flagged: true, message: 'Verify your email to start extracting. Your notes are saved and will extract once you verify.' };
    }
    // Trial seeding bound (P5-1): stop before spending on a model call. Nothing
    // breaks — the note stays pending and the route explains the ceiling.
    if (this.limiter && !(await this.limiter.allow(userId))) {
      return { status: 'trial_limit', flagged: true };
    }
    // [P99 · owner, Prompt 92, 8 Dec] No cost stop here: a rep is limited only by their messages, which are counted
    // before this is called (claim-and-extract). `honourForce` is passed on to the calls as before; it no longer
    // changes anything, because no call is refused for cost.
    const honourForce = opts?.forceAllowance === true && note.status === 'extracting';
    const client = await this.clients.findByIdForUser(userId, note.clientId);
    // [TASK 2] Processing restriction: while an erasure review window is open, the restricted
    // counterparty's messages and structured facts are withheld from the model — the same effect as a
    // sensitive-held message, computed from the active requests (no per-note state). New messages that
    // arrived during the window are restricted here on their first extraction.
    const restriction = this.restriction ? await this.restriction.forUser(userId) : NO_RESTRICTION;
    const rnote = restrictNote(note, restriction);
    // Per-rep glossary from THIS user's corrections (P4-9). Tenant-scoped, so it
    // can never influence another rep; injected into the variable message only.
    // [TASK 2] Drop glossary terms that name a restricted counterparty — a glossary entry is model input.
    const glossaryRows = this.repGlossary ? await this.repGlossary.listByUser(userId) : [];
    const glossary = buildGlossary(
      restriction.active ? glossaryRows.filter((g) => !restriction.restrictsText(`${g.wrongTerm} ${g.rightTerm}`)) : glossaryRows,
    );
    // [P57-2 · owner] A typed or voice note anchors on the moment it was captured, in the rep's timezone, not on the
    // day this extraction runs. A note with no capture time (older notes) keeps the caller's today; a chat still
    // anchors on its own message dates (referenceDateFor).
    const captureDay = note.capturedAt != null
      ? zonedTodayIso(this.meetingTimezone ? await this.meetingTimezone(userId) : 'UTC', new Date(note.capturedAt))
      : today;
    const referenceDate = referenceDateFor(note, captureDay);
    // [SCREEN] Only NON-EXCLUDED messages ever reach a model. modelSafeText renders the thread with
    // flagged (held) messages removed; for a note with no message array (paste/voice/Ask — the rep's
    // own words) it is the stored rawText unchanged. This is the SAME text used for the embedding below.
    // [TASK 2] rnote has any restricted counterparty's messages/raw text already withheld.
    const safeText = modelSafeText(rnote);
    if (!safeText.trim()) {
      // Every message is held for review → nothing to extract and NO model call. The messages stay
      // stored; mark the note extracted-empty so the sweep stops, and it re-extracts if a rep restores.
      const empty = { summary: '', promises: [], people: [], personal_facts: [], key_dates: [], concerns: [], next_steps: [], meeting: null, unanswered_questions: [], requirements: [] };
      await this.notes.update(userId, noteId, { extracted: empty as unknown as typeof note.extracted, status: 'extracted', embedding: null });
      console.info(`[screen] note ${noteId}: all ${note.messages?.length ?? 0} message(s) held for review; nothing sent to a model`);
      return { status: 'extracted', flagged: true, message: 'All messages are held for review.' };
    }
    // [POINTERS] Pointers are produced by a SEPARATE call after extraction (see the pointer generation
    // below / PointerService), NOT inside the certified extraction prompt — so the deal state and the
    // client's current pointers are loaded for that, never injected into this extraction call.
    const currentPointerSet = this.pointers ? await this.pointers.getForClient(userId, note.clientId).catch(() => null) : null;
    const dealState = client ? dealStateOf(client, this.now()) : 'open';
    // [P23-B4] The model-visible messages of an imported chat (held ones never reach a model).
    const visible = (rnote.messages ?? []).filter((m) => !m.excluded);
    // [P81-1 · owner] The chatter pre-filter: media with no caption, deleted messages, stickers, system lines and a lone
    // ok / thanks / lol / emoji are left out of what the model reads, before the chat is split into pieces. The chat is
    // stored whole (the rep sees every message); only what the model reads shrinks. The prompt is the certified v0.9.7.
    let modelMessages = visible;
    // [P101] only a WhatsApp chat has chatter to strip; an email or a call is read (and counted) as it is
    if (visible.length > 0 && note.source === 'whatsapp_export') {
      const f = filterChatter(visible);
      const k = f.byKind;
      if (f.removed > 0) {
        modelMessages = f.kept;
        console.info(`[prefilter] note ${noteId}: removed ${f.removed} of ${f.total} message(s) (media ${k.media}, deleted ${k.deleted}, sticker ${k.sticker}, system ${k.system}, short reply ${k.short_reply})`);
      }
    }
    const userMessage = buildUserMessage({
      today: referenceDate,
      clientName: client?.name ?? 'Unknown',
      source: promptSourceOf(note.source),
      text: modelMessages !== visible ? renderThread(modelMessages) : safeText,
      glossary,
    });

    // Resolve the model ONCE (P5-7): a retry must use the same model as the
    // original — never mixed mid-sequence.
    const route = this.router ? await this.router.resolve(userId) : { model: this.model, modelId: this.modelId };

    const start = this.now();
    let last: Attempt = { parsed: null, raw: null, inputTokens: 0, outputTokens: 0, cacheCreationTokens: 0, cacheReadTokens: 0, thinkingTokens: 0, starved: false };
    let extraction: Extraction | null = null;
    // Total spend across attempts (a retry bills a second call) — the log keeps the final row's
    // tokens; the import-cost metric wants the whole import's spend.
    const spend = { calls: 0, input: 0, output: 0, thinking: 0, cacheWrite: 0, cacheRead: 0 };
    const spendClass = isThreadSource(note.source) ? 'import' : 'extraction';
    // [P23-B4] A long imported chat, with the switch on → windowed. Everything else: the single pass below,
    // byte-identical to before.
    const windows = this.windowing?.enabled && isThreadSource(note.source) ? planWindows(modelMessages.length, this.windowing) : null;
    if (windows) {
      // [P68-2/3 · owner] Pieces are read in parallel (up to windowing.concurrency at once), each finished piece is
      // kept, a failed piece (unreadable or starved) is tried once more, and one piece that still fails never fails
      // the chat: the other pieces are merged, and the piece left out is logged. Every piece failing = needs_review.
      // The usage gate refusing a call (the cap, or the AI pause) still stops the chat whole: nothing new starts,
      // the pieces in flight finish, nothing is saved, and the note goes back in the queue (as before).
      const parts: Array<Extraction | null> = windows.map(() => null);
      const failed: number[] = [];
      const stop: { refusedAt: [number, number] | null } = { refusedAt: null }; // set inside the lanes
      const readPiece = async (w: number): Promise<void> => {
        const [from, to] = windows[w]!;
        const windowMessage = buildUserMessage({ today: referenceDate, clientName: client?.name ?? 'Unknown', source: promptSourceOf(note.source), text: renderThread(modelMessages.slice(from, to)), glossary });
        let part: Extraction | null = null;
        for (let attempt = 0; attempt < 2 && !part && !stop.refusedAt; attempt++) {
          const a = await this.call(route.model, windowMessage, userId, spendClass, honourForce);
          last = a;
          if (a.refused) { stop.refusedAt = stop.refusedAt ?? [from, to]; return; }
          spend.calls += 1;
          spend.input += a.inputTokens;
          spend.output += a.outputTokens;
          spend.thinking += a.thinkingTokens;
          spend.cacheWrite += a.cacheCreationTokens;
          spend.cacheRead += a.cacheReadTokens;
          part = a.parsed ? asExtraction(a.parsed) : null;
          if (a.starved) {
            console.error(`[extract] OUTPUT_STARVED note=${noteId} window=${from}-${to} model=${route.modelId} attempt=${attempt + 1} — max_tokens exhausted by reasoning`);
            this.health?.recordStarvedOutput();
          }
        }
        if (part) parts[w] = part;
        else if (!stop.refusedAt) failed.push(w);
      };
      let nextPiece = 0;
      const lanes = Math.max(1, Math.min(this.windowing?.concurrency ?? 1, windows.length));
      await Promise.all(Array.from({ length: lanes }, async () => {
        while (nextPiece < windows.length && !stop.refusedAt) await readPiece(nextPiece++);
      }));
      if (stop.refusedAt) {
        const [from, to] = stop.refusedAt;
        // Allowance ran out (or the kill switch is on) mid-chat: stop cleanly. Nothing from the windows
        // already read is saved — the note goes back in the queue whole and re-extracts later.
        if (spend.calls > 0) await this.limiter?.record?.(userId);
        await this.notes.update(userId, noteId, { status: 'pending_extraction' });
        console.info(`[extract] windowed note ${noteId}: usage gate refused window ${from}-${to} — re-queued, nothing saved`);
        return { status: 'spend_capped', flagged: true };
      }
      const read = parts.filter((x): x is Extraction => x !== null);
      if (failed.length > 0) {
        const ranges = failed.sort((a, b) => a - b).map((w) => `${windows[w]![0]}-${windows[w]![1]}`).join(', ');
        console.error(`[extract] windowed note ${noteId}: ${failed.length} of ${windows.length} piece(s) unreadable after a retry (messages ${ranges}); ${read.length > 0 ? `the other ${read.length} merged` : 'nothing to merge'}`);
      }
      if (read.length > 0) {
        extraction = mergeWindowExtractions(read);
      }
      // The log row carries the whole extraction's tokens, not the last window's.
      last = { ...last, inputTokens: spend.input, outputTokens: spend.output, cacheCreationTokens: spend.cacheWrite, cacheReadTokens: spend.cacheRead, thinkingTokens: spend.thinking };
    } else {
      for (let attempt = 0; attempt < 2 && !extraction; attempt++) {
        last = await this.call(route.model, userMessage, userId, spendClass, honourForce);
        spend.calls += 1;
        spend.input += last.inputTokens;
        spend.output += last.outputTokens;
        spend.thinking += last.thinkingTokens;
        spend.cacheWrite += last.cacheCreationTokens;
        spend.cacheRead += last.cacheReadTokens;
        extraction = last.parsed ? asExtraction(last.parsed) : null;
        // [EXTRACT-STOPREASON] A starved response (budget spent on reasoning, no text) is a DISTINCT
        // failure — the model produced nothing, not malformed JSON. Do NOT retry it as invalid JSON
        // (a retry starves identically and burns the budget again); make it loud and observable so it
        // can never silently reach a user as it did before. This should not happen now that
        // EXTRACTION_MAX_TOKENS clears the reasoning budget — if it fires, the budget needs raising.
        if (last.starved) {
          console.error(`[extract] OUTPUT_STARVED note=${noteId} client=${note.clientId} model=${route.modelId} inputTokens=${last.inputTokens} outputTokens=${last.outputTokens} — max_tokens exhausted by reasoning, no text emitted; raise EXTRACTION_MAX_TOKENS`);
          this.health?.recordStarvedOutput();
          break;
        }
      }
    }

    // [TRIAL-FARM] Count this extraction against the durable ceiling — once per note that actually
    // SPENT (≥1 model call), regardless of retries or parse outcome. The allow() gate above read the
    // same counter before spending; recording after keeps the bound honest and monotonic.
    if (spend.calls > 0) await this.limiter?.record?.(userId);

    // [NO-TRAINING-RETENTION] Fact-quality counts for the operational log (metadata, no content).
    // `factsProposed` = facts the model emitted (counted at parse, below); the rest are derived from the
    // deterministic write-time drops. A failed extraction leaves them 0/{}.
    let factsProposed = 0;
    let factsAccepted = 0;
    const rejectedByReason: Partial<Record<RejectionReason, number>> = {};
    let status: string;
    if (!extraction) {
      await this.notes.update(userId, noteId, { status: 'needs_review' });
      status = 'needs_review';
    } else {
      factsProposed = countFacts(extraction);
      // Chat imports carry speaker-attributed messages → detect client questions
      // the rep never answered (P1-6). Deterministic; never fabricated.
      // [SCREEN] Held messages produce NO derived output either — filter them from the unanswered-question
      // derivation, so a flagged message yields neither an extracted nor a derived fact until restored.
      // [TASK 2] rnote.messages already drops a restricted counterparty's messages, so a derived
      // unanswered question can never come from one either.
      extraction.unanswered_questions = note.messages ? detectUnansweredQuestions((rnote.messages ?? []).filter((m) => !m.excluded)) : [];
      // [ALIAS-NORMALISE] The chat counterpart IS this client, often under a nickname/company alias
      // ("Bubu DXB" → Imtinan). Normalise attribution into the vault: the counterpart is not a
      // separate STAKEHOLDER (drop them from people[]), and a personal fact about the alias is a fact
      // about the client (rewrite the subject to the real name). Receipts/quotes are raw note text
      // and are NEVER touched here — attribution is normalised, evidence is verbatim.
      if (this.aliasesFor) {
        const all = await this.aliasesFor(userId, note.clientId).catch(() => [] as ExtractionAlias[]);
        const learned = all.filter((a): a is string => typeof a === 'string');
        const previous = all.flatMap((a) => (typeof a === 'string' ? [] : [a.previousName]));
        normaliseCounterpart(extraction, client?.name ?? '', learned, previous);
      }
      // [P50-2] Never guess: an unfolded person sharing a word with the client is asked about, never merged.
      if (this.samePerson) await this.samePerson.noteLookalikes(userId, note.clientId, noteId, extraction).catch((err) => console.warn(`[same-person] could not record a question for note ${noteId}`, err));
      // [P18-8] Deterministic write-time backstop: a receipt span must be a VERBATIM excerpt of the text
      // the model saw. Drop any span that isn't (a paraphrased/fabricated receipt is as serious as a
      // fabricated fact, Rule 9) — the fact is kept, only its unverifiable span is nulled.
      // [P69-14 · owner] Pregnancy is health data whatever category the model gives it: cut it out of facts, asks, dates
      // and worries (an item left with nothing meaningful is dropped) and blank it in every receipt quote. It runs after
      // the verbatim check, because a blanked quote is no longer verbatim. (A message that says "pregnant" outright is
      // already held from the model by the capture screen; this catches the indirect wording, "after the baby".)
      const nonVerbatim = dropNonVerbatimSpans(extraction, safeText);
      const pregnancy = cutPregnancy(extraction);
      if (pregnancy.dropped + pregnancy.cut + pregnancy.quotesBlanked > 0) {
        console.info(`[pregnancy-block] note ${noteId}: dropped ${pregnancy.dropped}, cut ${pregnancy.cut}, blanked ${pregnancy.quotesBlanked} quote(s) at write time`);
      }
      const droppedSpans = nonVerbatim + dropSensitiveSpans(extraction); // [P55-3] + no sensitive quote
      if (droppedSpans > 0) console.info(`[receipt-verbatim] note ${noteId}: dropped ${droppedSpans} non-verbatim receipt span(s)`);
      // [P25-1] Write-time OWNER check: a promise whose (verbatim) receipt traces uniquely to a first-person
      // commitment takes the owner of whoever sent it (the rep's own voice/paste → rep). Corrects owner only;
      // never creates, deletes or rewrites a promise. Same for single-pass and windowed extraction.
      logOwnerCorrections(noteId, correctPromiseOwners(extraction, { source: promptSourceOf(note.source), messages: visible, text: safeText }));
      // [HEALTH-EXCLUSION] Deterministic write-time backstop for Rule 7 (a model rule can slip, a
      // write-time check cannot — same doctrine as DATE-INVARIANT below): drop any personal_fact the
      // model tagged `health`, WHOLE, before it is stored — structured health is per-run zero regardless
      // of the model. Free-text health is deliberately NOT touched (a scrub would edit stored evidence
      // and eat legitimate words); it stays a Rule-7/Tier-2 concern.
      const droppedSensitive = dropSensitivePersonalFacts(extraction);
      if (droppedSensitive > 0) {
        console.info(`[sensitive-exclusion] note ${noteId}: dropped ${droppedSensitive} sensitive personal_fact(s) at write time`);
        rejectedByReason.health = droppedSensitive;
      }
      // Embedding is the semantic-search substrate, NOT the facts. If the embedder is
      // down or denied (e.g. Bedrock model access not yet granted), we must still save
      // the extracted facts — "never lose a recording". The note is 'extracted' with a
      // null vector; recall for it is degraded until a re-embed. Best-effort, never fatal.
      // [ASK-CAPTURE] hold-for-confirmation: an Ask-captured statement is extracted by the CERTIFIED
      // engine (facts computed, operational log row written below) but held OUT of the vault — no
      // embedding (so recall retrieval, which requires a vector, can never surface it), no facts
      // spine, no meeting persist. It stays 'pending_confirmation' until the rep confirms; only then
      // is it embedded + committed. This is how "nothing enters the vault until confirmed" holds.
      const hold = opts?.holdForConfirmation === true;
      let embedding: number[] | null = null;
      if (!hold) {
        try {
          embedding = await this.embedder.embed(userId, safeText); // [SCREEN] embed only the model-safe text
        } catch (err) {
          console.warn(`[extract] embedding failed for note ${noteId}; saving facts without a vector`, err);
        }
      }
      // [P14-3] DATE-INVARIANT + deterministic resolution. The model resolves relative dates against a
      // SINGLE "today" (an import's reference date), so a promise said long ago in an imported chat
      // resolved against the wrong anchor and tripped the invariant (nulled). Resolve each promise's
      // date deterministically against its OWN message (source_message_at) — leaving the model's due_date
      // untouched in resolved_due_date — and anchor the invariant per-message. The resolved date is what
      // surfacing uses (projected into the facts below); a voice/paste note with no per-message timestamp
      // falls back to the note's reference date, exactly as before. A model rule can slip; this write-time
      // check cannot.
      // [P18-3] A WhatsApp import is parsed day-first (its own timestamps prove the order), so an
      // ambiguous numeric date in that chat resolves day-first; voice/paste get no day-order proof.
      resolveExtractionDates(extraction, referenceDate, noteId, { dayFirst: note.source === 'whatsapp_export' });
      // [P101 · owner, Prompt 96] The two new sources, checked at write time (no model call, no prompt change):
      // a call transcript's unclear dates are cleared and marked to check; an email's copied-in people are recorded.
      // [P104 · owner, 23 Dec] An email or a call has a firm date of its own: a day and month with no year, and a
      // "next <weekday>" that can mean one day only, are worked out from it. Anything unclear stays empty (the rep is asked).
      if (note.source === 'email' || note.source === 'call_transcript') {
        const filled = resolveItemDates(extraction);
        if (filled > 0) console.info(`[item-dates] note ${noteId}: ${filled} date(s) worked out from the item's own date`);
      }
      if (note.source === 'call_transcript') {
        const unclear = checkTranscriptClarity(extraction);
        if (unclear > 0) console.info(`[transcript-check] note ${noteId}: ${unclear} item(s) marked to check`);
      }
      if (note.source === 'email') addCopiedIn(extraction, visible);
      await this.notes.update(userId, noteId, { extracted: extraction, status: hold ? 'pending_confirmation' : 'extracted', embedding });
      if (!hold) {
        await this.facts.saveExtraction(userId, {
          noteId,
          clientId: note.clientId,
          // [P40-1] The stored date is the deterministic resolver's — NEVER the model's guess (the P39 "Sunday
          // morning" → 20 Oct bug was the old `resolved ?? model` fallback). No resolver date → null, the phrase
          // kept, and date_status 'to_confirm' for the rep to answer. The stored extraction JSON (above) keeps
          // the model's due_date + resolved_due_date + resolution for provenance only.
          ...factsProjection(extraction, { dayFirst: note.source === 'whatsapp_export' }),
          captureAt: referenceDate, // the note's conversation date, not the fact-row/import time
        });
        // [P24-2] A promise its owner later says was delivered → a To Confirm suggestion; the promise stays
        // open until the rep says so. Same for single-pass and windowed chats; no model call; best-effort.
        if (this.keptSuggestions && note.source === 'whatsapp_export' && visible.length > 0) {
          try {
            await this.keptSuggestions.detect(userId, note.clientId, noteId, extraction.promises, visible);
          } catch (err) {
            console.warn(`[kept-suggest] detection failed for note ${noteId}`, err);
          }
        }
        // NUDGE-UNCONFIRMED: persist a proposed meeting so it can be confirmed and nudged.
        // Best-effort — a failure here must never lose the extracted facts (never lose a recording).
        if (this.meetings && extraction.meeting) {
          try {
            await this.persistProposedMeeting(userId, noteId, note.clientId, extraction.meeting, referenceDate);
          } catch (err) {
            console.warn(`[extract] proposed-meeting persist failed for note ${noteId}`, err);
          }
        }
        // INV-MATCH (A4): persist the requirements spine — each requirement as a row with its OWN
        // embedding (Titan, one call each — never a per-pairing model call), so matching is precise
        // and requirements have identity + lifecycle. Best-effort; never blocks the facts.
        if (this.requirements) {
          try {
            await this.persistRequirements(userId, noteId, note.clientId, extraction.requirements ?? []);
          } catch (err) {
            console.warn(`[extract] requirements persist failed for note ${noteId}`, err);
          }
        }
        // MISFILE-POST (B2): now the people are extracted, check — deterministically, no model
        // call — whether this note actually looks like it belongs to another client, and store a
        // soft suggestion for the confirmation queue. Best-effort; never loses the facts.
        try {
          await this.detectAndStoreMisfile(userId, noteId, note.clientId, extraction);
        } catch (err) {
          console.warn(`[misfile-post] detection failed for note ${noteId}`, err);
        }
        // [POINTERS · Task 2] Pointers are a SEPARATE model call, made only now that extraction has
        // succeeded and been saved. A failure here (or an exhausted allowance) never fails or rolls back
        // the extraction — the chat's pointers simply stay as they were.
        await this.generatePointers(userId, note, client, route.model, safeText, dealState, currentPointerSet?.pointers ?? [], referenceDate);
      }
      status = hold ? 'pending_confirmation' : 'extracted';
      // [NO-TRAINING-RETENTION] accepted vs held. Held (low-confidence / Ask-capture) facts are computed
      // but not committed to the vault, so none count as "accepted" until the rep confirms.
      const keptAfterHealth = factsProposed - (rejectedByReason.health ?? 0);
      if (hold) rejectedByReason.held_for_confirmation = keptAfterHealth;
      factsAccepted = hold ? 0 : keptAfterHealth;
    }

    // Exactly one OPERATIONAL log row per extraction, success or failure. [NO-TRAINING-RETENTION,
    // 2026-10-02] It records NO conversation content — no input text, no raw model output — only metadata
    // and the fact-quality counts. The note's text is in `notes` and accepted facts in `facts`.
    const factsRejected = (rejectedByReason.health ?? 0) + (rejectedByReason.held_for_confirmation ?? 0);
    await this.logs.log(userId, {
      noteId,
      promptVersion: PROMPT_VERSION,
      model: route.modelId,
      status,
      inputTokens: last.inputTokens,
      outputTokens: last.outputTokens,
      latencyMs: this.now() - start,
      cacheCreationTokens: last.cacheCreationTokens,
      cacheReadTokens: last.cacheReadTokens,
      factsProposed,
      factsAccepted,
      factsRejected,
      rejectedByReason,
    });

    // [COST-IMPORT-METRIC] A chat import is one heavy extraction call over the whole transcript;
    // record its real cost (extraction + a negligible embedding estimate), attributed to the rep,
    // so per-rep import spend is observable rather than estimated. Only imports — a daily note's
    // cost is already dominated by the cached prefix and is not the ceiling concern.
    if (note.source === 'whatsapp_export' && this.importCost) {
      const embedded = extraction !== null && opts?.holdForConfirmation !== true;
      const reqCount = embedded ? (extraction!.requirements?.length ?? 0) : 0;
      const extractionUsd = callCostUsd(route.modelId, {
        inputTokens: spend.input, outputTokens: spend.output,
        cacheCreationInputTokens: spend.cacheWrite, cacheReadInputTokens: spend.cacheRead,
      });
      const embedUsd = embedded ? estimateEmbedUsd(note.rawText.length, reqCount) : 0;
      this.importCost.record({
        userId, clientId: note.clientId, calls: spend.calls,
        inputTokens: spend.input, outputTokens: spend.output, thinkingTokens: spend.thinking,
        cachedTokens: spend.cacheRead, cacheWriteTokens: spend.cacheWrite,
        embeddingCalls: embedded ? 1 + reqCount : 0,
        costAed: (extractionUsd + embedUsd) * USD_TO_AED,
      });
    }

    return extraction ? { status } : { status, flagged: true };
  }

  /**
   * [POINTERS · Task 2] The SEPARATE pointer call, made after extraction has succeeded and been saved.
   * Best-effort and fully isolated from extraction: any failure is logged and swallowed — the chat's
   * pointers stay as they were, and the extraction (facts) is never failed or rolled back. The call is
   * [P99 · owner] It is no longer skipped for cost (there is no cost stop). If it fails it runs on this
   * client's next extraction. One chat per call (isolation guard), same deterministic post-check + save.
   */
  private async generatePointers(
    userId: string,
    note: NoteRecord,
    client: ClientRecord | null,
    model: ModelClient,
    safeText: string,
    dealState: DealState,
    currentPointers: Pointer[],
    referenceDate: string,
  ): Promise<void> {
    if (!this.pointers) return; // pointers not wired (local/old config)
    try {
      const userMessage = buildPointerUserMessage({
        today: referenceDate,
        clientName: client?.name ?? 'Unknown',
        source: promptSourceOf(note.source),
        text: safeText,
        dealState,
        currentPointers,
      });
      const spendClass = isThreadSource(note.source) ? 'import' : 'extraction';
      const res = await this.callPointers(model, userMessage, userId, spendClass);
      if (res === null) { console.warn(`[pointers] note ${note.id}: pointer call returned nothing — set unchanged`); return; }
      const checked = checkPointers({
        pointers: parsePointers(res),
        inputText: safeText,
        inputMessageAts: new Set((note.messages ?? []).map((m) => m.sentAt).filter((s): s is string => !!s)),
        currentPointers,
        dealState,
      });
      // [D8] The client thread shows a single card rendered from this stored set — it appears once
      // pointers first exist and updates in place on later voice/paste extractions (silently).
      // [P69-14] the same pregnancy block on the stored pointer set
      const safe = cutPregnancyPointers(checked.pointers);
      await this.pointers.save(userId, note.clientId, { pointers: safe.pointers, retrospectiveDisclosure: checked.retrospectiveDisclosure }, this.now());
    } catch (err) {
      console.warn(`[pointers] generation failed for note ${note.id} — set unchanged`, err);
    }
  }

  /** The pointer call's own model request: its own cached system prefix + its own max_tokens, metered
   *  like extraction but NEVER force-reserving (forceReserve stays false). Returns the raw JSON text, or
   *  null on any model/parse failure (the caller leaves the stored pointers unchanged). */
  private async callPointers(model: ModelClient, userMessage: string, userId: string, spendClass: string): Promise<unknown | null> {
    try {
      const res = await model.complete({
        system: POINTER_SYSTEM_PROMPT,
        cacheSystemPrompt: true,
        cacheTtl: this.cacheTtl,
        messages: [{ role: 'user', content: userMessage }],
        maxTokens: POINTER_MAX_TOKENS,
        userId,
        spendClass,
        forceReserve: false, // pointers are never force-reserved — skipped silently when exhausted
      });
      return extractJsonObject(res.text);
    } catch {
      return null;
    }
  }

  private async call(model: ModelClient, userMessage: string, userId: string, spendClass: string, forceReserve = false): Promise<Attempt> {
    let raw: string | null = null;
    let inputTokens = 0;
    let outputTokens = 0;
    let cacheCreationTokens = 0;
    let cacheReadTokens = 0;
    try {
      const res = await model.complete({
        system: EXTRACTION_SYSTEM_PROMPT,
        // The prefix is large (>4k tokens) and byte-identical every call — cache
        // it so repeat extractions read the prefix instead of re-billing it.
        cacheSystemPrompt: true,
        cacheTtl: this.cacheTtl,
        messages: [{ role: 'user', content: userMessage }],
        maxTokens: OUTPUT_CEILING, // reasoning + text share this budget (EXTRACT-MAXTOKENS); [P68-1] see OUTPUT_CEILING
        userId,
        spendClass, // 'import' for a chat import, 'extraction' for a daily note (SPEND-CAP)
        forceReserve, // [RULING 2] a started bulk chat is never refused for the allowance (overshoot absorbed)
        // NB: temperature is deprecated for claude-sonnet-5 (the API 400s on any
        // value), so it is intentionally NOT set here — the model manages its own
        // low-variance sampling. The port still forwards temperature for models
        // that accept it; determinism is certified by the two-run P1-9 gate.
      });
      raw = res.text;
      inputTokens = res.usage?.inputTokens ?? 0;
      outputTokens = res.usage?.outputTokens ?? 0;
      cacheCreationTokens = res.usage?.cacheCreationInputTokens ?? 0;
      cacheReadTokens = res.usage?.cacheReadInputTokens ?? 0;
      // [EXTRACT-STOPREASON] No text answer AND the budget went to reasoning / hit the cap → starved.
      const noText = !raw || !raw.trim();
      const starved = noText && (res.stopReason === 'max_tokens' || (res.usage?.thinkingTokens ?? 0) > 0);
      return { parsed: extractJsonObject(raw), raw, inputTokens, outputTokens, cacheCreationTokens, cacheReadTokens, thinkingTokens: res.usage?.thinkingTokens ?? 0, starved };
    } catch (err) {
      return { parsed: null, raw: null, inputTokens, outputTokens, cacheCreationTokens, cacheReadTokens, thinkingTokens: 0, starved: false, refused: err instanceof AiGateRefused };
    }
  }
}
