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
}
export interface ConnectContact { key: string; name: string; number: string | null; followed: boolean }
export type StartConnect = { ok: true; url: string; expiresInMinutes: number } | { ok: false; reason: 'already_connected' | 'failed' };
export type ConfirmHistory = { ok: true; status: ConnectStatus } | { ok: false; reason: 'out_of_messages'; message: string } | { ok: false; reason: 'failed' };

export interface ConnectApi {
  /** null = the feature does not exist for this account (or the server did not answer): show nothing. */
  status(): Promise<ConnectStatus | null>;
  start(): Promise<StartConnect>;
  /** null = the list did not load */
  contacts(): Promise<ConnectContact[] | null>;
  /** `fromToday`: these clients start from today (the history is already done, or can no longer be fetched) */
  follow(keys: string[]): Promise<(ConnectStatus & { fromToday: boolean }) | null>;
  /** keep=false deletes what Tovira holds from this connection for that client */
  unfollow(key: string, keep: boolean): Promise<ConnectStatus | null>;
  history(keys: string[]): Promise<ConfirmHistory>;
  /** keep=false deletes everything that came through the connection */
  disconnect(keep: boolean): Promise<ConnectStatus | null>;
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
    const r = await this.send('/whatsapp/connect/start', 'POST');
    const b = r?.body as { url?: unknown; expiresInMinutes?: unknown } | null;
    if (r?.status === 200 && b && typeof b.url === 'string' && /^https?:\/\//.test(b.url)) return { ok: true, url: b.url, expiresInMinutes: typeof b.expiresInMinutes === 'number' ? b.expiresInMinutes : 30 };
    return { ok: false, reason: r?.status === 409 ? 'already_connected' : 'failed' };
  }
  async contacts(): Promise<ConnectContact[] | null> {
    try {
      const res = await fetch(`${this.baseUrl}/whatsapp/connect/contacts`, { credentials: 'include' });
      if (res.status !== 200) return null;
      const b = (await res.json()) as { contacts?: ConnectContact[] };
      if (!Array.isArray(b.contacts)) return null;
      return b.contacts.filter((c) => c && typeof c.key === 'string').map((c) => ({ key: c.key, name: String(c.name ?? ''), number: typeof c.number === 'string' && c.number ? c.number : null, followed: c.followed === true }));
    } catch { return null; }
  }
  async follow(keys: string[]): Promise<(ConnectStatus & { fromToday: boolean }) | null> {
    const r = await this.send('/whatsapp/connect/follow', 'POST', { keys });
    const s = r?.status === 200 ? statusOf(r.body) : null;
    return s ? { ...s, fromToday: (r!.body as { fromToday?: unknown }).fromToday === true } : null;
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
}

/** When the server refuses for messages and sends no line of its own. */
export const NOT_ENOUGH = 'You don’t have enough messages for these chats. Choose fewer clients, or add messages.';
