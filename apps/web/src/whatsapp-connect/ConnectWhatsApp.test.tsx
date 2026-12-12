import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ConnectWhatsApp } from './ConnectWhatsApp.js';
import { WhatsAppConnectProvider } from './useWhatsAppConnect.js';
import type { ConnectApi, ConnectStatus } from './connectClient.js';
import { CONNECTED, CONTACTS, FOLLOWING, NOT_CONNECTED, READY, WINDOW_CLOSED, WINDOW_OPEN, fakeApi, list } from './testkit.js';
import { timeLeftLine } from './window.js';

/**
 * Connect WhatsApp, the signed-in view: the intro, the link to Meta's sign-up (a browser tab, the installed app on an
 * iPhone, the installed app on Android), waiting, the contacts, the picker, stop following, the history count and its
 * confirmation, the summary, the disconnected state and every error.
 */
const URL_ = 'https://api.example.test/whatsapp/connect/signup/abc123';
const UA = { iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148', android: 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 Chrome/130.0 Mobile Safari/537.36' };
const realUA = window.navigator.userAgent;
function device(opts: { standalone: boolean; ua?: string }): void {
  Object.defineProperty(window, 'matchMedia', { configurable: true, writable: true, value: vi.fn((q: string) => ({ matches: opts.standalone && q.includes('standalone'), media: q, addEventListener: vi.fn(), removeEventListener: vi.fn() })) });
  Object.defineProperty(window.navigator, 'userAgent', { configurable: true, value: opts.ua ?? realUA });
}
afterEach(() => {
  Object.defineProperty(window, 'matchMedia', { configurable: true, writable: true, value: undefined });
  Object.defineProperty(window.navigator, 'userAgent', { configurable: true, value: realUA });
});

function setup(api: ConnectApi, props: Partial<Parameters<typeof ConnectWhatsApp>[0]> = {}) {
  const onImportChat = vi.fn();
  const onOpenSubscription = vi.fn();
  const user = userEvent.setup();
  render(<WhatsAppConnectProvider api={api}><ConnectWhatsApp pollMs={10} onImportChat={onImportChat} onOpenSubscription={onOpenSubscription} {...props} /></WhatsAppConnectProvider>);
  return { user, onImportChat, onOpenSubscription };
}
/**
 * Pin moved (owner, Prompt 94 follow-up, 12 Dec): "They tick 'I understand' before Meta's window opens." Every test that
 * tapped Connect WhatsApp now ticks the box first; the button does nothing until then (pinned in "before you connect").
 */
async function connect(user: ReturnType<typeof userEvent.setup>, name = 'Connect WhatsApp'): Promise<void> {
  await user.click(await screen.findByRole('checkbox', { name: 'I understand' }));
  await user.click(screen.getByRole('button', { name }));
}
const marks = (): string[] => [...document.querySelectorAll('.tov-marker')].map((m) => m.textContent ?? '');
const statusApi = (s: ConnectStatus | null, over: Partial<ConnectApi> = {}): ConnectApi => fakeApi({ status: vi.fn(async () => s), ...over });
const noErrorStyling = (): void => { expect(screen.queryByRole('alert')).toBeNull(); expect(document.querySelector('.ui-danger')).toBeNull(); };

describe('Connect WhatsApp: switched off', () => {
  it('NEGATIVE: the feature does not exist for this account: no way to connect is offered', async () => {
    setup(statusApi(null));
    expect(await screen.findByRole('heading', { level: 1, name: 'Connect WhatsApp' })).toBeInTheDocument();
    await screen.findByTestId('connect-off');
    expect(screen.queryByRole('button', { name: /connect/i })).toBeNull();
  });
});

