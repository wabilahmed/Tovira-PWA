import { describe, it, expect, vi } from 'vitest';
import { BulkExtractionOrchestrator, bulkConcurrency, chatStateFor, type ChatJob } from './bulk-extraction.js';
import type { ExtractOutcome } from '../extraction/extraction-service.js';

const tick = async (n = 4): Promise<void> => { for (let i = 0; i < n; i += 1) await Promise.resolve(); };
type Item = { key: string };
const items = (n: number): Item[] => Array.from({ length: n }, (_, i) => ({ key: `k${i}` }));
const ok = (key: string): { noteId: string; outcome: ExtractOutcome } => ({ noteId: `note-${key}`, outcome: { status: 'extracted' } });

function orch(over: {
  items?: Item[];
  start?: (i: Item) => Promise<{ noteId: string; outcome: ExtractOutcome }>;
  isExhausted?: () => Promise<boolean>;
  isPaused?: () => Promise<boolean>;
  concurrency?: number;
  onProgress?: (j: ChatJob[]) => void;
} = {}) {
  const start = over.start ?? vi.fn(async (i: Item) => ok(i.key));
  const o = new BulkExtractionOrchestrator<Item>({
    items: over.items ?? items(3),
    keyOf: (i) => i.key,
    start,
    isPaused: over.isPaused,
    concurrency: over.concurrency ?? 4,
    onProgress: over.onProgress,
  });
  return { o, start };
}

describe('[BULK-IMPORT] per-chat extraction orchestrator (RULING 2)', () => {
  it('derives a batch concurrency below the sweep ceiling, never zero', () => {
    expect(bulkConcurrency(5)).toBe(4);
    expect(bulkConcurrency(1)).toBe(1);
  });

  it('maps a started chat outcome to a per-chat state', () => {
    expect(chatStateFor('extracted')).toBe('done');
    expect(chatStateFor('pending_confirmation')).toBe('done');
    expect(chatStateFor('spend_capped')).toBe('failed_usage_limit');
    expect(chatStateFor('trial_limit')).toBe('failed_usage_limit');
    expect(chatStateFor('needs_review')).toBe('failed');
    expect(chatStateFor('not_found')).toBe('failed');
    // [P83] stored, but more messages to read than are left: it waits (read after a pack or the reset), never "failed"
    expect(chatStateFor('out_of_messages')).toBe('waiting_messages');
  });

  it('warms the cache with ONE chat, awaits it, THEN fans out the rest', async () => {
    const entered: string[] = [];
    let releaseFirst = (): void => {};
    const firstGate = new Promise<void>((r) => { releaseFirst = r; });
    const start = vi.fn(async (i: Item) => { entered.push(i.key); if (i.key === 'k0') await firstGate; return ok(i.key); });
    const { o } = orch({ start, concurrency: 4 });
    const p = o.run();
    await tick();
    expect(entered).toEqual(['k0']);
    releaseFirst();
    const jobs = await p;
    expect(entered.slice(1).sort()).toEqual(['k1', 'k2']);
    expect(jobs.every((j) => j.state === 'done')).toBe(true);
    expect(jobs.every((j) => j.noteId)).toBe(true);
  });

  it('bounds concurrency of the fan-out', async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    const start = vi.fn(async (i: Item) => { inFlight += 1; maxInFlight = Math.max(maxInFlight, inFlight); await tick(2); inFlight -= 1; return ok(i.key); });
    const { o } = orch({ start, items: items(9), concurrency: 2 });
    await o.run();
    expect(maxInFlight).toBeLessThanOrEqual(2);
  });

  it('one chat failing never fails the batch', async () => {
    const start = vi.fn(async (i: Item) => { if (i.key === 'k1') throw new Error('boom'); return ok(i.key); });
    const { o } = orch({ start });
    const jobs = await o.run();
    expect(Object.fromEntries(jobs.map((j) => [j.key, j.state]))).toEqual({ k0: 'done', k1: 'failed', k2: 'done' });
  });

  // [P99 · owner, Prompt 92, 8 Dec] pins moved: unstarted chats used to fail with 'failed_usage_limit' once the
  // rep's AI allowance was used up, and the orchestrator took an `isExhausted` start-gate. The per-rep cost stop is
  // removed: the orchestrator has no cost gate at all, so every chat is started. (Messages are counted per chat by
  // the extract step itself: a chat without enough messages comes back 'waiting_messages', tested above.)
  it('NEGATIVE: there is no cost start-gate: every chat is started and none ends on a usage limit', async () => {
    const start = vi.fn(async (i: Item) => ok(i.key));
    const { o } = orch({ start, items: items(6), concurrency: 3 });
    const jobs = await o.run();
    expect(jobs.every((j) => j.state === 'done')).toBe(true);
    expect(jobs.some((j) => j.state === 'failed_usage_limit')).toBe(false);
    expect(start).toHaveBeenCalledTimes(6);
    expect('isExhausted' in (o as unknown as { deps: object }).deps).toBe(false);
  });

  it('the kill switch stops new chats from starting', async () => {
    const start = vi.fn(async (i: Item) => ok(i.key));
    const { o } = orch({ start, isPaused: async () => true, items: items(2) });
    const jobs = await o.run();
    expect(jobs.every((j) => j.state === 'failed')).toBe(true);
    expect(start).not.toHaveBeenCalled();
  });

  it('reports progress as states advance', async () => {
    const seen: ChatJob[][] = [];
    const { o } = orch({ onProgress: (j) => seen.push(j.map((x) => ({ ...x }))) });
    await o.run();
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.at(-1)!.every((j) => j.state === 'done')).toBe(true);
  });
});
