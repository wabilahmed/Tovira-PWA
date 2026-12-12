import { describe, it, expect, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { WhatsAppConnectSetting } from './WhatsAppConnectSetting.js';
import { WhatsAppConnectProvider } from './useWhatsAppConnect.js';
import type { ConnectApi, ConnectStatus } from './connectClient.js';
import { FOLLOWING, NOT_CONNECTED, fakeApi } from './testkit.js';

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
    await user.click(within(ask).getByRole('button', { name: 'Delete everything that came through the connection' }));
    expect(api.disconnect).toHaveBeenCalledWith(false);
    expect(await screen.findByTestId('whatsapp-connect-disconnected')).toBeInTheDocument();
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
