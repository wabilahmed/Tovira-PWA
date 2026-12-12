import { useEffect, useState } from 'react';
import { windowOf, type ConnectStatus } from './connectClient.js';

/**
 * (owner, Prompt 94 follow-up, 12 Dec) Meta lets Tovira bring in a rep's chat history once, within 24 hours of
 * connecting. Until the rep picks their clients, every screen that speaks of the connection says how long is left; once
 * the time has passed it says so kindly and offers the export for older history.
 */
const HOUR = 3_600_000;
const MINUTE = 60_000;

/** "21 hours left to bring in your chat history. Pick your clients before then." Under an hour it counts minutes. */
export function timeLeftLine(msLeft: number): string {
  const ms = Math.max(0, msLeft);
  if (ms >= HOUR) { const h = Math.floor(ms / HOUR); return `${h} ${h === 1 ? 'hour' : 'hours'} left to bring in your chat history. Pick your clients before then.`; }
  const m = Math.max(1, Math.ceil(ms / MINUTE));
  return `${m} ${m === 1 ? 'minute' : 'minutes'} left to bring in your chat history. Pick your clients before then.`;
}

export const WINDOW_CLOSED_LINE = 'The time to bring in older chats has passed. That is okay. The clients you pick start from today. For older history, send or upload a chat.';
export const EXPORT_BUTTON = 'Send or upload a chat';

/**
 * The time left while the window is open and nobody is picked, counted down on this device from the server's answer;
 * null when there is nothing to count (not connected, someone picked, the history asked for, or the time passed).
 */
export function useTimeLeft(status: ConnectStatus | null | undefined, tickMs = 30_000): number | null {
  const w = windowOf(status);
  const open = status?.state === 'connected' && status.following === 0 && w.state === 'open';
  const left = open ? (w.msLeft ?? (w.closesAt !== null ? w.closesAt - Date.now() : null)) : null;
  const [since, setSince] = useState(() => Date.now());
  const [now, setNow] = useState(() => Date.now());
  // a new answer from the server restarts the count
  useEffect(() => { const t = Date.now(); setSince(t); setNow(t); }, [status]);
  useEffect(() => {
    if (left === null) return;
    const t = setInterval(() => setNow(Date.now()), tickMs);
    return () => clearInterval(t);
  }, [left, tickMs]);
  return left === null ? null : Math.max(0, left - Math.max(0, now - since));
}

/** The 24 hours passed with nobody picked. */
export const windowClosed = (status: ConnectStatus | null | undefined): boolean => status?.state === 'connected' && windowOf(status).state === 'closed';
