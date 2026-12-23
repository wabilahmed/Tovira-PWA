import { randomUUID } from 'node:crypto';
import { DAILY_LIMIT_MESSAGE, type DailyLimitService } from '../services/limits/daily-limits.js';
import { runOutLine, trialRunOutLine, notEnoughLine, ADD_MESSAGES_LINE, SUBSCRIBE_LINE } from '../services/spend/messages-copy.js';
import { messagesToRead, readingEstimate, readingLine, CHARS_PER_MESSAGE, ITEM_MAX_CHARS, ITEM_TOO_LONG_MESSAGE, itemOverCap } from '../services/import/reading-estimate.js';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { AuthService } from '../services/auth/auth-service.js';
import type { ClientRepository } from '../ports/client-repository.js';
import type { NoteRepository } from '../ports/note-repository.js';
import type { Storage } from '../ports/storage.js';
import type { TranscriptionService } from '../services/transcription/transcription-service.js';
import type { ExtractionService } from '../services/extraction/extraction-service.js';
import type { FollowUpService } from '../services/followup/follow-up-service.js';
import type { NotificationRepository } from '../ports/notification-repository.js';
import type { LedgerService } from '../services/ledger/ledger-service.js';
import type { BillingService } from '../services/billing/billing-service.js';
import { extractionBillingBlock } from '../services/billing/billing-access.js';
import type { NoteMoveService } from '../services/import/note-move-service.js';
import { parseWhatsAppExport } from '../services/import/whatsapp.js';
import { resolveTranscript } from '../services/import/resolve.js';
import { MAX_IMPORT_UPLOAD_BYTES, IMPORT_TOO_LARGE_MESSAGE, truncateToRecent } from '../services/import/bulk-decode.js';
import { detectMisfileAtImport, counterpartFromFileName } from '../services/import/misfile.js';
import type { ContactAliasRepository, RepNameRepository } from '../ports/contact-alias-repository.js';
import type { ImportAckRepository } from '../ports/import-ack-repository.js';
import { FIRST_IMPORT_NOTICE } from '../ports/import-ack-repository.js';
import { assignSpeakerRoles } from '../services/import/unanswered.js';
import { noteWithReceipts } from '../services/receipts/receipt.js';
import { restrictNote, noteIsAboutRestricted } from '../services/erasure/restrict-note.js';
import { NO_RESTRICTION, type Restriction } from '../services/erasure/restriction.js';

/** [TASK 2] The exact placeholder the rep's book shows for a note restricted during an erasure review. */
const RESTRICTION_NOTICE = 'Restricted while a privacy request is reviewed.';
import { extractionState, aggregateExtractionStates } from '../services/notes/extraction-state.js';
import { dedupeMessages, renderThread } from '../services/import/dedup.js';
import { withoutFeedCopies } from '../services/wa-connect/feed-messages.js';
import { isTooLong, tooLongMessage } from '../services/import/long-chat.js';
import { BadJsonError, extractToken, readJsonBody, readRawBody, sendJson, requireEntitled } from './helpers.js';
import { redactSensitive, redactMessages } from '../services/redaction/redact.js';
import { isAppRecordingContainer, looksLikeAudio, AUDIO_ELSEWHERE_MESSAGE, VOICE_TOO_LONG_MESSAGE } from '../services/media/sniff.js';
import { screenPrecise } from '../services/screening/precise-screen.js';
import { ANSWERS_REQUIRED } from './access-answers-routes.js';
import { suggestClientFromTranscript } from '../services/clients/suggest-client.js';
import { recordChatContact } from '../services/import/chat-contact.js';

/** REDACT-2: strip Tier-1 sensitive values before storage; log the COUNT per note
 *  (never the values) so the volume is observable. */
function redactForStore(text: string, noteHint: string): string {
  const r = redactSensitive(text);
  if (r.total > 0) {
    console.info(`[redact] ${noteHint}: ${r.total} Tier-1 value(s) redacted (${Object.entries(r.counts).map(([k, v]) => `${k}:${v}`).join(', ')})`);
  }
  return r.redacted;
}

// [P101 · owner, Prompt 96, 22 Dec] A note counts 1 message per 140 characters, so the 5,000-character limit is gone:
// one item can use at most 3,000 messages (420,000 characters). Over that the rep is told kindly, keeps their text
// (nothing is stored) and is offered to split it. Voice notes keep their own limit (10 minutes).
export const MAX_PASTE_CHARS = ITEM_MAX_CHARS;
export const NOTE_TOO_LONG_MESSAGE = ITEM_TOO_LONG_MESSAGE;
/** [P101] The same content added twice is not counted twice. A typed note longer than one message whose words are
 *  already on this client's record is not stored again: the rep is told it is already there. A short note (one
 *  message) may be a real repeat ("Called, no answer."), so it is always kept. */
const sameWords = (a: string, b: string): boolean => a.replace(/\s+/g, ' ').trim() === b.replace(/\s+/g, ' ').trim();
const MAX_IMPORT_CHARS = 5_000_000; // a full multi-year chat export
// [IMP-10] Any upload that claims to be a chat export but can't be opened (corrupt/truncated/empty zip)
// → a calm 422 with the way out. NEVER a 500.
const ZIP_UNREADABLE_MESSAGE = "This .zip couldn't be opened. Export the chat again from WhatsApp.";
/** [IMP-10] A zip that OPENED but held no WhatsApp transcript keeps its specific guidance; a zip that
 *  couldn't be opened at all (corrupt / truncated / malformed / nested / oversize) gets the calm,
 *  actionable "couldn't be opened" message. Either way it's a 422, never a 500. */
function zipFailureReason(reason: string): string {
  return /transcript/i.test(reason) ? reason : ZIP_UNREADABLE_MESSAGE;
}

/** [IMP-17] Why extraction can't run for this account right now, or null if it can. The sweep silently
 *  skips a blocked account, so a saved note would otherwise spin on "queued…" forever. Billing state maps
 *  to the rep's action: a lapsed trial / ended subscription → subscribe; a failed/suspended payment →
 *  update card. It clears itself once billing is fixed. [P99 · owner, Prompt 92] There is no cost stop, so no
 *  'allowance' reason: a capture that waits for messages is the 'messages' hold (processing-status.ts). */
