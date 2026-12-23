import { createHash, randomBytes } from 'node:crypto';
import type { NoteRepository } from '../../ports/note-repository.js';
import type { ClientRepository } from '../../ports/client-repository.js';
import { WaGraphError, type HistoryState, type NewFeedMessage, type WaConnectGraph, type WaConnectStore, type WaConnection, type WaContact, type WaFeedMessage } from '../../ports/wa-connect.js';
import { renderThread } from '../import/dedup.js';
import { messagesToRead } from '../import/reading-estimate.js';
import { restrictionForNames, type Restriction } from '../erasure/restriction.js';
import { matchName, normName } from '../erasure/name-match.js';
import { COPY } from './copy.js';
import { contactKey, feedEvents, type FeedEvent, type FeedTarget } from './payload.js';
import { newestWithin, toImported, withoutAlreadyHeld, type FeedImportedMessage } from './feed-messages.js';
import type { TokenBox } from './token-box.js';
import { recordChatContact } from '../import/chat-contact.js';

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
 *
 * [owner, Prompt 94 follow-up, 12 Dec]
 *  6. Never merge by name: a contact joins an existing client only when the phone number matches. Same name with a
 *     different or missing number is the rep's call ("Is this the same person?"), and the default is a new client.
 *  7. A person whose erasure is complete, or whose data is restricted, is shut out: their messages are dropped on arrival
 *     and they cannot be followed. For a completed erasure only a keyed fingerprint of the number is kept.
 *  8. A number that is not saved and not followed: the content is dropped as ever; the number alone is listed under
 *     "Not followed yet".
 *  9. "Delete" also removes a client that exists only because of the connection.
 * 10. Opening a client reads its waiting messages at once, if the rep has messages left.
 */
export const WINDOW_TTL_MS = 30 * 60 * 1000;
/** Meta: the contact list and the history can each be asked for once, within 24 hours of connecting. */
export const SYNC_DEADLINE_MS = 24 * 60 * 60 * 1000;
/** History chunks can come out of order and the last one may never say 100: after this long with no chunk, count. */
export const HISTORY_SETTLE_MS = 10 * 60 * 1000;
const CLAIM_STALE_MS = 15 * 60 * 1000;
const MAX_VOICE_BYTES = 16 * 1024 * 1024;
/** Two reminders to pick: when 12 hours and when 3 hours of Meta's 24 are left (owner, 12 Dec). Each once; a reminder
 *  whose moment passed is not sent late; none once less than an hour is left. */
export const REMIND_WHEN_LEFT_MS = [12 * 60 * 60 * 1000, 3 * 60 * 60 * 1000] as const;
const REMIND_TOO_LATE_MS = 60 * 60 * 1000;
/** "Not followed yet" holds at most this many numbers per rep. */
export const UNSAVED_CAP = 200;

const digitsOf = (v: string | null | undefined): string => (v ?? '').replace(/\D/g, '');
/** Is a client's phone (stored as the rep typed it) the same number as WhatsApp's full international digits? Equal
 *  digits, a "00" prefix, or a local form with a leading 0 whose remaining 7+ digits end the WhatsApp number. Nothing
 *  looser: a wrong merge is worse than a second client. */
export function samePhone(clientPhone: string | null | undefined, waDigits: string | null): boolean {
  const d = digitsOf(clientPhone);
  if (!d || !waDigits) return false;
  if (d === waDigits || (d.startsWith('00') && d.slice(2) === waDigits)) return true;
  const local = d.replace(/^0+/, '');
  return d.startsWith('0') && !d.startsWith('00') && local.length >= 7 && waDigits.length > local.length && waDigits.endsWith(local);
}

/** Who is shut out for a rep. `drops`: restricted now, or erased. `erased`: an erasure that is complete (exact name). */
interface Shut { drops(name: string | null | undefined): boolean; erased(name: string | null | undefined): boolean }
interface Ctx { contacts: WaContact[]; shut: Shut; blocked: Set<string> }

