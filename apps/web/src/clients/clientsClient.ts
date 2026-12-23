import { loadJson, type LoadFailed } from '../ui/load.js';
import type { SamePersonCard } from '../confirm/ConfirmChitQueue.js';
import type { RenameResult } from './page/ClientNameMenu.js';
import { LOCKED, type Locked } from '../billing/gated.js';
import type { Pointer } from './PointersCard.js';
import type { CareItem } from './page/CaresAbout.js';

/** [LEAD-STATUS] The rep's manual pipeline label; null = Unsorted (the default). Only a rep changes it. */
export type LeadStatus = 'warm' | 'cold' | 'done';

/** [P99 · owner, Prompt 92] A daily limit was reached (50 follow-up drafts, 200 brief opens): the kind line to show. */
export interface DailyLimit { dailyLimit: string }
export const isDailyLimit = (v: unknown): v is DailyLimit => typeof v === 'object' && v !== null && typeof (v as DailyLimit).dailyLimit === 'string';
const DAILY_LIMIT_FALLBACK = "You've reached today's limit. It resets tomorrow.";

export interface ClientSummary {
  id: string;
  name: string;
  phone: string | null;
  title?: string | null;
  email?: string | null;
  /** [P57-3] */
  company?: string | null;
  industry?: string | null;
  createdAt: number;
  /** [LEAD-STATUS] null = Unsorted. Absent on older responses → treat as Unsorted. */
  leadStatus?: LeadStatus | null;
  leadStatusChangedAt?: number | null;
  /** [P49] Under an active erasure restriction: the client can't be renamed (no "Edit name"). */
  nameLocked?: boolean;
  /** [OUTCOME] the deal outcome (open / won / lost_confirmed / lost_inferred); absent on older responses. */
  outcome?: string;
  outcomeSource?: string | null;
  outcomeChangedAt?: number | null;
}

/** [P36-7] What a status change replaced — Undo puts back exactly this (never "still open", no clock reset). */
export interface StatusSnapshot {
  leadStatus: LeadStatus | null;
  leadStatusChangedAt: number | null;
  outcome: string;
  outcomeSource: string | null;
  outcomeChangedAt: number | null;
}

/** [P57-3] The New client form's fields. Role is the client's title field. Industry uses the sign-up form's list. */
export interface NewClientInput { name: string; phone?: string; company?: string; industry?: string; title?: string; confirmDuplicate?: boolean }
export type CreateNewResult =
  | { ok: true; client: ClientSummary }
  | { ok: false; duplicate: { id: string; name: string }; message: string }
  | { ok: false; duplicate?: undefined; message: string };
/** [P57-4] Who the transcript suggests; every field is the rep's to confirm or edit. */
export interface VoiceSuggestion { name: string | null; company: string | null; phone: string | null }
export type VoiceDraftResult =
  | { ok: true; transcript: string; suggestion: VoiceSuggestion }
  | { ok: false; kind: 'paused' | 'refused' | 'unavailable'; message: string };

export type ExtractionState = 'queued' | 'processing' | 'done' | 'failed';

/** [ASYNC-EXTRACT] The rep-facing state of a note: prefer the server's value, else derive from status
 *  (so it's correct against an older response). Mirrors the server's extractionState. */
export function extractionStateOf(n: { status: string; extractionState?: ExtractionState }): ExtractionState {
  if (n.extractionState) return n.extractionState;
  if (n.status === 'extracted') return 'done';
  if (n.status === 'needs_review' || n.status === 'import_failed' || n.status === 'transcription_failed') return 'failed';
  if (n.status === 'pending_transcription' || n.status === 'pending_extraction') return 'processing';
  return 'queued';
}

/** True while any note is still queued or processing — the signal to keep polling for updates. */
export function anyExtractionInProgress(notes: Array<{ status: string; extractionState?: ExtractionState }>): boolean {
  return notes.some((n) => {
    const s = extractionStateOf(n);
    return s === 'queued' || s === 'processing';
  });
}

