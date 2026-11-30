/**
 * [P96 · owner, Prompt 91, 30 Nov] The landing's picker: "replace the fixed price card with this picker and a Start free
 * button." The same numbers as the app's picker (./plan-price.ts): the messages chosen (minus and plus for 100, 500 and
 * 1,000, or typed; snapped to the nearest 100 between 1,000 and 50,000), Monthly or Yearly, and the price as it changes.
 * Progressive: without this script the card shows 10,000 messages and its price, and Start free still works.
 */
import { CONTACT_SALES, MORE_THAN_MAX, PLAN_MESSAGES, SALES_EMAIL, groupMessages, planPriceLabel, snapPlanMessages, type Plan } from './plan-price.js';

export function mountPicker(root: ParentNode = document): boolean {
  const card = root.querySelector<HTMLElement>('[data-picker]');
  const input = card?.querySelector<HTMLInputElement>('[data-messages]');
  const price = card?.querySelector<HTMLElement>('[data-price]');
  if (!card || !input || !price) return false;
  // "Above 50,000 the picker stops and shows" the sales line. It is made here, not served hidden: the page as served
  // holds nothing that waits on a script to be shown (reveal.test.ts), and without a script nobody reaches 50,000.
  const more = document.createElement('div');
  more.className = 'pk-more';
  more.setAttribute('data-more', '');
  more.hidden = true;
  const link = document.createElement('a');
  link.href = `mailto:${SALES_EMAIL}`;
  link.textContent = CONTACT_SALES;
  more.append(`${MORE_THAN_MAX} `, link);
  price.insertAdjacentElement('afterend', more);
  const steps = [...card.querySelectorAll<HTMLButtonElement>('[data-step]')];
  const plans = [...card.querySelectorAll<HTMLButtonElement>('[data-plan]')];
  let messages: number = PLAN_MESSAGES.default;
  let plan: Plan = 'monthly';

  const draw = (shown: number = messages, keepText = false): void => {
    if (!keepText) input.value = groupMessages(messages);
    price.textContent = planPriceLabel(plan, shown);
    more.hidden = shown < PLAN_MESSAGES.max;
    for (const b of steps) {
      const next = messages + Number(b.dataset.step);
      b.disabled = next < PLAN_MESSAGES.min || next > PLAN_MESSAGES.max;
    }
    for (const b of plans) b.setAttribute('aria-checked', String(b.dataset.plan === plan));
  };
  const typed = (): number | null => {
    const digits = input.value.replace(/[^\d.]/g, '');
    const n = Number(digits);
    return digits !== '' && Number.isFinite(n) ? snapPlanMessages(n) : null; // no digit typed: the number stays as it was
  };
  const commit = (): void => { messages = typed() ?? messages; draw(); };

  for (const b of steps) b.addEventListener('click', () => { messages = snapPlanMessages(messages + Number(b.dataset.step)); draw(); });
  for (const b of plans) b.addEventListener('click', () => { plan = b.dataset.plan === 'annual' ? 'annual' : 'monthly'; draw(); });
  input.addEventListener('input', () => draw(typed() ?? messages, true)); // the price follows the number as it is typed
  input.addEventListener('blur', commit);
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); commit(); } });
  draw();
  return true;
}
