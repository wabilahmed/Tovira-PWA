import { describe, it, expect, vi } from 'vitest';
import { BulkImportService } from './bulk-import-service.js';
import { parseWhatsAppExport } from './whatsapp.js';
import type { ClientRecord, ClientRepository } from '../../ports/client-repository.js';
import type { NoteRecord, NoteRepository, NewNote, ImportedMessage } from '../../ports/note-repository.js';
import type { ExtractOutcome } from '../extraction/extraction-service.js';

// Tiny in-memory repos — only the methods the service touches.
const clientRecord = (id: string, userId: string, name: string, phone: string | null = null): ClientRecord =>
  ({ id, userId, name, phone, title: null, email: null, createdAt: 0 } as unknown as ClientRecord);

function fakeClients(seed: ClientRecord[] = []): ClientRepository & { all: ClientRecord[] } {
  const all = [...seed];
  return {
    all,
    listByUser: async (uid: string) => all.filter((c) => c.userId === uid),
    create: async (uid: string, name: string, phone: string | null = null) => {
      const c = clientRecord(`c${all.length + 1}`, uid, name, phone);
      all.push(c);
      return c;
    },
    touch: async () => {},
    setLastTouched: async () => {}, // [P104] a chat sets the going-quiet date from the client's last message
  } as unknown as ClientRepository & { all: ClientRecord[] };
}
function fakeNotes(): NoteRepository & { all: NoteRecord[] } {
  const all: NoteRecord[] = [];
  return {
    all,
    listByClient: async (uid: string, cid: string) => all.filter((n) => n.userId === uid && n.clientId === cid),
    findByIdForUser: async (uid: string, id: string) => all.find((n) => n.userId === uid && n.id === id) ?? null,
    create: async (uid: string, note: NewNote) => {
      const n = { id: `n${all.length + 1}`, userId: uid, createdAt: 0, ...note } as unknown as NoteRecord;
      all.push(n);
      return n;
    },
  } as unknown as NoteRepository & { all: NoteRecord[] };
}

const androidChat = (rep: string, other: string) =>
  [`13/07/2019, 1:00 am - ${rep}: hi`, `13/07/2019, 1:01 am - ${other}: hello, about the Marina quote`].join('\n');

function makeService(over: Partial<ConstructorParameters<typeof BulkImportService>[0]> = {}) {
  const clients = over.clients ?? fakeClients();
  const notes = over.notes ?? fakeNotes();
  const extract = over.extract ?? vi.fn(async (): Promise<ExtractOutcome> => ({ status: 'extracted' }));
  const svc = new BulkImportService({
    clients, notes, extract,
    isPaused: over.isPaused,
    concurrency: over.concurrency ?? 4,
    allowanceAed: over.allowanceAed ?? 45,
    modelId: over.modelId ?? 'claude-sonnet-5',
    repNames: over.repNames,
    aliases: over.aliases,
    bulkNotes: over.bulkNotes,
    onBatchComplete: over.onBatchComplete,
  });
  return { svc, clients: clients as ClientRepository & { all: ClientRecord[] }, notes: notes as NoteRepository & { all: NoteRecord[] }, extract };
}

