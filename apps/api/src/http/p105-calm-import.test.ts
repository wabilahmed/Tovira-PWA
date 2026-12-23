import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { createApiServer } from '../server.js';
import { buildInMemoryDeps, type TestDeps } from './test-deps.js';
import { listenForTest } from '../test-support/listen.js';
import { OutcomeInferenceService } from '../services/outcomes/outcome-inference-service.js';

/**
 * [P105 · owner, Prompt 98]
 *  1. "First import is calm. For chats, emails and calls added in a rep's first 7 days, or any single import of an
 *     item whose last message is more than 30 days old: send no going-cold alert for it. Show one summary instead ...
 *     Normal alerts start from new activity after that."
 *  2. "Never mark a deal 'looks lost' because of an import. An old last message can suggest it; only the rep can set it."
 *  4. Moving a misfiled note and a new client made from an old email thread use the real date.
 * Every chat and email here is invented.
 */
let server: Server; let base: string; let deps: TestDeps;
const DAY = 86_400_000;

beforeAll(async () => {
  deps = buildInMemoryDeps();
  server = createApiServer(deps);
  await listenForTest(server);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => { await new Promise<void>((r) => server.close(() => r())); });

type Rep = { token: string; userId: string; H: Record<string, string> };
let n = 0;
/** A rep whose account is `ageDays` old (default: past the first 7 days). */
async function rep(ageDays = 40): Promise<Rep> {
  const res = await fetch(`${base}/auth/signup`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: `p105-${++n}@example.com`, password: 'password123', consent: true }) });
  const b = (await res.json()) as { token: string; user: { id: string } };
  await fetch(`${base}/billing/webhook`, { method: 'POST', headers: { 'stripe-signature': 'whsec_test', 'content-type': 'application/json' }, body: JSON.stringify({ id: `evt_sub_${b.user.id}`, type: 'checkout.session.completed', userId: b.user.id }) });
  deps.accountAge.set(b.user.id, Date.now() - ageDays * DAY);
  return { token: b.token, userId: b.user.id, H: { authorization: `Bearer ${b.token}`, 'content-type': 'application/json' } };
}
async function newClient(r: Rep, name: string): Promise<string> {
  return ((await (await fetch(`${base}/clients`, { method: 'POST', headers: r.H, body: JSON.stringify({ name }) })).json()) as { id: string }).id;
}
const ago = (days: number): number => Math.floor((Date.now() - days * DAY) / 1000) * 1000;
const stamp = (ms: number): string => { const s = new Date(ms).toISOString(); return `[${s.slice(0, 10)}, ${s.slice(11, 19)}]`; };
const line = (ms: number, who: string, text: string): string => `${stamp(ms)} ${who}: ${text}`;
const importChat = (r: Rep, clientId: string, content: string) =>
  fetch(`${base}/clients/${clientId}/notes/import`, { method: 'POST', headers: r.H, body: JSON.stringify({ firstImportAck: true, consent: true, content }) });
/** A chat for `name` whose client last wrote `days` ago. */
const chat = (name: string, days: number): string => [
  line(ago(days + 2), name, 'Can you send the brochure for the larger unit?'),
  line(ago(days + 1), 'Tomas Reed', 'Sent it just now.'),
  line(ago(days), name, 'Thanks, I will look at it with my partner.'),
].join('\n');
const clockOf = async (r: Rep, id: string) => (await deps.clients.findByIdForUser(r.userId, id))!.lastTouchedAt;
type Today = { actions: Array<{ kind: string; clientId: string | null }>; quietSummary?: { count: number; clients: Array<{ id: string; name: string; silentDays: number }> } };
const today = async (r: Rep) => (await (await fetch(`${base}/today`, { headers: r.H })).json()) as Today;
const scan = async (r: Rep) => (await (await fetch(`${base}/scan`, { method: 'POST', headers: r.H })).json()) as { goingCold: number };
const coldAlerts = async (r: Rep) => (await deps.notifications.listByUser(r.userId)).filter((x) => x.type === 'going_cold').map((x) => x.clientId);
const suggestions = async (r: Rep) => ((await (await fetch(`${base}/clients/status-suggestions`, { headers: r.H })).json()) as { suggestions: Array<{ clientId: string; status: string; outcome?: string; reason: string; calm?: boolean }> }).suggestions;

