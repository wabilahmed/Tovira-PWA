import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, waitFor, configure } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../App.js';
import { WhatsAppConnectProvider } from './useWhatsAppConnect.js';
import { useReadWaiting, WaitingWhatsApp } from './useReadWaiting.js';
import type { ConnectApi, ConnectStatus } from './connectClient.js';
import { FOLLOWING, NOT_CONNECTED, fakeApi } from './testkit.js';

configure({ asyncUtilTimeout: 8000 });
vi.setConfig({ testTimeout: 40_000 });

/**
 * (owner, Prompt 94 follow-up, 12 Dec) "Read on demand. Opening a client or a brief reads any waiting messages for that
 * client first, if the rep has messages left." The hook, and then the real app: the client page and the brief.
 */
function Probe({ clientId, onRead }: { clientId: string; onRead: () => void }): JSX.Element {
  const r = useReadWaiting(clientId, onRead);
  return <div><span data-testid="waiting">{r.waiting}</span><button onClick={() => void r.read().then(() => document.body.setAttribute('data-read-done', '1'))}>again</button></div>;
}
function probe(s: ConnectStatus | null, over: Partial<ConnectApi> = {}) {
  const api = fakeApi({ status: vi.fn(async () => s), ...over });
  const onRead = vi.fn();
  const view = render(<WhatsAppConnectProvider api={api}><Probe clientId="c1" onRead={onRead} /></WhatsAppConnectProvider>);
  return { api, onRead, user: userEvent.setup(), ...view };
}
afterEach(() => { vi.unstubAllGlobals(); window.history.replaceState({}, '', '/'); document.body.removeAttribute('data-read-done'); });

describe('read on demand: the hook', () => {
  it('connected: the client is read when its page opens; messages handed to the reader call back once', async () => {
    const { api, onRead } = probe(FOLLOWING, { read: vi.fn(async () => ({ read: 12, waiting: 0 })) });
    await waitFor(() => expect(api.read).toHaveBeenCalledWith('c1'));
    await waitFor(() => expect(onRead).toHaveBeenCalledTimes(1));
    expect(api.read).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('waiting')).toHaveTextContent('0');
  });
  it('nothing was waiting: no call back', async () => {
    const { api, onRead } = probe(FOLLOWING);
    await waitFor(() => expect(api.read).toHaveBeenCalledTimes(1));
    await new Promise((r) => setTimeout(r, 20));
    expect(onRead).not.toHaveBeenCalled();
  });
  it('no messages left: what stays waiting is reported', async () => {
    const { onRead } = probe(FOLLOWING, { read: vi.fn(async () => ({ read: 0, waiting: 7 })) });
    await waitFor(() => expect(screen.getByTestId('waiting')).toHaveTextContent('7'));
    expect(onRead).not.toHaveBeenCalled();
  });
  for (const [name, s] of [['switched off', null], ['not connected', NOT_CONNECTED], ['disconnected', { ...NOT_CONNECTED, state: 'disconnected' }]] as const) {
    it(`NEGATIVE: ${name}: nothing is asked, on open or before a brief`, async () => {
      const { api, user } = probe(s as ConnectStatus | null);
      await new Promise((r) => setTimeout(r, 30));
      await user.click(screen.getByRole('button', { name: 'again' }));
      await waitFor(() => expect(document.body).toHaveAttribute('data-read-done', '1'));
      expect(api.read).not.toHaveBeenCalled();
    });
  }
  it('NEGATIVE: a read that throws, or never answers, never holds the screen: read() still settles', async () => {
    const read = vi.fn<ConnectApi['read']>(async () => { throw new Error('offline'); });
    const { user, onRead } = probe(FOLLOWING, { read });
    await waitFor(() => expect(read).toHaveBeenCalledTimes(1));
    read.mockImplementation(() => new Promise(() => undefined)); // never answers
    await user.click(screen.getByRole('button', { name: 'again' }));
    await waitFor(() => expect(document.body).toHaveAttribute('data-read-done', '1'), { timeout: 6000 });
    expect(onRead).not.toHaveBeenCalled();
    expect(screen.getByTestId('waiting')).toHaveTextContent('0');
  });
});

describe('read on demand: what waits is said in the existing words', () => {
  it('"Waiting for messages", how many, and the way to add more', async () => {
    const onAdd = vi.fn();
    render(<WaitingWhatsApp waiting={7} onAddMessages={onAdd} />);
    const box = screen.getByTestId('wa-waiting');
    expect(box).toHaveAttribute('role', 'status');
    expect(box).toHaveTextContent('Waiting for messages: add messages to read this chat');
    expect(box).toHaveTextContent('7 new WhatsApp messages are saved. Tovira reads them as soon as you add messages or the month resets.');
    await userEvent.setup().click(screen.getByRole('button', { name: 'Add messages' }));
    expect(onAdd).toHaveBeenCalledTimes(1);
  });
  it('one message reads "1 new WhatsApp message is saved"; none shows nothing', () => {
    const { container, rerender } = render(<WaitingWhatsApp waiting={1} onAddMessages={vi.fn()} />);
    expect(container).toHaveTextContent('1 new WhatsApp message is saved. Tovira reads it as soon as you add messages or the month resets.');
    rerender(<WaitingWhatsApp waiting={0} onAddMessages={vi.fn()} />);
    expect(container).toBeEmptyDOMElement();
  });
});

