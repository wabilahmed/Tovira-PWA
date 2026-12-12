import type { NewFeedMessage, WaConnectStore, WaConnection, WaContact, WaFeedMessage } from '../../ports/wa-connect.js';

/** [P100] In-memory Connect WhatsApp store (tests and local runs). Same rules as the Postgres one. */
export class InMemoryWaConnectStore implements WaConnectStore {
  private readonly windows = new Map<string, { userId: string; expiresAt: number; used: boolean }>();
  private readonly connections = new Map<string, WaConnection>();
  private readonly contacts = new Map<string, Map<string, WaContact>>();
  private readonly messages = new Map<string, Map<string, WaFeedMessage & { claimedAt: number | null }>>();
  private readonly unsaved = new Map<string, Set<string>>();
  private readonly blocked = new Map<string, Set<string>>();
  private readonly hidden = new Map<string, Set<string>>();
  constructor(private readonly now: () => number = () => Date.now()) {}

  private cs(u: string): Map<string, WaContact> { let m = this.contacts.get(u); if (!m) { m = new Map(); this.contacts.set(u, m); } return m; }
  private ms(u: string): Map<string, WaFeedMessage & { claimedAt: number | null }> { let m = this.messages.get(u); if (!m) { m = new Map(); this.messages.set(u, m); } return m; }

  async putWindow(tokenHash: string, userId: string, expiresAt: number): Promise<void> { this.windows.set(tokenHash, { userId, expiresAt, used: false }); }
  async peekWindow(tokenHash: string, nowMs: number): Promise<string | null> {
    const w = this.windows.get(tokenHash);
    return w && !w.used && w.expiresAt > nowMs ? w.userId : null;
  }
  async takeWindow(tokenHash: string, nowMs: number): Promise<string | null> {
    const w = this.windows.get(tokenHash);
    if (!w || w.used || w.expiresAt <= nowMs) return null;
    w.used = true;
    return w.userId;
  }

  async getConnection(userId: string): Promise<WaConnection | null> { const c = this.connections.get(userId); return c ? { ...c } : null; }
  async byPhoneNumberId(id: string): Promise<WaConnection | null> { for (const c of this.connections.values()) if (c.phoneNumberId === id) return { ...c }; return null; }
  async byWabaId(id: string): Promise<WaConnection | null> { for (const c of this.connections.values()) if (c.wabaId === id) return { ...c }; return null; }
  async saveConnection(c: WaConnection): Promise<boolean> {
    for (const other of [...this.connections.values()]) {
      if (other.phoneNumberId !== c.phoneNumberId || other.userId === c.userId) continue;
      if (other.status === 'connected') return false;
      this.connections.delete(other.userId); // a disconnected row releases its number
    }
    this.connections.set(c.userId, { ...c });
    return true;
  }
  async patchConnection(userId: string, patch: Partial<Omit<WaConnection, 'userId'>>): Promise<void> {
    const c = this.connections.get(userId); if (c) Object.assign(c, patch);
  }
  async liveConnections(): Promise<WaConnection[]> { return [...this.connections.values()].filter((c) => c.status === 'connected').map((c) => ({ ...c })); }

  async upsertContacts(userId: string, contacts: Array<{ key: string; phone: string | null; waUserId: string | null; name: string }>): Promise<void> {
    const m = this.cs(userId);
    for (const c of contacts) {
      const had = m.get(c.key);
      m.set(c.key, had ? { ...had, name: c.name, phone: c.phone ?? had.phone, waUserId: c.waUserId ?? had.waUserId } : { userId, ...c, followed: false, clientId: null, createdClient: false, followedAt: null });
    }
  }
  async removeContacts(userId: string, keys: string[]): Promise<void> { const m = this.cs(userId); for (const k of keys) if (!m.get(k)?.followed) m.delete(k); }
  async listContacts(userId: string): Promise<WaContact[]> { return [...this.cs(userId).values()].map((c) => ({ ...c })).sort((a, b) => a.name.localeCompare(b.name)); }
  async setFollowed(userId: string, key: string, f: { followed: boolean; clientId: string | null; createdClient: boolean; followedAt: number | null }): Promise<void> {
    const c = this.cs(userId).get(key); if (c) Object.assign(c, f);
  }

