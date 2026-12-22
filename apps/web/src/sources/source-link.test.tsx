import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, waitFor, configure } from '@testing-library/react';
import { App } from '../App.js';

configure({ asyncUtilTimeout: 5000 });
vi.setConfig({ testTimeout: 30_000 });

/**
 * [P101 · owner, Prompt 96, 22 Dec] A rep can send an email or a transcript file to Tovira's WhatsApp number; the reply
 * carries a link, /app?source=<id>. Signed in, the app fetches that file's text, opens "Add a chat, an email or a call"
 * with it (no client: the rep says who it is), and takes the parameter off the address so a refresh does not reopen it.
 * Invented people only.
 */
const json = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const EMAIL = {
  kind: 'email', questions: [{ kind: 'client' }],
  participants: [
    { key: 'layla@haddad.example', name: 'Layla Haddad', email: 'layla@haddad.example', wrote: true, copiedOnly: false, isYou: false },
    { key: 'sam@karimi.example', name: 'Sam Karimi', email: 'sam@karimi.example', wrote: false, copiedOnly: false, isYou: true },
  ],
  emails: [{ index: 0, from: 'Layla Haddad', sentAt: '2026-12-01T09:15', subject: 'Quote', forwarded: false }],
  attachments: [], messages: 1, messagesLeft: 4200, line: 'This will use about 1 message. You have 4,200 left.',
};
type Call = [RequestInfo | URL, RequestInit | undefined];
function stub(staged: Response): { calls: () => Call[] } {
  const f = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString();
    if (url.includes('/sources/staged/')) return staged.clone();
    if (url.includes('/sources/preview')) return json(200, EMAIL);
    if (url.endsWith('/me')) return json(200, { user: { id: 'u1', email: 'sam@karimi.example', referralCode: 'r1', emailVerified: true } });
    if (url.includes('onboarding')) return json(200, { hasClient: true, hasNote: true, briefReachable: true, seeded: true, bookScanReady: true, nextStep: '', seeding: { primary: 'whatsapp_export', requiresPasteEntry: false, steps: { android: [], ios: [] } }, fallbacks: [] });
    if (/\/clients(\?|$)/.test(url)) return json(200, { clients: [{ id: 'c1', name: 'Karim Haddad', phone: null, createdAt: 1, leadStatus: null }] });
    return json(404, {});
  });
  vi.stubGlobal('fetch', f);
  return { calls: () => f.mock.calls as Call[] };
}
afterEach(() => { vi.unstubAllGlobals(); window.history.replaceState({}, '', '/'); });

describe('[P101] the link /app?source=<id>', () => {
  it('opens the flow with the file\'s text, looked at straight away, and takes the parameter off the address', async () => {
    window.history.replaceState({}, '', '/app?source=src-1234-abcd');
    const { calls } = stub(json(200, { fileName: 'thread.eml', text: 'From: Layla Haddad\n\nHello Sam' }));
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'Who is the client?' })).toBeInTheDocument();
    expect(calls().filter(([u]) => String(u).includes('/sources/staged/')).map(([u]) => String(u))).toEqual(['/api/sources/staged/src-1234-abcd']);
    const preview = calls().find(([u]) => String(u).includes('/sources/preview'))!;
    expect(JSON.parse(decodeURIComponent((preview[1]!.headers as Record<string, string>)['x-tovira-source']!))).toEqual({ fileName: 'thread.eml', stagedId: 'src-1234-abcd' });
    expect(new TextDecoder().decode(preview[1]!.body as Uint8Array)).toBe('From: Layla Haddad\n\nHello Sam');
    expect(new URLSearchParams(window.location.search).get('source')).toBeNull();
  });
  it('NEGATIVE: the file is no longer waiting: said kindly, with the box to add it; nothing is looked at', async () => {
    window.history.replaceState({}, '', '/app?source=src-gone');
    const { calls } = stub(json(404, {}));
    render(<App />);
    expect(await screen.findByText('That file is no longer waiting. Send it again or add it here.')).toBeInTheDocument();
    expect(screen.getByLabelText('Paste it here')).toHaveValue('');
    expect(calls().some(([u]) => String(u).includes('/sources/preview'))).toBe(false);
    expect(new URLSearchParams(window.location.search).get('source')).toBeNull();
  });
  it('NEGATIVE: an id that is not an id is ignored: nothing is asked for', async () => {
    window.history.replaceState({}, '', '/app?source=../../me');
    const { calls } = stub(json(200, { fileName: 'x', text: 'x' }));
    render(<App />);
    await screen.findByRole('heading', { name: 'Clients' });
    await waitFor(() => expect(calls().length).toBeGreaterThan(0));
    expect(calls().some(([u]) => String(u).includes('/sources/staged/'))).toBe(false);
    expect(screen.queryByTestId('add-source')).toBeNull();
  });
});
