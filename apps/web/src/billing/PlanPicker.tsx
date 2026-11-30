import { useEffect, useState } from 'react';
import { Button } from '../ui/Button.js';
import {
  ANNUAL_AVAILABLE, CONTACT_SALES, MORE_THAN_MAX, PICKER_HINT, PLAN_MESSAGES, PLAN_STEPS, SALES_EMAIL, YEARLY_NOTE,
  groupMessages, planPriceLabel, snapPlanMessages, type Plan,
} from './plans.js';

/**
 * [P96 · owner, Prompt 91, 30 Nov] The picker: "A large number showing the messages chosen, with minus and plus buttons
 * for 100, 500 and 1,000. The number can also be typed. It snaps to the nearest 100 and stays between 1,000 and
 * 50,000." A Monthly / Yearly switch (Yearly shows "2 months free"), the price as the number changes, and one button.
 * At 50,000 it stops and offers the sales team.
 *
 * It only chooses: the number and the plan go to `onSubmit`; every amount charged is the server's.
 */
export function PlanPicker({
  messages,
  plan,
  onChange,
  cta,
  onSubmit,
  busy = false,
  submitDisabled = false,
  lockedPlan,
  lockedPlanNote,
  lockedMessagesNote,
}: {
  messages: number;
  plan: Plan;
  onChange: (next: { messages: number; plan: Plan }) => void;
  /** "Subscribe" for a new subscriber, "Update plan" for an existing one. */
  cta: string;
  onSubmit: () => void;
  busy?: boolean;
  submitDisabled?: boolean;
  /** A plan that cannot be chosen (a yearly holder cannot go monthly before the year ends), and why. */
  lockedPlan?: Plan;
  lockedPlanNote?: string;
  /** Set when the number cannot be changed (a monthly holder switching to yearly keeps the number), and why. */
  lockedMessagesNote?: string;
}): JSX.Element {
  // What is in the box while the rep types; it becomes a number (snapped) when they leave the box or press Enter.
  const [typed, setTyped] = useState<string | null>(null);
  useEffect(() => { setTyped(null); }, [messages]);
  const digits = typed === null ? '' : typed.replace(/[^\d.]/g, '');
  const typedNumber = digits !== '' && Number.isFinite(Number(digits)) ? Number(digits) : null; // no digit typed: the number stays
  // The price follows the number as it is typed (what it will snap to), not only once it is committed.
  const shown = typedNumber !== null ? snapPlanMessages(typedNumber) : messages;
  const numberLocked = lockedMessagesNote !== undefined;

  const set = (n: number): void => onChange({ messages: snapPlanMessages(n), plan });
  const commit = (): void => {
    if (typed === null) return;
    setTyped(null);
    if (typedNumber !== null) set(typedNumber);
  };
  const step = (delta: number): JSX.Element => {
    const next = messages + delta;
    const off = numberLocked || busy || next < PLAN_MESSAGES.min || next > PLAN_MESSAGES.max;
    const sign = delta < 0 ? '−' : '+';
    return (
      <button key={delta} type="button" className="ui-picker__step" disabled={off} onClick={() => set(next)}
        aria-label={`${delta < 0 ? 'Remove' : 'Add'} ${groupMessages(Math.abs(delta))} messages`}>
        {sign}{groupMessages(Math.abs(delta))}
      </button>
    );
  };
  const option = (p: Plan, label: string, note?: string): JSX.Element => (
    <button key={p} type="button" role="radio" aria-checked={plan === p} className="ui-picker__plan" data-testid={`plan-${p}`}
      disabled={busy || lockedPlan === p} onClick={() => onChange({ messages, plan: p })}>
      {label}{note && <span className="ui-picker__note"> {note}</span>}
    </button>
  );

  return (
    <div className="ui-picker" data-testid="plan-picker">
      {ANNUAL_AVAILABLE && (
        <div className="ui-picker__plans" role="radiogroup" aria-label="How you pay">
          {option('monthly', 'Monthly')}
          {option('annual', 'Yearly', YEARLY_NOTE)}
        </div>
      )}
      {lockedPlanNote && <p className="ui-secondary" data-testid="plan-locked-note">{lockedPlanNote}</p>}

      <div className="ui-picker__dial">
        <div className="ui-picker__steps">{[...PLAN_STEPS].reverse().map((s) => step(-s))}</div>
        <div className="ui-picker__count">
          <input
            className="ui-picker__number" data-testid="plan-messages" inputMode="numeric" autoComplete="off" aria-label="Messages a month"
            value={typed ?? groupMessages(messages)} disabled={numberLocked || busy}
            onChange={(e) => setTyped(e.target.value)} onBlur={commit}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commit(); } }}
          />
          <span className="ui-secondary">messages a month</span>
        </div>
        <div className="ui-picker__steps">{PLAN_STEPS.map((s) => step(s))}</div>
      </div>
      {lockedMessagesNote && <p className="ui-secondary" data-testid="plan-number-note">{lockedMessagesNote}</p>}

      <p className="ui-picker__price" data-testid="plan-price" aria-live="polite">{planPriceLabel(plan, shown)}</p>
      <p className="ui-secondary">{PICKER_HINT}</p>
      {shown >= PLAN_MESSAGES.max && (
        <p className="ui-secondary" data-testid="plan-more">{MORE_THAN_MAX} <a href={`mailto:${SALES_EMAIL}`}>{CONTACT_SALES}</a></p>
      )}
      <Button variant="primary" data-tour="subscribe" data-testid="plan-submit" loading={busy} disabled={submitDisabled}
        onMouseDown={commit} onClick={onSubmit}>{cta}</Button>
    </div>
  );
}