describe('[BULK-IMPORT] BulkImportService', () => {
  // [P83 · owner] no percentage of an allowance leaves the server any more (pin moved): the estimate stays internal
  it('parse returns a per-file result plus the up-front estimate, and no percentage of an allowance', async () => {
    const { svc } = makeService();
    const out = await svc.parse('u', [
      { name: 'a.txt', content: androidChat('Wabil', 'Layla') },
      { name: 'b.txt', content: androidChat('Wabil', 'Omar') },
    ], 'Wabil');
    expect(out.result.rows).toHaveLength(2);
    expect(out.estimateAed).toBeGreaterThan(0);
    expect(out).not.toHaveProperty('percentOfAllowance');
  });

  it('a "new" decision creates a client and a pending_extraction note, then extracts it once', async () => {
    const { svc, clients, notes, extract } = makeService();
    const files = [{ name: 'a.txt', content: androidChat('Wabil', 'Layla') }];
    const res = await svc.importConfirmed('u', files, [{ fileName: 'a.txt', action: 'new', name: 'Layla' }], '2026-10-04');
    expect(clients.all).toHaveLength(1);
    expect(clients.all[0]!.name).toBe('Layla');
    expect(notes.all).toHaveLength(1);
    expect(notes.all[0]!.status).toBe('pending_extraction');
    expect(notes.all[0]!.source).toBe('whatsapp_export');
    expect(extract).toHaveBeenCalledTimes(1);
    expect(extract).toHaveBeenCalledWith('u', notes.all[0]!.id, '2026-10-04');
    expect(res.jobs).toEqual([{ key: 'a.txt', noteId: notes.all[0]!.id, state: 'done' }]);
    expect(res.created).toBe(1);
    // the pipeline ran: the counterpart's messages are tagged as the client
    expect(notes.all[0]!.messages!.some((m) => m.role === 'client')).toBe(true);
  });

  it('[P36-1] reports the client + note a chat was filed under BEFORE its extraction runs', async () => {
    const order: string[] = [];
    const extract = vi.fn(async (): Promise<ExtractOutcome> => { order.push('extract'); return { status: 'extracted' }; });
    const { svc, clients } = makeService({ extract });
    const started: Array<[string, { clientId: string; noteId: string }]> = [];
    await svc.importConfirmed('u', [{ name: 'a.txt', content: androidChat('Wabil', 'Layla') }], [{ fileName: 'a.txt', action: 'new', name: 'Layla' }], '2026-10-04', undefined, (key, ids) => { order.push('started'); started.push([key, ids]); });
    expect(order).toEqual(['started', 'extract']);
    expect(started[0]![0]).toBe('a.txt');
    expect(started[0]![1].clientId).toBe(clients.all[0]!.id);
  });

  // [P20-3 / BULK-08] One batch → one aggregate summary + one onBatchComplete call; batch notes are
  // registered (suppressing per-note notifications) and unregistered at the end.
  it('[P20-3] emits ONE aggregate summary for the batch and registers/unregisters its notes', async () => {
    const added: string[] = [];
    const removed: string[] = [];
    const onBatchComplete = vi.fn(async () => {});
    // extract writes a tiny extracted blob so the summary can count facts.
    const notes = fakeNotes();
    const extract = vi.fn(async (_u: string, id: string): Promise<ExtractOutcome> => {
      const n = notes.all.find((x) => x.id === id)!;
      (n as { extracted?: unknown }).extracted = { promises: [{}, {}], requirements: [{}] };
      return { status: 'extracted' };
    });
    const { svc } = makeService({ notes, extract, bulkNotes: { add: (id) => added.push(id), remove: (id) => removed.push(id) }, onBatchComplete });
    const res = await svc.importConfirmed('u', [
      { name: 'a.txt', content: androidChat('Wabil', 'Layla') },
      { name: 'b.txt', content: androidChat('Wabil', 'Omar') },
    ], [{ fileName: 'a.txt', action: 'new', name: 'Layla' }, { fileName: 'b.txt', action: 'new', name: 'Omar' }], '2026-10-04');

    expect(res.summary).toEqual({ chatsImported: 2, promises: 4, requirements: 2 }); // 2 chats × (2 promises, 1 req)
    expect(onBatchComplete).toHaveBeenCalledTimes(1);
    expect(onBatchComplete).toHaveBeenCalledWith('u', { chatsImported: 2, promises: 4, requirements: 2 });
    expect(added.sort()).toEqual(notes.all.map((n) => n.id).sort());   // every batch note registered
    expect(removed.sort()).toEqual(notes.all.map((n) => n.id).sort()); // and unregistered at the end
  });

  // [P99 · owner, Prompt 92, 8 Dec] pin moved: with the AI allowance used up, nothing used to be started
  // ('failed_usage_limit', content discarded). The per-rep cost stop is removed, so the service takes no
  // `isExhausted` and every confirmed chat is started.
  it('NEGATIVE: no chat is refused for cost: both are stored and read', async () => {
    const { svc, clients, notes, extract } = makeService();
    const res = await svc.importConfirmed('u', [
      { name: 'a.txt', content: androidChat('Wabil', 'Layla') },
      { name: 'b.txt', content: androidChat('Wabil', 'Omar') },
    ], [
      { fileName: 'a.txt', action: 'new', name: 'Layla' },
      { fileName: 'b.txt', action: 'new', name: 'Omar' },
    ], '2026-10-04');
    expect(res.jobs.some((j) => j.state === 'failed_usage_limit')).toBe(false);
    expect(res.jobs.every((j) => j.state === 'done')).toBe(true);
    expect(clients.all).toHaveLength(2);
    expect(notes.all).toHaveLength(2);
    expect(extract).toHaveBeenCalledTimes(2);
  });

  it('a "merge" decision files under the existing client and creates NO new client', async () => {
    const seed: ClientRecord[] = [clientRecord('cX', 'u', 'Ahmed')];
    const { svc, clients, notes } = makeService({ clients: fakeClients(seed) });
    await svc.importConfirmed('u', [{ name: 'a.txt', content: androidChat('Wabil', 'Ahmed') }], [{ fileName: 'a.txt', action: 'merge', clientId: 'cX' }], '2026-10-04');
    expect(clients.all).toHaveLength(1); // no new client
    expect(notes.all[0]!.clientId).toBe('cX');
  });

  it('extracts every chat in its OWN call — one call per created note (D1)', async () => {
    const { svc, extract, notes } = makeService();
    await svc.importConfirmed('u', [
      { name: 'a.txt', content: androidChat('Wabil', 'Layla') },
      { name: 'b.txt', content: androidChat('Wabil', 'Omar') },
      { name: 'c.txt', content: androidChat('Wabil', 'Sara') },
    ], [
      { fileName: 'a.txt', action: 'new', name: 'Layla' },
      { fileName: 'b.txt', action: 'new', name: 'Omar' },
      { fileName: 'c.txt', action: 'new', name: 'Sara' },
    ], '2026-10-04');
    expect(extract).toHaveBeenCalledTimes(3);
    const calledNoteIds = (extract as ReturnType<typeof vi.fn>).mock.calls.map((c) => c[1]).sort();
    expect(calledNoteIds).toEqual(notes.all.map((n) => n.id).sort());
  });

  // --- RULING 2 item 4: existing clients are added to, not duplicated ---
  const chatFrom = (pairs: Array<[string, string]>) =>
    pairs.map(([s, b], i) => `13/07/2019, 1:${String(i).padStart(2, '0')} am - ${s}: ${b}`).join('\n');
  const seedNote = (notes: NoteRepository & { all: NoteRecord[] }, clientId: string, chatText: string) => {
    const msgs = parseWhatsAppExport(chatText);
    notes.all.push({ id: `seed-${clientId}`, userId: 'u', clientId, source: 'whatsapp_export', status: 'extracted', messages: msgs.ok ? (msgs.messages as ImportedMessage[]) : [], createdAt: 0 } as unknown as NoteRecord);
  };

  it('parse: an exact phone match auto-attaches (existing) and counts only the NEW messages', async () => {
    const clients = fakeClients([clientRecord('cX', 'u', 'Khalid', '+971501234567')]);
    const notes = fakeNotes();
    const storedPairs: Array<[string, string]> = [['Wabil', 'hi'], ['050 123 4567', 'hello']];
    seedNote(notes, 'cX', chatFrom(storedPairs));
    const { svc } = makeService({ clients, notes });
    const upload = chatFrom([...storedPairs, ['Wabil', 'and?'], ['050 123 4567', 'yes new']]);
    const out = await svc.parse('u', [{ name: 'a.txt', content: upload }], 'Wabil');
    expect(out.result.rows[0]!.state).toBe('existing');
    expect(out.result.rows[0]!.matchKind).toBe('phone');
    expect(out.result.rows[0]!.matchClientId).toBe('cX');
    expect(out.result.rows[0]!.newMessageCount).toBe(2); // only the 2 new messages
  });

  it('parse: a same-chat re-export under a different saved name auto-attaches by message overlap', async () => {
    const clients = fakeClients([clientRecord('cX', 'u', 'Imtinan')]);
    const notes = fakeNotes();
    const stored: Array<[string, string]> = [['Wabil', 'salaam'], ['Bubu DXB', 'the Marina unit?']];
    seedNote(notes, 'cX', chatFrom(stored));
    const { svc } = makeService({ clients, notes });
    const upload = chatFrom([...stored, ['Wabil', 'still interested?'], ['Bubu DXB', 'yes']]);
    const out = await svc.parse('u', [{ name: 'a.txt', content: upload }], 'Wabil');
    expect(out.result.rows[0]!.state).toBe('existing'); // attached by overlap, no question
    expect(out.result.rows[0]!.matchClientId).toBe('cX');
    expect(out.result.rows[0]!.newMessageCount).toBe(2);
  });

  it('parse: a name-only match with no message overlap STILL asks "Same person?" (never auto-attach)', async () => {
    const clients = fakeClients([clientRecord('cX', 'u', 'Ahmed')]);
    const notes = fakeNotes(); // no stored messages → no overlap
    const { svc } = makeService({ clients, notes });
    const out = await svc.parse('u', [{ name: 'a.txt', content: androidChat('Wabil', 'Ahmed') }], 'Wabil');
    expect(out.result.rows[0]!.state).toBe('possible_match');
    expect(out.result.rows[0]!.matchKind).toBe('name');
  });

  it('importConfirmed merge: 30 stored + 10 new → extracts only the 10 new, no duplicate facts', async () => {
    const clients = fakeClients([clientRecord('cX', 'u', 'Khalid')]);
    const notes = fakeNotes();
    const oldPairs: Array<[string, string]> = Array.from({ length: 15 }, (_, i) => ['Khalid', `m${i}`] as [string, string]); // 15 msgs
    const old = chatFrom(oldPairs);
    seedNote(notes, 'cX', old);
    const { svc, extract } = makeService({ clients, notes });
    const upload = chatFrom([...oldPairs, ...Array.from({ length: 10 }, (_, i) => ['Khalid', `n${i}`] as [string, string])]);
    await svc.importConfirmed('u', [{ name: 'a.txt', content: upload }], [{ fileName: 'a.txt', action: 'merge', clientId: 'cX' }], '2026-10-04');
    const created = notes.all.filter((n) => n.id !== 'seed-cX');
    expect(created).toHaveLength(1);
    expect(created[0]!.messages).toHaveLength(10); // only the new tail stored + extracted
    expect(extract).toHaveBeenCalledTimes(1);
  });

  it('importConfirmed merge: nothing new → "Already up to date", not imported', async () => {
    const clients = fakeClients([clientRecord('cX', 'u', 'Khalid')]);
    const notes = fakeNotes();
    const chat = chatFrom([['Khalid', 'a'], ['Khalid', 'b']]);
    seedNote(notes, 'cX', chat);
    const { svc, extract } = makeService({ clients, notes });
    const res = await svc.importConfirmed('u', [{ name: 'a.txt', content: chat }], [{ fileName: 'a.txt', action: 'merge', clientId: 'cX' }], '2026-10-04');
    expect(res.skipped).toBe(1);
    expect(res.created).toBe(0);
    expect(notes.all.filter((n) => n.id !== 'seed-cX')).toHaveLength(0);
    expect(extract).not.toHaveBeenCalled();
  });

  it('one chat failing to extract never fails the batch', async () => {
    const extract = vi.fn(async (_u: string, id: string): Promise<ExtractOutcome> => {
      if (id === 'n2') throw new Error('boom');
      return { status: 'extracted' };
    });
    const { svc } = makeService({ extract });
    const res = await svc.importConfirmed('u', [
      { name: 'a.txt', content: androidChat('Wabil', 'Layla') },
      { name: 'b.txt', content: androidChat('Wabil', 'Omar') },
    ], [
      { fileName: 'a.txt', action: 'new', name: 'Layla' },
      { fileName: 'b.txt', action: 'new', name: 'Omar' },
    ], '2026-10-04');
    const states = res.jobs.map((j) => j.state).sort();
    expect(states).toEqual(['done', 'failed']);
  });
});

