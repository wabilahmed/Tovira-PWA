import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { createApiServer } from '../server.js';
import { buildInMemoryDeps, type TestDeps } from './test-deps.js';
import { listenForTest } from '../test-support/listen.js';

/**
 * [P106 · owner, Prompt 99, 23 Dec]
 *  4. "Win-back: a client shown in the first-import summary counts for 'Clients Tovira helped you win back' if the rep
 *     re-contacts them and the deal is later won, under the existing Ledger rules."
 *  5. "The first-import summary card gets a 'Got it' button. Once dismissed it stays gone; those clients remain under
 *     Find."
 * Every chat here is invented.
 */
let server: Server; let base: string; let deps: TestDeps;
const DAY = 86_400_000;
beforeAll(async () => { deps = buildInMemoryDeps(); server = createApiServer(deps); await listenForTest(server); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`; });
afterAll(async () => { await new Promise<void>((r) => server.close(() => r())); });

type Rep = { token: string; userId: string; H: Record<string, string> };
let n = 0;
async function rep(): Promise<Rep> {
  const b = (await (await fetch(`${base}/auth/signup`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: `p106-${++n}@example.com`, password: 'password123', consent: true }) })).json()) as { token: string; user: { id: string } };
  await fetch(`${base}/billing/webhook`, { method: 'POST', headers: { 'stripe-signature': 'whsec_test', 'content-type': 'application/json' }, body: JSON.stringify({ id: `evt_sub_${b.user.id}`, type: 'checkout.session.completed', userId: b.user.id }) });
  deps.accountAge.set(b.user.id, Date.now() - 40 * DAY);
  return { token: b.token, userId: b.user.id, H: { authorization: `Bearer ${b.token}`, 'content-type': 'application/json' } };
}
const ago = (days: number): number => Math.floor((Date.now() - days * DAY) / 1000) * 1000;
const stamp = (ms: number): string => { const s = new Date(ms).toISOString(); return `[${s.slice(0, 10)}, ${s.slice(11, 19)}]`; };
const chat = (name: string, days: number): string => [`${stamp(ago(days + 1))} ${name}: Can you send the brochure for the larger unit?`, `${stamp(ago(days))} ${name}: Thanks, I will look at it with my partner.`].join('\n');
async function oldChat(r: Rep, name: string, days: number): Promise<string> {
  const id = ((await (await fetch(`${base}/clients`, { method: 'POST', headers: r.H, body: JSON.stringify({ name }) })).json()) as { id: string }).id;
  expect((await fetch(`${base}/clients/${id}/notes/import`, { method: 'POST', headers: r.H, body: JSON.stringify({ firstImportAck: true, consent: true, content: chat(name, days) }) })).status).toBe(202);
  return id;
}
type Today = { actions: Array<{ kind: string }>; quietSummary?: { count: number; clients: Array<{ id: string }> } };
const today = async (r: Rep) => (await (await fetch(`${base}/today`, { headers: r.H })).json()) as Today;
const refreshed = async (r: Rep) => (await (await fetch(`${base}/today/refresh`, { method: 'POST', headers: r.H })).json()) as Today;
const dismiss = (r: Rep) => fetch(`${base}/today/quiet-summary/dismiss`, { method: 'POST', headers: r.H });
const coldIds = async (r: Rep) => ((await (await fetch(`${base}/cold`, { headers: r.H })).json()) as { clients: Array<{ id: string }> }).clients.map((c) => c.id);
const winBacks = async (r: Rep) => ((await (await fetch(`${base}/ledger`, { headers: r.H })).json()) as { winBacks: Array<{ clientName: string; silentDays: number }> }).winBacks;

describe('[P106-5] "Got it" on the first-import summary', () => {
  it('once dismissed it stays gone, on Today and after a refresh; the clients remain under Find', async () => {
    const r = await rep();
    const a = await oldChat(r, 'Mira Solberg', 100);
    const b = await oldChat(r, 'Jonas Vale', 45);
    expect((await today(r)).quietSummary?.count).toBe(2);

    expect((await dismiss(r)).status).toBe(200);
    expect((await today(r)).quietSummary).toBeUndefined();
    expect((await refreshed(r)).quietSummary).toBeUndefined();
    expect((await today(r)).actions.filter((x) => x.kind === 'cold')).toEqual([]); // and no card per client comes back in its place
    expect((await coldIds(r)).sort()).toEqual([a, b].sort()); // still under Find's quiet list
  });

  it('it stays gone after the rep changes another saved preference', async () => {
    const r = await rep();
    await oldChat(r, 'Mira Solberg', 100);
    await dismiss(r);
    await fetch(`${base}/me/ui-prefs`, { method: 'PUT', headers: r.H, body: JSON.stringify({ clientSections: { promises: false } }) });
    expect((await today(r)).quietSummary).toBeUndefined();
  });

  it('an old chat added after "Got it" is summarised on its own: it is not silently dropped', async () => {
    const r = await rep();
    await oldChat(r, 'Mira Solberg', 100);
    await dismiss(r);
    await new Promise((res) => setTimeout(res, 30));
    const later = await oldChat(r, 'Petra Lind', 60);
    const t = await today(r);
    expect(t.quietSummary?.clients.map((c) => c.id)).toEqual([later]);
  });

  it('NEGATIVE: one rep dismissing does not hide another rep\'s summary; and it needs a session', async () => {
    const one = await rep(); const two = await rep();
    await oldChat(one, 'Mira Solberg', 100);
    await oldChat(two, 'Jonas Vale', 100);
    await dismiss(one);
    expect((await today(two)).quietSummary?.count).toBe(1);
    expect((await fetch(`${base}/today/quiet-summary/dismiss`, { method: 'POST', headers: { 'content-type': 'application/json' } })).status).toBe(401);
  });
});

describe('[P106-4] a client shown in the first-import summary can be a win-back, under the existing Ledger rules', () => {
  it('the summary reached the rep; the client writes back within a week: listed', async () => {
    const r = await rep();
    const id = await oldChat(r, 'Mira Solberg', 100);
    const shown = (await today(r)).quietSummary!.clients.map((c) => c.id);
    expect(shown).toEqual([id]);
    expect((await fetch(`${base}/today/cold-shown`, { method: 'POST', headers: r.H, body: JSON.stringify({ clientIds: shown }) })).status).toBe(200);
    const at = new Date(Date.now() + 2 * DAY).toISOString().slice(0, 16);
    await deps.notes.create(r.userId, { clientId: id, source: 'whatsapp_export', rawText: 'chat', audioKey: null, status: 'extracted', messages: [{ sentAt: at, sender: 'Mira', body: 'Yes, still interested. Can we talk?', media: false, role: 'client' }] });
    expect(await winBacks(r)).toMatchObject([{ clientName: 'Mira Solberg', silentDays: 100 }]);
  });

  it('NEGATIVE: a summary that was never shown gives no win-back', async () => {
    const r = await rep();
    const id = await oldChat(r, 'Jonas Vale', 100);
    const at = new Date(Date.now() + 2 * DAY).toISOString().slice(0, 16);
    await deps.notes.create(r.userId, { clientId: id, source: 'whatsapp_export', rawText: 'chat', audioKey: null, status: 'extracted', messages: [{ sentAt: at, sender: 'Jonas', body: 'Hello again.', media: false, role: 'client' }] });
    expect(await winBacks(r)).toEqual([]);
  });

  // [P107 · owner, Prompt 100, 24 Dec] "Win-back: keep the existing rule (the client writes back within 7 days). No
  // change needed; confirm the summary clients follow it." Both edges of the week, and the rep's own message.
  it('the client writes back on the seventh day: listed; NEGATIVE: on the eighth day, or only the rep writes: not listed', async () => {
    const r = await rep();
    const ids = [await oldChat(r, 'Petra Lind', 90), await oldChat(r, 'Oskar Brandt', 90), await oldChat(r, 'Ilse Varga', 90)];
    const shown = (await today(r)).quietSummary!.clients.map((c) => c.id);
    expect([...shown].sort()).toEqual([...ids].sort());
    expect((await fetch(`${base}/today/cold-shown`, { method: 'POST', headers: r.H, body: JSON.stringify({ clientIds: shown }) })).status).toBe(200);
    const on = (days: number): string => new Date(Date.now() + days * DAY - 3_600_000).toISOString().slice(0, 16);
    const add = (clientId: string, sentAt: string, role: 'client' | 'rep') => deps.notes.create(r.userId, { clientId, source: 'whatsapp_export', rawText: 'chat', audioKey: null, status: 'extracted', messages: [{ sentAt, sender: role === 'client' ? 'Them' : 'Me', body: 'Hello again, are you still looking?', media: false, role }] });
    await add(ids[0]!, on(7), 'client');
    await add(ids[1]!, on(8.5), 'client');
    await add(ids[2]!, on(2), 'rep');
    expect((await winBacks(r)).map((w) => w.clientName)).toEqual(['Petra Lind']);
  });
});
