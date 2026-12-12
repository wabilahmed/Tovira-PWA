import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ConnectWindowNotice } from './ConnectWindowNotice.js';
import { WhatsAppConnectProvider } from './useWhatsAppConnect.js';
import type { ConnectStatus } from './connectClient.js';
import { CONNECTED, FOLLOWING, NOT_CONNECTED, WINDOW_CLOSED, WINDOW_OPEN, fakeApi } from './testkit.js';

/**
 * (owner, Prompt 94 follow-up, 12 Dec) "The pick step follows connecting with no way to skip past it unnoticed. Show how
 * long is left." A rep who leaves the picker without picking keeps seeing this wherever they land, until they pick or
 * the 24 hours pass. It cannot be dismissed.
 */
function setup(s: ConnectStatus | null | 'no-provider') {
  const onPick = vi.fn();
  const notice = <ConnectWindowNotice onPick={onPick} tickMs={20} />;
  const view = render(s === 'no-provider' ? notice : <WhatsAppConnectProvider api={fakeApi({ status: vi.fn(async () => s) })}>{notice}</WhatsAppConnectProvider>);
  return { onPick, user: userEvent.setup(), ...view };
}

describe('the notice in the app while the 24 hours run and nobody is picked', () => {
  it('says how long is left and opens the picker', async () => {
    const { user, onPick } = setup(WINDOW_OPEN);
    const box = await screen.findByTestId('connect-window-notice');
    expect(box).toHaveAttribute('role', 'status');
    expect(box).toHaveTextContent('WhatsApp is connected. 21 hours left to bring in your chat history. Pick your clients before then.');
    await user.click(screen.getByRole('button', { name: 'Pick your clients' }));
    expect(onPick).toHaveBeenCalledTimes(1);
  });
  it('NEGATIVE: it cannot be dismissed: the one control is the way to the picker; nothing is marked or in alert', async () => {
    setup(WINDOW_OPEN);
    const box = await screen.findByTestId('connect-window-notice');
    expect([...box.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Pick your clients']);
    expect(screen.queryByRole('button', { name: /dismiss|close|later|not now/i })).toBeNull();
    expect(box.querySelector('.tov-marker, .ui-danger')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });
  it('the minutes, under an hour', async () => {
    setup({ ...WINDOW_OPEN, window: { state: 'open', closesAt: null, msLeft: 12 * 60_000 } });
    expect(await screen.findByTestId('connect-window-notice')).toHaveTextContent('12 minutes left to bring in your chat history.');
  });
  it('the time counts down while the screen stays open', async () => {
    setup({ ...WINDOW_OPEN, window: { state: 'open', closesAt: null, msLeft: 3_600_000 + 40 } });
    expect(await screen.findByTestId('connect-window-notice')).toHaveTextContent('1 hour left');
    await waitFor(() => expect(screen.getByTestId('connect-window-notice')).toHaveTextContent('60 minutes left'), { timeout: 3000 });
  });
  for (const [name, s] of [
    ['switched off', null], ['no provider', 'no-provider'], ['not connected', NOT_CONNECTED], ['the history was asked for (no window)', CONNECTED],
    ['someone is picked', { ...WINDOW_OPEN, following: 1 }], ['following', FOLLOWING], ['the 24 hours passed', WINDOW_CLOSED],
    ['disconnected', { ...WINDOW_OPEN, state: 'disconnected' }],
  ] as const) {
    it(`NEGATIVE: ${name}: nothing is shown`, async () => {
      const { container } = setup(s as ConnectStatus | null | 'no-provider');
      await new Promise((r) => setTimeout(r, 20));
      expect(container).toBeEmptyDOMElement();
    });
  }
});