describe('Connect WhatsApp: the intro', () => {
  it('says what is needed and what happens, in plain words', async () => {
    setup(statusApi(NOT_CONNECTED));
    const intro = await screen.findByTestId('connect-intro');
    expect(intro).toHaveTextContent('The WhatsApp Business app on your phone. Normal WhatsApp cannot be connected.');
    expect(intro).toHaveTextContent('A Facebook login.');
    expect(intro).toHaveTextContent('You pick which clients Tovira follows.');
    expect(intro).toHaveTextContent('Tovira reads only those chats.');
    expect(intro).toHaveTextContent('Tovira never sends a message and never replies for you.');
    // Pin moved (owner, Prompt 94 small fixes, 12 Dec): the line read "You keep using your WhatsApp Business app as
    // before." and sat right above three things that change. The owner's words now lead into them: "You keep using your
    // WhatsApp Business app. Three things change:". The old bullet and "Connecting changes three things on your
    // WhatsApp." are gone.
    expect(intro).not.toHaveTextContent('as before');
    expect(intro).not.toHaveTextContent('Connecting changes three things on your WhatsApp.');
    const before = within(intro).getByTestId('connect-before');
    expect(before).toHaveTextContent('You keep using your WhatsApp Business app. Three things change:');
    const lead = within(before).getByText('You keep using your WhatsApp Business app. Three things change:');
    expect(lead.nextElementSibling?.tagName, 'the sentence leads straight into the list').toBe('UL');
    expect([...lead.nextElementSibling!.children].map((li) => li.textContent)).toEqual([
      'Disappearing messages and view once are turned off.',
      'Your linked devices are logged out, such as WhatsApp Web. You can link them again afterwards, up to four. WhatsApp for Windows and WearOS cannot be linked.',
      'Your broadcast lists become read-only.',
    ]);
    expect(intro.textContent!.match(/You keep using your WhatsApp Business app/g), 'said once').toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Connect WhatsApp' })).toBeInTheDocument();
    noErrorStyling();
  });
  it('"I use normal WhatsApp": export works for them, and it opens the import', async () => {
    const { user, onImportChat } = setup(statusApi(NOT_CONNECTED));
    const other = await screen.findByTestId('connect-normal');
    expect(other).toHaveTextContent('Exporting a chat works just as well.');
    await user.click(within(other).getByRole('button', { name: 'I use normal WhatsApp' }));
    expect(onImportChat).toHaveBeenCalledTimes(1);
  });
  it('before you connect: the three things connecting changes, in plain words, and "I understand" unticked', async () => {
    const api = statusApi(NOT_CONNECTED);
    const { user } = setup(api);
    const box = await screen.findByTestId('connect-before');
    expect(within(box).getByRole('heading', { name: 'Before you connect' })).toBeInTheDocument();
    expect(box).toHaveTextContent('Disappearing messages and view once are turned off.');
    expect(box).toHaveTextContent('Your linked devices are logged out, such as WhatsApp Web. You can link them again afterwards, up to four. WhatsApp for Windows and WearOS cannot be linked.');
    expect(box).toHaveTextContent('Your broadcast lists become read-only.');
    const tick = within(box).getByRole('checkbox', { name: 'I understand' }); // a real checkbox with a label
    expect(tick).not.toBeChecked();
    const go = screen.getByRole('button', { name: 'Connect WhatsApp' });
    expect(go).toBeDisabled();
    await user.click(go);
    expect(api.start).not.toHaveBeenCalled();
    await user.click(tick);
    expect(go).toBeEnabled();
    await user.click(tick); // unticked again: closed again
    expect(go).toBeDisabled();
    await user.click(tick);
    await user.click(go);
    expect(api.start).toHaveBeenCalledTimes(1);
    expect(await screen.findByTestId('connect-link')).toBeInTheDocument();
    expect(marks()).toEqual([]); // nothing on the intro is marked
  });
  it('connecting again after a disconnect asks for the tick again', async () => {
    const api = statusApi({ ...NOT_CONNECTED, state: 'disconnected', disconnectedBy: 'you' });
    setup(api);
    expect(await screen.findByRole('checkbox', { name: 'I understand' })).not.toBeChecked();
    expect(screen.getByRole('button', { name: 'Connect WhatsApp again' })).toBeDisabled();
  });
  it('NEGATIVE: nothing is started until the rep taps Connect WhatsApp', async () => {
    const api = statusApi(NOT_CONNECTED);
    setup(api);
    await screen.findByTestId('connect-intro');
    expect(api.start).not.toHaveBeenCalled();
    expect(screen.queryByTestId('connect-link')).toBeNull();
  });
});

