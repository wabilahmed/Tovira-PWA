/**
 * [P11-1] The trial rep's way out of an exhausted-allowance dead end. A trial has no card on file, so
 * top-ups (which charge a card) can't be offered — but the rep has just seen the product work on their
 * real chats, so showing them nothing is the worst possible moment. Instead: the two subscription
 * plans, each going straight to checkout, with the true reassurance that conversion resets the allowance.
 *
 * Used everywhere an exhausted upsell can render for a trial rep: the usage meter, bulk import, single
 * import, and the locked surfaces — so the copy and prices are identical in all of them. Prices come
 * from the shared PLANS source (apps/web/src/billing/plans.ts), never hardcoded here.
 */
import { ANNUAL_AVAILABLE, PLANS, type Plan } from './plans.js';

/** The reassurance line: subscribing resets a trial's used allowance to a full month. No money figure: what the
 *  allowance costs to run is never shown to reps (guarded by no-ai-cost-figures.guard.test.ts). */
export const ALLOWANCE_RESET_LINE = 'Subscribing gives you 10,000 messages a month.'; // [P37 · owner] no cost-of-AI figure; [P83] in messages

export function SubscribeNow({ onSubscribe }: { onSubscribe?: (plan: Plan) => void }): JSX.Element {
  return (
    <div data-testid="subscribe-upsell" style={{ display: 'grid', gap: 'var(--space-2)', justifyItems: 'start' }}>
      {/* Yearly is the primary action (the better deal); monthly is the secondary. [P90-3] One switch
          (ANNUAL_AVAILABLE) takes the yearly plan away everywhere; without it monthly is the one action. */}
      {ANNUAL_AVAILABLE && (
        <button
          type="button"
          className="tov-primary"
          data-testid="subscribe-annual"
          style={{ maxWidth: '100%', whiteSpace: 'normal' }}
          onClick={() => onSubscribe?.(PLANS.annual.id)}
        >
          {PLANS.annual.price} · {PLANS.annual.save}
        </button>
      )}
      <button
        type="button"
        className={ANNUAL_AVAILABLE ? undefined : 'tov-primary'}
        data-testid="subscribe-monthly"
        style={{ maxWidth: '100%', whiteSpace: 'normal' }}
        onClick={() => onSubscribe?.(PLANS.monthly.id)}
      >
        {PLANS.monthly.price}
      </button>
      <small style={{ color: 'var(--text-secondary)' }}>{ALLOWANCE_RESET_LINE}</small>
    </div>
  );
}
