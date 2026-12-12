import { createHash, randomBytes } from 'node:crypto';
import type { NoteRepository } from '../../ports/note-repository.js';
import type { ClientRepository } from '../../ports/client-repository.js';
import { WaGraphError, type HistoryState, type NewFeedMessage, type WaConnectGraph, type WaConnectStore, type WaConnection, type WaContact, type WaFeedMessage } from '../../ports/wa-connect.js';
import { renderThread } from '../import/dedup.js';
import { messagesToRead } from '../import/reading-estimate.js';
import type { Restriction } from '../erasure/restriction.js';
import { COPY } from './copy.js';
import { contactKey, feedEvents, type FeedEvent, type FeedTarget } from './payload.js';
import { newestWithin, toImported, withoutAlreadyHeld, type FeedImportedMessage } from './feed-messages.js';
import type { TokenBox } from './token-box.js';

/**
 * [P100 · owner, Prompt 94, 12 Dec] Connect WhatsApp: the rep connects their WhatsApp Business app number once through
 * Meta's official route and Tovira then RECEIVES the chats of the contacts the rep picks. The export stays.
 *
 * Rules this file keeps:
 *  1. Receive only. Nothing here can send a message, and nothing registers, deregisters or migrates a number.
 *  2. Nothing is read by a model for a chat the rep has not picked: a message from a contact who is not followed is
 *     dropped on arrival, before anything is stored or logged (see `accept`).
 *  3. A followed chat becomes the same note an import makes, through the same Tier-1 redaction and precise screen, so
 *     the erasure restriction, the messages count, "Waiting for messages", briefs, promises and Find all apply unchanged.
 *  4. Order: connect → contacts → the rep picks → only then is history asked for (Meta allows it once, within 24 hours
 *     of connecting, and always sends every chat: the unpicked ones are dropped on arrival) → the count is shown → the
 *     rep confirms → the chats are read.
 *  5. New messages are read per conversation once it has gone quiet, never one at a time.
 */
export const WINDOW_TTL_MS = 30 * 60 * 1000;
/** Meta: the contact list and the history can each be asked for once, within 24 hours of connecting. */
export const SYNC_DEADLINE_MS = 24 * 60 * 60 * 1000;
/** History chunks can come out of order and the last one may never say 100: after this long with no chunk, count. */
export const HISTORY_SETTLE_MS = 10 * 60 * 1000;
const CLAIM_STALE_MS = 15 * 60 * 1000;
const MAX_VOICE_BYTES = 16 * 1024 * 1024;

export interface ConnectStatus {
  state: 'not_connected' | 'connected' | 'disconnected';
  number: string | null;
  disconnectedBy?: 'you' | 'whatsapp';
  contactsReady: boolean;
  following: number;
  history: { state: HistoryState; progress: number | null; clients?: number; messages?: number; left?: number; enough?: boolean; line?: string; perClient?: Array<{ key: string; name: string; messages: number }> };
}

export type FinishResult = { ok: true } | { ok: false; reason: 'expired' | 'taken' | 'not_business_app' | 'meta' };

export interface WaConnectDeps {
  store: WaConnectStore;
  graph: WaConnectGraph;
  box: TokenBox;
  notes: NoteRepository;
  clients: ClientRepository;
  settings: { appBaseUrl: string; quietMs: number; maxWaitMs: number };
  timezoneFor: (userId: string) => Promise<string>;
  repNameFor: (userId: string) => Promise<string | null>;
  messagesLeft: (userId: string) => Promise<number>;
  longChatLimit: number | null;
  /** A voice note's words (already Tier-1 redacted), or null when it cannot be transcribed. */
  transcribe: (userId: string, audio: Uint8Array) => Promise<string | null>;
  /** Real deletion of a note and everything read from it. */
  deleteNote: (userId: string, noteId: string) => Promise<void>;
  restriction?: (userId: string) => Promise<Restriction>;
  now?: () => number;
}

const hash = (t: string): string => createHash('sha256').update(t).digest('hex');

export class WaConnectService {
  private readonly inflight = new Set<Promise<void>>();
  constructor(private readonly deps: WaConnectDeps) {}
  private now(): number { return this.deps.now?.() ?? Date.now(); }

