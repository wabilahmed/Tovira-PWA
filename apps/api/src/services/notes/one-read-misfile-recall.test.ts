import { describe, it, expect } from 'vitest';
import { ExtractionService } from '../extraction/extraction-service.js';
import { StructuredRecall } from '../recall/structured-recall.js';
import { InMemoryClientRepository } from '../../adapters/clients/in-memory-client-repository.js';
import { InMemoryNoteRepository } from '../../adapters/notes/in-memory-note-repository.js';
import { InMemoryFactsRepository } from '../../adapters/facts/in-memory-facts-repository.js';
import { InMemoryMeetingRepository } from '../../adapters/meetings/in-memory-meeting-repository.js';
import { InMemoryExtractionLogRepository } from '../../adapters/logs/in-memory-extraction-log-repository.js';
import { StubEmbedder } from '../../adapters/embedding/stub.js';
import type { ModelClient } from '../../ports/model.js';
import type { NoteRecord } from '../../ports/note-repository.js';

/**
 * [P96] The two N+1 loops P86 held back (they sit in the extraction gate's import graph): misfile detection after an
 * extraction, and structured recall. Each read a client's notes once per client; each now reads every client's notes
 * in ONE batched read, with the same result. A repository with no batched read (a minimal fake) is still asked client
 * by client and gives the same answer.
 */
const USER = 'u';
const NOW = Date.parse('2026-03-01T00:00:00Z');

/** The real in-memory notes, counting how its reads are made. */
function counting(notes: InMemoryNoteRepository) {
  const calls = { perClient: 0, batched: 0, batchedIds: [] as string[][] };
  const view = new Proxy(notes, {
    get(target, prop) {
      if (prop === 'listByClient') return async (u: string, c: string) => { calls.perClient++; return target.listByClient(u, c); };
      if (prop === 'listByClients') return async (u: string, ids: string[]) => { calls.batched++; calls.batchedIds.push([...ids]); return target.listByClients(u, ids); };
      const v = Reflect.get(target, prop, target) as unknown;
      return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(target) : v;
    },
  });
  return { view, calls };
}

/** The same notes with no batched read: what a minimal fake offers. */
function perClientOnly(notes: InMemoryNoteRepository): InMemoryNoteRepository {
  return new Proxy(notes, {
    get(target, prop) {
      if (prop === 'listByClients') return undefined;
      const v = Reflect.get(target, prop, target) as unknown;
      return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(target) : v;
    },
  });
}

const extractionOf = (people: string[]) => JSON.stringify({
  summary: 'Talked.', promises: [], personal_facts: [], key_dates: [], concerns: [], next_steps: [], meeting: null,
  people: people.map((name) => ({ name, role: null, reports_to: null, decision_role: 'unknown', notes: null })),
});
const model = (text: string): ModelClient => ({ complete: async () => ({ text }) });
const peopleNote = (names: string[]) => ({ people: names.map((name) => ({ name })) });

async function misfileBook(clientCount: number) {
  const clients = new InMemoryClientRepository();
  const notes = new InMemoryNoteRepository();
  const meridian = await clients.create(USER, 'Meridian');
  const newco = await clients.create(USER, 'Newco');
  for (let i = 0; i < clientCount - 2; i++) {
    const c = await clients.create(USER, `Filler ${i}`);
    const n = await notes.create(USER, { clientId: c.id, source: 'paste', rawText: 'x', audioKey: null, status: 'extracted' });
    await notes.update(USER, n.id, { extracted: peopleNote([`Person ${i}`]) });
  }
  const known = await notes.create(USER, { clientId: meridian.id, source: 'paste', rawText: 'x', audioKey: null, status: 'extracted' });
  await notes.update(USER, known.id, { extracted: peopleNote(['Sarah', 'Jordan']) });
  const misfiled = await notes.create(USER, { clientId: newco.id, source: 'voice', rawText: 'talked to Sarah and Jordan', audioKey: null, status: 'pending_extraction' });
  return { clients, notes, meridian, newco, misfiled };
}

describe('[P96] misfile detection reads every client\'s notes in one read', () => {
  it('twelve clients: one batched read naming every client, and no read per client', async () => {
    const { clients, notes, meridian, newco, misfiled } = await misfileBook(12);
    const { view, calls } = counting(notes);
    const svc = new ExtractionService(model(extractionOf(['Sarah', 'Jordan'])), clients, view, new InMemoryFactsRepository(), new StubEmbedder(8), new InMemoryExtractionLogRepository(), 'stub');
    await svc.extractNote(USER, misfiled.id, '2026-07-09');

    expect(calls.batched).toBe(1);
    expect(calls.perClient).toBe(0);
    expect([...calls.batchedIds[0]!].sort()).toEqual((await clients.listByUser(USER)).map((c) => c.id).sort());
    expect(calls.batchedIds[0]).toContain(newco.id);
    // the result is unchanged: the note is suggested for the client that already knows these people
    const stored = await notes.findByIdForUser(USER, misfiled.id);
    expect(stored?.moveSuggestion?.toClientId).toBe(meridian.id);
    expect(stored?.moveSuggestion?.mentioned).toEqual(expect.arrayContaining(['Sarah', 'Jordan']));
  });

  it('the number of reads does not grow with the number of clients', async () => {
    const reads: number[] = [];
    for (const size of [3, 30]) {
      const { clients, notes, misfiled } = await misfileBook(size);
      const { view, calls } = counting(notes);
      const svc = new ExtractionService(model(extractionOf(['Sarah', 'Jordan'])), clients, view, new InMemoryFactsRepository(), new StubEmbedder(8), new InMemoryExtractionLogRepository(), 'stub');
      await svc.extractNote(USER, misfiled.id, '2026-07-09');
      reads.push(calls.perClient + calls.batched);
    }
    expect(reads[1]).toBe(reads[0]);
  });

  it('a repository with no batched read gives the same suggestion', async () => {
    const { clients, notes, meridian, misfiled } = await misfileBook(6);
    const svc = new ExtractionService(model(extractionOf(['Sarah', 'Jordan'])), clients, perClientOnly(notes), new InMemoryFactsRepository(), new StubEmbedder(8), new InMemoryExtractionLogRepository(), 'stub');
    await svc.extractNote(USER, misfiled.id, '2026-07-09');
    expect((await notes.findByIdForUser(USER, misfiled.id))?.moveSuggestion?.toClientId).toBe(meridian.id);
  });

  it('NEGATIVE: a correctly filed note still gets no suggestion', async () => {
    const { clients, notes, meridian } = await misfileBook(6);
    const ok = await notes.create(USER, { clientId: meridian.id, source: 'voice', rawText: 'talked to Sarah', audioKey: null, status: 'pending_extraction' });
    const { view, calls } = counting(notes);
    const svc = new ExtractionService(model(extractionOf(['Sarah'])), clients, view, new InMemoryFactsRepository(), new StubEmbedder(8), new InMemoryExtractionLogRepository(), 'stub');
    await svc.extractNote(USER, ok.id, '2026-07-09');
    expect((await notes.findByIdForUser(USER, ok.id))?.moveSuggestion ?? null).toBeNull();
    expect(calls.perClient).toBe(0);
  });
});

