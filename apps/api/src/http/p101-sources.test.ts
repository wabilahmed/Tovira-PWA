import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { createApiServer } from '../server.js';
import { buildInMemoryDeps, type TestDeps } from './test-deps.js';
import { listenForTest } from '../test-support/listen.js';

/**
 * [P101 · owner, Prompt 96, 22 Dec] Emails and call transcripts, end to end through the API. Invented people only.
 * Rules that cannot be broken: never guess who is the client or the rep; never guess a date; never join a person to
 * an existing client by name alone; the sensitive screen runs before the AI; the same content is not counted twice.
 */
let server: Server; let base: string; let deps: TestDeps;
beforeEach(async () => { deps = buildInMemoryDeps(); server = createApiServer(deps); await listenForTest(server); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`; });
afterEach(async () => { await new Promise<void>((r) => server.close(() => r())); });

async function rep(email = 'sam@northwind.example') {
  const s = (await (await fetch(`${base}/auth/signup`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: 'password123', consent: true }) })).json()) as { token: string; user: { id: string } };
  await fetch(`${base}/billing/webhook`, { method: 'POST', headers: { 'stripe-signature': 'whsec_test', 'content-type': 'application/json' }, body: JSON.stringify({ id: `evt_sub_${s.user.id}`, type: 'checkout.session.completed', userId: s.user.id }) });
  return { token: s.token, userId: s.user.id, H: { authorization: `Bearer ${s.token}`, 'content-type': 'application/json' } };
}
type Rep = Awaited<ReturnType<typeof rep>>;
type Json = Record<string, unknown>;
const send = async (r: Rep, path: '/sources/preview' | '/sources', content: string | Uint8Array, meta: Json = {}) => {
  const res = await fetch(`${base}${path}`, { method: 'POST', headers: { authorization: `Bearer ${r.token}`, 'content-type': 'application/octet-stream', 'x-tovira-source': encodeURIComponent(JSON.stringify(meta)) }, body: typeof content === 'string' ? Buffer.from(content, 'utf8') : content });
  return { status: res.status, body: (await res.json()) as Json };
};
const OK = { consent: true, firstImportAck: true };
const used = async (r: Rep) => (await deps.allowanceStatus.status(r.userId)).messagesUsed;
const newClient = async (r: Rep, name: string, email?: string) => ((await (await fetch(`${base}/clients`, { method: 'POST', headers: r.H, body: JSON.stringify({ name, ...(email ? { email } : {}) }) })).json()) as { id: string }).id;

// a three-email thread, pasted as the last reply (Gmail style), with a copied-in person, a signature and a footer
const THREAD = [
  'From: Sam Karimi <sam@northwind.example>',
  'Date: Wed, 4 Nov 2026 09:05:00 +0400',
  'To: Layla Haddad <layla@haddad-interiors.example>',
  'Cc: Karim Haddad <karim@haddad-interiors.example>',
  'Subject: Re: Showroom fit-out',
  '',
  'Hi Layla, I will send the revised quote by Thursday 12 November.',
  '',
  'Best regards,',
  'Sam Karimi',
  'Northwind Fit-Outs',
  '',
  'This email and any attachments are confidential and intended only for the addressee.',
  '',
  'On Tue, 3 Nov 2026 at 16:40, Layla Haddad <layla@haddad-interiors.example> wrote:',
  '> Thanks Sam. We need the oak finish for the reception desk, and the budget cannot go above the figure we agreed.',
  '>',
  '> On Tue, 3 Nov 2026 at 09:14, Sam Karimi <sam@northwind.example> wrote:',
  '> > Hi Layla, good to meet you yesterday. Which finish would you like for the reception desk?',
].join('\n');
const L = 'e:layla@haddad-interiors.example'; const S = 'e:sam@northwind.example'; const K = 'e:karim@haddad-interiors.example';

describe('[P101-B] an email thread', () => {
  it('the preview says what it is, who is in it, what to answer and what it will use; nothing is stored', async () => {
    const r = await rep();
    const p = await send(r, '/sources/preview', THREAD);
    expect(p.status).toBe(200);
    expect(p.body.kind).toBe('email');
    expect((p.body.emails as Json[]).map((e) => [e.from, e.sentAt])).toEqual([['Sam Karimi', '2026-11-03T09:14'], ['Layla Haddad', '2026-11-03T16:40'], ['Sam Karimi', '2026-11-04T09:05']]);
    const people = p.body.participants as Json[];
    expect(people.find((x) => x.key === S)).toMatchObject({ isYou: true, wrote: 2 });
    expect(people.find((x) => x.key === K)).toMatchObject({ copiedOnly: true, wrote: 0 });
    expect(p.body.questions).toEqual([{ kind: 'client' }]); // the rep is recognised by their sign-in address; every email is dated
    expect(p.body.line).toMatch(/^This will use about \d+ messages?\. You have 10,000 left\.$/);
    expect(await deps.clients.listByUser(r.userId)).toHaveLength(0);
    expect(await used(r)).toBe(0);
  });
  it('quoted replies are counted once; signatures and legal footers are not counted', async () => {
    const r = await rep();
    const p = await send(r, '/sources/preview', THREAD);
    // the three emails' own words are about 280 characters: 2 or 3 messages, far less than the pasted text (about 900)
    expect(p.body.messages).toBeLessThanOrEqual(3);
    expect(Math.ceil(THREAD.length / 140)).toBeGreaterThan(5);
  });
  it('stored with each email\'s own sender and date; read; a promise is the rep\'s only because the rep wrote it', async () => {
    const r = await rep();
    const c = await send(r, '/sources', THREAD, { ...OK, clientKey: L });
    expect(c.status).toBe(201);
    expect(c.body).toMatchObject({ clientName: 'Layla Haddad', added: 3, skipped: 0 });
    const [client] = await deps.clients.listByUser(r.userId);
    expect(client).toMatchObject({ name: 'Layla Haddad', email: 'layla@haddad-interiors.example' });
    const [note] = await deps.notes.listByClient(r.userId, client!.id);
    expect(note!.source).toBe('email');
    expect(note!.messages!.map((m) => [m.sender, m.sentAt, m.role])).toEqual([['Sam Karimi', '2026-11-03T09:14', 'rep'], ['Layla Haddad', '2026-11-03T16:40', 'client'], ['Sam Karimi', '2026-11-04T09:05', 'rep']]);
    expect(note!.messages![2]!.body).toBe('Hi Layla, I will send the revised quote by Thursday 12 November.');
    expect(JSON.stringify(note!.messages)).not.toMatch(/confidential|Best regards|Northwind Fit-Outs/);
    await deps.runSweep();
    expect((await deps.notes.findByIdForUser(r.userId, note!.id))!.status).toBe('extracted');
    expect(await used(r)).toBe(c.body.messages);
  });
  it('NEGATIVE: without the rep saying who the client is, nothing is stored', async () => {
    const r = await rep();
    const c = await send(r, '/sources', THREAD, OK);
    expect(c.status).toBe(409);
    expect(c.body).toMatchObject({ error: 'answer_needed', question: 'client_needed', message: 'Choose who the client is.' });
    expect(await deps.clients.listByUser(r.userId)).toHaveLength(0);
  });
  it('NEGATIVE: a person who was only copied in cannot be chosen as the client', async () => {
    const r = await rep();
    const c = await send(r, '/sources', THREAD, { ...OK, clientKey: K });
    expect(c.status).toBe(409);
    expect(await deps.clients.listByUser(r.userId)).toHaveLength(0);
  });
  it('NEGATIVE: a rep whose sign-in address is not in the thread is asked which one they are; never guessed', async () => {
    const r = await rep('someone@elsewhere.example');
    const p = await send(r, '/sources/preview', THREAD);
    expect(p.body.questions).toEqual([{ kind: 'client' }, { kind: 'rep' }]);
    expect((await send(r, '/sources', THREAD, { ...OK, clientKey: L })).body).toMatchObject({ error: 'answer_needed', question: 'rep_needed' });
    expect((await send(r, '/sources', THREAD, { ...OK, clientKey: L, repKey: S })).status).toBe(201);
  });
  it('the first-import notice and the consent tick are required, as for a chat', async () => {
    const r = await rep();
    expect((await send(r, '/sources', THREAD, { clientKey: L, consent: true })).status).toBe(428);
    expect((await send(r, '/sources', THREAD, { clientKey: L, firstImportAck: true })).status).toBe(400);
    expect(await deps.clients.listByUser(r.userId)).toHaveLength(0);
  });
});

describe('[P101-B] an email with no clear date', () => {
  const UNDATED = ['From: Layla Haddad <layla@haddad-interiors.example>', 'To: Sam Karimi <sam@northwind.example>', 'Subject: Samples', '', 'Please bring the oak samples when you come.'].join('\n');
  it('the rep is asked when it was sent; NEGATIVE: without an answer nothing is stored, and no date is invented', async () => {
    const r = await rep();
    const p = await send(r, '/sources/preview', UNDATED);
    expect(p.body.questions).toEqual([{ kind: 'client' }, { kind: 'date', emailIndex: 0 }]);
    const c = await send(r, '/sources', UNDATED, { ...OK, clientKey: L });
    expect(c.body).toMatchObject({ error: 'answer_needed', question: 'date_needed', emailIndex: 0 });
    expect(await deps.clients.listByUser(r.userId)).toHaveLength(0);
    const ok = await send(r, '/sources', UNDATED, { ...OK, clientKey: L, dates: { 0: '2026-11-02' } });
    expect(ok.status).toBe(201);
    const [client] = await deps.clients.listByUser(r.userId);
    expect((await deps.notes.listByClient(r.userId, client!.id))[0]!.messages![0]!.sentAt).toBe('2026-11-02T00:00');
  });
});

describe('[P101] never join a person to an existing client by name alone', () => {
  it('the same email address: the same client, no question', async () => {
    const r = await rep();
    const id = await newClient(r, 'L. Haddad', 'Layla@Haddad-Interiors.example');
    const c = await send(r, '/sources', THREAD, { ...OK, clientKey: L });
    expect(c.status).toBe(201);
    expect(c.body.clientId).toBe(id);
    expect(await deps.clients.listByUser(r.userId)).toHaveLength(1);
  });
  it('the same name with no matching address: "Is this the same person?", default a new client; NEGATIVE: not joined on the name', async () => {
    const r = await rep();
    const id = await newClient(r, 'Layla Haddad'); // a client of that name, with no address on record
    const q = await send(r, '/sources', THREAD, { ...OK, clientKey: L });
    expect(q.status).toBe(409);
    expect(q.body).toMatchObject({ error: 'same_person', message: 'Is this the same person?', defaultAnswer: 'new' });
    expect((q.body.candidates as Json[])[0]).toMatchObject({ id, name: 'Layla Haddad' });
    expect(await deps.notes.listByClient(r.userId, id)).toHaveLength(0);
    const asNew = await send(r, '/sources', THREAD, { ...OK, clientKey: L, samePerson: 'new' });
    expect(asNew.status).toBe(201);
    expect(asNew.body.clientId).not.toBe(id);
    expect(await deps.clients.listByUser(r.userId)).toHaveLength(2);
  });
  it('the rep says it is the same person: joined to that client', async () => {
    const r = await rep();
    const id = await newClient(r, 'Layla Haddad');
    const c = await send(r, '/sources', THREAD, { ...OK, clientKey: L, samePerson: id });
    expect(c.status).toBe(201);
    expect(c.body.clientId).toBe(id);
    expect(await deps.clients.listByUser(r.userId)).toHaveLength(1);
  });
});

// [P104 · owner, Prompt 96 follow-up, 23 Dec] "'Who is the client?': when the other person's email address matches
// exactly one existing client, pre-select them. The rep still confirms."
describe('[P104] "Who is the client?" suggests the person whose address is already a client', () => {
  it('one person in the thread has the address of exactly one client: suggested, and the question is still asked', async () => {
    const r = await rep();
    await newClient(r, 'L. Haddad', 'Layla@Haddad-Interiors.example');
    const p = await send(r, '/sources/preview', THREAD);
    expect(p.body.suggestedClient).toEqual({ key: L, clientName: 'L. Haddad' });
    expect((p.body.questions as Array<{ kind: string }>).map((q) => q.kind)).toContain('client');
    expect(await used(r)).toBe(0); // a suggestion stores nothing and counts nothing
    expect(await deps.clients.listByUser(r.userId)).toHaveLength(1);
  });
  it('NEGATIVE: nothing is added on the suggestion alone: without the rep\'s answer the import still stops', async () => {
    const r = await rep();
    await newClient(r, 'L. Haddad', 'layla@haddad-interiors.example');
    const c = await send(r, '/sources', THREAD, OK);
    expect(c.status).toBe(409);
    expect(c.body).toMatchObject({ error: 'answer_needed', question: 'client_needed' });
    expect(await used(r)).toBe(0);
  });
  it('NEGATIVE: no client has that address, or only the name matches: no suggestion', async () => {
    const r = await rep();
    expect((await send(r, '/sources/preview', THREAD)).body.suggestedClient).toBeUndefined();
    await newClient(r, 'Layla Haddad'); // the same name, no address
    await newClient(r, 'Layla Haddad', 'layla@another-firm.example'); // the same name, another address
    expect((await send(r, '/sources/preview', THREAD)).body.suggestedClient).toBeUndefined();
  });
  it('NEGATIVE: two clients share the address: no suggestion (never a pick between them)', async () => {
    const r = await rep();
    await newClient(r, 'Layla Haddad', 'layla@haddad-interiors.example');
    await newClient(r, 'Haddad Interiors', 'layla@haddad-interiors.example');
    expect((await send(r, '/sources/preview', THREAD)).body.suggestedClient).toBeUndefined();
  });
  it('NEGATIVE: two people in the thread are each a client: no suggestion', async () => {
    const r = await rep();
    await newClient(r, 'Layla Haddad', 'layla@haddad-interiors.example');
    await newClient(r, 'Nadia Rahman', 'nadia@rahman-lighting.example');
    const both = THREAD.replace('To: Layla Haddad <layla@haddad-interiors.example>', 'To: Layla Haddad <layla@haddad-interiors.example>, Nadia Rahman <nadia@rahman-lighting.example>');
    expect((await send(r, '/sources/preview', both)).body.suggestedClient).toBeUndefined();
  });
  it('NEGATIVE: a client whose address is only copied in, or is the rep\'s own, is never suggested', async () => {
    const r = await rep();
    await newClient(r, 'Karim Haddad', 'karim@haddad-interiors.example'); // copied in on the thread
    await newClient(r, 'Me', 'sam@northwind.example');
    expect((await send(r, '/sources/preview', THREAD)).body.suggestedClient).toBeUndefined();
  });
});

describe('[P101] the same content added twice is not counted twice', () => {
  it('the same email thread again: nothing added, nothing counted', async () => {
    const r = await rep();
    const first = await send(r, '/sources', THREAD, { ...OK, clientKey: L });
    await deps.runSweep();
    const before = await used(r);
    const again = await send(r, '/sources', THREAD, { ...OK, clientKey: L });
    expect(again.status).toBe(200);
    expect(again.body).toMatchObject({ duplicate: true });
    await deps.runSweep();
    expect(await used(r)).toBe(before);
    expect(await deps.notes.listByClient(r.userId, first.body.clientId as string)).toHaveLength(1);
  });
  it('a later reply that quotes the same thread: only the new email is added and counted', async () => {
    const r = await rep();
    await send(r, '/sources', THREAD, { ...OK, clientKey: L });
    await deps.runSweep();
    const before = await used(r);
    const LATER = ['From: Layla Haddad <layla@haddad-interiors.example>', 'Date: Thu, 5 Nov 2026 08:00:00 +0400', 'To: Sam Karimi <sam@northwind.example>', 'Subject: Re: Showroom fit-out', '', 'Perfect, thank you. See you at the site on Monday.', '', ...THREAD.split('\n').slice(6).map((l) => `> ${l}`)].join('\n');
    const c = await send(r, '/sources', LATER, { ...OK, clientKey: L });
    expect(c.status).toBe(201);
    // [P104 · owner, 23 Dec] Pin moved: "every email thread, call transcript, typed note and voice note uses at least 2 messages. Chats unchanged."
    expect(c.body).toMatchObject({ added: 1, messages: 2 });
    await deps.runSweep();
    expect(await used(r)).toBe(before + 2); // what is shown before the read is what is counted
  });
});

const CALL = ['Speaker 1: Thanks for making time today, Layla.', 'Speaker 2: Of course. We need the samples before the board meets.', 'Speaker 1: I will send the samples on Monday.', 'Speaker 2: Can you also send the warranty terms?', 'Speaker 1: Yes, I will send them with the samples.'].join('\n');

describe('[P101-C] a call transcript', () => {
  it('"Speaker 1 / Speaker 2": the rep names each speaker, says who is the client and who they are, and when the call was', async () => {
    const r = await rep();
    const p = await send(r, '/sources/preview', CALL);
    expect(p.body.kind).toBe('call_transcript');
    expect(p.body.questions).toEqual([{ kind: 'speakers', labels: ['Speaker 1', 'Speaker 2'] }, { kind: 'client' }, { kind: 'rep' }, { kind: 'date' }]);
    expect(p.body.callDate).toBeNull();
  });
  it('NEGATIVE: each missing answer stops the import; nothing is stored until all are given', async () => {
    const r = await rep();
    const full = { ...OK, speakerNames: { 'Speaker 1': 'Sam Karimi', 'Speaker 2': 'Layla Haddad' }, clientSpeaker: 'Speaker 2', repSpeaker: 'Speaker 1', callDate: '2026-11-03' };
    expect((await send(r, '/sources', CALL, { ...full, speakerNames: {} })).body).toMatchObject({ question: 'speakers_needed' });
    expect((await send(r, '/sources', CALL, { ...full, clientSpeaker: undefined })).body).toMatchObject({ question: 'client_needed' });
    expect((await send(r, '/sources', CALL, { ...full, repSpeaker: undefined })).body).toMatchObject({ question: 'rep_needed' });
    expect((await send(r, '/sources', CALL, { ...full, callDate: undefined })).body).toMatchObject({ question: 'date_needed' });
    expect(await deps.clients.listByUser(r.userId)).toHaveLength(0);
    const ok = await send(r, '/sources', CALL, full);
    expect(ok.status).toBe(201);
    const [client] = await deps.clients.listByUser(r.userId);
    expect(client!.name).toBe('Layla Haddad');
    const [note] = await deps.notes.listByClient(r.userId, client!.id);
    expect(note!.source).toBe('call_transcript');
    expect(note!.messages!.map((m) => [m.sender, m.role, m.sentAt!.slice(0, 10)])).toEqual([
      ['Sam Karimi', 'rep', '2026-11-03'], ['Layla Haddad', 'client', '2026-11-03'], ['Sam Karimi', 'rep', '2026-11-03'], ['Layla Haddad', 'client', '2026-11-03'], ['Sam Karimi', 'rep', '2026-11-03'],
    ]);
  });
  it('a WebVTT file with names and a dated file name asks only who the client is and who the rep is', async () => {
    const r = await rep();
    const VTT = ['WEBVTT', '', '00:00:03.000 --> 00:00:06.000', 'Sam Karimi: Thanks for joining, Layla.', '', '00:00:07.000 --> 00:00:12.000', 'Layla Haddad: Happy to. We want delivery before the opening.', ''].join('\n');
    const p = await send(r, '/sources/preview', VTT, { fileName: 'GMT20261103-100000_Recording.transcript.vtt' });
    expect(p.body).toMatchObject({ kind: 'call_transcript', callDate: '2026-11-03' });
    expect(p.body.questions).toEqual([{ kind: 'client' }, { kind: 'rep' }]);
    const c = await send(r, '/sources', VTT, { ...OK, fileName: 'GMT20261103-100000_Recording.transcript.vtt', clientSpeaker: 'Layla Haddad', repSpeaker: 'Sam Karimi' });
    expect(c.status).toBe(201);
  });
});

describe('[P101] what kind of thing is it', () => {
  it('a WhatsApp chat is sent to the chat import, where its messages are counted the chat way', async () => {
    const r = await rep();
    const chat = ['[2026-11-03, 09:14:00] Layla Haddad: Hi Sam', '[2026-11-03, 09:15:00] Sam Karimi: Hi Layla, how can I help?', '[2026-11-03, 09:16:00] Layla Haddad: Can you send the quote?'].join('\n');
    const p = await send(r, '/sources/preview', chat);
    expect(p.body.kind).toBe('chat');
  });
  it('NEGATIVE: text that is neither clearly an email nor a call is not guessed: the rep is asked one question', async () => {
    const r = await rep();
    const p = await send(r, '/sources/preview', 'Met Layla at the showroom. She liked the oak finish and wants a quote.');
    expect(p.body).toMatchObject({ kind: 'unsure', questions: [{ kind: 'what' }] });
    expect((await send(r, '/sources', 'Met Layla at the showroom. She liked the oak finish and wants a quote.', OK)).body.kind).toBe('unsure');
    expect(await deps.clients.listByUser(r.userId)).toHaveLength(0);
  });
  it('NEGATIVE: a recording is refused kindly: Tovira reads the transcript, not the audio', async () => {
    const r = await rep();
    const p = await send(r, '/sources/preview', new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 1, 2, 3, 4]));
    expect(p.status).toBe(422);
    expect(String(p.body.message)).toMatch(/transcript/i);
  });
});

describe('[P101] the screen runs before the AI, and the cap holds', () => {
  it('an email the sensitive screen flags is stored for the rep, held from every model, and not counted', async () => {
    const r = await rep();
    const T = ['From: Layla Haddad <layla@haddad-interiors.example>', 'Date: Tue, 3 Nov 2026 09:14:00 +0400', 'To: Sam Karimi <sam@northwind.example>', 'Subject: Timing', '', 'I was diagnosed with diabetes last month so I am slow to reply.', '', 'On Mon, 2 Nov 2026 at 10:00, Sam Karimi <sam@northwind.example> wrote:', '> Could you confirm the delivery address for the samples?'].join('\n');
    const c = await send(r, '/sources', T, { ...OK, clientKey: L });
    expect(c.status).toBe(201);
    const [client] = await deps.clients.listByUser(r.userId);
    const [note] = await deps.notes.listByClient(r.userId, client!.id);
    expect(note!.messages!.map((m) => !!m.excluded)).toEqual([false, true]);
    // [P104 · owner, 23 Dec] Pin moved: "every email thread, call transcript, typed note and voice note uses at least 2 messages. Chats unchanged."
    expect(c.body.messages).toBe(2); // only the email Tovira reads is counted (one short email: the minimum of 2)
  });
  it('NEGATIVE: an item over 420,000 characters is refused kindly and nothing is stored', async () => {
    const r = await rep();
    const big = ['From: Layla Haddad <layla@haddad-interiors.example>', 'Date: Tue, 3 Nov 2026 09:14:00 +0400', 'To: Sam Karimi <sam@northwind.example>', 'Subject: Long', '', 'We would like the oak finish in every room please. '.repeat(8_300)].join('\n');
    const p = await send(r, '/sources/preview', big);
    expect(p.status).toBe(413);
    expect(p.body).toMatchObject({ error: 'item_too_long', message: 'This is longer than Tovira can read in one go. Your text is still here. Split it into two or more parts and add each one.' });
    expect(await deps.clients.listByUser(r.userId)).toHaveLength(0);
  });
  it('not enough messages left: it is still saved (nothing is lost), not read, and waits', async () => {
    const r = await rep();
    expect(await deps.allowanceStatus.chargeMessages(r.userId, 'seed', 9_999)).toBe(true);
    const c = await send(r, '/sources', THREAD, { ...OK, clientKey: L });
    expect(c.status).toBe(201);
    expect(c.body.waiting).toBe(true);
    await deps.runSweep(2);
    expect(await used(r)).toBe(9_999);
    const items = ((await (await fetch(`${base}/processing`, { headers: r.H })).json()) as { items: Json[] }).items;
    expect(items[0]).toMatchObject({ kind: 'email', state: 'held', hold: 'messages' });
  });
});

describe('[P101-D4] "going quiet" uses the real date of the email, not the day it was added', () => {
  it('an old thread added today does not make a quiet client look recently in touch', async () => {
    const r = await rep();
    const id = await newClient(r, 'Layla Haddad', 'layla@haddad-interiors.example');
    const old = Date.parse('2026-06-01T00:00:00Z');
    await deps.clients.setLastTouched(r.userId, id, old);
    await send(r, '/sources', THREAD, { ...OK, clientKey: L });
    const after = (await deps.clients.findByIdForUser(r.userId, id))!.lastTouchedAt;
    // [P106 · owner, Prompt 99, 23 Dec] "count from the client's last message, as chats do, not the last message from
    // anyone". Pin moved: it was the last email's own date (the rep's reply, 4 Nov 09:05).
    expect(after).toBe(Date.parse('2026-11-03T16:40:00Z')); // the client's own last email
  });
  it('[P106] the rep replying last does not make a quiet client look in touch', async () => {
    const r = await rep();
    const made = await send(r, '/sources', THREAD, { ...OK, clientKey: L }); // a new client made from the thread
    expect(made.status).toBe(201);
    const c = (await deps.clients.findByIdForUser(r.userId, made.body.clientId as string))!;
    expect(c.lastTouchedAt).toBe(Date.parse('2026-11-03T16:40:00Z'));
  });
  it('NEGATIVE: an older thread never moves the date backwards', async () => {
    const r = await rep();
    const id = await newClient(r, 'Layla Haddad', 'layla@haddad-interiors.example');
    const recent = (await deps.clients.findByIdForUser(r.userId, id))!.lastTouchedAt;
    await send(r, '/sources', THREAD, { ...OK, clientKey: L });
    expect((await deps.clients.findByIdForUser(r.userId, id))!.lastTouchedAt).toBe(recent);
  });
});

describe('[P101-D] on the client page', () => {
  it('an email and a call are labelled by kind, and each item shows the messages it used', async () => {
    const r = await rep();
    const e = await send(r, '/sources', THREAD, { ...OK, clientKey: L });
    const id = e.body.clientId as string;
    await send(r, '/sources', CALL, { ...OK, clientId: id, speakerNames: { 'Speaker 1': 'Sam Karimi', 'Speaker 2': 'Layla Haddad' }, clientSpeaker: 'Speaker 2', repSpeaker: 'Speaker 1', callDate: '2026-11-05' });
    await fetch(`${base}/clients/${id}/notes/paste`, { method: 'POST', headers: r.H, body: JSON.stringify({ text: 'Layla prefers a call after four. '.repeat(10) }) });
    await deps.runSweep(2);
    const o = (await (await fetch(`${base}/clients/${id}/overview`, { headers: r.H })).json()) as { conversations: Array<{ kind: string; messagesUsed?: number; lastAt: string | null }> };
    const byKind = Object.fromEntries(o.conversations.map((c) => [c.kind, c]));
    expect(Object.keys(byKind).sort()).toEqual(['call', 'email', 'paste']);
    expect(byKind.email!.messagesUsed).toBe(e.body.messages);
    expect(byKind.call!.messagesUsed).toBe(2);
    expect(byKind.paste!.messagesUsed).toBe(3);
    expect(byKind.call!.lastAt!.slice(0, 10)).toBe('2026-11-05'); // the call's own date
  });
  it('NEGATIVE: an item still waiting for messages shows no usage yet', async () => {
    const r = await rep();
    expect(await deps.allowanceStatus.chargeMessages(r.userId, 'seed', 9_999)).toBe(true);
    const e = await send(r, '/sources', THREAD, { ...OK, clientKey: L });
    await deps.runSweep(2);
    const o = (await (await fetch(`${base}/clients/${e.body.clientId as string}/overview`, { headers: r.H })).json()) as { conversations: Array<{ kind: string; messagesUsed?: number }> };
    expect(o.conversations[0]).toMatchObject({ kind: 'email' });
    expect(o.conversations[0]!.messagesUsed).toBeUndefined();
  });
});