// The real app, the API stubbed (as processing-app.test.tsx does).
const json = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const SESSION = { user: { id: 'u1', email: 'rep@example.com', referralCode: 'r1', emailVerified: true } };
const seeding = { hasClient: true, hasNote: true, briefReachable: true, seeded: true, bookScanReady: true, nextStep: '', seeding: { primary: 'whatsapp_export', requiresPasteEntry: false, steps: { android: [], ios: [] } }, fallbacks: [] };
const client = { id: 'c1', name: 'Client A', phone: null, createdAt: Date.parse('2026-10-01'), leadStatus: null };
const BRIEF = { clientName: 'Client A', empty: true, openPromises: [], needsConfirmation: [], keyPeople: [], personalNotes: [], concerns: [], relatedNotes: [] };
function stubApp(opts: { connect: unknown | null; read?: () => Response | Promise<Response> }): string[] {
  const calls: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString();
    const method = init?.method ?? 'GET';
    calls.push(`${method} ${url.replace(/^.*?(\/whatsapp|\/clients|\/processing)/, '$1')}${method === 'POST' && url.includes('/whatsapp/connect/read') ? ` ${String(init?.body)}` : ''}`);
    if (url.endsWith('/whatsapp/connect/read')) return opts.read ? opts.read() : json(200, { read: 0, waiting: 0 });
    if (url.endsWith('/whatsapp/connect')) return opts.connect ? json(200, opts.connect) : json(404, {});
    if (url.includes('/processing')) return json(200, { items: [], working: 0 });
    if (url.includes('/me')) return json(200, SESSION);
    if (url.includes('onboarding')) return json(200, seeding);
    if (/\/clients\/c1\/brief/.test(url)) return json(200, BRIEF);
    if (/\/clients(\?|$)/.test(url)) return json(200, { clients: [client] });
    if (/\/clients\/[^/]+\/notes/.test(url)) return json(200, { notes: [] });
    return json(404, {});
  }));
  return calls;
}
const CONNECTED_STATUS = { state: 'connected', number: '+00 555 010 0199', contactsReady: true, following: 1, history: { state: 'done', progress: null }, window: { state: 'used', closesAt: null, msLeft: null } };
const READ = 'POST /whatsapp/connect/read {"clientId":"c1"}';
async function openClient(): Promise<ReturnType<typeof userEvent.setup>> {
  const user = userEvent.setup();
  render(<App />);
  await user.click(await screen.findByText('Client A'));
  await waitFor(() => expect(screen.getByRole('heading', { level: 1, name: 'Client A' })).toBeInTheDocument());
  return user;
}

describe('read on demand: in the app', () => {
  it('opening a client reads its waiting messages; messages handed to the reader show through the processing state', async () => {
    const calls = stubApp({ connect: CONNECTED_STATUS, read: () => json(200, { read: 12, waiting: 0 }) });
    await openClient();
    await waitFor(() => expect(calls).toContain(READ));
    // the same refresh an import triggers: the processing status and this client's notes are asked again afterwards
    const at = calls.indexOf(READ);
    await waitFor(() => expect(calls.slice(at + 1).some((c) => c.startsWith('GET /processing'))).toBe(true));
    await waitFor(() => expect(calls.slice(at + 1).some((c) => c.startsWith('GET /clients/c1/notes'))).toBe(true));
    expect(screen.queryByTestId('wa-waiting')).toBeNull();
  });
  it('opening a brief reads first, then the brief', async () => {
    const calls = stubApp({ connect: CONNECTED_STATUS });
    const user = await openClient();
    await waitFor(() => expect(calls.filter((c) => c === READ)).toHaveLength(1)); // the page opening
    await user.click(await screen.findByRole('button', { name: 'Pre-meeting brief' }));
    expect(await screen.findByText(/Nothing logged yet for Client A/)).toBeInTheDocument();
    expect(calls.filter((c) => c === READ)).toHaveLength(2);
    expect(calls.lastIndexOf(READ)).toBeLessThan(calls.findIndex((c) => c.startsWith('GET /clients/c1/brief')));
  });
  it('no messages left: "Waiting for messages" with the way to add more', async () => {
    stubApp({ connect: CONNECTED_STATUS, read: () => json(200, { read: 0, waiting: 5 }) });
    const user = await openClient();
    const box = await screen.findByTestId('wa-waiting');
    expect(box).toHaveTextContent('Waiting for messages: add messages to read this chat');
    expect(box).toHaveTextContent('5 new WhatsApp messages are saved.');
    await user.click(screen.getByRole('button', { name: 'Add messages' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Subscription' })).toBeInTheDocument();
  });
  it('NEGATIVE: the read fails: the page and the brief open all the same, and no error is shown', async () => {
    const calls = stubApp({ connect: CONNECTED_STATUS, read: () => json(500, {}) });
    const user = await openClient();
    await waitFor(() => expect(calls).toContain(READ));
    await user.click(await screen.findByRole('button', { name: 'Pre-meeting brief' }));
    expect(await screen.findByText(/Nothing logged yet for Client A/)).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByTestId('wa-waiting')).toBeNull();
  });
  it('NEGATIVE: switched off: nothing is asked of the connection but its status', async () => {
    const calls = stubApp({ connect: null });
    const user = await openClient();
    await user.click(await screen.findByRole('button', { name: 'Pre-meeting brief' }));
    expect(await screen.findByText(/Nothing logged yet for Client A/)).toBeInTheDocument();
    expect(calls.filter((c) => c.includes('/whatsapp/connect/read'))).toEqual([]);
  });
});
