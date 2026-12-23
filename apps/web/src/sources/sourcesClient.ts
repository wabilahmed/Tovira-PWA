/**
 * [P101 · owner, Prompt 96, 22 Dec] Two new sources: an email thread and a call transcript, pasted or uploaded.
 * Both requests carry the content as the RAW body (the file's bytes, or the pasted text as UTF-8), as the chat import
 * does, and the rep's answers as a small JSON in the `x-tovira-source` header (percent-encoded: a name is personal
 * data and never rides in the address). Tovira never guesses who the client or the rep is, never guesses a date and
 * never joins a person to an existing client by name alone, so the server answers with the questions still open.
 */
export type SourceKind = 'email' | 'call_transcript';

export interface SourceMeta {
  /** the rep's answer when Tovira could not tell what this is */
  kind?: SourceKind;
  fileName?: string;
  /** opened from a client's page */
  clientId?: string;
  /** a file the rep sent to Tovira's WhatsApp number; the server drops its staged copy once it is added */
  stagedId?: string;
  consent?: true;
  firstImportAck?: true;
  clientKey?: string;
  repKey?: string;
  dates?: Record<number, string>;
  speakerNames?: Record<string, string>;
  clientSpeaker?: string;
  repSpeaker?: string;
  callDate?: string;
  callStartTime?: string;
  /** "Is this the same person?": that client's id, or 'new' */
  samePerson?: string;
  clientName?: string;
}

export type SourceQuestion = { kind: 'client' } | { kind: 'rep' } | { kind: 'date'; emailIndex?: number } | { kind: 'speakers'; labels: string[] } | { kind: 'what' };
export interface Participant { key: string; name: string | null; email: string | null; wrote: boolean; copiedOnly: boolean; isYou: boolean }
export interface EmailSummary { index: number; from: string | null; sentAt: string | null; subject: string | null; forwarded: boolean }
export interface Speaker { label: string; generic: boolean; turns: number }
interface Counted { messages: number; messagesLeft?: number; line?: string; notEnough?: boolean }
export interface EmailPreview extends Counted {
  ok: true; kind: 'email'; questions: SourceQuestion[]; participants: Participant[]; emails: EmailSummary[]; attachments: string[];
  /** [P104] the one person whose address is already exactly one client: preselected, and the rep still confirms */
  suggestedClient?: { key: string; clientName: string };
}
export interface CallPreview extends Counted { ok: true; kind: 'call_transcript'; questions: SourceQuestion[]; speakers: Speaker[]; callDate: string | null; callStartTime: string | null }
export type SourceProblem = { ok: false; error: 'item_too_long' | 'unreadable' | 'too_large' | 'other'; message: string };
export type PreviewResult =
  | { ok: true; kind: 'chat'; message: string }
  | { ok: true; kind: 'unsure'; message: string }
  | EmailPreview
  | CallPreview
  | SourceProblem;

export type AnswerNeeded = 'client_needed' | 'rep_needed' | 'date_needed' | 'speakers_needed' | 'client_name_needed';
export interface Added { clientId: string; clientName: string; messages: number; waiting: boolean }
/** what the flow hands back: the server's answer, and which of the two it was (for the words of the confirmation) */
export interface AddedSource extends Added { kind: 'email' | 'call' }
export type AddResult =
  | ({ ok: true; duplicate?: undefined } & Added)
  | { ok: true; duplicate: true; clientId: string; message: string }
  | { ok: false; error: 'answer_needed'; question: AnswerNeeded; message: string; emailIndex?: number }
  | { ok: false; error: 'same_person'; message: string; candidates: Array<{ id: string; name: string; company: string | null }>; defaultAnswer: 'new' }
  | { ok: false; error: 'acknowledgement_required'; notice: string }
  | { ok: false; error: 'consent_required'; message: string }
  | SourceProblem;

export interface SourcesApi {
  preview(content: Uint8Array, meta: SourceMeta): Promise<PreviewResult>;
  add(content: Uint8Array, meta: SourceMeta): Promise<AddResult>;
}
/** A file the rep sent to Tovira's WhatsApp number, waiting to be added (the link /app?source=<id>). */
export interface StagedSource { fileName: string; text: string }

