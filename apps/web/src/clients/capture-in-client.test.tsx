import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, waitFor, within, fireEvent, configure } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../App.js';

// App-level integration: the whole app renders per step, so allow for a busy machine (full-suite runs).
configure({ asyncUtilTimeout: 5000 });
vi.setConfig({ testTimeout: 30_000 });

/**
 * [P36-3] The old `?view=capture` link lands on the Clients list (never blank, never a 404); first-run
 * onboarding goes through "New client from a chat" and still reaches the Book Scan; and every capture type
 * is on the client's own page.
 */
function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}
const SESSION = { user: { id: 'u1', email: 'rep@example.com', referralCode: 'r1', emailVerified: true } };
const seedingStatus = (seeded: boolean) => ({ hasClient: seeded, hasNote: seeded, briefReachable: seeded, seeded, bookScanReady: seeded, nextStep: 'Export a chat.', seeding: { primary: 'whatsapp_export', requiresPasteEntry: false, steps: { android: ['share'], ios: ['files'] } }, fallbacks: [] });
const client = (id: string, name: string) => ({ id, name, phone: null, createdAt: Date.parse('2026-10-01'), leadStatus: null });

afterEach(() => { vi.unstubAllGlobals(); window.history.replaceState({}, '', '/'); });

function stub(opts: { seeded: boolean; clients: ReturnType<typeof client>[] }): void {
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString();
    const method = init?.method ?? 'GET';
    if (url.includes('/me')) return json(200, SESSION);
    if (url.includes('onboarding')) return json(200, seedingStatus(opts.seeded));
    if (url.includes('/import/bulk/files')) return json(200, { ok: true });
    if (url.includes('/import/bulk/parse')) return json(200, { result: { rows: [{ fileName: 'chat.txt', platform: 'android', state: 'new', counterpart: 'Layla' }], repName: 'Wabil', needsRepId: false }, percentOfAllowance: 3 });
    if (url.includes('/status')) return json(200, { jobs: [{ key: 'chat.txt', state: 'done' }], done: true, summary: { chatsImported: 1, promises: 2, requirements: 1 }, started: { 'chat.txt': { clientId: 'c9', noteId: 'n9' } } });
    if (url.endsWith('/import/bulk') && method === 'POST') return json(202, { batchId: 'b' });
    if (url.includes('book-scan') || url.includes('bookscan')) return json(200, { isEmpty: false, message: null, invitation: 'Export your next chat.', items: [{ kind: 'unanswered_question', clientId: 'c9', clientName: 'Layla', headline: 'Layla asked something', receipt: { quote: 'Can you do bulk pricing?', date: '2026-01-16' }, framing: 'worth_checking' }] });
    if (url.includes('/sources/preview')) return json(200, { kind: 'chat', message: 'This looks like a WhatsApp chat.' }); // [P101] what a pasted chat answers
    if (/\/clients(\?|$)/.test(url)) return json(200, { clients: opts.clients });
    if (/\/clients\/[^/]+\/notes/.test(url)) return json(200, { notes: [] });
    return json(404, {});
  }));
}