describe('[P105-1] first import is calm', () => {
  it('an old chat added today sends no going-cold alert and no Today card; one summary lists the client', async () => {
    const r = await rep();
    const a = await newClient(r, 'Mira Solberg');
    const b = await newClient(r, 'Jonas Vale');
    expect((await importChat(r, a, chat('Mira Solberg', 100))).status).toBe(202);
    expect((await importChat(r, b, chat('Jonas Vale', 45))).status).toBe(202);

    expect((await scan(r)).goingCold).toBe(0);
    expect(await coldAlerts(r)).toEqual([]);

    const t = await today(r);
    expect(t.actions.filter((x) => x.kind === 'cold')).toEqual([]);
    expect(t.quietSummary?.count).toBe(2);
    expect(t.quietSummary?.clients.map((c) => c.id)).toEqual([a, b]); // longest quiet first
    expect(t.quietSummary?.clients[0]).toMatchObject({ name: 'Mira Solberg', silentDays: 100 });
  });

  it('the silence of an old chat that was added is not a "deal at risk" reason', async () => {
    const r = await rep();
    for (let i = 0; i < 5; i++) { // past the volume gate: 5 clients, 20 notes
      const id = await newClient(r, `Client ${i} Vale`);
      await importChat(r, id, chat(`Client ${i} Vale`, 60 + i));
      for (let k = 0; k < 4; k++) await deps.notes.create(r.userId, { clientId: id, source: 'paste', rawText: `note ${k}`, audioKey: null, status: 'extracted' });
    }
    const quietOne = await newClient(r, 'Ines Okafor');
    await deps.clients.setLastTouched(r.userId, quietOne, ago(40));
    const risk = ((await (await fetch(`${base}/hero/risk`, { headers: r.H })).json()) as { atRisk: Array<{ clientId: string; reasons: string[] }> }).atRisk;
    expect(risk.map((x) => x.clientId)).toEqual([quietOne]); // real silence still counts
  });

  it('NEGATIVE: a client the rep has simply not contacted for a month still gets the normal alert, and is not in the summary', async () => {
    const r = await rep();
    const id = await newClient(r, 'Ines Okafor');
    await deps.clients.setLastTouched(r.userId, id, ago(40)); // real silence: nothing was added
    expect((await scan(r)).goingCold).toBe(1);
    expect(await coldAlerts(r)).toEqual([id]);
    const t = await today(r);
    expect(t.actions.some((x) => x.kind === 'cold' && x.clientId === id)).toBe(true);
    expect(t.quietSummary).toBeUndefined();
  });

  it('NEGATIVE: after the first 7 days, a chat whose client wrote 20 days ago is not calm (the alert comes when a month has passed)', async () => {
    const r = await rep(40);
    const id = await newClient(r, 'Petra Lindqvist');
    await importChat(r, id, chat('Petra Lindqvist', 20));
    expect((await deps.quiet.calmIds(r.userId)).has(id)).toBe(false);
  });

  it('in the first 7 days every chat added is calm, even one whose client wrote 5 days ago', async () => {
    const r = await rep(2);
    const id = await newClient(r, 'Petra Lindqvist');
    await importChat(r, id, chat('Petra Lindqvist', 5));
    expect((await deps.quiet.calmIds(r.userId)).has(id)).toBe(true);
    expect((await today(r)).quietSummary).toBeUndefined(); // not a month yet: nothing to list
  });

  it('normal alerts start from new activity: a note added afterwards ends the calm', async () => {
    const r = await rep();
    const id = await newClient(r, 'Mira Solberg');
    await importChat(r, id, chat('Mira Solberg', 100));
    expect((await deps.quiet.calmIds(r.userId)).has(id)).toBe(true);
    const res = await fetch(`${base}/clients/${id}/notes/paste`, { method: 'POST', headers: r.H, body: JSON.stringify({ text: 'Called Mira, she is still deciding.' }) });
    expect(res.status).toBeLessThan(300);
    expect((await deps.quiet.calmIds(r.userId)).has(id)).toBe(false);
  });

  it('the summary never lists a closed deal, and the Monday statement does not list a calm client as cooling', async () => {
    const r = await rep();
    const a = await newClient(r, 'Mira Solberg');
    const b = await newClient(r, 'Jonas Vale');
    await importChat(r, a, chat('Mira Solberg', 100));
    await importChat(r, b, chat('Jonas Vale', 60));
    await deps.clients.setLeadStatus(r.userId, b, 'done', Date.now());
    expect((await today(r)).quietSummary?.clients.map((c) => c.id)).toEqual([a]);
    const m = await deps.monday.build(r.userId, Date.now());
    expect(m.coolingClients.map((c) => c.id)).toEqual([]);
  });
});