  // ------------------------------------------------------------------ status
  async status(userId: string): Promise<ConnectStatus> {
    const c = await this.deps.store.getConnection(userId);
    if (!c) return { state: 'not_connected', number: null, contactsReady: false, following: 0, history: { state: 'none', progress: null } };
    const contacts = await this.deps.store.listContacts(userId);
    const followed = contacts.filter((x) => x.followed);
    if (c.status === 'disconnected') {
      return { state: 'disconnected', number: c.displayNumber, disconnectedBy: c.disconnectedBy ?? 'you', contactsReady: false, following: followed.length, history: { state: c.historyState, progress: null } };
    }
    const history: ConnectStatus['history'] = { state: c.historyState, progress: c.historyState === 'waiting' ? c.historyProgress : null };
    if (c.historyState === 'ready') {
      const counts = c.historyCounts ?? {};
      const perClient = followed.filter((x) => (counts[x.key] ?? 0) > 0).map((x) => ({ key: x.key, name: x.name, messages: counts[x.key]! }));
      const messages = perClient.reduce((s, x) => s + x.messages, 0);
      const left = await this.deps.messagesLeft(userId);
      Object.assign(history, { clients: perClient.length, messages, left, enough: messages <= left, line: COPY.historyLine(perClient.length, messages, left), perClient });
    }
    return { state: 'connected', number: c.displayNumber, contactsReady: c.contactsSeenAt !== null, following: followed.length, history };
  }

  // ------------------------------------------------------------------ connect
  /** A one-time link to the sign-up page. The page needs no session, so it opens in any browser. */
  async start(userId: string): Promise<{ ok: true; url: string; expiresInMinutes: number } | { ok: false; reason: 'already_connected' }> {
    const c = await this.deps.store.getConnection(userId);
    if (c?.status === 'connected') return { ok: false, reason: 'already_connected' };
    const token = randomBytes(32).toString('base64url');
    await this.deps.store.putWindow(hash(token), userId, this.now() + WINDOW_TTL_MS);
    return { ok: true, url: `${this.deps.settings.appBaseUrl}/api/whatsapp/connect/window?t=${token}`, expiresInMinutes: WINDOW_TTL_MS / 60_000 };
  }

  async windowLive(token: string): Promise<boolean> { return (await this.deps.store.peekWindow(hash(token), this.now())) !== null; }

  /** Meta's window finished: exchange the code, check the number, subscribe to its webhooks, ask for the contacts. */
  async finish(token: string, code: string, wabaId: string, phoneNumberId: string): Promise<FinishResult> {
    const userId = await this.deps.store.takeWindow(hash(token), this.now());
    if (!userId) return { ok: false, reason: 'expired' };
    const other = await this.deps.store.byPhoneNumberId(phoneNumberId);
    if (other && other.userId !== userId && other.status === 'connected') return { ok: false, reason: 'taken' };
    let access: string; let info: { displayNumber: string | null; onBusinessApp: boolean | null };
    try {
      access = await this.deps.graph.exchangeCode(code);
      info = await this.deps.graph.numberInfo(access, phoneNumberId); // succeeds only if this login really shared this number
      if (info.onBusinessApp === false) return { ok: false, reason: 'not_business_app' };
      await this.deps.graph.subscribe(access, wabaId);
    } catch (err) {
      console.warn(`[wa-connect] sign-up could not be completed (${err instanceof WaGraphError ? `meta ${err.code ?? 'error'}` : 'error'})`);
      return { ok: false, reason: 'meta' };
    }
    const now = this.now();
    // A fresh connection starts clean: an earlier connection's unread messages and contact list are not carried over.
    await this.deps.store.forgetUnread(userId);
    const saved = await this.deps.store.saveConnection({
      userId, wabaId, phoneNumberId, displayNumber: info.displayNumber, tokenEnc: this.deps.box.seal(userId, access), status: 'connected', disconnectedBy: null,
      connectedAt: now, contactsRequestedAt: null, contactsSeenAt: null, historyRequestedAt: null, historyState: 'none', historyProgress: null, historyLastChunkAt: null, historyCounts: null,
    });
    if (!saved) return { ok: false, reason: 'taken' };
    try {
      await this.deps.graph.requestSync(access, phoneNumberId, 'contacts');
      await this.deps.store.patchConnection(userId, { contactsRequestedAt: now });
    } catch { /* the contact list also arrives as contacts change; the picker says it is still fetching */ }
    console.log('[wa-connect] connected one account');
    return { ok: true };
  }

