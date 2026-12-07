// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { DEVICES, GUIDES, STEPS_CSS, detectDevice, guideFor, pictureSvg, stepsHtml } from './install-steps.js';
import { HELP_LINE, INSTALLED_LINE, INSTALL_BUTTON, INSTALL_FILE, INSTALL_H1, INSTALL_SUB, INSTALL_TITLE, WHY_HEADING, WHY_LINES, installPageHtml } from './install-page.js';
import { isStandalone, mountInstall, type InstallEnv } from './install-main.js';
import { mountInstallQuestion } from './install-strip.js';

/**
 * [P98 · owner, Prompt 93, 7 Dec] "Use Tovira as an app": the /install page (C1), one picture for every step (C2), the
 * landing page's third question (C3) and the facts (C4). These read the REAL written page.
 */
const read = (p: string) => readFileSync(resolve(process.cwd(), p), 'utf8');
const html = read(`apps/web/${INSTALL_FILE}`);
const parse = (s: string) => new DOMParser().parseFromString(s, 'text/html');
const d = parse(html);
const text = (el: Element | null | undefined) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
const YELLOW = /#FFE45C/gi;

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1';
const ANDROID = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Mobile Safari/537.36';
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36';
const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36 Edg/141.0.0.0';

function env(over: Partial<InstallEnv> = {}) {
  const fns: Record<string, ((e: Event) => void)[]> = {};
  const e: InstallEnv = { userAgent: MAC, maxTouchPoints: 0, standalone: false, on: (t, fn) => { (fns[t] ??= []).push(fn); }, ...over };
  return { e, fire: (t: string, ev: unknown) => (fns[t] ?? []).forEach((fn) => fn(ev as Event)) };
}
const fresh = () => parse(html);