export async function extractionBlockReason(deps: Pick<NoteRouteDeps, 'billing'>, userId: string): Promise<'subscribe' | 'payment' | null> {
  if (deps.billing) {
    const ent = await deps.billing.entitlement(userId, Date.now()).catch(() => null);
    // The billing module owns the lifecycle-state → action mapping (billing-state-guard); we never
    // hand-code the state literals here.
    const billingBlock = ent ? extractionBillingBlock(ent.status) : null;
    if (billingBlock) return billingBlock;
  }
  return null;
}
// [VOICE-GATE] Server-side length cap on a stored voice note. True duration enforcement would require
// decoding the WebM/MP4 container (no media decoder in the Node stack; duration is not a cheap header
// read), which is disproportionate — so this is a byte cap sized to ~10 minutes of the app's own
// encoding. The recorder pins audioBitsPerSecond = 96 kbps (recorder.ts), so:
//   10 min × 60 s × 96_000 bit/s ÷ 8 = 7_200_000 bytes nominal; ×1.5 headroom (container + VBR) ≈ 11 MB.
// Derivation of 10 minutes: a post-meeting note is typically under two minutes; ten minutes is generous
// for that purpose and makes recording a whole meeting impractical by construction (a 40-min meeting at
// 96 kbps is ≈29 MB, far over this cap). A rep talking to himself for forty seconds is nowhere near it.
const VOICE_MAX_BYTES = 11_000_000;

/** [P57-2 · owner] The recording's start, sent by the app's outbox (x-tovira-captured-at, ms), so a voice note recorded
 *  offline and uploaded later resolves "Thursday" from when it was said. Kept only when sane: a number, never in the
 *  future (a minute of clock skew allowed), at most 30 days old. Otherwise the upload time. */
const CAPTURE_MAX_AGE_MS = 30 * 86_400_000;
export function captureMoment(header: string | string[] | undefined, now: number = Date.now()): number {
  const raw = Array.isArray(header) ? header[0] : header;
  const at = raw && /^\d{10,16}$/.test(raw.trim()) ? Number(raw.trim()) : NaN;
  return Number.isFinite(at) && at <= now + 60_000 && at >= now - CAPTURE_MAX_AGE_MS ? Math.min(at, now) : now;
}

/** MISFILE-DETECT: the known-people (stakeholder map) names across a client's stored notes. */
function knownPeopleFrom(notes: Array<{ extracted: unknown }>): string[] {
  const names = new Set<string>();
  for (const n of notes) {
    const ex = n.extracted as { people?: Array<{ name?: unknown }> } | null;
    for (const p of ex?.people ?? []) if (typeof p.name === 'string' && p.name.trim()) names.add(p.name.trim());
  }
  return [...names];
}

/** [ALIAS] First/last message dates (YYYY-MM-DD) for the confirm prompt, or null if undated. */
function messageDateRange(messages: Array<{ sentAt: string | null }>): { from: string; to: string } | null {
  const dates = messages.map((m) => m.sentAt).filter((s): s is string => !!s).map((s) => s.slice(0, 10)).sort();
  return dates.length ? { from: dates[0]!, to: dates.at(-1)! } : null;
}

export interface NoteRouteDeps {
  /** [P99 · owner, Prompt 92] 50 follow-up drafts a day per rep (a guard against misuse, not a sales limit). */
  dailyLimits?: DailyLimitService;
  auth: AuthService;
  clients: ClientRepository;
  notes: NoteRepository;
  storage: Storage;
  transcription: TranscriptionService;
  extraction: ExtractionService;
  followUp: FollowUpService;
  notifications?: NotificationRepository;
  ledger?: LedgerService;
  billing?: BillingService;
  noteMove?: NoteMoveService;
  /** [ALIAS] learned per-client WhatsApp aliases + the rep's own display name. Optional. */
  aliases?: ContactAliasRepository;
  repNames?: RepNameRepository;
  /** [PRIVACY-5] first-import acknowledgement store — gates the first chat-export upload per account. */
  importAck: ImportAckRepository;
  /** [P83 · owner] The rep's messages left (the month's, then packs), the month's messages and the reset. A chat with
   *  more messages to read than are left is refused before anything is stored. Optional (old wiring: no check). */
  messagesLeft?: (userId: string) => Promise<{ left: number; allowance: number; resetAtMs: number; trial?: boolean; timeZone?: string }>;
  /** [P46-6c.2] True while a hot-lead invitee has not answered and confirmed: captures are refused. */
  answersRequired?: (userId: string) => Promise<boolean>;
  /** [TASK 2] Active erasure-window restriction — in the rep's book, a note about a restricted
   *  counterparty shows a placeholder instead of the content (still stored, still exported). Optional. */
  restriction?: { forUser(userId: string): Promise<Restriction> };
  /** [P67-1] The most messages one chat may have to read; null or absent = no limit (windowed extraction). */
  longChatLimit?: number | null;
}

/** Ledger (P4-11): capturing a note for a client that a scan flagged (going cold
 *  or chat-refresh) is a real "thread reopened" value-touch — once per flag. */
async function recordReopenIfFlagged(deps: NoteRouteDeps, userId: string, clientId: string): Promise<void> {
  if (!deps.ledger || !deps.notifications) return;
  const flag = (await deps.notifications.listByUser(userId)).find(
    (n) => n.clientId === clientId && (n.type === 'going_cold' || n.type === 'chat_refresh'),
  );
  if (flag) {
    await deps.ledger.record(userId, { type: 'thread_reopened', clientId, sourceId: flag.id, dedupeKey: `reopen:${flag.id}`, occurredAt: Date.now() });
  }
}


