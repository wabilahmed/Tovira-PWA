import type { IncomingMessage, ServerResponse } from 'node:http';
import type { AuthService } from '../services/auth/auth-service.js';
import type { BillingService } from '../services/billing/billing-service.js';
import type { ClientRepository, ClientRecord } from '../ports/client-repository.js';
import type { ImportedMessage, NoteRepository, NoteSource } from '../ports/note-repository.js';
import type { ImportAckRepository } from '../ports/import-ack-repository.js';
import { FIRST_IMPORT_NOTICE } from '../ports/import-ack-repository.js';
import { extractToken, readRawBody, sendJson, requireEntitled } from './helpers.js';
import { ANSWERS_REQUIRED } from './access-answers-routes.js';
import { looksLikeAudio } from '../services/media/sniff.js';
import { redactMessages } from '../services/redaction/redact.js';
import { screenPrecise } from '../services/screening/precise-screen.js';
import { dedupeMessages, renderThread } from '../services/import/dedup.js';
import { parseWhatsAppExport } from '../services/import/whatsapp.js';
import { ITEM_MAX_CHARS, ITEM_TOO_LONG_MESSAGE, charsToRead, itemOverCap, messagesForChars, usesLine } from '../services/import/reading-estimate.js';
import { looksLikeEmail, parseEmailText, parseEml } from '../services/sources/email-parse.js';
import { isGenericSpeaker, looksLikeTranscript, parseTranscriptText } from '../services/sources/transcript-parse.js';
import { readSourceFile, DEFAULT_MAX_FILE_BYTES } from '../services/sources/file-text.js';
import { lastClientMessageMs } from '../services/import/chat-contact.js';
import { emailMessages, emailParticipants, emailQuestions, lastDateMs, personKey, transcriptMessages, transcriptQuestions, type SourceQuestion } from '../services/sources/source-import.js';
import type { ParsedEmailThread, ParsedTranscript, SourceKind } from '../services/sources/types.js';
import { msgAsText } from '../services/sources/stage.js';
import { listBatchFiles, clearBatch } from '../services/import/bulk-batch-store.js';
import type { Storage } from '../ports/storage.js';

/**
 * [P101 · owner, Prompt 96, 22 Dec] An email thread or a call transcript, pasted or uploaded by the rep.
 *   POST /sources/preview   reads it and answers: what it is, who is in it, what the rep must answer, and how many
 *                           messages it will use. Nothing is stored and no model is called.
 *   POST /sources           the same content again with the rep's answers: stored as a note that waits to be read.
 * The body is the file's bytes (or the pasted text as UTF-8); the small answers ride in the X-Tovira-Source header
 * (percent-encoded JSON), never the URL: names are personal data and query strings land in access logs.
 *
 * Nothing is guessed. Who the client is, who the rep is, the name behind "Speaker 1" and a missing date are the rep's
 * answers; without them nothing is stored. A person joins an existing client only by a matching email address;
 * the same name alone asks "Is this the same person?" and the default is a new client. Content is never logged.
 */
export interface SourceRouteDeps {
  auth: AuthService;
  clients: ClientRepository;
  notes: NoteRepository;
  importAck: ImportAckRepository;
  billing?: BillingService;
  /** The rep's own sign-in address: the only way a rep is recognised in an email thread without being asked. */
  repEmail: (userId: string) => Promise<string | null>;
  messagesLeft?: (userId: string) => Promise<{ left: number }>;
  answersRequired?: (userId: string) => Promise<boolean>;
  /** Where a file sent to Tovira's WhatsApp number waits (its text only) until the rep adds it in the app. */
  storage?: Storage;
}

interface Meta {
  /** The rep's answer when Tovira could not tell what this is. */
  kind?: SourceKind;
  fileName?: string;
  /** An existing client (added from that client's page), or absent to work out or create the client. */
  clientId?: string;
  /** "Is this the same person?": the client the rep says it is, or 'new'. */
  samePerson?: string;
  /** The name for a new client when the thread gives the person only as an address. */
  clientName?: string;
  consent?: boolean;
  firstImportAck?: boolean;
  /** The staged file this came from (sent to Tovira's WhatsApp number): dropped once it is added. */
  stagedId?: string;
  // email
  clientKey?: string;
  repKey?: string;
  dates?: Record<string, string>;
  // call
  speakerNames?: Record<string, string>;
  clientSpeaker?: string;
  repSpeaker?: string;
  callDate?: string;
  callStartTime?: string;
}

const NOT_SURE = 'Tovira could not tell what this is. Is it an email or a call?';
const A_CHAT = 'This looks like a WhatsApp chat. Add it with "Import a WhatsApp chat" so every message is counted the right way.';
const NOTHING_TO_READ = 'There is nothing here for Tovira to read.';
const CONSENT = 'Emails and calls hold other people\'s words. Confirm you may add them before Tovira reads them.';
const ASK: Record<string, string> = {
  client_needed: 'Choose who the client is.',
  rep_needed: 'Choose which one is you.',
  date_needed: 'Say when this happened. Tovira never guesses a date.',
  speakers_needed: 'Name each speaker first.',
};

