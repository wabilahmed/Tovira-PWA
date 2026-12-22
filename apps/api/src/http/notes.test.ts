import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { createApiServer } from '../server.js';
import { buildInMemoryDeps, type TestDeps } from './test-deps.js';
import { InMemoryStorage } from '../adapters/storage/in-memory.js';
import { AudioRetentionService } from '../services/media/audio-retention-service.js';
import { listenForTest } from '../test-support/listen.js';

let server: Server;
let base: string;
let storage: InMemoryStorage;
let deps: TestDeps;

beforeAll(async () => {
  deps = buildInMemoryDeps();
  storage = deps.storage;
  server = createApiServer(deps);
  await listenForTest(server);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((r) => server.close(() => r()));
});

async function signup(email: string): Promise<string> {
  const res = await fetch(`${base}/auth/signup`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password: 'password123' }),
  });
  return ((await res.json()) as { token: string }).token;
}
async function createClient(token: string, name: string): Promise<string> {
  const res = await fetch(`${base}/clients`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ name }),
  });
  return ((await res.json()) as { id: string }).id;
}
function uploadVoice(token: string, clientId: string, bytes: Uint8Array): Promise<Response> {
  return fetch(`${base}/clients/${clientId}/notes/voice`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'audio/webm' },
    body: bytes,
  });
}

const audio = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 5, 6, 7, 8]); // WebM/EBML magic + payload (VOICE-GATE requires a real recorder container)