  async addMessages(userId: string, messages: NewFeedMessage[]): Promise<number> {
    const m = this.ms(userId); let n = 0;
    for (const x of messages) { if (m.has(x.messageId)) continue; m.set(x.messageId, { ...x, userId, noteId: null, receivedAtMs: this.now(), claimedAt: null }); n += 1; }
    return n;
  }
  async editUnread(userId: string, messageId: string, body: string): Promise<void> { const x = this.ms(userId).get(messageId); if (x && x.state !== 'read') x.body = body; }
  async dropUnread(userId: string, messageId: string): Promise<void> { const m = this.ms(userId); if (m.get(messageId) && m.get(messageId)!.state !== 'read') m.delete(messageId); }
  async listUnread(userId: string, state: 'held' | 'pending'): Promise<WaFeedMessage[]> { return [...this.ms(userId).values()].filter((x) => x.state === state).map((x) => ({ ...x })); }
  async releaseHeld(userId: string, keep: string[]): Promise<void> {
    const m = this.ms(userId); const k = new Set(keep);
    for (const [id, x] of m) { if (x.state !== 'held') continue; if (k.has(x.contactKey)) x.state = 'pending'; else m.delete(id); }
  }
  async claimQuiet(userId: string, nowMs: number, quietMs: number, maxWaitMs: number, staleMs: number, onlyKeys?: string[]): Promise<WaFeedMessage[]> {
    const all = [...this.ms(userId).values()];
    for (const x of all) if (x.state === 'reading' && (x.claimedAt ?? 0) <= nowMs - staleMs) { x.state = 'pending'; x.claimedAt = null; }
    const by = new Map<string, Array<WaFeedMessage & { claimedAt: number | null }>>();
    for (const x of all) if (x.state === 'pending' && (!onlyKeys || onlyKeys.includes(x.contactKey))) { const l = by.get(x.contactKey); if (l) l.push(x); else by.set(x.contactKey, [x]); }
    const out: WaFeedMessage[] = [];
    for (const list of by.values()) {
      const newest = Math.max(...list.map((x) => x.receivedAtMs)); const oldest = Math.min(...list.map((x) => x.receivedAtMs));
      if (newest > nowMs - quietMs && oldest > nowMs - maxWaitMs) continue;
      for (const x of list) { x.state = 'reading'; x.claimedAt = nowMs; out.push({ ...x }); }
    }
    return out;
  }
  async markRead(userId: string, messageIds: string[], noteId: string | null): Promise<void> {
    const m = this.ms(userId);
    for (const id of messageIds) { const x = m.get(id); if (x) Object.assign(x, { state: 'read', body: null, mediaId: null, noteId, claimedAt: null }); }
  }
  async unclaim(userId: string, messageIds: string[]): Promise<void> {
    const m = this.ms(userId);
    for (const id of messageIds) { const x = m.get(id); if (x && x.state === 'reading') { x.state = 'pending'; x.claimedAt = null; } }
  }
  async noteIds(userId: string, contactKey?: string): Promise<string[]> {
    return [...new Set([...this.ms(userId).values()].filter((x) => x.noteId && (!contactKey || x.contactKey === contactKey)).map((x) => x.noteId!))];
  }
  async forgetMessages(userId: string, contactKey?: string): Promise<void> {
    const m = this.ms(userId); for (const [id, x] of m) if (!contactKey || x.contactKey === contactKey) m.delete(id);
  }
  async forgetUnread(userId: string, contactKey?: string): Promise<void> {
    const m = this.ms(userId); for (const [id, x] of m) if (x.state !== 'read' && (!contactKey || x.contactKey === contactKey)) m.delete(id);
  }
  async forgetContacts(userId: string): Promise<void> { this.contacts.delete(userId); }

  async addUnsaved(userId: string, phones: string[], cap: number): Promise<void> {
    let s = this.unsaved.get(userId); if (!s) { s = new Set(); this.unsaved.set(userId, s); }
    const h = this.hidden.get(userId);
    for (const p of [...new Set(phones)].filter((x) => !s!.has(x) && !h?.has(x)).sort().slice(0, Math.max(cap - s.size, 0))) s.add(p);
  }
  async listUnsaved(userId: string): Promise<string[]> { return [...(this.unsaved.get(userId) ?? [])].sort(); }
  async hideUnsaved(userId: string, phone: string): Promise<boolean> {
    if (!this.unsaved.get(userId)?.delete(phone)) return false;
    let h = this.hidden.get(userId); if (!h) { h = new Set(); this.hidden.set(userId, h); }
    h.add(phone);
    return true;
  }
  async removeUnsaved(userId: string, phones?: string[]): Promise<void> {
    if (!phones) { this.unsaved.delete(userId); this.hidden.delete(userId); return; }
    const s = this.unsaved.get(userId); const h = this.hidden.get(userId);
    for (const p of phones) { s?.delete(p); h?.delete(p); }
  }
  async addBlocked(userId: string, fingerprints: string[]): Promise<void> {
    let s = this.blocked.get(userId); if (!s) { s = new Set(); this.blocked.set(userId, s); }
    for (const f of fingerprints) s.add(f);
  }
  async listBlocked(userId: string): Promise<string[]> { return [...(this.blocked.get(userId) ?? [])].sort(); }

  /** Tests: the two number lists, exactly as held. */
  kept(userId: string): { unsaved: string[]; blocked: string[]; hidden: string[] } { return { unsaved: [...(this.unsaved.get(userId) ?? [])].sort(), blocked: [...(this.blocked.get(userId) ?? [])].sort(), hidden: [...(this.hidden.get(userId) ?? [])].sort() }; }
  /** Tests: everything held for a rep, bodies included. */
  dump(userId: string): WaFeedMessage[] { return [...this.ms(userId).values()].map((x) => ({ ...x })); }
  purgeUser(userId: string): void { this.connections.delete(userId); this.contacts.delete(userId); this.messages.delete(userId); this.unsaved.delete(userId); this.hidden.delete(userId); this.blocked.delete(userId); for (const [k, w] of this.windows) if (w.userId === userId) this.windows.delete(k); }
}
