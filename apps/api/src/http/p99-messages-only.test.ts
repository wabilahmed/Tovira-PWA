import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { createApiServer } from '../server.js';
import { buildInMemoryDeps, type TestDeps } from './test-deps.js';
import { listenForTest } from '../test-support/listen.js';

/**
 * [P99 · owner, Prompt 92, 8 Dec] A rep is limited only by their messages (plan messages plus pack messages).
 *   A. There is no per-rep AI cost stop: a rep with messages left is never blocked for cost, anywhere.
 *   B. Every voice note and every typed note counts against the messages. [P101 · owner, Prompt 96, 22 Dec: 1 message
 *      per 140 characters of the text read, minimum 1, which replaces "exactly 1"; a short note is still 1.]
 *      [P104 · owner, 23 Dec: the minimum is 2, so a short note is 2.] With none
 *      left the note is still saved (nothing a rep captures is ever lost); it waits, and the rep is told so in
 *      messages, with the way to add more.
 *   C. Two daily limits guard against misuse: 50 follow-up drafts and 200 brief opens a day.
 */
let server: Server; let base: string; let deps: TestDeps;
beforeEach(async () => { deps = buildInMemoryDeps(); server = createApiServer(deps); await listenForTest(server); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`; });
afterEach(async () => { await new Promise<void>((r) => server.close(() => r())); });

const WEBM = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 5, 6, 7, 8]);
const MONEY = /AED|USD|\$|cost|spend|allowance|%/i;
async function rep(email: string, opts: { trial?: boolean } = {}) {
  const s = (await (await fetch(`${base}/auth/signup`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: 'password123', consent: true }) })).json()) as { token: string; user: { id: string } };
  if (!opts.trial) await fetch(`${base}/billing/webhook`, { method: 'POST', headers: { 'stripe-signature': 'whsec_test', 'content-type': 'application/json' }, body: JSON.stringify({ id: `evt_sub_${s.user.id}`, type: 'checkout.session.completed', userId: s.user.id }) });
  const H = { authorization: `Bearer ${s.token}`, 'content-type': 'application/json' };
  const c = (await (await fetch(`${base}/clients`, { method: 'POST', headers: H, body: JSON.stringify({ name: 'Sara Lee' }) })).json()) as { id: string };
  return { token: s.token, userId: s.user.id, clientId: c.id, H };
}
type Rep = Awaited<ReturnType<typeof rep>>;
const line = (i: number, body: string) => `[2026-01-${String(1 + (i % 28)).padStart(2, '0')}, ${String(8 + (i % 12)).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}:00] ${i % 2 ? 'Alex Rep' : 'Sara Lee'}: ${body}`;
const exportOf = (n: number) => Array.from({ length: n }, (_, i) => line(i, `message number ${i}`)).join('\n');
const importChat = (r: Rep, n: number) => fetch(`${base}/clients/${r.clientId}/notes/import`, { method: 'POST', headers: { authorization: `Bearer ${r.token}`, 'content-type': 'application/octet-stream', 'X-Tovira-Consent': '1', 'X-Tovira-First-Import-Ack': '1', 'X-Tovira-Confirm-Import': '1' }, body: exportOf(n) });
const paste = (r: Rep, text = 'Met Sara. She wants a quote by Friday.') => fetch(`${base}/clients/${r.clientId}/notes/paste`, { method: 'POST', headers: r.H, body: JSON.stringify({ text }) });
const voice = (r: Rep) => fetch(`${base}/clients/${r.clientId}/notes/voice`, { method: 'POST', headers: { authorization: `Bearer ${r.token}`, 'content-type': 'audio/webm' }, body: WEBM });
const used = async (r: Rep) => (await deps.allowanceStatus.status(r.userId)).messagesUsed;
const useMessages = async (r: Rep, n: number) => { expect(await deps.allowanceStatus.chargeMessages(r.userId, `seed-${r.userId}-${n}`, n)).toBe(true); };
const statusOf = async (r: Rep) => (await (await fetch(`${base}/allowance/status`, { headers: r.H })).json()) as Record<string, unknown>;
const processing = async (r: Rep) => ((await (await fetch(`${base}/processing`, { headers: r.H })).json()) as { items: Array<{ noteId: string; kind: string; state: string; hold?: string }> }).items;

describe('[P99-A] no per-rep AI cost stop: a rep with messages left is never blocked for cost', () => {
  it('a rep whose AI cost is far past the old line can still import a chat, add a note, add a voice note and open a brief', async () => {
    const r = await rep('a1@x.io');
    await deps.exhaustAllowance(r.userId); // the old AED line, reached
    await deps.spend.recordAed(r.userId, 'import', 500); // and the recorded cost far past it

    expect((await statusOf(r)).exhausted).toBe(false);
    expect((await importChat(r, 40)).status).toBeLessThan(300);
    expect((await paste(r)).status).toBe(201);
    expect((await voice(r)).status).toBe(201);
    await deps.runSweep(3);
    const notes = await deps.notes.listByClient(r.userId, r.clientId);
    expect(notes).toHaveLength(3);
    expect(notes.map((n) => n.status)).toEqual(['extracted', 'extracted', 'extracted']); // read, not held back
    expect((await processing(r)).some((i) => i.state === 'held')).toBe(false);
    expect((await fetch(`${base}/clients/${r.clientId}/brief`, { headers: r.H })).status).toBe(200);
  });
  it('a follow-up draft is not refused for cost either', async () => {
    const r = await rep('a2@x.io');
    const note = (await (await paste(r)).json()) as { id: string };
    await deps.runSweep();
    await deps.exhaustAllowance(r.userId);
    expect((await fetch(`${base}/notes/${note.id}/follow-up`, { method: 'POST', headers: r.H })).status).toBe(200);
  });
  it('NEGATIVE: no response a rep can get names an AI allowance or a cost', async () => {
    const r = await rep('a3@x.io');
    await deps.exhaustAllowance(r.userId);
    const s = JSON.stringify(await statusOf(r));
    expect(s).not.toMatch(/allowance_exhausted/);
    const res = await importChat(r, 20);
    expect(res.status).not.toBe(402);
  });
});

// [P104 · owner, 23 Dec] Pin moved: "every email thread, call transcript, typed note and voice note uses at least 2 messages. Chats unchanged."
describe('[P99-B] every typed note and every voice note counts against the messages, at least 2 each', () => {
  // [P104 · owner, 23 Dec] Pin moved: "every email thread, call transcript, typed note and voice note uses at least 2 messages. Chats unchanged."
  it('a short typed note takes exactly 2', async () => {
    const r = await rep('b1@x.io');
    expect((await paste(r)).status).toBe(201);
    await deps.runSweep();
    expect(await used(r)).toBe(2);
    await deps.runSweep(); // read once, counted once
    expect(await used(r)).toBe(2);
  });
  // [P104 · owner, 23 Dec] Pin moved: "every email thread, call transcript, typed note and voice note uses at least 2 messages. Chats unchanged."
  it('a short voice note takes exactly 2', async () => {
    const r = await rep('b2@x.io');
    expect((await voice(r)).status).toBe(201);
    await deps.runSweep(3);
    expect(await used(r)).toBe(2);
  });
  // [P101 · owner, Prompt 96, 22 Dec] pin moved: the owner replaced "every typed note and voice note counts as 1 message"
  // with 1 message per 140 characters of the text read (rounded up, minimum 1), and replaced the 5,000-character note
  // limit with a cap of 3,000 messages (420,000 characters) an item.
  // [P104 · owner, 23 Dec] Pin moved: "every email thread, call transcript, typed note and voice note uses at least 2 messages. Chats unchanged."
  it('a short typed note and a short voice note take 2 each; a 4,000-character typed note takes 29, not 2', async () => {
    const r = await rep('b3@x.io');
    await paste(r); await paste(r, 'x'.repeat(4000)); await voice(r);
    await deps.runSweep(3);
    expect(await used(r)).toBe(2 + 29 + 2);
  });
  // [P104 · owner, 23 Dec] Pin moved: "every email thread, call transcript, typed note and voice note uses at least 2 messages. Chats unchanged."
  it('a chat still counts the messages read from it (240, one each), and a note beside it 2 more', async () => {
    const r = await rep('b4@x.io');
    expect((await importChat(r, 240)).status).toBeLessThan(300);
    await paste(r);
    await deps.runSweep(3);
    expect(await used(r)).toBe(242);
  });
  it('NEGATIVE: with no messages left a note is still saved, is not read, is not counted, and waits for messages', async () => {
    const r = await rep('b5@x.io');
    await useMessages(r, 10_000);
    const res = await paste(r);
    expect(res.status).toBe(201); // saved: nothing a rep captures is lost
    const v = await voice(r);
    expect(v.status).toBe(201);
    await deps.runSweep(3);
    expect(await used(r)).toBe(10_000);
    const notes = await deps.notes.listByClient(r.userId, r.clientId);
    // the typed note waits to be read; the voice note waits untranscribed (its recording is kept)
    expect(notes.map((n) => n.status).sort()).toEqual(['pending_extraction', 'pending_transcription']);
    expect(notes.every((n) => n.sweepAttempts === 0)).toBe(true);
    const items = await processing(r);
    expect(items).toHaveLength(2);
    expect(items.every((i) => i.state === 'held' && i.hold === 'messages')).toBe(true);
  });
  // [P104 · owner, 23 Dec] "every email thread, call transcript, typed note and voice note uses at least 2 messages.
  // Chats unchanged." So 1 message left is not enough for a note: it waits exactly as it does with none left.
  it('[P104] NEGATIVE: with 1 message left a short note and a short voice note still wait (each needs 2); nothing is read or counted', async () => {
    const r = await rep('b5c@x.io');
    await useMessages(r, 9_999);
    expect((await paste(r)).status).toBe(201);
    expect((await voice(r)).status).toBe(201);
    for (let i = 0; i < 4; i++) await deps.runSweep(3);
    expect(await used(r)).toBe(9_999);
    const notes = await deps.notes.listByClient(r.userId, r.clientId);
    expect(notes.map((n) => n.status).sort()).toEqual(['pending_extraction', 'pending_transcription']); // the voice note is not even transcribed
    expect(notes.every((n) => n.sweepAttempts === 0)).toBe(true);
    const items = await processing(r);
    expect(items).toHaveLength(2);
    expect(items.every((i) => i.state === 'held' && i.hold === 'messages')).toBe(true);
  });
  it('NEGATIVE: a waiting note keeps waiting however many times the background pass runs; it is never marked as failed', async () => {
    const r = await rep('b5b@x.io');
    await useMessages(r, 10_000);
    await paste(r);
    await voice(r);
    for (let i = 0; i < 8; i++) await deps.runSweep();
    const notes = await deps.notes.listByClient(r.userId, r.clientId);
    expect(notes.map((n) => n.status).sort()).toEqual(['pending_extraction', 'pending_transcription']);
    expect((await processing(r)).every((i) => i.state === 'held' && i.hold === 'messages')).toBe(true);
  });
  // [P104 · owner, 23 Dec] Pin moved: "every email thread, call transcript, typed note and voice note uses at least 2 messages. Chats unchanged."
  it('the waiting note is read as soon as the rep adds messages, and takes 2', async () => {
    const r = await rep('b6@x.io');
    await useMessages(r, 10_000);
    await paste(r);
    await deps.runSweep();
    await fetch(`${base}/billing/webhook`, { method: 'POST', headers: { 'stripe-signature': 'whsec_test', 'content-type': 'application/json' }, body: JSON.stringify({ id: 'evt_pack_b6', type: 'checkout.session.completed', mode: 'payment', userId: r.userId, topUpOptionId: ((await statusOf(r)).options as Array<{ id: string }>)[0]!.id }) });
    await deps.runSweep();
    expect((await deps.notes.listByClient(r.userId, r.clientId))[0]!.status).toBe('extracted');
    expect(await used(r)).toBe(10_002);
  });
  it('a rep with none left is told so in messages, with the way to add more, never in money', async () => {
    const r = await rep('b7@x.io');
    await useMessages(r, 10_000);
    const s = await statusOf(r);
    expect(s).toMatchObject({ exhausted: true, messagesExhausted: true, messagesLeft: 0, canTopUp: true });
    expect((s.options as unknown[]).length).toBeGreaterThan(0);
    const b = (await (await importChat(r, 5)).json()) as { error: string; message: string };
    expect(b.error).toBe('out_of_messages');
    expect(b.message).toMatch(/^You've read your 10,000 messages this month\. Resets \d{1,2} [A-Z][a-z]{2}\. Add more messages to import it now\.$/);
    expect(b.message).not.toMatch(MONEY);
  });
  // [P104 · owner, 23 Dec] Pin moved: "every email thread, call transcript, typed note and voice note uses at least 2 messages. Chats unchanged."
  it('a held note ("Add a note") is a typed note: a short one takes exactly 2; NEGATIVE: with none left it is refused in messages and not read', async () => {
    const r = await rep('b9@x.io');
    const add = () => fetch(`${base}/captures`, { method: 'POST', headers: r.H, body: JSON.stringify({ clientId: r.clientId, statement: 'Sara wants the quote by Friday.' }) });
    expect((await add()).status).toBe(201);
    expect(await used(r)).toBe(2);
    await useMessages(r, 9_998);
    const res = await add();
    expect(res.status).toBe(402);
    const b = (await res.json()) as { error: string; message: string };
    expect(b).toMatchObject({ error: 'out_of_messages', message: "You have no messages left, so Tovira can't read this note yet. Add more messages to add it now." });
    expect(b.message).not.toMatch(MONEY);
    expect(((await (await fetch(`${base}/captures`, { headers: r.H })).json()) as { captures: unknown[] }).captures).toHaveLength(1); // the refused one was not stored
    expect(await used(r)).toBe(10_000);
  });
  // [P104 · owner, 23 Dec] "every email thread, call transcript, typed note and voice note uses at least 2 messages.
  // Chats unchanged." A held note is read at once, so with 1 left it is refused, as it is with none left.
  it('[P104] a held note with exactly 2 left is read and takes 2; NEGATIVE: with 1 left it is refused, not stored and not counted', async () => {
    const add = (r: Rep) => fetch(`${base}/captures`, { method: 'POST', headers: r.H, body: JSON.stringify({ clientId: r.clientId, statement: 'Sara wants the quote by Friday.' }) });
    const r = await rep('b9b@x.io');
    await useMessages(r, 9_998);
    expect((await add(r)).status).toBe(201);
    expect(await used(r)).toBe(10_000);

    const r2 = await rep('b9c@x.io');
    await useMessages(r2, 9_999);
    const res = await add(r2);
    expect(res.status).toBe(402);
    const b = (await res.json()) as { error: string; message: string; messagesLeft: number };
    expect(b.error).toBe('out_of_messages');
    expect(b.message).not.toMatch(MONEY);
    // with 1 left, "You have no messages left" would be untrue: it says what the note needs and what is left
    expect(b.message).toMatch(/^This note needs 2 messages and you have 1 left, so Tovira can't read it yet\. /);
    expect(b.message).not.toMatch(/no messages left/);
    expect(b.messagesLeft).toBe(1);
    expect(((await (await fetch(`${base}/captures`, { headers: r2.H })).json()) as { captures: unknown[] }).captures).toHaveLength(0);
    expect(await used(r2)).toBe(9_999);
  });
  // [P101 · owner, Prompt 96, 22 Dec] pin moved: the owner replaced "every typed note and voice note counts as 1 message"
  // with 1 message per 140 characters of the text read (rounded up, minimum 1), and replaced the 5,000-character note
  // limit with a cap of 3,000 messages (420,000 characters) an item.
  // (Before: 5,000 characters saved, 5,001 refused as "This looks like a whole chat".) Nothing is lost: over the cap
  // the server stores nothing and says so kindly; the app keeps the text.
  it('a typed note of 5,001 characters is saved and takes 36; NEGATIVE: 420,001 characters are refused kindly, nothing is stored or counted', async () => {
    const r = await rep('b8@x.io');
    expect((await paste(r, 'x'.repeat(5001))).status).toBe(201);
    const res = await paste(r, 'y'.repeat(420_001));
    expect(res.status).toBe(413);
    const b = (await res.json()) as { error: string; message: string; maxChars: number };
    expect(b).toEqual({ error: 'item_too_long', maxChars: 420_000, message: 'This is longer than Tovira can read in one go. Your text is still here. Split it into two or more parts and add each one.' });
    expect(b.message).not.toMatch(MONEY);
    expect(await deps.notes.listByClient(r.userId, r.clientId)).toHaveLength(1);
    await deps.runSweep();
    expect(await used(r)).toBe(36);
  });
  it('NEGATIVE: a longer note that already exists is untouched: still there, still read', async () => {
    const r = await rep('b8b@x.io');
    const old = await deps.notes.create(r.userId, { clientId: r.clientId, source: 'paste', rawText: 'Sara wants the quote by Friday. '.repeat(1000), audioKey: null, status: 'pending_extraction' });
    expect(old.rawText!.length).toBeGreaterThan(5000);
    await deps.runSweep();
    const after = (await deps.notes.findByIdForUser(r.userId, old.id))!;
    expect(after.status).toBe('extracted');
    expect(after.rawText).toBe(old.rawText);
  });
  // [P101 · owner, Prompt 96, 22 Dec] pin moved: the owner replaced "every typed note and voice note counts as 1 message"
  // with 1 message per 140 characters of the text read (rounded up, minimum 1), and replaced the 5,000-character note
  // limit with a cap of 3,000 messages (420,000 characters) an item.
  it('a held note has the same cap: 420,001 characters are refused, nothing counted', async () => {
    const r = await rep('b8c@x.io');
    const res = await fetch(`${base}/captures`, { method: 'POST', headers: r.H, body: JSON.stringify({ clientId: r.clientId, statement: 'x'.repeat(420_001) }) });
    expect(res.status).toBe(413);
    expect(((await res.json()) as { error: string }).error).toBe('item_too_long');
    expect(await used(r)).toBe(0);
  });
  it('NEGATIVE: a voice note is not held to the character limit; its limit stays 10 minutes', async () => {
    const r = await rep('b8d@x.io');
    expect((await voice(r)).status).toBe(201);
    const big = new Uint8Array(11_000_001); big.set(WEBM);
    const res = await fetch(`${base}/clients/${r.clientId}/notes/voice`, { method: 'POST', headers: { authorization: `Bearer ${r.token}`, 'content-type': 'audio/webm' }, body: big });
    expect(res.status).toBe(413);
    expect(((await res.json()) as { message: string }).message).toBe('This recording is over the 10-minute limit for a voice note.');
  });
});

describe('[P99-C] daily limits: 50 follow-up drafts and 200 brief opens a day', () => {
  it('the 50th draft works; NEGATIVE: the 51st is refused kindly and says it resets tomorrow', async () => {
    const r = await rep('c1@x.io');
    const note = (await (await paste(r)).json()) as { id: string };
    await deps.runSweep();
    const draft = () => fetch(`${base}/notes/${note.id}/follow-up`, { method: 'POST', headers: r.H });
    for (let i = 0; i < 50; i++) expect((await draft()).status).toBe(200);
    const res = await draft();
    expect(res.status).toBe(429);
    const b = (await res.json()) as { error: string; message: string };
    expect(b).toEqual({ error: 'daily_limit', message: "You've drafted 50 follow-ups today, the most for one day. It resets tomorrow." });
    expect(b.message).not.toMatch(MONEY);
  });
  it('the 200th brief opens; NEGATIVE: the 201st is refused kindly and says it resets tomorrow', async () => {
    const r = await rep('c2@x.io');
    const open = () => fetch(`${base}/clients/${r.clientId}/brief`, { headers: r.H });
    for (let i = 0; i < 200; i++) expect((await open()).status).toBe(200);
    const res = await open();
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ error: 'daily_limit', message: "You've opened 200 briefs today, the most for one day. It resets tomorrow." });
  });
  it('NEGATIVE: one rep reaching the limit does not stop another rep', async () => {
    const r = await rep('c3@x.io');
    const other = await rep('c4@x.io');
    for (let i = 0; i < 200; i++) await fetch(`${base}/clients/${r.clientId}/brief`, { headers: r.H });
    expect((await fetch(`${base}/clients/${r.clientId}/brief`, { headers: r.H })).status).toBe(429);
    expect((await fetch(`${base}/clients/${other.clientId}/brief`, { headers: other.H })).status).toBe(200);
  });
});