export interface NoteSummary {
  id: string;
  /** [P101] + an email thread and a call transcript */
  source: 'voice' | 'paste' | 'email' | 'call_transcript';
  rawText: string | null;
  status: string;
  createdAt: number;
  /** [ASYNC-EXTRACT] the rep-facing state the server computes; absent on older responses. */
  extractionState?: ExtractionState;
  /** [IMP-17] set on a PENDING note when billing stops it from being read right now, so the book can say
   *  so (not spin on "queued…" forever). Clears itself once billing is fixed. */
  blockedReason?: 'subscribe' | 'payment';
  /** [TASK 2 / erasure] set while a note about a restricted counterparty is held during a privacy
   *  review — its content is withheld server-side; the book shows `restrictionNotice` instead. */
  restricted?: boolean;
  restrictionNotice?: string;
}

/** [P18-10b] A fact's receipt as the server sends it (withReceipt): the verbatim quote + its date. */
export interface FactReceipt {
  quote: string | null;
  source: 'message' | 'capture' | 'none';
  at: string | null;
  label: string;
}

export interface Brief {
  clientName: string;
  empty: boolean;
  openPromises: Array<{ id: string; text: string; dueDate: string | null; dueRaw: string | null; receipt?: FactReceipt }>;
  needsConfirmation: Array<{ id: string; text: string }>;
  keyPeople: Array<{ name: string | null; role: string | null; decision_role: string }>;
  personalNotes: Array<{ subject: string; fact: string }>;
  /** [P69] what the client said they care about, each with its source (absent from an older server). */
  caresAbout?: CareItem[];
  concerns: string[];
  relatedNotes: Array<{ noteId: string; snippet: string }>;
  /** [POINTERS · D9] the client's current relationship/closing pointers + the retrospective disclosure. */
  pointers?: Pointer[];
  pointersDisclosure?: string | null;
}

export interface Stakeholder {
  name: string | null;
  role: string | null;
  reports_to: string | null;
  decision_role: string;
  notes: string | null;
}

export type ImportResult =
  | { ok: true; imported: number; ceilingReached?: boolean; duplicate?: boolean; pending?: boolean; truncated?: boolean }
  | { ok: false; error: 'misfile'; message: string; counterparts: string[]; suggestion: { id: string; name: string } | null; needsRepIdentification?: boolean; participants?: string[]; group?: boolean; counterpart?: string | null; clientName?: string; messageCount?: number; dateFrom?: string | null; dateTo?: string | null }
  | { ok: false; error: 'ack_required'; message: string }
  | { ok: false; error: 'allowance' | 'payment'; message: string }
  | { ok: false; error: 'consent' | 'not_whatsapp' | 'too_large' | 'not_found' | 'other'; message: string };

/** Client-side API for the rep's clients (same-origin; session cookie included). */
/** [P46-4] The server refused a phone number; the message says how to fix it. */
export class PhoneRefused extends Error {
  constructor(message: string) { super(message); this.name = 'PhoneRefused'; }
}

export class ClientsClient {
  constructor(private readonly baseUrl: string = '') {}

  private url(path: string): string {
    return `${this.baseUrl}${path}`;
  }

  /** The rep's full client list (name + phone + email), recents-first. Search is done client-side in
   *  the PWA, so the query is NEVER sent to the server — it can't leak into a request URL. */
  async list(): Promise<ClientSummary[]> {
    try {
      const res = await fetch(this.url('/clients'), { credentials: 'include' });
      if (res.status !== 200) return [];
      const data = (await res.json()) as { clients: ClientSummary[] };
      return data.clients;
    } catch {
      return [];
    }
  }

  /** [P90-1] The list, or LOAD_FAILED when it did not come back (never an empty list for a failure). */
  listResult(): Promise<ClientSummary[] | LoadFailed> {
    return loadJson(this.url('/clients'), (b) => (b as { clients: ClientSummary[] }).clients, []);
  }