describe('[P36-3] capture lives inside a client', () => {
  it('the old ?view=capture link redirects to the Clients list', async () => {
    window.history.replaceState({}, '', '/app?view=capture');
    stub({ seeded: true, clients: [client('c1', 'Sara Khan')] });
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'Clients' })).toBeInTheDocument();
    expect(new URLSearchParams(window.location.search).get('view')).not.toBe('capture');
    expect(screen.queryByRole('region', { name: 'Capture' })).toBeNull();
  });

  it('first-run onboarding goes through "New client from a chat" and reaches the Book Scan', { timeout: 20_000 }, async () => {
    stub({ seeded: false, clients: [] });
    const user = userEvent.setup();
    render(<App />);
    await user.click(await screen.findByRole('button', { name: 'Get started' }, { timeout: 5000 }));
    await user.click(await screen.findByRole('button', { name: 'Import chats' }, { timeout: 5000 }));
    const picker = await screen.findByLabelText(/choose the chat export/i /* [P39 · owner] the button reads "Choose the chat export (.zip or .txt)" */, {}, { timeout: 5000 }); // the single-chat "New client from a chat"
    await user.upload(picker, new File(['13/07/2019, 1:00 am - Layla: hi'], 'chat.txt', { type: 'text/plain' }));
    await user.click(await screen.findByRole('button', { name: /^import/i }, { timeout: 5000 }));
    await user.click(await screen.findByRole('button', { name: 'Open Book Scan' }, { timeout: 5000 }));
    expect(await screen.findByText('Layla asked something', {}, { timeout: 5000 })).toBeInTheDocument();
  });

  // [P57 · owner] the button reads "+ Add note", with Type (the pasted-note path) and Record (the voice note) beside the chat import
  // [P101 · owner, Prompt 96, 22 Dec] pin moved: the third option read "Import a WhatsApp chat" and opened the chat
  // import directly. It now reads "Add a chat, an email or a call" (one way in: paste it or upload a file); a chat
  // pasted there is handed to the same chat import, with its text, so the import itself is unchanged.
  it('every capture type is on the client page, behind its one Add button: voice note, a typed note, and a chat, an email or a call', async () => {
    stub({ seeded: true, clients: [client('c1', 'Sara Khan')] });
    const user = userEvent.setup();
    render(<App />);
    await user.click(await screen.findByText('Sara Khan'));
    await waitFor(() => expect(screen.getByRole('heading', { level: 1, name: 'Sara Khan' })).toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: '+ Add note' }));
    expect(screen.getByRole('button', { name: /^Record/ })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^Type/ }));
    expect(screen.getByLabelText('Type a note')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '+ Add note' })); // closes
    await user.click(screen.getByRole('button', { name: '+ Add note' })); // reopens the options
    expect(screen.queryByRole('button', { name: /^Import a WhatsApp chat/ })).toBeNull();
    const option = screen.getByRole('button', { name: /^Add a chat, an email or a call/ });
    expect(option).toHaveTextContent('Paste it or upload a file.');
    await user.click(option);
    expect(await screen.findByRole('heading', { name: 'Add a chat, an email or a call' })).toBeInTheDocument();
    expect(screen.getByLabelText('Upload a file')).toBeInTheDocument();
    const chat = '[01/12/2026, 09:15] Layla Haddad: Hello\n[01/12/2026, 09:16] Sam Karimi: Hi Layla';
    fireEvent.change(screen.getByLabelText('Paste it here'), { target: { value: chat } });
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    // the existing chat import takes over, with the same text and its own consent tick
    expect(await screen.findByLabelText(/consent to import/i)).toBeInTheDocument();
    expect(screen.getByLabelText('Pasted chat export')).toHaveValue(chat);
    const sent = (globalThis.fetch as unknown as { mock: { calls: Array<[unknown, RequestInit | undefined]> } }).mock.calls.find(([u]) => String(u).includes('/sources/preview'))!;
    expect(JSON.parse(decodeURIComponent((sent[1]!.headers as Record<string, string>)['x-tovira-source']!))).toEqual({ clientId: 'c1' });
  });

  // [P101 · owner, Prompt 96, 22 Dec] the count before reading, under the typed-note box
  it('under the Type box, once something is typed: "This will use about N messages." (and the messages left, once known)', async () => {
    stub({ seeded: true, clients: [client('c1', 'Sara Khan')] });
    const user = userEvent.setup();
    render(<App />);
    await user.click(await screen.findByText('Sara Khan'));
    await user.click(await screen.findByRole('button', { name: '+ Add note' }));
    await user.click(screen.getByRole('button', { name: /^Type/ }));
    expect(screen.queryByTestId('uses-line')).toBeNull();
    fireEvent.change(screen.getByLabelText('Type a note'), { target: { value: 'x'.repeat(300) } });
    expect(screen.getByTestId('uses-line')).toHaveTextContent('This will use about 3 messages.');
    expect(screen.getByTestId('uses-line').textContent).not.toMatch(/AED|USD|\$/);
  });

  // [P101 · owner, Prompt 96, 22 Dec] pin moved: it said "a note over 5,000 characters is not sent ... and the chat
  // import opens with the text in it" ('This looks like a whole chat. A note holds up to 5,000 characters, and your text
  // is still here.', then an "Import a WhatsApp chat" button). One item can now use at most 3,000 messages (420,000
  // characters); over that the rep is asked, kindly, to split it. Still nothing is sent and nothing is lost.
  it('NEGATIVE: a note over 420,000 characters is not sent; the text stays in the box, and the rep is asked to split it', async () => {
    stub({ seeded: true, clients: [client('c1', 'Sara Khan')] });
    const user = userEvent.setup();
    render(<App />);
    await user.click(await screen.findByText('Sara Khan'));
    await waitFor(() => expect(screen.getByRole('heading', { level: 1, name: 'Sara Khan' })).toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: '+ Add note' }));
    await user.click(screen.getByRole('button', { name: /^Type/ }));
    const long = 'x'.repeat(420_001);
    fireEvent.change(screen.getByLabelText('Type a note'), { target: { value: long } });
    const posts = () => (globalThis.fetch as unknown as { mock: { calls: Array<[unknown, RequestInit | undefined]> } }).mock.calls.filter(([u, i]) => String(u).includes('/notes/paste') && i?.method === 'POST').length;
    await user.click(screen.getByRole('button', { name: 'Save note' }));
    expect(await screen.findByTestId('note-too-long')).toHaveTextContent('This is longer than Tovira can read in one go. Your text is still here. Split it into two or more parts and add each one.');
    expect(posts()).toBe(0);
    expect(screen.getByLabelText('Type a note')).toHaveValue(long);
    expect(within(screen.getByTestId('note-too-long')).queryByRole('button')).toBeNull();
  });

  it('[owner, 20 Oct] recording a voice note shows the mm:ss timer and the time left (10-minute cap)', async () => {
    stub({ seeded: true, clients: [client('c1', 'Sara Khan')] });
    const stream = { getTracks: () => [] } as unknown as MediaStream;
    vi.stubGlobal('navigator', { ...navigator, mediaDevices: { getUserMedia: async () => stream } });
    vi.stubGlobal('MediaRecorder', class { state = 'recording'; ondataavailable: unknown = null; onstop: (() => void) | null = null; start(): void {} stop(): void { this.state = 'inactive'; this.onstop?.(); } });
    const user = userEvent.setup();
    render(<App />);
    await user.click(await screen.findByText('Sara Khan'));
    await user.click(await screen.findByRole('button', { name: '+ Add note' })); // [P57 · owner] was "+ Add" / "Record voice note"
    await user.click(screen.getByRole('button', { name: /^Record/ }));
    expect(await screen.findByTestId('rec-elapsed')).toHaveTextContent(/^00:0\d$/);
    expect(screen.getByTestId('rec-remaining')).toHaveTextContent(/^· (10:00|09:5\d) left$/);
    expect(screen.getByRole('button', { name: /stop & save/i })).toBeInTheDocument();
  });
});