describe('[P105-2] an import never marks a deal "looks lost"', () => {
  const infer = () => new OutcomeInferenceService({ clients: deps.clients, allUserIds: async () => [], thresholdDays: 90, observedSince: (u) => deps.quiet.observedSince(u) });

  it('a chat whose client last wrote 200 days ago leaves the deal open; the old message suggests it on the client\'s page only', async () => {
    const r = await rep();
    const id = await newClient(r, 'Mira Solberg');
    await importChat(r, id, chat('Mira Solberg', 200));
    expect(await infer().recomputeUser(r.userId, Date.now())).toEqual({ inferred: 0, reverted: 0 });
    expect((await deps.clients.findByIdForUser(r.userId, id))!.outcome).toBe('open');

    const s = (await suggestions(r)).find((x) => x.clientId === id);
    expect(s).toMatchObject({ status: 'done', outcome: 'lost', calm: true });
    expect(s!.reason).toBe('No reply in 200 days. This deal looks lost.');
    const page = (await (await fetch(`${base}/clients/${id}/overview`, { headers: r.H })).json()) as { statusSuggestion: { status: string; outcome?: string } | null };
    expect(page.statusSuggestion).toMatchObject({ status: 'done', outcome: 'lost' });
  });

  it('NEGATIVE: 90 days of silence Tovira watched still marks it, as before', async () => {
    const r = await rep(200);
    const id = await newClient(r, 'Ines Okafor');
    await deps.clients.setLastTouched(r.userId, id, ago(95));
    expect((await infer().recomputeUser(r.userId, Date.now())).inferred).toBe(1);
    expect((await deps.clients.findByIdForUser(r.userId, id))!.outcome).toBe('lost_inferred');
  });

  it('a deal marked lost because of an import (before this rule) is opened again', async () => {
    const r = await rep();
    const id = await newClient(r, 'Mira Solberg');
    await importChat(r, id, chat('Mira Solberg', 200));
    await deps.clients.setOutcome(r.userId, id, 'lost_inferred', 'inferred', Date.now());
    expect((await infer().recomputeUser(r.userId, Date.now())).reverted).toBe(1);
    expect((await deps.clients.findByIdForUser(r.userId, id))!.outcome).toBe('open');
  });

  it('NEGATIVE: a loss the rep set is never touched', async () => {
    const r = await rep();
    const id = await newClient(r, 'Mira Solberg');
    await importChat(r, id, chat('Mira Solberg', 200));
    await deps.clients.setOutcome(r.userId, id, 'lost_confirmed', 'rep', Date.now());
    await infer().recomputeUser(r.userId, Date.now());
    expect((await deps.clients.findByIdForUser(r.userId, id))!.outcome).toBe('lost_confirmed');
  });
});

describe('[P105-4] the real date everywhere', () => {
  it('moving a misfiled chat gives the right client the chat\'s date, not the day of the move', async () => {
    const r = await rep();
    const wrong = await newClient(r, 'Jonas Vale');
    const right = await newClient(r, 'Mira Solberg');
    const madeAt = await clockOf(r, wrong);
    // the rep files Mira's chat under the wrong client and confirms it
    const filed = await fetch(`${base}/clients/${wrong}/notes/import`, { method: 'POST', headers: r.H, body: JSON.stringify({ firstImportAck: true, consent: true, misfileAck: true, confirmImport: true, counterpart: 'Mira Solberg', content: chat('Mira Solberg', 80) }) });
    expect(filed.status).toBe(202);
    const note = (await deps.notes.listByClient(r.userId, wrong))[0]!;
    const res = await fetch(`${base}/notes/${note.id}/move`, { method: 'POST', headers: r.H, body: JSON.stringify({ toClientId: right }) });
    expect(res.status).toBe(200);
    expect(await clockOf(r, right)).toBe(ago(80));
    expect(await clockOf(r, wrong)).toBe(madeAt); // nothing left on it: its own first day
  });

  it('NEGATIVE: a moved typed note still counts from the moment the rep wrote it', async () => {
    const r = await rep();
    const wrong = await newClient(r, 'Jonas Vale');
    const right = await newClient(r, 'Mira Solberg');
    await fetch(`${base}/clients/${wrong}/notes/paste`, { method: 'POST', headers: r.H, body: JSON.stringify({ text: 'Met Mira at the showroom today.' }) });
    const note = (await deps.notes.listByClient(r.userId, wrong))[0]!;
    await fetch(`${base}/notes/${note.id}/move`, { method: 'POST', headers: r.H, body: JSON.stringify({ toClientId: right }) });
    expect(await clockOf(r, right)).toBe(note.createdAt);
  });

  it('a new client made from an old email thread takes the thread\'s date, not the day it was added', async () => {
    const r = await rep();
    const email = `p105-${n}@example.com`;
    const thread = [
      `From: Sam Karimi <${email}>`,
      'Date: Wed, 4 Mar 2026 09:05:00 +0000',
      'To: Layla Haddad <layla@haddad-interiors.example>',
      'Subject: Re: Showroom fit-out',
      '',
      'Hi Layla, I will send the revised quote.',
      '',
      'On Tue, 3 Mar 2026 at 16:40, Layla Haddad <layla@haddad-interiors.example> wrote:',
      '> Thanks Sam. We need the oak finish for the reception desk.',
    ].join('\n');
    const res = await fetch(`${base}/sources`, { method: 'POST', headers: { authorization: `Bearer ${r.token}`, 'content-type': 'application/octet-stream', 'x-tovira-source': encodeURIComponent(JSON.stringify({ consent: true, firstImportAck: true, clientKey: 'e:layla@haddad-interiors.example' })) }, body: Buffer.from(thread, 'utf8') });
    const body = (await res.json()) as { clientId: string };
    expect(res.status).toBe(201);
    // [P106 · owner, Prompt 99] pin moved: the client's own last email (3 Mar 16:40), not the rep's reply (4 Mar 09:05)
    expect(await clockOf(r, body.clientId)).toBe(Date.parse('2026-03-03T16:40:00Z'));
    expect((await deps.quiet.calmIds(r.userId)).has(body.clientId)).toBe(true); // and it is calm: no alert for it
  });
});