describe('Connect WhatsApp: opening Meta\'s sign-up', () => {
  it('in a browser tab: a real link in a new tab (noopener), and what Meta will show', async () => {
    device({ standalone: false });
    const api = statusApi(NOT_CONNECTED);
    const { user } = setup(api);
    await connect(user);
    const step = await screen.findByTestId('connect-link');
    const a = within(step).getByRole('link', { name: 'Open Meta’s sign-up' });
    expect(a).toHaveAttribute('href', URL_);
    expect(a).toHaveAttribute('target', '_blank');
    expect(a).toHaveAttribute('rel', 'noopener');
    expect(step).toHaveTextContent('Meta shows a QR code to scan with your phone, or sends a code to your WhatsApp to type in. You choose.');
    expect(step).toHaveTextContent('This link works for 30 minutes.'); // the server's expiresInMinutes, never a fixed figure
    expect(screen.queryByRole('button', { name: 'Copy the link' })).toBeNull();
    expect(api.start).toHaveBeenCalledTimes(1);
  });
  it('installed on an iPhone: the link opens Safari (x-safari-https), with Copy the link', async () => {
    device({ standalone: true, ua: UA.iphone });
    const { user } = setup(statusApi(NOT_CONNECTED));
    await connect(user);
    const step = await screen.findByTestId('connect-link');
    const a = within(step).getByRole('link', { name: 'Open in Safari' });
    expect(a).toHaveAttribute('href', 'x-safari-https://api.example.test/whatsapp/connect/signup/abc123');
    expect(a).not.toHaveAttribute('target');
    expect(step).toHaveTextContent('You can open this link in any browser, on this phone or on a computer.');
    await user.click(within(step).getByRole('button', { name: 'Copy the link' }));
    expect(await navigator.clipboard.readText()).toBe(URL_);
    expect(await screen.findByText('Link copied.')).toBeInTheDocument();
  });
  it('installed on an iPhone through navigator.standalone (older iPhones)', async () => {
    device({ standalone: false, ua: UA.iphone });
    Object.defineProperty(window.navigator, 'standalone', { configurable: true, value: true });
    try {
      const { user } = setup(statusApi(NOT_CONNECTED));
      await connect(user);
      expect(await screen.findByRole('link', { name: 'Open in Safari' })).toHaveAttribute('href', expect.stringMatching(/^x-safari-https:\/\//));
    } finally { Object.defineProperty(window.navigator, 'standalone', { configurable: true, value: undefined }); }
  });
  it('installed on Android: an ordinary new-tab link, with Copy the link', async () => {
    device({ standalone: true, ua: UA.android });
    const { user } = setup(statusApi(NOT_CONNECTED));
    await connect(user);
    const step = await screen.findByTestId('connect-link');
    const a = within(step).getByRole('link', { name: 'Open Meta’s sign-up' });
    expect(a).toHaveAttribute('href', URL_);
    expect(a).toHaveAttribute('target', '_blank');
    expect(a).toHaveAttribute('rel', 'noopener');
    expect(within(step).getByRole('button', { name: 'Copy the link' })).toBeInTheDocument();
    expect(step).toHaveTextContent('You can open this link in any browser, on this phone or on a computer.');
  });
  it('once the link is opened: "Waiting for WhatsApp", and the status is asked again until it is connected', async () => {
    device({ standalone: false });
    let s: ConnectStatus = NOT_CONNECTED;
    const api = fakeApi({ status: vi.fn(async () => s) });
    const { user } = setup(api);
    await connect(user);
    const a = await screen.findByRole('link', { name: 'Open Meta’s sign-up' });
    a.addEventListener('click', (e) => e.preventDefault()); // jsdom does not navigate
    await user.click(a);
    expect(await screen.findByTestId('connect-waiting')).toHaveTextContent('Waiting for WhatsApp');
    const before = vi.mocked(api.status).mock.calls.length;
    await waitFor(() => expect(vi.mocked(api.status).mock.calls.length).toBeGreaterThan(before + 1));
    s = { ...CONNECTED, contactsReady: false };
    expect(await screen.findByTestId('connect-fetching')).toHaveTextContent('Fetching your contacts');
    s = CONNECTED; // the contact list arrived
    expect(await screen.findByTestId('connect-picker')).toBeInTheDocument();
    noErrorStyling();
  });
});

describe('Connect WhatsApp: choosing who Tovira follows', () => {
  it('nothing is ticked by default; Tovira reads nothing until you choose; groups are never followed', async () => {
    const api = statusApi(CONNECTED);
    setup(api);
    const picker = await screen.findByTestId('connect-picker');
    const boxes = await within(picker).findAllByRole('checkbox');
    expect(boxes).toHaveLength(3);
    for (const b of boxes) expect(b).not.toBeChecked();
    expect(picker).toHaveTextContent('Tovira reads nothing until you choose.');
    expect(picker).toHaveTextContent('Groups are never followed.');
    expect(screen.getByTestId('connect-chosen')).toHaveTextContent('None chosen');
    expect(screen.getByRole('button', { name: 'Follow these clients' })).toBeDisabled();
    expect(api.follow).not.toHaveBeenCalled();
  });
  it('search narrows the list; "Select all shown" ticks only the rows shown; Follow these clients posts their keys', async () => {
    const api = statusApi(CONNECTED);
    const { user } = setup(api);
    await screen.findByRole('checkbox', { name: /Client A/ });
    await user.type(screen.getByRole('searchbox', { name: 'Search your contacts' }), 'client');
    expect(screen.queryByRole('checkbox', { name: /Buyer C/ })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Select all shown' }));
    expect(screen.getByTestId('connect-chosen')).toHaveTextContent('2 chosen');
    await user.clear(screen.getByRole('searchbox', { name: 'Search your contacts' }));
    expect(screen.getByRole('checkbox', { name: /Client A/ })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: /Client B/ })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: /Buyer C/ })).not.toBeChecked();
    await user.click(screen.getByRole('button', { name: 'Follow these clients' }));
    expect(api.follow).toHaveBeenCalledWith(['k1', 'k2']);
    expect(await screen.findByTestId('connect-summary')).toBeInTheDocument();
  });
  it('a search with no match says so, and Select all shown ticks nothing', async () => {
    const { user } = setup(statusApi(CONNECTED));
    await screen.findByRole('checkbox', { name: /Client A/ });
    await user.type(screen.getByRole('searchbox', { name: 'Search your contacts' }), 'zzz');
    expect(screen.getByText('No contact matches that.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Select all shown' })).toBeDisabled();
  });
  it('a followed contact shows as followed; Stop following asks keep or delete; keep posts keep=true', async () => {
    const contacts = [{ ...CONTACTS[0]!, followed: true }, CONTACTS[1]!];
    const api = statusApi({ ...FOLLOWING, following: 1 }, { contacts: vi.fn(async () => list(contacts)), unfollow: vi.fn(async () => ({ ...CONNECTED, following: 0 })) });
    const { user } = setup(api, { startInPicker: true });
    const row = await screen.findByTestId('connect-followed-k1');
    expect(row).toHaveTextContent('Client A');
    expect(row).toHaveTextContent('Followed');
    expect(within(row).queryByRole('checkbox')).toBeNull();
    await user.click(within(row).getByRole('button', { name: 'Stop following Client A' }));
    const ask = await screen.findByTestId('connect-stop');
    expect(ask).toHaveTextContent('Stop following Client A?');
    await user.click(within(ask).getByRole('button', { name: 'Keep what Tovira learned' }));
    expect(api.unfollow).toHaveBeenCalledWith('k1', true);
    await waitFor(() => expect(screen.queryByTestId('connect-stop')).toBeNull());
    expect(await screen.findByRole('checkbox', { name: /Client A/ })).not.toBeChecked(); // no longer followed
  });
  it('Stop following, delete: posts keep=false, and says it cannot be undone', async () => {
    const contacts = [{ ...CONTACTS[0]!, followed: true }];
    const api = statusApi({ ...FOLLOWING, following: 1 }, { contacts: vi.fn(async () => list(contacts)), unfollow: vi.fn(async () => ({ ...CONNECTED, following: 0 })) });
    const { user } = setup(api, { startInPicker: true });
    await user.click(await screen.findByRole('button', { name: 'Stop following Client A' }));
    const ask = await screen.findByTestId('connect-stop');
    expect(ask).toHaveTextContent('This cannot be undone.');
    // Pin moved (owner, Prompt 94 follow-up, 12 Dec): the button read "Delete what Tovira learned". A delete now also
    // removes a client that exists only because of the connection, so it says "holds", and the question says what goes.
    expect(ask).toHaveTextContent('Deleting removes what came through the connection for Client A. If Client A exists in Tovira only because of the connection, the client is removed too. A client that also has imported chats or notes stays.');
    const del = within(ask).getByRole('button', { name: 'Delete what Tovira holds' });
    expect(del.className).toContain('ui-btn--delete'); // alert text and border on a white button, as Delete on a promise
    expect(within(ask).getByRole('button', { name: 'Keep what Tovira learned' }).className).not.toContain('ui-btn--delete');
    await user.click(del);
    expect(api.unfollow).toHaveBeenCalledWith('k1', false);
  });
  it('a delete that removed clients tells the app, so its client list is read again', async () => {
    const contacts = [{ ...CONTACTS[0]!, followed: true }];
    const api = statusApi({ ...FOLLOWING, following: 1 }, { contacts: vi.fn(async () => list(contacts)), unfollow: vi.fn(async () => ({ ...CONNECTED, following: 0, removedClients: ['c9'] })) });
    const onClientsRemoved = vi.fn();
    const { user } = setup(api, { startInPicker: true, onClientsRemoved });
    await user.click(await screen.findByRole('button', { name: 'Stop following Client A' }));
    await user.click(within(await screen.findByTestId('connect-stop')).getByRole('button', { name: 'Delete what Tovira holds' }));
    await waitFor(() => expect(onClientsRemoved).toHaveBeenCalledWith(['c9']));
  });
  it('NEGATIVE: Cancel on the question changes nothing', async () => {
    const api = statusApi({ ...FOLLOWING, following: 1 }, { contacts: vi.fn(async () => list([{ ...CONTACTS[0]!, followed: true }])) });
    const { user } = setup(api, { startInPicker: true });
    await user.click(await screen.findByRole('button', { name: 'Stop following Client A' }));
    await user.click(within(await screen.findByTestId('connect-stop')).getByRole('button', { name: 'Cancel' }));
    expect(api.unfollow).not.toHaveBeenCalled();
    expect(screen.getByTestId('connect-followed-k1')).toBeInTheDocument();
  });
});