type Read =
  | { ok: true; kind: 'email'; thread: ParsedEmailThread }
  | { ok: true; kind: 'call_transcript'; transcript: ParsedTranscript }
  | { ok: true; kind: 'unsure' }
  | { ok: true; kind: 'chat' }
  | { ok: false; reason: string };

async function read(bytes: Buffer, meta: Meta): Promise<Read> {
  const file = await readSourceFile(new Uint8Array(bytes));
  if (!file.ok) return file;
  let kind: SourceKind | 'unsure' | 'chat';
  let text = file.text;
  if (file.kind === 'eml') {
    const r = parseEml(new Uint8Array(bytes));
    return r.ok ? { ok: true, kind: 'email', thread: r.thread } : r;
  }
  if (file.kind === 'msg' && file.msg) {
    text = msgAsText(file.msg);
    kind = 'email';
  } else if (file.kind === 'vtt' || file.kind === 'srt') {
    kind = 'call_transcript';
  } else {
    const chat = parseWhatsAppExport(text);
    const email = looksLikeEmail(text);
    const call = looksLikeTranscript(text);
    if (chat.ok && chat.messages.filter((m) => m.sentAt).length >= 2 && !email) kind = 'chat';
    else if (email && !call) kind = 'email';
    else if (call && !email) kind = 'call_transcript';
    else kind = meta.kind ?? 'unsure'; // both or neither: the rep is asked, never guessed
  }
  if (kind === 'unsure') return { ok: true, kind };
  if (kind === 'chat') return { ok: true, kind };
  if (kind === 'email') {
    const r = parseEmailText(text);
    return r.ok ? { ok: true, kind, thread: r.thread } : r;
  }
  const r = parseTranscriptText(text, meta.fileName);
  return r.ok ? { ok: true, kind, transcript: r.transcript } : r;
}

/** Tier-1 redaction, then the precise sensitive screen: a flagged email or turn is kept, and held from every model. */
function screened(messages: ImportedMessage[]): ImportedMessage[] {
  return redactMessages(messages).messages.map((m) => {
    const flags = screenPrecise(m.body);
    return { ...m, ...(flags.length > 0 ? { sensitive: flags, excluded: true } : {}) };
  });
}

const sameName = (a: string, b: string): boolean => a.trim().toLowerCase().replace(/\s+/g, ' ') === b.trim().toLowerCase().replace(/\s+/g, ' ');

const STAGED_RE = /^\/sources\/staged\/([^/]+)$/;
const STAGED_ID = /^src-[0-9a-f-]{36}$/;