  // ------------------------------------------------------------------ pick
  async contacts(userId: string): Promise<Array<{ key: string; name: string; number: string | null; followed: boolean }>> {
    const r = this.deps.restriction ? await this.deps.restriction(userId) : null;
    return (await this.deps.store.listContacts(userId))
      .filter((c) => !(r?.active && r.restrictsWho(c.name))) // a person with an open erasure request is not offered
      .map((c) => ({ key: c.key, name: c.name, number: c.phone ? `+${c.phone}` : null, followed: c.followed }));
  }

  /** Follow these contacts. The first pick asks Meta for the history (once, if still inside the 24 hours). */
  async follow(userId: string, keys: string[]): Promise<{ ok: true; fromToday: boolean } | { ok: false; reason: 'not_connected' | 'nothing' }> {
    const c = await this.live(userId);
    if (!c) return { ok: false, reason: 'not_connected' };
    const all = await this.deps.store.listContacts(userId);
    const picked = all.filter((x) => keys.includes(x.key) && !x.followed);
    if (picked.length === 0) return { ok: false, reason: 'nothing' };
    const existing = await this.deps.clients.listByUser(userId);
    const now = this.now();
    for (const p of picked) {
      const same = existing.find((e) => e.name.trim().toLowerCase() === p.name.trim().toLowerCase());
      const client = same ?? (await this.deps.clients.create(userId, p.name, p.phone ? `+${p.phone}` : null));
      await this.deps.store.setFollowed(userId, p.key, { followed: true, clientId: client.id, createdClient: !same, followedAt: now });
    }
    let fromToday = true;
    if (c.historyState === 'none') {
      if (now - c.connectedAt > SYNC_DEADLINE_MS) {
        await this.deps.store.patchConnection(userId, { historyState: 'unavailable' });
      } else {
        try {
          await this.deps.graph.requestSync(this.deps.box.open(userId, c.tokenEnc!), c.phoneNumberId, 'history');
          await this.deps.store.patchConnection(userId, { historyState: 'waiting', historyRequestedAt: now, historyProgress: 0, historyLastChunkAt: null });
          fromToday = false;
        } catch {
          await this.deps.store.patchConnection(userId, { historyState: 'unavailable' });
        }
      }
    } else if (c.historyState === 'waiting') {
      fromToday = false; // the history is still arriving: this pick is kept from it from now on
    }
    return { ok: true, fromToday };
  }

  /** Stop following one contact: the feed for that chat stops at once. `keep` false deletes what came through it. */
  async unfollow(userId: string, key: string, keep: boolean): Promise<boolean> {
    const contact = (await this.deps.store.listContacts(userId)).find((x) => x.key === key);
    if (!contact) return false;
    await this.deps.store.setFollowed(userId, key, { followed: false, clientId: contact.clientId, createdClient: contact.createdClient, followedAt: null });
    await this.deps.store.forgetUnread(userId, key); // what was not read yet is never read
    if (!keep) await this.deleteLearned(userId, key);
    return true;
  }

  /** The rep confirms which followed clients' history to read. Never starts a read they cannot cover. */
  async confirmHistory(userId: string, keys: string[]): Promise<{ ok: true } | { ok: false; reason: 'not_ready' | 'out_of_messages' | 'nothing' }> {
    const c = await this.live(userId);
    if (!c || c.historyState !== 'ready') return { ok: false, reason: 'not_ready' };
    const counts = c.historyCounts ?? {};
    const chosen = keys.filter((k) => (counts[k] ?? 0) > 0);
    const total = chosen.reduce((s, k) => s + counts[k]!, 0);
    if (total > (await this.deps.messagesLeft(userId))) return { ok: false, reason: 'out_of_messages' };
    await this.deps.store.releaseHeld(userId, chosen); // the rest of the held history is deleted
    await this.deps.store.patchConnection(userId, { historyState: chosen.length > 0 ? 'reading' : 'done', historyCounts: null });
    if (chosen.length > 0) await this.readFor(userId, 0, 0); // confirmed: read now, no quiet wait
    return { ok: true };
  }

