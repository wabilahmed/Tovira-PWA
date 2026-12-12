import { useState } from 'react';
import { Button, Section, Marker } from '../ui/index.js';
import { WINDOW_CLOSED_LINE, timeLeftLine, useTimeLeft, windowClosed } from './window.js';
import { clientsCount, useWhatsAppConnect } from './useWhatsAppConnect.js';
import { DISCONNECTED_LINE } from './ConnectWhatsApp.js';

/**
 * Settings › WhatsApp connection. Not connected: one row that opens Connect WhatsApp. Connected: the number, how many
 * clients are followed, Choose who Tovira follows, and Disconnect WhatsApp, which first asks whether to keep what
 * Tovira already learned or delete everything that came through the connection. The feature switched off for the rep
 * (the server answers 404): the whole section is absent.
 *
 * (owner, Prompt 94 follow-up, 12 Dec) "Connected" is the one mark. While the 24 hours to bring in chat history run and
 * nobody is picked, the row says how long is left. "Disconnect and delete" is in alert, and the question says truthfully
 * what a delete removes: what came through the connection, and a client that exists only because of it.
 */
export const DISCONNECT_FAILED = 'Couldn’t disconnect just now. WhatsApp is still connected. Try again.';

export function WhatsAppConnectSetting({ onOpen, onClientsRemoved }: { onOpen: (where: 'connect' | 'picker') => void; /** a delete removed clients: the app reads its list again */ onClientsRemoved?: (ids: string[]) => void }): JSX.Element | null {
  const { status, api, apply } = useWhatsAppConnect();
  const timeLeft = useTimeLeft(status);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!status || !api) return null; // switched off, or not loaded yet: nothing is shown

  async function disconnect(keep: boolean): Promise<void> {
    if (!api) return;
    setError(null); setBusy(true);
    const s = await api.disconnect(keep);
    setBusy(false);
    setAsking(false);
    if (!s) { setError(DISCONNECT_FAILED); return; }
    apply(s);
    if (s.removedClients?.length) onClientsRemoved?.(s.removedClients);
  }

  return (
    <Section title="WhatsApp connection" testId="whatsapp-connect-setting">
      <div className="ui-stack ui-gap-3">
        {status.state === 'not_connected' && (
          <>
            <p className="ui-secondary">Not connected. Connect your WhatsApp Business app once, then pick the clients Tovira follows.</p>
            <div><Button onClick={() => onOpen('connect')}>Connect WhatsApp</Button></div>
          </>
        )}
        {status.state === 'disconnected' && (
          <>
            <p className="ui-body" role="status" data-testid="whatsapp-connect-disconnected">{DISCONNECTED_LINE[status.disconnectedBy === 'whatsapp' ? 'whatsapp' : 'you']}</p>
            <div><Button onClick={() => onOpen('connect')}>Connect WhatsApp again</Button></div>
          </>
        )}
        {status.state === 'connected' && (
          <>
            <dl className="wa-status">
              <div><dt>Status</dt><dd data-testid="whatsapp-connect-state"><Marker>Connected</Marker></dd></div>
              <div><dt>Number</dt><dd data-testid="whatsapp-connect-number">{status.number ?? 'Not shown by WhatsApp'}</dd></div>
              <div><dt>Following</dt><dd data-testid="whatsapp-connect-following">{clientsCount(status.following)}</dd></div>
            </dl>
            {timeLeft !== null && <p className="ui-body ui-strong" role="status" data-testid="whatsapp-connect-time-left">{timeLeftLine(timeLeft)}</p>}
            {windowClosed(status) && status.following === 0 && <p className="ui-secondary" role="status" data-testid="whatsapp-connect-window-closed">{WINDOW_CLOSED_LINE}</p>}
            {error && <p className="ui-secondary ui-danger" role="alert">{error}</p>}
            {!asking && (
              <div className="ui-cluster ui-gap-2">
                <Button onClick={() => onOpen('picker')}>Choose who Tovira follows</Button>
                <Button onClick={() => { setError(null); setAsking(true); }}>Disconnect WhatsApp</Button>
              </div>
            )}
            {asking && (
              <div className="wac-ask" data-testid="whatsapp-connect-ask">
                <p className="ui-body ui-strong">Disconnect WhatsApp?</p>
                <p className="ui-secondary">Tovira stops reading your chats. What about what it already learned from them?</p>
                <div className="ui-stack ui-gap-2">
                  <Button block disabled={busy} onClick={() => void disconnect(true)}>Keep what Tovira already learned</Button>
                  <Button block className="ui-btn--delete" disabled={busy} onClick={() => void disconnect(false)}>Disconnect and delete</Button>
                  <p className="ui-secondary">Deleting removes everything that came through the connection. A client that exists in Tovira only because of the connection is removed too. Clients that also have imported chats or notes stay. This cannot be undone.</p>
                  <Button block variant="text" disabled={busy} onClick={() => setAsking(false)}>Cancel</Button>
                </div>
              </div>
            )}
            <p className="ui-secondary">To remove Tovira on WhatsApp’s side as well, open the WhatsApp Business app, then Settings, Account, Business Platform, and disconnect there.</p>
          </>
        )}
      </div>
    </Section>
  );
}