/** [P28] A chat merged into a client with a CONFIRMED alias ("Bubu DXB" → Imtinan) gets speaker roles too. */
describe('[P28] bulk import tags speakers via the client\'s confirmed alias', () => {
  it('merge into an aliased client: Bubu DXB = client, Wabil = rep (was all unknown)', async () => {
    const clients = fakeClients([clientRecord('cI', 'u', 'Imtinan')]);
    const { svc, notes } = makeService({ clients, aliases: { listByClient: async (_u: string, cid: string) => (cid === 'cI' ? ['Bubu DXB'] : []) } });
    await svc.importConfirmed('u', [{ name: 'a.txt', content: androidChat('Wabil', 'Bubu DXB') }], [{ fileName: 'a.txt', action: 'merge', clientId: 'cI' }], '2026-10-04');
    expect(notes.all[0]!.messages!.map((m) => `${m.sender}=${m.role}`)).toEqual(['Wabil=rep', 'Bubu DXB=client']);
  });
  it('NEGATIVE: no alias and no known rep name → still unknown (never a guess)', async () => {
    const clients = fakeClients([clientRecord('cI', 'u', 'Imtinan')]);
    const { svc, notes } = makeService({ clients });
    await svc.importConfirmed('u', [{ name: 'a.txt', content: androidChat('Wabil', 'Bubu DXB') }], [{ fileName: 'a.txt', action: 'merge', clientId: 'cI' }], '2026-10-04');
    expect(notes.all[0]!.messages!.every((m) => m.role === 'unknown')).toBe(true);
  });
});
