import { vi } from 'vitest';
import type { ConnectApi, ConnectStatus, ConnectContact } from './connectClient.js';

/** Invented data for the Connect WhatsApp tests. */
export const NOT_CONNECTED: ConnectStatus = { state: 'not_connected', number: null, contactsReady: false, following: 0, history: { state: 'none', progress: null } };
export const CONNECTED: ConnectStatus = { state: 'connected', number: '+00 555 010 0199', contactsReady: true, following: 0, history: { state: 'none', progress: null } };
export const FOLLOWING: ConnectStatus = { ...CONNECTED, following: 2, history: { state: 'done', progress: null } };
export const CONTACTS: ConnectContact[] = [
  { key: 'k1', name: 'Client A', number: '+00 555 010 0101', followed: false },
  { key: 'k2', name: 'Client B', number: '+00 555 010 0102', followed: false },
  { key: 'k3', name: 'Buyer C', number: null, followed: false },
];
export const READY: ConnectStatus = {
  ...CONNECTED, following: 2,
  history: {
    state: 'ready', progress: null, clients: 2, messages: 8400, left: 5000, enough: false,
    line: 'These 2 clients have about 8,400 messages. You have 5,000 left.',
    perClient: [{ key: 'k1', name: 'Client A', messages: 6000 }, { key: 'k2', name: 'Client B', messages: 2400 }],
  },
};

export function fakeApi(over: Partial<ConnectApi> = {}): ConnectApi {
  return {
    status: vi.fn(async () => NOT_CONNECTED),
    start: vi.fn(async () => ({ ok: true as const, url: 'https://api.example.test/whatsapp/connect/signup/abc123', expiresInMinutes: 30 })),
    contacts: vi.fn(async () => CONTACTS),
    follow: vi.fn(async () => ({ ...FOLLOWING, fromToday: false })),
    unfollow: vi.fn(async () => FOLLOWING),
    history: vi.fn(async () => ({ ok: true as const, status: { ...FOLLOWING, history: { state: 'reading' as const, progress: null } } })),
    disconnect: vi.fn(async () => ({ ...NOT_CONNECTED, state: 'disconnected' as const, disconnectedBy: 'you' as const })),
    ...over,
  };
}
