/**
 * [P100 · owner, Prompt 94] Ports for Connect WhatsApp: a rep's WhatsApp Business app number connected through Meta's
 * official route, RECEIVE ONLY. There is no send call, no register call and no deregister call in these ports, and
 * wa-connect.guard.test.ts keeps it that way.
 */
export type HistoryState = 'none' | 'waiting' | 'ready' | 'reading' | 'done' | 'declined' | 'unavailable';

export interface WaConnection {
  userId: string;
  wabaId: string;
  phoneNumberId: string;
  displayNumber: string | null;
  /** The business token, sealed (AES-256-GCM). Null once disconnected. */
  tokenEnc: string | null;
  status: 'connected' | 'disconnected';
  disconnectedBy: 'you' | 'whatsapp' | null;
  connectedAt: number;
  contactsRequestedAt: number | null;
  contactsSeenAt: number | null;
  historyRequestedAt: number | null;
  historyState: HistoryState;
  historyProgress: number | null;
  historyLastChunkAt: number | null;
  /** Messages to read per followed contact, counted once when the history has arrived. */
  historyCounts: Record<string, number> | null;
  /** [P100-F2] When the rep was last reminded to pick before Meta's 24 hours for history run out. Null = not reminded. */
  pickRemindedAt: number | null;
}

export interface WaContact {
  userId: string;
  /** The contact's phone digits, or "u:<user id>" for a WhatsApp user who shares no number. */
  key: string;
  phone: string | null;
  waUserId: string | null;
  name: string;
  followed: boolean;
  clientId: string | null;
  /** True when following this contact made the client (so a delete can remove an emptied one). */
  createdClient: boolean;
  followedAt: number | null;
}

export type FeedState = 'held' | 'pending' | 'reading' | 'read';
export interface WaFeedMessage {
  userId: string;
  messageId: string;
  contactKey: string;
  sentAtMs: number;
  fromRep: boolean;
  kind: 'text' | 'voice' | 'media';
  body: string | null;
  mediaId: string | null;
  origin: 'live' | 'history';
  state: FeedState;
  noteId: string | null;
  receivedAtMs: number;
}
export type NewFeedMessage = Omit<WaFeedMessage, 'userId' | 'noteId' | 'receivedAtMs'>;

export interface WaConnectStore {
  // ----- the sign-up page's one-time token -----
  putWindow(tokenHash: string, userId: string, expiresAt: number): Promise<void>;
  /** The rep a live, unused token belongs to (the page is shown); never consumes it. */
  peekWindow(tokenHash: string, nowMs: number): Promise<string | null>;
  /** Take the token once. */
  takeWindow(tokenHash: string, nowMs: number): Promise<string | null>;

  // ----- connections -----
  getConnection(userId: string): Promise<WaConnection | null>;
  byPhoneNumberId(phoneNumberId: string): Promise<WaConnection | null>;
  byWabaId(wabaId: string): Promise<WaConnection | null>;
  /** Create or replace the rep's connection. False when that number is connected to another account. */
  saveConnection(c: WaConnection): Promise<boolean>;
  patchConnection(userId: string, patch: Partial<Omit<WaConnection, 'userId'>>): Promise<void>;
  /** Every live connection (the reader's work list), in one read. */
  liveConnections(): Promise<WaConnection[]>;

  // ----- contacts -----
  upsertContacts(userId: string, contacts: Array<{ key: string; phone: string | null; waUserId: string | null; name: string }>): Promise<void>;
  /** Removed from the rep's address book: dropped unless followed. */
  removeContacts(userId: string, keys: string[]): Promise<void>;
  listContacts(userId: string): Promise<WaContact[]>;
  setFollowed(userId: string, key: string, f: { followed: boolean; clientId: string | null; createdClient: boolean; followedAt: number | null }): Promise<void>;

  // ----- messages of followed contacts -----
  /** Insert; a Meta message id already present is ignored. Returns how many were new. */
  addMessages(userId: string, messages: NewFeedMessage[]): Promise<number>;
  /** An edit or a delete that arrives before the message was read. Nothing happens once it was read. */
  editUnread(userId: string, messageId: string, body: string): Promise<void>;
  dropUnread(userId: string, messageId: string): Promise<void>;
  listUnread(userId: string, state: 'held' | 'pending'): Promise<WaFeedMessage[]>;
  /** Held history: `keep` contacts become pending, every other held message is deleted. */
  releaseHeld(userId: string, keep: string[]): Promise<void>;
  /** Atomically claim (pending → reading) every contact's pending messages when the conversation has been quiet for
   *  `quietMs` or its oldest pending message has waited `maxWaitMs`; a claim older than `staleMs` is taken again. */
  claimQuiet(userId: string, nowMs: number, quietMs: number, maxWaitMs: number, staleMs: number, onlyKeys?: string[]): Promise<WaFeedMessage[]>;
  /** Read into a note (or found to be nothing new: noteId null): the text and media id are cleared. */
  markRead(userId: string, messageIds: string[], noteId: string | null): Promise<void>;
  unclaim(userId: string, messageIds: string[]): Promise<void>;
  /** The notes this connection made (for one contact, or all). */
  noteIds(userId: string, contactKey?: string): Promise<string[]>;
  /** Delete every row (for one contact, or all). */
  forgetMessages(userId: string, contactKey?: string): Promise<void>;
  /** Delete only what was not read yet (for one contact, or all). */
  forgetUnread(userId: string, contactKey?: string): Promise<void>;
  forgetContacts(userId: string): Promise<void>;

  // ----- [P100-F5] numbers that wrote to the rep, are not saved contacts and are not followed: THE NUMBER ONLY -----
  /** Add numbers (digits). Already held (listed or hidden) = ignored; nothing is added once `cap` numbers are listed. */
  addUnsaved(userId: string, phones: string[], cap: number): Promise<void>;
  /** The listed numbers: never a hidden one. */
  listUnsaved(userId: string): Promise<string[]>;
  /** Hide a listed number: it leaves the list and stays hidden when it writes again. False when it was not listed. */
  hideUnsaved(userId: string, phone: string): Promise<boolean>;
  /** Remove these numbers, or every number when `phones` is omitted. */
  removeUnsaved(userId: string, phones?: string[]): Promise<void>;

  // ----- [P100-F4] numbers of people whose erasure is complete: a keyed fingerprint only, never the number or a name -----
  addBlocked(userId: string, fingerprints: string[]): Promise<void>;
  listBlocked(userId: string): Promise<string[]>;
}

/** The Graph API calls Connect WhatsApp makes. Read and subscribe only. */
export interface WaConnectGraph {
  /** Exchange the sign-up code for the business token. */
  exchangeCode(code: string): Promise<string>;
  /** The number's display form, and whether it is a WhatsApp Business app number. */
  numberInfo(token: string, phoneNumberId: string): Promise<{ displayNumber: string | null; onBusinessApp: boolean | null }>;
  /** Point this account's webhooks at Tovira. */
  subscribe(token: string, wabaId: string): Promise<void>;
  /** Stop this account's webhooks. (Not a deregistration: the number is untouched.) */
  unsubscribe(token: string, wabaId: string): Promise<void>;
  /** Ask the WhatsApp Business app for the contact list, or for the chat history. Each works once, within 24 hours. */
  requestSync(token: string, phoneNumberId: string, what: 'contacts' | 'history'): Promise<void>;
  mediaUrl(token: string, mediaId: string): Promise<{ url: string; fileSize: number | null }>;
  download(token: string, url: string, maxBytes: number): Promise<Uint8Array>;
}

export class WaGraphError extends Error {
  constructor(message: string, readonly code: number | null) { super(message); }
}
