import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { createHmac } from 'node:crypto';
import type { Server } from 'node:http';
import { createApiServer } from '../server.js';
import { buildInMemoryDeps, type TestDeps } from './test-deps.js';
import { listenForTest } from '../test-support/listen.js';
import type { ModelClient } from '../ports/model.js';
import type { WaConnectGraph } from '../ports/wa-connect.js';
import { InMemoryWaConnectStore } from '../adapters/whatsapp/in-memory-connect-store.js';
import { buildWaConnect, type BuiltWaConnect } from '../wa-connect-wiring.js';
import { waConnectConfigFrom } from '../services/wa-connect/config.js';
import { HISTORY_SETTLE_MS, SYNC_DEADLINE_MS, WINDOW_TTL_MS } from '../services/wa-connect/connect-service.js';
import { InMemoryWhatsAppLinkStore } from '../adapters/whatsapp/in-memory-whatsapp-store.js';
import { buildWhatsApp } from '../whatsapp-wiring.js';
import { whatsappConfigFrom } from '../services/whatsapp/whatsapp-config.js';
import { messagesToRead } from '../services/import/reading-estimate.js';
import { EMERGENCY_MAX_MESSAGES } from '../services/import/long-chat.js';

/**
 * [P100 · owner, Prompt 94, 12 Dec] Connect WhatsApp (Meta's official route for WhatsApp Business app users), beside the
 * export. Every chat here is invented. The rules under test:
 *   1. Tovira only receives: no send, no register, no deregister (also wa-connect.guard.test.ts).
 *   3. No model reads a message from a chat the rep has not picked: it is dropped on arrival, stored nowhere.
 *   4. The sensitive screen runs before the model, exactly as on an import.
 *   The rep picks BEFORE history is asked for; the count is shown before anything is read; each message read counts 1;
 *   out of messages the feed waits; an export and the feed never duplicate; disconnect and delete are real.
 */
const APP_SECRET = 'connect-app-secret';
const VERIFY = 'connect-verify-token';
const PNID = '111222333444555';
const WABA = '999888777666555';
const REP_NUMBER = '15550001111';
const NADIA = '15550002222'; // followed
const TOMAS = '15550003333'; // a contact, never picked
const LENA = '15550004444';

let server: Server; let base: string; let deps: TestDeps;
let store: InMemoryWaConnectStore; let wa: BuiltWaConnect;
let now = Date.UTC(2026, 11, 1, 6, 0, 0);
let modelInputs: string[] = [];
const calls: string[] = [];
const media = new Map<string, Uint8Array>();
let syncFails: 'history' | null = null;
const reminders: Array<{ userId: string; msLeft: number }> = [];
const removedClients: string[] = [];
let onBizApp: boolean | null = true;
const graph: WaConnectGraph = {
  exchangeCode: async (code) => { calls.push('exchange'); if (code === 'bad') throw new Error('nope'); return `tok-${code}`; },
  numberInfo: async () => { calls.push('numberInfo'); return { displayNumber: '+1 555-000-1111', onBusinessApp: onBizApp }; },
  subscribe: async () => { calls.push('subscribe'); },
  unsubscribe: async () => { calls.push('unsubscribe'); },
  requestSync: async (_t, _p, what) => { if (syncFails === what) throw new Error('late'); calls.push(`sync:${what}`); },
  mediaUrl: async (_t, id) => { if (!media.has(id)) throw new Error('gone'); return { url: `https://media.example/${id}`, fileSize: null }; },
  download: async (_t, url) => media.get(url.split('/').pop()!)!,
};
const model: ModelClient = { complete: async (req) => { modelInputs.push(JSON.stringify(req)); return { text: JSON.stringify({ summary: 'x', promises: [], people: [], personal_facts: [], key_dates: [], concerns: [], next_steps: [], requirements: [], meeting: null }) }; } };

function wire(env: Record<string, string> = {}): void {
  const cfg = waConnectConfigFrom({ WA_CONNECT_ENABLED: 'true', WA_CONNECT_ALLOWED_EMAILS: '*', WA_CONNECT_APP_ID: '123456', WA_CONNECT_CONFIG_ID: '654321', WA_CONNECT_APP_SECRET: APP_SECRET, WA_CONNECT_VERIFY_TOKEN: VERIFY, WA_CONNECT_TOKEN_KEY: 'k'.repeat(40), ...env });
  store = new InMemoryWaConnectStore(() => now);
  const built = buildWaConnect(cfg, {
    store, graph, notes: deps.notes, clients: deps.clients, appBaseUrl: 'https://tovira.io',
    timezoneFor: (u) => deps.auth.timezoneFor(u), repNameFor: async () => 'Alex Rep',
    messagesLeft: async (u) => (await deps.allowanceStatus.status(u)).messagesLeft,
    longChatLimit: EMERGENCY_MAX_MESSAGES,
    transcribe: async (_u, audio) => new TextDecoder().decode(audio),
    deleteNote: async (u, id) => { await deps.noteMove!.undo(u, id); },
    restriction: (u) => deps.restriction!.forUser(u),
    erasureNames: async (u) => { const all = await deps.erasureRequests.listByUser(u); return { open: all.filter((x) => x.status === 'pending' || x.status === 'retention_asserted').flatMap((x) => x.requesterNames), completed: all.filter((x) => x.status === 'completed').flatMap((x) => x.requesterNames) }; },
    deleteClientIfEmpty: async (u, id) => { if ((await deps.notes.listByClient(u, id)).length > 0) return false; removedClients.push(id); return true; },
    remind: async (u, msLeft) => { reminders.push({ userId: u, msLeft }); },
    now: () => now,
  });
  if (built) wa = built;
  deps.waConnect = built;
}
beforeEach(async () => {
  now = Date.UTC(2026, 11, 1, 6, 0, 0); modelInputs = []; calls.length = 0; media.clear(); syncFails = null; onBizApp = true; seq = 0; reminders.length = 0; removedClients.length = 0;
  deps = buildInMemoryDeps({}, { modelClient: model });
  wire();
  server = createApiServer(deps);
  base = await listenForTest(server);
});
afterEach(async () => { await new Promise<void>((r) => server.close(() => r())); });

