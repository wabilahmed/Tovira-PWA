/**
 * Connect WhatsApp: the rep connects their WhatsApp Business app once through Meta's official sign-up, and Tovira then
 * receives the chats of the clients the rep picks. Tovira only receives; it never sends. Every route answers 404 while
 * the feature is switched off for the account, and then nothing about it is shown anywhere.
 */
export type ConnectState = 'not_connected' | 'connected' | 'disconnected';
export type HistoryState = 'none' | 'waiting' | 'ready' | 'reading' | 'done' | 'declined' | 'unavailable';
export interface ConnectHistory {
  state: HistoryState;
  /** 0..100 while waiting */
  progress: number | null;
  clients?: number; messages?: number; left?: number; enough?: boolean;
  line?: string;
  perClient?: Array<{ key: string; name: string; messages: number }>;
}
/**
 * Meta lets Tovira ask for a rep's chat history once, within 24 hours of connecting (owner, Prompt 94 follow-up).
 * 'open' = connected, nobody picked yet, still inside the 24 hours. 'closed' = the 24 hours passed with nobody picked.
 * 'used' = the history was asked for, or WhatsApp is not connected. `msLeft` counts from the moment of the answer.
 */
export interface ConnectWindow { state: 'open' | 'closed' | 'used'; closesAt: number | null; msLeft: number | null }
export const WINDOW_USED: ConnectWindow = { state: 'used', closesAt: null, msLeft: null };
/** A status with no window reads as 'used'. */
export const windowOf = (s: Pick<ConnectStatus, 'window'> | null | undefined): ConnectWindow => s?.window ?? WINDOW_USED;
export interface ConnectStatus {
  state: ConnectState;
  /** the connected WhatsApp number, display form */
  number: string | null;
  /** 'whatsapp' = the rep disconnected inside their WhatsApp Business app */
  disconnectedBy?: 'you' | 'whatsapp';
  /** the contact list has arrived from WhatsApp (can take a minute after connecting) */
  contactsReady: boolean;
  following: number;
  history: ConnectHistory;
  /** absent = 'used' (see windowOf) */
  window?: ConnectWindow;
  /** after a delete: the clients that existed only because of the connection, and were removed with it */
  removedClients?: string[];
}
export interface ClientRef { id: string; name: string }
export interface ConnectContact {
  key: string; name: string; number: string | null; followed: boolean;
  /** an existing client with the SAME PHONE NUMBER: following adds the chat to that client, with no question */
  joins?: ClientRef;
  /** existing clients with the same NAME and a different or missing number: the rep is asked, never merged by name */
  ask?: ClientRef[];
}
/** `notFollowedYet`: numbers that messaged the rep, are not saved contacts and are not followed. Only the number is held. */
export interface ContactList { contacts: ConnectContact[]; notFollowedYet: string[] }
export interface FollowExtra {
  /** contact key to client id: the rep answered "Yes, same person". A key left out makes a new client. */
  same?: Record<string, string>;
  /** unsaved numbers to follow, each with the name the rep typed */
  numbers?: Array<{ number: string; name: string }>;
}
export type FollowResult = (ConnectStatus & { fromToday: boolean }) | { cannotFollow: string } | null;
export type StartConnect = { ok: true; url: string; expiresInMinutes: number } | { ok: false; reason: 'already_connected' | 'failed' };
export type ConfirmHistory = { ok: true; status: ConnectStatus } | { ok: false; reason: 'out_of_messages'; message: string } | { ok: false; reason: 'failed' };

