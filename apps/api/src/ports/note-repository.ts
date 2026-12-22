/**
 * Port: captured notes (the "messy pile"). Tenant-scoped; the Postgres impl
 * enforces isolation at the DB via RLS.
 */

/** [P101 · owner, Prompt 96] 'email' (a thread the rep pasted or uploaded) and 'call_transcript' (a transcript the
 *  rep pasted or uploaded) are stored like a chat: one message per email, one per speaker turn. */
export type NoteSource = 'voice' | 'paste' | 'whatsapp_export' | 'ask_conversation' | 'email' | 'call_transcript';

/** A dated, speaker-attributed thread, stored as messages: a chat, an email thread or a call transcript. */
export function isThreadSource(source: NoteSource): boolean {
  return source === 'whatsapp_export' || source === 'email' || source === 'call_transcript';
}
/** [P101] How a source is presented to the certified extraction prompt, which is NOT changed: an email thread and a
 *  call transcript are read as what they are stored as, a timestamped, speaker-attributed thread (the same rules:
 *  receipts cite the message time, the owner of a promise is who said it). */
export function promptSourceOf(source: NoteSource): 'voice' | 'paste' | 'whatsapp_export' | 'ask_conversation' {
  return source === 'email' || source === 'call_transcript' ? 'whatsapp_export' : source;
}

/** One speaker-attributed message from an imported chat export (P1-4b). */
export interface ImportedMessage {
  sentAt: string | null;
  sender: string;
  body: string;
  media: boolean;
  /** Resolved speaker role (P1-6). 'unknown' when we can't identify the client. */
  role: 'client' | 'rep' | 'unknown';
  /** [SCREEN] Spans the pre-send sensitive detector matched, with their category — for the review UI.
   *  Structural (not the service type) to keep this port free of a service dependency. */
  sensitive?: Array<{ category: string; span: string; index: number }>;
  /** [SCREEN] Held from EVERY model send (extraction payload, embedding, recall, draft, brief) until a
   *  rep restores it (excluded=false). The message is STILL STORED — it is the rep's own record and the
   *  receipt source — but never rendered into text sent to a model. Absent/false = not held. */
  excluded?: boolean;
  /** [P101] An email: the sender's address, and the names of people who were only copied in on it (cc). */
  senderEmail?: string | null;
  copiedIn?: string[];
}

/** MISFILE-POST (B2): a soft, deterministic suggestion that this note may belong to another
 *  client (it mentions only people on that client's record). Surfaced in the confirmation queue;
 *  the rep decides. Null once acted on (moved) or when there is no suggestion. */
export interface MoveSuggestion {
  toClientId: string | null; // the single likely client, or null when several match
  toClientName: string | null;
  mentioned: string[]; // the people that pointed elsewhere
  reason: string;
  createdAt: number;
}

export interface NoteRecord {
  id: string;
  userId: string;
  clientId: string;
  source: NoteSource;
  rawText: string | null;
  audioKey: string | null;
  status: string;
  /** Server-sweep retry count (FLOWS-7); terminal needs_review after N. */
  sweepAttempts: number;
  extracted: unknown | null;
  messages: ImportedMessage[] | null;
  moveSuggestion?: MoveSuggestion | null;
  /** [AUDIO-RETENTION] When transcription SUCCEEDED (ms). The retention clock starts here, never on
   *  upload. Null while a note is pending, or terminally transcription_failed — such a note's recording
   *  is the only copy of the capture and is kept indefinitely. */
  transcribedAt?: number | null;
  /** [AUDIO-RETENTION] When the retention sweep deleted the audio object (ms). Set together with
   *  audioKey → null, so playback reports "no longer kept" instead of a bare 404. */
  audioExpiredAt?: number | null;
  /** [BULK-IMPORT · RULING 2 item 2] When a worker atomically claimed this note for extraction (ms).
   *  Set with status 'extracting'; a claim older than the timeout is reclaimable (crash recovery). */
  claimedAt?: number | null;
  /** [P57-2] When the rep captured it (ms): the recording's start, or the save of a typed note. Relative dates resolve
   *  from this moment in the rep's timezone. Null for older notes and imported chats (they anchor as before). */
  capturedAt?: number | null;
  /** [P65-1] When processing finished (extracted or a terminal failure), ms; null while it is still to do. */
  settledAt?: number | null;
  createdAt: number;
}

export interface NewNote {
  clientId: string;
  source: NoteSource;
  rawText: string | null;
  audioKey: string | null;
  status: string;
  messages?: ImportedMessage[] | null;
  /** [P57-2] see NoteRecord.capturedAt */
  capturedAt?: number | null;
}

