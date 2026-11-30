/**
 * [P11-1] The trial rep's way out of an exhausted-allowance dead end. A trial has no card on file, so
 * top-ups (which charge a card) can't be offered — but the rep has just seen the product work on their
 * real chats, so showing them nothing is the worst possible moment. Instead: the two subscription
 * way to subscribe, with the true reassurance of what subscribing gives.
 *
 * Used everywhere an exhausted upsell can render for a trial rep: the usage meter, bulk import, single
 * import, and the locked surfaces, so the copy is identical in all of them. The one price ("From $22 a month")
 * comes from the shared source (apps/web/src/billing/plans.ts), never hardcoded here.
 */
import { FROM_PRICE, type Plan } from './plans.js';

/** [P96 · owner, Prompt 91, 30 Nov] What subscribing gives: the rep's own number of messages (it used to promise 10,000).
 *  No money figure for what the AI costs to run: that is never shown to reps (no-ai-cost-figures.guard.test.ts). */
export const ALLOWANCE_RESET_LINE = 'You choose how many messages you get each month.';
export const CHOOSE_PLAN = 'Choose your plan';

/**
 * [P96] One action: "Choose your plan" opens the Subscription screen, where the picker is. The only price here is
 * "From $22 a month": every other price lives in the picker, beside the number it belongs to.
 */
export function SubscribeNow({ onSubscribe }: { onSubscribe?: (plan: Plan) => void }): JSX.Element {
  return (
    <div data-testid="subscribe-upsell" style={{ display: 'grid', gap: 'var(--space-2)', justifyItems: 'start' }}>
      <button type="button" className="tov-primary" data-testid="subscribe-choose" style={{ maxWidth: '100%', whiteSpace: 'normal' }} onClick={() => onSubscribe?.('monthly')}>
        {CHOOSE_PLAN}
      </button>
      <small style={{ color: 'var(--text-secondary)' }}><span data-testid="subscribe-from">{FROM_PRICE}</span>. {ALLOWANCE_RESET_LINE}</small>
    </div>
  );
}