export interface ConnectApi {
  /** null = the feature does not exist for this account (or the server did not answer): show nothing. */
  status(): Promise<ConnectStatus | null>;
  /** Only ever called once the rep has ticked "I understand": it tells the server so. */
  start(): Promise<StartConnect>;
  /** null = the list did not load */
  contacts(): Promise<ContactList | null>;
  /** `fromToday`: these clients start from today (the history is already done, or can no longer be fetched).
   *  `cannotFollow`: the server's own line for a name it could not follow. null = it failed. */
  follow(keys: string[], extra?: FollowExtra): Promise<FollowResult>;
  /** keep=false deletes what Tovira holds from this connection for that client */
  unfollow(key: string, keep: boolean): Promise<ConnectStatus | null>;
  history(keys: string[]): Promise<ConfirmHistory>;
  /** keep=false deletes everything that came through the connection */
  disconnect(keep: boolean): Promise<ConnectStatus | null>;
  /** Read on demand: hand this client's waiting WhatsApp messages to the reader. `waiting` stay unread because the rep
   *  has no messages left. Never fails: anything but a real answer is { read: 0, waiting: 0 }. */
  read(clientId: string): Promise<{ read: number; waiting: number }>;
  /** "Not followed yet": hide a number for good (it stays hidden even if it messages again). false = it did not happen. */
  hide(number: string): Promise<boolean>;
}

const STATES: readonly string[] = ['not_connected', 'connected', 'disconnected'];
const HISTORY: readonly string[] = ['none', 'waiting', 'ready', 'reading', 'done', 'declined', 'unavailable'];

/** Only a real status turns the feature on; anything else reads as switched off. */
function statusOf(b: unknown): ConnectStatus | null {
  const o = b as Partial<ConnectStatus> | null;
  if (!o || typeof o !== 'object' || typeof o.state !== 'string' || !STATES.includes(o.state)) return null;
  const h = (o.history ?? {}) as Partial<ConnectHistory>;
  const history: ConnectHistory = { state: typeof h.state === 'string' && HISTORY.includes(h.state) ? h.state : 'none', progress: typeof h.progress === 'number' ? h.progress : null };
  if (typeof h.clients === 'number') history.clients = h.clients;
  if (typeof h.messages === 'number') history.messages = h.messages;
  if (typeof h.left === 'number') history.left = h.left;
  if (typeof h.enough === 'boolean') history.enough = h.enough;
  if (typeof h.line === 'string') history.line = h.line;
  if (Array.isArray(h.perClient)) history.perClient = h.perClient.filter((c) => c && typeof c.key === 'string').map((c) => ({ key: c.key, name: String(c.name ?? ''), messages: Number(c.messages) || 0 }));
  const out: ConnectStatus = {
    state: o.state,
    number: typeof o.number === 'string' && o.number ? o.number : null,
    contactsReady: o.contactsReady === true,
    following: typeof o.following === 'number' ? o.following : 0,
    history,
  };
  if (o.disconnectedBy === 'you' || o.disconnectedBy === 'whatsapp') out.disconnectedBy = o.disconnectedBy;
  const w = o.window as Partial<ConnectWindow> | undefined;
  if (w && typeof w === 'object' && (w.state === 'open' || w.state === 'closed' || w.state === 'used'))
    out.window = { state: w.state, closesAt: typeof w.closesAt === 'number' ? w.closesAt : null, msLeft: typeof w.msLeft === 'number' ? w.msLeft : null };
  if (Array.isArray(o.removedClients)) out.removedClients = o.removedClients.filter((x): x is string => typeof x === 'string');
  return out;
}