export interface ConnectStatus {
  state: 'not_connected' | 'connected' | 'disconnected';
  number: string | null;
  disconnectedBy?: 'you' | 'whatsapp';
  contactsReady: boolean;
  following: number;
  history: { state: HistoryState; progress: number | null; clients?: number; messages?: number; left?: number; enough?: boolean; line?: string; perClient?: Array<{ key: string; name: string; messages: number }> };
  /** Meta's 24 hours for bringing in chat history. open = nobody picked yet and time is left; closed = it ran out. */
  window: { state: 'open' | 'closed' | 'used'; closesAt: number | null; msLeft: number | null };
}
export interface PickerContact { key: string; name: string; number: string | null; followed: boolean; joins: { id: string; name: string } | null; ask: Array<{ id: string; name: string }> }
export type FollowResult = { ok: true; fromToday: boolean } | { ok: false; reason: 'not_connected' | 'nothing' | 'not_listed' | 'cannot_follow' };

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
  /** Names on the rep's erasure requests: still open (restricted), and completed (erased). */
  erasureNames?: (userId: string) => Promise<{ open: string[]; completed: string[] }>;
  /** Remove a client that has nothing of the rep's own left on it. True when it was removed. */
  deleteClientIfEmpty?: (userId: string, clientId: string) => Promise<boolean>;
  /** Tell the rep (push and email) to pick their clients while history can still be brought in. */
  remind?: (userId: string, msLeft: number) => Promise<void>;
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
    const used = { state: 'used', closesAt: null, msLeft: null } as const;
    if (!c) return { state: 'not_connected', number: null, contactsReady: false, following: 0, history: { state: 'none', progress: null }, window: used };
    const contacts = await this.deps.store.listContacts(userId);
    const followed = contacts.filter((x) => x.followed);
    if (c.status === 'disconnected') {
      return { state: 'disconnected', number: c.displayNumber, disconnectedBy: c.disconnectedBy ?? 'you', contactsReady: false, following: followed.length, history: { state: c.historyState, progress: null }, window: used };
    }
    const closesAt = c.connectedAt + SYNC_DEADLINE_MS;
    const ranOut = c.historyState === 'unavailable' || (c.historyState === 'none' && this.now() >= closesAt);
    const history: ConnectStatus['history'] = { state: ranOut ? 'unavailable' : c.historyState, progress: c.historyState === 'waiting' ? c.historyProgress : null };
    if (c.historyState === 'ready') {
      const counts = c.historyCounts ?? {};
      const perClient = followed.filter((x) => (counts[x.key] ?? 0) > 0).map((x) => ({ key: x.key, name: x.name, messages: counts[x.key]! }));
      const messages = perClient.reduce((s, x) => s + x.messages, 0);
      const left = await this.deps.messagesLeft(userId);
      Object.assign(history, { clients: perClient.length, messages, left, enough: messages <= left, line: COPY.historyLine(perClient.length, messages, left), perClient });
    }
    const window: ConnectStatus['window'] = ranOut ? { state: 'closed', closesAt: null, msLeft: null } : c.historyState === 'none' ? { state: 'open', closesAt, msLeft: closesAt - this.now() } : used;
    return { state: 'connected', number: c.displayNumber, contactsReady: c.contactsSeenAt !== null, following: followed.length, history, window };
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
      connectedAt: now, contactsRequestedAt: null, contactsSeenAt: null, historyRequestedAt: null, historyState: 'none', historyProgress: null, historyLastChunkAt: null, historyCounts: null, pickRemindedAt: null,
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
  /** Who is shut out for this rep: restricted now (the cautious name match), or erased (the exact name). */
  private async shutFor(userId: string): Promise<Shut> {
    const names = this.deps.erasureNames ? await this.deps.erasureNames(userId) : { open: [], completed: [] };
    const open = this.deps.erasureNames ? restrictionForNames(names.open) : this.deps.restriction ? await this.deps.restriction(userId) : null;
    const done = [...new Set(names.completed.map(normName).filter((n) => n.length > 0))];
    const erased = (name: string | null | undefined): boolean => done.length > 0 && matchName(name, done) === 'exact';
    return { erased, drops: (name) => erased(name) || (!!open?.active && open.restrictsWho(name)) };
  }

  /** The rep's contacts, with every erased person taken out for good: the fingerprint of the number is kept, the
   *  contact row (name and number) and anything of theirs not read yet are deleted, and they are no longer followed. */
  private async ctxFor(userId: string): Promise<Ctx> {
    const [all, shut, blockedList] = await Promise.all([this.deps.store.listContacts(userId), this.shutFor(userId), this.deps.store.listBlocked(userId)]);
    const blocked = new Set(blockedList);
    const gone = all.filter((c) => shut.erased(c.name));
    if (gone.length > 0) {
      const prints = gone.map((c) => this.deps.box.fingerprint(userId, c.key));
      await this.deps.store.addBlocked(userId, prints);
      for (const f of prints) blocked.add(f);
      for (const c of gone) {
        await this.deps.store.setFollowed(userId, c.key, { followed: false, clientId: c.clientId, createdClient: c.createdClient, followedAt: null });
        await this.deps.store.forgetUnread(userId, c.key);
      }
      await this.deps.store.removeContacts(userId, gone.map((c) => c.key));
    }
    return { contacts: all.filter((c) => !gone.includes(c)), shut, blocked };
  }

  /** The existing clients a contact could be: `joins` (the same phone number: no question) or `ask` (the same name,
   *  or several clients with that number: the rep decides, and the default is a new client). Never joined by name. */
  private match(contact: { name: string; phone: string | null }, clients: Array<{ id: string; name: string; phone: string | null }>): { joins: { id: string; name: string } | null; ask: Array<{ id: string; name: string }> } {
    const slim = (c: { id: string; name: string }): { id: string; name: string } => ({ id: c.id, name: c.name });
    const byPhone = clients.filter((c) => samePhone(c.phone, contact.phone));
    if (byPhone.length === 1) return { joins: slim(byPhone[0]!), ask: [] };
    const byName = byPhone.length > 1 ? byPhone : clients.filter((c) => normName(c.name) === normName(contact.name));
    return { joins: null, ask: byName.map(slim) };
  }

  async contacts(userId: string): Promise<{ contacts: PickerContact[]; notFollowedYet: string[] }> {
    const ctx = await this.ctxFor(userId);
    const clients = await this.deps.clients.listByUser(userId);
    const unsaved = (await this.deps.store.listUnsaved(userId)).filter((p) => !ctx.blocked.has(this.deps.box.fingerprint(userId, p)));
    return {
      contacts: ctx.contacts
        .filter((c) => !ctx.shut.drops(c.name)) // a person with an open erasure request is not offered
        .map((c) => ({ key: c.key, name: c.name, number: c.phone ? `+${c.phone}` : null, followed: c.followed, ...(c.followed ? { joins: null, ask: [] } : this.match(c, clients)) })),
      notFollowedYet: unsaved.map((p) => `+${p}`),
    };
  }

  /**
   * Follow these contacts, and these unsaved numbers under the name the rep typed. `same` is the rep's "yes, same
   * person" for a contact they were asked about. The first pick asks Meta for the history (once, inside the 24 hours).
   */
  async follow(userId: string, keys: string[], same: Record<string, string> = {}, numbers: Array<{ number: string; name: string }> = []): Promise<FollowResult> {
    const c = await this.live(userId);
    if (!c) return { ok: false, reason: 'not_connected' };
    const ctx = await this.ctxFor(userId);
    // Unsaved numbers first: all of them must be allowed before anything is written.
    const added: Array<{ key: string; phone: string; waUserId: null; name: string }> = [];
    if (numbers.length > 0) {
      const listed = new Set(await this.deps.store.listUnsaved(userId));
      for (const n of numbers) {
        const phone = digitsOf(n.number); const name = n.name.trim();
        if (ctx.blocked.has(this.deps.box.fingerprint(userId, phone)) || ctx.shut.drops(name)) return { ok: false, reason: 'cannot_follow' };
        if (!listed.has(phone)) return { ok: false, reason: 'not_listed' };
        added.push({ key: phone, phone, waUserId: null, name });
      }
      await this.deps.store.upsertContacts(userId, added);
      await this.deps.store.removeUnsaved(userId, added.map((a) => a.phone));
    }
    const picked: Array<{ key: string; name: string; phone: string | null }> = [
      ...ctx.contacts.filter((x) => keys.includes(x.key) && !x.followed && !ctx.shut.drops(x.name) && !added.some((a) => a.key === x.key)),
      ...added,
    ];
    if (picked.length === 0) return { ok: false, reason: 'nothing' };
    const existing = await this.deps.clients.listByUser(userId);
    const now = this.now();
    for (const p of picked) {
      const m = this.match(p, existing);
      const joined = m.joins ?? m.ask.find((a) => a.id === same[p.key]) ?? null;
      const client = joined ?? (await this.deps.clients.create(userId, p.name, p.phone ? `+${p.phone}` : null));
      await this.deps.store.setFollowed(userId, p.key, { followed: true, clientId: client.id, createdClient: !joined, followedAt: now });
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

  /** Hide a number under "Not followed yet". It stays hidden when it writes again. */
  async hide(userId: string, number: string): Promise<boolean> {
    if (!(await this.live(userId))) return false;
    return this.deps.store.hideUnsaved(userId, digitsOf(number));
  }

  /** Stop following one contact: the feed for that chat stops at once. `keep` false deletes what came through it. */
  async unfollow(userId: string, key: string, keep: boolean): Promise<{ removedClients: string[] } | null> {
    const contact = (await this.deps.store.listContacts(userId)).find((x) => x.key === key);
    if (!contact) return null;
    await this.deps.store.setFollowed(userId, key, { followed: false, clientId: contact.clientId, createdClient: contact.createdClient, followedAt: null });
    await this.deps.store.forgetUnread(userId, key); // what was not read yet is never read
    return { removedClients: keep ? [] : await this.deleteLearned(userId, key) };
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
  async disconnect(userId: string, keep: boolean): Promise<{ removedClients: string[] } | null> {
    const c = await this.deps.store.getConnection(userId);
    if (!c) return null;
    await this.shutOff(c, 'you');
    if (keep) return { removedClients: [] };
    const removedClients = await this.deleteLearned(userId);
    await this.deps.store.forgetContacts(userId);
    return { removedClients };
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
    await this.deps.store.removeUnsaved(c.userId); // the "Not followed yet" numbers go with the connection
    if (by === 'you' && c.tokenEnc) {
      try { await this.deps.graph.unsubscribe(this.deps.box.open(c.userId, c.tokenEnc), c.wabaId); } catch { /* the access is gone on our side either way */ }
    }
  }

  /** Real deletion of what came through the connection (for one contact, or all). A client that exists only because
   *  of the connection goes too; one that also holds an imported chat or the rep's own notes stays. Returns the ids of
   *  the clients removed. */
  private async deleteLearned(userId: string, key?: string): Promise<string[]> {
    for (const id of await this.deps.store.noteIds(userId, key)) await this.deps.deleteNote(userId, id);
    await this.deps.store.forgetMessages(userId, key);
    const removed: string[] = [];
    if (!this.deps.deleteClientIfEmpty) return removed;
    for (const c of await this.deps.store.listContacts(userId)) {
      if ((key && c.key !== key) || !c.createdClient || !c.clientId) continue;
      if (!(await this.deps.deleteClientIfEmpty(userId, c.clientId))) continue;
      removed.push(c.clientId);
      await this.deps.store.setFollowed(userId, c.key, { followed: c.followed, clientId: null, createdClient: false, followedAt: c.followedAt });
    }
    return removed;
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
    const conns = new Map<string, WaConnection | null>();
    const connFor = async (t: FeedTarget): Promise<WaConnection | null> => {
      const k = `${t.phoneNumberId ?? ''}|${t.wabaId ?? ''}`;
      if (!conns.has(k)) conns.set(k, (t.phoneNumberId ? await this.deps.store.byPhoneNumberId(t.phoneNumberId) : null) ?? (t.wabaId ? await this.deps.store.byWabaId(t.wabaId) : null));
      return conns.get(k)!;
    };
    const ctxs = new Map<string, Ctx>();
    const ctxOf = async (userId: string): Promise<Ctx> => {
      let x = ctxs.get(userId);
      if (!x) { x = await this.ctxFor(userId); ctxs.set(userId, x); }
      return x;
    };
    const print = (userId: string, key: string | null): string | null => (key ? this.deps.box.fingerprint(userId, key) : null);

    const add = new Map<string, NewFeedMessage[]>();
    const newContacts = new Map<string, Array<{ key: string; phone: string | null; waUserId: string | null; name: string }>>();
    const goneContacts = new Map<string, string[]>();
    const unsaved = new Map<string, Set<string>>();
    const shutOut = new Map<string, Set<string>>();
    const later: Array<{ userId: string; ev: FeedEvent }> = [];

    for (const ev of events) {
      const conn = await connFor(ev.target);
      if (!conn) continue; // not a number Tovira knows: dropped
      if (ev.kind === 'disconnected') { if (conn.status === 'connected') { await this.shutOff(conn, 'whatsapp'); conns.clear(); } continue; }
      if (conn.status !== 'connected') continue; // disconnected: everything is dropped
      const userId = conn.userId;
      if (ev.kind === 'message') {
        const ctx = await ctxOf(userId);
        const prints = [print(userId, ev.contact.phone), print(userId, ev.contact.waUserId ? `u:${ev.contact.waUserId}` : null)];
        if (prints.some((f) => f && ctx.blocked.has(f))) continue; // ERASED: dropped here. Not stored, not logged, not listed.
        const who = ctx.contacts.find((c) => (ev.contact.phone && c.phone === ev.contact.phone) || (ev.contact.waUserId && c.waUserId === ev.contact.waUserId));
        if (who && ctx.shut.drops(who.name)) continue; // RESTRICTED: dropped here, the same way.
        if (!who?.followed) {
          // NOT PICKED: dropped here. Not stored, not logged, not read. A number the rep has not saved, writing to them
          // now, is listed by its number alone so they can add it.
          if (!who && ev.origin === 'live' && !ev.message.fromRep && ev.contact.phone) { const l = unsaved.get(userId) ?? new Set(); unsaved.set(userId, l); l.add(ev.contact.phone); }
          continue;
        }
        if (ev.origin === 'history' && conn.historyState !== 'waiting') continue; // history is only kept while the rep's first pick waits for it
        const m = ev.message;
        const list = add.get(userId) ?? []; add.set(userId, list);
        list.push({ messageId: m.id, contactKey: who.key, sentAtMs: m.sentAtMs, fromRep: m.fromRep, kind: m.kind, body: m.body, mediaId: m.mediaId, origin: ev.origin, state: ev.origin === 'history' ? 'held' : 'pending' });
      } else if (ev.kind === 'contact') {
        const key = contactKey(ev.contact)!;
        const ctx = await ctxOf(userId);
        if (ev.action === 'add' && (ctx.blocked.has(print(userId, key)!) || ctx.shut.erased(ev.name))) { const l = shutOut.get(userId) ?? new Set(); shutOut.set(userId, l); l.add(print(userId, key)!); continue; } // an erased person is not taken back in
        if (ev.action === 'add') { const l = newContacts.get(userId) ?? []; newContacts.set(userId, l); l.push({ key, phone: ev.contact.phone, waUserId: ev.contact.waUserId, name: ev.name }); }
        else { const l = goneContacts.get(userId) ?? []; goneContacts.set(userId, l); l.push(key); }
      } else {
        later.push({ userId, ev });
      }
    }

    for (const [userId, prints] of shutOut) await this.deps.store.addBlocked(userId, [...prints]);
    for (const [userId, list] of newContacts) { await this.deps.store.removeUnsaved(userId, list.flatMap((c) => (c.phone ? [c.phone] : []))); }
    for (const [userId, phones] of unsaved) {
      const saved = new Set((newContacts.get(userId) ?? []).map((c) => c.phone));
      await this.deps.store.addUnsaved(userId, [...phones].filter((p) => !saved.has(p)), UNSAVED_CAP);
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
        if (c.historyState === 'none') await this.pickWindow(c);
        if (c.historyState === 'waiting' && this.now() - (c.historyLastChunkAt ?? c.historyRequestedAt ?? this.now()) > HISTORY_SETTLE_MS) await this.countHistory(userId);
        await this.readFor(userId, this.deps.settings.quietMs, this.deps.settings.maxWaitMs);
      } catch {
        console.warn('[wa-connect] reading failed for one account');
      }
    }
  }

  /** Nobody picked yet. One reminder while there is still time to act; once Meta's 24 hours are over, say so. */
  private async pickWindow(c: WaConnection): Promise<void> {
    const left = c.connectedAt + SYNC_DEADLINE_MS - this.now();
    if (left <= 0) { await this.deps.store.patchConnection(c.userId, { historyState: 'unavailable' }); return; }
    if (left < REMIND_TOO_LATE_MS || !this.deps.remind) return;
    // The reminder that is due now: the latest stage already reached. Sent once: the stamp says when the last one went.
    const due = [...REMIND_WHEN_LEFT_MS].reverse().find((stage) => left <= stage);
    if (due === undefined) return;
    const dueAt = c.connectedAt + SYNC_DEADLINE_MS - due;
    if (c.pickRemindedAt !== null && c.pickRemindedAt >= dueAt) return;
    await this.deps.store.patchConnection(c.userId, { pickRemindedAt: this.now() }); // marked first: never twice
    try { await this.deps.remind(c.userId, left); } catch { console.warn('[wa-connect] a reminder to pick could not be sent'); }
  }

  /** The rep opened this client: read what is waiting for it now, if they have the messages. Nothing is read, and
   *  everything keeps waiting, when they do not. */
  async readNow(userId: string, clientId: string): Promise<{ read: number; waiting: number }> {
    const none = { read: 0, waiting: 0 };
    if (!(await this.live(userId))) return none;
    const keys = (await this.deps.store.listContacts(userId)).filter((c) => c.followed && c.clientId === clientId).map((c) => c.key);
    if (keys.length === 0) return none;
    const waiting = (await this.deps.store.listUnread(userId, 'pending')).filter((m) => keys.includes(m.contactKey)).length;
    if (waiting === 0) return none;
    if (waiting > (await this.deps.messagesLeft(userId))) return { read: 0, waiting };
    await this.readFor(userId, 0, 0, keys);
    return { read: waiting, waiting: 0 };
  }

  private async readFor(userId: string, quietMs: number, maxWaitMs: number, onlyKeys?: string[]): Promise<void> {
    const claimed = await this.deps.store.claimQuiet(userId, this.now(), quietMs, maxWaitMs, CLAIM_STALE_MS, onlyKeys);
    if (claimed.length === 0) return;
    const { contacts, shut } = await this.ctxFor(userId);
    const conn = await this.live(userId);
    const byContact = new Map<string, WaFeedMessage[]>();
    for (const m of claimed) { const l = byContact.get(m.contactKey); if (l) l.push(m); else byContact.set(m.contactKey, [m]); }
    // [P104] read once, outside the loop: the going-quiet date each client has before these messages are stored
    const clientsById = new Map((await this.deps.clients.listByUser(userId)).map((c) => [c.id, c]));
    const timeZone = await this.deps.timezoneFor(userId);
    for (const [key, rows] of byContact) {
      const ids = rows.map((r) => r.messageId);
      try {
        const contact = contacts.find((c) => c.key === key);
        if (!contact?.followed || shut.drops(contact.name)) { await this.deps.store.forgetUnread(userId, key); continue; } // no longer followed, or shut out since it arrived
        const texts = conn ? await this.voiceTexts(userId, conn, rows) : new Map<string, string>();
        const fresh = await this.prepare(userId, contact, rows, texts);
        if (fresh.length === 0 || !contact.clientId) { await this.deps.store.markRead(userId, ids, null); continue; } // nothing new: an export already brought it
        const note = await this.deps.notes.create(userId, { clientId: contact.clientId, source: 'whatsapp_export', rawText: renderThread(fresh), audioKey: null, status: 'pending_extraction', messages: fresh });
        await this.deps.store.markRead(userId, ids, note.id);
        // [P104 · owner, 23 Dec] going quiet: the date of the client's last message, not the moment it was read
        const client = clientsById.get(contact.clientId);
        if (client) {
          const at = await recordChatContact(this.deps.clients, userId, client, fresh, this.now(), timeZone);
          clientsById.set(client.id, { ...client, lastTouchedAt: at ?? Math.max(this.now(), client.createdAt + 1) }); // two numbers can be one client
        }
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