  // ------------------------------------------------------------------ disconnect
  /** Stop all receiving at once and remove the stored access. `keep` false deletes everything that came through. */
  async disconnect(userId: string, keep: boolean): Promise<boolean> {
    const c = await this.deps.store.getConnection(userId);
    if (!c) return false;
    await this.shutOff(c, 'you');
    if (!keep) {
      await this.deleteLearned(userId);
      await this.deps.store.forgetContacts(userId);
    }
    return true;
  }

  /** Account deletion: stop Meta's deliveries. The rows go with the user. */
  async forgetAccount(userId: string): Promise<void> {
    const c = await this.deps.store.getConnection(userId);
    if (c) await this.shutOff(c, 'you');
  }

  private async shutOff(c: WaConnection, by: 'you' | 'whatsapp'): Promise<void> {
    // Receiving stops with this write: from here every delivery for this number is dropped.
    await this.deps.store.patchConnection(c.userId, { status: 'disconnected', disconnectedBy: by, tokenEnc: null, historyCounts: null, historyState: c.historyState === 'waiting' || c.historyState === 'ready' ? 'none' : c.historyState });
    await this.deps.store.forgetUnread(c.userId);
    if (by === 'you' && c.tokenEnc) {
      try { await this.deps.graph.unsubscribe(this.deps.box.open(c.userId, c.tokenEnc), c.wabaId); } catch { /* the access is gone on our side either way */ }
    }
  }

  private async deleteLearned(userId: string, key?: string): Promise<void> {
    for (const id of await this.deps.store.noteIds(userId, key)) await this.deps.deleteNote(userId, id);
    await this.deps.store.forgetMessages(userId, key);
  }

  private async live(userId: string): Promise<WaConnection | null> {
    const c = await this.deps.store.getConnection(userId);
    return c && c.status === 'connected' && c.tokenEnc ? c : null;
  }

  // ------------------------------------------------------------------ the webhook
  /** A signature-checked delivery. Handled in the background; Meta gets its 200 at once. */
  accept(body: unknown): void {
    const p = this.handle(body).catch(() => console.warn('[wa-connect] a delivery could not be handled')).finally(() => this.inflight.delete(p));
    this.inflight.add(p);
  }
  async idle(): Promise<void> { while (this.inflight.size > 0) await Promise.all([...this.inflight]); }

