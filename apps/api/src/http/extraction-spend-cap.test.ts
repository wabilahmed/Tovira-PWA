/**
 * [P99 · owner, Prompt 92, 8 Dec] Pin moved. This file used to prove that a rep at 100% of the monthly AI allowance
 * had their extraction held back (the per-rep cost stop). The owner removed that stop: "A rep who has paid messages
 * left must never be blocked for cost reasons." So it now proves the opposite for cost, and keeps the original promise
 * for the one limit that remains, messages: a capture that must wait QUEUES, untouched (no attempt counted, never
 * needs_review), and capture, export and delete still work.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { createApiServer } from '../server.js';
import { buildInMemoryDeps, type TestDeps } from './test-deps.js';
import { listenForTest } from '../test-support/listen.js';

let server: Server;
let base: string;
let deps: TestDeps;

beforeAll(async () => {
  deps = buildInMemoryDeps();
  server = createApiServer(deps);
  await listenForTest(server);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => { await new Promise<void>((r) => server.close(() => r())); });

const H = (t: string) => ({ authorization: `Bearer ${t}`, 'content-type': 'application/json' });
async function signup(email: string): Promise<{ token: string; userId: string }> {
  const b = (await (await fetch(`${base}/auth/signup`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: 'password123', consent: true }) })).json()) as { token: string; user: { id: string } };
  return { token: b.token, userId: b.user.id };
}

describe('[P99-A] a rep past the old cost line is read as usual; only messages make a capture wait', () => {
  it('a rep whose AI cost reached the old line still has their note read (no cost stop)', async () => {
    const { token, userId } = await signup('spend-capped@example.com');
    await deps.exhaustAllowance(userId); // the old AED line, reached
    const clientId = ((await (await fetch(`${base}/clients`, { method: 'POST', headers: H(token), body: JSON.stringify({ name: 'Acme' }) })).json()) as { id: string }).id;
    const noteId = ((await (await fetch(`${base}/clients/${clientId}/notes/paste`, { method: 'POST', headers: H(token), body: JSON.stringify({ text: 'Kai promised the deposit by Friday.' }) })).json()) as { id: string }).id;
    await deps.runSweep();
    expect((await deps.notes.findByIdForUser(userId, noteId))!.status).toBe('extracted'); // read, not held back
  });

  it('NEGATIVE: with no messages left the note stays queued and UNTOUCHED; capture + export + delete still work', async () => {
    const { token, userId } = await signup('no-messages@example.com');
    await deps.useAllMessages(userId);
    const clientId = ((await (await fetch(`${base}/clients`, { method: 'POST', headers: H(token), body: JSON.stringify({ name: 'Acme' }) })).json()) as { id: string }).id;
    // Capture still works (never lose a capture): the note queues.
    const noteId = ((await (await fetch(`${base}/clients/${clientId}/notes/paste`, { method: 'POST', headers: H(token), body: JSON.stringify({ text: 'Kai promised the deposit by Friday.' }) })).json()) as { id: string }).id;

    await deps.runSweep();
    await deps.runSweep(6);

    // Left exactly as captured: queued, not failed, and its retry budget untouched (attempt count 0).
    const note = (await deps.notes.findByIdForUser(userId, noteId))!;
    expect(note.status).toBe('pending_extraction');
    expect(note.sweepAttempts).toBe(0);
    const promises = (await (await fetch(`${base}/promises`, { headers: H(token) })).json()) as { promises: unknown[] };
    expect(promises.promises).toHaveLength(0); // nothing read

    expect((await fetch(`${base}/account/export`, { headers: H(token) })).status).toBe(200);
    expect((await fetch(`${base}/account`, { method: 'DELETE', headers: H(token) })).status).toBe(200);
  });

  it('a rep with messages left extracts normally', async () => {
    const { token, userId } = await signup('spend-ok@example.com');
    const clientId = ((await (await fetch(`${base}/clients`, { method: 'POST', headers: H(token), body: JSON.stringify({ name: 'Beta' }) })).json()) as { id: string }).id;
    const noteId = ((await (await fetch(`${base}/clients/${clientId}/notes/paste`, { method: 'POST', headers: H(token), body: JSON.stringify({ text: 'a note to analyse' }) })).json()) as { id: string }).id;
    await deps.runSweep();
    const note = (await deps.notes.findByIdForUser(userId, noteId))!;
    expect(['extracted', 'needs_review']).toContain(note.status); // processed, not skipped
  });
});