describe('Connect WhatsApp: the 24 hours to bring in chat history (owner, Prompt 94 follow-up)', () => {
  it('the line counts hours, then minutes under an hour', () => {
    expect(timeLeftLine(21.5 * 3_600_000)).toBe('21 hours left to bring in your chat history. Pick your clients before then.');
    expect(timeLeftLine(24 * 3_600_000)).toBe('24 hours left to bring in your chat history. Pick your clients before then.');
    expect(timeLeftLine(1.9 * 3_600_000)).toBe('1 hour left to bring in your chat history. Pick your clients before then.');
    expect(timeLeftLine(59 * 60_000)).toBe('59 minutes left to bring in your chat history. Pick your clients before then.');
    expect(timeLeftLine(61_000)).toBe('2 minutes left to bring in your chat history. Pick your clients before then.');
    expect(timeLeftLine(20_000)).toBe('1 minute left to bring in your chat history. Pick your clients before then.');
    expect(timeLeftLine(0)).toBe('1 minute left to bring in your chat history. Pick your clients before then.');
  });
  it('straight after connecting the picker is the screen, and it says how long is left; there is no way past it', async () => {
    setup(statusApi(WINDOW_OPEN));
    const picker = await screen.findByTestId('connect-picker');
    expect(within(picker).getByTestId('connect-time-left')).toHaveTextContent('21 hours left to bring in your chat history. Pick your clients before then.');
    await within(picker).findAllByRole('checkbox');
    expect(screen.queryByRole('button', { name: 'Done' })).toBeNull();
    expect(screen.queryByTestId('connect-summary')).toBeNull();
    expect(screen.queryByTestId('connect-window-closed')).toBeNull();
    noErrorStyling();
  });
  it('under an hour it counts minutes', async () => {
    setup(statusApi({ ...WINDOW_OPEN, window: { state: 'open', closesAt: null, msLeft: 40 * 60_000 } }));
    expect(await screen.findByTestId('connect-time-left')).toHaveTextContent('40 minutes left to bring in your chat history.');
  });
  it('NEGATIVE: no time line once the history was asked for (used), or when the status carries no window', async () => {
    setup(statusApi(CONNECTED));
    await screen.findByRole('checkbox', { name: /Client A/ });
    expect(screen.queryByTestId('connect-time-left')).toBeNull();
    expect(screen.queryByTestId('connect-window-closed')).toBeNull();
  });
  it('the window closed with nobody picked: said kindly, clients start from today, and the export is offered', async () => {
    const { user, onImportChat } = setup(statusApi(WINDOW_CLOSED));
    const box = await screen.findByTestId('connect-window-closed');
    expect(box).toHaveTextContent('The time to bring in older chats has passed. That is okay. The clients you pick start from today. For older history, send or upload a chat.');
    noErrorStyling();
    expect(screen.queryByTestId('connect-time-left')).toBeNull();
    expect(await screen.findByRole('checkbox', { name: /Client A/ })).toBeInTheDocument(); // the rep can still pick
    await user.click(within(box).getByRole('button', { name: 'Send or upload a chat' }));
    expect(onImportChat).toHaveBeenCalledTimes(1);
  });
});

