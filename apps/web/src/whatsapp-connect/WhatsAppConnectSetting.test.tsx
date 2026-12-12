import { describe, it, expect, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { WhatsAppConnectSetting } from './WhatsAppConnectSetting.js';
import { WhatsAppConnectProvider } from './useWhatsAppConnect.js';
import type { ConnectApi, ConnectStatus } from './connectClient.js';
import { FOLLOWING, NOT_CONNECTED, WINDOW_CLOSED, WINDOW_OPEN, fakeApi } from './testkit.js';

/** Settings › WhatsApp connection: absent when switched off; a row to connect; connected with Disconnect (keep or delete). */
function setup(s: ConnectStatus | null, over: Partial<ConnectApi> = {}) {
  const api = fakeApi({ status: vi.fn(async () => s), ...over });
  const onOpen = vi.fn();
  const view = render(<WhatsAppConnectProvider api={api}><WhatsAppConnectSetting onOpen={onOpen} /></WhatsAppConnectProvider>);
  return { api, onOpen, user: userEvent.setup(), ...view };
}

describe('Settings › WhatsApp connection', () => {
  it('NEGATIVE: switched off: nothing is shown at all', async () => {
    const { container } = setup(null);
    await new Promise((r) => setTimeout(r, 20));
    expect(container).toBeEmptyDOMElement();
  });
  it('not connected: one row that opens Connect WhatsApp', async () => {
    const { user, onOpen } = setup(NOT_CONNECTED);
    const box = await screen.findByTestId('whatsapp-connect-setting');
    expect(within(box).getByRole('heading', { name: 'WhatsApp connection' })).toBeInTheDocument();
    expect(box).toHaveTextContent('Not connected');
    await user.click(within(box).getByRole('button', { name: 'Connect WhatsApp' }));
    expect(onOpen).toHaveBeenCalledWith('connect');
    expect(screen.queryByRole('button', { name: 'Disconnect WhatsApp' })).toBeNull();
  });
  it('connected: the number, how many are followed, Choose who Tovira follows, and how to remove Tovira on WhatsApp\'s side', async () => {
    const { user, onOpen } = setup(FOLLOWING);
    const box = await screen.findByTestId('whatsapp-connect-setting');
    expect(screen.getByTestId('whatsapp-connect-number')).toHaveTextContent('+00 555 010 0199');
    expect(screen.getByTestId('whatsapp-connect-following')).toHaveTextContent('2 clients');
    expect(box).toHaveTextContent('To remove Tovira on WhatsApp’s side as well, open the WhatsApp Business app, then Settings, Account, Business Platform, and disconnect there.');
    await user.click(screen.getByRole('button', { name: 'Choose who Tovira follows' }));
    expect(onOpen).toHaveBeenCalledWith('picker');
  });
  it('Disconnect WhatsApp asks first; "Keep what Tovira already learned" sends keep=true and shows the disconnected state', async () => {
    const { user, api } = setup(FOLLOWING);
    await user.click(await screen.findByRole('button', { name: 'Disconnect WhatsApp' }));
    expect(api.disconnect).not.toHaveBeenCalled();
    const ask = screen.getByTestId('whatsapp-connect-ask');
    await user.click(within(ask).getByRole('button', { name: 'Keep what Tovira already learned' }));
    expect(api.disconnect).toHaveBeenCalledWith(true);
    expect(await screen.findByTestId('whatsapp-connect-disconnected')).toHaveTextContent('You disconnected WhatsApp. Nothing new is read. Connect again when you are ready.');
    expect(screen.getByRole('button', { name: 'Connect WhatsApp again' })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
  });
  it('"Delete everything that came through the connection" sends keep=false, and says it cannot be undone', async () => {
    const { user, api } = setup(FOLLOWING);
    await user.click(await screen.findByRole('button', { name: 'Disconnect WhatsApp' }));
    const ask = screen.getByTestId('whatsapp-connect-ask');
    expect(ask).toHaveTextContent('This cannot be undone.');
    // Pin moved (owner, Prompt 94 follow-up, 12 Dec): the button read "Delete everything that came through the
    // connection". It is now "Disconnect and delete", in alert, and the question says truthfully what a delete removes.
    expect(ask).toHaveTextContent('Deleting removes everything that came through the connection. A client that exists in Tovira only because of the connection is removed too. Clients that also have imported chats or notes stay.');
    const del = within(ask).getByRole('button', { name: 'Disconnect and delete' });
    expect(del.className).toContain('ui-btn--delete'); // alert text and border on a white button, as Delete on a promise
    expect(within(ask).getByRole('button', { name: 'Keep what Tovira already learned' }).className).not.toContain('ui-btn--delete');
    await user.click(del);
    expect(api.disconnect).toHaveBeenCalledWith(false);
    expect(await screen.findByTestId('whatsapp-connect-disconnected')).toBeInTheDocument();
  });
  it('a delete that removed clients tells the app, so its client list is read again', async () => {
    const onClientsRemoved = vi.fn();
    const api = fakeApi({ status: vi.fn(async () => FOLLOWING), disconnect: vi.fn(async () => ({ ...NOT_CONNECTED, state: 'disconnected' as const, disconnectedBy: 'you' as const, removedClients: ['c8', 'c9'] })) });
    render(<WhatsAppConnectProvider api={api}><WhatsAppConnectSetting onOpen={vi.fn()} onClientsRemoved={onClientsRemoved} /></WhatsAppConnectProvider>);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Disconnect WhatsApp' }));
    await user.click(screen.getByRole('button', { name: 'Disconnect and delete' }));
    await screen.findByTestId('whatsapp-connect-disconnected');
    expect(onClientsRemoved).toHaveBeenCalledWith(['c8', 'c9']);
  });
  it('connected: "Connected" is the one mark', async () => {
    setup(FOLLOWING);
    expect(await screen.findByTestId('whatsapp-connect-state')).toHaveTextContent(/^Connected$/);
    expect([...document.querySelectorAll('.tov-marker')].map((m) => m.textContent)).toEqual(['Connected']);
  });
  it('NEGATIVE: not connected or disconnected: nothing is marked', async () => {
    setup(NOT_CONNECTED);
    await screen.findByTestId('whatsapp-connect-setting');
    expect(document.querySelector('.tov-marker')).toBeNull();
  });
  it('inside the 24 hours with nobody picked: how long is left, and the way to the picker', async () => {
    const { user, onOpen } = setup(WINDOW_OPEN);
    const line = await screen.findByTestId('whatsapp-connect-time-left');
    expect(line).toHaveTextContent('21 hours left to bring in your chat history. Pick your clients before then.');
    await user.click(screen.getByRole('button', { name: 'Choose who Tovira follows' }));
    expect(onOpen).toHaveBeenCalledWith('picker');
    expect(screen.queryByRole('alert')).toBeNull();
  });
  it('the 24 hours passed: said kindly, no error styling; no time line', async () => {
    setup(WINDOW_CLOSED);
    expect(await screen.findByTestId('whatsapp-connect-window-closed')).toHaveTextContent('The time to bring in older chats has passed. That is okay. The clients you pick start from today. For older history, send or upload a chat.');
    expect(screen.queryByTestId('whatsapp-connect-time-left')).toBeNull();
    expect(document.querySelector('.ui-danger')).toBeNull();
  });
  it('NEGATIVE: following already (the history was asked for): no time line', async () => {
    setup(FOLLOWING);
    await screen.findByTestId('whatsapp-connect-number');
    expect(screen.queryByTestId('whatsapp-connect-time-left')).toBeNull();
    expect(screen.queryByTestId('whatsapp-connect-window-closed')).toBeNull();
  });
  it('NEGATIVE: Cancel disconnects nothing', async () => {
    const { user, api } = setup(FOLLOWING);
    await user.click(await screen.findByRole('button', { name: 'Disconnect WhatsApp' }));
    await user.click(within(screen.getByTestId('whatsapp-connect-ask')).getByRole('button', { name: 'Cancel' }));
    expect(api.disconnect).not.toHaveBeenCalled();
    expect(screen.queryByTestId('whatsapp-connect-ask')).toBeNull();
    expect(screen.getByTestId('whatsapp-connect-number')).toBeInTheDocument();
  });
  it('the disconnect failed: says WhatsApp is still connected', async () => {
    const { user } = setup(FOLLOWING, { disconnect: vi.fn(async () => null) });
    await user.click(await screen.findByRole('button', { name: 'Disconnect WhatsApp' }));
    await user.click(screen.getByRole('button', { name: 'Keep what Tovira already learned' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t disconnect just now. WhatsApp is still connected. Try again.');
    expect(screen.getByTestId('whatsapp-connect-number')).toBeInTheDocument();
  });
  it('disconnected from the phone: a calm line, no error styling', async () => {
    setup({ ...NOT_CONNECTED, state: 'disconnected', disconnectedBy: 'whatsapp' });
    expect(await screen.findByTestId('whatsapp-connect-disconnected')).toHaveTextContent('WhatsApp was disconnected from your phone. Nothing is lost. Connect again when you are ready.');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(document.querySelector('.ui-danger')).toBeNull();
  });
});
