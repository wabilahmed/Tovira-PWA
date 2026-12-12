import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '../ui/index.js';
import { WAITING_FOR_MESSAGES } from '../processing/ProcessingCard.js';
import { useWhatsAppConnect } from './useWhatsAppConnect.js';

/**
 * (owner, Prompt 94 follow-up, 12 Dec) "Read on demand. Opening a client or a brief reads any waiting messages for that
 * client first, if the rep has messages left." Asked when the client's page opens, and again by `read()` before a brief.
 * Only while WhatsApp is connected; switched off or not connected, nothing is asked. It never holds the screen: a read
 * that fails or does not answer within a few seconds counts as nothing, and no error is shown.
 *
 * `onRead` is called when messages were handed to the reader, so the page can show them the way it shows an import
 * (its processing state). `waiting` is how many stay unread because the rep has no messages left.
 */
const PATIENCE_MS = 4000;

export function useReadWaiting(clientId: string, onRead: () => void, patienceMs = PATIENCE_MS): { waiting: number; read: () => Promise<void> } {
  const { status, api } = useWhatsAppConnect();
  const connected = !!api && status?.state === 'connected';
  const [waiting, setWaiting] = useState(0);
  const onReadRef = useRef(onRead);
  onReadRef.current = onRead;
  const current = useRef(clientId);
  current.current = clientId;

  const read = useCallback(async (): Promise<void> => {
    if (!api || !connected) return;
    const asked = clientId;
    const nothing = { read: 0, waiting: -1 }; // -1: no answer, so what was last known about waiting is kept
    const r = await Promise.race([
      api.read(asked).catch(() => nothing),
      new Promise<typeof nothing>((resolve) => { setTimeout(() => resolve(nothing), patienceMs); }),
    ]);
    if (current.current !== asked) return; // the rep moved on to another client
    if (r.waiting >= 0) setWaiting(r.waiting);
    if (r.read > 0) onReadRef.current();
  }, [api, connected, clientId, patienceMs]);

  useEffect(() => { setWaiting(0); void read(); }, [read]);
  return { waiting, read };
}

/** What stays unread for want of messages, in the words a held chat already uses, with the way to add more. */
export function WaitingWhatsApp({ waiting, onAddMessages }: { waiting: number; onAddMessages?: () => void }): JSX.Element | null {
  if (waiting <= 0) return null;
  const n = waiting.toLocaleString('en-US');
  return (
    <div className="ui-banner ui-banner--warning" role="status" data-testid="wa-waiting">
      <div>
        <p className="ui-strong wac-flat">{WAITING_FOR_MESSAGES}</p>
        <p className="ui-secondary wac-flat">
          {waiting === 1
            ? '1 new WhatsApp message is saved. Tovira reads it as soon as you add messages or the month resets.'
            : `${n} new WhatsApp messages are saved. Tovira reads them as soon as you add messages or the month resets.`}
        </p>
      </div>
      {onAddMessages && <div className="ui-cluster ui-gap-3"><Button size="sm" onClick={onAddMessages}>Add messages</Button></div>}
    </div>
  );
}