describe('Connect WhatsApp: never merged by name (owner, Prompt 94 follow-up)', () => {
  const SAME_NAME = [
    { ...CONTACTS[0]!, ask: [{ id: 'c1', name: 'Client A' }] },
    { ...CONTACTS[1]!, joins: { id: 'c2', name: 'Client B' } },
    CONTACTS[2]!,
  ];
  const api = (over: Partial<ConnectApi> = {}): ConnectApi => statusApi(CONNECTED, { contacts: vi.fn(async () => list(SAME_NAME)), ...over });
  it('same name, another number: "Is this the same person?", a new client is the default, and nothing is sent until answered', async () => {
    const a = api();
    const { user } = setup(a);
    await user.click(await screen.findByRole('checkbox', { name: /Client A/ }));
    await user.click(screen.getByRole('checkbox', { name: /Buyer C/ }));
    await user.click(screen.getByRole('button', { name: 'Follow these clients' }));
    const ask = await screen.findByTestId('connect-same');
    expect(a.follow).not.toHaveBeenCalled();
    expect(within(ask).getByRole('heading', { name: 'Is this the same person?' })).toBeInTheDocument();
    expect(ask).toHaveTextContent('You picked Client A from WhatsApp. You already have a client called Client A, with a different number or none.');
    const no = within(ask).getByRole('button', { name: 'No, a new client' });
    const yes = within(ask).getByRole('button', { name: 'Yes, same person' });
    expect(no.className).toContain('ui-btn--primary'); // the default
    expect(yes.className).not.toContain('ui-btn--primary');
    await user.click(no);
    expect(a.follow).toHaveBeenCalledTimes(1);
    expect(a.follow).toHaveBeenCalledWith(['k1', 'k3']); // no `same`: a new client
    expect(await screen.findByTestId('connect-summary')).toBeInTheDocument();
  });
  it('"Yes, same person" sends that contact with the client it is', async () => {
    const a = api();
    const { user } = setup(a);
    await user.click(await screen.findByRole('checkbox', { name: /Client A/ }));
    await user.click(screen.getByRole('button', { name: 'Follow these clients' }));
    await user.click(within(await screen.findByTestId('connect-same')).getByRole('button', { name: 'Yes, same person' }));
    expect(a.follow).toHaveBeenCalledWith(['k1'], { same: { k1: 'c1' } });
  });
  it('one question for each such contact, in turn; several clients of that name are each a choice', async () => {
    const two = [
      { ...CONTACTS[0]!, ask: [{ id: 'c1', name: 'Client A' }, { id: 'c7', name: 'Client A' }] },
      { ...CONTACTS[1]!, ask: [{ id: 'c2', name: 'Client B' }] },
    ];
    const a = api({ contacts: vi.fn(async () => list(two)) });
    const { user } = setup(a);
    await user.click(await screen.findByRole('button', { name: 'Select all shown' }));
    await user.click(screen.getByRole('button', { name: 'Follow these clients' }));
    const first = await screen.findByTestId('connect-same');
    expect(first).toHaveTextContent('1 of 2');
    expect(first).toHaveTextContent('You already have 2 clients called Client A');
    expect(within(first).getByRole('button', { name: 'No, a new client' }).className).toContain('ui-btn--primary');
    await user.click(within(first).getByRole('button', { name: 'Yes, the same as Client A (2 of 2)' }));
    expect(a.follow).not.toHaveBeenCalled();
    const second = await screen.findByTestId('connect-same');
    expect(second).toHaveTextContent('2 of 2');
    expect(second).toHaveTextContent('You picked Client B from WhatsApp.');
    await user.click(within(second).getByRole('button', { name: 'No, a new client' }));
    expect(a.follow).toHaveBeenCalledWith(['k1', 'k2'], { same: { k1: 'c7' } });
  });
  it('NEGATIVE: Back from the question follows nobody and keeps the ticks', async () => {
    const a = api();
    const { user } = setup(a);
    await user.click(await screen.findByRole('checkbox', { name: /Client A/ }));
    await user.click(screen.getByRole('button', { name: 'Follow these clients' }));
    await user.click(within(await screen.findByTestId('connect-same')).getByRole('button', { name: 'Back' }));
    expect(a.follow).not.toHaveBeenCalled();
    expect(screen.queryByTestId('connect-same')).toBeNull();
    expect(screen.getByRole('checkbox', { name: /Client A/ })).toBeChecked();
  });
  it('same number: no question; a quiet line says the chat is added to that client', async () => {
    const a = api();
    const { user } = setup(a);
    const row = (await screen.findByRole('checkbox', { name: /Client B/ })).closest('li')!;
    expect(row).toHaveTextContent('This chat will be added to your client Client B.');
    await user.click(screen.getByRole('checkbox', { name: /Client B/ }));
    await user.click(screen.getByRole('button', { name: 'Follow these clients' }));
    expect(a.follow).toHaveBeenCalledWith(['k2']);
    expect(screen.queryByTestId('connect-same')).toBeNull();
  });
  it('409 cannot_follow: the server line is shown as returned, and the ticks are kept', async () => {
    const a = api({ follow: vi.fn(async () => ({ cannotFollow: 'Buyer C is already followed from another number.' })) });
    const { user } = setup(a);
    await user.click(await screen.findByRole('checkbox', { name: /Buyer C/ }));
    await user.click(screen.getByRole('button', { name: 'Follow these clients' }));
    expect(await screen.findByTestId('connect-error-cannot_follow')).toHaveTextContent('Buyer C is already followed from another number.');
    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: /Buyer C/ })).toBeChecked();
  });
});