  async create(name: string, phone?: string, extras?: { title?: string | null; email?: string | null }): Promise<ClientSummary> {
    const body: Record<string, unknown> = { name };
    if (phone) body.phone = phone;
    if (extras?.title) body.title = extras.title;
    if (extras?.email) body.email = extras.email;
    const res = await fetch(this.url('/clients'), {
      method: 'POST',
      credentials: 'include',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { message?: string };
      throw new Error(body.message ?? 'Could not create client.');
    }
    return (await res.json()) as ClientSummary;
  }

  /** [P57-3] New client (typed or voice): the fields, and the duplicate question. A client with the same name or phone
   *  comes back as `duplicate` (never merged); `confirmDuplicate` makes a separate client. */
  async createNew(input: NewClientInput): Promise<CreateNewResult> {
    try {
      const body: Record<string, unknown> = { name: input.name, checkDuplicate: true };
      if (input.confirmDuplicate) body.confirmDuplicate = true;
      for (const k of ['phone', 'company', 'industry', 'title'] as const) if (input[k]?.trim()) body[k] = input[k]!.trim();
      const res = await fetch(this.url('/clients'), { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      const data = (await res.json().catch(() => ({}))) as { message?: string; client?: { id: string; name: string } };
      if (res.status === 409 && data.client) return { ok: false, duplicate: data.client, message: data.message ?? `You already have ${data.client.name}. Add this to ${data.client.name} instead?` };
      if (!res.ok) return { ok: false, message: data.message ?? 'Could not create the client.' };
      return { ok: true, client: data as unknown as ClientSummary };
    } catch {
      return { ok: false, message: 'Could not reach Tovira. Check your connection and try again.' };
    }
  }

  /** [P57-4] Transcribe a voice "new client" and suggest who it is. Nothing is stored; the recording stays here. */
  async voiceDraft(blob: Blob | Uint8Array): Promise<VoiceDraftResult> {
    try {
      const res = await fetch(this.url('/voice/draft'), { method: 'POST', credentials: 'include', headers: { 'content-type': 'audio/webm' }, body: blob as BodyInit });
      const data = (await res.json().catch(() => ({}))) as { transcript?: string; suggestion?: VoiceSuggestion; message?: string };
      if (res.ok && typeof data.transcript === 'string') return { ok: true, transcript: data.transcript, suggestion: data.suggestion ?? { name: null, company: null, phone: null } };
      if (res.status === 402 || res.status === 403) return { ok: false, kind: 'paused', message: 'AI is paused on your account, so this recording can\'t be transcribed. You can type the client instead.' };
      return { ok: false, kind: res.status === 413 || res.status === 415 ? 'refused' : 'unavailable', message: data.message ?? "Couldn't transcribe that just now. Your recording is kept on this phone. Try again." };
    } catch {
      return { ok: false, kind: 'unavailable', message: "Couldn't transcribe that just now. Your recording is kept on this phone. Try again." };
    }
  }

  /** [OUTCOME-3] Set a client's deal outcome (rep-sourced server-side). 'lost' → lost_confirmed;
   *  'open' also resets the going-quiet clock. Returns whether it persisted. */
  async setOutcome(id: string, outcome: 'won' | 'lost' | 'open'): Promise<boolean> {
    try {
      const res = await fetch(this.url(`/clients/${encodeURIComponent(id)}/outcome`), {
        method: 'POST',
        credentials: 'include',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ outcome }),
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  /** [P36-7] Undo: restore the exact previous status (its own changed-at) and, when it changed, the exact
   *  previous outcome (value, source, time). Neither touches the going-quiet clock. */
  async restoreStatus(id: string, snap: StatusSnapshot, restoreOutcome: boolean): Promise<boolean> {
    const post = (path: string, body: unknown) => fetch(this.url(`/clients/${encodeURIComponent(id)}${path}`), {
      method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    });
    try {
      const a = await post('/lead-status', { status: snap.leadStatus, restoreChangedAt: snap.leadStatusChangedAt });
      if (!a.ok) return false;
      if (!restoreOutcome) return true;
      const b = await post('/outcome', { outcome: 'restore', previous: { outcome: snap.outcome, source: snap.outcomeSource, changedAt: snap.outcomeChangedAt } });
      return b.ok;
    } catch {
      return false;
    }
  }

  /** [P36-6] What each Clients row says: wants line, last message, overdue promises, aliases (by client id). */
  async rowSummaries(): Promise<Record<string, { listLine: string | null; lastMessageAt: string | null; overduePromises: number; aliases: string[] }>> {
    try {
      const res = await fetch(this.url('/clients/row-summaries'), { credentials: 'include' });
      if (res.status !== 200) return {};
      const body = (await res.json()) as { rows?: unknown };
      return body.rows && typeof body.rows === 'object' ? (body.rows as Awaited<ReturnType<ClientsClient['rowSummaries']>>) : {};
    } catch {
      return {};
    }
  }

  /** [P36-7] What the existing inference would change, as suggestions only (To Confirm + the status sheet). */
  async statusSuggestions(): Promise<Array<{ clientId: string; clientName: string; status: 'cold' | 'done'; outcome?: 'lost'; reason: string; calm?: boolean }>> {
    try {
      const res = await fetch(this.url('/clients/status-suggestions'), { credentials: 'include' });
      if (res.status !== 200) return [];
      const body = (await res.json()) as { suggestions?: unknown };
      return Array.isArray(body.suggestions) ? (body.suggestions as Awaited<ReturnType<ClientsClient['statusSuggestions']>>) : [];
    } catch {
      return [];
    }
  }

  /** [LEAD-STATUS] Set (or clear → null = Unsorted) a client's MANUAL pipeline label. Returns the
   *  updated record, or null on failure (e.g. not the owner) so the caller can roll back optimistic UI. */
  async setLeadStatus(id: string, status: LeadStatus | null): Promise<ClientSummary | null> {
    try {
      const res = await fetch(this.url(`/clients/${encodeURIComponent(id)}/lead-status`), {
        method: 'POST',
        credentials: 'include',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ status }),
      });
      if (!res.ok) return null;
      return (await res.json()) as ClientSummary;
    } catch {
      return null;
    }
  }

  /** Set (or clear) a client's phone (P4-7). Returns the updated record, or null
   *  on failure (e.g. not the owner). */
  /** [P50-2] "Is 'Khalid' in this chat the same person as Khalid Al Mansoori?" cards (Needs your answer). */
  async listSamePerson(): Promise<SamePersonCard[]> {
    try {
      const res = await fetch(this.url('/confirmations/same-person'), { credentials: 'include' });
      if (!res.ok) return [];
      const body = (await res.json()) as { questions?: unknown };
      return Array.isArray(body.questions) ? (body.questions as SamePersonCard[]) : []; // an unexpected body never breaks the queue
    } catch {
      return [];
    }
  }

  async answerSamePerson(id: string, answer: 'same' | 'different'): Promise<boolean> {
    try {
      const res = await fetch(this.url(`/confirmations/same-person/${encodeURIComponent(id)}`), {
        method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ answer }),
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  /** [P49] Rename a client. A name another client has comes back as a 'duplicate' warning unless confirmed. */
  async rename(id: string, name: string, confirmDuplicate: boolean): Promise<RenameResult> {
    try {
      const res = await fetch(this.url(`/clients/${encodeURIComponent(id)}/name`), {
        method: 'POST',
        credentials: 'include',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name, confirmDuplicate }),
      });
      const body = (await res.json().catch(() => ({}))) as { client?: ClientSummary; previousName?: string; message?: string };
      if (res.ok && body.client) return { ok: true, client: body.client, previousName: body.previousName ?? '' };
      const reason = res.status === 409 ? 'duplicate' : res.status === 403 ? 'restricted' : res.status === 400 ? 'invalid' : 'failed';
      return { ok: false, reason, message: body.message ?? 'Could not save the name. Please try again.' };
    } catch {
      return { ok: false, reason: 'failed', message: 'Could not save the name. Please try again.' };
    }
  }

  /** [P58-P2] Company and industry, from the Edit sheet. Empty clears either. */
  async setDetails(id: string, details: { company: string; industry: string }): Promise<{ ok: true; client: ClientSummary } | { ok: false; message: string }> {
    try {
      const res = await fetch(this.url(`/clients/${encodeURIComponent(id)}/details`), { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify(details) });
      const body = (await res.json().catch(() => ({}))) as ClientSummary & { message?: string };
      if (res.ok) return { ok: true, client: body };
      return { ok: false, message: body.message ?? 'Could not save the details. Please try again.' };
    } catch {
      return { ok: false, message: 'Could not save the details. Please try again.' };
    }
  }

  async setPhone(id: string, phone: string | null): Promise<ClientSummary | null> {
    try {
      const res = await fetch(this.url(`/clients/${id}`), {
        method: 'PATCH',
        credentials: 'include',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ phone }),
      });
      // [P46-4] A refused number (no country code, not a number): the server's fix, for the field to show.
      if (res.status === 400) throw new PhoneRefused(((await res.json().catch(() => ({}))) as { message?: string }).message ?? 'Could not save the phone.');
      if (!res.ok) return null;
      return (await res.json()) as ClientSummary;
    } catch (err) {
      if (err instanceof PhoneRefused) throw err;
      return null;
    }
  }

  async get(id: string): Promise<ClientSummary | null> {
    const res = await fetch(this.url(`/clients/${id}`), { credentials: 'include' });
    if (res.status !== 200) return null;
    return (await res.json()) as ClientSummary;
  }

  async createPasteNote(clientId: string, text: string): Promise<NoteSummary> {
    const res = await fetch(this.url(`/clients/${clientId}/notes/paste`), {
      method: 'POST',
      credentials: 'include',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text }),
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { message?: string };
      throw new Error(body.message ?? 'Could not save the message.');
    }
    return (await res.json()) as NoteSummary;
  }