const TRY_AGAIN = 'Something went wrong. Please try again.';
const NETWORK = 'Network error. Please try again.';
const ALREADY_HERE = 'This is already here. Nothing was added or counted again.';
type Body = Record<string, unknown>;
const str = (v: unknown, fallback: string): string => (typeof v === 'string' && v ? v : fallback);

export class SourcesClient implements SourcesApi {
  constructor(private readonly baseUrl: string = '') {}

  private async post(path: string, content: Uint8Array, meta: SourceMeta): Promise<{ status: number; body: Body } | null> {
    try {
      const res = await fetch(`${this.baseUrl}${path}`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'content-type': 'application/octet-stream', 'x-tovira-source': encodeURIComponent(JSON.stringify(meta)) },
        body: content as unknown as BodyInit,
      });
      return { status: res.status, body: (await res.json().catch(() => ({}))) as Body };
    } catch {
      return null;
    }
  }

  private problem(status: number, body: Body): SourceProblem {
    const error = body.error === 'item_too_long' || body.error === 'unreadable' || body.error === 'too_large' ? body.error : 'other';
    return { ok: false, error, message: str(body.message, status === 413 ? 'That file is too large for Tovira to read. Try a smaller file, or paste the text.' : TRY_AGAIN) };
  }

  async preview(content: Uint8Array, meta: SourceMeta): Promise<PreviewResult> {
    const r = await this.post('/sources/preview', content, meta);
    if (!r) return { ok: false, error: 'other', message: NETWORK };
    const b = r.body;
    if (r.status !== 200) return this.problem(r.status, b);
    if (b.kind === 'chat' || b.kind === 'unsure') return { ok: true, kind: b.kind, message: str(b.message, '') };
    if (b.kind === 'email' || b.kind === 'call_transcript') return { ...(b as unknown as EmailPreview | CallPreview), ok: true };
    return { ok: false, error: 'other', message: TRY_AGAIN };
  }

  async add(content: Uint8Array, meta: SourceMeta): Promise<AddResult> {
    const r = await this.post('/sources', content, meta);
    if (!r) return { ok: false, error: 'other', message: NETWORK };
    const b = r.body;
    if (r.status === 201) return { ok: true, clientId: String(b.clientId), clientName: str(b.clientName, ''), messages: typeof b.messages === 'number' ? b.messages : 0, waiting: b.waiting === true };
    if (r.status === 200 && b.duplicate === true) return { ok: true, duplicate: true, clientId: String(b.clientId), message: str(b.message, ALREADY_HERE) };
    if (r.status === 409 && b.error === 'answer_needed') return { ok: false, error: 'answer_needed', question: b.question as AnswerNeeded, message: str(b.message, TRY_AGAIN), ...(typeof b.emailIndex === 'number' ? { emailIndex: b.emailIndex } : {}) };
    if (r.status === 409 && b.error === 'same_person') return { ok: false, error: 'same_person', message: str(b.message, 'Is this the same person?'), candidates: Array.isArray(b.candidates) ? (b.candidates as Array<{ id: string; name: string; company: string | null }>) : [], defaultAnswer: 'new' };
    if (r.status === 428) return { ok: false, error: 'acknowledgement_required', notice: str(b.notice, 'Only add what you have the right to share.') };
    if (r.status === 400 && b.error === 'consent_required') return { ok: false, error: 'consent_required', message: str(b.message, 'Confirm you may add this before Tovira reads it.') };
    return this.problem(r.status, b);
  }

  /** GET /sources/staged/<id>: the file's name and its text, or null when it is no longer waiting. */
  async staged(id: string): Promise<StagedSource | null> {
    try {
      const res = await fetch(`${this.baseUrl}/sources/staged/${encodeURIComponent(id)}`, { credentials: 'include' });
      if (res.status !== 200) return null;
      const b = (await res.json()) as { fileName?: unknown; text?: unknown };
      return typeof b.text === 'string' ? { fileName: typeof b.fileName === 'string' ? b.fileName : '', text: b.text } : null;
    } catch {
      return null;
    }
  }
}