const VOICE_RE = /^\/clients\/([^/]+)\/notes\/voice$/;
const PASTE_RE = /^\/clients\/([^/]+)\/notes\/paste$/;
const IMPORT_RE = /^\/clients\/([^/]+)\/notes\/import$/;
const LIST_RE = /^\/clients\/([^/]+)\/notes$/;
const AUDIO_RE = /^\/notes\/([^/]+)\/audio$/;
const TRANSCRIBE_RE = /^\/notes\/([^/]+)\/transcribe$/;
const EXTRACT_RE = /^\/notes\/([^/]+)\/extract$/;
const FOLLOWUP_RE = /^\/notes\/([^/]+)\/follow-up$/;
const MOVE_PREVIEW_RE = /^\/notes\/([^/]+)\/move-preview$/; // GET — what a move/undo will carry
const MOVE_RE = /^\/notes\/([^/]+)\/move$/; // POST { toClientId }
const UNDO_RE = /^\/notes\/([^/]+)\/undo$/; // POST — undo an import

/** Handle /clients/:id/notes* and /notes/:id/audio. Returns true if handled. */
export async function handleNoteRoute(
  req: IncomingMessage,
  res: ServerResponse,
  deps: NoteRouteDeps,
): Promise<boolean> {
  const method = req.method ?? 'GET';
  const path = (req.url ?? '/').split('?')[0]!;

  const voiceMatch = method === 'POST' ? VOICE_RE.exec(path) : null;
  const pasteMatch = method === 'POST' ? PASTE_RE.exec(path) : null;
  const importMatch = method === 'POST' ? IMPORT_RE.exec(path) : null;
  const listMatch = method === 'GET' ? LIST_RE.exec(path) : null;
  const pendingMatch = method === 'GET' && path === '/notes/pending';
  const audioMatch = method === 'GET' ? AUDIO_RE.exec(path) : null;
  const transcribeMatch = method === 'POST' ? TRANSCRIBE_RE.exec(path) : null;
  const extractMatch = method === 'POST' ? EXTRACT_RE.exec(path) : null;
  const followUpMatch = method === 'POST' ? FOLLOWUP_RE.exec(path) : null;
  const movePreviewMatch = method === 'GET' ? MOVE_PREVIEW_RE.exec(path) : null;
  const moveMatch = method === 'POST' ? MOVE_RE.exec(path) : null;
  const undoMatch = method === 'POST' ? UNDO_RE.exec(path) : null;
  const draftMatch = method === 'POST' && path === '/voice/draft'; // [P57-4]
  if (!draftMatch && !voiceMatch && !pasteMatch && !importMatch && !listMatch && !pendingMatch && !audioMatch && !transcribeMatch && !extractMatch && !followUpMatch && !movePreviewMatch && !moveMatch && !undoMatch) return false;

  const identity = await deps.auth.authenticate(extractToken(req));
  if (!identity) {
    sendJson(res, 401, { error: 'unauthorized' });
    return true;
  }
  const userId = identity.userId;
  // [P46-6c.2] The confirmation is not optional for anyone: no capture before a hot-lead invitee has confirmed.
  if ((voiceMatch || pasteMatch || importMatch || draftMatch) && deps.answersRequired && (await deps.answersRequired(userId))) {
    sendJson(res, 403, ANSWERS_REQUIRED);
    return true;
  }

  try {
    // [P57-4 · owner] New client → Record a voice note: transcribe and suggest who it is about, and STORE NOTHING (no
    // client, no note, no audio). The recording stays in the phone's outbox until the rep taps Create client; then the
    // app creates the client and uploads it through the voice-note route below, the ordinary path. Same gates as a voice
    // note (the cap, the app's own recording, the confirmation gate); transcription is metered against the allowance.
    if (draftMatch) {
      if (deps.billing && !(await requireEntitled(deps.billing, userId, res))) return true;
      const blocked = await extractionBlockReason(deps, userId);
      if (blocked) { sendJson(res, 402, { error: 'ai_unavailable', reason: blocked }); return true; }
      let audio: Buffer;
      try {
        audio = await readRawBody(req, VOICE_MAX_BYTES);
      } catch (err) {
        if (err instanceof BadJsonError) { sendJson(res, 413, { error: 'too_long', message: VOICE_TOO_LONG_MESSAGE }); return true; }
        throw err;
      }
      if (audio.length === 0) { sendJson(res, 400, { error: 'validation', message: 'No audio was uploaded.' }); return true; }
      if (!isAppRecordingContainer(new Uint8Array(audio))) { sendJson(res, 415, { error: 'unsupported_media', message: AUDIO_ELSEWHERE_MESSAGE }); return true; }
      let transcript: string;
      try {
        transcript = (await deps.transcription.transcribeAudio(userId, new Uint8Array(audio))).text;
      } catch {
        sendJson(res, 503, { error: 'transcription_unavailable', message: "Couldn't transcribe that just now. Your recording is kept on this phone. Try again." });
        return true;
      }
      sendJson(res, 200, { transcript, suggestion: suggestClientFromTranscript(transcript) });
      return true;
    }

    if (voiceMatch) {
      const clientId = decodeURIComponent(voiceMatch[1]!);
      // The client must belong to the caller (guards IDOR + attribution).
      const client = await deps.clients.findByIdForUser(userId, clientId);
      if (!client) {
        sendJson(res, 404, { error: 'not_found' });
        return true;
      }
      // [VOICE-GATE] Server-side length cap (byte cap ≈ 10 min at the app's pinned bitrate). readRawBody
      // throws past the limit; a too-long recording is a distinct, named refusal (not "audio from elsewhere").
      let audio: Buffer;
      try {
        audio = await readRawBody(req, VOICE_MAX_BYTES);
      } catch (err) {
        if (err instanceof BadJsonError) {
          sendJson(res, 413, { error: 'too_long', message: VOICE_TOO_LONG_MESSAGE });
          return true;
        }
        throw err;
      }
      if (audio.length === 0) {
        sendJson(res, 400, { error: 'validation', message: 'No audio was uploaded.' });
        return true;
      }
      // [VOICE-GATE] Accept ONLY the container the app's own recorder produces (WebM, or MP4 on
      // Safari/iOS), sniffed from the actual leading bytes — never the content-type header or extension.
      // A WhatsApp .opus (Ogg), an .mp3, a renamed file, etc. is refused with the one-line message.
      if (!isAppRecordingContainer(new Uint8Array(audio))) {
        sendJson(res, 415, { error: 'unsupported_media', message: AUDIO_ELSEWHERE_MESSAGE });
        return true;
      }
      const audioKey = `audio/${userId}/${randomUUID()}.webm`;
      await deps.storage.put(audioKey, new Uint8Array(audio));
      const note = await deps.notes.create(userId, {
        clientId,
        source: 'voice',
        rawText: null,
        audioKey,
        status: 'pending_transcription',
        capturedAt: captureMoment(req.headers['x-tovira-captured-at']),
      });
      await deps.clients.touch(userId, clientId); // bump recency
      await recordReopenIfFlagged(deps, userId, clientId);
      sendJson(res, 201, note);
      return true;
    }

    if (pasteMatch) {
      const clientId = decodeURIComponent(pasteMatch[1]!);
      const client = await deps.clients.findByIdForUser(userId, clientId);
      if (!client) {
        sendJson(res, 404, { error: 'not_found' });
        return true;
      }
      const body = (await readJsonBody(req)) as { text?: unknown };
      const text = typeof body.text === 'string' ? body.text : '';
      if (!text.trim()) {
        sendJson(res, 400, { error: 'validation', message: 'A message is required.' });
        return true;
      }
      if (itemOverCap(text.trim().length)) {
        sendJson(res, 413, { error: 'item_too_long', message: ITEM_TOO_LONG_MESSAGE, maxChars: ITEM_MAX_CHARS });
        return true;
      }
      const stored = redactForStore(text, `paste note (client ${clientId})`);
      if (stored.trim().length > CHARS_PER_MESSAGE) {
        const same = (await deps.notes.listByClient(userId, clientId)).find((n) => n.source === 'paste' && sameWords(n.rawText ?? '', stored));
        if (same) { sendJson(res, 200, { duplicate: true, id: same.id, message: 'This note is already here. Nothing was added or counted again.' }); return true; }
      }
      // Tier-1 sensitive values are redacted BEFORE storage (never stored). Emojis and
      // line breaks otherwise preserved. Queued for extraction.
      const note = await deps.notes.create(userId, {
        clientId,
        source: 'paste',
        rawText: stored,
        audioKey: null,
        status: 'pending_extraction',
        capturedAt: Date.now(), // [P57-2] relative dates resolve from the save
      });
      await deps.clients.touch(userId, clientId);
      await recordReopenIfFlagged(deps, userId, clientId);
      sendJson(res, 201, note);
      return true;
    }

    if (importMatch) {
      const clientId = decodeURIComponent(importMatch[1]!);
      const client = await deps.clients.findByIdForUser(userId, clientId);
      if (!client) {
        sendJson(res, 404, { error: 'not_found' });
        return true;
      }
      // [P82-B · owner] A PREVIEW (X-Tovira-Preview: 1) reads the file and answers "This chat has 1,240 messages to read.
      // About 3 minutes." before the rep confirms: nothing is stored and no model is called, so it needs no allowance,
      // no first-import acknowledgement and no consent tick yet (all still required by the import itself).
      const preview = req.headers['x-tovira-preview'] === '1';
      // [FIX 1] A chat uploads as RAW BINARY (no base64 + no 1 MB JSON cap, so a long-history export —
      // the Book Scan's core case — fits). The file bytes ARE the body; the small metadata (consent,
      // acks, counterpart) ride in X-Tovira-* HEADERS — never the URL, since a counterpart name is
      // personal data and query strings land in access logs (FOLLOW-UP 1). Legacy JSON callers
      // (content-type: application/json) keep the old body shape.
      const isRawUpload = !String(req.headers['content-type'] ?? '').includes('json');
      let body: { content?: unknown; contentBase64?: unknown; consent?: unknown; misfileAck?: unknown; confirmImport?: unknown; counterpart?: unknown; firstImportAck?: unknown; fileName?: unknown };
      let rawFileBytes: Buffer | null = null;
      if (isRawUpload) {
        try {
          rawFileBytes = await readRawBody(req, MAX_IMPORT_UPLOAD_BYTES);
        } catch {
          sendJson(res, 413, { error: 'too_large', message: IMPORT_TOO_LARGE_MESSAGE });
          return true;
        }
        const h = req.headers;
        const cp = typeof h['x-tovira-counterpart'] === 'string' ? h['x-tovira-counterpart'] : '';
        // [P16-2] The export file name (percent-encoded; UTF-8 titles) — its "WhatsApp Chat with X" title
        // names the counterpart, the authoritative misfile signal before anything is saved.
        const fn = typeof h['x-tovira-filename'] === 'string' ? h['x-tovira-filename'] : '';
        body = {
          consent: h['x-tovira-consent'] === '1',
          misfileAck: h['x-tovira-misfile-ack'] === '1',
          confirmImport: h['x-tovira-confirm-import'] === '1',
          firstImportAck: h['x-tovira-first-import-ack'] === '1',
          ...(cp ? { counterpart: decodeURIComponent(cp) } : {}), // percent-encoded on the client (UTF-8 names)
          ...(fn ? { fileName: decodeURIComponent(fn) } : {}),
        };
      } else {
        body = (await readJsonBody(req)) as typeof body;
      }
      // [PRIVACY-5] Before the FIRST import in this account, the rep must acknowledge they have the
      // right to upload messages written by other people. Once acknowledged (stored, once per account),
      // later imports skip this. Declining = not sending firstImportAck: the import does not proceed and
      // nothing about the account changes (no ack recorded, no note created).
      if (!preview && (await deps.importAck.acknowledgedAt(userId)) === null) {
        if (body.firstImportAck === true) {
          await deps.importAck.acknowledge(userId, Date.now());
        } else {
          sendJson(res, 428, { error: 'acknowledgement_required', notice: FIRST_IMPORT_NOTICE });
          return true;
        }
      }
      // A full export contains everything in the chat — require explicit consent.
      if (!preview && body.consent !== true) {
        sendJson(res, 400, {
          error: 'consent_required',
          message: 'A WhatsApp export contains the entire chat. Confirm consent before importing.',
        });
        return true;
      }
      // IMPORT-ZIP: a file upload arrives as base64 bytes (iOS exports a .zip; the picker also
      // sends bare .txt this way). Detect the format by CONTENT, not filename or MIME — mobile
      // browsers routinely report the wrong MIME. A zip is unpacked and the transcript chosen by
      // which entry parses. A pasted chat still arrives as `content` text (path unchanged).
      let content: string;
      if (rawFileBytes) {
        // [FIX 1] Raw-binary path: the bytes are the file. Detect format by CONTENT (zip vs text), and
        // refuse an audio file sniffed from the bytes (the octet-stream share loophole) just as below.
        if (looksLikeAudio(new Uint8Array(rawFileBytes))) {
          sendJson(res, 415, { error: 'unsupported_media', message: AUDIO_ELSEWHERE_MESSAGE });
          return true;
        }
        // [IMP-10] A zero-byte upload, or bytes the zip reader can't open, → 422 (never 500).
        // resolveTranscript returns !ok only for a zip it can't read; wrap it so a future throw can't 500.
        if (rawFileBytes.length === 0) {
          sendJson(res, 422, { error: 'import_failed', reason: ZIP_UNREADABLE_MESSAGE });
          return true;
        }
        let resolved: ReturnType<typeof resolveTranscript>;
        try {
          resolved = resolveTranscript(rawFileBytes);
        } catch {
          resolved = { ok: false, reason: ZIP_UNREADABLE_MESSAGE };
        }
        if (!resolved.ok) {
          sendJson(res, 422, { error: 'import_failed', reason: zipFailureReason(resolved.reason) });
          return true;
        }
        content = resolved.text;
      } else if (typeof body.contentBase64 === 'string' && body.contentBase64.length > 0) {
        // Cap the raw upload before decoding (a compressed chat export is small; this bounds the
        // base64 blow-up and the buffer we hold). Decompression caps live in the zip reader.
        if (body.contentBase64.length > MAX_IMPORT_CHARS * 2) {
          sendJson(res, 413, { error: 'too_large', message: IMPORT_TOO_LARGE_MESSAGE });
          return true;
        }
        const buf = Buffer.from(body.contentBase64, 'base64');
        // [IMPORT-GATE] A chat payload is only ever a zip or UTF-8 text. If the bytes are an AUDIO file
        // (e.g. a voice note shared into Tovira via the Android octet-stream share loophole, or an
        // audio file picked directly), refuse it with the one-line message instead of a confusing
        // import_failed. Sniffs actual bytes, not the MIME/filename.
        if (looksLikeAudio(new Uint8Array(buf))) {
          sendJson(res, 415, { error: 'unsupported_media', message: AUDIO_ELSEWHERE_MESSAGE });
          return true;
        }
        // [IMP-10] wrap so a zip the reader can't open is a 422, never a 500.
        let resolved: ReturnType<typeof resolveTranscript>;
        try {
          resolved = resolveTranscript(buf);
        } catch {
          resolved = { ok: false, reason: ZIP_UNREADABLE_MESSAGE };
        }
        if (!resolved.ok) {
          sendJson(res, 422, { error: 'import_failed', reason: zipFailureReason(resolved.reason) });
          return true;
        }
        content = resolved.text;
      } else {
        content = typeof body.content === 'string' ? body.content : '';
      }
      if (!content.trim()) {
        sendJson(res, 400, { error: 'validation', message: 'The export file is empty.' });
        return true;
      }
      // [FOLLOW-UP 2] A very long chat is not rejected — keep its MOST RECENT part (a WhatsApp export is
      // chronological, so the recent messages are at the end) and tell the rep on the result.
      let truncated = false;
      if (content.length > MAX_IMPORT_CHARS) {
        const t = truncateToRecent(content, MAX_IMPORT_CHARS);
        content = t.text;
        truncated = t.truncated;
      }
      let parsed;
      try {
        parsed = parseWhatsAppExport(content);
      } catch {
        parsed = { ok: false as const, reason: 'The export could not be parsed.' };
      }
      if (!parsed.ok) {
        // [IMP-09/IMP-13] A rejected import creates NO note, no client change, no staged file — nothing
        // is written, so a double-submit of the same bad file still yields zero notes (idempotent by
        // construction). The reason names the way out (both formats, or "no messages to import").
        sendJson(res, 422, { error: 'import_failed', reason: parsed.reason });
        return true;
      }
      // Redact each message BEFORE dedupe + storage — so both the stored messages and
      // the rendered rawText are clean, and dedupe compares like-for-like (redacted).
      // [SCREEN] Then screen the (redacted) body for special-category indicators: a flagged message is
      // marked excluded=true so it is withheld from every model send (extraction/embedding/recall/draft),
      // automatically and permanently — flagged = withheld, no rep review. It is still stored (the rep's
      // record + receipt source). Deterministic, no model call (a model screen would be the very send we gate).
      // [P50-0] redactMessages also blanks a card number split over consecutive messages from one sender.
      const red = redactMessages(parsed.messages);
      const importRedactions = red.total;
      parsed = { ...parsed, messages: red.messages.map((m) => {
        const flags = screenPrecise(m.body) /* [P55-3 · owner] the precise list; the broad screen no longer withholds automatically */;
        return { ...m, ...(flags.length > 0 ? { sensitive: flags, excluded: true } : {}) };
      }) };
      if (importRedactions > 0) {
        console.info(`[redact] import (client ${clientId}): ${importRedactions} Tier-1 value(s) redacted across messages`);
      }
      // Dedupe against everything already imported for this client (P3-7): a
      // re-export overlaps the last one, so store overlapping messages once and
      // extract only the new tail. An identical re-import adds nothing.
      const priorNotes = await deps.notes.listByClient(userId, clientId);
      const existing = priorNotes.flatMap((n) => n.messages ?? []);
      const fresh = withoutFeedCopies(existing, dedupeMessages(existing, parsed.messages)); // [P100] also what Connect WhatsApp already brought
      if (fresh.length === 0) {
        sendJson(res, 200, { note: null, imported: 0, duplicate: true });
        return true;
      }
      // [P67-1 · owner] Too long to read in one go: refused here, before anything is stored or read.
      // [P82-B] counted STRIPPED: the messages Tovira will read (not held by the screen, not chatter)
      const toRead = messagesToRead(fresh);
      if (isTooLong(toRead, deps.longChatLimit ?? null)) {
        sendJson(res, 413, { error: 'too_long', message: tooLongMessage(toRead, deps.longChatLimit!), messageCount: toRead, limit: deps.longChatLimit });
        return true;
      }
      // [P83 · owner] More messages to read than are left (the month's, then packs): say so before the rep confirms
      // (the preview), and refuse the import itself before anything is stored. Nothing is read.
      const allowanceNow = deps.messagesLeft ? await deps.messagesLeft(userId) : null;
      const short = allowanceNow !== null && toRead > allowanceNow.left;
      // [P84-5] a trial's own words (it does not reset); [P84-8] the reset day in the rep's own time zone
      const a = allowanceNow;
      const shortLine = short && a ? (a.left === 0 ? (a.trial ? trialRunOutLine(a.allowance) : runOutLine(a.allowance, a.resetAtMs, a.timeZone)) : notEnoughLine(toRead, a.left, 1, a.trial)) : null;
      if (preview) {
        const est = readingEstimate(fresh, 'live'); // a single import is read live
        sendJson(res, 200, { preview: true, messagesToRead: est.messages, minutes: est.minutes, line: readingLine(est), ...(short ? { notEnough: true, messagesLeft: allowanceNow!.left, notEnoughLine: shortLine } : {}) });
        return true;
      }
      if (short) {
        sendJson(res, 402, { error: 'out_of_messages', message: `${shortLine} ${allowanceNow!.trial ? SUBSCRIBE_LINE : ADD_MESSAGES_LINE}`, messagesToRead: toRead, messagesLeft: allowanceNow!.left });
        return true;
      }
      // [ALIAS-COUNTERPART] Confirm the counterpart BEFORE extraction (the ordering rule). Identify
      // the counterpart by elimination against the rep's own WhatsApp name, and match it to this
      // client by name → learned ALIAS → known people — all deterministic, NO model call. If it
      // doesn't match, STOP with a soft confirm (409) here, before the note is created and before
      // extraction is ever queued: no data stored, no money spent on a possibly-misfiled chat. The
      // ack ("yes, that's <client>") proceeds AND learns the alias so it never asks again.
      const confirmAck = body.confirmImport === true || body.misfileAck === true;
      const repName = deps.repNames ? await deps.repNames.get(userId) : null;
      const aliasesOf = async (cid: string): Promise<string[]> => (deps.aliases ? deps.aliases.listByClient(userId, cid) : []);
      const selectedAliases = await aliasesOf(clientId);
      const allClients = await deps.clients.listByUser(userId);
      const others = await Promise.all(
        allClients.filter((c) => c.id !== clientId).map(async (c) => ({ id: c.id, name: c.name, phone: c.phone, aliases: await aliasesOf(c.id), knownPeople: [] as string[] })),
      );
      const detection = detectMisfileAtImport({
        messages: parsed.messages,
        selected: { id: client.id, name: client.name, phone: client.phone, aliases: selectedAliases },
        knownPeople: knownPeopleFrom(priorNotes),
        others,
        repName,
        fileNameCounterpart: counterpartFromFileName(typeof body.fileName === 'string' ? body.fileName : null),
      });
      if (detection.status === 'mismatch' && !confirmAck) {
        // Soft, non-accusatory copy with what parsing already knows — so the rep decides on facts.
        const who = detection.counterpart ?? detection.counterparts[0] ?? 'this contact';
        const dates = messageDateRange(parsed.messages);
        // [ALIAS-FIRST-IMPORT] On the very first import the rep's own WhatsApp name isn't known yet,
        // so a two-speaker chat can't be resolved by elimination (counterpart is null). Tell the UI to
        // ask which speaker is the rep — otherwise the alias can never be learned (the chicken-and-egg).
        const needsRepIdentification = !repName && detection.counterpart === null && detection.counterparts.length === 2 && !detection.group;
        sendJson(res, 409, {
          error: 'confirm_counterpart',
          counterpart: detection.counterpart,
          counterparts: detection.counterparts,
          participants: detection.counterparts,
          suggestion: detection.suggestion,
          group: detection.group,
          needsRepIdentification,
          // [P20-6] Structured parts so the WEB builds the copy with the shared date formatter (never ISO):
          // "This chat looks like it's with {who} ({N} messages · {date-or-range}), not {client}."
          clientName: client.name,
          messageCount: fresh.length,
          dateFrom: dates?.from ?? null,
          dateTo: dates?.to ?? null,
          // Fallback copy (no ISO) for the rep-id ask + any non-web client.
          message: needsRepIdentification
            ? `This chat has two people: ${detection.counterparts.join(' and ')}. Which one is ${client.name}? (the other is you)`
            : `This chat looks like it's with ${who}, not ${client.name}.`,
        });
        return true;
      }
      // On confirm: learn the alias for the counterpart so future imports from this contact are
      // silent (the rep teaches it once, by confirming). Group chats don't get an alias (ambiguous
      // which speaker). Also learn the rep's own name when we could determine it by elimination.
      if (detection.status === 'mismatch' && confirmAck && deps.aliases && !detection.group) {
        const toAlias = (typeof body.counterpart === 'string' && body.counterpart.trim()) || detection.counterpart;
        if (toAlias) await deps.aliases.add(userId, clientId, toAlias);
        // [ALIAS-FIRST-IMPORT] Confirming which speaker is the client on a two-speaker chat also tells
        // us the rep: the OTHER speaker. Learn it when the rep name isn't known yet, so every later
        // import resolves the counterpart by elimination — the first-import chicken-and-egg breaks here.
        if (toAlias && !repName && deps.repNames && detection.counterparts.length === 2) {
          const other = detection.counterparts.find((p) => p.trim().toLowerCase() !== toAlias.trim().toLowerCase());
          if (other) await deps.repNames.set(userId, other);
        }
      }
      if (detection.learnRepName && deps.repNames && !repName) {
        await deps.repNames.set(userId, detection.learnRepName);
      }
      const misfileOverridden = detection.status === 'mismatch' && confirmAck;
      // Tag each speaker as client/rep so the extractor can flag unanswered
      // client questions (P1-6). Store ONLY the new slice.
      // [P28] Identify the client speaker by name, by its learned aliases (incl. the one just confirmed above),
      // or by elimination against the rep's own name — so an aliased chat gets roles, not 'unknown'.
      const confirmedAlias = misfileOverridden && !detection.group ? ((typeof body.counterpart === 'string' && body.counterpart.trim()) || detection.counterpart) : null;
      const messages = assignSpeakerRoles(fresh, client.name, {
        aliases: [...selectedAliases, ...(confirmedAlias ? [confirmedAlias] : [])],
        repName: repName ?? (deps.repNames ? await deps.repNames.get(userId) : null),
      });
      // [SCREEN] Record what was held: the count of flagged messages excluded from extraction. The flags
      // themselves live on the stored messages (the review UI, next batch, reads them). rawText below is
      // the FULL thread (the rep's record + receipt source); extraction/embedding read modelSafeText,
      // which drops the held messages, so a flagged message is stored but never sent to a model.
      const held = messages.filter((m) => m.excluded).length;
      if (held > 0) console.info(`[screen] import (client ${clientId}): ${held} of ${messages.length} message(s) flagged sensitive and withheld from the model (stored, not sent)`);
      const note = await deps.notes.create(userId, {
        clientId,
        source: 'whatsapp_export',
        rawText: renderThread(messages),
        audioKey: null,
        status: 'pending_extraction',
        messages,
      });
      // [P104 · owner, 23 Dec] going quiet: the date of the client's last message in the chat, not the import day
      await recordChatContact(deps.clients, userId, client, messages, Date.now());
      // IMPORT-ASYNC: the chat + its messages are now durably stored. Extraction is
      // an unbounded LLM call — running it inline blew the ~30s gateway timeout (a
      // 504) for anything past a tiny chat. So we return immediately with the note
      // 'pending_extraction'; the NoteSweepService drains it in the background, the
      // same seam paste uses. The client polls note status. A failed extraction
      // never half-writes: messages stay stored, facts are written atomically on
      // success, and the sweep retries. The trial ceiling is discovered by the
      // sweep (the note simply stays pending), not computed here.
      sendJson(res, 202, { note, imported: fresh.length, ...(held > 0 ? { held } : {}), status: note.status, ...(misfileOverridden ? { misfileOverridden: true } : {}), ...(truncated ? { truncated: true } : {}) });
      return true;
    }

    // NOTE-MOVE / IMPORT-UNDO (B3/B4): preview what a move/undo carries, move a note to another
    // client, or undo an import. All require the rep to own the note (enforced by the service).
    if (movePreviewMatch) {
      if (!deps.noteMove) { sendJson(res, 404, { error: 'not_found' }); return true; }
      const preview = await deps.noteMove.preview(userId, decodeURIComponent(movePreviewMatch[1]!));
      if (!preview) { sendJson(res, 404, { error: 'not_found' }); return true; }
      sendJson(res, 200, preview);
      return true;
    }
    if (moveMatch) {
      if (!deps.noteMove) { sendJson(res, 404, { error: 'not_found' }); return true; }
      const body = (await readJsonBody(req)) as { toClientId?: unknown };
      if (typeof body.toClientId !== 'string' || !body.toClientId) {
        sendJson(res, 400, { error: 'validation', message: 'toClientId is required.' });
        return true;
      }
      const result = await deps.noteMove.move(userId, decodeURIComponent(moveMatch[1]!), body.toClientId);
      if (!result.ok) {
        // [SEC-01] A missing / cross-tenant note or target looks like any other missing record: 404
        // not_found (uniform body — never a distinct string A could probe). 409 conflicts keep theirs.
        const notFound = result.error === 'note_not_found' || result.error === 'target_not_found';
        sendJson(res, notFound ? 404 : 409, { error: notFound ? 'not_found' : result.error });
        return true;
      }
      sendJson(res, 200, { ok: true, counts: result.counts });
      return true;
    }
    if (undoMatch) {
      if (!deps.noteMove) { sendJson(res, 404, { error: 'not_found' }); return true; }
      const result = await deps.noteMove.undo(userId, decodeURIComponent(undoMatch[1]!));
      if (!result.ok) { sendJson(res, 404, { error: result.error }); return true; }
      sendJson(res, 200, { ok: true, counts: result.counts });
      return true;
    }

    if (listMatch) {
      const clientId = decodeURIComponent(listMatch[1]!);
      // [P18-10k] An unknown (or not-the-rep's) client is 404 — not a reassuring 200 with an empty list.
      if (!(await deps.clients.findByIdForUser(userId, clientId))) {
        sendJson(res, 404, { error: 'not_found' });
        return true;
      }
      // [ASYNC-EXTRACT] Each note carries its rep-facing extractionState (queued/processing/done/failed)
      // and the response includes the aggregate — so a rep watching an import sees per-note status AND
      // "N of M analysed", and a failure reads as failed rather than an endless spinner.
      const raw = await deps.notes.listByClient(userId, clientId);
      // [TASK 2] During an erasure review window, a note about the restricted counterparty shows in the
      // book as a placeholder — its content withheld (restrictNote), flagged `restricted` with the exact
      // notice — rather than deleted. The stored note is untouched and still appears in the export.
      const restriction = deps.restriction ? await deps.restriction.forUser(userId) : NO_RESTRICTION;
      // [IMP-17] Why a PENDING note can't be read right now (billing). The sweep silently skips a blocked
      // account, so without this a saved note would spin on "queued…" forever with no explanation. Compute
      // the reason ONCE and attach it to the pending notes; it clears itself once billing is fixed.
      const blockedReason = await extractionBlockReason(deps, userId);
      sendJson(res, 200, {
        notes: raw.map((n) => {
          const restricted = restriction.active && noteIsAboutRestricted(n, restriction);
          const view = restriction.active ? restrictNote(n, restriction) : n;
          const state = extractionState(n);
          const pending = state === 'queued' || state === 'processing';
          return {
            ...noteWithReceipts(view),
            extractionState: state,
            ...(blockedReason && pending ? { blockedReason } : {}),
            ...(restricted ? { restricted: true, restrictionNotice: RESTRICTION_NOTICE } : {}),
          };
        }),
        extraction: aggregateExtractionStates(raw),
      });
      return true;
    }

    // The resume path: every note still awaiting transcription/extraction, across
    // all the rep's clients, so the app can advance them on load (FLOWS-5).
    if (pendingMatch) {
      // [P47] through the erasure restriction, like every other note surface
      const pending = await deps.notes.listPendingByUser(userId);
      const r = deps.restriction ? await deps.restriction.forUser(userId) : NO_RESTRICTION;
      sendJson(res, 200, { notes: r.active ? pending.map((n) => restrictNote(n, r)) : pending });
      return true;
    }

    if (transcribeMatch) {
      // [P14-1] Transcription runs a model (STT) call INLINE in this request (not via the sweep), so it
      // must gate on entitlement here — a lapsed / never-subscribed rep (billingState defaults to 'active')
      // must not transcribe for free. Capture itself stays open; only the paid transcription is gated.
      if (deps.billing && !(await requireEntitled(deps.billing, userId, res))) return true;
      const noteId = decodeURIComponent(transcribeMatch[1]!);
      const note = await deps.notes.findByIdForUser(userId, noteId);
      if (!note) {
        sendJson(res, 404, { error: 'not_found' });
        return true;
      }
      const outcome = await deps.transcription.transcribeNote(userId, noteId);
      const updated = await deps.notes.findByIdForUser(userId, noteId);
      sendJson(res, 200, { note: updated ? noteWithReceipts(updated) : updated, ...outcome });
      return true;
    }

    if (extractMatch) {
      const noteId = decodeURIComponent(extractMatch[1]!);
      const note = await deps.notes.findByIdForUser(userId, noteId);
      if (!note) {
        sendJson(res, 404, { error: 'not_found' });
        return true;
      }
      // [P16-3c] If extraction is blocked for this account (lapsed trial / failed payment / spent
      // allowance), don't pretend it was queued — the sweep would silently skip it forever. Answer 402
      // with the reason so the client surfaces the right action instead of spinning on "queued…". (The
      // client also stops sending this request once a note carries blockedReason.)
      const blocked = await extractionBlockReason(deps, userId);
      if (blocked) {
        sendJson(res, 402, { error: 'extraction_blocked', reason: blocked });
        return true;
      }
      // [ASYNC-EXTRACT] Accept + queue — NO model call in the request path. A synchronous extraction
      // held a request/connection + container slot for the model's whole duration and 504'd under
      // concurrency (BATCH B: 2/24 at two accounts; day-one is ten reps importing at once). The note is
      // already stored at capture; here we only (re)queue it pending_extraction and return IMMEDIATELY,
      // regardless of note size. The background sweep is the processor. A re-extract of a terminal note
      // resets its retry budget; an already-queued or empty note is left as-is (nothing to do).
      const terminal = note.status === 'extracted' || note.status === 'needs_review';
      if (note.rawText && note.rawText.trim() && terminal) {
        await deps.notes.update(userId, noteId, { status: 'pending_extraction', sweepAttempts: 0 });
      } else if (note.source === 'voice' && note.status === 'needs_review' && note.audioKey) {
        // [P65-2 · owner] Try again on a voice note that failed before it had a transcript: transcribe the stored
        // recording again (the rep never records it again).
        await deps.notes.update(userId, noteId, { status: 'pending_transcription', sweepAttempts: 0 });
      }
      const queued = await deps.notes.findByIdForUser(userId, noteId);
      sendJson(res, 202, { note: queued ? noteWithReceipts(queued) : queued, status: 'queued' });
      return true;
    }

    if (followUpMatch) {
      // Follow-up drafting is premium (capture itself stays free); gate it.
      if (deps.billing && !(await requireEntitled(deps.billing, userId, res))) return true;
      // [P99 · owner, Prompt 92] The 51st draft in the rep's day is refused kindly: it resets tomorrow. No word about cost.
      if (deps.dailyLimits && !(await deps.dailyLimits.take(userId, 'follow_up_draft'))) {
        sendJson(res, 429, { error: 'daily_limit', message: DAILY_LIMIT_MESSAGE.follow_up_draft });
        return true;
      }
      // Draft only — never sends. Returns editable text for the rep.
      const result = await deps.followUp.draft(userId, decodeURIComponent(followUpMatch[1]!));
      if (!result) {
        sendJson(res, 404, { error: 'not_found' });
        return true;
      }
      sendJson(res, 200, result);
      return true;
    }

    if (audioMatch) {
      const noteId = decodeURIComponent(audioMatch[1]!);
      const note = await deps.notes.findByIdForUser(userId, noteId);
      if (!note) {
        sendJson(res, 404, { error: 'not_found' });
        return true;
      }
      // [AUDIO-RETENTION Task 2] The recording aged out (deleted AUDIO_RETENTION_DAYS after
      // transcription succeeded) — a clear, documented state, not a bare 404. The transcript remains.
      if (!note.audioKey && note.audioExpiredAt) {
        sendJson(res, 410, { error: 'audio_expired', message: 'This recording is no longer kept; the transcript remains.' });
        return true;
      }
      if (!note.audioKey || !(await deps.storage.exists(note.audioKey))) {
        sendJson(res, 404, { error: 'not_found' });
        return true;
      }
      const bytes = await deps.storage.get(note.audioKey);
      res.writeHead(200, { 'content-type': 'audio/webm', 'content-length': String(bytes.byteLength) });
      res.end(Buffer.from(bytes));
      return true;
    }

    return false;
  } catch (err) {
    if (err instanceof BadJsonError) {
      sendJson(res, 400, { error: 'bad_request', message: 'Invalid request body.' });
      return true;
    }
    throw err;
  }
}
