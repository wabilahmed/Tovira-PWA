import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { createApiServer } from '../server.js';
import { buildInMemoryDeps, type TestDeps } from './test-deps.js';
import { listenForTest } from '../test-support/listen.js';
import { BulkImportService } from '../services/import/bulk-import-service.js';

/**
 * [P104 · owner, 23 Dec] "Going quiet, for chats: use the date of the client's last message in the chat, not the
 * import day." Until now importing a chat stamped the client as in touch at the moment of the import. Every chat
 * here is invented.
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
async function rep(): Promise<Rep> {
  const res = await fetch(`${base}/auth/signup`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: `p104-${++n}@example.com`, password: 'password123' }) });
  const b = (await res.json()) as { token: string; user: { id: string } };
  return { token: b.token, userId: b.user.id, H: { authorization: `Bearer ${b.token}`, 'content-type': 'application/json' } };
}
async function newClient(r: Rep, name: string): Promise<string> {
  return ((await (await fetch(`${base}/clients`, { method: 'POST', headers: r.H, body: JSON.stringify({ name }) })).json()) as { id: string }).id;
}
/** A whole-second moment `days` before now, and the same moment as an export writes it. */
const ago = (days: number): number => Math.floor((Date.now() - days * DAY) / 1000) * 1000;
const stamp = (ms: number): string => { const s = new Date(ms).toISOString(); return `[${s.slice(0, 10)}, ${s.slice(11, 19)}]`; };
const line = (ms: number, who: string, text: string): string => `${stamp(ms)} ${who}: ${text}`;
const importChat = (r: Rep, clientId: string, content: string) =>
  fetch(`${base}/clients/${clientId}/notes/import`, { method: 'POST', headers: r.H, body: JSON.stringify({ firstImportAck: true, consent: true, content }) });
const clockOf = async (r: Rep, id: string) => (await deps.clients.findByIdForUser(r.userId, id))!.lastTouchedAt;
const coldIds = async (r: Rep) => ((await (await fetch(`${base}/cold`, { headers: r.H })).json()) as { clients: Array<{ id: string }> }).clients.map((c) => c.id);

describe('[P104] going quiet, for a chat: the date of the client\'s last message, not the import day', () => {
  it('a chat added today whose client last wrote 100 days ago shows as quiet since that message', async () => {
    const r = await rep();
    const id = await newClient(r, 'Mira Solberg');
    const clientLast = ago(100);
    const res = await importChat(r, id, [
      line(ago(120), 'Mira Solberg', 'Can you send the brochure for the larger unit?'),
      line(ago(119), 'Tomas Reed', 'Sent it just now.'),
      line(clientLast, 'Mira Solberg', 'Thanks, I will look at it with my partner.'),
      line(ago(2), 'Tomas Reed', 'Hello Mira, any thoughts on the brochure?'),
    ].join('\n'));
    expect(res.status).toBe(202);
    expect(await clockOf(r, id)).toBe(clientLast);
    expect(await coldIds(r)).toContain(id); // on the going-quiet list the day it is added
  });

  it('NEGATIVE: the rep\'s own later messages do not count as contact from the client', async () => {
    const r = await rep();
    const id = await newClient(r, 'Mira Solberg');
    const clientLast = ago(60);
    const repLast = ago(1);
    await importChat(r, id, [
      line(clientLast, 'Mira Solberg', 'Let me think about the larger unit.'),
      line(ago(30), 'Tomas Reed', 'Hello Mira, just checking in.'),
      line(repLast, 'Tomas Reed', 'Hello Mira, are you still looking?'),
    ].join('\n'));
    const clock = await clockOf(r, id);
    expect(clock).toBe(clientLast);
    expect(clock).not.toBe(repLast);
    expect(Date.now() - clock).toBeGreaterThan(59 * DAY); // and not the import day
  });

  it('NEGATIVE: a client who wrote three days ago is not on the going-quiet list, and their date is that message', async () => {
    const r = await rep();
    const id = await newClient(r, 'Mira Solberg');
    const clientLast = ago(3);
    await importChat(r, id, [line(ago(4), 'Tomas Reed', 'The brochure is attached.'), line(clientLast, 'Mira Solberg', 'Got it, thank you.')].join('\n'));
    expect(await clockOf(r, id)).toBe(clientLast);
    expect(await coldIds(r)).not.toContain(id);
  });

  it('a client who had gone quiet and then wrote ten days ago moves to that message, not to today', async () => {
    const r = await rep();
    const id = await newClient(r, 'Mira Solberg');
    await deps.clients.setLastTouched(r.userId, id, ago(80));
    const clientLast = ago(10);
    await importChat(r, id, [line(ago(11), 'Tomas Reed', 'Are you still looking?'), line(clientLast, 'Mira Solberg', 'Yes, send me the new price list.')].join('\n'));
    expect(await clockOf(r, id)).toBe(clientLast);
  });

  it('NEGATIVE: an old chat never moves the date back past later contact already on record', async () => {
    const r = await rep();
    const id = await newClient(r, 'Mira Solberg');
    const note = await fetch(`${base}/clients/${id}/notes/paste`, { method: 'POST', headers: r.H, body: JSON.stringify({ text: 'Met Mira at the showroom today. She liked the larger unit.' }) });
    expect(note.status).toBe(201);
    const afterNote = await clockOf(r, id);
    await importChat(r, id, [line(ago(90), 'Mira Solberg', 'Can you send the brochure?'), line(ago(89), 'Tomas Reed', 'Sent.')].join('\n'));
    expect(await clockOf(r, id)).toBe(afterNote);
  });

  it('NEGATIVE: a client message dated in the future never gives a date in the future', async () => {
    const r = await rep();
    const id = await newClient(r, 'Mira Solberg');
    await importChat(r, id, [line(ago(5), 'Tomas Reed', 'The brochure is attached.'), line(ago(-40), 'Mira Solberg', 'Got it, thank you.')].join('\n'));
    const clock = await clockOf(r, id);
    expect(clock).toBeLessThanOrEqual(Date.now());
    expect(Date.now() - clock).toBeLessThan(60_000);
  });
});

describe('[P104] the same rule when several chats are imported at once', () => {
  it('a new client made from a chat takes the date of their last message', async () => {
    const r = await rep();
    const svc = new BulkImportService({ clients: deps.clients, notes: deps.notes, extract: async () => ({ status: 'extracted' }), concurrency: 1, allowanceAed: 45, modelId: 'claude-sonnet-5' });
    const clientLast = ago(75);
    const content = [line(clientLast, 'Mira Solberg', 'Let me think about it.'), line(ago(1), 'Tomas Reed', 'Hello Mira, any news?')].join('\n');
    const before = Date.now();
    await svc.importConfirmed(r.userId, [{ name: 'mira.txt', content }], [{ fileName: 'mira.txt', action: 'new', name: 'Mira Solberg' }], new Date().toISOString().slice(0, 10));
    const made = (await deps.clients.listByUser(r.userId)).find((c) => c.name === 'Mira Solberg')!;
    expect(made.lastTouchedAt).toBe(clientLast);
    expect(made.lastTouchedAt).toBeLessThan(before - 74 * DAY);
  });
});