export class ConnectClient implements ConnectApi {
  constructor(private readonly baseUrl = '') {}
  private async send(path: string, method: 'POST' | 'DELETE', body?: unknown): Promise<{ status: number; body: unknown } | null> {
    try {
      const res = await fetch(`${this.baseUrl}${path}`, { method, credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) });
      return { status: res.status, body: await res.json().catch(() => null) };
    } catch { return null; }
  }
  async status(): Promise<ConnectStatus | null> {
    try {
      const res = await fetch(`${this.baseUrl}/whatsapp/connect`, { credentials: 'include' });
      return res.status === 200 ? statusOf(await res.json()) : null;
    } catch { return null; }
  }
  async start(): Promise<StartConnect> {
    const r = await this.send('/whatsapp/connect/start', 'POST', { understood: true });
    const b = r?.body as { url?: unknown; expiresInMinutes?: unknown } | null;
    if (r?.status === 200 && b && typeof b.url === 'string' && /^https?:\/\//.test(b.url)) return { ok: true, url: b.url, expiresInMinutes: typeof b.expiresInMinutes === 'number' ? b.expiresInMinutes : 30 };
    return { ok: false, reason: r?.status === 409 ? 'already_connected' : 'failed' };
  }
  async contacts(): Promise<ContactList | null> {
    try {
      const res = await fetch(`${this.baseUrl}/whatsapp/connect/contacts`, { credentials: 'include' });
      if (res.status !== 200) return null;
      const b = (await res.json()) as { contacts?: ConnectContact[]; notFollowedYet?: unknown };
      if (!Array.isArray(b.contacts)) return null;
      const contacts = b.contacts.filter((c) => c && typeof c.key === 'string').map((c) => {
        const out: ConnectContact = { key: c.key, name: String(c.name ?? ''), number: typeof c.number === 'string' && c.number ? c.number : null, followed: c.followed === true };
        if (isRef(c.joins)) out.joins = { id: c.joins.id, name: c.joins.name };
        const ask = Array.isArray(c.ask) ? c.ask.filter(isRef).map((x) => ({ id: x.id, name: x.name })) : [];
        if (ask.length > 0) out.ask = ask;
        return out;
      });
      return { contacts, notFollowedYet: Array.isArray(b.notFollowedYet) ? b.notFollowedYet.filter((n): n is string => typeof n === 'string' && n.length > 0) : [] };
    } catch { return null; }
  }
  async follow(keys: string[], extra: FollowExtra = {}): Promise<FollowResult> {
    const body: { keys: string[] } & FollowExtra = { keys };
    if (extra.same && Object.keys(extra.same).length > 0) body.same = extra.same;
    if (extra.numbers && extra.numbers.length > 0) body.numbers = extra.numbers;
    const r = await this.send('/whatsapp/connect/follow', 'POST', body);
    const s = r?.status === 200 ? statusOf(r.body) : null;
    if (s) return { ...s, fromToday: (r!.body as { fromToday?: unknown }).fromToday === true };
    const b = r?.body as { error?: unknown; message?: unknown } | null;
    if (r?.status === 409 && b?.error === 'cannot_follow') return { cannotFollow: typeof b.message === 'string' && b.message ? b.message : CANNOT_FOLLOW };
    return null;
  }
  async unfollow(key: string, keep: boolean): Promise<ConnectStatus | null> {
    const r = await this.send('/whatsapp/connect/unfollow', 'POST', { key, keep });
    return r?.status === 200 ? statusOf(r.body) : null;
  }
  async history(keys: string[]): Promise<ConfirmHistory> {
    const r = await this.send('/whatsapp/connect/history', 'POST', { keys });
    const s = r?.status === 200 ? statusOf(r.body) : null;
    if (s) return { ok: true, status: s };
    const b = r?.body as { error?: unknown; message?: unknown } | null;
    if (r?.status === 402) return { ok: false, reason: 'out_of_messages', message: typeof b?.message === 'string' && b.message ? b.message : NOT_ENOUGH };
    return { ok: false, reason: 'failed' };
  }
  async disconnect(keep: boolean): Promise<ConnectStatus | null> {
    const r = await this.send('/whatsapp/connect', 'DELETE', { keep });
    return r?.status === 200 ? statusOf(r.body) : null;
  }
  async read(clientId: string): Promise<{ read: number; waiting: number }> {
    const r = await this.send('/whatsapp/connect/read', 'POST', { clientId });
    const b = r?.status === 200 ? (r.body as { read?: unknown; waiting?: unknown } | null) : null;
    const n = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);
    return { read: n(b?.read), waiting: n(b?.waiting) };
  }
  async hide(number: string): Promise<boolean> {
    const r = await this.send('/whatsapp/connect/hide', 'POST', { number });
    return r?.status === 200 && (r.body as { ok?: unknown } | null)?.ok === true;
  }
}
const isRef = (x: unknown): x is ClientRef => !!x && typeof x === 'object' && typeof (x as ClientRef).id === 'string' && typeof (x as ClientRef).name === 'string';

/** When the server refuses for messages and sends no line of its own. */
export const NOT_ENOUGH = 'You don’t have enough messages for these chats. Choose fewer clients, or add messages.';
/** When the server could not follow a name and sends no line of its own. */
export const CANNOT_FOLLOW = 'Couldn’t follow one of those just now. Nothing changed. Check the name and try again.';
