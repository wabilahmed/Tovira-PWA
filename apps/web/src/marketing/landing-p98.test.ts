// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { GAME_PAGES, fileOf } from './game-pages.js';

/**
 * [P98 · owner, Prompt 93, 7 Dec] The landing page: lighter headings, less repetition, and the "use Tovira as an app"
 * question. These read the REAL shipped pages.
 *  A. Type (public pages only): the hero h1 is weight 500 and goes up to 96px (was 600, up to 84px; the owner's note
 *     said 80px); every section h2 and the scroll scene's large statement lines are 500. The game pages' own headline
 *     and closing statement follow. The signed-in app's heading tokens stay 600.
 *  B. Cuts: "Different on purpose" keeps three statements with no explaining lines; "What Tovira does" is gone; the
 *     privacy section keeps its heading and sentence and two short lines; the pricing heading is "You choose how many
 *     messages."
 *  C3. A third question, "Can I use Tovira as an app?", with a link to /install, and "Use as an app" in the footer.
 */
const read = (p: string) => readFileSync(resolve(process.cwd(), p), 'utf8');
const html = read('apps/web/index.html');
const d = new DOMParser().parseFromString(html, 'text/html');
const style = html.slice(html.indexOf('<style>'), html.indexOf('</style>'));
const text = (el: Element | null | undefined) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
const rule = (css: string, sel: string): string => {
  const m = css.match(new RegExp(`(?:^|[}\\n])${sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\{([^}]*)\\}`));
  if (!m) throw new Error(`no rule for ${sel}`);
  return m[1]!;
};

describe('[P98-A] public page headings are weight 500; the hero goes up to 96px', () => {
  it('the public heading weight is one value, 500, on the page root', () => {
    expect(rule(style, ':root')).toContain('--head-w:500');
  });
  it('the hero h1: weight 500, up to 96px, the same letter spacing and line height ratios, the same phone size', () => {
    const h1 = rule(style, 'h1');
    expect(h1).toContain('font-weight:var(--head-w)');
    expect(h1).toContain('font-size:clamp(38px,6.6vw,96px)');
    expect(h1).toContain('line-height:1.02');
    expect(h1).toContain('letter-spacing:-.045em');
  });
  it('every section h2 and the scene\'s large statement lines: weight 500, sizes unchanged', () => {
    const h2 = rule(style, '.t2-h2');
    expect(h2).toContain('font-weight:var(--head-w)');
    expect(h2).toContain('font-size:clamp(30px,4.4vw,52px)');
    const cap = rule(style, '.cap');
    expect(cap).toContain('font-weight:var(--head-w)');
    expect(cap).toContain('font-size:clamp(24px,3.4vw,44px)');
    for (const h of d.querySelectorAll('h2')) expect(h.classList.contains('t2-h2'), text(h)).toBe(true);
    for (const h of d.querySelectorAll('h1, h2, .cap')) expect(h.getAttribute('style') ?? '', text(h)).not.toMatch(/font-weight/);
  });
  it('NEGATIVE: no heading on the landing is still weight 600', () => {
    for (const sel of ['h1', '.t2-h2', '.cap']) expect(rule(style, sel), sel).not.toMatch(/font-weight:600/);
  });
  it.each(GAME_PAGES.map((p) => p.route))('%s: the headline and the closing statement are 500; the small label stays 600', (route) => {
    const page = read(`apps/web/${fileOf(GAME_PAGES.find((p) => p.route === route)!)}`);
    const css = page.slice(page.indexOf('<style>'), page.indexOf('</style>'));
    expect(rule(css, ':root')).toContain('--head-w:500');
    expect(rule(css, '.g-h1')).toContain('font-weight:var(--head-w)');
    expect(rule(css, '.g-h1')).toContain('font-size:clamp(32px,5vw,48px)');
    expect(rule(css, '.g-close p')).toContain('font-weight:var(--head-w)');
    expect(rule(css, '.g-more h2')).toContain('font-weight:600'); // a 12px label, not a heading (plan/brand.md)
  });
  it('the signed-in app keeps its heading tokens at 600', () => {
    const sys = read('apps/web/src/styles/system.css');
    expect(sys).toMatch(/--text-display-weight:\s*600/);
    expect(sys).not.toMatch(/--head-w/);
    expect(read('packages/brand/tokens.css')).not.toMatch(/--head-w/);
  });
  it('the brand guide and the brand tokens record it', () => {
    const brand = read('plan/brand.md');
    expect(brand).toContain('On public pages, headings are weight 500 and the hero headline goes up to 96px. In the signed-in app, headings stay at weight 600.');
    const tokens = JSON.parse(read('plan/brand-tokens.json')) as { type: { groups: { name: string; styles: { name: string; fontSize: string; lineHeight: string; fontWeight: number }[] }[] } };
    const pub = tokens.type.groups.find((g) => g.name === 'Public display')!;
    expect(pub.styles).toEqual([
      { name: 'public-display-xl', fontSize: '96px', lineHeight: '98px', fontWeight: 500 },
      { name: 'public-display-lg', fontSize: '52px', lineHeight: '55px', fontWeight: 500 },
      { name: 'public-display-md', fontSize: '44px', lineHeight: '48px', fontWeight: 500 },
    ]);
    // the app's display styles are untouched
    expect(tokens.type.groups.find((g) => g.name === 'Display')!.styles.every((s) => s.fontWeight === 600)).toBe(true);
  });
});