  private async handle(body: unknown): Promise<void> {
    const events = feedEvents(body);
    const cache = new Map<string, { conn: WaConnection | null; contacts: WaContact[] | null }>();
    const connFor = async (t: FeedTarget): Promise<WaConnection | null> => {
      const k = `${t.phoneNumberId ?? ''}|${t.wabaId ?? ''}`;
      if (!cache.has(k)) {
        const conn = (t.phoneNumberId ? await this.deps.store.byPhoneNumberId(t.phoneNumberId) : null) ?? (t.wabaId ? await this.deps.store.byWabaId(t.wabaId) : null);
        cache.set(k, { conn, contacts: null });
      }
      return cache.get(k)!.conn;
    };
    const followedFor = async (t: FeedTarget, userId: string): Promise<WaContact[]> => {
      const slot = cache.get(`${t.phoneNumberId ?? ''}|${t.wabaId ?? ''}`)!;
      slot.contacts ??= (await this.deps.store.listContacts(userId)).filter((x) => x.followed);
      return slot.contacts;
    };

    const add = new Map<string, NewFeedMessage[]>();
    const newContacts = new Map<string, Array<{ key: string; phone: string | null; waUserId: string | null; name: string }>>();
    const goneContacts = new Map<string, string[]>();
    const later: Array<{ userId: string; ev: FeedEvent }> = [];

    for (const ev of events) {
      const conn = await connFor(ev.target);
      if (!conn) continue; // not a number Tovira knows: dropped
      if (ev.kind === 'disconnected') { if (conn.status === 'connected') { await this.shutOff(conn, 'whatsapp'); cache.clear(); } continue; }
      if (conn.status !== 'connected') continue; // disconnected: everything is dropped
      const userId = conn.userId;
      if (ev.kind === 'message') {
        const followed = await followedFor(ev.target, userId);
        const who = followed.find((c) => (ev.contact.phone && c.phone === ev.contact.phone) || (ev.contact.waUserId && c.waUserId === ev.contact.waUserId));
        if (!who) continue; // NOT PICKED: dropped here. Not stored, not logged, not read.
        if (ev.origin === 'history' && conn.historyState !== 'waiting') continue; // history is only kept while the rep's first pick waits for it
        const m = ev.message;
        const list = add.get(userId) ?? []; add.set(userId, list);
        list.push({ messageId: m.id, contactKey: who.key, sentAtMs: m.sentAtMs, fromRep: m.fromRep, kind: m.kind, body: m.body, mediaId: m.mediaId, origin: ev.origin, state: ev.origin === 'history' ? 'held' : 'pending' });
      } else if (ev.kind === 'contact') {
        const key = contactKey(ev.contact)!;
        if (ev.action === 'add') { const l = newContacts.get(userId) ?? []; newContacts.set(userId, l); l.push({ key, phone: ev.contact.phone, waUserId: ev.contact.waUserId, name: ev.name }); }
        else { const l = goneContacts.get(userId) ?? []; goneContacts.set(userId, l); l.push(key); }
      } else {
        later.push({ userId, ev });
      }
    }

    for (const [userId, list] of newContacts) { await this.deps.store.upsertContacts(userId, list); await this.deps.store.patchConnection(userId, { contactsSeenAt: this.now() }); }
    for (const [userId, keys] of goneContacts) await this.deps.store.removeContacts(userId, keys);
    for (const [userId, list] of add) await this.deps.store.addMessages(userId, list);
    for (const { userId, ev } of later) {
      if (ev.kind === 'edit') await this.deps.store.editUnread(userId, ev.originalId, ev.body);
      else if (ev.kind === 'revoke') await this.deps.store.dropUnread(userId, ev.originalId);
      else if (ev.kind === 'history_declined') await this.declined(userId);
      else if (ev.kind === 'history_progress') await this.progress(userId, ev.progress);
    }
  }

  private async declined(userId: string): Promise<void> {
    await this.deps.store.releaseHeld(userId, []); // any held history goes; live messages already waiting stay
    await this.deps.store.patchConnection(userId, { historyState: 'declined', historyProgress: null, historyCounts: null });
  }

  private async progress(userId: string, progress: number | null): Promise<void> {
    const c = await this.deps.store.getConnection(userId);
    if (!c || c.historyState !== 'waiting') return;
    await this.deps.store.patchConnection(userId, { historyLastChunkAt: this.now(), ...(progress !== null ? { historyProgress: Math.max(c.historyProgress ?? 0, progress) } : {}) });
    if (progress === 100) await this.countHistory(userId);
  }

  /** The history has arrived: count what there is to read for each followed client, and wait for the rep. */
  private async countHistory(userId: string): Promise<void> {
    const held = await this.deps.store.listUnread(userId, 'held');
    const contacts = (await this.deps.store.listContacts(userId)).filter((c) => c.followed);
    const counts: Record<string, number> = {};
    for (const c of contacts) {
      const rows = held.filter((m) => m.contactKey === c.key);
      if (rows.length === 0) continue;
      const fresh = await this.prepare(userId, c, rows, new Map());
      const n = messagesToRead(fresh);
      if (n > 0) counts[c.key] = n;
    }
    if (Object.keys(counts).length === 0) { await this.deps.store.releaseHeld(userId, []); await this.deps.store.patchConnection(userId, { historyState: 'done', historyCounts: null, historyProgress: null }); return; }
    await this.deps.store.patchConnection(userId, { historyState: 'ready', historyCounts: counts, historyProgress: 100 });
  }