async function recallBook(clientCount: number) {
  const clients = new InMemoryClientRepository();
  const notes = new InMemoryNoteRepository();
  const made: Array<{ id: string; name: string }> = [];
  for (let i = 0; i < clientCount; i++) {
    const c = await clients.create(USER, `Client ${i}`);
    made.push(c);
    const n = await notes.create(USER, { clientId: c.id, source: 'whatsapp_export', rawText: 'chat', audioKey: null, status: 'extracted' });
    await notes.update(USER, n.id, { extracted: { unanswered_questions: [{ question: `Is parking ${i} included?`, sentAt: '2026-02-20T10:00:00.000Z' }] } });
  }
  return { clients, notes, made };
}
const recallOver = (clients: InMemoryClientRepository, notes: Pick<InMemoryNoteRepository, 'listByClient'>) =>
  new StructuredRecall({ facts: new InMemoryFactsRepository(), meetings: new InMemoryMeetingRepository(), clients, notes });

describe('[P96] structured recall reads every client\'s notes in one read', () => {
  it('ten clients: one batched read, no read per client, the same receipts as the per-client read gives', async () => {
    const { clients, notes, made } = await recallBook(10);
    const { view, calls } = counting(notes);
    const receipts = await recallOver(clients, view).forUser(USER, NOW, { question: 'who asked about parking?' });

    expect(calls.batched).toBe(1);
    expect(calls.perClient).toBe(0);
    expect([...calls.batchedIds[0]!].sort()).toEqual(made.map((c) => c.id).sort());
    const perClient = await recallOver(clients, perClientOnly(notes)).forUser(USER, NOW, { question: 'who asked about parking?' });
    expect(receipts).toEqual(perClient);
    expect(receipts.length).toBeGreaterThan(0);
    // the rows keep the order the clients are listed in, as before
    const order = (await clients.listByUser(USER)).map((c) => c.id);
    expect(receipts.map((r) => r.clientId)).toEqual(order);
    expect(receipts.every((r) => /^Client \d asked: Is parking \d included\?$/.test(r.quote))).toBe(true);
  });

  it('a follow-up limited to some clients asks for those clients only, in one read', async () => {
    const { clients, notes, made } = await recallBook(6);
    const { view, calls } = counting(notes);
    const scope = [made[1]!.id, made[4]!.id];
    const receipts = await recallOver(clients, view).forUser(USER, NOW, { question: 'who asked about parking?', clientIds: scope });
    expect(calls.batched).toBe(1);
    expect(calls.perClient).toBe(0);
    expect([...calls.batchedIds[0]!].sort()).toEqual([...scope].sort());
    expect(new Set(receipts.map((r) => r.clientId))).toEqual(new Set(scope));
  });

  it('NEGATIVE: a pending-confirmation note still never feeds an answer', async () => {
    const { clients, notes, made } = await recallBook(2);
    const held = await notes.create(USER, { clientId: made[0]!.id, source: 'paste', rawText: 'x', audioKey: null, status: 'pending_confirmation' });
    await notes.update(USER, held.id, { extracted: { unanswered_questions: [{ question: 'Is parking unconfirmed?', sentAt: null }] } });
    // a repository whose batched read does not hold them out itself: the recall's own check must
    const leaky = { listByClient: notes.listByClient.bind(notes), listByClients: async (u: string, ids: string[]) => {
      const out = await notes.listByClients(u, ids);
      out.get(made[0]!.id)!.push((await notes.findByIdForUser(u, held.id)) as NoteRecord);
      return out;
    } };
    const receipts = await recallOver(clients, leaky).forUser(USER, NOW, { question: 'who asked about parking?' });
    expect(receipts.some((r) => r.quote.includes('unconfirmed'))).toBe(false);
    expect(receipts.length).toBe(2);
  });

  it('NEGATIVE: no notes repository, no notes read and no note rows', async () => {
    const { clients } = await recallBook(2);
    const recall = new StructuredRecall({ facts: new InMemoryFactsRepository(), meetings: new InMemoryMeetingRepository(), clients });
    expect(await recall.forUser(USER, NOW, { question: 'who asked about parking?' })).toEqual([]);
  });
});