describe('[P98-B] the cuts', () => {
  // [P104 · owner, 23 Dec] Pin moved: "apply your landing-copy-proposal.md so the page no longer says chat only or turns away recorded calls."
  // (the third card expected "Some assistants want your whole WhatsApp. Tovira only sees the chats you send.")
  it('"Different on purpose": exactly three statements, in order, with no explaining line', () => {
    const sec = d.getElementById('different-h')!.closest('section')!;
    expect([...sec.querySelectorAll('.t2-card')].map((c) => [...c.children].map(text))).toEqual([
      ['A CRM remembers what you type. Tovira remembers what they said.'],
      ['AI chatbots wait to be asked. Tovira speaks first.'],
      ['Some assistants want your whole WhatsApp or your whole inbox. Tovira only sees what you send it.'],
    ]);
  });
  it('NEGATIVE: the fourth statement and every explaining line are gone', () => {
    for (const gone of ['Built for selling, not for everything.', 'Promises you made, clients going quiet and what each one is waiting for.', 'No data entry. It reads the chat and finds what you never wrote down.', 'Every day it tells you what needs your attention.', 'It never logs in, never sends as you and never messages your clients.']) expect(html, gone).not.toContain(gone);
  });
  it('NEGATIVE: "What Tovira does" is gone, with its six cards and anything that pointed at it', () => {
    expect(html).not.toContain('What Tovira does');
    expect(d.getElementById('does-h')).toBeNull();
    expect(html).not.toMatch(/does-h|#does\b/);
    for (const gone of ['Catches the details', 'Briefs you before meetings', 'Tracks your promises', 'Warns you when clients go quiet', 'Finds it in one tap', 'Works with voice notes']) expect(html, gone).not.toContain(gone);
    expect(d.querySelector('script[type="application/ld+json"]')).toBeNull();
  });
  it('no gap where it was: the three steps are followed straight by the privacy section', () => {
    expect(d.getElementById('how')!.nextElementSibling!.id).toBe('privacy');
  });
  // [P104 · owner, 23 Dec] Pin moved: "apply your landing-copy-proposal.md so the page no longer says chat only or turns away recorded calls."
  // (this expected "You send chats in. Nothing goes out." and "It only sees the chats you give it.")
  it('privacy: the heading, the sentence under it, and two short lines; no cards', () => {
    const sec = d.getElementById('privacy')!;
    expect(text(sec)).toBe('You send things in. Nothing goes out. Tovira never logs in to your WhatsApp, never messages your clients and never replies for you. It only sees what you give it.Your conversations are never used to train AI models.');
    expect([...sec.querySelectorAll('[data-privacy-lines] > span')].map(text)).toEqual(['It only sees what you give it.', 'Your conversations are never used to train AI models.']);
    expect(sec.querySelector('svg')).toBeNull();
  });
  it('NEGATIVE: the "It only receives" card, the card titles and the second receipt card are gone; the receipt card in "Nothing gets missed" stays', () => {
    for (const gone of ['It only receives', 'Not used for training', 'You send a chat to Tovira. It never logs in to your WhatsApp and never sends anything as you.']) expect(html, gone).not.toContain(gone);
    expect(html.split('Proof for what it catches').length - 1).toBe(1);
    expect(text(d.getElementById('missed-h')!.closest('section'))).toContain('Proof for what it catches');
  });
  it('the pricing heading: "You choose how many messages."', () => {
    expect(text(d.getElementById('pricing-h'))).toBe('You choose how many messages.');
    expect(html).not.toContain('One plan. Everything in it.');
  });
});

describe('[P98-C3] the app question and the footer link', () => {
  const faqs = [...d.querySelectorAll('details')];
  // [P104 · owner, 23 Dec] Pin moved: "apply your landing-copy-proposal.md so the page no longer says chat only or turns away recorded calls."
  // (a new first question, so the app question is the fourth; this expected three questions with it third)
  it('the app question: "Can I use Tovira as an app?", its answer, a place for the steps and a link to the guide', () => {
    expect(faqs.map((f) => text(f.querySelector('summary')))).toEqual(['Does it read my email or listen to my calls?', 'Do I have to connect my WhatsApp?', 'Who is it not for?', 'Can I use Tovira as an app?']);
    const q = faqs[3]!;
    expect(text(q.querySelector('p'))).toBe('Yes. Add it to your home screen and it opens like any other app.');
    expect(q.querySelector('[data-install-strip]')).not.toBeNull();
    const a = q.querySelector<HTMLAnchorElement>('a[href="/install"]')!;
    expect(text(a)).toBe('See the full guide');
  });
  // [P104 · owner, 23 Dec] Pin moved: "apply your landing-copy-proposal.md so the page no longer says chat only or turns away recorded calls."
  // (the app question is the fourth; this read the third)
  it('NEGATIVE: the steps are not served hidden: their place is empty until the question is opened', () => {
    const strip = faqs[3]!.querySelector('[data-install-strip]')!;
    expect(strip.children).toHaveLength(0);
    expect(strip.hasAttribute('hidden')).toBe(false);
  });
  it('the footer links: Use as an app, Privacy, Terms', () => {
    expect([...d.querySelectorAll('footer .foot-links a')].map((a) => [text(a), a.getAttribute('href')])).toEqual([['Use as an app', '/install'], ['Privacy', '/privacy'], ['Terms', '/terms']]);
  });
});
