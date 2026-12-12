import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { ConnectApi, ConnectStatus } from './connectClient.js';

/**
 * One Connect WhatsApp status for the whole app, so the + New client sheet, the Connect screen and Settings always
 * agree. `status`: undefined = loading, null = the feature does not exist for this rep (nothing is shown anywhere).
 * It is read once, and again whenever the app comes back to the front, but only while the feature exists. The Connect
 * screen asks again every few seconds while it waits for something.
 */
export interface WhatsAppConnectState {
  status: ConnectStatus | null | undefined;
  /** null when there is no provider (switched off) */
  api: ConnectApi | null;
  refresh(): Promise<void>;
  /** A status the server just answered with (after follow, unfollow, history, disconnect). */
  apply(s: ConnectStatus): void;
}

const Ctx = createContext<WhatsAppConnectState | null>(null);

export function WhatsAppConnectProvider({ api, children }: { api: ConnectApi; children: ReactNode }): JSX.Element {
  const [status, setStatus] = useState<ConnectStatus | null | undefined>(undefined);
  const alive = useRef(true);
  const exists = useRef(false);
  const apply = useCallback((s: ConnectStatus | null) => {
    if (!alive.current) return;
    // a status that stops answering mid-session (offline for a moment) keeps what was last known
    if (s === null && exists.current) return;
    exists.current = s !== null;
    setStatus(s);
  }, []);
  const refresh = useCallback(async () => { apply(await api.status()); }, [api, apply]);

  useEffect(() => { alive.current = true; void refresh(); return () => { alive.current = false; }; }, [refresh]);

  // Back from Meta's sign-up or from WhatsApp: check again (never while the feature is off).
  useEffect(() => {
    const onFocus = (): void => { if (exists.current) void refresh(); };
    const onVisible = (): void => { if (exists.current && document.visibilityState === 'visible') void refresh(); };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisible);
    return () => { window.removeEventListener('focus', onFocus); document.removeEventListener('visibilitychange', onVisible); };
  }, [refresh]);

  const value = useMemo<WhatsAppConnectState>(() => ({ status, api, refresh, apply }), [status, api, refresh, apply]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** The shared state (switched off when there is no provider: nothing about the connection is shown). */
export function useWhatsAppConnect(): WhatsAppConnectState {
  return useContext(Ctx) ?? OFF;
}
const OFF: WhatsAppConnectState = { status: null, api: null, refresh: async () => undefined, apply: () => undefined };

/** "1 client", "12 clients" */
export const clientsCount = (n: number): string => `${n.toLocaleString('en-US')} ${n === 1 ? 'client' : 'clients'}`;
