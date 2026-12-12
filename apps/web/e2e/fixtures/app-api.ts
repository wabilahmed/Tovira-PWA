import type { BrowserContext } from '@playwright/test';

/**
 * [P46-6b] A stub API for layout checks of the real app in a browser, with REALISTIC lengths: long promise text, long
 * client names. (The P39 screenshot check passed the Promises screen because its stub returned no promises at all, so
 * the overflow real data caused was never on screen.) No server, no network: every /api call is answered here.
 */
const DAY = 86_400_000;
export const LONG_NAME = 'Mohammed Abdullah Al Kaabi Real Estate Holdings LLC';
const iso = (offsetDays: number): string => new Date(Date.now() + offsetDays * DAY).toISOString().slice(0, 10);

const promise = (id: string, clientId: string, clientName: string, text: string, owner: 'rep' | 'client', dueDate: string | null, dueRaw: string | null, extra: Record<string, unknown> = {}) => ({
  id, clientId, clientName, text, owner, dueDate, dueRaw, confidence: 'high', done: false, confirmed: true, createdAt: Date.now() - 3 * DAY,
  noteId: 'n1', sourceSpan: text, sourceMessageAt: '2026-10-10T10:05', receipt: { quote: text, source: 'message', at: '2026-10-10T10:05', label: '' },
  stale: false, dateStatus: null, ...extra,
});

export const PROMISES = [
  promise('p1', 'c2', LONG_NAME, 'Pay the deposit, contingent on mortgage approval from the bank, and send the signed reservation form', 'client', iso(-6), 'Sunday morning'),
  promise('p2', 'c1', 'Sara Khan', 'Send the revised proposal with the three payment options and the updated delivery schedule for the second phase', 'rep', iso(3), 'by Thursday'),
  promise('p3', 'c4', 'Omar Ali', 'Introduce him to the finance team', 'rep', null, 'after the holidays', { dateStatus: 'to_confirm' }),
  promise('p4', 'c3', 'Layla Hassan', 'Share the brochure', 'rep', null, null),
  promise('p5', 'c1', 'Sara Khan', 'Call back about the renewal', 'rep', iso(-120), null, { stale: true }),
];

const CLIENTS = [
  { id: 'c1', name: 'Sara Khan', phone: '+971503863103' },
  { id: 'c2', name: LONG_NAME, phone: null },
  { id: 'c3', name: 'Layla Hassan', phone: null },
  { id: 'c4', name: 'Omar Ali', phone: null },
].map((c) => ({ ...c, createdAt: Date.now() - 30 * DAY, leadStatus: null, outcome: 'open', outcomeSource: null, outcomeChangedAt: null }));

const ROUTES: Array<[RegExp, unknown]> = [
  [/^\/api\/me\/tour$/, { required: false, step: 0, steps: 9, version: 1 }],
  [/^\/api\/me\/ui-prefs$/, { clientSections: {} }],
  [/^\/api\/me$/, { user: { id: 'u1', email: 'test.rep@tovira.io', referralCode: 'r1', emailVerified: true, timezone: 'Asia/Dubai' } }],
  [/^\/api\/version$/, { signupEnabled: false, referralsEnabled: false }],
  [/^\/api\/onboarding/, { hasClient: true, hasNote: true, briefReachable: true, seeded: true, bookScanReady: true, nextStep: '', seeding: { primary: 'whatsapp_export', requiresPasteEntry: false, steps: { android: [], ios: [] } }, fallbacks: [] }],
  [/^\/api\/billing\/status$/, { entitled: true, status: 'trialing', trialEndsAt: Date.now() + 9 * DAY, renewsAt: null }],
  [/^\/api\/allowance\/status$/, { messagesAllowance: 10_000, messagesUsed: 3700, messagesTotal: 10_000, messagesLeft: 6300, packMessagesLeft: 0, lastTopupMessages: null, exhausted: false, resetAt: new Date(Date.now() + 9 * DAY).toISOString(), canTopUp: false, options: [], custom: null, subscription: 'trialing' }],
  [/^\/api\/clients\/row-summaries$/, { rows: {} }],
  [/^\/api\/clients$/, { clients: CLIENTS }],
  [/^\/api\/promises$/, { promises: PROMISES, done: [], staleThresholdDays: 90 }],
  [/^\/api\/confirmations$/, { promises: [promise('q1', 'c2', LONG_NAME, 'Send the ID photos of both buyers and the passport copies', 'client', null, 'next week', { confirmed: false })], meetings: [], moveSuggestions: [] }],
  [/^\/api\/inventory\/matches/, { suggestions: [], badge: 0 }],
  [/^\/api\/push\/config$/, { vapidPublicKey: '' }],
  // [P90-1 · owner, Prompt 88] A request that does not come back is now an error screen, never an empty one, so the
  // stub answers Today's reads too (they were left to the 404 before, which Today showed as "nothing today").
  [/^\/api\/today$/, { actions: [], refreshesRemaining: 1 }],
  [/^\/api\/hero\/status$/, { unlocked: false, counts: { clients: 4, notes: 5 }, needed: { clients: 1, notes: 15 }, thresholds: { clients: 5, notes: 20 }, message: 'Patterns appear once you have 20 notes. You have 5.' }],
  [/^\/api\/hero\/risk$/, { atRisk: [] }],
  [/^\/api\/notifications$/, { notifications: [] }],
  [/^\/api\/meetings$/, { meetings: [] }],
  [/^\/api\/inventory$/, { items: [] }],
];