  /** Import a WhatsApp chat export under a client (P1-4b / IMPORT-ZIP). Accepts either pasted text
   *  (a string, or `{ content }`) or a file's raw bytes (`{ contentBase64 }` — for the .zip iOS
   *  exports, or a .txt read as bytes). The server detects zip vs text by content, not filename. */
  /** [P82-B] The import preview: "This chat has 1,240 messages to read. About 3 minutes." Stores nothing; null on any failure. */
  async previewImport(clientId: string, input: { content?: string; contentBase64?: string; fileName?: string }): Promise<{ line: string; notEnoughLine?: string } | null> {
    const bytes = typeof input.contentBase64 === 'string' && input.contentBase64.length > 0
      ? Uint8Array.from(atob(input.contentBase64), (c) => c.charCodeAt(0))
      : new TextEncoder().encode(input.content ?? '');
    const headers: Record<string, string> = { 'content-type': 'application/octet-stream', 'X-Tovira-Preview': '1' };
    if (input.fileName) headers['X-Tovira-Filename'] = encodeURIComponent(input.fileName);
    try {
      const res = await fetch(this.url(`/clients/${clientId}/notes/import`), { method: 'POST', credentials: 'include', headers, body: bytes });
      if (!res.ok) return null;
      const body = (await res.json().catch(() => null)) as { preview?: boolean; line?: string; notEnoughLine?: string } | null;
      // [P83] more messages to read than are left: the line that says so, before the rep confirms
      return body?.preview && typeof body.line === 'string' ? { line: body.line, ...(typeof body.notEnoughLine === 'string' ? { notEnoughLine: body.notEnoughLine } : {}) } : null;
    } catch {
      return null;
    }
  }

