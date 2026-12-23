import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { createApiServer } from '../server.js';
import { buildInMemoryDeps, type TestDeps } from './test-deps.js';
import { listenForTest } from '../test-support/listen.js';
import { StubTranscriber } from '../adapters/transcription/stub.js';

/**
 * [P101 · owner, Prompt 96, 22 Dec] The counting rule, end to end: a typed note and a voice note count 1 message per
 * 140 characters of the text Tovira reads (rounded up, minimum 2 [P104 · owner, 23 Dec; it said 1]); one item uses at most 3,000 messages; the same
 * content added twice is not counted twice; a read the rep cannot cover never starts, it waits.
 */
let server: Server; let base: string; let deps: TestDeps;
const start = async (transcript = 'clear transcript') => { deps = buildInMemoryDeps({}, { transcriber: new StubTranscriber(transcript) }); server = createApiServer(deps); await listenForTest(server); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`; };
beforeEach(async () => { await start(); });
afterEach(async () => { await new Promise<void>((r) => server.close(() => r())); });

const WEBM = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 5, 6, 7, 8]);
async function rep(email: string) {
  const s = (await (await fetch(`${base}/auth/signup`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: 'password123', consent: true }) })).json()) as { token: string; user: { id: string } };
  await fetch(`${base}/billing/webhook`, { method: 'POST', headers: { 'stripe-signature': 'whsec_test', 'content-type': 'application/json' }, body: JSON.stringify({ id: `evt_sub_${s.user.id}`, type: 'checkout.session.completed', userId: s.user.id }) });
  const H = { authorization: `Bearer ${s.token}`, 'content-type': 'application/json' };
  const c = (await (await fetch(`${base}/clients`, { method: 'POST', headers: H, body: JSON.stringify({ name: 'Layla Haddad' }) })).json()) as { id: string };
  return { token: s.token, userId: s.user.id, clientId: c.id, H };
}
type Rep = Awaited<ReturnType<typeof rep>>;
// invented words, no digits and nothing the redaction or the screen would touch
const words = (n: number): string => 'Layla wants a quiet street and a garden for the dog. '.repeat(Math.ceil(n / 52)).slice(0, n - 1) + '.';
const paste = (r: Rep, text: string) => fetch(`${base}/clients/${r.clientId}/notes/paste`, { method: 'POST', headers: r.H, body: JSON.stringify({ text }) });
const voice = (r: Rep) => fetch(`${base}/clients/${r.clientId}/notes/voice`, { method: 'POST', headers: { authorization: `Bearer ${r.token}`, 'content-type': 'audio/webm' }, body: WEBM });
const used = async (r: Rep) => (await deps.allowanceStatus.status(r.userId)).messagesUsed;
const useMessages = async (r: Rep, n: number) => { expect(await deps.allowanceStatus.chargeMessages(r.userId, `seed-${r.userId}-${n}`, n)).toBe(true); };
const processing = async (r: Rep) => ((await (await fetch(`${base}/processing`, { headers: r.H })).json()) as { items: Array<{ noteId: string; kind: string; state: string; hold?: string; messageCount?: number }> }).items;

describe('[P101] a typed note counts 1 message per 140 characters', () => {
  // [P104 · owner, 23 Dec] Pin moved: "every email thread, call transcript, typed note and voice note uses at least 2 messages. Chats unchanged."
  it('139, 140, 141 and 280 characters take 2; 281 take 3', async () => {
    for (const [n, want] of [[139, 2], [140, 2], [141, 2], [280, 2], [281, 3]] as const) {
      const r = await rep(`t${n}@x.io`);
      expect(words(n)).toHaveLength(n);
      expect((await paste(r, words(n))).status).toBe(201);
      await deps.runSweep();
      expect(await used(r)).toBe(want);
      await deps.runSweep(); // read once, counted once
      expect(await used(r)).toBe(want);
    }
  });
  it('NEGATIVE: a long typed note no longer takes 1: 4,000 characters take 29', async () => {
    const r = await rep('long@x.io');
    expect((await paste(r, words(4_000))).status).toBe(201);
    await deps.runSweep();
    expect(await used(r)).toBe(29);
  });
  it('the 5,000-character limit is gone: a 6,000-character note is saved and read', async () => {
    const r = await rep('six@x.io');
    expect((await paste(r, words(6_000))).status).toBe(201);
    await deps.runSweep();
    expect(await used(r)).toBe(43);
    expect((await deps.notes.listByClient(r.userId, r.clientId))[0]!.status).toBe('extracted');
  });
});

describe('[P101] one item uses at most 3,000 messages (420,000 characters)', () => {
  it('a 420,000-character item is saved and counts exactly 3,000', async () => {
    const r = await rep('cap@x.io');
    expect((await paste(r, words(420_000))).status).toBe(201);
    await deps.runSweep();
    expect(await used(r)).toBe(3_000);
  });
  it('NEGATIVE: one character over is refused kindly, nothing is stored or counted, and the rep is offered to split it', async () => {
    const r = await rep('over@x.io');
    const res = await paste(r, words(420_001));
    expect(res.status).toBe(413);
    const b = (await res.json()) as { error: string; message: string; maxChars: number };
    expect(b).toMatchObject({ error: 'item_too_long', maxChars: 420_000, message: 'This is longer than Tovira can read in one go. Your text is still here. Split it into two or more parts and add each one.' });
    expect(await deps.notes.listByClient(r.userId, r.clientId)).toHaveLength(0);
    expect(await used(r)).toBe(0);
  });
});

describe('[P101] a voice note counts the characters of its transcript', () => {
  it('a 700-character transcript takes 5, counted after transcription and before the read', async () => {
    await new Promise<void>((r) => server.close(() => r()));
    await start(words(700));
    const r = await rep('v1@x.io');
    expect((await voice(r)).status).toBe(201);
    expect(await used(r)).toBe(0); // nothing is counted before the transcript exists
    await deps.runSweep(3);
    expect(await used(r)).toBe(5);
  });
  it('NEGATIVE: transcribed, but not enough messages left for it: it is not read, not counted, and waits; the count is shown', async () => {
    await new Promise<void>((r) => server.close(() => r()));
    await start(words(700));
    const r = await rep('v2@x.io');
    await useMessages(r, 9_997); // 3 left; the voice note needs 5
    expect((await voice(r)).status).toBe(201);
    await deps.runSweep(4);
    expect(await used(r)).toBe(9_997);
    const [n] = await deps.notes.listByClient(r.userId, r.clientId);
    expect(n!.status).toBe('pending_extraction'); // transcribed, kept, unread
    const attempts = n!.sweepAttempts; // the transcription pass; waiting for messages adds none
    for (let i = 0; i < 8; i++) await deps.runSweep();
    const [later] = await deps.notes.listByClient(r.userId, r.clientId);
    expect(later!.status).toBe('pending_extraction'); // never marked as failed, however long it waits
    expect(later!.sweepAttempts).toBe(attempts);
    const items = await processing(r);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ state: 'held', hold: 'messages', messageCount: 5 });
  });
  it('NEGATIVE: the 10-minute limit on a voice note stays', async () => {
    const r = await rep('v3@x.io');
    const big = new Uint8Array(11_000_001); big.set([0x1a, 0x45, 0xdf, 0xa3]);
    const res = await fetch(`${base}/clients/${r.clientId}/notes/voice`, { method: 'POST', headers: { authorization: `Bearer ${r.token}`, 'content-type': 'audio/webm' }, body: big });
    expect(res.status).toBe(413);
  });
});

describe('[P101] a read the rep cannot cover never starts', () => {
  it('a 300-character note (3 messages) with 2 left waits; NEGATIVE: with 3 left it is read', async () => {
    const r = await rep('w1@x.io');
    await useMessages(r, 9_998);
    expect((await paste(r, words(300))).status).toBe(201); // saved: nothing a rep captures is lost
    await deps.runSweep(2);
    expect(await used(r)).toBe(9_998);
    expect((await deps.notes.listByClient(r.userId, r.clientId))[0]!.status).toBe('pending_extraction');
    expect((await processing(r))[0]).toMatchObject({ state: 'held', hold: 'messages', messageCount: 3 });

    const r2 = await rep('w2@x.io');
    await useMessages(r2, 9_997);
    await paste(r2, words(300));
    await deps.runSweep(2);
    expect(await used(r2)).toBe(10_000);
    expect((await deps.notes.listByClient(r2.userId, r2.clientId))[0]!.status).toBe('extracted');
  });
  // [P104 · owner, 23 Dec] "every email thread, call transcript, typed note and voice note uses at least 2 messages.
  // Chats unchanged." The count shown while it waits is the count taken when it is read.
  it('[P104] a short note (2 messages) with 2 left is read; NEGATIVE: with 1 left it waits, unread and uncounted, and shows 2', async () => {
    const r = await rep('w3@x.io');
    await useMessages(r, 9_998);
    expect((await paste(r, 'Called Layla, no answer.')).status).toBe(201);
    await deps.runSweep(2);
    expect(await used(r)).toBe(10_000);
    expect((await deps.notes.listByClient(r.userId, r.clientId))[0]!.status).toBe('extracted');

    const r2 = await rep('w4@x.io');
    await useMessages(r2, 9_999);
    expect((await paste(r2, 'Called Layla, no answer.')).status).toBe(201); // saved: nothing a rep captures is lost
    for (let i = 0; i < 4; i++) await deps.runSweep();
    expect(await used(r2)).toBe(9_999);
    const [n] = await deps.notes.listByClient(r2.userId, r2.clientId);
    expect(n!.status).toBe('pending_extraction');
    expect(n!.sweepAttempts).toBe(0);
    expect((await processing(r2))[0]).toMatchObject({ state: 'held', hold: 'messages', messageCount: 2 });
  });
});

describe('[P101] the same content added twice is not counted twice', () => {
  it('the same typed note again for the same client: told it is already there, stored once, counted once', async () => {
    const r = await rep('d1@x.io');
    const text = words(300);
    const first = (await (await paste(r, text)).json()) as { id: string };
    await deps.runSweep();
    const again = await paste(r, `  ${text}\n`); // the same words, pasted again with stray space
    expect(again.status).toBe(200);
    expect(await again.json()).toMatchObject({ duplicate: true, id: first.id });
    await deps.runSweep();
    expect(await deps.notes.listByClient(r.userId, r.clientId)).toHaveLength(1);
    expect(await used(r)).toBe(3);
  });
  it('NEGATIVE: different words are a new note; the same words for ANOTHER client are a new note', async () => {
    const r = await rep('d2@x.io');
    await paste(r, words(300));
    expect((await paste(r, words(301))).status).toBe(201);
    const other = (await (await fetch(`${base}/clients`, { method: 'POST', headers: r.H, body: JSON.stringify({ name: 'Omar Aziz' }) })).json()) as { id: string };
    expect((await fetch(`${base}/clients/${other.id}/notes/paste`, { method: 'POST', headers: r.H, body: JSON.stringify({ text: words(300) }) })).status).toBe(201);
    await deps.runSweep();
    expect(await used(r)).toBe(3 + 3 + 3);
  });
});

describe('[P101] a short note may be a real repeat', () => {
  // [P104 · owner, 23 Dec] Pin moved: "every email thread, call transcript, typed note and voice note uses at least 2 messages. Chats unchanged."
  it('NEGATIVE: the same short note (140 characters or fewer) twice is kept twice and counted twice, 2 each', async () => {
    const r = await rep('d3@x.io');
    expect((await paste(r, 'Called Layla, no answer.')).status).toBe(201);
    expect((await paste(r, 'Called Layla, no answer.')).status).toBe(201);
    await deps.runSweep();
    expect(await deps.notes.listByClient(r.userId, r.clientId)).toHaveLength(2);
    expect(await used(r)).toBe(4);
  });
});

describe('[P101] a held note ("Add a note") counts the same way', () => {
  it('a 150-character statement takes 2', async () => {
    const r = await rep('h1@x.io');
    const statement = words(150);
    expect((await fetch(`${base}/captures`, { method: 'POST', headers: r.H, body: JSON.stringify({ clientId: r.clientId, statement }) })).status).toBe(201);
    expect(await used(r)).toBe(2);
  });
});
