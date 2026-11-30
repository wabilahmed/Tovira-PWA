import { Button } from '../ui/Button.js';
import { NO_REFUNDS, START_NEXT, START_NOW, changeSentence, confirmLabel, planLine, type PlanQuote } from './planCopy.js';

/**
 * [P96 · owner, Prompt 91, 30 Nov] Changing a plan, before the rep confirms: "Show the current number and price, the new
 * number and price, and one plain sentence saying exactly what happens and when." The Start now / Start next month
 * choice appears only when raising. No refunds is said here, before the confirm. The confirm button names the amount.
 */
export function PlanChange({
  quote, startNow, onStartNow, onConfirm, onBack, busy = false, loading = false, error, now, timeZone,
}: {
  quote: PlanQuote;
  startNow: boolean;
  onStartNow: (startNow: boolean) => void;
  onConfirm: () => void;
  onBack: () => void;
  busy?: boolean;
  /** the quote is being fetched again (the choice of when changed) */
  loading?: boolean;
  error?: string | null;
  now?: number;
  timeZone?: string | null;
}): JSX.Element {
  const raising = quote.kind === 'raise_now' || quote.kind === 'raise_next';
  const fromInterval = quote.kind === 'switch_to_yearly' ? 'month' : quote.interval;
  return (
    <div className="ui-change" data-testid="plan-change" aria-busy={loading || undefined}>
      <dl className="ui-change__rows">
        <dt>Now</dt>
        <dd data-testid="change-from">{planLine(quote.fromMessages, quote.fromPriceCents, fromInterval)}</dd>
        <dt>New</dt>
        <dd data-testid="change-to">{planLine(quote.toMessages, quote.toPriceCents, quote.interval)}</dd>
      </dl>
      {raising && (
        <fieldset className="ui-change__when" data-testid="change-when">
          <legend className="sr-only">When should it start?</legend>
          <label><input type="radio" name="plan-start" checked={startNow} disabled={busy} onChange={() => onStartNow(true)} /> {START_NOW}</label>
          <label><input type="radio" name="plan-start" checked={!startNow} disabled={busy} onChange={() => onStartNow(false)} /> {START_NEXT}</label>
        </fieldset>
      )}
      <p className="ui-body" data-testid="change-sentence" role="status">{changeSentence(quote, now, timeZone)}</p>
      <p className="ui-secondary" data-testid="change-no-refunds">{NO_REFUNDS}</p>
      {error && <p role="alert" className="ui-danger" data-testid="change-error">{error}</p>}
      <div className="ui-actions">
        <Button variant="primary" data-testid="change-confirm" loading={busy} disabled={loading} onClick={onConfirm}>{confirmLabel(quote, now, timeZone)}</Button>
        <Button variant="text" disabled={busy} onClick={onBack}>Back</Button>
      </div>
    </div>
  );
}