describe('[P98-C1] the /install page', () => {
  it('the written page is exactly what install-page.ts draws (run scripts/gen-install-page.ts after a change)', () => {
    expect(html).toBe(installPageHtml());
  });
  it('its own title, description, canonical and share text', () => {
    expect(d.title).toBe('Put Tovira on your home screen | Tovira');
    expect(INSTALL_TITLE).toBe(d.title);
    for (const sel of ['meta[name="description"]', 'meta[property="og:description"]', 'meta[name="twitter:description"]']) expect(d.querySelector(sel)?.getAttribute('content'), sel).toBe('No app store. A few taps, and it opens like any other app.');
    expect(d.querySelector('link[rel="canonical"]')?.getAttribute('href')).toBe('https://tovira.io/install');
    expect(d.querySelector('meta[property="og:url"]')?.getAttribute('content')).toBe('https://tovira.io/install');
    expect(d.querySelector('link[rel="apple-touch-icon"]')?.getAttribute('href')).toBe('/apple-touch-icon.png');
  });
  it('one h1 and the line under it, word for word', () => {
    expect(d.querySelectorAll('h1')).toHaveLength(1);
    expect(text(d.querySelector('h1'))).toBe('Put Tovira on your home screen');
    expect(INSTALL_H1).toBe('Put Tovira on your home screen');
    expect(text(d.querySelector('.in-sub'))).toBe('No app store. A few taps, and it opens like any other app.');
    expect(INSTALL_SUB).toBe(text(d.querySelector('.in-sub')));
  });
  it('three tabs, iPhone, Android, Computer, each with its list of steps', () => {
    expect([...d.querySelectorAll('[role="tablist"] [role="tab"]')].map(text)).toEqual(['iPhone', 'Android', 'Computer']);
    expect([...d.querySelectorAll('[role="tabpanel"]')].map((p) => p.getAttribute('data-panel'))).toEqual(['iphone', 'android', 'computer']);
    for (const t of d.querySelectorAll('[role="tab"]')) expect(d.getElementById(t.getAttribute('aria-controls')!)).not.toBeNull();
  });
  it('the steps, word for word (the owner\'s, with the one iPhone step Apple changed)', () => {
    const steps = (dev: string) => [...d.querySelectorAll(`[data-panel="${dev}"] figcaption span:last-child`)].map(text);
    expect(steps('iphone')).toEqual([
      'Open tovira.io in Safari.',
      'Tap the three dots at the bottom right, then tap Share.',
      'Scroll down and tap "Add to Home Screen".',
      'Tap "Add". Tovira is now on your home screen.',
    ]);
    expect(steps('android')).toEqual([
      'Open tovira.io in Chrome.',
      'Tap the three dots at the top right.',
      'Tap "Add to Home screen". On some phones it says "Install app" or "Install and create shortcut".',
      'Tap "Install". Tovira is now on your home screen.',
    ]);
    expect(steps('computer')).toEqual([
      'Open tovira.io in Chrome or Edge.',
      'Click the install icon at the right of the address bar.',
      'Click "Install".',
    ]);
    expect(text(d.querySelector('[data-panel="iphone"] .in-note'))).toBe('On an older iPhone, the Share button is in the bar at the bottom of Safari.');
  });
  it('"Why add it": three short lines, then the one help line', () => {
    expect(text(d.getElementById('why-h'))).toBe('Why add it');
    expect(WHY_HEADING).toBe('Why add it');
    expect([...d.querySelectorAll('.in-why li')].map(text)).toEqual([
      'Opens in one tap.',
      'Full screen, with no browser bars.',
      'On iPhone, notifications only work once Tovira is on your home screen.',
    ]);
    expect([...WHY_LINES]).toEqual([...d.querySelectorAll('.in-why li')].map(text));
    expect(text(d.querySelector('[data-help]'))).toBe("Can't find the option? Make sure you opened tovira.io in Safari on iPhone, or Chrome on Android.");
    expect(HELP_LINE).toBe(text(d.querySelector('[data-help]')));
  });
  it('the iPhone notifications line is true of the app: its own setup screen says the same', () => {
    expect(read('apps/web/src/push/NotificationSetup.tsx')).toContain('On iPhone, add Tovira to your home screen first.');
    expect(read('infra/terraform/ecs.tf')).toMatch(/name = "PUSH_SENDER", value = "webpush"/);
  });
  it('as served, nothing is hidden and no install button is drawn: the page reads in full without JavaScript', () => {
    expect(d.querySelectorAll('[hidden]')).toHaveLength(0);
    expect(d.querySelector('[data-install]')).toBeNull();
    expect([...d.querySelectorAll('.in-name')].map(text)).toEqual(['iPhone', 'Android', 'Computer']);
    const css = html.slice(html.indexOf('<style>'), html.indexOf('</style>'));
    expect(css).toContain('.in-tabs{display:none}');
    expect(css).toContain('.tabs-on .in-panel[hidden]{display:none}');
  });
  it('the shared header and footer; headings at the public weight; no country, city or person named', () => {
    expect([...d.querySelectorAll('footer .foot-links a')].map((a) => a.getAttribute('href'))).toEqual(['/install', '/privacy', '/terms']);
    expect(d.querySelector('header .logo')?.getAttribute('href')).toBe('/');
    const css = html.slice(html.indexOf('<style>'), html.indexOf('</style>'));
    expect(css).toContain('--head-w:500');
    expect(css).toMatch(/\.in-h1\{margin:0;font-weight:var\(--head-w\)/);
    expect(css).toMatch(/\.in-h2\{margin:0;font-weight:var\(--head-w\)/);
  });
  it('it is in the sitemap, and every route list knows it (dev server, service worker, CloudFront)', () => {
    expect(read('apps/web/public/sitemap.xml')).toContain('<url><loc>https://tovira.io/install</loc></url>');
    expect(read('apps/web/vite.config.ts')).toMatch(/MARKETING_PATHS = \['\/', '\/privacy', '\/terms', '\/install'/);
    expect(read('apps/web/vite.config.ts')).toContain("install: html('./install/index.html')");
    const sw = read('apps/web/src/pwa/sw.ts').match(/const MARKETING = (\/.*\/);/)![1]!;
    const re = new RegExp(sw.slice(1, -1));
    expect(re.test('/install')).toBe(true);
    expect(re.test('/install/other')).toBe(false);
    expect(read('infra/terraform/functions/frontend-viewer-request.js')).toMatch(/var MARKETING = \['\/privacy', '\/terms', '\/install'/);
  });
  it('until the CloudFront routing is applied, the app shell sends /install to its page file (and nothing else)', () => {
    const app = read('apps/web/app.html');
    expect(app).toMatch(/if \(gp === '\/install'\) \{\s*location\.replace\(gp \+ '\/index\.html' \+ location\.search \+ location\.hash\);/);
    expect(app).toContain('BLOCKERS [P98-routing]');
    expect(app.match(/location\.replace\(/g)).toHaveLength(1);
  });
  it('the page\'s script is marketing code only: no app code, no React, and not the pictures a second time', () => {
    const DIR = resolve(process.cwd(), 'apps/web/src/marketing');
    const seen = new Set<string>();
    const walk = (f: string): void => { if (seen.has(f)) return; seen.add(f); for (const m of readFileSync(f, 'utf8').matchAll(/(?:from|import)\s+['"](\.[^'"]+)['"]/g)) walk(resolve(dirname(f), m[1]!.replace(/\.js$/, '.ts'))); };
    walk(resolve(DIR, 'install-main.ts'));
    for (const f of seen) { expect(f.startsWith(DIR), f).toBe(true); expect(readFileSync(f, 'utf8')).not.toMatch(/from\s+['"](react|react-dom)['"]/); }
    expect([...seen].some((f) => /install-steps\.ts$|install-page\.ts$/.test(f))).toBe(false);
  });
});

describe('[P98-C2] one picture for every step', () => {
  const all = GUIDES.flatMap((g) => g.steps.map((s, i) => ({ device: g.device, i, last: i === g.steps.length - 1, ...s })));
  it('every step has its own picture: four for iPhone, four for Android, three for Computer, no two the same', () => {
    expect(GUIDES.map((g) => g.steps.length)).toEqual([4, 4, 3]);
    expect(d.querySelectorAll('ol.in-steps li svg.in-pic')).toHaveLength(11);
    for (const li of d.querySelectorAll('ol.in-steps li')) expect(li.querySelectorAll('svg.in-pic')).toHaveLength(1);
    const own = (g: (typeof GUIDES)[number]) => g.steps.slice(0, -1).map((s) => s.picture);
    for (const g of GUIDES) expect(new Set(own(g)).size).toBe(own(g).length);
  });
  it('every picture\'s alt text says the same as its step', () => {
    for (const li of d.querySelectorAll('ol.in-steps li')) {
      const svg = li.querySelector('svg')!;
      expect(svg.getAttribute('role')).toBe('img');
      expect(svg.getAttribute('aria-label')).toBe(text(li.querySelector('figcaption span:last-child')));
    }
    for (const s of all) expect(s.alt).toBe(s.text);
  });
  it('the brand\'s line drawing: a 2px ink stroke with round caps on a white ground, the picture above its caption', () => {
    for (const s of all) {
      expect(s.picture).toMatch(/^<svg class="in-pic" viewBox="0 0 200 200" role="img" aria-label="[^"]+" fill="none" stroke="#0A0A0A" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">/);
      const colours = new Set((s.picture.match(/#[0-9A-Fa-f]{6}/g) ?? []).map((c) => c.toUpperCase()));
      for (const c of colours) expect(['#0A0A0A', '#FFE45C', '#CFCFCF', '#FFFFFF'], `${s.device} ${s.i}`).toContain(c);
    }
    expect(STEPS_CSS).toContain('.in-pic *{vector-effect:non-scaling-stroke}');
    for (const fig of d.querySelectorAll('ol.in-steps figure')) expect([...fig.children].map((c) => c.tagName.toLowerCase())).toEqual(['svg', 'figcaption']);
  });
  it('in each picture ONE thing is marked with the highlight, and nothing else is yellow', () => {
    for (const s of all.filter((x) => !x.last)) {
      const pic = parse(s.picture).querySelector('svg')!;
      expect(pic.querySelectorAll('[data-mark]'), `${s.device} ${s.i}`).toHaveLength(1);
      expect(pic.querySelector('[data-mark]')!.getAttribute('fill')).toBe('#FFE45C');
      expect(s.picture.match(YELLOW), `${s.device} ${s.i}`).toHaveLength(1);
      expect(pic.querySelector('[data-icon]')).toBeNull();
    }
  });
  it('a marked dot keeps its ink outline; marked words are ink on the highlight', () => {
    for (const s of all) {
      const pic = parse(s.picture).querySelector('svg')!;
      for (const m of pic.querySelectorAll('circle[data-mark]')) expect(m.hasAttribute('stroke')).toBe(false); // inherits the picture's ink stroke
      for (const t of pic.querySelectorAll('text')) expect(t.getAttribute('fill')).toBe('#0A0A0A');
    }
  });
  it('the last picture of each device shows the Tovira icon where it lands: a black disc, a white stem, a level yellow bar', () => {
    for (const s of all.filter((x) => x.last)) {
      const pic = parse(s.picture).querySelector('svg')!;
      const icon = pic.querySelector('[data-icon]')!;
      expect(icon.querySelector('circle')!.getAttribute('fill')).toBe('#0A0A0A');
      const [bar, stem] = [...icon.querySelectorAll('rect')];
      expect([bar!.getAttribute('fill'), bar!.getAttribute('width'), bar!.getAttribute('height')]).toEqual(['#FFE45C', '18', '6']);
      expect(stem!.getAttribute('fill')).toBe('#FFFFFF');
      expect(Number(bar!.getAttribute('y')) + 6).toBeLessThan(Number(stem!.getAttribute('y'))); // the bar floats above the stem
      expect(icon.getAttribute('transform')).not.toMatch(/rotate|skew/);                      // level
      expect(pic.querySelectorAll('[data-mark]')).toHaveLength(0);
      expect(s.picture.match(YELLOW)).toHaveLength(1); // the icon's bar is the only yellow
    }
  });
  it('NEGATIVE: no screenshots, photos, company logos or emoji: shapes and a few plain words only', () => {
    for (const s of all) {
      expect(s.picture).not.toMatch(/<image|<foreignObject|href=|url\(|data:|<use/i);
      const said = [...parse(s.picture).querySelectorAll('text')].map(text);
      for (const w of said) expect(['tovira.io', 'Share', 'Add to Home Screen', 'Add to Home screen', 'Tovira'], `${s.device} ${s.i}`).toContain(w);
      expect(s.picture).not.toMatch(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u);
    }
  });
  it('on phones one step per row; from 760px the steps sit side by side (four, or three for Computer)', () => {
    expect(STEPS_CSS).toContain('.in-steps{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:1fr;gap:16px}');
    expect(STEPS_CSS).toContain('@media (min-width:760px){.in-steps{grid-template-columns:repeat(var(--in-n,4),minmax(0,1fr))}}');
    expect(stepsHtml('iphone')).toContain('style="--in-n:4"');
    expect(stepsHtml('computer')).toContain('style="--in-n:3"');
  });
});

describe('[P98-C1] the page opens on the visitor\'s device, and all three stay reachable', () => {
  it('which device: iPhone and iPad, Android, anything else is a computer', () => {
    expect(detectDevice(IPHONE)).toBe('iphone');
    expect(detectDevice(MAC, 5)).toBe('iphone'); // an iPad that says it is a Mac
    expect(detectDevice(ANDROID)).toBe('android');
    expect(detectDevice(MAC)).toBe('computer');
    expect(detectDevice(WINDOWS)).toBe('computer');
    expect(detectDevice('')).toBe('computer');
  });
  it.each([[IPHONE, 'iphone'], [ANDROID, 'android'], [WINDOWS, 'computer']])('opens on the matching tab and hides the other two (%#)', (ua, want) => {
    const doc = fresh();
    mountInstall(doc, env({ userAgent: ua }).e);
    expect(doc.documentElement.classList.contains('tabs-on')).toBe(true);
    expect([...doc.querySelectorAll('[role="tab"][aria-selected="true"]')].map((t) => t.getAttribute('data-tab'))).toEqual([want]);
    for (const p of doc.querySelectorAll<HTMLElement>('[role="tabpanel"]')) {
      expect(p.hidden).toBe(p.dataset.panel !== want);
      expect(p.getAttribute('aria-labelledby')).toBe(`tab-${p.dataset.panel}`);
    }
  });
  it('a click opens another tab; Left, Right, Home and End move and open; every tab stays in the tab order', () => {
    const doc = fresh();
    mountInstall(doc, env({ userAgent: IPHONE }).e);
    const tabs = [...doc.querySelectorAll<HTMLElement>('[role="tab"]')];
    const open = () => doc.querySelector('[role="tab"][aria-selected="true"]')!.getAttribute('data-tab');
    const key = (el: HTMLElement, k: string) => el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
    tabs[2]!.click();
    expect(open()).toBe('computer');
    expect(doc.querySelector<HTMLElement>('[data-panel="computer"]')!.hidden).toBe(false);
    key(tabs[2]!, 'ArrowRight'); expect(open()).toBe('iphone');
    key(tabs[0]!, 'ArrowLeft'); expect(open()).toBe('computer');
    key(tabs[2]!, 'Home'); expect(open()).toBe('iphone');
    key(tabs[0]!, 'End'); expect(open()).toBe('computer');
    key(tabs[2]!, 'ArrowLeft'); expect(open()).toBe('android');
    for (const t of tabs) { expect(t.tagName).toBe('BUTTON'); expect(t.hasAttribute('tabindex')).toBe(false); }
  });
});

describe('[P98-C1] the "Install Tovira" button and the installed app', () => {
  it('NEGATIVE: where the browser offers no install prompt, only the steps show', () => {
    const doc = fresh();
    mountInstall(doc, env({ userAgent: ANDROID }).e);
    expect(doc.querySelector('[data-install]')).toBeNull();
  });
  it('where the browser offers it: a black pill "Install Tovira" above the Android and Computer steps, never the iPhone\'s', async () => {
    const doc = fresh();
    const { e, fire } = env({ userAgent: ANDROID });
    mountInstall(doc, e);
    const offer = { preventDefault: vi.fn(), prompt: vi.fn(() => Promise.resolve()) };
    fire('beforeinstallprompt', offer);
    expect(offer.preventDefault).toHaveBeenCalled();
    const buttons = [...doc.querySelectorAll<HTMLButtonElement>('[data-install]')];
    expect(buttons.map((b) => [text(b), b.closest('[data-panel]')!.getAttribute('data-panel')])).toEqual([[INSTALL_BUTTON, 'android'], [INSTALL_BUTTON, 'computer']]);
    expect(INSTALL_BUTTON).toBe('Install Tovira');
    for (const b of buttons) {
      expect(b.classList.contains('pill')).toBe(true); // the black pill
      expect(b.nextElementSibling!.classList.contains('in-steps')).toBe(true); // above the steps
    }
    expect(doc.querySelector('[data-panel="iphone"] [data-install]')).toBeNull();
    buttons[0]!.click();
    expect(offer.prompt).toHaveBeenCalledTimes(1);
    await Promise.resolve(); await Promise.resolve();
    expect(doc.querySelector('[data-install]')).toBeNull(); // a prompt can be used once
  });
  it('the button goes once Tovira is installed', () => {
    const doc = fresh();
    const { e, fire } = env();
    mountInstall(doc, e);
    fire('beforeinstallprompt', { preventDefault() {}, prompt: () => Promise.resolve() });
    expect(doc.querySelectorAll('[data-install]')).toHaveLength(2);
    fire('appinstalled', {});
    expect(doc.querySelector('[data-install]')).toBeNull();
  });
  it('opened from the installed app: the steps are replaced by one line', () => {
    const doc = fresh();
    mountInstall(doc, env({ standalone: true }).e);
    expect(doc.querySelector('[data-guide]')).toBeNull();
    expect(doc.querySelectorAll('ol.in-steps, [role="tab"], [data-help]')).toHaveLength(0);
    expect(text(doc.querySelector('[data-installed]'))).toBe('Tovira is already on your home screen.');
    expect(INSTALLED_LINE).toBe('Tovira is already on your home screen.');
    expect(text(doc.querySelector('h1'))).toBe('Put Tovira on your home screen');
    expect(doc.querySelectorAll('.in-why li')).toHaveLength(3);
  });
  it('standalone is read from the display mode, or from Safari on iPhone', () => {
    expect(isStandalone({ matchMedia: (q) => ({ matches: q === '(display-mode: standalone)' }) })).toBe(true);
    expect(isStandalone({ matchMedia: () => ({ matches: false }), navigator: { standalone: true } })).toBe(true);
    expect(isStandalone({ matchMedia: () => ({ matches: false }), navigator: {} })).toBe(false);
    expect(isStandalone({ matchMedia: () => { throw new Error('no'); } })).toBe(false);
  });
});

describe('[P98-C3] the landing page\'s third question draws the steps for the visitor\'s device', () => {
  const landing = () => parse(read('apps/web/index.html'));
  const load = () => import('./install-steps.js');
  const settle = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); await new Promise((r) => setTimeout(r, 0)); };
  it('NEGATIVE: nothing is drawn, and the pictures are not fetched, until the question is opened', async () => {
    const doc = landing();
    const spy = vi.fn(load);
    mountInstallQuestion(doc, { userAgent: IPHONE, maxTouchPoints: 5, load: spy });
    await settle();
    expect(spy).not.toHaveBeenCalled();
    expect(doc.querySelector('[data-install-strip]')!.children).toHaveLength(0);
  });
  it.each([[IPHONE, 'iphone', 4], [ANDROID, 'android', 4], [WINDOWS, 'computer', 3]])('opened: the strip for that device, each step with its picture (%#)', async (ua, dev, n) => {
    const doc = landing();
    const spy = vi.fn(load);
    mountInstallQuestion(doc, { userAgent: ua as string, maxTouchPoints: 0, load: spy });
    const q = doc.querySelector<HTMLDetailsElement>('details[data-install-q]')!;
    q.open = true; q.dispatchEvent(new Event('toggle'));
    await settle();
    const strip = doc.querySelector('[data-install-strip]')!;
    expect(strip.querySelector('ol')!.getAttribute('data-steps')).toBe(dev);
    expect(strip.querySelectorAll('li svg[role="img"]')).toHaveLength(n as number);
    expect([...strip.querySelectorAll('figcaption span:last-child')].map(text)).toEqual(guideFor(dev as (typeof DEVICES)[number]).steps.map((s) => s.text));
    // opened and closed again: drawn once
    q.open = false; q.dispatchEvent(new Event('toggle')); q.open = true; q.dispatchEvent(new Event('toggle'));
    await settle();
    expect(spy).toHaveBeenCalledTimes(1);
    expect(strip.querySelectorAll('ol')).toHaveLength(1);
  });
  it('the pictures are the same ones the /install page shows', () => {
    for (const dev of DEVICES) expect(html).toContain(stepsHtml(dev));
    expect(pictureSvg('iphone', 0)).toBe(guideFor('iphone').steps[0]!.picture);
  });
});