  async importWhatsApp(clientId: string, input: string | { content?: string; contentBase64?: string; misfileAck?: boolean; confirmImport?: boolean; counterpart?: string; firstImportAck?: boolean; fileName?: string }, consent: boolean): Promise<ImportResult> {
    const payload = typeof input === 'string' ? { content: input } : input;
    // [FIX 1] Chat uploads go as RAW BINARY (no base64/JSON inflation, no 1 MB JSON cap) — the file bytes
    // are the body and the small metadata rides in the query string, so a long-history export fits.
    const bytes = typeof payload.contentBase64 === 'string' && payload.contentBase64.length > 0
      ? Uint8Array.from(atob(payload.contentBase64), (c) => c.charCodeAt(0))
      : new TextEncoder().encode(payload.content ?? '');
    // [FOLLOW-UP 1] metadata in X-Tovira-* headers (never the URL — a counterpart name is personal data).
    const headers: Record<string, string> = { 'content-type': 'application/octet-stream' };
    if (consent) headers['X-Tovira-Consent'] = '1';
    if (payload.misfileAck) headers['X-Tovira-Misfile-Ack'] = '1';
    if (payload.confirmImport) headers['X-Tovira-Confirm-Import'] = '1';
    if (payload.firstImportAck) headers['X-Tovira-First-Import-Ack'] = '1';
    if (payload.counterpart) headers['X-Tovira-Counterpart'] = encodeURIComponent(payload.counterpart);
    // [P16-2] The export file name carries the "WhatsApp Chat with X" title — the authoritative misfile
    // signal. Percent-encoded (UTF-8 titles) so a header never carries raw non-ASCII.
    if (payload.fileName) headers['X-Tovira-Filename'] = encodeURIComponent(payload.fileName);
    let res: Response;
    try {
      res = await fetch(this.url(`/clients/${clientId}/notes/import`), {
        method: 'POST',
        credentials: 'include',
        headers,
        body: bytes,
      });
    } catch {
      return { ok: false, error: 'other', message: 'Network error. Please try again.' };
    }
    // 202 = accepted, messages stored, extraction running in the background
    // (IMPORT-ASYNC — the upload no longer blocks on a slow model); 201 = stored
    // (legacy synchronous); 200 = idempotent no-op (a fully-overlapping re-import).
    // ALL are successes — the refresh loop must never read a correct dedupe as a
    // failure. The Book Scan populates as the sweep drains the pending note.
    if (res.status === 202 || res.status === 201 || res.status === 200) {
      const body = (await res.json().catch(() => ({}))) as { imported?: number; ceilingReached?: boolean; duplicate?: boolean; status?: string; truncated?: boolean };
      const imported = body.imported ?? 0;
      const trunc = body.truncated ? { truncated: true as const } : {};
      if (body.duplicate) return { ok: true, imported, duplicate: true, ...trunc };
      // Only attach a flag when it applies — keeps the common { ok, imported } shape clean.
      if (body.ceilingReached) return { ok: true, imported, ceilingReached: true, ...trunc };
      return body.status === 'pending_extraction' ? { ok: true, imported, pending: true, ...trunc } : { ok: true, imported, ...trunc };
    }
    if (res.status === 409) {
      // MISFILE-DETECT: the transcript's counterpart does not look like this client. Surface the
      // suggestion; the rep confirms (re-submit with misfileAck) or files elsewhere. Never blocked.
      // [AUDIT gap B] Carry the rep-identification fields the server sends (a two-speaker first import
      // needs the rep to say which speaker is the client) so the single importer can resolve it too.
      const body = (await res.json().catch(() => ({}))) as { message?: string; counterparts?: string[]; suggestion?: { id: string; name: string } | null; needsRepIdentification?: boolean; participants?: string[]; group?: boolean; counterpart?: string | null; clientName?: string; messageCount?: number; dateFrom?: string | null; dateTo?: string | null };
      return {
        ok: false, error: 'misfile',
        message: body.message ?? 'This chat may be filed under the wrong client.',
        counterparts: body.counterparts ?? [],
        suggestion: body.suggestion ?? null,
        needsRepIdentification: body.needsRepIdentification ?? false,
        participants: body.participants ?? [],
        group: body.group ?? false,
        counterpart: body.counterpart ?? null,
        // [P20-6] parts for the web-built mismatch copy (shared date formatter).
        clientName: body.clientName,
        messageCount: body.messageCount,
        dateFrom: body.dateFrom ?? null,
        dateTo: body.dateTo ?? null,
      };
    }
    if (res.status === 400) return { ok: false, error: 'consent', message: 'Please confirm consent to import.' };
    if (res.status === 413) {
      // [IMP-12] Surface the server's message, which states the real limit ("…10 MB…") and the way out.
      const b = (await res.json().catch(() => ({}))) as { message?: string };
      return { ok: false, error: 'too_large', message: b.message ?? 'That export is too large to import.' };
    }
    if (res.status === 422) {
      const body = (await res.json().catch(() => ({}))) as { reason?: string };
      return { ok: false, error: 'not_whatsapp', message: body.reason ?? "That doesn't look like a WhatsApp export." };
    }
    if (res.status === 404) return { ok: false, error: 'not_found', message: 'Client not found.' };
    if (res.status === 402) {
      // [AUDIT item 5] Distinguish the two reasons an import is refused so the rep sees the right action: not
      // enough messages left (add messages) vs a failed/suspended payment (update card). UI copy only.
      const b = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
      // [P83] not enough messages left: "Add messages". [P99 · owner] The only such reason: there is no cost stop.
      if (b.error === 'out_of_messages') return { ok: false, error: 'allowance', message: b.message ?? 'You have no messages left. Add more messages, or wait for the monthly reset.' };
      return { ok: false, error: 'payment', message: b.message ?? 'Payment failed, so AI is paused. Update your card in Billing to resume.' };
    }
    if (res.status === 428) {
      // [AUDIT gap A] First-ever import: the server asks the rep to acknowledge they have the right to
      // upload the whole conversation. Its body carries `notice` (not `message`), so without this branch
      // it fell through to the generic "Import failed." Re-import with firstImportAck to proceed.
      const body = (await res.json().catch(() => ({}))) as { notice?: string };
      return { ok: false, error: 'ack_required', message: body.notice ?? 'Before your first import, please confirm you have the right to upload this conversation.' };
    }
    const body = (await res.json().catch(() => ({}))) as { message?: string };
    return { ok: false, error: 'other', message: body.message ?? 'Import failed.' };
  }

