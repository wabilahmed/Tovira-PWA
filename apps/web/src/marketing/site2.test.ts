import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// [SITE2] Regression + a11y for the landing funnel. Runs against the REAL shipped HTML, so a dropped section or a
// broken CTA fails here.
// [P89 · owner, Prompt 86] The page is now the owner's Marker page: the scroll scene, then "Nothing gets missed",
// "Different on purpose", the game banner, three steps, what Tovira does, privacy, one price, two questions and the
// close. The SITE2 contracts are kept: one h1 that leads, every CTA a plain link to the request form, no sticky bottom
// bar, no urgency patterns, native disclosures, decorative visuals hidden, nothing hidden waiting for JavaScript, and
// reduced motion stops what moves (the stacked page, scene.ts).
const read = (p: string): string => readFileSync(resolve(process.cwd(), p), 'utf8');
const html = read('apps/web/index.html');
const d = new DOMParser().parseFromString(html, 'text/html');
const style = html.slice(html.indexOf('<style>'), html.indexOf('</style>'));

describe('[SITE2] the funnel is present, in order', () => {
  const headings = [...d.querySelectorAll('h1, h2')].map((h) => (h.textContent ?? '').trim());

  it('has exactly one h1 (the hero) and it leads', () => {
    expect(d.querySelectorAll('h1')).toHaveLength(1);
    expect(headings[0]).toBe('Walk into every meeting knowing what matters to them.');
  });

  // [P98 · owner, Prompt 93, 7 Dec] moved: "What Tovira does" is deleted and the pricing heading is "You choose how many messages." (this
  // expected 'What Tovira does' after the steps and 'One plan. Everything in it.')
  // [P104 · owner, 23 Dec] Pin moved: "apply your landing-copy-proposal.md so the page no longer says chat only or turns away recorded calls."
  // (this expected the heading "You send chats in. Nothing goes out.")
  it('runs scene → nothing gets missed → different on purpose → steps → privacy → plan → questions → close', () => {
    expect(headings).toEqual([
      'Walk into every meeting knowing what matters to them.',
      'Nothing gets missed.',
      'Different on purpose',
      'Three steps. No typing.',
      'You send things in. Nothing goes out.',
      'You choose how many messages.',
      'Questions',
      'Your next client already told you something important.',
    ]);
    // the game banner sits straight after "Different on purpose"
    const banner = d.querySelector('a[data-banner]')!;
    const different = d.getElementById('different-h')!.closest('section')!;
    expect(different.nextElementSibling!.contains(banner)).toBe(true);
    // "Different on purpose" sits straight after "Nothing gets missed"
    expect(d.getElementById('missed-h')!.closest('section')!.nextElementSibling).toBe(different);
  });

  it('every CTA is a plain link to the beta request form (works with no JS), and there is no sticky bottom bar', () => {
    const ctas = [...d.querySelectorAll<HTMLAnchorElement>('[data-cta]')];
    expect(ctas.map((a) => a.getAttribute('data-place'))).toEqual(['header', 'beat1', 'beat5', 'pricing', 'closing']);
    for (const a of ctas) { expect(a.getAttribute('href')).toBe('/request-access'); expect(a.textContent).toBe('Start free'); }
    expect(d.querySelector('[data-mobile-cta]')).toBeNull();
  });

  it('plans: one price, no urgency or discount patterns', () => {
    const plans = d.querySelector('#pricing')!;
    // [P92 · owner, Prompt 89, 28 Nov] moved: the dollar prices (was AED 299)
    // [P96 · owner, Prompt 91, 30 Nov] moved: one price as served, "$49 a month" (the picker at 10,000 messages); the yearly price shows only when the
    // visitor chooses Yearly (this expected '$69' and '$690 a year')
    expect(plans.textContent).toContain('$49 a month');
    expect(plans.textContent!.match(/\$[\d,.]+/g)).toEqual(['$49']);
    expect(plans.textContent).not.toMatch(/\$690|a year/);
    expect(html).not.toMatch(/most popular|only today|countdown|was AED|was \$|<s>|strike|limited time/i);
  });

  // [P98 · owner, Prompt 93, 7 Dec] moved: three questions (this expected 2)
  // [P104 · owner, 23 Dec] Pin moved: "apply your landing-copy-proposal.md so the page no longer says chat only or turns away recorded calls."
  // (a new first question, "Does it read my email or listen to my calls?"; this expected 3)
  it('the FAQ: the owner\'s four questions, as native disclosures', () => {
    expect(d.querySelectorAll('details > summary')).toHaveLength(4);
  });

  it('NEGATIVE: no answer uses a leftover-tool framing', () => {
    expect([...d.querySelectorAll('details')].map((el) => el.textContent ?? '').join(' ')).not.toMatch(/good tools already exist/i);
  });

  // [P104 · owner, 23 Dec] Pin moved: "apply your landing-copy-proposal.md so the page no longer says chat only or turns away recorded calls."
  // (this expected "It only sees the chats you give it.")
  it('trust points make no claim beyond what is shipped', () => {
    const trust = d.querySelector('section[aria-labelledby="trust-h"]')!.textContent ?? '';
    // [P98 · owner, Prompt 93, 7 Dec] moved: the four cards are two short lines (this expected 'It only receives' and 'Not used for training')
    expect(trust).toMatch(/It only sees what you give it\./);
    expect(trust).toMatch(/Your conversations are never used to train AI models\./);
    expect(html).not.toMatch(/bank-grade|military-grade|SOC ?2|ISO ?27001|compliance|certified/i);
  });

  it('decorative visuals are hidden (aria-hidden)', () => {
    expect(d.querySelector('.cols')!.getAttribute('aria-hidden')).toBe('true');
    for (const svg of d.querySelectorAll('main svg')) expect(svg.getAttribute('aria-hidden'), svg.outerHTML.slice(0, 60)).toBe('true');
  });
});

describe('[SITE2] motion is a progressive enhancement (no-JS + reduced-motion safe)', () => {
  it('nothing is hidden waiting for JS: the beats start stacked and visible; only html.scene-on hides them for the scene', () => {
    expect(d.querySelector('[data-reveal]')).toBeNull();
    const hiding = [...style.matchAll(/([^{}]+)\{[^}]*opacity:0[;}]/g)].map((m) => m[1]!.trim());
    for (const sel of hiding) for (const part of sel.split(',')) expect(part.trim(), sel).toMatch(/^\.scene-on /);
    // the head script adds scene-on only with motion allowed, and takes it off if the scene hasn't started in 4s
    expect(html).toMatch(/prefers-reduced-motion: reduce\)'\)\.matches\)return;d\.classList\.add\('scene-on'\)/);
    expect(html).toMatch(/setTimeout\(function\(\)\{if\(!window\.__tovScene\)d\.classList\.remove\('scene-on'\)\},4000\)/);
  });

  it('reduced motion: no scene (the stacked page), no transitions, instant scroll', () => {
    expect(style).toMatch(/@media \(prefers-reduced-motion:reduce\)\{html\{scroll-behavior:auto\}\.t2-cta,\.t2-plus\{transition:none\}/);
  });

  // [P104 · owner, 23 Dec] Pin moved: "apply your landing-copy-proposal.md so the page no longer says chat only or turns away recorded calls."
  // (a new first question; this expected 3)
  it('the FAQ is keyboard-navigable native disclosure (details/summary) and focus is visible', () => {
    expect(d.querySelectorAll('details > summary').length).toBe(4); // [P98 · owner, Prompt 93, 7 Dec] moved: three questions (was 2)
    expect(style).toMatch(/summary:focus-visible\{outline:2px solid var\(--ink\)/);
  });
});
