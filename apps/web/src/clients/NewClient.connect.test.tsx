import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NewClient, type NewClientApi } from './NewClient.js';
import { WhatsAppConnectProvider } from '../whatsapp-connect/useWhatsAppConnect.js';
import type { ConnectStatus } from '../whatsapp-connect/connectClient.js';
import { FOLLOWING, NOT_CONNECTED, fakeApi } from '../whatsapp-connect/testkit.js';

/** + New client when Connect WhatsApp exists: two equal choices at the top. Switched off, the sheet is as it was. */
const api: NewClientApi = { createNew: vi.fn(), createPasteNote: vi.fn(), voiceDraft: vi.fn() };
function setup(status: ConnectStatus | null | 'no-provider') {
  const onImportChat = vi.fn();
  const onConnectWhatsApp = vi.fn();
  const sheet = <NewClient open onClose={vi.fn()} api={api} startRecorder={vi.fn()} onSaveRecording={vi.fn()} onDone={vi.fn()} onImportChat={onImportChat} onImportSeveral={vi.fn()} onConnectWhatsApp={onConnectWhatsApp} />;
  render(status === 'no-provider' ? sheet : <WhatsAppConnectProvider api={fakeApi({ status: vi.fn(async () => status) })}>{sheet}</WhatsAppConnectProvider>);
  return { onImportChat, onConnectWhatsApp, user: userEvent.setup() };
}

describe('+ New client with Connect WhatsApp', () => {
  it('the feature exists: "Connect WhatsApp" and "Send or upload a chat", side by side and equal', async () => {
    const { user, onImportChat } = setup(NOT_CONNECTED);
    const row = await screen.findByTestId('new-client-ways');
    const connect = screen.getByRole('button', { name: /^Connect WhatsApp/ });
    const send = screen.getByRole('button', { name: /^Send or upload a chat/ });
    expect([...row.children]).toEqual([connect, send]); // one row, these two only
    expect(connect.tagName).toBe(send.tagName);
    expect(connect.className).toBe(send.className); // same size, same weight: neither is the secondary one
    expect(connect).toBeVisible();
    expect(send).toBeVisible();
    expect(row.firstElementChild).toBe(screen.getByTestId('new-client-menu').querySelector('button')); // at the top
    // the old row is replaced by the tile; the rest of the sheet stays
    expect(screen.queryByRole('button', { name: /^Import a WhatsApp chat/ })).toBeNull();
    expect(screen.getByRole('button', { name: /^Import several chats/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Type it/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Record a voice note/ })).toBeInTheDocument();
    await user.click(send);
    expect(onImportChat).toHaveBeenCalledTimes(1);
  });
  it('Connect WhatsApp opens the Connect screen', async () => {
    const { user, onConnectWhatsApp, onImportChat } = setup(NOT_CONNECTED);
    await user.click(await screen.findByRole('button', { name: /^Connect WhatsApp/ }));
    expect(onConnectWhatsApp).toHaveBeenCalledTimes(1);
    expect(onImportChat).not.toHaveBeenCalled();
  });
  it('already connected: the tile reads "WhatsApp is connected", "Choose who Tovira follows", and opens the same screen', async () => {
    const { user, onConnectWhatsApp } = setup(FOLLOWING);
    const tile = await screen.findByRole('button', { name: /^WhatsApp is connected/ });
    expect(tile).toHaveTextContent('Choose who Tovira follows');
    expect(screen.queryByRole('button', { name: /^Connect WhatsApp/ })).toBeNull();
    expect(tile.className).toBe(screen.getByRole('button', { name: /^Send or upload a chat/ }).className);
    await user.click(tile);
    expect(onConnectWhatsApp).toHaveBeenCalledTimes(1);
  });
  for (const off of [null, 'no-provider'] as const) {
    it(`NEGATIVE: the feature does not exist (${off ?? 'the server says so'}): the sheet is exactly as before`, async () => {
      setup(off);
      await new Promise((r) => setTimeout(r, 20));
      expect(screen.queryByTestId('new-client-ways')).toBeNull();
      expect(screen.queryByText(/Connect WhatsApp|Send or upload a chat|WhatsApp is connected/)).toBeNull();
      const names = [...screen.getByTestId('new-client-menu').querySelectorAll('button')].map((b) => b.firstElementChild?.textContent);
      expect(names).toEqual(['Type it', 'Record a voice note', 'Import a WhatsApp chat', 'Import several chats']);
    });
  }
});