describe('Connect WhatsApp: Not followed yet (owner, Prompt 94 follow-up)', () => {
  const NUMBERS = ['+15550009999', '+15550008888'];
  const api = (over: Partial<ConnectApi> = {}): ConnectApi => statusApi(CONNECTED, { contacts: vi.fn(async () => list(CONTACTS, NUMBERS)), ...over });
  it('lists the unsaved numbers, says only the number is kept, asks a name, and follows it', async () => {
    const a = api();
    const { user } = setup(a);
    const box = await screen.findByTestId('connect-unsaved');
    expect(within(box).getByRole('heading', { name: 'Not followed yet' })).toBeInTheDocument();
    expect(box).toHaveTextContent('+15550009999');
    expect(box).toHaveTextContent('+15550008888');
    expect(box).toHaveTextContent('These numbers messaged you and are not in your contacts. Tovira keeps only the number until you add it.');
    expect(within(box).queryByRole('textbox')).toBeNull();
    await user.click(within(box).getByRole('button', { name: 'Add +15550009999' }));
    const name = within(box).getByRole('textbox', { name: 'Client’s name for +15550009999' });
    expect(name).toHaveAttribute('maxlength', '120');
    const go = within(box).getByRole('button', { name: 'Follow this client' });
    expect(go).toBeDisabled(); // a name is needed
    await user.type(name, '   ');
    expect(go).toBeDisabled();
    await user.clear(name);
    await user.type(name, '  Buyer D ');
    await user.click(go);
    expect(a.follow).toHaveBeenCalledWith([], { numbers: [{ number: '+15550009999', name: 'Buyer D' }] });
    expect(await screen.findByTestId('connect-summary')).toBeInTheDocument();
  });
  it('NEGATIVE: Cancel adds nothing; a failure says so plainly and keeps the name', async () => {
    const a = api({ follow: vi.fn(async () => null) });
    const { user } = setup(a);
    await user.click(await screen.findByRole('button', { name: 'Add +15550008888' }));
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('textbox', { name: /Client’s name/ })).toBeNull();
    expect(a.follow).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Add +15550008888' }));
    await user.type(screen.getByRole('textbox', { name: 'Client’s name for +15550008888' }), 'Buyer E');
    await user.click(screen.getByRole('button', { name: 'Follow this client' }));
    expect(await screen.findByTestId('connect-error-follow')).toHaveTextContent('Couldn’t follow those clients just now. Nothing changed. Try again.');
    expect(screen.getByRole('textbox', { name: 'Client’s name for +15550008888' })).toHaveValue('Buyer E');
  });
  it('Hide: next to Add; it tells the server, the number leaves the list, and hidden numbers stay hidden (owner, Prompt 94 small fixes)', async () => {
    const a = api();
    const { user } = setup(a);
    const box = await screen.findByTestId('connect-unsaved');
    expect(box).toHaveTextContent('Hide a number and it stays hidden, even if it messages again.');
    const row = within(box).getByText('+15550009999').closest('li')!;
    expect(within(row).getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual(['Add +15550009999', 'Hide +15550009999']);
    await user.click(within(box).getByRole('button', { name: 'Hide +15550009999' }));
    expect(a.hide).toHaveBeenCalledTimes(1);
    expect(a.hide).toHaveBeenCalledWith('+15550009999');
    await waitFor(() => expect(box).not.toHaveTextContent('+15550009999'));
    expect(box).toHaveTextContent('+15550008888'); // the other stays
    expect(a.follow).not.toHaveBeenCalled();
    noErrorStyling();
    // the last one hidden: the whole section goes
    await user.click(within(box).getByRole('button', { name: 'Hide +15550008888' }));
    await waitFor(() => expect(screen.queryByTestId('connect-unsaved')).toBeNull());
  });
  it('NEGATIVE: the hide failed: a plain line, and the number stays', async () => {
    const a = api({ hide: vi.fn(async () => false) });
    const { user } = setup(a);
    await user.click(await screen.findByRole('button', { name: 'Hide +15550009999' }));
    expect(await screen.findByTestId('connect-error-hide')).toHaveTextContent('Couldn’t hide that number just now. Nothing changed. Try again.');
    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(screen.getByTestId('connect-unsaved')).toHaveTextContent('+15550009999');
  });
  it('NEGATIVE: hidden when there are none', async () => {
    setup(statusApi(CONNECTED));
    await screen.findByRole('checkbox', { name: /Client A/ });
    expect(screen.queryByTestId('connect-unsaved')).toBeNull();
    expect(screen.queryByText('Not followed yet')).toBeNull();
  });
});

describe('Connect WhatsApp: the marks (owner, Prompt 94 follow-up: one or two per screen, on what matters most)', () => {
  it('the picker marks how many clients are picked, and nothing while none are', async () => {
    const { user } = setup(statusApi(CONNECTED));
    await screen.findByRole('checkbox', { name: /Client A/ });
    expect(marks()).toEqual([]);
    await user.click(screen.getByRole('checkbox', { name: /Client A/ }));
    await user.click(screen.getByRole('checkbox', { name: /Client B/ }));
    expect(marks()).toEqual(['2 chosen']);
  });
  it('older messages marks the message count', async () => {
    setup(statusApi(READY));
    await screen.findByTestId('connect-history');
    expect(marks()).toEqual(['8,400 messages']);
  });
  it('connected marks "Connected"', async () => {
    setup(statusApi(FOLLOWING));
    const box = await screen.findByTestId('connect-summary');
    expect(within(box).getByTestId('connect-state')).toHaveTextContent(/^Connected$/);
    expect(marks()).toEqual(['Connected']);
  });
  it('NEGATIVE: no screen of the flow shows more than two marks', async () => {
    for (const s of [NOT_CONNECTED, CONNECTED, WINDOW_OPEN, WINDOW_CLOSED, READY, FOLLOWING, { ...FOLLOWING, history: { state: 'waiting' as const, progress: 10 } }]) {
      const view = render(<WhatsAppConnectProvider api={statusApi(s)}><ConnectWhatsApp pollMs={100_000} onImportChat={vi.fn()} onOpenSubscription={vi.fn()} /></WhatsAppConnectProvider>);
      await waitFor(() => expect(view.container.querySelector('[data-testid^="connect-"]')).not.toBeNull());
      expect(view.container.querySelectorAll('.tov-marker').length, s.state + s.history.state).toBeLessThanOrEqual(2);
      view.unmount();
    }
  });
});