  async listNotes(clientId: string): Promise<NoteSummary[]> {
    try {
      const res = await fetch(this.url(`/clients/${clientId}/notes`), { credentials: 'include' });
      if (res.status !== 200) return [];
      return ((await res.json()) as { notes: NoteSummary[] }).notes;
    } catch {
      return [];
    }
  }

  /** Every note still awaiting transcription/extraction across all clients — the
   *  resume path so a voice note never stalls if its client screen isn't reopened. */
  async listPendingNotes(): Promise<NoteSummary[]> {
    try {
      const res = await fetch(this.url('/notes/pending'), { credentials: 'include' });
      if (res.status !== 200) return [];
      return ((await res.json()) as { notes: NoteSummary[] }).notes;
    } catch {
      return [];
    }
  }

  async transcribeNote(noteId: string): Promise<void> {
    await fetch(this.url(`/notes/${noteId}/transcribe`), { method: 'POST', credentials: 'include' });
  }

  /** Kick extraction for a note. Returns the server-reported status so the caller
   *  can react to a ceiling stop (`trial_limit`) without any client-side math. */
  async extractNote(noteId: string): Promise<{ status?: string }> {
    try {
      const res = await fetch(this.url(`/notes/${noteId}/extract`), { method: 'POST', credentials: 'include' });
      if (res.status !== 200) return {};
      const body = (await res.json()) as { status?: string };
      return { status: body.status };
    } catch {
      return {};
    }
  }