// ---------- helpers ----------
type Rep = { token: string; userId: string; H: Record<string, string> };
async function rep(email = 'rep@example.com'): Promise<Rep> {
  const b = (await (await fetch(`${base}/auth/signup`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: 'password123', consent: true }) })).json()) as { token: string; user: { id: string } };
  await fetch(`${base}/billing/webhook`, { method: 'POST', headers: { 'stripe-signature': 'whsec_test', 'content-type': 'application/json' }, body: JSON.stringify({ id: `evt_sub_${b.user.id}`, type: 'checkout.session.completed', userId: b.user.id }) });
  return { token: b.token, userId: b.user.id, H: { authorization: `Bearer ${b.token}`, 'content-type': 'application/json' } };
}
const api = (r: Rep, path: string, method = 'GET', body?: unknown) => fetch(`${base}${path}`, { method, headers: r.H, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
const statusOf = async (r: Rep) => (await (await api(r, '/whatsapp/connect')).json()) as { state: string; number: string | null; disconnectedBy?: string; contactsReady: boolean; following: number; history: { state: string; progress: number | null; clients?: number; messages?: number; left?: number; enough?: boolean; line?: string; perClient?: Array<{ key: string; name: string; messages: number }> } };
const sign = (raw: string, secret = APP_SECRET) => `sha256=${createHmac('sha256', secret).update(raw).digest('hex')}`;
async function hook(value: Record<string, unknown>, field: string, entryId = WABA, path = '/webhooks/whatsapp-connect'): Promise<Response> {
  const raw = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ id: entryId, changes: [{ field, value }] }] });
  const res = await fetch(`${base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-hub-signature-256': sign(raw) }, body: raw });
  await wa.service.idle();
  return res;
}
const META = { display_phone_number: REP_NUMBER, phone_number_id: PNID };
let seq = 0;
const secs = (ms: number) => String(Math.floor(ms / 1000));
const text = (from: string, body: string, at = now, id = `wamid.in.${++seq}`) => ({ from, id, timestamp: secs(at), type: 'text', text: { body } });
const inbound = (from: string, body: string, at = now, id?: string) => hook({ messaging_product: 'whatsapp', metadata: META, contacts: [{ wa_id: from }], messages: [text(from, body, at, id)] }, 'messages');
const echo = (to: string, body: string, at = now) => hook({ messaging_product: 'whatsapp', metadata: META, message_echoes: [{ from: REP_NUMBER, to, id: `wamid.out.${++seq}`, timestamp: secs(at), type: 'text', text: { body } }] }, 'smb_message_echoes');
const contactsSync = (list: Array<[string, string]>, action = 'add') => hook({ messaging_product: 'whatsapp', metadata: META, state_sync: list.map(([phone, name]) => ({ type: 'contact', contact: { full_name: name, first_name: name.split(' ')[0], phone_number: phone }, action, metadata: { timestamp: secs(now) } })) }, 'smb_app_state_sync');
const history = (threads: Array<{ who: string; messages: Array<{ from: string; body: string; at: number }> }>, progress = 100) => hook({
  messaging_product: 'whatsapp', metadata: META,
  history: [{ metadata: { phase: 0, chunk_order: 1, progress }, threads: threads.map((t) => ({ id: t.who, context: { wa_id: t.who }, messages: t.messages.map((m) => ({ from: m.from, id: `wamid.h.${++seq}`, timestamp: secs(m.at), type: 'text', text: { body: m.body }, history_context: { status: 'READ' } })) })) }],
}, 'history');
/** [owner, Prompt 94 follow-up, 12 Dec] the rep ticks "I understand" before Meta's window opens: start needs it. */
const UNDERSTOOD = { understood: true };
const ask = (i: number) => `Please send the quote for order ${i} and confirm the delivery date`;

/** Connect a rep the way the sign-up page does, then let the contact list arrive. */
async function connect(r: Rep, contacts: Array<[string, string]> = [[NADIA, 'Nadia Ferro'], [TOMAS, 'Tomas Reed'], [LENA, 'Lena Park']]): Promise<void> {
  const { url } = (await (await api(r, '/whatsapp/connect/start', 'POST', UNDERSTOOD)).json()) as { url: string };
  const t = new URL(url).searchParams.get('t')!;
  const fin = await fetch(`${base}/whatsapp/connect/finish`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ t, code: 'c1', wabaId: WABA, phoneNumberId: PNID }) });
  expect(fin.status).toBe(200);
  if (contacts.length > 0) await contactsSync(contacts);
}
const follow = (r: Rep, keys: string[]) => api(r, '/whatsapp/connect/follow', 'POST', { keys });
const quiet = async (minutes = 31) => { now += minutes * 60_000; await wa.service.tick(); };
const notesOf = async (r: Rep, name: string) => { const c = (await deps.clients.listByUser(r.userId)).find((x) => x.name === name); return c ? deps.notes.listByClient(r.userId, c.id) : []; };
const used = async (r: Rep) => (await deps.allowanceStatus.status(r.userId)).messagesUsed;
const allNotes = async (r: Rep) => (await Promise.all((await deps.clients.listByUser(r.userId)).map((c) => deps.notes.listByClient(r.userId, c.id)))).flat();
const everythingHeld = async (r: Rep) => JSON.stringify([store.dump(r.userId), await allNotes(r)]);

// =====================================================================================================================
describe('[P100-E] behind a switch: off for everyone except the test list', () => {
  it('NEGATIVE: with no keys every Connect WhatsApp path is a 404 (the feature does not exist)', async () => {
    wire({ WA_CONNECT_TOKEN_KEY: '' });
    const r = await rep();
    for (const [m, p] of [['GET', '/whatsapp/connect'], ['POST', '/whatsapp/connect/start'], ['GET', '/whatsapp/connect/contacts'], ['GET', '/webhooks/whatsapp-connect'], ['POST', '/webhooks/whatsapp-connect'], ['GET', '/whatsapp/connect/window?t=x']] as const) {
      expect((await fetch(`${base}${p}`, { method: m, headers: r.H })).status, `${m} ${p}`).toBe(404);
    }
  });

  it('NEGATIVE: a token key shorter than 32 characters builds nothing', () => {
    expect(buildWaConnect(waConnectConfigFrom({ WA_CONNECT_APP_ID: '1', WA_CONNECT_CONFIG_ID: '2', WA_CONNECT_APP_SECRET: 's', WA_CONNECT_VERIFY_TOKEN: 'v', WA_CONNECT_TOKEN_KEY: 'short' }), {} as never)).toBeUndefined();
  });

  it('switch off: Meta\'s verify check answers, a signed delivery is acknowledged and dropped, the rep routes are 404', async () => {
    wire({ WA_CONNECT_ENABLED: 'false' });
    const r = await rep();
    expect(await (await fetch(`${base}/webhooks/whatsapp-connect?hub.mode=subscribe&hub.verify_token=${VERIFY}&hub.challenge=4242`)).text()).toBe('4242');
    expect((await inbound(NADIA, ask(1))).status).toBe(200);
    expect(store.dump(r.userId)).toEqual([]);
    expect((await api(r, '/whatsapp/connect')).status).toBe(404);
    expect((await fetch(`${base}/whatsapp/connect/window?t=x`)).status).toBe(404);
  });

  it('NEGATIVE: an account that is not on the list gets the same 404; one on the list sees it', async () => {
    wire({ WA_CONNECT_ALLOWED_EMAILS: 'tester@example.com' });
    const outsider = await rep('other@example.com'); const tester = await rep('tester@example.com');
    expect((await api(outsider, '/whatsapp/connect')).status).toBe(404);
    expect((await api(outsider, '/whatsapp/connect/start', 'POST', UNDERSTOOD)).status).toBe(404);
    expect((await api(tester, '/whatsapp/connect')).status).toBe(200);
  });

  it('NEGATIVE: an empty list is nobody (fails closed)', async () => {
    wire({ WA_CONNECT_ALLOWED_EMAILS: '' });
    expect((await api(await rep(), '/whatsapp/connect')).status).toBe(404);
  });

  it('NEGATIVE: signed out is 401', async () => {
    expect((await fetch(`${base}/whatsapp/connect`)).status).toBe(401);
  });
});

describe('[P100-A5] every webhook\'s signature is verified', () => {
  it('NEGATIVE: unsigned, wrongly signed and tampered deliveries are refused and nothing is stored', async () => {
    const r = await rep(); await connect(r); await follow(r, [NADIA]);
    const raw = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ id: WABA, changes: [{ field: 'messages', value: { metadata: META, messages: [text(NADIA, ask(1))] } }] }] });
    const post = (headers: Record<string, string>, body = raw) => fetch(`${base}/webhooks/whatsapp-connect`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body });
    expect((await post({})).status).toBe(401);
    expect((await post({ 'x-hub-signature-256': sign(raw, 'another-secret') })).status).toBe(401);
    expect((await post({ 'x-hub-signature-256': sign(raw) }, raw.replace('order 1', 'order 2'))).status).toBe(401);
    await wa.service.idle();
    expect(store.dump(r.userId)).toEqual([]);
    expect((await post({ 'x-hub-signature-256': sign(raw) })).status).toBe(200);
    await wa.service.idle();
    expect(store.dump(r.userId)).toHaveLength(1);
  });

  it('NEGATIVE: a wrong verify token is refused', async () => {
    expect((await fetch(`${base}/webhooks/whatsapp-connect?hub.mode=subscribe&hub.verify_token=nope&hub.challenge=1`)).status).toBe(403);
  });
});

describe('[P100-A] the connect flow', () => {
  it('start gives a one-time page link; the page runs Meta\'s sign-up for WhatsApp Business app users and needs no session', async () => {
    const r = await rep();
    expect(await statusOf(r)).toMatchObject({ state: 'not_connected', following: 0 });
    const s = (await (await api(r, '/whatsapp/connect/start', 'POST', UNDERSTOOD)).json()) as { url: string; expiresInMinutes: number };
    expect(s.url).toMatch(/^https:\/\/tovira\.io\/api\/whatsapp\/connect\/window\?t=[\w-]{20,}$/);
    expect(s.expiresInMinutes).toBe(30);
    const page = await fetch(`${base}/whatsapp/connect/window?t=${new URL(s.url).searchParams.get('t')}`); // no Authorization header
    const html = await page.text();
    expect(page.status).toBe(200);
    expect(html).toContain('whatsapp_business_app_onboarding');
    expect(html).toContain('"654321"'); // the sign-up configuration
    expect(html).toContain('https://connect.facebook.net/en_US/sdk.js');
    expect(html).toMatch(/scan the QR code/i); // both ways to confirm are explained
    expect(html).toMatch(/a code to confirm/i);
    expect(html).not.toContain(APP_SECRET);
    expect(html).not.toMatch(/—/);
    expect(page.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
    expect(page.headers.get('cache-control')).toBe('no-store');
  });

  it('finish exchanges the code, checks the number, subscribes to its webhooks and asks for contacts; never history before a pick', async () => {
    const r = await rep(); await connect(r, []);
    expect(calls).toEqual(['exchange', 'numberInfo', 'subscribe', 'sync:contacts']);
    expect(await statusOf(r)).toMatchObject({ state: 'connected', number: '+1 555-000-1111', contactsReady: false, history: { state: 'none' } });
    await contactsSync([[NADIA, 'Nadia Ferro']]);
    expect((await statusOf(r)).contactsReady).toBe(true);
  });

  it('what Meta returns is stored encrypted, per rep', async () => {
    const r = await rep(); await connect(r);
    const c = (await store.getConnection(r.userId))!;
    expect(c.tokenEnc).toMatch(/^w1\./);
    expect(c.tokenEnc).not.toContain('tok-c1');
    expect(JSON.stringify(await statusOf(r))).not.toContain('tok-');
  });

  it('NEGATIVE: the link works once, and not after 30 minutes', async () => {
    const r = await rep();
    const t = new URL(((await (await api(r, '/whatsapp/connect/start', 'POST', UNDERSTOOD)).json()) as { url: string }).url).searchParams.get('t')!;
    const fin = () => fetch(`${base}/whatsapp/connect/finish`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ t, code: 'c1', wabaId: WABA, phoneNumberId: PNID }) });
    expect((await fin()).status).toBe(200);
    const again = await fin();
    expect(again.status).toBe(410);
    expect(((await again.json()) as { message: string }).message).toMatch(/expired/);
    const r2 = await rep('two@example.com');
    const t2 = new URL(((await (await api(r2, '/whatsapp/connect/start', 'POST', UNDERSTOOD)).json()) as { url: string }).url).searchParams.get('t')!;
    now += WINDOW_TTL_MS + 1;
    expect((await fetch(`${base}/whatsapp/connect/window?t=${t2}`)).status).toBe(410);
    expect((await fetch(`${base}/whatsapp/connect/finish`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ t: t2, code: 'c1', wabaId: WABA, phoneNumberId: '222333444555' }) })).status).toBe(410);
  });

  it('each way it can fail has its own plain answer: Meta refused, not a WhatsApp Business app number, number on another account, already connected', async () => {
    const tokenFor = async (r: Rep) => new URL(((await (await api(r, '/whatsapp/connect/start', 'POST', UNDERSTOOD)).json()) as { url: string }).url).searchParams.get('t')!;
    const fin = async (t: string, code = 'c1', phoneNumberId = PNID) => { const res = await fetch(`${base}/whatsapp/connect/finish`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ t, code, wabaId: WABA, phoneNumberId }) }); return { status: res.status, body: (await res.json()) as { error?: string; message?: string } }; };
    const a = await rep('a@example.com');
    expect(await fin(await tokenFor(a), 'bad')).toMatchObject({ status: 502, body: { error: 'meta', message: expect.stringMatching(/Nothing was changed/) } });
    expect((await statusOf(a)).state).toBe('not_connected');
    onBizApp = false;
    expect(await fin(await tokenFor(a))).toMatchObject({ status: 422, body: { error: 'not_business_app', message: expect.stringMatching(/normal WhatsApp, export/) } });
    onBizApp = true;
    expect((await fin(await tokenFor(a))).status).toBe(200);
    const b = await rep('b@example.com');
    expect(await fin(await tokenFor(b))).toMatchObject({ status: 409, body: { error: 'taken' } });
    const again = await api(a, '/whatsapp/connect/start', 'POST', UNDERSTOOD);
    expect(again.status).toBe(409);
    expect(((await again.json()) as { error: string }).error).toBe('already_connected');
    expect((await fin('not-a-token')).status).toBe(410);
    for (const m of [(await fin(await tokenFor(b), 'bad')).body.message!]) expect(m).not.toMatch(/—|AED|USD|\$/);
  });
});

describe('[P100-B] pick who Tovira follows', () => {
  it('the rep sees their contacts with nothing ticked', async () => {
    const r = await rep(); await connect(r);
    const { contacts } = (await (await api(r, '/whatsapp/connect/contacts')).json()) as { contacts: Array<{ key: string; name: string; number: string; followed: boolean }> };
    expect(contacts.map((c) => c.name)).toEqual(['Lena Park', 'Nadia Ferro', 'Tomas Reed']);
    expect(contacts.every((c) => c.followed === false)).toBe(true);
    expect((await statusOf(r)).following).toBe(0);
  });

  it('ORDER: history is asked for only AFTER the rep picks, and only once', async () => {
    const r = await rep(); await connect(r);
    expect(calls).not.toContain('sync:history');
    const f = await follow(r, [NADIA]);
    expect(((await f.json()) as { fromToday: boolean }).fromToday).toBe(false);
    expect(calls.filter((c) => c === 'sync:history')).toHaveLength(1);
    await follow(r, [LENA]);
    expect(calls.filter((c) => c === 'sync:history')).toHaveLength(1);
    expect((await statusOf(r)).history.state).toBe('waiting');
  });

  it('NEGATIVE: messages of a chat the rep has not picked are dropped on arrival: not stored, not read, before and after a pick', async () => {
    const r = await rep(); await connect(r);
    await inbound(NADIA, 'SECRET-BEFORE-PICK about the villa budget'); // nobody is followed yet
    await follow(r, [NADIA]);
    await inbound(TOMAS, 'SECRET-TOMAS wants a private discount');
    await echo(TOMAS, 'SECRET-REPLY-TO-TOMAS here is the discount');
    await inbound('15559998888', 'SECRET-STRANGER not even a contact');
    await history([{ who: TOMAS, messages: [{ from: TOMAS, body: 'SECRET-HISTORY-TOMAS old chat', at: now - 86_400_000 }] }, { who: NADIA, messages: [{ from: NADIA, body: ask(1), at: now - 86_400_000 }] }]);
    await api(r, '/whatsapp/connect/history', 'POST', { keys: [NADIA] });
    await quiet(); await deps.runSweep(3);
    const all = (await everythingHeld(r)) + modelInputs.join('');
    expect(all).not.toMatch(/SECRET-/);
    expect(all).toContain('order 1'); // the picked chat is there
    expect((await deps.clients.listByUser(r.userId)).map((c) => c.name)).toEqual(['Nadia Ferro']); // no client was made for anyone else
  });

  it('NEGATIVE: a group message is ignored entirely, even when a followed contact wrote it', async () => {
    const r = await rep(); await connect(r); await follow(r, [NADIA]);
    await hook({ metadata: META, messages: [{ ...text(NADIA, 'SECRET-GROUP hello everyone'), group_id: '120363000000000000@g.us' }] }, 'messages');
    expect(store.dump(r.userId)).toEqual([]);
  });

  it('history: only picked chats are kept; the count is shown before anything is read; the rep can choose fewer', async () => {
    const r = await rep(); await connect(r); await follow(r, [NADIA, LENA]);
    const day = now - 3 * 86_400_000;
    await history([
      { who: NADIA, messages: Array.from({ length: 6 }, (_, i) => ({ from: i % 2 ? REP_NUMBER : NADIA, body: ask(i), at: day + i * 60_000 })) },
      { who: LENA, messages: Array.from({ length: 4 }, (_, i) => ({ from: LENA, body: ask(100 + i), at: day + i * 60_000 })) },
    ], 60);
    expect((await statusOf(r)).history).toMatchObject({ state: 'waiting', progress: 60 });
    await history([{ who: NADIA, messages: [{ from: NADIA, body: ask(50), at: day + 3_600_000 }] }], 100);
    const s = await statusOf(r);
    expect(s.history).toMatchObject({ state: 'ready', clients: 2, messages: 11, left: 10_000, enough: true });
    expect(s.history.line).toBe('These 2 clients have about 11 messages. You have 10,000 left.');
    expect(s.history.perClient).toEqual([{ key: LENA, name: 'Lena Park', messages: 4 }, { key: NADIA, name: 'Nadia Ferro', messages: 7 }]);
    await wa.service.tick(); await deps.runSweep(2);
    expect(await allNotes(r)).toEqual([]); // nothing is read until the rep confirms
    expect(modelInputs).toEqual([]);
    expect((await api(r, '/whatsapp/connect/history', 'POST', { keys: [NADIA] })).status).toBe(200);
    expect(await notesOf(r, 'Nadia Ferro')).toHaveLength(1);
    expect(await notesOf(r, 'Lena Park')).toHaveLength(0);
    expect(store.dump(r.userId).some((m) => m.contactKey === LENA)).toBe(false); // the history the rep left out is deleted
    await deps.runSweep(3);
    expect(await used(r)).toBe(7);
    expect((await statusOf(r)).history.state).toBe('done');
  });

  it('NEGATIVE: a read the rep cannot cover never starts; they can choose fewer clients', async () => {
    const r = await rep(); await connect(r); await follow(r, [NADIA, LENA]);
    await deps.allowanceStatus.chargeMessages(r.userId, 'seed', 9_995); // 5 left
    await history([
      { who: NADIA, messages: Array.from({ length: 6 }, (_, i) => ({ from: NADIA, body: ask(i), at: now - 86_400_000 + i * 60_000 })) },
      { who: LENA, messages: Array.from({ length: 4 }, (_, i) => ({ from: LENA, body: ask(100 + i), at: now - 86_400_000 + i * 60_000 })) },
    ]);
    const s = await statusOf(r);
    expect(s.history).toMatchObject({ state: 'ready', messages: 10, left: 5, enough: false });
    const no = await api(r, '/whatsapp/connect/history', 'POST', { keys: [NADIA, LENA] });
    expect(no.status).toBe(402);
    const body = (await no.json()) as { error: string; message: string };
    expect(body).toEqual({ error: 'out_of_messages', message: 'That is more than you have left. Choose fewer clients, or add messages.' });
    expect(await allNotes(r)).toEqual([]);
    expect((await api(r, '/whatsapp/connect/history', 'POST', { keys: [LENA] })).status).toBe(200); // 4 fits in 5
    expect(await notesOf(r, 'Lena Park')).toHaveLength(1);
  });

  it('history that stops arriving without saying 100 is counted after a wait', async () => {
    const r = await rep(); await connect(r); await follow(r, [NADIA]);
    await history([{ who: NADIA, messages: [{ from: NADIA, body: ask(1), at: now - 86_400_000 }] }], 80);
    now += HISTORY_SETTLE_MS + 1; await wa.service.tick();
    expect((await statusOf(r)).history).toMatchObject({ state: 'ready', messages: 1 });
  });

  it('the rep declined to share history in WhatsApp: no error, the clients are followed from today', async () => {
    const r = await rep(); await connect(r); await follow(r, [NADIA]);
    await hook({ messaging_product: 'whatsapp', metadata: META, history: [{ errors: [{ code: 2593109, title: 'History sharing is turned off by the business', message: 'x' }] }] }, 'history');
    expect((await statusOf(r)).history.state).toBe('declined');
    await inbound(NADIA, ask(7)); await quiet();
    expect(await notesOf(r, 'Nadia Ferro')).toHaveLength(1);
  });

  it('a pick made more than 24 hours after connecting starts from today (Meta no longer gives history)', async () => {
    const r = await rep(); await connect(r);
    now += SYNC_DEADLINE_MS + 60_000;
    const f = (await (await follow(r, [NADIA])).json()) as { fromToday: boolean; history: { state: string } };
    expect(f.fromToday).toBe(true);
    expect(f.history.state).toBe('unavailable');
    expect(calls).not.toContain('sync:history');
  });

  it('a client added after the history is done starts from that day', async () => {
    const r = await rep(); await connect(r); await follow(r, [NADIA]);
    await history([{ who: LENA, messages: [{ from: LENA, body: 'SECRET-LENA-OLD', at: now - 86_400_000 }] }]); // not picked then: dropped
    const f = (await (await follow(r, [LENA])).json()) as { fromToday: boolean };
    expect(f.fromToday).toBe(true);
    await history([{ who: LENA, messages: [{ from: LENA, body: 'SECRET-LENA-LATE-CHUNK', at: now - 86_400_000 }] }]); // history is over: dropped
    expect(await everythingHeld(r)).not.toMatch(/SECRET-/);
    await inbound(LENA, ask(3)); await quiet();
    expect(await notesOf(r, 'Lena Park')).toHaveLength(1);
  });

  // [owner, Prompt 94 follow-up, 12 Dec] PIN MOVED. Before: a contact whose NAME was already a client joined that client.
  // The owner's rule now: never merge by name. A contact joins an existing client only when the phone number matches.
  it('NEGATIVE: a contact whose name is already a client does NOT join it by name: a new client is made', async () => {
    const r = await rep();
    const existing = await deps.clients.create(r.userId, 'Nadia Ferro');
    await connect(r); await follow(r, [NADIA, LENA]);
    const clients = await deps.clients.listByUser(r.userId);
    expect(clients.map((c) => c.name).sort()).toEqual(['Lena Park', 'Nadia Ferro', 'Nadia Ferro']);
    await inbound(NADIA, ask(1)); await quiet();
    expect(await deps.notes.listByClient(r.userId, existing.id)).toHaveLength(0);
  });

  it('removing a followed client stops its feed at once; KEEP leaves what Tovira learned', async () => {
    const r = await rep(); await connect(r); await follow(r, [NADIA]);
    await inbound(NADIA, ask(1)); await quiet(); await deps.runSweep(3);
    await inbound(NADIA, 'SECRET-UNREAD still waiting to be read');
    expect((await api(r, '/whatsapp/connect/unfollow', 'POST', { key: NADIA, keep: true })).status).toBe(200);
    await inbound(NADIA, 'SECRET-AFTER-REMOVAL');
    await quiet();
    expect(await everythingHeld(r)).not.toMatch(/SECRET-/);
    expect(await notesOf(r, 'Nadia Ferro')).toHaveLength(1);
    expect((await statusOf(r)).following).toBe(0);
  });

  it('removing a followed client with DELETE removes the notes that came through the connection, and only those', async () => {
    const r = await rep(); await connect(r); await follow(r, [NADIA]);
    const client = (await deps.clients.listByUser(r.userId))[0]!;
    await api(r, `/clients/${client.id}/notes/paste`, 'POST', { text: 'My own note about Nadia.' });
    await inbound(NADIA, ask(1)); await quiet(); await deps.runSweep(3);
    expect(await deps.notes.listByClient(r.userId, client.id)).toHaveLength(2);
    expect((await api(r, '/whatsapp/connect/unfollow', 'POST', { key: NADIA, keep: false })).status).toBe(200);
    const left = await deps.notes.listByClient(r.userId, client.id);
    expect(left.map((n) => n.source)).toEqual(['paste']);
    expect(store.dump(r.userId)).toEqual([]);
  });

  it('NEGATIVE: keep or delete is always asked: a removal without the answer is refused', async () => {
    const r = await rep(); await connect(r); await follow(r, [NADIA]);
    expect((await api(r, '/whatsapp/connect/unfollow', 'POST', { key: NADIA })).status).toBe(400);
    expect((await api(r, '/whatsapp/connect', 'DELETE', {})).status).toBe(400);
    expect((await statusOf(r)).following).toBe(1);
  });

  // Restriction registry: wa_contacts (the rep's address book) is withheld here.
  it('a person with an open erasure request is not offered in the picker', async () => {
    const r = await rep(); await connect(r);
    await deps.erasureRequests.create(r.userId, { requesterNames: ['Tomas Reed'], requestedAt: Date.now(), windowEndsAt: Date.now() + 10 * 86_400_000 });
    const { contacts } = (await (await api(r, '/whatsapp/connect/contacts')).json()) as { contacts: Array<{ name: string }> };
    expect(contacts.map((c) => c.name)).toEqual(['Lena Park', 'Nadia Ferro']);
  });
});

describe('[P100-C] messages, counting and waiting', () => {
  it('new messages are not read one at a time: a conversation is read once it has been quiet for 30 minutes', async () => {
    const r = await rep(); await connect(r); await follow(r, [NADIA]);
    await inbound(NADIA, ask(1));
    now += 10 * 60_000; await echo(NADIA, 'Yes, I will send the quote for order 1 tomorrow morning');
    now += 10 * 60_000; await inbound(NADIA, ask(2));
    await wa.service.tick();
    expect(await allNotes(r)).toEqual([]); // still talking
    now += 29 * 60_000; await wa.service.tick();
    expect(await allNotes(r)).toEqual([]);
    await deps.runSweep(2);
    expect(modelInputs).toEqual([]); // no model has seen a word yet
    now += 2 * 60_000; await wa.service.tick();
    const notes = await notesOf(r, 'Nadia Ferro');
    expect(notes).toHaveLength(1); // one note, one read, three messages
    expect(notes[0]!.source).toBe('whatsapp_export'); // the same thing an import makes
    expect(notes[0]!.messages!.map((m) => m.role)).toEqual(['client', 'rep', 'client']);
    expect(notes[0]!.messages!.map((m) => m.sender)).toEqual(['Nadia Ferro', 'Alex Rep', 'Nadia Ferro']);
    await deps.runSweep(3);
    expect(modelInputs.some((x) => x.includes('order 1') && x.includes('order 2'))).toBe(true); // read together, as one conversation
    expect(await used(r)).toBe(3); // each message read counts 1, same as an import
  });

  it('a conversation that never goes quiet is still read after 6 hours', async () => {
    const r = await rep(); await connect(r); await follow(r, [NADIA]);
    for (let i = 0; i < 37; i++) { await inbound(NADIA, ask(i)); now += 10 * 60_000; await wa.service.tick(); }
    expect((await notesOf(r, 'Nadia Ferro')).length).toBeGreaterThanOrEqual(1);
  });

  it('a repeat delivery of the same message is stored and counted once', async () => {
    const r = await rep(); await connect(r); await follow(r, [NADIA]);
    await inbound(NADIA, ask(1), now, 'wamid.same'); await inbound(NADIA, ask(1), now, 'wamid.same');
    await quiet(); await inbound(NADIA, ask(1), now, 'wamid.same'); await quiet(); await deps.runSweep(3);
    expect((await notesOf(r, 'Nadia Ferro')).flatMap((n) => n.messages ?? [])).toHaveLength(1);
    expect(await used(r)).toBe(1);
  });

  it('out of messages: the feed keeps arriving and waits ("Waiting for messages"); nothing is lost; it is read when messages are added', async () => {
    const r = await rep(); await connect(r); await follow(r, [NADIA]);
    await deps.useAllMessages(r.userId);
    const before = await used(r);
    await inbound(NADIA, ask(1)); await inbound(NADIA, ask(2)); await quiet(); await deps.runSweep(4);
    const [note] = await notesOf(r, 'Nadia Ferro');
    expect(note!.status).toBe('pending_extraction');
    expect(note!.sweepAttempts).toBe(0);
    expect(note!.messages).toHaveLength(2); // saved
    expect(modelInputs).toEqual([]); // not read
    expect(await used(r)).toBe(before);
    const items = ((await (await api(r, '/processing')).json()) as { items: Array<{ state: string; hold?: string }> }).items;
    expect(items).toEqual([expect.objectContaining({ state: 'held', hold: 'messages' })]);
    await deps.allowanceStatus.refundMessages(r.userId, `seed-all-${r.userId}`); // the rep adds messages
    await deps.runSweep(3);
    expect((await notesOf(r, 'Nadia Ferro'))[0]!.status).not.toBe('pending_extraction');
    expect(await used(r)).toBe(2);
  });

  it('the same chat by export first and then by the feed: no duplicate, not counted twice', async () => {
    const r = await rep(); await connect(r); await follow(r, [NADIA]);
    const client = (await deps.clients.listByUser(r.userId))[0]!;
    // 06:05 UTC is 10:05 on the rep's clock (their time zone), which is what an export prints.
    const at = Date.UTC(2026, 11, 1, 6, 5, 20);
    const file = [`[2026-12-01, 10:05:20] Nadia Ferro: ${ask(1)}`, `[2026-12-01, 10:06:00] Alex Rep: I will send the quote for order 1 on Thursday`].join('\n');
    const imp = await fetch(`${base}/clients/${client.id}/notes/import`, { method: 'POST', headers: { authorization: `Bearer ${r.token}`, 'content-type': 'application/octet-stream', 'X-Tovira-Consent': '1', 'X-Tovira-First-Import-Ack': '1', 'X-Tovira-Confirm-Import': '1' }, body: file });
    expect(imp.status).toBe(202);
    await deps.runSweep(3);
    expect(await used(r)).toBe(2);
    now = at + 3_600_000;
    await inbound(NADIA, ask(1), at); await echo(NADIA, 'I will send the quote for order 1 on Thursday', at + 40_000);
    await inbound(NADIA, ask(2), at + 120_000); // one genuinely new message
    await quiet(); await deps.runSweep(3);
    const messages = (await deps.notes.listByClient(r.userId, client.id)).flatMap((n) => n.messages ?? []);
    expect(messages.map((m) => m.body).filter((b) => b.includes('order 1'))).toHaveLength(2);
    expect(messages).toHaveLength(3);
    expect(await used(r)).toBe(3);
  });

  it('the same chat by the feed first and then by export: no duplicate, not counted twice', async () => {
    const r = await rep(); await connect(r); await follow(r, [NADIA]);
    const client = (await deps.clients.listByUser(r.userId))[0]!;
    const at = Date.UTC(2026, 11, 1, 6, 5, 20);
    now = at;
    await inbound(NADIA, ask(1), at); await echo(NADIA, 'I will send the quote for order 1 on Thursday', at + 40_000);
    await quiet(); await deps.runSweep(3);
    expect(await used(r)).toBe(2);
    // An Android export: the address-book name, no seconds, and one older message the feed never saw.
    const file = [`30/11/2026, 09:00 - Nadia F: ${ask(9)}`, `01/12/2026, 10:05 - Nadia F: ${ask(1)}`, `01/12/2026, 10:06 - Alex Rep: I will send the quote for order 1 on Thursday`].join('\n');
    const imp = await fetch(`${base}/clients/${client.id}/notes/import`, { method: 'POST', headers: { authorization: `Bearer ${r.token}`, 'content-type': 'application/octet-stream', 'X-Tovira-Consent': '1', 'X-Tovira-First-Import-Ack': '1', 'X-Tovira-Confirm-Import': '1', 'X-Tovira-Counterpart': 'Nadia F' }, body: file });
    expect(imp.status).toBe(202);
    expect(((await imp.json()) as { imported: number }).imported).toBe(1);
    await deps.runSweep(3);
    expect((await deps.notes.listByClient(r.userId, client.id)).flatMap((n) => n.messages ?? [])).toHaveLength(3);
    expect(await used(r)).toBe(3);
  });

  it('NEGATIVE: an import for a client with no connection messages is exactly as before (same words at another time are kept)', async () => {
    const r = await rep();
    const client = await deps.clients.create(r.userId, 'Nadia Ferro');
    const post = (file: string) => fetch(`${base}/clients/${client.id}/notes/import`, { method: 'POST', headers: { authorization: `Bearer ${r.token}`, 'content-type': 'application/octet-stream', 'X-Tovira-Consent': '1', 'X-Tovira-First-Import-Ack': '1', 'X-Tovira-Confirm-Import': '1' }, body: file });
    await post(`[2026-12-01, 10:05:00] Nadia Ferro: ${ask(1)}\n[2026-12-01, 10:06:00] Alex Rep: Noted, thank you for the order details`);
    const second = await post(`[2026-12-01, 10:05:00] Nadia Ferro: ${ask(1)}\n[2026-12-01, 10:06:00] Alex Rep: Noted, thank you for the order details\n[2026-12-01, 10:20:00] Nadia Ferro: ${ask(1)}`);
    expect(((await second.json()) as { imported: number }).imported).toBe(1);
  });

  it('the per-chat limit stays: a history longer than the limit keeps the newest messages', async () => {
    const r = await rep(); await connect(r); await follow(r, [NADIA]);
    const n = EMERGENCY_MAX_MESSAGES + 40;
    await history([{ who: NADIA, messages: Array.from({ length: n }, (_, i) => ({ from: NADIA, body: ask(i), at: now - (n - i) * 60_000 })) }]);
    expect((await statusOf(r)).history.messages).toBe(EMERGENCY_MAX_MESSAGES);
    await api(r, '/whatsapp/connect/history', 'POST', { keys: [NADIA] });
    const [note] = await notesOf(r, 'Nadia Ferro');
    expect(messagesToRead(note!.messages!)).toBe(EMERGENCY_MAX_MESSAGES);
    expect(note!.messages!.at(-1)!.body).toContain(`order ${n - 1} `);
  });

  it('a voice note counts as 1 and is transcribed; its audio is never stored', async () => {
    const r = await rep(); await connect(r); await follow(r, [NADIA]);
    media.set('MEDIA1', new TextEncoder().encode('Please call me on Sunday about the renewal contract'));
    await hook({ metadata: META, messages: [{ from: NADIA, id: 'wamid.voice', timestamp: secs(now), type: 'audio', audio: { id: 'MEDIA1', mime_type: 'audio/ogg; codecs=opus', voice: true } }] }, 'messages');
    await quiet(); await deps.runSweep(3);
    const [note] = await notesOf(r, 'Nadia Ferro');
    expect(note!.messages!.map((m) => m.body)).toEqual(['Please call me on Sunday about the renewal contract']);
    expect(note!.audioKey).toBeNull();
    expect(await used(r)).toBe(1);
    expect(store.dump(r.userId)[0]).toMatchObject({ state: 'read', body: null, mediaId: null }); // the held copy is cleared once read
  });

  it('a voice note that can no longer be fetched leaves a placeholder, never an error', async () => {
    const r = await rep(); await connect(r); await follow(r, [NADIA]);
    await hook({ metadata: META, messages: [{ from: NADIA, id: 'wamid.voice2', timestamp: secs(now), type: 'audio', audio: { id: 'GONE', voice: true } }, text(NADIA, ask(4), now + 5_000)] }, 'messages');
    await quiet();
    expect((await notesOf(r, 'Nadia Ferro'))[0]!.messages!.map((m) => m.body)).toEqual(['[media omitted]', ask(4)]);
  });

  it('an edit or a delete that arrives before the read is honoured', async () => {
    const r = await rep(); await connect(r); await follow(r, [NADIA]);
    await inbound(NADIA, 'Please send the quote for order 9 by Monday', now, 'wamid.e1');
    await inbound(NADIA, 'SECRET-DELETED wrong chat sorry', now, 'wamid.e2');
    await hook({ metadata: META, messages: [{ from: NADIA, id: 'wamid.e3', timestamp: secs(now), type: 'edit', edit: { original_message_id: 'wamid.e1', message: { type: 'text', text: { body: 'Please send the quote for order 9 by Tuesday' } } } }, { from: NADIA, id: 'wamid.e4', timestamp: secs(now), type: 'revoke', revoke: { original_message_id: 'wamid.e2' } }] }, 'messages');
    await quiet();
    expect((await notesOf(r, 'Nadia Ferro'))[0]!.messages!.map((m) => m.body)).toEqual(['Please send the quote for order 9 by Tuesday']);
    expect(await everythingHeld(r)).not.toMatch(/SECRET-/);
  });
});

describe('[P100 rule 4] the sensitive screen runs before the model, exactly as on an import', () => {
  it('a card number is blanked before the note is stored; a message the precise list flags is held from every model', async () => {
    const r = await rep(); await connect(r); await follow(r, [NADIA]);
    await inbound(NADIA, 'My card is 4111 1111 1111 1111 please charge the deposit for order 3');
    await inbound(NADIA, 'I was diagnosed with diabetes last month so I need the later slot');
    await inbound(NADIA, ask(5));
    await quiet(); await deps.runSweep(3);
    const [note] = await notesOf(r, 'Nadia Ferro');
    expect(JSON.stringify(note)).not.toContain('4111 1111 1111 1111');
    const flagged = note!.messages!.filter((m) => m.excluded);
    expect(flagged.map((m) => m.body)).toEqual([expect.stringContaining('diagnosed')]); // stored for the rep, held from every model
    expect(modelInputs.join('')).not.toContain('diagnosed');
    expect(modelInputs.join('')).not.toContain('4111');
    expect(modelInputs.join('')).toContain('order 5');
  });

  // [owner, Prompt 94 follow-up, 12 Dec] PIN MOVED. Before: the message was stored and withheld from every model.
  // The owner's rule now: a restricted person's messages are dropped on arrival, with nothing stored.
  it('with an erasure request open for a followed person, their messages are dropped on arrival: nothing stored, no model reads it', async () => {
    const r = await rep(); await connect(r); await follow(r, [NADIA]);
    await deps.erasureRequests.create(r.userId, { requesterNames: ['Nadia Ferro'], requestedAt: Date.now(), windowEndsAt: Date.now() + 10 * 86_400_000 });
    await inbound(NADIA, ask(8)); await quiet(); await deps.runSweep(3);
    expect(modelInputs.join('')).not.toContain('order 8');
    expect(await everythingHeld(r)).not.toContain('order 8');
  });
});

describe('[P100-D] disconnect and delete', () => {
  async function connectedWithNotes(): Promise<{ r: Rep; clientId: string }> {
    const r = await rep(); await connect(r); await follow(r, [NADIA]);
    const clientId = (await deps.clients.listByUser(r.userId))[0]!.id;
    await api(r, `/clients/${clientId}/notes/paste`, 'POST', { text: 'My own note about Nadia.' });
    await inbound(NADIA, ask(1)); await quiet(); await deps.runSweep(3);
    await inbound(NADIA, 'SECRET-PENDING not read yet');
    return { r, clientId };
  }

  it('Disconnect stops all receiving at once and removes the stored access; KEEP leaves what Tovira learned', async () => {
    const { r, clientId } = await connectedWithNotes();
    expect((await api(r, '/whatsapp/connect', 'DELETE', { keep: true })).status).toBe(200);
    const c = (await store.getConnection(r.userId))!;
    expect(c.tokenEnc).toBeNull();
    expect(calls).toContain('unsubscribe');
    expect(await statusOf(r)).toMatchObject({ state: 'disconnected', disconnectedBy: 'you' });
    await inbound(NADIA, 'SECRET-AFTER-DISCONNECT'); await quiet();
    expect(await everythingHeld(r)).not.toMatch(/SECRET-/);
    expect(await deps.notes.listByClient(r.userId, clientId)).toHaveLength(2);
  });

  it('Disconnect with DELETE removes everything that came through the connection: real deletion', async () => {
    const { r, clientId } = await connectedWithNotes();
    expect((await api(r, '/whatsapp/connect', 'DELETE', { keep: false })).status).toBe(200);
    expect((await deps.notes.listByClient(r.userId, clientId)).map((n) => n.source)).toEqual(['paste']); // the rep's own note stays
    expect(store.dump(r.userId)).toEqual([]);
    expect(await store.listContacts(r.userId)).toEqual([]);
    expect((await store.getConnection(r.userId))!.tokenEnc).toBeNull();
  });

  it('the rep disconnects in their own WhatsApp app: Tovira notices, shows it without an error, and receives nothing more', async () => {
    const { r, clientId } = await connectedWithNotes();
    const res = await hook({ event: 'PARTNER_REMOVED', waba_info: { waba_id: WABA, owner_business_id: '1' }, disconnection_info: { reason: 'USER_INITIATED', initiated_by: 'USER' } }, 'account_update', '424242');
    expect(res.status).toBe(200);
    const s = await api(r, '/whatsapp/connect');
    expect(s.status).toBe(200);
    expect(await s.json()).toMatchObject({ state: 'disconnected', disconnectedBy: 'whatsapp' });
    expect((await store.getConnection(r.userId))!.tokenEnc).toBeNull();
    await inbound(NADIA, 'SECRET-AFTER'); await quiet();
    expect(await everythingHeld(r)).not.toMatch(/SECRET-/);
    expect(await deps.notes.listByClient(r.userId, clientId)).toHaveLength(2); // nothing is lost
    expect((await api(r, '/whatsapp/connect/start', 'POST', UNDERSTOOD)).status).toBe(200); // and they can connect again
  });

  it('NEGATIVE: disconnecting when nothing is connected is a plain 409', async () => {
    expect((await api(await rep(), '/whatsapp/connect', 'DELETE', { keep: true })).status).toBe(409);
  });

  it('deleting the Tovira account stops Meta\'s deliveries for it and drops the stored access', async () => {
    const { r } = await connectedWithNotes();
    calls.length = 0;
    await wa.service.forgetAccount(r.userId); // what index.ts runs before the user row (and, by cascade, every table) goes
    expect(calls).toEqual(['unsubscribe']);
    expect((await store.getConnection(r.userId))!.tokenEnc).toBeNull();
    await inbound(NADIA, 'SECRET-AFTER-DELETE'); await quiet();
    expect(JSON.stringify(store.dump(r.userId))).not.toMatch(/SECRET-/);
  });
});

describe('[P100 rule 1] the export-to-our-number service never answers a delivery that is not for Tovira\'s own number', () => {
  it('NEGATIVE: a rep\'s client writing to the rep, arriving on Tovira\'s own webhook, gets no reply and nothing is stored', async () => {
    const sent: string[] = [];
    const built = buildWhatsApp(whatsappConfigFrom({ WHATSAPP_ACCESS_TOKEN: 't', WHATSAPP_APP_SECRET: APP_SECRET, WHATSAPP_VERIFY_TOKEN: VERIFY, WHATSAPP_TEST_NUMBER_ID: 'tovira-own-number', WHATSAPP_TEST_DISPLAY_NUMBER: '+15550100000', WHATSAPP_INGEST_ENABLED: 'true', WHATSAPP_ALLOWED_EMAILS: '*' }), {
      store: new InMemoryWhatsAppLinkStore(), storage: deps.storage, appBaseUrl: 'https://tovira.io', entitlement: async () => ({ entitled: true, status: 'active' }), longChatLimit: null,
      fetchImpl: (async (url: string) => { sent.push(String(url)); return new Response('{}', { status: 200 }); }) as unknown as typeof fetch,
    })!;
    deps.whatsapp = built;
    const post = async (pnid: string) => {
      const raw = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ id: WABA, changes: [{ field: 'messages', value: { metadata: { display_phone_number: REP_NUMBER, phone_number_id: pnid }, contacts: [{ wa_id: NADIA }], messages: [text(NADIA, 'Hello, is my order ready?')] } }] }] });
      await fetch(`${base}/webhooks/whatsapp`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-hub-signature-256': sign(raw) }, body: raw });
      await built.service.idle();
    };
    await post(PNID); // a rep's connected number
    expect(sent).toEqual([]);
    await post('tovira-own-number'); // Tovira's own number: the old behaviour (an unknown sender is told how to link)
    expect(sent).toHaveLength(1);
  });

  it('one Meta app has one webhook address: a delivery on either address reaches the service it is for, and only that one', async () => {
    const sent: string[] = [];
    const built = buildWhatsApp(whatsappConfigFrom({ WHATSAPP_ACCESS_TOKEN: 't', WHATSAPP_APP_SECRET: APP_SECRET, WHATSAPP_VERIFY_TOKEN: VERIFY, WHATSAPP_TEST_NUMBER_ID: 'tovira-own-number', WHATSAPP_TEST_DISPLAY_NUMBER: '+15550100000', WHATSAPP_INGEST_ENABLED: 'true', WHATSAPP_ALLOWED_EMAILS: '*' }), {
      store: new InMemoryWhatsAppLinkStore(), storage: deps.storage, appBaseUrl: 'https://tovira.io', entitlement: async () => ({ entitled: true, status: 'active' }), longChatLimit: null,
      fetchImpl: (async (url: string) => { sent.push(String(url)); return new Response('{}', { status: 200 }); }) as unknown as typeof fetch,
    })!;
    deps.whatsapp = built;
    const r = await rep(); await connect(r); await follow(r, [NADIA]);
    // A followed client's message, and the rep disconnecting in their app, both arriving on the OLD address.
    await hook({ metadata: META, messages: [text(NADIA, ask(1))] }, 'messages', WABA, '/webhooks/whatsapp');
    await built.service.idle();
    expect(store.dump(r.userId)).toHaveLength(1);
    expect(sent).toEqual([]); // and Tovira's own number answered nobody
    await hook({ event: 'PARTNER_REMOVED', waba_info: { waba_id: WABA, owner_business_id: '1' } }, 'account_update', '424242', '/webhooks/whatsapp');
    expect(await statusOf(r)).toMatchObject({ state: 'disconnected', disconnectedBy: 'whatsapp' });
    // A message to Tovira's own number arriving on the NEW address is still answered by the old service.
    await hook({ metadata: { display_phone_number: '15550100000', phone_number_id: 'tovira-own-number' }, contacts: [{ wa_id: '15557770000' }], messages: [text('15557770000', 'hello')] }, 'messages', 'tovira-waba');
    await built.service.idle();
    expect(sent).toHaveLength(1);
  });

  it('NEGATIVE: with Connect WhatsApp switched off, the old address hands nothing over', async () => {
    const r = await rep(); await connect(r); await follow(r, [NADIA]);
    deps.whatsapp = buildWhatsApp(whatsappConfigFrom({ WHATSAPP_ACCESS_TOKEN: 't', WHATSAPP_APP_SECRET: APP_SECRET, WHATSAPP_VERIFY_TOKEN: VERIFY, WHATSAPP_TEST_NUMBER_ID: 'tovira-own-number', WHATSAPP_TEST_DISPLAY_NUMBER: '+15550100000', WHATSAPP_INGEST_ENABLED: 'true', WHATSAPP_ALLOWED_EMAILS: '*' }), { store: new InMemoryWhatsAppLinkStore(), storage: deps.storage, appBaseUrl: 'https://tovira.io', entitlement: async () => ({ entitled: true, status: 'active' }), longChatLimit: null })!;
    deps.waConnect = { ...wa, enabled: false };
    await hook({ metadata: META, messages: [text(NADIA, ask(1))] }, 'messages', WABA, '/webhooks/whatsapp');
    expect(store.dump(r.userId)).toEqual([]);
  });
});

// =====================================================================================================================
// [owner, Prompt 94 follow-up, 12 Dec]
const UNSAVED = '15550009999';
type Picker = { contacts: Array<{ key: string; name: string; number: string | null; followed: boolean; joins: { id: string; name: string } | null; ask: Array<{ id: string; name: string }> }>; notFollowedYet: string[] };
const picker = async (r: Rep) => (await (await api(r, '/whatsapp/connect/contacts')).json()) as Picker;
const windowOf = async (r: Rep) => ((await (await api(r, '/whatsapp/connect')).json()) as { window: { state: string; closesAt: number | null; msLeft: number | null } }).window;
const completeErasure = async (r: Rep, name: string) => {
  const req = await deps.erasureRequests.create(r.userId, { requesterNames: [name], requestedAt: Date.now(), windowEndsAt: Date.now() + 10 * 86_400_000 });
  await deps.erasureRequests.setStatus(r.userId, req.id, 'completed');
};

describe('[P100-F1] the rep is told what connecting changes, and ticks "I understand" first', () => {
  it('NEGATIVE: start without the tick is refused and no link is made', async () => {
    const r = await rep();
    for (const body of [undefined, {}, { understood: false }, { understood: 'yes' }]) {
      const res = await api(r, '/whatsapp/connect/start', 'POST', body);
      expect(res.status).toBe(400);
      expect(((await res.json()) as { error: string }).error).toBe('confirm_first');
    }
    expect((await api(r, '/whatsapp/connect/start', 'POST', UNDERSTOOD)).status).toBe(200);
  });
});

describe('[P100-F2] the 24 hours for bringing in history', () => {
  it('the status says how long is left until the rep picks; then the window is used', async () => {
    const r = await rep();
    expect(await windowOf(r)).toEqual({ state: 'used', closesAt: null, msLeft: null });
    const connectedAt = now;
    await connect(r);
    now += 3 * 3_600_000;
    expect(await windowOf(r)).toEqual({ state: 'open', closesAt: connectedAt + SYNC_DEADLINE_MS, msLeft: 21 * 3_600_000 });
    await follow(r, [NADIA]);
    expect(await windowOf(r)).toEqual({ state: 'used', closesAt: null, msLeft: null });
  });

  // [owner, Prompt 94 small fixes, 12 Dec] PIN MOVED. Before: one reminder, at 12 hours left. Now two: 12 hours and 3 hours.
  it('two reminders, with 12 hours left and with 3 hours left, each once', async () => {
    const r = await rep(); await connect(r);
    now += 11 * 3_600_000; await wa.service.tick();
    expect(reminders).toEqual([]);
    now += 61 * 60_000; await wa.service.tick(); await wa.service.tick();
    expect(reminders).toHaveLength(1);
    expect(reminders[0]!.userId).toBe(r.userId);
    expect(reminders[0]!.msLeft).toBeGreaterThan(11 * 3_600_000);
    now += 8 * 3_600_000; await wa.service.tick(); // just under 4 hours left
    expect(reminders).toHaveLength(1);
    now += 3_600_000; await wa.service.tick(); await wa.service.tick(); // just under 3 hours left
    expect(reminders).toHaveLength(2);
    expect(reminders[1]!.msLeft).toBeLessThanOrEqual(3 * 3_600_000);
    expect(reminders[1]!.msLeft).toBeGreaterThan(2 * 3_600_000);
    now += 3_600_000; await wa.service.tick();
    expect(reminders).toHaveLength(2);
  });

  it('a reminder missed while 12 to 3 hours were left is not sent late: only the 3-hour one goes out', async () => {
    const r = await rep(); await connect(r);
    now += 21 * 3_600_000 + 60_000; await wa.service.tick(); await wa.service.tick();
    expect(reminders).toHaveLength(1);
    expect(reminders[0]!.msLeft).toBeLessThan(3 * 3_600_000);
  });

  it('NEGATIVE: picking after the first reminder stops the second', async () => {
    const r = await rep(); await connect(r);
    now += 12 * 3_600_000 + 60_000; await wa.service.tick();
    await follow(r, [NADIA]);
    now += 9 * 3_600_000; await wa.service.tick();
    expect(reminders).toHaveLength(1);
  });

  it('NEGATIVE: a rep who already picked gets no reminder', async () => {
    const r = await rep(); await connect(r); await follow(r, [NADIA]);
    now += 13 * 3_600_000; await wa.service.tick();
    expect(reminders).toEqual([]);
  });

  it('the window closes: the status says so without an error, no reminder is sent late, and a pick starts from today', async () => {
    const r = await rep(); await connect(r);
    now += SYNC_DEADLINE_MS + 60_000;
    await wa.service.tick();
    expect(reminders).toEqual([]); // too late to act on
    const s = await statusOf(r);
    expect(s.history.state).toBe('unavailable');
    expect(await windowOf(r)).toEqual({ state: 'closed', closesAt: null, msLeft: null });
    const f = (await (await follow(r, [NADIA])).json()) as { fromToday: boolean };
    expect(f.fromToday).toBe(true);
    expect(calls).not.toContain('sync:history');
  });
});

describe('[P100-F3] never merge by name', () => {
  it('a contact joins an existing client when the phone number matches, whatever the name', async () => {
    const r = await rep();
    const existing = await deps.clients.create(r.userId, 'N. Ferro', '+1 (555) 000-2222');
    await connect(r);
    const c = (await picker(r)).contacts.find((x) => x.key === NADIA)!;
    expect(c.joins).toEqual({ id: existing.id, name: 'N. Ferro' });
    expect(c.ask).toEqual([]);
    await follow(r, [NADIA]);
    expect((await deps.clients.listByUser(r.userId)).map((x) => x.name)).toEqual(['N. Ferro']);
    await inbound(NADIA, ask(1)); await quiet();
    expect(await deps.notes.listByClient(r.userId, existing.id)).toHaveLength(1);
  });

  it('same name, missing or different number: the rep is asked, and the default is a new client', async () => {
    const r = await rep();
    const noNumber = await deps.clients.create(r.userId, 'nadia ferro');
    const otherNumber = await deps.clients.create(r.userId, 'Lena Park', '+15550007777');
    await connect(r);
    const p = await picker(r);
    expect(p.contacts.find((x) => x.key === NADIA)).toMatchObject({ joins: null, ask: [{ id: noNumber.id, name: 'nadia ferro' }] });
    expect(p.contacts.find((x) => x.key === LENA)).toMatchObject({ joins: null, ask: [{ id: otherNumber.id, name: 'Lena Park' }] });
    expect(p.contacts.find((x) => x.key === TOMAS)).toMatchObject({ joins: null, ask: [] });
    await follow(r, [NADIA, LENA]); // no answer given: new clients
    expect(await deps.clients.listByUser(r.userId)).toHaveLength(4);
  });

  it('"Yes, same person" joins the client the rep named', async () => {
    const r = await rep();
    const existing = await deps.clients.create(r.userId, 'Nadia Ferro');
    await connect(r);
    expect((await api(r, '/whatsapp/connect/follow', 'POST', { keys: [NADIA], same: { [NADIA]: existing.id } })).status).toBe(200);
    expect(await deps.clients.listByUser(r.userId)).toHaveLength(1);
    await inbound(NADIA, ask(1)); await quiet();
    expect(await deps.notes.listByClient(r.userId, existing.id)).toHaveLength(1);
  });

  it('NEGATIVE: "same person" is honoured only for a client the rep was asked about', async () => {
    const r = await rep();
    const unrelated = await deps.clients.create(r.userId, 'Somebody Else');
    await connect(r);
    await api(r, '/whatsapp/connect/follow', 'POST', { keys: [NADIA], same: { [NADIA]: unrelated.id } });
    expect((await deps.clients.listByUser(r.userId)).map((x) => x.name).sort()).toEqual(['Nadia Ferro', 'Somebody Else']);
    expect((await api(r, '/whatsapp/connect/follow', 'POST', { keys: [LENA], same: 'x' })).status).toBe(400);
  });
});

describe('[P100-F4] erased and restricted people', () => {
  it('NEGATIVE: a restricted person cannot be followed and is not offered', async () => {
    const r = await rep(); await connect(r);
    await deps.erasureRequests.create(r.userId, { requesterNames: ['Nadia Ferro'], requestedAt: Date.now(), windowEndsAt: Date.now() + 10 * 86_400_000 });
    expect((await picker(r)).contacts.map((c) => c.name)).toEqual(['Lena Park', 'Tomas Reed']);
    expect((await follow(r, [NADIA])).status).toBe(400);
    expect((await statusOf(r)).following).toBe(0);
  });

  it('once the erasure is complete the number stays shut: dropped on arrival, not offered again, not listed, and only a fingerprint is kept', async () => {
    const r = await rep(); await connect(r); await follow(r, [NADIA]);
    await inbound(NADIA, 'SECRET-WAITING not read yet');
    await completeErasure(r, 'Nadia Ferro');
    await inbound(NADIA, 'SECRET-AFTER-ERASURE'); await quiet(); await deps.runSweep(3);
    expect(await everythingHeld(r)).not.toMatch(/SECRET-/);
    expect(modelInputs.join('')).not.toMatch(/SECRET-/);
    expect((await statusOf(r)).following).toBe(0);
    await contactsSync([[NADIA, 'Nadia Ferro']]); // the rep's address book still has her
    const p = await picker(r);
    expect(p.contacts.map((c) => c.name)).toEqual(['Lena Park', 'Tomas Reed']);
    expect(p.notFollowedYet).toEqual([]);
    expect(JSON.stringify([await store.listContacts(r.userId), store.kept(r.userId)])).not.toMatch(new RegExp(`${NADIA}|Nadia`));
    expect(store.kept(r.userId).blocked).toHaveLength(1);
    expect((await api(r, '/whatsapp/connect/follow', 'POST', { keys: [], numbers: [{ number: `+${NADIA}`, name: 'Somebody New' }] })).status).toBe(409);
  });

  it('NEGATIVE: an unsaved number cannot be followed under an erased or restricted name', async () => {
    const r = await rep(); await connect(r);
    await completeErasure(r, 'Omar Vale');
    await inbound(UNSAVED, 'hello');
    const res = await api(r, '/whatsapp/connect/follow', 'POST', { keys: [], numbers: [{ number: `+${UNSAVED}`, name: 'omar vale' }] });
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: string }).error).toBe('cannot_follow');
    expect(await deps.clients.listByUser(r.userId)).toEqual([]);
  });

  it('a completed erasure shuts only that person: someone who shares one word of the name is still followed', async () => {
    const r = await rep(); await connect(r, [[NADIA, 'Nadia Ferro'], [LENA, 'Nadia Park']]);
    await follow(r, [LENA]);
    await completeErasure(r, 'Nadia Ferro');
    await inbound(LENA, ask(4)); await quiet();
    expect(await notesOf(r, 'Nadia Park')).toHaveLength(1);
    expect((await picker(r)).contacts.map((c) => c.name)).toEqual(['Nadia Park']);
  });
});

// Restriction registry: wa_unsaved_numbers (the number only) is withheld here and in [P100-F4].
describe('[P100-F5] a number that is not saved and not followed', () => {
  it('the content is dropped; only the number is listed under "Not followed yet"', async () => {
    const r = await rep(); await connect(r); await follow(r, [NADIA]);
    await inbound(UNSAVED, 'SECRET-UNSAVED hello, is this still available?');
    await inbound(UNSAVED, 'SECRET-UNSAVED second message');
    expect(await everythingHeld(r)).not.toMatch(/SECRET-/);
    expect((await picker(r)).notFollowedYet).toEqual([`+${UNSAVED}`]);
    expect(store.kept(r.userId)).toEqual({ unsaved: [UNSAVED], blocked: [], hidden: [] }); // the number only, nothing else
  });

  it('NEGATIVE: a saved contact who is not followed, the rep\'s own outgoing message, and old history are not listed', async () => {
    const r = await rep(); await connect(r); await follow(r, [NADIA]);
    await inbound(TOMAS, 'SECRET-TOMAS');
    await echo('15550008888', 'SECRET-OUT');
    await history([{ who: '15550006666', messages: [{ from: '15550006666', body: 'SECRET-OLD', at: now - 86_400_000 }] }]);
    expect((await picker(r)).notFollowedYet).toEqual([]);
    expect(await everythingHeld(r)).not.toMatch(/SECRET-/);
  });

  it('the rep adds it with a name: a client is made, it is followed from now, and it leaves the list', async () => {
    const r = await rep(); await connect(r);
    await inbound(UNSAVED, 'SECRET-BEFORE-ADD');
    const res = await api(r, '/whatsapp/connect/follow', 'POST', { keys: [], numbers: [{ number: `+${UNSAVED}`, name: 'Omar Vale' }] });
    expect(res.status).toBe(200);
    const [client] = await deps.clients.listByUser(r.userId);
    expect(client).toMatchObject({ name: 'Omar Vale', phone: `+${UNSAVED}` });
    expect((await picker(r)).notFollowedYet).toEqual([]);
    await inbound(UNSAVED, ask(6)); await quiet();
    const notes = await notesOf(r, 'Omar Vale');
    expect(notes).toHaveLength(1);
    expect(JSON.stringify(notes)).not.toContain('SECRET-BEFORE-ADD');
  });

  it('NEGATIVE: a number that is not on the list, or a missing name, is refused', async () => {
    const r = await rep(); await connect(r);
    await inbound(UNSAVED, 'hello');
    expect((await api(r, '/whatsapp/connect/follow', 'POST', { keys: [], numbers: [{ number: '+15550001234', name: 'Not Listed' }] })).status).toBe(400);
    expect((await api(r, '/whatsapp/connect/follow', 'POST', { keys: [], numbers: [{ number: `+${UNSAVED}`, name: '  ' }] })).status).toBe(400);
    expect((await api(r, '/whatsapp/connect/follow', 'POST', { keys: [], numbers: [{ number: `+${UNSAVED}` }] })).status).toBe(400);
    expect(await deps.clients.listByUser(r.userId)).toEqual([]);
  });

  it('when the rep saves the number as a contact it moves to the contact list; disconnecting clears the list', async () => {
    const r = await rep(); await connect(r);
    await inbound(UNSAVED, 'hello'); await inbound('15550005555', 'hello');
    await contactsSync([[UNSAVED, 'Omar Vale']]);
    expect((await picker(r)).notFollowedYet).toEqual(['+15550005555']);
    await api(r, '/whatsapp/connect', 'DELETE', { keep: true });
    expect(store.kept(r.userId).unsaved).toEqual([]);
  });
});

describe('[P100-F6] "delete everything" also removes a client that exists only because of the connection', () => {
  it('a client the connection made, with nothing else, is removed; one with the rep\'s own note stays; one that existed before stays', async () => {
    const r = await rep();
    const before = await deps.clients.create(r.userId, 'L. Park', `+${LENA}`);
    await connect(r); await follow(r, [NADIA, TOMAS, LENA]);
    const byName = async (n: string) => (await deps.clients.listByUser(r.userId)).find((c) => c.name === n)!;
    const tomas = await byName('Tomas Reed'); const nadia = await byName('Nadia Ferro');
    await api(r, `/clients/${tomas.id}/notes/paste`, 'POST', { text: 'My own note about Tomas.' });
    for (const who of [NADIA, TOMAS, LENA]) await inbound(who, ask(1));
    await quiet(); await deps.runSweep(5);
    const res = await api(r, '/whatsapp/connect', 'DELETE', { keep: false });
    expect(((await res.json()) as { removedClients: string[] }).removedClients).toEqual([nadia.id]);
    expect(removedClients).toEqual([nadia.id]);
    expect((await deps.notes.listByClient(r.userId, tomas.id)).map((n) => n.source)).toEqual(['paste']);
    expect(await deps.notes.listByClient(r.userId, before.id)).toEqual([]);
  });

  it('stop following one client with DELETE does the same for that client; KEEP removes nothing', async () => {
    const r = await rep(); await connect(r); await follow(r, [NADIA, LENA]);
    await inbound(NADIA, ask(1)); await inbound(LENA, ask(2)); await quiet();
    const nadia = (await deps.clients.listByUser(r.userId)).find((c) => c.name === 'Nadia Ferro')!;
    await api(r, '/whatsapp/connect/unfollow', 'POST', { key: LENA, keep: true });
    expect(removedClients).toEqual([]);
    const res = await api(r, '/whatsapp/connect/unfollow', 'POST', { key: NADIA, keep: false });
    expect(((await res.json()) as { removedClients: string[] }).removedClients).toEqual([nadia.id]);
  });
});

describe('[P100-F7] read on demand: opening a client reads its waiting messages first', () => {
  const read = async (r: Rep, clientId: unknown) => api(r, '/whatsapp/connect/read', 'POST', { clientId });
  it('waiting messages for that client are read now, without the quiet wait; another client\'s keep waiting', async () => {
    const r = await rep(); await connect(r); await follow(r, [NADIA, LENA]);
    await inbound(NADIA, ask(1)); await inbound(NADIA, ask(2)); await inbound(LENA, ask(3));
    const nadia = (await deps.clients.listByUser(r.userId)).find((c) => c.name === 'Nadia Ferro')!;
    const res = await read(r, nadia.id);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ read: 2, waiting: 0 });
    expect(await deps.notes.listByClient(r.userId, nadia.id)).toHaveLength(1);
    expect(await notesOf(r, 'Lena Park')).toHaveLength(0);
    expect(await (await read(r, nadia.id)).json()).toEqual({ read: 0, waiting: 0 });
    await deps.runSweep(3);
    expect(await used(r)).toBe(2);
  });

  it('with no messages left nothing is read: they stay waiting', async () => {
    const r = await rep(); await connect(r); await follow(r, [NADIA]);
    await deps.useAllMessages(r.userId);
    await inbound(NADIA, ask(1));
    const nadia = (await deps.clients.listByUser(r.userId))[0]!;
    expect(await (await read(r, nadia.id)).json()).toEqual({ read: 0, waiting: 1 });
    expect(await deps.notes.listByClient(r.userId, nadia.id)).toEqual([]);
    expect(store.dump(r.userId).map((m) => m.state)).toEqual(['pending']);
  });

  it('NEGATIVE: an unknown client, another rep\'s client, or a bad body reads nothing', async () => {
    const r = await rep(); await connect(r); await follow(r, [NADIA]);
    await inbound(NADIA, ask(1));
    expect(await (await read(r, '00000000-0000-4000-8000-000000000000')).json()).toEqual({ read: 0, waiting: 0 });
    expect((await read(r, 7)).status).toBe(400);
    const other = await rep('other@example.com');
    const nadia = (await deps.clients.listByUser(r.userId))[0]!;
    expect(await (await read(other, nadia.id)).json()).toEqual({ read: 0, waiting: 0 });
    expect(store.dump(r.userId).map((m) => m.state)).toEqual(['pending']);
  });
});

describe('[P100-F5b · owner, Prompt 94 small fixes] the rep can hide a number under "Not followed yet"', () => {
  const hide = (r: Rep, number: unknown) => api(r, '/whatsapp/connect/hide', 'POST', { number });
  it('a hidden number leaves the list and stays hidden when it writes again; the others stay', async () => {
    const r = await rep(); await connect(r);
    await inbound(UNSAVED, 'hello'); await inbound('15550005555', 'hello');
    const res = await hide(r, `+${UNSAVED}`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect((await picker(r)).notFollowedYet).toEqual(['+15550005555']);
    await inbound(UNSAVED, 'SECRET-AGAIN hello again');
    expect((await picker(r)).notFollowedYet).toEqual(['+15550005555']);
    expect(await everythingHeld(r)).not.toMatch(/SECRET-/);
  });

  it('NEGATIVE: a hidden number cannot be followed from the list, and does not use up the list\'s room', async () => {
    const r = await rep(); await connect(r);
    await inbound(UNSAVED, 'hello');
    await hide(r, `+${UNSAVED}`);
    expect((await api(r, '/whatsapp/connect/follow', 'POST', { keys: [], numbers: [{ number: `+${UNSAVED}`, name: 'Omar Vale' }] })).status).toBe(400);
    expect(store.kept(r.userId)).toEqual({ unsaved: [], blocked: [], hidden: [UNSAVED] });
  });

  it('NEGATIVE: a number that is not listed, or a bad body, is a plain 404 or 400; another rep cannot hide it', async () => {
    const r = await rep(); await connect(r);
    await inbound(UNSAVED, 'hello');
    expect((await hide(r, '+15550001234')).status).toBe(404);
    expect((await hide(r, 7)).status).toBe(400);
    const other = await rep('other@example.com');
    expect((await hide(other, `+${UNSAVED}`)).status).toBe(404);
    expect((await picker(r)).notFollowedYet).toEqual([`+${UNSAVED}`]);
  });

  it('saving a hidden number as a contact brings it into the contact list; disconnecting forgets what was hidden', async () => {
    const r = await rep(); await connect(r);
    await inbound(UNSAVED, 'hello'); await hide(r, `+${UNSAVED}`);
    await contactsSync([[UNSAVED, 'Omar Vale']]);
    expect((await picker(r)).contacts.map((c) => c.name)).toContain('Omar Vale');
    await inbound('15550005555', 'hello'); await hide(r, '+15550005555');
    await api(r, '/whatsapp/connect', 'DELETE', { keep: true });
    expect(store.kept(r.userId)).toEqual({ unsaved: [], blocked: [], hidden: [] });
  });
});

// [P104 · owner, 23 Dec] "Going quiet, for chats: use the date of the client's last message in the chat, not the import day."
describe('[P104] going quiet uses the client\'s last message, for the feed too', () => {
  it('a conversation read from the feed dates the client by their own last message, not the rep\'s and not the read', async () => {
    const r = await rep(); await connect(r); await follow(r, [NADIA]);
    await inbound(NADIA, ask(1));
    const clientLast = now;
    now += 10 * 60_000; await echo(NADIA, 'Yes, I will send the quote for order 1 tomorrow morning');
    const repLast = now;
    await quiet();
    const notes = await notesOf(r, 'Nadia Ferro');
    expect(notes).toHaveLength(1);
    const nadia = (await deps.clients.listByUser(r.userId)).find((c) => c.name === 'Nadia Ferro')!;
    expect(nadia.lastTouchedAt).toBe(clientLast); // exact: the feed's times are written in the rep's own time zone
    expect(nadia.lastTouchedAt).toBeLessThan(repLast); // NEGATIVE: not the rep's later message
    expect(nadia.lastTouchedAt).toBeLessThan(now); // NEGATIVE: not the moment it was read
  });
});