describe('Connect WhatsApp: older messages', () => {
  it('waiting: "Counting messages", with the percent when it is known, asked again until counted', async () => {
    let s: ConnectStatus = { ...FOLLOWING, history: { state: 'waiting', progress: 40 } };
    setup(fakeApi({ status: vi.fn(async () => s) }));
    const box = await screen.findByTestId('connect-counting');
    expect(box).toHaveTextContent('Counting messages');
    expect(box).toHaveTextContent('40%');
    s = { ...FOLLOWING, history: { state: 'waiting', progress: null } };
    await waitFor(() => expect(screen.getByTestId('connect-counting')).not.toHaveTextContent('%'));
    s = READY;
    expect(await screen.findByTestId('connect-history')).toBeInTheDocument();
  });
  it('ready: the server line, every client ticked, and the ticked total against what is left', async () => {
    setup(statusApi({ ...READY, history: { ...READY.history, left: 10000, enough: true, line: 'These 2 clients have about 8,400 messages. You have 10,000 left.' } }));
    const box = await screen.findByTestId('connect-history');
    expect(box).toHaveTextContent('These 2 clients have about 8,400 messages. You have 10,000 left.');
    expect(within(box).getByRole('checkbox', { name: /Client A/ })).toBeChecked();
    expect(within(box).getByRole('checkbox', { name: /Client B/ })).toBeChecked();
    expect(screen.getByTestId('connect-total')).toHaveTextContent('Chosen: 8,400 messages. You have 10,000 left.');
    expect(screen.getByRole('button', { name: 'Read these chats' })).toBeEnabled();
    expect(screen.queryByTestId('connect-too-many')).toBeNull();
  });
  it('NEGATIVE: more than is left cannot be confirmed; choosing fewer makes it possible; the keys chosen are posted', async () => {
    const api = statusApi(READY);
    const { user, onOpenSubscription } = setup(api);
    await screen.findByTestId('connect-history');
    expect(screen.getByRole('button', { name: 'Read these chats' })).toBeDisabled();
    expect(screen.getByTestId('connect-too-many')).toHaveTextContent('That is more than you have left. Choose fewer clients, or add messages.');
    await user.click(screen.getByRole('button', { name: 'Add messages' }));
    expect(onOpenSubscription).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole('checkbox', { name: /Client A/ }));
    expect(screen.getByTestId('connect-total')).toHaveTextContent('Chosen: 2,400 messages. You have 5,000 left.');
    expect(screen.queryByTestId('connect-too-many')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Read these chats' }));
    expect(api.history).toHaveBeenCalledWith(['k2']);
    expect(await screen.findByTestId('connect-summary')).toHaveTextContent('Tovira is reading the older chats you chose.');
  });
  it('NEGATIVE: with none ticked there is nothing to read', async () => {
    const { user } = setup(statusApi(READY));
    await screen.findByTestId('connect-history');
    await user.click(screen.getByRole('checkbox', { name: /Client A/ }));
    await user.click(screen.getByRole('checkbox', { name: /Client B/ }));
    expect(screen.getByRole('button', { name: 'Read these chats' })).toBeDisabled();
  });
  it('Skip older messages: posts an empty list (the held history is deleted) and the clients are followed from today', async () => {
    const history = vi.fn(async () => ({ ok: true as const, status: { ...FOLLOWING, history: { state: 'done' as const, progress: null } } }));
    const { user } = setup(statusApi(READY, { history })); // not enough messages for all of it: skipping is still possible
    await screen.findByTestId('connect-history');
    const skip = screen.getByRole('button', { name: 'Skip older messages' });
    expect(skip.className).toContain('ui-btn--text'); // quiet: never the primary action
    await user.click(skip);
    expect(history).toHaveBeenCalledTimes(1);
    expect(history).toHaveBeenCalledWith([]);
    expect(await screen.findByTestId('connect-summary')).toBeInTheDocument();
    expect(screen.getByTestId('connect-from-today')).toHaveTextContent('Tovira follows these clients from today. To bring in older history for a client, export that chat.');
  });
  it('NEGATIVE: skipping failed: says so, and nothing moves on', async () => {
    const { user } = setup(statusApi(READY, { history: vi.fn(async () => ({ ok: false as const, reason: 'failed' as const })) }));
    await user.click(await screen.findByRole('button', { name: 'Skip older messages' }));
    expect(await screen.findByTestId('connect-error-skip')).toHaveTextContent('Couldn’t skip the older messages just now. Nothing changed. Try again.');
    expect(screen.getByTestId('connect-history')).toBeInTheDocument();
  });
  it('402: the server line is shown as returned, with the way to add messages', async () => {
    const ok = { ...READY, history: { ...READY.history, left: 10000, enough: true } };
    const api = statusApi(ok, { history: vi.fn(async () => ({ ok: false as const, reason: 'out_of_messages' as const, message: 'These chats have 8,400 messages. You have 5,000 left.' })) });
    const { user, onOpenSubscription } = setup(api);
    await user.click(await screen.findByRole('button', { name: 'Read these chats' }));
    expect(await screen.findByTestId('connect-error-out_of_messages')).toHaveTextContent('These chats have 8,400 messages. You have 5,000 left.');
    await user.click(screen.getByRole('button', { name: 'Add messages' }));
    expect(onOpenSubscription).toHaveBeenCalled();
  });
  it('declined: follows from today, and export brings in older history', async () => {
    const { user, onImportChat } = setup(statusApi({ ...FOLLOWING, history: { state: 'declined', progress: null } }));
    const note = await screen.findByTestId('connect-from-today');
    expect(note).toHaveTextContent('You chose not to share older messages. Tovira follows these clients from today. To bring in older history for a client, export that chat.');
    await user.click(within(note).getByRole('button', { name: 'Import a chat' }));
    expect(onImportChat).toHaveBeenCalled();
    noErrorStyling();
  });
  it('unavailable: starts from today, with the import offered', async () => {
    setup(statusApi({ ...FOLLOWING, history: { state: 'unavailable', progress: null } }));
    const note = await screen.findByTestId('connect-from-today');
    expect(note).toHaveTextContent('Tovira follows these clients from today. Older messages can no longer be fetched from WhatsApp. To bring in older history for a client, export that chat.');
    expect(within(note).getByRole('button', { name: 'Import a chat' })).toBeInTheDocument();
  });
  it('fromToday on a follow: the newly followed clients start from today', async () => {
    const api = statusApi(CONNECTED, { follow: vi.fn(async () => ({ ...FOLLOWING, fromToday: true })) });
    const { user } = setup(api);
    await user.click(await screen.findByRole('checkbox', { name: /Client A/ }));
    await user.click(screen.getByRole('button', { name: 'Follow these clients' }));
    expect(await screen.findByTestId('connect-from-today')).toHaveTextContent('Tovira follows these clients from today. To bring in older history for a client, export that chat.');
  });
});