  // ------------------------------------------------------------------ the reader
  /** Screened, de-duplicated against what the client's notes already hold (an export of the same chat included), and
   *  inside the per-chat limit. */
  private async prepare(userId: string, contact: WaContact, rows: WaFeedMessage[], texts: Map<string, string>): Promise<FeedImportedMessage[]> {
    const client = contact.clientId ? await this.deps.clients.findByIdForUser(userId, contact.clientId) : null;
    if (!client) return [];
    const who = { clientName: client.name, repName: (await this.deps.repNameFor(userId)) ?? 'Me', timeZone: await this.deps.timezoneFor(userId) };
    const prior = (await this.deps.notes.listByClient(userId, client.id)).flatMap((n) => n.messages ?? []);
    const fresh = withoutAlreadyHeld(prior, toImported(rows, who, texts));
    return newestWithin(fresh, this.deps.longChatLimit).kept;
  }

  /** Every connected rep: settle a history that stopped arriving, then read the conversations that have gone quiet. */
  async tick(): Promise<void> {
    for (const c of await this.deps.store.liveConnections()) {
      const userId = c.userId;
      try {
        if (c.historyState === 'waiting' && this.now() - (c.historyLastChunkAt ?? c.historyRequestedAt ?? this.now()) > HISTORY_SETTLE_MS) await this.countHistory(userId);
        await this.readFor(userId, this.deps.settings.quietMs, this.deps.settings.maxWaitMs);
      } catch {
        console.warn('[wa-connect] reading failed for one account');
      }
    }
  }

  private async readFor(userId: string, quietMs: number, maxWaitMs: number): Promise<void> {
    const claimed = await this.deps.store.claimQuiet(userId, this.now(), quietMs, maxWaitMs, CLAIM_STALE_MS);
    if (claimed.length === 0) return;
    const contacts = await this.deps.store.listContacts(userId);
    const conn = await this.live(userId);
    const byContact = new Map<string, WaFeedMessage[]>();
    for (const m of claimed) { const l = byContact.get(m.contactKey); if (l) l.push(m); else byContact.set(m.contactKey, [m]); }
    for (const [key, rows] of byContact) {
      const ids = rows.map((r) => r.messageId);
      try {
        const contact = contacts.find((c) => c.key === key);
        if (!contact?.followed) { await this.deps.store.forgetUnread(userId, key); continue; }
        const texts = conn ? await this.voiceTexts(userId, conn, rows) : new Map<string, string>();
        const fresh = await this.prepare(userId, contact, rows, texts);
        if (fresh.length === 0 || !contact.clientId) { await this.deps.store.markRead(userId, ids, null); continue; } // nothing new: an export already brought it
        const note = await this.deps.notes.create(userId, { clientId: contact.clientId, source: 'whatsapp_export', rawText: renderThread(fresh), audioKey: null, status: 'pending_extraction', messages: fresh });
        await this.deps.store.markRead(userId, ids, note.id);
        await this.deps.clients.touch(userId, contact.clientId);
      } catch (err) {
        await this.deps.store.unclaim(userId, ids);
        throw err;
      }
    }
    const c = await this.deps.store.getConnection(userId);
    if (c?.historyState === 'reading') await this.deps.store.patchConnection(userId, { historyState: 'done' });
  }

  /** A live voice note is downloaded, transcribed and dropped: the audio is never stored. */
  private async voiceTexts(userId: string, conn: WaConnection, rows: WaFeedMessage[]): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    const voice = rows.filter((r) => r.kind === 'voice' && r.mediaId);
    if (voice.length === 0) return out;
    const access = this.deps.box.open(userId, conn.tokenEnc!);
    for (const v of voice) {
      try {
        const { url } = await this.deps.graph.mediaUrl(access, v.mediaId!);
        const text = await this.deps.transcribe(userId, await this.deps.graph.download(access, url, MAX_VOICE_BYTES));
        if (text?.trim()) out.set(v.messageId, text.trim());
      } catch { /* expired or too large: the thread shows that a voice note was there */ }
    }
    return out;
  }
}
