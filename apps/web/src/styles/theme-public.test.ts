// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as theme from './theme.js';
import { initTheme, LEGACY_THEME_KEYS, THEME_COLOR } from './theme.js';

/**
 * [P74 · owner] Every page a signed-out visitor can reach is always the public look, whatever theme the browser saved.
 * [P89 · owner, Prompt 86] That look is Marker (light), replacing Dark.
 * [P93 · owner, Prompt 90] "One theme. Marker light is the only theme. Remove the theme switch and the old dark and
 * light palettes. Migrate any saved preference without error." So the rule now covers the signed-in app too: every
 * assertion that the app "keeps the saved choice" (Light, Dark, Auto; Dark when never chosen) is replaced by its
 * opposite: whatever was saved, on any path, signed in before or not, the page is Marker, the saved choice is deleted,
 * and nothing throws. The public-page pins are unchanged.
 */
const read = (rel: string): string => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');
const html = document.documentElement;
/** What an older build left in the head: one theme-color per device scheme. */
const OLD_METAS = '<meta name="theme-color" content="#f4f1ea" media="(prefers-color-scheme: light)"><meta name="theme-color" content="#171412" media="(prefers-color-scheme: dark)">';
/** Everything an older build could have saved, and things nobody ever wrote. */
const SAVED = ['vault', 'ledger', 'system', 'marker', '', 'dark', '{"broken":', 'null'] as const;
const PATHS = ['/app', '/', '/app?view=settings', '/request-access', '/reset-password?token=x', '/invite?token=x', '/verify-email?token=x', '/admin', '/admin/access', '/billing/success', '/billing/cancel', '/no-such-page'];

beforeEach(() => {
  localStorage.clear();
  html.setAttribute('data-theme', 'marker'); // as the page's own markup has it
  document.head.innerHTML = '<meta name="theme-color" content="#FAFAFA">';
});
afterEach(() => vi.restoreAllMocks());

describe('[P74→P89] Privacy and Terms are always Marker', () => {
  for (const p of ['../../privacy/index.html', '../../terms/index.html']) {
    it(`${p}: pinned to Marker in the HTML, no saved theme is read, theme-color #FAFAFA`, () => {
      const src = read(p);
      expect(src).toMatch(/<html lang="en" data-theme="marker">/);
      expect(src).not.toMatch(/data-theme="(ledger|vault)"/);
      expect(src).not.toMatch(/tovira\.theme/);
      expect(src).toMatch(/<meta name="theme-color" content="#FAFAFA" \/>/);
      expect(src).not.toMatch(/#f4f1ea|#171412/);
    });
  }
});

describe('[P93] the app page (app.html): Marker on every path, and a saved preference is migrated without error', () => {
  const page = read('../../app.html');
  const script = /<script>([\s\S]*?tovira\.theme[\s\S]*?)<\/script>/.exec(page)![1]!;
  const run = (path: string): string | null => {
    window.history.replaceState({}, '', path);
    new Function(script)();
    return html.getAttribute('data-theme');
  };
  it('the markup itself is Marker: nothing has to run for the page to be right', () => {
    expect(page).toContain('<html lang="en" data-theme="marker">');
    expect(page).toContain('<meta name="theme-color" content="#FAFAFA" />');
    expect(page).not.toMatch(/prefers-color-scheme|#171412|#f4f1ea/);
  });
  it.each(SAVED)('a saved "%s": every path is Marker, signed in before or not, and the saved keys are deleted', (saved) => {
    for (const hint of [null, '1']) for (const p of PATHS) {
      localStorage.setItem('tovira.theme', saved);
      if (hint) localStorage.setItem('tovira.signedIn', hint);
      expect(() => run(p), `${p} hint ${hint}`).not.toThrow();
      expect(html.getAttribute('data-theme'), `${p} hint ${hint}`).toBe('marker');
      expect(localStorage.getItem('tovira.theme'), p).toBeNull();
      expect(localStorage.getItem('tovira.signedIn'), p).toBeNull();
    }
  });
  it('nothing saved: Marker, nothing written', () => {
    expect(run('/app')).toBe('marker');
    expect(localStorage.length).toBe(0);
  });
  it('NEGATIVE: storage that throws (private mode, storage switched off) is not an error', () => {
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => { throw new DOMException('denied', 'SecurityError'); });
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new DOMException('denied', 'SecurityError'); });
    for (const p of PATHS) { expect(() => run(p), p).not.toThrow(); expect(html.getAttribute('data-theme')).toBe('marker'); }
  });
  it('NEGATIVE: the script never reads the saved choice and never sets a theme from it', () => {
    expect(script).not.toMatch(/getItem|setAttribute\('data-theme'|matchMedia|vault|ledger/);
  });
});

describe('[P93] theme.ts: one theme, and the migration', () => {
  it('there is nothing to choose: no getTheme, setTheme, applyTheme, no public-surface switch, no signed-in hint', () => {
    expect(Object.keys(theme).sort()).toEqual(['LEGACY_THEME_KEYS', 'THEME_COLOR', 'initTheme']);
    expect(THEME_COLOR).toBe('#FAFAFA');
    expect([...LEGACY_THEME_KEYS]).toEqual(['tovira.theme', 'tovira.signedIn']);
  });
  it.each(SAVED)('a saved "%s" is deleted on boot, with the signed-in hint; the page is Marker; other keys are untouched', (saved) => {
    for (const p of PATHS) {
      window.history.replaceState({}, '', p);
      localStorage.setItem('tovira.theme', saved);
      localStorage.setItem('tovira.signedIn', '1');
      localStorage.setItem('tovira.somethingElse', 'kept');
      html.removeAttribute('data-theme'); // even if the attribute were lost
      expect(() => initTheme()).not.toThrow();
      expect(html.getAttribute('data-theme')).toBe('marker');
      expect(localStorage.getItem('tovira.theme')).toBeNull();
      expect(localStorage.getItem('tovira.signedIn')).toBeNull();
      expect(localStorage.getItem('tovira.somethingElse')).toBe('kept');
    }
  });
  it('the browser colour is the white page, whatever an older page left in the head (no per-device colours)', () => {
    document.head.innerHTML = OLD_METAS;
    initTheme();
    const metas = [...document.querySelectorAll('meta[name="theme-color"]')];
    expect(metas.map((m) => m.getAttribute('content'))).toEqual(['#FAFAFA', '#FAFAFA']);
    expect(metas.map((m) => m.getAttribute('media'))).toEqual([null, null]);
  });
  it('NEGATIVE: storage that throws is not an error, and the page is still Marker', () => {
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => { throw new DOMException('denied', 'SecurityError'); });
    html.removeAttribute('data-theme');
    expect(() => initTheme()).not.toThrow();
    expect(html.getAttribute('data-theme')).toBe('marker');
  });
  it('running it twice changes nothing (a reload after the migration)', () => {
    localStorage.setItem('tovira.theme', 'vault');
    initTheme();
    initTheme();
    expect(html.getAttribute('data-theme')).toBe('marker');
    expect(localStorage.length).toBe(0);
  });
});