describe('Connect WhatsApp: connected', () => {
  it('the summary: the number, how many are followed, when messages are read, and what happens with none left', async () => {
    const { user } = setup(statusApi(FOLLOWING));
    const box = await screen.findByTestId('connect-summary');
    expect(box).toHaveTextContent('+00 555 010 0199');
    expect(box).toHaveTextContent('2 clients');
    expect(box).toHaveTextContent('Tovira reads new messages after a conversation goes quiet.');
    expect(box).toHaveTextContent('With no messages left, new chats wait. They show as “Waiting for messages” and nothing is lost.');
    expect(screen.queryByTestId('connect-from-today')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Choose who Tovira follows' }));
    expect(await screen.findByTestId('connect-picker')).toBeInTheDocument();
  });
  it('one followed client reads "1 client"', async () => {
    setup(statusApi({ ...FOLLOWING, following: 1 }));
    expect(await screen.findByTestId('connect-following')).toHaveTextContent(/^1 client$/);
  });
});

describe('Connect WhatsApp: disconnected', () => {
  it('from the phone: a calm line, nothing styled as an error, and the way to connect again', async () => {
    const api = statusApi({ ...NOT_CONNECTED, state: 'disconnected', disconnectedBy: 'whatsapp' });
    const { user } = setup(api);
    expect(await screen.findByTestId('connect-disconnected')).toHaveTextContent('WhatsApp was disconnected from your phone. Nothing is lost. Connect again when you are ready.');
    noErrorStyling();
    await connect(user, 'Connect WhatsApp again');
    expect(api.start).toHaveBeenCalled();
    expect(await screen.findByTestId('connect-link')).toBeInTheDocument();
  });
  it('by the rep: a neutral line', async () => {
    setup(statusApi({ ...NOT_CONNECTED, state: 'disconnected', disconnectedBy: 'you' }));
    expect(await screen.findByTestId('connect-disconnected')).toHaveTextContent('You disconnected WhatsApp. Nothing new is read. Connect again when you are ready.');
    noErrorStyling();
  });
});

describe('Connect WhatsApp: when something goes wrong (each its own line)', () => {
  it('the start failed', async () => {
    const { user } = setup(statusApi(NOT_CONNECTED, { start: vi.fn(async () => ({ ok: false as const, reason: 'failed' as const })) }));
    await connect(user);
    expect(await screen.findByTestId('connect-error-start')).toHaveTextContent('Couldn’t start the connection just now. Check your internet and try again.');
    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Connect WhatsApp' })).toBeEnabled();
  });
  it('the link ran out before WhatsApp was connected: a new link is offered', async () => {
    const start = vi.fn(async () => ({ ok: true as const, url: URL_, expiresInMinutes: start.mock.calls.length > 1 ? 30 : 0 }));
    const api = statusApi(NOT_CONNECTED, { start });
    const { user } = setup(api);
    await connect(user);
    expect(await screen.findByTestId('connect-error-expired')).toHaveTextContent('That link ran out before WhatsApp was connected. Get a new link and try again.');
    expect(screen.queryByTestId('connect-link')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Get a new link' }));
    expect(await screen.findByTestId('connect-link')).toBeInTheDocument();
    expect(screen.queryByTestId('connect-error-expired')).toBeNull();
    expect(start).toHaveBeenCalledTimes(2);
  });
  it('409, already connected: says so and shows the connection', async () => {
    let s: ConnectStatus = NOT_CONNECTED;
    const api = fakeApi({ status: vi.fn(async () => s), start: vi.fn(async () => { s = FOLLOWING; return { ok: false as const, reason: 'already_connected' as const }; }) });
    const { user } = setup(api);
    await connect(user);
    expect(await screen.findByTestId('connect-error-already_connected')).toHaveTextContent('WhatsApp is already connected to your account. Here it is.');
    expect(await screen.findByTestId('connect-summary')).toBeInTheDocument();
  });
  it('the contacts did not load: Try again loads them', async () => {
    const contacts = vi.fn<ConnectApi['contacts']>(async () => null);
    const { user } = setup(statusApi(CONNECTED, { contacts }));
    expect(await screen.findByTestId('connect-error-contacts')).toHaveTextContent('Couldn’t load your contacts. Try again in a moment.');
    contacts.mockResolvedValue(list());
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('checkbox', { name: /Client A/ })).toBeInTheDocument();
    expect(screen.queryByTestId('connect-error-contacts')).toBeNull();
  });
  it('the follow failed: nothing changed, the ticks are kept', async () => {
    const { user } = setup(statusApi(CONNECTED, { follow: vi.fn(async () => null) }));
    await user.click(await screen.findByRole('checkbox', { name: /Client A/ }));
    await user.click(screen.getByRole('button', { name: 'Follow these clients' }));
    expect(await screen.findByTestId('connect-error-follow')).toHaveTextContent('Couldn’t follow those clients just now. Nothing changed. Try again.');
    expect(screen.getByRole('checkbox', { name: /Client A/ })).toBeChecked();
  });
  it('stop following failed: nothing changed', async () => {
    const api = statusApi({ ...FOLLOWING, following: 1 }, { contacts: vi.fn(async () => list([{ ...CONTACTS[0]!, followed: true }])), unfollow: vi.fn(async () => null) });
    const { user } = setup(api, { startInPicker: true });
    await user.click(await screen.findByRole('button', { name: 'Stop following Client A' }));
    await user.click(within(await screen.findByTestId('connect-stop')).getByRole('button', { name: 'Keep what Tovira learned' }));
    expect(await screen.findByTestId('connect-error-unfollow')).toHaveTextContent('Couldn’t stop following just now. Nothing changed. Try again.');
    expect(screen.getByTestId('connect-followed-k1')).toBeInTheDocument();
  });
  it('confirming the history failed: the messages were not used', async () => {
    const ok = { ...READY, history: { ...READY.history, left: 10000, enough: true } };
    const { user } = setup(statusApi(ok, { history: vi.fn(async () => ({ ok: false as const, reason: 'failed' as const })) }));
    await user.click(await screen.findByRole('button', { name: 'Read these chats' }));
    expect(await screen.findByTestId('connect-error-history')).toHaveTextContent('Couldn’t start reading those chats. Your messages weren’t used. Try again.');
    expect(screen.getByRole('button', { name: 'Read these chats' })).toBeEnabled();
  });
});
