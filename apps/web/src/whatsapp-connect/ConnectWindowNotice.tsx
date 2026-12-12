import { Button } from '../ui/index.js';
import { useWhatsAppConnect } from './useWhatsAppConnect.js';
import { timeLeftLine, useTimeLeft } from './window.js';

/**
 * (owner, Prompt 94 follow-up, 12 Dec) "The pick step follows connecting with no way to skip past it unnoticed. Show how
 * long is left." A rep who leaves the picker without picking sees this wherever they land in the app, for as long as
 * the 24 hours run and nobody is picked. It has no dismiss: it goes when they pick, or when the time has passed (the
 * Connect screen and Settings then say so). Switched off, or not connected: nothing.
 */
export function ConnectWindowNotice({ onPick, tickMs }: { onPick: () => void; tickMs?: number }): JSX.Element | null {
  const { status } = useWhatsAppConnect();
  const left = useTimeLeft(status, tickMs);
  if (left === null) return null;
  return (
    <div className="ui-banner" role="status" data-testid="connect-window-notice">
      <p className="wac-flat"><span className="ui-strong">WhatsApp is connected.</span> {timeLeftLine(left)}</p>
      <div className="ui-cluster ui-gap-3"><Button size="sm" onClick={onPick}>Pick your clients</Button></div>
    </div>
  );
}