  async getBrief(clientId: string): Promise<Brief | Locked | DailyLimit | null> {
    const res = await fetch(this.url(`/clients/${clientId}/brief`), { credentials: 'include' });
    if (res.status === 402) return LOCKED; // trial lapsed → the embedded surface shows <Locked>
    // [P99 · owner, Prompt 92] 200 brief opens a day: the server's kind line ("... It resets tomorrow.")
    if (res.status === 429) return { dailyLimit: ((await res.json().catch(() => ({}))) as { message?: string }).message ?? DAILY_LIMIT_FALLBACK };
    if (res.status !== 200) return null;
    return (await res.json()) as Brief;
  }

  /** [POINTERS · D8] the client's current pointer set, for the thread card. */
  async getPointers(clientId: string): Promise<{ pointers: Pointer[]; disclosure: string | null }> {
    try {
      const res = await fetch(this.url(`/clients/${clientId}/pointers`), { credentials: 'include' });
      if (res.status !== 200) return { pointers: [], disclosure: null };
      const body = (await res.json()) as { pointers?: Pointer[]; disclosure?: string | null };
      return { pointers: body.pointers ?? [], disclosure: body.disclosure ?? null };
    } catch {
      return { pointers: [], disclosure: null };
    }
  }

  /** Draft an editable follow-up message from a note (P4-4). Never sends. */
  async draftFollowUp(noteId: string): Promise<string | Locked | DailyLimit | null> {
    try {
      const res = await fetch(this.url(`/notes/${noteId}/follow-up`), { method: 'POST', credentials: 'include' });
      if (res.status === 402) return LOCKED;
      // [P99 · owner, Prompt 92] 50 drafts a day: the server's kind line ("... It resets tomorrow.")
      if (res.status === 429) return { dailyLimit: ((await res.json().catch(() => ({}))) as { message?: string }).message ?? DAILY_LIMIT_FALLBACK };
      if (res.status !== 200) return null;
      return ((await res.json()) as { draft: string }).draft;
    } catch {
      return null;
    }
  }

  /** The stakeholder map for a client — who's who in the deal (P4-2). */
  async getStakeholders(clientId: string): Promise<Stakeholder[]> {
    try {
      const res = await fetch(this.url(`/clients/${clientId}/stakeholders`), { credentials: 'include' });
      if (res.status !== 200) return [];
      return ((await res.json()) as { people: Stakeholder[] }).people;
    } catch {
      return [];
    }
  }

  async confirmPromise(id: string): Promise<void> {
    await fetch(this.url(`/promises/${id}/confirm`), { method: 'POST', credentials: 'include' });
  }

  async rejectPromise(id: string): Promise<void> {
    await fetch(this.url(`/promises/${id}`), { method: 'DELETE', credentials: 'include' });
  }
}