export async function handleSourceRoute(req: IncomingMessage, res: ServerResponse, deps: SourceRouteDeps): Promise<boolean> {
  const path = (req.url ?? '/').split('?')[0]!;
  const stagedMatch = req.method === 'GET' ? STAGED_RE.exec(path) : null;
  if (stagedMatch) {
    const who = await deps.auth.authenticate(extractToken(req));
    if (!who) { sendJson(res, 401, { error: 'unauthorized' }); return true; }
    // the staged text lives under the rep's own id, so another rep's id finds nothing
    const id = decodeURIComponent(stagedMatch[1]!);
    const files = deps.storage && STAGED_ID.test(id) ? await listBatchFiles(deps.storage, who.userId, id).catch(() => []) : [];
    if (!files[0]) { sendJson(res, 404, { error: 'not_found' }); return true; }
    sendJson(res, 200, { fileName: files[0].name, text: files[0].content });
    return true;
  }
  if (req.method !== 'POST' || (path !== '/sources/preview' && path !== '/sources')) return false;
  const preview = path === '/sources/preview';
  const identity = await deps.auth.authenticate(extractToken(req));
  if (!identity) { sendJson(res, 401, { error: 'unauthorized' }); return true; }
  const userId = identity.userId;
  if (deps.answersRequired && (await deps.answersRequired(userId))) { sendJson(res, 403, ANSWERS_REQUIRED); return true; }
  if (!preview && deps.billing && !(await requireEntitled(deps.billing, userId, res))) return true;

  let meta: Meta = {};
  const rawMeta = req.headers['x-tovira-source'];
  if (typeof rawMeta === 'string' && rawMeta) {
    try { meta = JSON.parse(decodeURIComponent(rawMeta)) as Meta; } catch { sendJson(res, 400, { error: 'bad_request', message: 'Invalid request.' }); return true; }
  }
  let bytes: Buffer;
  try { bytes = await readRawBody(req, DEFAULT_MAX_FILE_BYTES); } catch { sendJson(res, 413, { error: 'too_large', message: 'That file is too large for Tovira to read. Try a smaller file, or paste the text.' }); return true; }
  if (bytes.length === 0) { sendJson(res, 400, { error: 'validation', message: NOTHING_TO_READ }); return true; }

  if (looksLikeAudio(new Uint8Array(bytes))) { sendJson(res, 422, { error: 'unreadable', message: 'That file is a recording. Tovira reads the transcript, not the audio.' }); return true; }
  let got: Read;
  try { got = await read(bytes, meta); } catch { got = { ok: false, reason: 'Tovira could not read that file. Try pasting the text instead.' }; }
  if (!got.ok) { sendJson(res, 422, { error: 'unreadable', message: got.reason }); return true; }
  if (got.kind === 'chat') { sendJson(res, 200, { kind: 'chat', message: A_CHAT }); return true; }
  if (got.kind === 'unsure') { sendJson(res, 200, { kind: 'unsure', questions: [{ kind: 'what' }], message: NOT_SURE }); return true; }

  const repEmail = await deps.repEmail(userId).catch(() => null);
  const left = deps.messagesLeft ? (await deps.messagesLeft(userId)).left : null;
  const source: NoteSource = got.kind;

  // ── what the rep is shown, and asked ──
  let questions: SourceQuestion[];
  let chars: number;
  let detail: Record<string, unknown>;
  if (got.kind === 'email') {
    const people = emailParticipants(got.thread, repEmail);
    questions = emailQuestions(got.thread, repEmail);
    chars = got.thread.emails.reduce((n, e) => n + e.body.trim().length, 0);
    // [P104 · owner, 23 Dec] "Who is the client?": when exactly one person in the thread (not the rep, not only copied
    // in) has the address of exactly one existing client, that person is suggested. Only a suggestion: the question is
    // still asked and nothing is joined until the rep answers.
    const known = meta.clientId ? [await deps.clients.findByIdForUser(userId, meta.clientId)].filter((c): c is ClientRecord => c !== null) : await deps.clients.listByUser(userId);
    const hits = people.filter((p) => !p.isYou && !p.copiedOnly && p.email).map((p) => ({ p, clients: known.filter((c) => c.email && c.email.trim().toLowerCase() === p.email) })).filter((h) => h.clients.length > 0);
    const suggestedClient = hits.length === 1 && hits[0]!.clients.length === 1 ? { key: hits[0]!.p.key, clientName: hits[0]!.clients[0]!.name } : undefined;
    detail = {
      ...(suggestedClient ? { suggestedClient } : {}),
      participants: people,
      emails: got.thread.emails.map((e, index) => ({ index, from: e.from.name ?? e.from.email, sentAt: e.sentAt, subject: e.subject, forwarded: e.forwarded })),
      attachments: got.thread.attachments,
    };
  } else {
    const t = got.transcript;
    questions = transcriptQuestions(t);
    chars = t.turns.reduce((n, turn) => n + turn.text.trim().length, 0);
    detail = {
      speakers: t.speakers.map((label) => ({ label, generic: isGenericSpeaker(label), turns: t.turns.filter((x) => x.speaker === label).length })),
      callDate: t.callDate,
      callStartTime: t.callStartTime,
    };
  }
  const messages = messagesForChars(chars);
  if (itemOverCap(chars)) { sendJson(res, 413, { error: 'item_too_long', message: ITEM_TOO_LONG_MESSAGE, maxChars: ITEM_MAX_CHARS, kind: got.kind }); return true; }
  if (preview) {
    sendJson(res, 200, {
      kind: got.kind, questions, ...detail, messages,
      ...(left !== null ? { messagesLeft: left, line: usesLine(messages, left), ...(messages > left ? { notEnough: true } : {}) } : {}),
    });
    return true;
  }

  // ── the rep's answers ──
  if ((await deps.importAck.acknowledgedAt(userId)) === null) {
    if (meta.firstImportAck === true) await deps.importAck.acknowledge(userId, Date.now());
    else { sendJson(res, 428, { error: 'acknowledgement_required', notice: FIRST_IMPORT_NOTICE }); return true; }
  }
  if (meta.consent !== true) { sendJson(res, 400, { error: 'consent_required', message: CONSENT }); return true; }

  let clientPerson: { name: string | null; email: string | null };
  let built;
  if (got.kind === 'email') {
    const people = emailParticipants(got.thread, repEmail);
    const you = people.find((p) => p.isYou);
    const dates: Record<number, string> = {};
    for (const [k, v] of Object.entries(meta.dates ?? {})) if (/^\d+$/.test(k) && typeof v === 'string') dates[Number(k)] = v;
    built = emailMessages(got.thread, { clientKey: meta.clientKey ?? '', repKey: you ? you.key : (meta.repKey ?? ''), dates });
    const c = people.find((p) => p.key === meta.clientKey);
    clientPerson = { name: c?.name ?? null, email: c?.email ?? null };
    if (c?.copiedOnly) { sendJson(res, 409, { error: 'answer_needed', question: 'client_needed', message: 'That person was only copied in. Choose someone who wrote or received the emails.' }); return true; }
  } else {
    const names: Record<string, string> = {};
    for (const [k, v] of Object.entries(meta.speakerNames ?? {})) if (typeof v === 'string') names[k] = v;
    built = transcriptMessages(got.transcript, { speakerNames: names, clientSpeaker: meta.clientSpeaker ?? '', repSpeaker: meta.repSpeaker ?? '', callDate: meta.callDate ?? null, callStartTime: meta.callStartTime ?? null });
    const label = meta.clientSpeaker ?? '';
    clientPerson = { name: (isGenericSpeaker(label) ? names[label] : label)?.trim() || null, email: null };
  }
  if (!built.ok) {
    sendJson(res, 409, { error: 'answer_needed', question: built.reason, message: ASK[built.reason], ...(built.emailIndex !== undefined ? { emailIndex: built.emailIndex } : {}) });
    return true;
  }

  // ── which client: never joined by name alone ──
  let client: ClientRecord | null = null;
  let madeNow = false; // [P105] a client made for this very thread or call
  if (meta.clientId) {
    client = await deps.clients.findByIdForUser(userId, meta.clientId);
    if (!client) { sendJson(res, 404, { error: 'not_found' }); return true; }
  } else {
    const all = await deps.clients.listByUser(userId);
    const byEmail = clientPerson.email ? all.filter((c) => c.email && c.email.trim().toLowerCase() === clientPerson.email) : [];
    if (byEmail.length === 1) client = byEmail[0]!; // the same address: the same person
    else if (meta.samePerson && meta.samePerson !== 'new') {
      client = await deps.clients.findByIdForUser(userId, meta.samePerson);
      if (!client) { sendJson(res, 404, { error: 'not_found' }); return true; }
    } else {
      const name = (clientPerson.name ?? meta.clientName ?? '').trim();
      if (!name) { sendJson(res, 409, { error: 'answer_needed', question: 'client_name_needed', message: 'What is the client called?' }); return true; }
      const named = all.filter((c) => sameName(c.name, name));
      if (named.length > 0 && meta.samePerson !== 'new') {
        sendJson(res, 409, { error: 'same_person', message: 'Is this the same person?', candidates: named.map((c) => ({ id: c.id, name: c.name, company: c.company ?? null })), defaultAnswer: 'new' });
        return true;
      }
      client = await deps.clients.create(userId, name, null, null, clientPerson.email);
      madeNow = true;
    }
  }

  // ── store: screened like a chat; what is already on the client's record is not stored or counted again ──
  const clean = screened(built.messages);
  const prior = (await deps.notes.listByClient(userId, client.id)).flatMap((n) => n.messages ?? []);
  const fresh = dedupeMessages(prior, clean);
  if (fresh.length === 0) { sendJson(res, 200, { duplicate: true, clientId: client.id, message: 'This is already here. Nothing was added or counted again.' }); return true; }
  // the people who were only copied in stay with the thread even when its first email was already stored
  if (clean[0]?.copiedIn && fresh[0] && !fresh[0].copiedIn) fresh[0] = { ...fresh[0], copiedIn: clean[0].copiedIn };
  const toCharge = messagesForChars(charsToRead({ source, messages: fresh }));
  const note = await deps.notes.create(userId, { clientId: client.id, source, rawText: renderThread(fresh), audioKey: null, status: 'pending_extraction', messages: fresh, capturedAt: Date.now() });
  // [D4] "going quiet" uses the real date of the email or call, never the day it was added.
  // [P106 · owner, Prompt 99] An email thread counts from the client's own last email, as chats do, not the last
  // email from anyone; a call keeps the call date.
  const real = source === 'email' ? lastClientMessageMs(fresh, Date.now()) : lastDateMs(fresh);
  // [P105 · owner, Prompt 98] and a client made for this very thread takes the thread's date, not the day it was added
  if (real !== null && (madeNow || real > client.lastTouchedAt)) await deps.clients.setLastTouched(userId, client.id, Math.min(real, Date.now()));
  if (deps.storage && meta.stagedId && STAGED_ID.test(meta.stagedId)) await clearBatch(deps.storage, userId, meta.stagedId).catch(() => undefined);
  const waits = left !== null && toCharge > left;
  sendJson(res, 201, { note: { id: note.id, source, clientId: client.id }, clientId: client.id, clientName: client.name, messages: toCharge, added: fresh.length, skipped: clean.length - fresh.length, ...(waits ? { waiting: true } : {}) });
  return true;
}

export { personKey };
