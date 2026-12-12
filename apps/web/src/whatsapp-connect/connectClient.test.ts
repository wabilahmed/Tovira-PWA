import { describe, it, expect, vi, afterEach } from 'vitest';
import { ConnectClient } from './connectClient.js';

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
    expect(await new ConnectClient('/api').contacts()).toEqual([{ key: 'k1', name: 'Client A', number: null, followed: false }]);
    stub(() => json(500, {}));
    expect(await new ConnectClient('/api').contacts()).toBeNull();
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
