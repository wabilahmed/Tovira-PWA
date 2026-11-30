import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { createApiServer } from '../server.js';
import { buildInMemoryDeps, type TestDeps } from './test-deps.js';
import { listenForTest } from '../test-support/listen.js';
import { promiseDedupeKey } from '../services/facts/promise-identity.js';

/**
 * [P88-2 · owner, 26 Nov] Stores the P47 sweep could not see, each written BEFORE a restriction opens and each holding
 * the restricted person's words without naming them. One control rep (no restriction) sees the same fixture, so a pass
 * proves the fixture reaches the surface.
 *  - promise_kept_suggestions: "looks like you sent it". The promise is someone else's, the delivery message is theirs.
 *    The suggestion was withheld only through its promise, so their delivery message still showed.
 *  - recall_messages: Ask conversations (Find replaced Ask in P39; nothing writes them now, the export still carries
 *    them). An answer quoting their message was withheld only when it named them. Stored answers carry no receipts, so
 *    while a restriction is open every stored answer is withheld from the export; the rep's own questions stay unless
 *    they name them.
 *  - notes.move_suggestion: the "Move it?" card lists names read from the chat; the route read the raw notes.
 */
const MARK = 'TIDEWILLOW';
const DAY = 86_400_000;
let server: Server; let base: string; let deps: TestDeps;
type Rep = { u: string; H: Record<string, string>; clientId: string };
let control: Rep; let restricted: Rep;

async function rep(email: string): Promise<Rep> {
  const s = (await (await fetch(`${base}/auth/signup`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: 'password123' }) })).json()) as { token: string; user: { id: string } };
  const u = s.user.id;
  const c = await deps.clients.create(u, 'Harbour Homes');
  const OMAR = 'I will send the title deed copy this week';
  const KHALID = `${MARK} here is the title deed copy`;
  const note = await deps.notes.create(u, {
    clientId: c.id, source: 'whatsapp_export', audioKey: null, status: 'extracted', rawText: 'chat',
    messages: [
      { sentAt: '2026-01-02T10:00', sender: 'Omar', body: OMAR, media: false, role: 'client' },
      { sentAt: '2026-01-03T09:00', sender: 'Khalid', body: KHALID, media: false, role: 'client' },
    ],
  } as never);
  const text = 'Send the title deed copy';
  await deps.facts.saveExtraction(u, { noteId: note.id, clientId: c.id, promises: [{ text, owner: 'client', due_date: new Date(Date.now() + 5 * DAY).toISOString().slice(0, 10), due_raw: 'this week', confidence: 'high', source_span: OMAR, source_message_at: '2026-01-02T10:00' }] });
  await deps.keptSuggestionRepo.createIfAbsent(u, { clientId: c.id, noteId: note.id, promiseKey: promiseDedupeKey('client', text), promiseOwner: 'client', promiseText: text, promiseSpan: OMAR, promiseAt: '2026-01-02T10:00', deliveryAt: '2026-01-03T09:00', deliveryBody: KHALID });
  const sid = await deps.recallSessions.activeSession(u, Date.now(), 60_000);
  await deps.recallSessions.appendMessage(u, sid, 'user', 'what did they send?', Date.now());
  await deps.recallSessions.appendMessage(u, sid, 'assistant', `They wrote "${MARK} here is the title deed copy".`, Date.now());
  await deps.recallSessions.appendMessage(u, sid, 'user', 'is Khalid still interested?', Date.now());
  await deps.notes.update(u, note.id, { moveSuggestion: { toClientId: null, toClientName: null, mentioned: ['Khalid'], reason: `This note mentions Khalid (${MARK}), who are on another record. Move it?`, createdAt: Date.now() } });
  return { u, H: { authorization: `Bearer ${s.token}` }, clientId: c.id };
}

const restrict = (u: string) => deps.erasureRequests.create(u, { requesterNames: ['Khalid'], requestedAt: Date.now(), windowEndsAt: Date.now() + 10 * DAY });
const get = async (r: Rep, path: string) => (await fetch(`${base}${path}`, { headers: r.H })).text();

beforeAll(async () => {
  deps = buildInMemoryDeps();
  server = createApiServer(deps);
  await listenForTest(server);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  control = await rep('derived-control@example.com');
  restricted = await rep('derived-restricted@example.com');
  await restrict(restricted.u);
});
afterAll(async () => { await new Promise<void>((r) => server.close(() => r())); });

describe('[P88-2] stores written before the window, holding their words without naming them', () => {
  it('a kept-promise suggestion whose delivery message is theirs is withheld (the promise is someone else\'s)', async () => {
    expect(await get(control, '/promises/kept-suggestions')).toContain(MARK);
    expect(await get(restricted, '/promises/kept-suggestions')).not.toContain(MARK);
  });

  it('the export withholds every stored Ask answer while the window is open, and a question naming them', async () => {
    const sessionsOf = async (r: Rep) => (JSON.parse(await get(r, '/account/export')) as { recallSessions: Array<{ messages: Array<{ role: string; content: string }> }> }).recallSessions.flatMap((s) => s.messages);
    const before = await sessionsOf(control);
    expect(JSON.stringify(before)).toContain(MARK);
    expect(before).toHaveLength(3);
    const after = await sessionsOf(restricted);
    expect(JSON.stringify(after)).not.toContain(MARK);
    expect(after.map((m) => m.content)).toEqual(['what did they send?']); // the rep's own question that does not name them stays
  });

  it('the "Move it?" card naming them is withheld from To Confirm', async () => {
    expect(await get(control, '/confirmations')).toContain(MARK);
    expect(await get(restricted, '/confirmations')).not.toContain(MARK);
  });
});
