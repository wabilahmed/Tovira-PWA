import { describe, it, expect, vi, afterEach } from 'vitest';
import { CANNOT_FOLLOW, ConnectClient, windowOf } from './connectClient.js';

/** Connect WhatsApp: the API client. Any answer but a real status reads as "the feature does not exist". */
const json = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const STATUS = { state: 'connected', number: '+00 555 010 0199', contactsReady: true, following: 3, history: { state: 'none', progress: null } };
afterEach(() => vi.unstubAllGlobals());
function stub(answer: (url: string, init?: RequestInit) => Response | Promise<Response>) {
  const f = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => answer(String(url), init));
  vi.stubGlobal('fetch', f);
  return f;
}

describe('ConnectClient', () => {
  it('status: 200 with a real status is the status; it asks GET /whatsapp/connect with the session', async () => {
    const f = stub(() => json(200, STATUS));
    expect(await new ConnectClient('/api').status()).toEqual(STATUS);
    expect(f).toHaveBeenCalledWith('/api/whatsapp/connect', expect.objectContaining({ credentials: 'include' }));
  });
  it('NEGATIVE: 404, a server error, a broken body, an unknown state or no network all read as switched off (null)', async () => {
    stub(() => json(404, {}));
    expect(await new ConnectClient('/api').status()).toBeNull();
    stub(() => json(500, STATUS));
    expect(await new ConnectClient('/api').status()).toBeNull();
    stub(() => json(200, { state: 'something_else' }));
    expect(await new ConnectClient('/api').status()).toBeNull();
    stub(() => new Response('<html>', { status: 200 }));
    expect(await new ConnectClient('/api').status()).toBeNull();
    stub(() => { throw new Error('offline'); });
    expect(await new ConnectClient('/api').status()).toBeNull();
  });
  it('start: the one-time link; 409 is "already connected"; anything else failed', async () => {
    const f = stub(() => json(200, { url: 'https://api.example.test/s/abc', expiresInMinutes: 15 }));
    expect(await new ConnectClient('/api').start()).toEqual({ ok: true, url: 'https://api.example.test/s/abc', expiresInMinutes: 15 });
    expect(f).toHaveBeenCalledWith('/api/whatsapp/connect/start', expect.objectContaining({ method: 'POST' }));
    // (owner, Prompt 94 follow-up, 12 Dec) the rep ticked "I understand" before this is ever called, and the server is told
    expect(f.mock.calls[0]![1]!.body).toBe(JSON.stringify({ understood: true }));
    stub(() => json(200, { url: 'https://api.example.test/s/abc', expiresInMinutes: 30 }));
    expect(await new ConnectClient('/api').start()).toMatchObject({ ok: true, expiresInMinutes: 30 });
    stub(() => json(409, { error: 'already_connected' }));
    expect(await new ConnectClient('/api').start()).toEqual({ ok: false, reason: 'already_connected' });
    stub(() => json(500, {}));
    expect(await new ConnectClient('/api').start()).toEqual({ ok: false, reason: 'failed' });
    stub(() => { throw new Error('offline'); });
    expect(await new ConnectClient('/api').start()).toEqual({ ok: false, reason: 'failed' });
  });
  it('contacts: the list, or null when it did not load', async () => {
    stub(() => json(200, { contacts: [{ key: 'k1', name: 'Client A', number: null, followed: false }] }));
    // Pin moved (owner, Prompt 94 follow-up, 12 Dec): the answer is now the contacts AND the unsaved numbers ("Not
    // followed yet"), so the list sits under `contacts`. It was the bare array.
    expect(await new ConnectClient('/api').contacts()).toEqual({ contacts: [{ key: 'k1', name: 'Client A', number: null, followed: false }], notFollowedYet: [] });
    stub(() => json(500, {}));
    expect(await new ConnectClient('/api').contacts()).toBeNull();
  });
  it('contacts: the client a contact joins (same number), the clients to ask about (same name), and the unsaved numbers', async () => {
    stub(() => json(200, {
      contacts: [
        { key: 'k1', name: 'Client A', number: '+00 555 010 0101', followed: false, joins: { id: 'c1', name: 'Client A' }, ask: [] },
        { key: 'k2', name: 'Client B', number: null, followed: false, joins: null, ask: [{ id: 'c2', name: 'Client B' }, { id: 7, name: 'broken' }] },
        { key: 'k3', name: 'Buyer C', number: null, followed: false, joins: null, ask: [] },
      ],
      notFollowedYet: ['+15550009999', '', 5],
    }));
    expect(await new ConnectClient('/api').contacts()).toEqual({
      contacts: [
        { key: 'k1', name: 'Client A', number: '+00 555 010 0101', followed: false, joins: { id: 'c1', name: 'Client A' } },
        { key: 'k2', name: 'Client B', number: null, followed: false, ask: [{ id: 'c2', name: 'Client B' }] },
        { key: 'k3', name: 'Buyer C', number: null, followed: false },
      ],
      notFollowedYet: ['+15550009999'],
    });
  });
  it('status: the 24-hour window is carried; a status without one has none (read as used); removed clients are carried', async () => {
    stub(() => json(200, { ...STATUS, window: { state: 'open', closesAt: 1_800_000_000_000, msLeft: 3_600_000 } }));
    expect((await new ConnectClient('/api').status())?.window).toEqual({ state: 'open', closesAt: 1_800_000_000_000, msLeft: 3_600_000 });
    stub(() => json(200, { ...STATUS, window: { state: 'closed' } }));
    expect((await new ConnectClient('/api').status())?.window).toEqual({ state: 'closed', closesAt: null, msLeft: null });
    stub(() => json(200, { ...STATUS, window: { state: 'whatever' } }));
    expect(windowOf(await new ConnectClient('/api').status())).toEqual({ state: 'used', closesAt: null, msLeft: null });
    stub(() => json(200, STATUS));
    expect(windowOf(await new ConnectClient('/api').status())).toEqual({ state: 'used', closesAt: null, msLeft: null });
    stub(() => json(200, { ...STATUS, removedClients: ['c9', 4] }));
    expect((await new ConnectClient('/api').unfollow('k1', false))?.removedClients).toEqual(['c9']);
  });
  it('follow: "same person" answers and unsaved numbers are sent only when there are some', async () => {
    const f = stub(() => json(200, { ...STATUS, fromToday: false }));
    const c = new ConnectClient('/api');
    await c.follow(['k1'], { same: {}, numbers: [] });
    await c.follow(['k1', 'k2'], { same: { k2: 'c2' } });
    await c.follow([], { numbers: [{ number: '+15550009999', name: 'Buyer D' }] });
    expect(f.mock.calls.map(([, init]) => init?.body)).toEqual([
      JSON.stringify({ keys: ['k1'] }),
      JSON.stringify({ keys: ['k1', 'k2'], same: { k2: 'c2' } }),
      JSON.stringify({ keys: [], numbers: [{ number: '+15550009999', name: 'Buyer D' }] }),
    ]);
  });
  it('follow: 409 cannot_follow carries the server line (or a plain one of ours); never a raw error', async () => {
    stub(() => json(409, { error: 'cannot_follow', message: 'That name is already followed from another number.' }));
    expect(await new ConnectClient('/api').follow(['k1'])).toEqual({ cannotFollow: 'That name is already followed from another number.' });
    stub(() => json(409, { error: 'cannot_follow' }));
    expect(await new ConnectClient('/api').follow(['k1'])).toEqual({ cannotFollow: CANNOT_FOLLOW });
    expect(CANNOT_FOLLOW).toBe('Couldn’t follow one of those just now. Nothing changed. Check the name and try again.');
  });
  it('NEGATIVE: start without the server\'s yes (400 confirm_first) is a failure, never a link', async () => {
    stub(() => json(400, { error: 'confirm_first' }));
    expect(await new ConnectClient('/api').start()).toEqual({ ok: false, reason: 'failed' });
  });
  it('hide: posts the number; only the server\'s yes counts (owner, Prompt 94 small fixes)', async () => {
    const f = stub(() => json(200, { ok: true }));
    expect(await new ConnectClient('/api').hide('+15550009999')).toBe(true);
    expect(f.mock.calls[0]![0]).toBe('/api/whatsapp/connect/hide');
    expect(f.mock.calls[0]![1]).toMatchObject({ method: 'POST', body: JSON.stringify({ number: '+15550009999' }) });
  });
  it('NEGATIVE: hide: switched off or not listed (404), a server error, a body without ok, or no network is a failure', async () => {
    for (const answer of [() => json(404, {}), () => json(500, { ok: true }), () => json(200, {}), () => new Response('<html>', { status: 200 }), () => { throw new Error('offline'); }]) {
      stub(answer);
      expect(await new ConnectClient('/api').hide('+15550009999')).toBe(false);
    }
  });
  it('read on demand: posts the client, answers how many were handed to the reader and how many wait', async () => {
    const f = stub(() => json(200, { read: 12, waiting: 3 }));
    expect(await new ConnectClient('/api').read('c1')).toEqual({ read: 12, waiting: 3 });
    expect(f.mock.calls[0]![0]).toBe('/api/whatsapp/connect/read');
    expect(f.mock.calls[0]![1]).toMatchObject({ method: 'POST', body: JSON.stringify({ clientId: 'c1' }) });
  });
  it('NEGATIVE: read on demand never fails: switched off (404), a server error, a broken body or no network read as nothing', async () => {
    for (const answer of [() => json(404, {}), () => json(500, { read: 5 }), () => json(200, { read: 'many', waiting: -2 }), () => new Response('<html>', { status: 200 }), () => { throw new Error('offline'); }]) {
      stub(answer);
      expect(await new ConnectClient('/api').read('c1')).toEqual({ read: 0, waiting: 0 });
    }
  });
  it('follow, unfollow, history and disconnect send what the rep chose', async () => {
    const f = stub((url) => json(200, url.endsWith('/follow') ? { ...STATUS, fromToday: true } : STATUS));
    const c = new ConnectClient('/api');
    expect(await c.follow(['k1', 'k2'])).toEqual({ ...STATUS, fromToday: true });
    expect(await c.unfollow('k1', false)).toEqual(STATUS);
    expect(await c.history(['k2'])).toEqual({ ok: true, status: STATUS });
    expect(await c.disconnect(true)).toEqual(STATUS);
    const sent = f.mock.calls.map(([url, init]) => [url, init?.method, init?.body]);
    expect(sent).toEqual([
      ['/api/whatsapp/connect/follow', 'POST', JSON.stringify({ keys: ['k1', 'k2'] })],
      ['/api/whatsapp/connect/unfollow', 'POST', JSON.stringify({ key: 'k1', keep: false })],
      ['/api/whatsapp/connect/history', 'POST', JSON.stringify({ keys: ['k2'] })],
      ['/api/whatsapp/connect', 'DELETE', JSON.stringify({ keep: true })],
    ]);
  });
  it('history: 402 carries the server line; another failure is "failed"', async () => {
    stub(() => json(402, { error: 'out_of_messages', message: 'These chats have 8,400 messages. You have 5,000 left.' }));
    expect(await new ConnectClient('/api').history(['k1'])).toEqual({ ok: false, reason: 'out_of_messages', message: 'These chats have 8,400 messages. You have 5,000 left.' });
    stub(() => json(500, {}));
    expect(await new ConnectClient('/api').history(['k1'])).toEqual({ ok: false, reason: 'failed' });
  });
  it('NEGATIVE: a failed follow, unfollow or disconnect is null, never a made-up status', async () => {
    stub(() => json(500, {}));
    const c = new ConnectClient('/api');
    expect(await c.follow(['k1'])).toBeNull();
    expect(await c.unfollow('k1', true)).toBeNull();
    expect(await c.disconnect(false)).toBeNull();
  });
});
