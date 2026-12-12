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
/** (owner, Prompt 94 small fixes, 12 Dec) "It must never spin forever": after this the "Reading" line is removed. */
export const READING_CAP_MS = 180_000;
/** How long to wait for the processing status to show the messages in flight before taking them as already read. */
const GRACE_MS = 10_000;

export interface ReadWaitingOptions {
  /** this client has something in flight in the app's processing status (the reader is working on it) */
  inFlight?: boolean;
  /** the messages that were being read are read: the page (and an open brief) reads its data again */
  onDone?: () => void;
  patienceMs?: number;
  capMs?: number;
  graceMs?: number;
}

/**
 * `reading`: how many messages were handed to the reader and are still being read ("Reading 4 new messages"). It ends
 * when the processing status showed this client in flight and no longer does; or, when it never showed (read before the
 * status was asked), after a short wait; `onDone` is then called once. At the cap the line just goes, with no call.
 */
export function useReadWaiting(clientId: string, onRead: () => void, opts: ReadWaitingOptions = {}): { waiting: number; reading: number; read: () => Promise<void> } {
  const { inFlight = false, patienceMs = PATIENCE_MS, capMs = READING_CAP_MS, graceMs = GRACE_MS } = opts;
  const { status, api } = useWhatsAppConnect();
  const connected = !!api && status?.state === 'connected';
  const [waiting, setWaiting] = useState(0);
  const [reading, setReading] = useState<{ n: number; at: number; seen: boolean } | null>(null);
  const onReadRef = useRef(onRead);
  onReadRef.current = onRead;
  const onDoneRef = useRef(opts.onDone);
  onDoneRef.current = opts.onDone;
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
    if (r.read > 0) {
      setReading((prev) => ({ n: (prev?.n ?? 0) + r.read, at: Date.now(), seen: false }));
      onReadRef.current();
    }
  }, [api, connected, clientId, patienceMs]);

  useEffect(() => { setWaiting(0); setReading(null); void read(); }, [read]);

  // the processing status shows this client in flight: from here, "no longer in flight" means done
  useEffect(() => { if (inFlight) setReading((r) => (r && !r.seen ? { ...r, seen: true } : r)); }, [inFlight, reading]);
  const seen = reading?.seen ?? false;
  const at = reading?.at ?? null;
  useEffect(() => {
    if (at === null) return;
    const done = (): void => { setReading(null); onDoneRef.current?.(); };
    if (seen && !inFlight) { done(); return; }
    const timers = [setTimeout(() => setReading(null), Math.max(0, at + capMs - Date.now()))]; // the cap: the line just goes
    if (!seen) timers.push(setTimeout(done, Math.max(0, at + graceMs - Date.now()))); // never showed in flight: already read
    return () => { for (const t of timers) clearTimeout(t); };
  }, [at, seen, inFlight, capMs, graceMs]);

  return { waiting, reading: reading?.n ?? 0, read };
}

/** (owner, Prompt 94 small fixes, 12 Dec) "Reading 4 new messages": calm, a status line; never an error, never marked. */
export function ReadingWhatsApp({ reading, brief = false }: { reading: number; brief?: boolean }): JSX.Element | null {
  if (reading <= 0) return null;
  const line = `Reading ${reading.toLocaleString('en-US')} new ${reading === 1 ? 'message' : 'messages'}`;
  return <p className="ui-secondary wac-flat" role="status" data-testid={brief ? 'wa-reading-brief' : 'wa-reading'}>{brief ? `${line}. This brief will update when it is done.` : line}</p>;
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
