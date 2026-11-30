import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { mountPicker } from './picker.js';
import { PLAN_MESSAGES, planPriceLabel } from './plan-price.js';

/**
 * [P96 · owner, Prompt 91, 30 Nov] The landing's pricing section: "replace the fixed price card with this picker and a
 * Start free button. The line under it stays '14 days free with 5,000 messages. No card.'"
 */
const html = readFileSync(resolve(process.cwd(), 'apps/web/index.html'), 'utf8');
let card: HTMLElement;
const $ = <T extends HTMLElement>(sel: string): T => card.querySelector<T>(sel)!;
const price = (): string => $('[data-price]').textContent ?? '';
const number = (): string => $<HTMLInputElement>('[data-messages]').value;
const click = (sel: string): void => $<HTMLButtonElement>(sel).click();
const type = (v: string, leave = true): void => {
  const i = $<HTMLInputElement>('[data-messages]');
  i.value = v;
  i.dispatchEvent(new Event('input'));
  if (leave) i.dispatchEvent(new Event('blur'));
};

beforeEach(() => {
  document.body.innerHTML = new DOMParser().parseFromString(html, 'text/html').querySelector('#pricing')!.outerHTML;
  card = document.querySelector<HTMLElement>('[data-picker]')!;
  expect(mountPicker(document)).toBe(true);
});

describe('[P96] the landing picker', () => {
  it('as served, before any script: 10,000 messages, $49 a month, the hint, Start free and the trial line', () => {
    const served = new DOMParser().parseFromString(html, 'text/html').querySelector('[data-pricing]')!;
    expect(served.querySelector<HTMLInputElement>('[data-messages]')!.getAttribute('value')).toBe('10,000');
    expect(served.querySelector('[data-price]')!.textContent).toBe('$49 a month');
    expect(served.textContent).toContain('Not sure? Start with 10,000. You can change it any time.');
    expect(served.textContent).toContain('14 days free with 5,000 messages. No card.');
    const cta = served.querySelector('a[data-cta]')!;
    expect([cta.textContent, cta.getAttribute('href')]).toEqual(['Start free', '/request-access']);
    expect(served.querySelector('[data-more]')).toBeNull(); // nothing is served hidden; the sales line is made when 50,000 is reached
    expect(served.querySelectorAll('[hidden]')).toHaveLength(0);
  });
  it('opens on 10,000 and $49 a month; minus and plus for 100, 500 and 1,000 move the number and the price', () => {
    expect([number(), price()]).toEqual(['10,000', '$49 a month']);
    expect([...card.querySelectorAll('[data-step]')].map((b) => b.textContent)).toEqual(['−1,000', '−500', '−100', '+100', '+500', '+1,000']);
    click('[data-step="1000"]'); click('[data-step="500"]'); click('[data-step="100"]');
    expect([number(), price()]).toEqual(['11,600', planPriceLabel('monthly', 11_600)]);
    click('[data-step="-1000"]'); click('[data-step="-500"]'); click('[data-step="-100"]');
    expect([number(), price()]).toEqual(['10,000', '$49 a month']);
  });
  it("the owner's examples: 1,000 = $22, 5,000 = $34, 25,000 = $94, 50,000 = $169 a month; yearly at 10,000 = $490 a year", () => {
    for (const [n, p] of [['1000', '$22 a month'], ['5000', '$34 a month'], ['25,000', '$94 a month'], ['50000', '$169 a month']] as const) { type(n); expect(price()).toBe(p); }
    type('10000');
    click('[data-plan="annual"]');
    expect(price()).toBe('$490 a year');
    expect($('[data-plan="annual"]').textContent).toBe('Yearly 2 months free');
    expect([$('[data-plan="annual"]').getAttribute('aria-checked'), $('[data-plan="monthly"]').getAttribute('aria-checked')]).toEqual(['true', 'false']);
    click('[data-plan="monthly"]');
    expect(price()).toBe('$49 a month');
  });
  it('a typed number snaps to the nearest 100 and stays between 1,000 and 50,000; the price follows as it is typed', () => {
    type('1050', false);
    expect(price()).toBe(planPriceLabel('monthly', 1100)); // before leaving the box
    expect(number()).toBe('1050'); // what was typed is not rewritten under the cursor
    type('1050');
    expect(number()).toBe('1,100');
    type('999'); expect([number(), price()]).toEqual(['1,000', '$22 a month']);
    type('50100'); expect([number(), price()]).toEqual(['50,000', '$169 a month']);
    type('7,449'); expect(number()).toBe('7,400');
    type('abc'); expect(number()).toBe('7,400'); // nonsense leaves the number as it was
  });
  it('NEGATIVE: it stops at the limits: the buttons that would pass them are off, and at 50,000 it offers the sales team', () => {
    type(String(PLAN_MESSAGES.min));
    expect([...card.querySelectorAll<HTMLButtonElement>('[data-step]')].map((b) => b.disabled)).toEqual([true, true, true, false, false, false]);
    expect($('[data-more]').hidden).toBe(true);
    type('49,600');
    expect([...card.querySelectorAll<HTMLButtonElement>('[data-step]')].map((b) => b.disabled)).toEqual([false, false, false, false, true, true]);
    click('[data-step="100"]'); click('[data-step="100"]'); click('[data-step="100"]'); click('[data-step="100"]');
    expect(number()).toBe('50,000');
    expect($('[data-more]').hidden).toBe(false);
    expect($('[data-more]').textContent).toBe('Need more than 50,000? Contact our sales team.');
    expect($('[data-more] a').getAttribute('href')).toBe('mailto:hello@tovira.io');
    click('[data-step="-100"]');
    expect($('[data-more]').hidden).toBe(true);
  });
  it('every level from 1,000 to 50,000, monthly and yearly, shows the price of the shared table', () => {
    type('1000');
    for (let n = PLAN_MESSAGES.min; n <= PLAN_MESSAGES.max; n += 100) {
      expect(price()).toBe(planPriceLabel('monthly', n));
      if (n < PLAN_MESSAGES.max) click('[data-step="100"]');
    }
    click('[data-plan="annual"]');
    expect(price()).toBe('$1,690 a year');
    for (let n = PLAN_MESSAGES.max; n >= PLAN_MESSAGES.min; n -= 100) {
      expect(price()).toBe(planPriceLabel('annual', n));
      if (n > PLAN_MESSAGES.min) click('[data-step="-100"]');
    }
  });
  it('NEGATIVE: a page with no picker is left alone', () => {
    document.body.innerHTML = '<main></main>';
    expect(mountPicker(document)).toBe(false);
  });
});