describe('voice note upload', () => {
  it('stores the raw audio and creates a pending-transcription note under the client', async () => {
    const token = await signup('rec@example.com');
    const clientId = await createClient(token, 'Meridian Corp');
    const res = await uploadVoice(token, clientId, audio);
    expect(res.status).toBe(201);
    const note = (await res.json()) as { id: string; source: string; status: string; audioKey: string };
    expect(note.source).toBe('voice');
    expect(note.status).toBe('pending_transcription');
    expect(storage.has(note.audioKey)).toBe(true); // audio persisted server-side

    // Appears in the client's notes.
    const list = (await (await fetch(`${base}/clients/${clientId}/notes`, {
      headers: { authorization: `Bearer ${token}` },
    })).json()) as { notes: Array<{ id: string }> };
    expect(list.notes.map((n) => n.id)).toContain(note.id);
  });

  // [P18-10k] Listing notes for a client that does not exist (or isn't the rep's) is 404, not a
  // reassuring 200 with an empty list — the UI should treat an unknown client as not found.
  it('[P18-10k] GET notes for an unknown client is 404, not 200-empty', async () => {
    const token = await signup('unknown-client@example.com');
    const res = await fetch(`${base}/clients/00000000-0000-4000-8000-000000000000/notes`, {
      headers: { authorization: `Bearer ${token}` },
    });
    expect(res.status).toBe(404);
  });

  it('serves the stored audio back for playback', async () => {
    const token = await signup('play@example.com');
    const clientId = await createClient(token, 'Acme');
    const note = (await (await uploadVoice(token, clientId, audio)).json()) as { id: string };
    const res = await fetch(`${base}/notes/${note.id}/audio`, {
      headers: { authorization: `Bearer ${token}` },
    });
    expect(res.status).toBe(200);
    const body = new Uint8Array(await res.arrayBuffer());
    expect([...body]).toEqual([...audio]);
  });

  // [AUDIO-RETENTION Task 2] Once a recording has aged out, playback returns a CLEAR state — not a
  // bare 404. The rep sees the recording is no longer kept and that the transcript remains.
  it('returns a clear "no longer kept" state (410), not a bare 404, once the audio has aged out', async () => {
    const token = await signup('expired@example.com');
    const clientId = await createClient(token, 'Expiry Co');
    const note = (await (await uploadVoice(token, clientId, audio)).json()) as { id: string; audioKey: string };
    // Transcribe (stamps the retention clock), then age the recording out via the real sweep.
    await fetch(`${base}/notes/${note.id}/transcribe`, { method: 'POST', headers: { authorization: `Bearer ${token}` } });
    const FAR_FUTURE = Date.now() + 365 * 24 * 60 * 60 * 1000;
    const swept = await new AudioRetentionService(
      { allUserIds: () => deps.auth.allUserIds(), notes: deps.notes, storage: deps.storage },
      () => FAR_FUTURE,
    ).sweep();
    expect(swept).toBe(1);

    const res = await fetch(`${base}/notes/${note.id}/audio`, { headers: { authorization: `Bearer ${token}` } });
    expect(res.status).toBe(410); // Gone — a definite, documented state
    const body = (await res.json()) as { error: string; message: string };
    expect(body.error).toBe('audio_expired');
    expect(body.message).toMatch(/no longer kept/i);
    expect(body.message).toMatch(/transcript remains/i);

    // The transcript itself is untouched — the note still carries it.
    const list = (await (await fetch(`${base}/clients/${clientId}/notes`, { headers: { authorization: `Bearer ${token}` } })).json()) as { notes: Array<{ id: string; rawText: string | null }> };
    expect(list.notes.find((n) => n.id === note.id)?.rawText).toBe('clear transcript');
  });

  // NEGATIVE: a recording that is merely missing (never aged out) stays a 404 — the "no longer kept"
  // state is reserved for a deliberate retention expiry, never a generic absence.
  it('a genuinely-missing (not expired) recording still returns 404, not the expiry state', async () => {
    const token = await signup('missing-obj@example.com');
    const clientId = await createClient(token, 'Missing Co');
    const note = (await (await uploadVoice(token, clientId, audio)).json()) as { id: string; audioKey: string };
    await deps.storage.delete(note.audioKey); // object gone, but the note is NOT marked audio-expired

    const res = await fetch(`${base}/notes/${note.id}/audio`, { headers: { authorization: `Bearer ${token}` } });
    expect(res.status).toBe(404);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe('not_found');
  });

  // NEGATIVE: a note that NEVER had a recording (a pasted note: audioKey null, never expired) must not
  // claim a recording "no longer kept" — it returns 404, so the 410 state means a real retention expiry.
  it('a note that never had audio returns 404, never the expiry state', async () => {
    const token = await signup('paste-audio@example.com');
    const clientId = await createClient(token, 'Paste Co');
    const note = (await (await fetch(`${base}/clients/${clientId}/notes/paste`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ text: 'a pasted message with no recording' }),
    })).json()) as { id: string };

    const res = await fetch(`${base}/notes/${note.id}/audio`, { headers: { authorization: `Bearer ${token}` } });
    expect(res.status).toBe(404);
    expect(((await res.json()) as { error: string }).error).toBe('not_found');
  });

  // [P1-5] transcribe a voice note (stub transcriber returns "clear transcript")
  it('transcribes a voice note and stores the transcript', async () => {
    const token = await signup('transcribe@example.com');
    const clientId = await createClient(token, 'Transcribe Corp');
    const note = (await (await uploadVoice(token, clientId, audio)).json()) as { id: string };
    const res = await fetch(`${base}/notes/${note.id}/transcribe`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}` },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { note: { rawText: string; status: string } };
    expect(body.note.rawText).toBe('clear transcript');
    expect(body.note.status).toBe('pending_extraction');
  });

  it('rejects transcribing another rep\'s note (404)', async () => {
    const tokenA = await signup('a-tr@example.com');
    const tokenB = await signup('b-tr@example.com');
    const clientA = await createClient(tokenA, 'A TR');
    const note = (await (await uploadVoice(tokenA, clientA, audio)).json()) as { id: string };
    const res = await fetch(`${base}/notes/${note.id}/transcribe`, {
      method: 'POST',
      headers: { authorization: `Bearer ${tokenB}` },
    });
    expect(res.status).toBe(404);
  });

  // [P2-2] client timeline
  it('lists notes newest-first with date and source', async () => {
    const token = await signup('timeline@example.com');
    const clientId = await createClient(token, 'Timeline Corp');
    const paste = (text: string) =>
      fetch(`${base}/clients/${clientId}/notes/paste`, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ text }),
      });
    await paste('older message here');
    await paste('newer message here');
    const list = (await (await fetch(`${base}/clients/${clientId}/notes`, {
      headers: { authorization: `Bearer ${token}` },
    })).json()) as { notes: Array<{ rawText: string; source: string; createdAt: number }> };
    expect(list.notes[0]!.rawText).toContain('newer'); // newest first
    expect(list.notes[1]!.rawText).toContain('older');
    expect(list.notes[0]!.source).toBe('paste');
    expect(typeof list.notes[0]!.createdAt).toBe('number');
  });

  it('shows a voice note in a processing state before transcription', async () => {
    const token = await signup('processing@example.com');
    const clientId = await createClient(token, 'Processing Corp');
    await uploadVoice(token, clientId, audio);
    const list = (await (await fetch(`${base}/clients/${clientId}/notes`, {
      headers: { authorization: `Bearer ${token}` },
    })).json()) as { notes: Array<{ status: string }> };
    expect(list.notes[0]!.status).toBe('pending_transcription');
  });

  it('never shows another rep\'s notes in a client timeline', async () => {
    const tokenA = await signup('a-tl@example.com');
    const tokenB = await signup('b-tl@example.com');
    const clientA = await createClient(tokenA, 'A Timeline');
    await fetch(`${base}/clients/${clientA}/notes/paste`, {
      method: 'POST',
      headers: { authorization: `Bearer ${tokenA}`, 'content-type': 'application/json' },
      body: JSON.stringify({ text: 'A private note' }),
    });
    // B asks for A's client timeline → 404 (isolation). [P18-10k] A client that isn't B's is not found —
    // not a 200 with an empty list, which would confirm the id exists for someone else.
    const res = await fetch(`${base}/clients/${clientA}/notes`, {
      headers: { authorization: `Bearer ${tokenB}` },
    });
    expect(res.status).toBe(404);
  });

  // [P1-6] extract structured facts from a note (stub model → valid empty facts)
  it('extracts a note and marks it extracted', async () => {
    const token = await signup('extract@example.com');
    const clientId = await createClient(token, 'Extract Corp');
    const noteRes = await fetch(`${base}/clients/${clientId}/notes/paste`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ text: 'quick catch-up, nothing to action' }),
    });
    const note = (await noteRes.json()) as { id: string };
    // [ASYNC-EXTRACT] /extract now accepts + queues (202); the sweep is the processor.
    const res = await fetch(`${base}/notes/${note.id}/extract`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}` },
    });
    expect(res.status).toBe(202);
    expect(((await res.json()) as { status: string }).status).toBe('queued');
    await deps.runSweep();
    const listed = ((await (await fetch(`${base}/clients/${clientId}/notes`, { headers: { authorization: `Bearer ${token}` } })).json()) as { notes: Array<{ id: string; status: string; extracted: unknown }> }).notes.find((n) => n.id === note.id)!;
    expect(listed.status).toBe('extracted');
    expect(listed.extracted).not.toBeNull();
  });

  it('rejects extracting another rep\'s note (404)', async () => {
    const tokenA = await signup('a-ex@example.com');
    const tokenB = await signup('b-ex@example.com');
    const clientA = await createClient(tokenA, 'A EX');
    const note = (await (await fetch(`${base}/clients/${clientA}/notes/paste`, {
      method: 'POST',
      headers: { authorization: `Bearer ${tokenA}`, 'content-type': 'application/json' },
      body: JSON.stringify({ text: 'hello there' }),
    })).json()) as { id: string };
    const res = await fetch(`${base}/notes/${note.id}/extract`, {
      method: 'POST',
      headers: { authorization: `Bearer ${tokenB}` },
    });
    expect(res.status).toBe(404);
  });

  // [P4-4] follow-up draft — drafts only, never sends
  it('drafts a follow-up from a note and returns it (nothing sent)', async () => {
    const token = await signup('followup@example.com');
    const clientId = await createClient(token, 'Follow Corp');
    const note = (await (await fetch(`${base}/clients/${clientId}/notes/paste`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ text: 'good meeting, will send the deck tomorrow' }),
    })).json()) as { id: string };
    const res = await fetch(`${base}/notes/${note.id}/follow-up`, { method: 'POST', headers: { authorization: `Bearer ${token}` } });
    expect(res.status).toBe(200);
    expect(typeof ((await res.json()) as { draft: string }).draft).toBe('string');
  });

  it('rejects drafting a follow-up for another rep\'s note (404)', async () => {
    const a = await signup('a-fu@example.com');
    const b = await signup('b-fu@example.com');
    const clientA = await createClient(a, 'A FU');
    const note = (await (await fetch(`${base}/clients/${clientA}/notes/paste`, {
      method: 'POST',
      headers: { authorization: `Bearer ${a}`, 'content-type': 'application/json' },
      body: JSON.stringify({ text: 'hello there' }),
    })).json()) as { id: string };
    const res = await fetch(`${base}/notes/${note.id}/follow-up`, { method: 'POST', headers: { authorization: `Bearer ${b}` } });
    expect(res.status).toBe(404);
  });

  // [P1-4] paste a message
  it('stores a pasted message verbatim (emojis + line breaks preserved), queued for extraction', async () => {
    const token = await signup('paste@example.com');
    const clientId = await createClient(token, 'Northwind');
    const text = 'hey 👋 thanks for the samples!\nthe team liked them\n— pricing is still high 💸';
    const res = await fetch(`${base}/clients/${clientId}/notes/paste`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ text }),
    });
    expect(res.status).toBe(201);
    const note = (await res.json()) as { source: string; rawText: string; status: string };
    expect(note.source).toBe('paste');
    expect(note.rawText).toBe(text); // verbatim
    expect(note.status).toBe('pending_extraction'); // queued for extraction
  });

  it('rejects an empty / whitespace-only paste, storing nothing', async () => {
    const token = await signup('emptypaste@example.com');
    const clientId = await createClient(token, 'Empty Paste');
    for (const text of ['', '   \n\t ']) {
      const res = await fetch(`${base}/clients/${clientId}/notes/paste`, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ text }),
      });
      expect(res.status).toBe(400);
    }
    const list = (await (await fetch(`${base}/clients/${clientId}/notes`, {
      headers: { authorization: `Bearer ${token}` },
    })).json()) as { notes: unknown[] };
    expect(list.notes).toEqual([]); // nothing stored
  });

  // [P101 · owner, Prompt 96, 22 Dec] pin moved: the limit was 5,000 characters (a note counted as 1 message). A note
  // now counts 1 message per 140 characters, and one item can use at most 3,000 messages (420,000 characters).
  it('accepts a paste up to the limit and rejects beyond it with a clear message (no silent truncation)', async () => {
    const token = await signup('longpaste@example.com');
    const clientId = await createClient(token, 'Long Paste');
    const ok = 'x'.repeat(420_000);
    const okRes = await fetch(`${base}/clients/${clientId}/notes/paste`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ text: ok }),
    });
    expect(okRes.status).toBe(201);
    expect(((await okRes.json()) as { rawText: string }).rawText.length).toBe(420_000);

    const tooLong = 'y'.repeat(420_001);
    const bigRes = await fetch(`${base}/clients/${clientId}/notes/paste`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ text: tooLong }),
    });
    expect(bigRes.status).toBe(413);
    expect(((await bigRes.json()) as { message?: string }).message).toBe('This is longer than Tovira can read in one go. Your text is still here. Split it into two or more parts and add each one.');
  });

  it('does not let a rep paste under another rep\'s client (404)', async () => {
    const tokenA = await signup('a-paste@example.com');
    const tokenB = await signup('b-paste@example.com');
    const clientA = await createClient(tokenA, 'A Paste Corp');
    const res = await fetch(`${base}/clients/${clientA}/notes/paste`, {
      method: 'POST',
      headers: { authorization: `Bearer ${tokenB}`, 'content-type': 'application/json' },
      body: JSON.stringify({ text: 'sneaky' }),
    });
    expect(res.status).toBe(404);
  });

  // NEGATIVE
  it('rejects an unauthenticated upload with 401', async () => {
    const res = await fetch(`${base}/clients/whatever/notes/voice`, {
      method: 'POST',
      headers: { 'content-type': 'audio/webm' },
      body: audio,
    });
    expect(res.status).toBe(401);
  });

  it('does not let a rep upload to another rep\'s client (404, isolation)', async () => {
    const tokenA = await signup('a-rec@example.com');
    const tokenB = await signup('b-rec@example.com');
    const clientA = await createClient(tokenA, 'A Corp');
    const res = await uploadVoice(tokenB, clientA, audio);
    expect(res.status).toBe(404);
  });

  it('returns 404 uploading to a non-existent client', async () => {
    const token = await signup('missing@example.com');
    const res = await uploadVoice(token, '11111111-1111-4111-8111-111111111111', audio);
    expect(res.status).toBe(404);
  });

  it('rejects an empty audio upload', async () => {
    const token = await signup('emptyaudio@example.com');
    const clientId = await createClient(token, 'Empty');
    const res = await uploadVoice(token, clientId, new Uint8Array([]));
    expect(res.status).toBe(400);
  });
});