export interface NotePatch {
  sweepAttempts?: number;
  rawText?: string | null;
  status?: string;
  extracted?: unknown | null;
  embedding?: number[] | null;
  messages?: ImportedMessage[] | null;
  moveSuggestion?: MoveSuggestion | null;
  /** MISFILE / NOTE-MOVE (B3): re-file this note under another of the rep's clients. */
  clientId?: string;
  /** [AUDIO-RETENTION] the audio object key — cleared (null) when the recording is deleted (retention
   *  sweep or erasure); set at capture only. */
  audioKey?: string | null;
  /** [AUDIO-RETENTION] the retention clock: set on successful transcription. */
  transcribedAt?: number | null;
  /** [AUDIO-RETENTION] stamped when the recording is deleted (aged out / erased). */
  audioExpiredAt?: number | null;
}

export interface SimilarNote {
  note: NoteRecord;
  similarity: number; // cosine similarity in [-1, 1]
}

/** [P65-1] The statuses that end processing: a note in one of these has a settledAt. */
export const SETTLED_STATUSES: readonly string[] = ['extracted', 'needs_review', 'import_failed', 'transcription_failed'];

export interface NoteRepository {
  create(userId: string, note: NewNote): Promise<NoteRecord>;
  listByClient(userId: string, clientId: string): Promise<NoteRecord[]>;
  /** [P86] listByClient for many clients in one read (same rows, same order, per client). */
  listByClients?(userId: string, clientIds: string[]): Promise<Map<string, NoteRecord[]>>;
  /** Notes still awaiting transcription/extraction, across ALL the rep's clients
   *  — the resume path so a pending note is never stuck if that client's screen
   *  is never reopened. */
  listPendingByUser(userId: string): Promise<NoteRecord[]>;
  /** [P65-1] The rep's processing status: every note still to do (transcription, extraction, claimed), and every note
   *  that finished at/after `settledSinceMs`. Across all their clients; never a pending-confirmation (Ask) note. */
  listProcessingByUser(userId: string, settledSinceMs: number): Promise<NoteRecord[]>;
  /** Notes in a given status (e.g. 'pending_confirmation' for the Ask-capture queue), newest first. */
  listByStatusForUser(userId: string, status: string): Promise<NoteRecord[]>;
  /** MISFILE-POST (B2): notes across all the rep's clients that carry a pending move-suggestion. */
  listMoveSuggestionsByUser(userId: string): Promise<NoteRecord[]>;
  findByIdForUser(userId: string, id: string): Promise<NoteRecord | null>;
  /** [AUDIO-RETENTION] Voice notes whose transcription succeeded at/before `transcribedBeforeMs` and
   *  still hold an audio object — the retention sweep's work list. Excludes transcription_failed (its
   *  recording is kept indefinitely) and notes never transcribed (transcribed_at null). */
  listExpirableAudio(userId: string, transcribedBeforeMs: number): Promise<Array<{ id: string; audioKey: string }>>;
  /** [RULING 2 item 2] Atomically claim a note for extraction: pending_extraction → extracting, stamping
   *  claimedAt. A single conditional update (never read-then-write), so only ONE worker ever claims a
   *  note — the orchestrator and the background sweep can both drain the same queue with no double
   *  extraction. Returns true iff THIS call won the claim. */
  claimForExtraction(userId: string, noteId: string, nowMs: number): Promise<boolean>;
  /** [P67-2] Atomically claim a voice note for transcription: still pending_transcription and not claimed in the last
   *  `staleMs` (a claim older than that is a crashed attempt). Stamps claimedAt. Only ONE caller (the app's immediate
   *  request or the sweep) wins, so a recording is never transcribed twice. True iff THIS call won. */
  claimForTranscription(userId: string, noteId: string, nowMs: number, staleMs: number): Promise<boolean>;
  /** [P67-2] Give the claim back after a transient failure, so the next attempt can retry at once. */
  releaseTranscriptionClaim(userId: string, noteId: string): Promise<void>;
  /** [RULING 2 item 2] Crash recovery: flip this rep's notes stuck in 'extracting' with a claim older
   *  than staleMs back to pending_extraction, so the sweep re-drains them. Returns the count. */
  reclaimStaleExtracting(userId: string, nowMs: number, staleMs: number): Promise<number>;
  /** [P81-2] Refresh the claim of a note still being extracted (a chat waiting on a batch), so the sweep does not reclaim it. Never claims a note that is not 'extracting'. */
  touchExtractionClaim(userId: string, noteId: string, nowMs: number): Promise<void>;
  update(userId: string, id: string, patch: NotePatch): Promise<void>;
  /** Hard-delete a note (Ask-capture reject/expire). The operational log row survives (0045). */
  delete(userId: string, id: string): Promise<boolean>;
  /** Semantic search over a client's notes by embedding similarity. */
  searchSimilar(userId: string, clientId: string, queryEmbedding: number[], limit: number): Promise<SimilarNote[]>;
  /** Semantic search across ALL of the rep's notes — powers conversational recall (P4-8). */
  searchSimilarByUser(userId: string, queryEmbedding: number[], limit: number): Promise<SimilarNote[]>;
}