/** Answer every /api call from the stub (404 for anything unlisted). Service workers must be blocked by the caller. */
export async function stubApi(context: BrowserContext): Promise<void> {
  await context.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    const hit = ROUTES.find(([re]) => re.test(path));
    await route.fulfill(hit ? { status: 200, contentType: 'application/json', body: JSON.stringify(hit[1]) } : { status: 404, contentType: 'application/json', body: '{}' });
  });
}

/**
 * Connect WhatsApp. The default stub above answers 404 for /api/whatsapp/connect (the feature switched off), so every
 * other spec runs without it. A spec that wants it calls stubConnect AFTER stubApi and then changes `stub` as it goes:
 * each request is answered from what `stub` holds at that moment. Names and numbers are invented.
 */
export interface ConnectStub {
  /** GET /whatsapp/connect; null answers 404 (switched off) */
  status: Record<string, unknown> | null;
  contacts: Array<{ key: string; name: string; number: string | null; followed: boolean; joins?: { id: string; name: string } | null; ask?: Array<{ id: string; name: string }> }>;
  /** numbers that messaged the rep and are not saved contacts ("Not followed yet") */
  notFollowedYet?: string[];
  /** POST read (read on demand); absent answers { read: 0, waiting: 0 } */
  read?: { read: number; waiting: number };
  /** POST start: the status to answer with (200 gives the link; 409 already connected; 500 failed) */
  start?: number;
  /** what follow, unfollow, history and disconnect answer with, and what the status then becomes */
  afterFollow?: Record<string, unknown>;
  afterUnfollow?: Record<string, unknown>;
  afterHistory?: Record<string, unknown>;
  afterDisconnect?: Record<string, unknown>;
  /** every request made, for the spec to check what was sent */
  calls: Array<{ method: string; path: string; body: unknown }>;
}
export const CONNECT_BASE = { state: 'not_connected', number: null, contactsReady: false, following: 0, history: { state: 'none', progress: null } };
export const CONNECT_CONTACTS = ['Client A', 'Client B', 'Client C', 'Buyer D', 'Buyer E', 'Supplier F', 'Supplier G', 'Client H'].map((name, i) => ({ key: `k${i + 1}`, name, number: i === 4 ? null : `+00 555 010 01${String(i + 1).padStart(2, '0')}`, followed: false }));
export const connectStub = (over: Partial<ConnectStub> = {}): ConnectStub => ({ status: { ...CONNECT_BASE }, contacts: CONNECT_CONTACTS.map((c) => ({ ...c })), calls: [], ...over });

export async function stubConnect(context: BrowserContext, stub: ConnectStub): Promise<void> {
  const json = (status: number, body: unknown) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });
  await context.route((u) => u.pathname === '/api/whatsapp/connect' || u.pathname.startsWith('/api/whatsapp/connect/'), async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace('/api/whatsapp/connect', '') || '/';
    const method = req.method();
    let body: unknown = null;
    try { body = req.postDataJSON(); } catch { /* no body */ }
    stub.calls.push({ method, path, body });
    if (stub.status === null) return route.fulfill(json(404, {}));
    const move = (next: Record<string, unknown> | undefined) => {
      if (!next) return route.fulfill(json(500, {}));
      const status = { ...next };
      delete status.fromToday;
      stub.status = status;
      return route.fulfill(json(200, next));
    };
    if (method === 'GET' && path === '/') return route.fulfill(json(200, stub.status));
    if (method === 'GET' && path === '/contacts') return route.fulfill(json(200, { contacts: stub.contacts.map((c) => ({ joins: null, ask: [], ...c })), notFollowedYet: stub.notFollowedYet ?? [] }));
    if (method === 'POST' && path === '/hide') {
      // "Not followed yet": a listed number is hidden for good; a number that is not listed answers 404
      const number = (body as { number?: unknown } | null)?.number;
      if (typeof number !== 'string' || !(stub.notFollowedYet ?? []).includes(number)) return route.fulfill(json(404, {}));
      stub.notFollowedYet = (stub.notFollowedYet ?? []).filter((n) => n !== number);
      return route.fulfill(json(200, { ok: true }));
    }
    if (method === 'POST' && path === '/read') return route.fulfill(json(200, stub.read ?? { read: 0, waiting: 0 }));
    if (method === 'POST' && path === '/start') {
      // the server refuses to open Meta's window until the rep has ticked "I understand"
      if ((body as { understood?: unknown } | null)?.understood !== true) return route.fulfill(json(400, { error: 'confirm_first' }));
      const code = stub.start ?? 200;
      return route.fulfill(json(code, code === 200 ? { url: `${new URL(req.url()).origin}/api/whatsapp/connect/signup/one-time-abc123`, expiresInMinutes: 30 } : code === 409 ? { error: 'already_connected' } : {}));
    }
    if (method === 'POST' && path === '/follow') return move(stub.afterFollow);
    if (method === 'POST' && path === '/unfollow') return move(stub.afterUnfollow);
    if (method === 'POST' && path === '/history') return move(stub.afterHistory);
    if (method === 'DELETE' && path === '/') return move(stub.afterDisconnect);
    // the one-time sign-up page itself (Meta's window, in the real thing)
    return route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>Sign-up</title><p>Sign-up page (a stand-in for the test).</p>' });
  });
}
