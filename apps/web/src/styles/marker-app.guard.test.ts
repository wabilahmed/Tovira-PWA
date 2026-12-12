// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

/**
 * [P93 · owner, Prompt 90] "Recolour the whole signed-in app to the Marker brand ... Extend the brand guard to the app
 * and emails: fail on the old colours, the old fonts, or #FFE45C outside the Marker component. Text contrast at least
 * 4.5:1. Touch targets at least 44px." This is the app's half of the brand guard (the public pages' half is
 * marketing/brand-guard.test.ts, the emails' is apps/api/src/services/email/email-marker.test.ts). It reads the source:
 * every app stylesheet, every app component, the app's page. What a browser actually paints (computed colours,
 * contrast and tap heights on every screen) is checked by e2e/brand-app.spec.ts.
 *
 * It replaces theme-p71.test.ts (the Dark palette and "Dark is the default"), which pinned the palettes this prompt
 * removes: "Marker light is the only theme. Remove the theme switch and the old dark and light palettes."
 */
const ROOT = process.cwd();
const SRC = resolve(ROOT, 'apps/web/src');
const read = (p: string): string => readFileSync(resolve(ROOT, p), 'utf8');
const strip = (s: string): string => s.replace(/<!--[\s\S]*?-->/g, '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/([^:'"`])\/\/ .*$/gm, '$1');

/** Every file of the signed-in app and the admin console: stylesheets, components, the page. (marketing/ is the public
 *  site, held by its own guard; tests are not shipped.) */
function walk(dir: string, keep: RegExp): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) return f === 'marketing' ? [] : walk(p, keep);
    return keep.test(f) && !/\.(test|spec)\./.test(f) ? [relative(ROOT, p)] : [];
  });
}
/** Not shipped: the old Inter and JetBrains Mono loader. No page reaches it any more (checked below); it stays in the
 *  repo only because two older tests of the public site's retired font loaders still read it (in the report). */
const DEAD = 'apps/web/src/styles/site-fonts.css';
const APP_CSS = [...walk(SRC, /\.css$/).filter((f) => f !== DEAD), 'packages/brand/tokens.css', 'packages/brand/primitives.css'];
const APP_CODE = [...walk(SRC, /\.tsx?$/), 'apps/web/app.html'];
const ALL = [...APP_CSS, ...APP_CODE];

const tokensCss = read('packages/brand/tokens.css');
const systemCss = read('apps/web/src/styles/system.css');
const vars = (css: string): Record<string, string> => Object.fromEntries([...strip(css).matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1]!, m[2]!.trim()]));
const T = vars(tokensCss);
const brand = JSON.parse(read('plan/brand-tokens.json')) as { color: { tokens: { name: string; value: { light: string } }[] }; spacing: { tokens: { name: string; value: string }[] }; radius: { tokens: { name: string; value: string }[] }; type: { families: { sans: string } } };

describe('[P93] one theme: Marker light', () => {
  it('the token file holds one palette: a single :root block, no theme selector, no device-scheme switch', () => {
    const css = strip(tokensCss);
    expect([...css.matchAll(/([^{}]+)\{/g)].map((m) => m[1]!.trim())).toEqual([':root']);
    expect(css).not.toMatch(/data-theme|prefers-color-scheme/);
    expect(T['color-scheme'] ?? /color-scheme:\s*(\w+)/.exec(css)?.[1]).toBe('light');
  });
  it('NEGATIVE: no app stylesheet or component switches on a theme or on the device colour scheme', () => {
    for (const f of ALL) {
      const src = strip(read(f));
      expect(src, f).not.toMatch(/prefers-color-scheme/);
      expect(src, f).not.toMatch(/\[data-theme[=\]]/);
      expect(src, f).not.toMatch(/data-theme=["'](vault|ledger)/);
    }
  });
  it('the theme switch is gone: no component, no Appearance section in Settings, no stored choice is ever read', () => {
    expect(existsSync(resolve(SRC, 'settings/ThemeToggle.tsx'))).toBe(false);
    const app = strip(read('apps/web/src/App.tsx'));
    expect(app).not.toMatch(/ThemeToggle|title="Appearance"/);
    for (const f of APP_CODE) {
      const src = strip(read(f));
      expect(src, f).not.toMatch(/getItem\(\s*['"]tovira\.(theme|signedIn)['"]/);
      expect(src, f).not.toMatch(/setItem\(\s*['"]tovira\.(theme|signedIn)['"]/);
    }
  });
  it('the app page pins Marker in its markup, with the white page as the browser colour; the installed app too', async () => {
    const html = read('apps/web/app.html');
    expect(html).toContain('<html lang="en" data-theme="marker">');
    expect([...html.matchAll(/<meta name="theme-color"[^>]*>/g)].map((m) => m[0])).toEqual(['<meta name="theme-color" content="#FAFAFA" />']);
    const { manifest } = await import('../pwa/manifest.js');
    expect(manifest.background_color).toBe('#FAFAFA');
    expect(manifest.theme_color).toBe('#FAFAFA');
  });
});

describe('[P93] the tokens are plan/brand-tokens.json, value for value', () => {
  it('colours', () => {
    for (const t of brand.color.tokens) expect(T[`--${t.name}`]?.toUpperCase(), t.name).toBe(t.value.light.toUpperCase());
    // the names the app's styles use point at the same values
    const same: [string, string][] = [['--surface-base', 'ground'], ['--surface-raised', 'surface'], ['--surface-elevated', 'surface-sunk'], ['--hairline', 'line'], ['--text-primary', 'ink'], ['--text-secondary', 'ink-soft'], ['--text-tertiary', 'muted'], ['--brass', 'ink'], ['--brass-ink', 'on-ink'], ['--brass-surface', 'surface-sunk'], ['--hairline-control', 'muted']];
    for (const [v, name] of same) expect(T[v]?.toUpperCase(), v).toBe(brand.color.tokens.find((t) => t.name === name)!.value.light.toUpperCase());
  });
  it('spacing: the app scale is the brand scale (4, 8, 12, 16, 20, 36, 56)', () => {
    const S = vars(systemCss);
    for (const t of brand.spacing.tokens.filter((x) => x.name !== 'space-8')) expect(S[`--${t.name}`], t.name).toBe(t.value);
  });
  it('radii: 12 insets, 14 controls, 20 cards, pill buttons', () => {
    const S = vars(systemCss);
    const r = Object.fromEntries(brand.radius.tokens.map((t) => [t.name, t.value]));
    expect(T['--radius-sm']).toBe(r['radius-sm']);
    expect(T['--radius-md']).toBe(r['radius-md']);
    expect(T['--radius-lg']).toBe(r['radius-lg']);
    expect(S['--radius-pill']).toBe(r['radius-pill']);
    expect([S['--radius-1'], S['--radius-2'], S['--radius-3']]).toEqual(['var(--radius-sm)', 'var(--radius-md)', 'var(--radius-lg)']);
    const comp = strip(read('apps/web/src/styles/components.css'));
    expect(comp).toMatch(/\.ui-card \{[^}]*border-radius: var\(--radius-3\)/);
    expect(comp).toMatch(/\.ui-btn \{[^}]*border-radius: var\(--radius-pill\)/);
    expect(comp).toMatch(/\.ui-input \{[^}]*border-radius: var\(--radius-2\)/);
  });
  it('type: one typeface, Geist, for headings, body and labels; a label is 12px, weight 600', () => {
    expect(brand.type.families.sans).toMatch(/^Geist,/);
    for (const f of ['--font-display', '--font-sans', '--font-mono']) expect(T[f], f).toMatch(/^Geist, 'Geist Fallback'/);
    expect(T['--font-arabic']).toMatch(/^'IBM Plex Sans Arabic'/); // Geist has no Arabic letters
    const S = vars(systemCss);
    expect(S['--text-title-size']).toBe('1.625rem'); // display-md 26px
    expect([S['--text-display-size'], S['--text-display-weight']]).toEqual(['3.25rem', '600']); // [P96] display-lg 52px: the picker's number
    expect(S['--text-body-size']).toBe('1rem');
    expect(S['--text-secondary-size']).toBe('0.875rem');
    expect([S['--text-label-size'], S['--text-label-weight']]).toEqual(['0.75rem', '600']);
    expect(S['--text-caption-size'], 'never below 12px').toBe('0.75rem');
  });
  it('the shared pieces: the primary button is the black pill, the secondary the white pill with a noticed edge', () => {
    const comp = strip(read('apps/web/src/styles/components.css'));
    expect(comp).toMatch(/\.ui-btn \{[^}]*border: 1px solid var\(--color-border-strong\); background: var\(--color-raised\); color: var\(--color-text\)/);
    expect(comp).toMatch(/\.ui-btn--primary \{ background: var\(--color-accent\); border-color: var\(--color-accent\); color: var\(--color-on-accent\); \}/);
    expect(vars(systemCss)['--color-accent']).toBe('var(--brass)');
    expect(T['--brass']).toBe('#0A0A0A');
  });
});

/** The palettes this prompt removes: Light (paper and terracotta) and Dark, with the tints made from them. */
const OLD_COLOURS = /#f4f1ea|#faf7ef|#ede8dc|#d6cfbd|#1c1917|#6b645d|#8b847a|#d14821|#c0411d|#171412|#1F1B18|#120F0D|#332D28|#7D736A|#F2EDE4|#CFC6BA|#A79E92|#E8643A|#F28A63|#FFD9C9|#F49A92|#7a2e28|#76A684|#3c5344|#EDC67F|#6e5326|#3a352f|#96661f|#4a7c59|#d6c08a|209,\s*72,\s*33|232,\s*100,\s*58|252,\s*211,\s*77|219,\s*167,\s*90/i;
const OLD_FONTS = /Fraunces|\bInter\b|JetBrains|IBM Plex Sans(?! Arabic)|IBM Plex Mono|Archivo|Georgia|Times New Roman|fontsource-variable|fontsource\/(?!ibm-plex-sans-arabic)/;

describe('[P93] brand guard: no old colour and no old font in the app', () => {
  it.each(ALL)('%s', (f) => {
    const src = strip(read(f));
    expect(src.match(OLD_COLOURS)?.[0] ?? null, f).toBeNull();
    expect(src.match(OLD_FONTS)?.[0] ?? null, f).toBeNull();
  });
  it('the app loads Geist (and Arabic letters for Arabic text), nothing else', () => {
    const imports = [...read('apps/web/src/main.tsx').matchAll(/^import '([^']+\.css)';/gm)].map((m) => m[1]);
    expect(imports).toEqual(['@fontsource/ibm-plex-sans-arabic/arabic-400.css', '@fontsource/ibm-plex-sans-arabic/arabic-500.css', '@fontsource/ibm-plex-sans-arabic/arabic-600.css', './styles/geist.css', './styles/theme.css']);
    expect(strip(read('apps/web/src/styles/theme.css'))).not.toMatch(/fonts\.css/);
    // the retired loader is reached by no stylesheet a page loads, and by no component
    for (const f of [...ALL, 'apps/web/src/marketing/site.css', 'apps/web/index.html']) expect(read(f), f).not.toMatch(/site-fonts|landing-fonts|brand\/fonts\.css|marketing\/fonts\.css/);
  });
  it('the guard catches the old values', () => {
    for (const bad of ['color: #d14821', 'background: #171412', 'rgba(232, 100, 58, 0.16)', 'rgba(252, 211, 77, 0.22)']) expect(bad).toMatch(OLD_COLOURS);
    for (const bad of ["'Fraunces Variable'", "'Inter', 'Inter Fallback'", "'JetBrains Mono'", "'IBM Plex Sans', sans", 'Georgia, serif', "@fontsource-variable/fraunces"]) expect(bad).toMatch(OLD_FONTS);
    expect("'IBM Plex Sans Arabic'").not.toMatch(OLD_FONTS);
    expect('Interested? International').not.toMatch(OLD_FONTS);
  });
});

describe('[P93] the yellow (#FFE45C) only through the Marker component', () => {
  const YELLOW = /#FFE45C|255,\s*228,\s*92/i;
  it('the hex is written in exactly two app files: the token, and the logo bar', () => {
    const holders = ALL.filter((f) => YELLOW.test(strip(read(f))));
    expect(holders.sort()).toEqual(['apps/web/src/components/Logo.tsx', 'packages/brand/tokens.css']);
    expect(strip(tokensCss).match(new RegExp(YELLOW, 'gi'))).toHaveLength(1);
    expect(strip(read('apps/web/src/components/Logo.tsx')).match(new RegExp(YELLOW, 'gi'))).toHaveLength(1);
  });
  // [P95 · owner] The brand rule changed (plan/brand.md): "Yellow means 'look here' and marks the one thing that matters
  // most on a screen, one or two marks per screen, always behind ink text or as a small dot with an ink outline, never a
  // button fill or page background." The two tests below replace "the yellow only through the Marker component". (How
  // many marks a screen shows, and what is behind them, is measured in the browser: e2e/brand-app.spec.ts.)
  const yellowRules = (): { f: string; sel: string; body: string }[] => APP_CSS.flatMap((f) => [...strip(read(f)).matchAll(/([^{}@]+)\{([^}]*)\}/g)].filter((m) => /var\(--highlight\)/.test(m[2]!)).map((m) => ({ f, sel: m[1]!.trim(), body: m[2]! })));
  it('the brand guide states the rule', () => {
    const md = read('plan/brand.md');
    expect(md).toMatch(/\*\*Yellow means "look here"\.\*\* `highlight` marks the one thing that matters most on a screen: one or two marks per screen, always behind `ink` text or as a small dot with an `ink` outline\. It is never a button fill or a page background\./);
    expect(md).not.toMatch(/only the marker|more than twice/);
    // (owner, Prompt 94 follow-up, 12 Dec) "Yellow: one or two marks per screen on what matters most (the message count,
    // clients picked, 'Connected'). This replaces the older guard that allowed yellow only on what Tovira caught."
    expect(md).toMatch(/In the signed-in app the mark goes on what matters most on that screen: a detail Tovira caught, a message count, the clients picked, "Connected"\. Never more than two marks on a screen\./);
    expect(md).not.toMatch(/only on (a detail|details|what) Tovira caught/);
  });
  it('every yellow rule is a mark: a fill behind ink text, or a small dot with an ink outline', () => {
    const rules = yellowRules();
    expect(rules.length).toBeGreaterThan(0);
    for (const r of rules) {
      for (const d of r.body.split(';').filter((x) => /var\(--highlight\)/.test(x))) expect(d.trim(), `${r.sel}: yellow is a fill, never a text or border colour`).toMatch(/^background(-color|-image)?:/);
      const inkText = /(^|;)\s*color:\s*var\(--(on-highlight|ink|text-primary|highlight-text)\)/.test(r.body);
      const dot = /(border|outline):[^;]*var\(--(ink|text-primary|brass)\)/.test(r.body) && /border-radius:\s*(50%|999px|var\(--radius-pill\))/.test(r.body);
      expect(inkText || dot, `${r.f} ${r.sel}: yellow sits behind ink text, or is a dot with an ink outline`).toBe(true);
    }
    // [P95] "Do not add any new marks to the current screens": today the yellow is in the Marker styles and the
    // signed-out headline stroke, as before. The redesign moves this line when it adds its marks.
    expect([...new Set(rules.map((r) => r.f))].sort()).toEqual(['apps/web/src/auth/auth.css', 'apps/web/src/styles/marker.css']);
  });
  it('NEGATIVE: never a button fill or a page background, and never by an inline style (which no guard could measure)', () => {
    const FORBIDDEN = /button|btn|submit|\bbody\b|\bhtml\b|:root|page|shell|\bmain\b|card|sheet|banner|badge|chip|tab\b|meter|progress|input|select/;
    for (const r of yellowRules()) for (const sel of r.sel.split(',')) expect(sel.trim(), `${r.f}: yellow on a button or a background`).not.toMatch(FORBIDDEN);
    for (const bad of ['.ui-btn--primary', 'button.x', 'body', '.ui-page', '.ui-card', '.tov-sheet']) expect(bad).toMatch(FORBIDDEN);
    for (const ok of ['.tov-marker', '.tov-bubble.tov-marker--message', '.auth__mk']) expect(ok).not.toMatch(FORBIDDEN);
    for (const f of APP_CODE) {
      const src = strip(read(f));
      expect(src, f).not.toMatch(/--highlight\b(?!-text)/);
      if (f.endsWith('ui/Marker.tsx')) continue;
      expect(src, `${f}: the marker classes are written only in ui/Marker.tsx`).not.toMatch(/tov-marker/);
    }
    const m = read('apps/web/src/ui/Marker.tsx');
    expect(m).toMatch(/return <span className="tov-marker">\{children\}<\/span>;/);
    expect(m).toMatch(/export const MARKED_MESSAGE = 'tov-marker--message';/);
  });
  // Pin moved (owner, Prompt 94 follow-up, 12 Dec): this test was "only what Tovira caught is marked", with one user
  // (the receipt thread). The owner's rule is now "Yellow: one or two marks per screen on what matters most (the message
  // count, clients picked, 'Connected'). This replaces the older guard that allowed yellow only on what Tovira caught."
  // So the Connect WhatsApp screens mark those three things, each named below; every other pin of this guard stays
  // (never a button fill or a page background, always behind ink text, only through ui/Marker.tsx), and the count of
  // marks a screen really shows (never more than two) is measured in the browser: e2e/brand-audit.ts.
  it('yellow marks the one or two things that matter most on a screen: a detail Tovira caught, the message count, the clients picked, "Connected"', () => {
    const users = APP_CODE.filter((f) => !f.endsWith('ui/Marker.tsx') && !f.endsWith('ui/index.ts') && /\b(MARKED_MESSAGE|Marker)\b/.test(strip(read(f)).replace(/Marker(?= look| brand)/g, '')));
    expect(users).toEqual(['apps/web/src/receipts/ReceiptThread.tsx', 'apps/web/src/whatsapp-connect/ConnectWhatsApp.tsx', 'apps/web/src/whatsapp-connect/WhatsAppConnectSetting.tsx']);
    const marksIn = (f: string): string[] => [...strip(read(f)).matchAll(/<Marker>(.*?)<\/Marker>/g)].map((m) => m[1]!);
    // one mark on each of three different screens (the picker, older messages, the summary); one in Settings
    expect(marksIn('apps/web/src/whatsapp-connect/ConnectWhatsApp.tsx')).toEqual(['{count(chosen)} chosen', '{count(total)} messages', 'Connected']);
    expect(marksIn('apps/web/src/whatsapp-connect/WhatsAppConnectSetting.tsx')).toEqual(['Connected']);
    // never a button: no mark sits inside a button's label
    for (const f of users) for (const line of strip(read(f)).split('\n')) if (/<Marker>/.test(line)) expect(line, `${f}: a mark inside a button`).not.toMatch(/<(Button|button)\b/);
    expect(read('apps/web/src/styles/marker.css')).not.toMatch(/only on details Tovira caught/);
    expect(read('apps/web/src/ui/Marker.tsx')).not.toMatch(/only on a detail Tovira caught/);
    // [P94 · owner, 30 Nov] "only the source message the rep has opened or tapped is marked", and never the rep's own:
    // the class is written in one place, behind the one rule (isMarked: active, a source, not the rep's).
    const thread = read('apps/web/src/receipts/ReceiptThread.tsx');
    expect(thread.match(/MARKED_MESSAGE/g)).toHaveLength(2); // the import, and the one use
    expect(thread).toContain("marked && isMarked(b, true) ? MARKED_MESSAGE : ''");
    expect(thread).toContain('export const isMarked = (b: Pick<Bubble, \'side\' | \'sender\' | \'voice\' | \'source\'>, active: boolean): boolean => active && b.source && !isRepBubble(b);');
    expect(thread).toContain("export const isRepBubble = (b: Pick<Bubble, 'side' | 'sender' | 'voice'>): boolean => b.side === 'rep' || b.voice === true || REP_LABELS.includes(b.sender.trim());");
  });
  it('no ink card is defined: a dark block is a button, a selected chip, a count or a toast, never a panel', () => {
    for (const f of APP_CSS) {
      for (const m of strip(read(f)).matchAll(/([^{}@]+)\{([^}]*)\}/g)) {
        if (!/background(-color)?:\s*var\(--(ink|brass|color-accent|color-text|text-primary)\)/.test(m[2]!)) continue;
        expect(m[1]!.trim(), `${f}: an ink fill`).toMatch(/btn|button|submit|primary|chip|navbadge|marker|toast|tick|dot|bar|auth__icon|\bi\.on\b|^\.tov-bubble--rep$/); // [P95 · owner] the rep's own bubble is ink ("Rep's own message or note: ink fill, white text"): a chat bubble, not a panel
      }
    }
  });
});

// WCAG 2.x contrast
const lum = (hex: string): number => { const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!; };
const ratio = (a: string, b: string): number => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x! + 0.05) / (y! + 0.05); };

describe('[P93] text contrast is at least 4.5:1', () => {
  const SURFACES = ['--surface-base', '--surface-raised', '--surface-elevated'];
  it('every text colour on every surface', () => {
    for (const fg of ['--text-primary', '--text-secondary', '--text-tertiary', '--alert']) for (const bg of SURFACES) expect(ratio(T[fg]!, T[bg]!), `${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
  });
  // [P94 · owner, 30 Nov] The tinted status surfaces and the red and brown fills are gone with their colours ("Replace
  // the dark green and brown status colours with ink or muted text"): a badge or a banner is ink or muted text on the
  // plain grey, and the one filled tick (a guess to confirm) is white on ink-soft.
  it('state text on the plain grey (badges, banners): ink, ink-soft, and alert', () => {
    for (const fg of ['--ink', '--ink-soft', '--alert']) expect(ratio(T[fg]!, T['--surface-sunk']!), fg).toBeGreaterThanOrEqual(4.5);
  });
  it('text on a fill: white on ink (buttons, chips, the toast) and on ink-soft (the tick); ink on the marker', () => {
    for (const bg of ['--brass', '--brass-strong', '--ink-soft']) expect(ratio(T['--brass-ink']!, T[bg]!), `white on ${bg}`).toBeGreaterThanOrEqual(4.5);
    expect(ratio(T['--on-ink-soft']!, T['--ink']!)).toBeGreaterThanOrEqual(4.5);
    expect(ratio(T['--on-highlight']!, T['--highlight']!)).toBeGreaterThanOrEqual(4.5);
    expect(ratio(T['--highlight-text']!, T['--hairline']!), 'a search match').toBeGreaterThanOrEqual(4.5);
  });
  it('a form field\'s edge clears 3:1 on every surface', () => {
    for (const bg of SURFACES) expect(ratio(T['--hairline-control']!, T[bg]!), bg).toBeGreaterThanOrEqual(3);
  });
  it('NEGATIVE: text is never dimmed with opacity (see-through text loses its ratio); only a disabled or pressed control fades', () => {
    for (const f of APP_CSS) for (const m of strip(read(f)).matchAll(/([^{}@]+)\{([^}]*)\}/g)) {
      const o = /(?:^|[;\s])opacity:\s*(0?\.\d+)/.exec(m[2]!);
      if (o) expect(m[1]!.trim(), `${f}: opacity ${o[1]}`).toMatch(/:disabled|:active/);
    }
    for (const f of walk(SRC, /\.tsx$/)) expect(strip(read(f)), `${f}: an inline style dims with opacity`).not.toMatch(/opacity:\s*0?\.\d/);
    expect(strip(read('apps/web/src/styles/theme.css'))).toMatch(/\.tov-bubble--context, \.tov-bubble--context \.tov-bubble__name \{ color: var\(--text-secondary\); \}/);
  });
  it('every colour token is a plain six-digit hex, so the ratios above are the real ones (no see-through tints)', () => {
    for (const [k, v] of Object.entries(T)) if (/^--(surface|text|brass|hairline|ground|line|ink|muted|on-|highlight|alert)/.test(k)) expect(v, k).toMatch(/^#[0-9A-F]{6}$/);
  });
});

describe('[P94, P95] one status colour: alert, for what is wrong or cannot be undone', () => {
  // (owner, 30 Nov) "Add one status colour ...: 'alert', a deep red that passes 4.5:1 on white, used only for overdue
  // items and failed payments. Replace the dark green and brown status colours with ink or muted text. Update the brand
  // guard to allow 'alert' only on those two uses."
  const ALERT = brand.color.tokens.find((t) => t.name === 'alert')?.value.light ?? '';
  const spread = (hex: string): number => { const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)); return Math.max(...c) - Math.min(...c); };
  const blocks = (f: string): { sel: string; body: string }[] => [...strip(read(f)).matchAll(/([^{}@]+)\{([^}]*)\}/g)].map((m) => ({ sel: m[1]!.trim(), body: m[2]! }));

  it('alert is in the brand file, the brand guide and the tokens: a deep red, at least 4.5:1 on white and on every surface', () => {
    expect(ALERT).toMatch(/^#[0-9A-F]{6}$/);
    expect(T['--alert']).toBe(ALERT);
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(ALERT.slice(i, i + 2), 16)) as [number, number, number];
    expect(r > 150 && g < 80 && b < 80, 'a red').toBe(true);
    expect(lum(ALERT), 'deep').toBeLessThan(0.15);
    for (const bg of ['#FFFFFF', T['--ground']!, T['--surface']!, T['--surface-sunk']!]) expect(ratio(ALERT, bg), bg).toBeGreaterThanOrEqual(4.5);
    // [P95 · owner] alert widened: "Alert now means 'something is wrong or cannot be undone'". Pin moved from "used only
    // for overdue items and failed payments".
    // (owner, Prompt 91, 30 Nov: Delete on a single promise or meeting is alert too.) Pin moved to the new line.
    // (owner, Prompt 94 follow-up, 12 Dec: "Delete and disconnect-and-delete controls use alert red.") Pin moved: the
    // line now also names the delete and disconnect-and-delete controls of Connect WhatsApp, in the same white-button style.
    expect(read('plan/brand.md')).toMatch(/`alert` is a deep red \(6\.5:1 on white\) that means "something is wrong or cannot be undone": overdue items, failed payments, error messages on any screen, "Delete my account" and its confirm button, Delete on a single promise or meeting, and the delete and disconnect-and-delete controls of Connect WhatsApp \(alert text and border on a white button, never a red fill\), a used-up messages bar and its label, and a negative margin in the admin cost report\./);
    expect(read('plan/brand.md')).toMatch(/Every other state \(silent days, a recording, done, cold, won, to confirm\) is `ink` or `muted` text/);
  });
  it('the dark green and the brown are gone: every colour token is neutral, but the marker and alert', () => {
    const coloured = Object.entries(T).filter(([, v]) => /^#[0-9A-F]{6}$/i.test(v) && spread(v) > 8).map(([k]) => k);
    expect(coloured.sort()).toEqual(['--alert', '--highlight']);
    expect(Object.keys(T).filter((k) => /claret|amber|green|danger|warning|success/.test(k))).toEqual([]);
  });
  it('NEGATIVE: no app file names an old status colour, or writes a colour of its own', () => {
    for (const f of [...ALL, 'apps/web/src/marketing/site.css']) {
      const src = strip(read(f));
      expect(src.match(/var\(--(claret|amber|green)[\w-]*/)?.[0] ?? null, f).toBeNull();
      expect(src.match(/#9E3B33|#3F6B4C|#7A5318|#C99B96|#F8EFEE|#A9BBAF|#EFF4F0/i)?.[0] ?? null, f).toBeNull();
    }
  });
  it('the other states are ink or muted text on a neutral surface, never alert', () => {
    const S = vars(systemCss);
    expect([S['--color-danger'], S['--color-warning'], S['--color-success']]).toEqual(['var(--ink)', 'var(--ink-soft)', 'var(--ink)']);
    for (const k of ['danger', 'warning', 'success']) expect([S[`--color-${k}-soft`], S[`--color-${k}-line`]], k).toEqual(['var(--surface-sunk)', 'var(--line-strong)']);
    expect(S['--color-alert']).toBe('var(--alert)');
    expect(Object.entries(S).filter(([, v]) => /--alert\b|--color-alert/.test(v)).map(([k]) => k)).toEqual(['--color-alert']);
  });
  // [P95 · owner] "Alert ... is allowed on: overdue items and failed payments (as today); error messages on any screen,
  // including sign-in, forms, imports and admin; 'Delete my account' and its confirm button (alert text and border on a
  // white button, not a red fill); a used-up messages bar and its label; a negative margin in the admin cost report.
  // Everything else you listed stays ink or muted." The two tests below replace the P94 pair (three selectors, two uses).
  it('alert reaches a page through these selectors only; a fill only on the used-up bar, a border only on the delete button', () => {
    const users: string[] = [];
    for (const f of APP_CSS) for (const b of blocks(f)) if (/var\(--(color-)?alert\)/.test(b.body) && b.sel !== ':root') users.push(`${f.split('/').pop()} ${b.sel}`);
    expect(users.sort()).toEqual([
      'auth.css .auth__alert', 'auth.css .auth__error',
      'components.css .ui-alert', 'components.css .ui-badge--alert', 'components.css .ui-badge--danger', 'components.css .ui-banner--danger',
      'components.css .ui-btn--delete, button.ui-btn--delete', 'components.css .ui-danger', 'components.css .ui-meter-used',
      'components.css button.ui-btn--delete:hover:not(:disabled)',
      'theme.css .tov-overdue',
    ]);
    for (const f of APP_CSS) for (const b of blocks(f)) for (const d of b.body.split(';')) {
      if (!/var\(--(color-)?alert\)/.test(d) || b.sel === ':root') continue;
      const prop = /^\s*([\w-]+):/.exec(d)?.[1];
      if (b.sel === '.ui-meter-used') expect(prop, b.sel).toBe('background');
      else if (/ui-btn--delete/.test(b.sel)) expect(['color', 'border', 'border-color'], `${b.sel} ${prop}`).toContain(prop);
      else expect(prop, `${b.sel}: alert is text`).toBe('color');
    }
    // the delete button is white: alert text and border, never a red fill
    const del = blocks('apps/web/src/styles/components.css').find((b) => /ui-btn--delete/.test(b.sel))!.body;
    expect(del).toMatch(/background: var\(--color-raised\); border: 1px solid var\(--color-alert\); color: var\(--color-alert\)/);
  });
  it('NEGATIVE: no inline alert; each class only where it belongs; silent days, the recording, done, cold, won and to confirm stay ink or muted', () => {
    const where: Record<string, string[]> = { delete: [], meter: [], overdue: [], payment: [] };
    const ALERT_CLASS = /ui-danger|ui-alert\b|ui-btn--delete|ui-meter-used|tov-overdue|tone[=:]\s*\{?["'](alert|danger)["']/;
    for (const f of APP_CODE) {
      const src = strip(read(f));
      const short = f.replace('apps/web/src/', '');
      expect(src, f).not.toMatch(/--(color-)?alert\b/);
      for (const line of src.split('\n')) {
        if (/ui-badge--alert/.test(line) && !f.endsWith('ui/Badge.tsx')) throw new Error(`${f}: writes the badge class itself`);
        if (/tone[=:]\s*\{?["']alert["']/.test(line)) { expect(line, `${f}: an alert badge says Overdue`).toMatch(/Overdue/); where.overdue!.push(short); }
        if (/tov-overdue/.test(line)) { expect(line, `${f}: tov-overdue is for an overdue item`).toMatch(/\.overdue \? 'tov-overdue'/); where.overdue!.push(short); }
        if (/\bui-alert\b/.test(line)) { expect(line, `${f}: ui-alert is for a failed payment`).toMatch(/payment failed/i); where.payment!.push(short); }
        if (/ui-btn--delete/.test(line)) { expect(line, `${f}: the delete button deletes an account, a promise, a meeting, or what came through the WhatsApp connection`).toMatch(/Delete my account|doDelete\(\)|onDelete|remove\(m\.id\)|stop\(c, false\)|disconnect\(false\)/); where.delete!.push(short); }
        if (/ui-meter-used/.test(line)) { expect(line, `${f}: only a used-up bar`).toMatch(/s\.exhausted/); where.meter!.push(short); }
        // what stays ink or muted, by what the line says
        if (ALERT_CLASS.test(line)) expect(line, `${f}: stays ink or muted`).not.toMatch(/silent |rec-elapsed|Stop &amp; save|>Done<|To confirm|to confirm|lead-|Cold|Won\b/);
        // a danger badge or an error class sits on something that failed
        if (/ui-danger/.test(line)) expect(line, `${f}: ui-danger is an error, a used-up allowance or a negative margin`).toMatch(/role="alert"|error|Error|failed|status|exhausted|marginAed < 0/);
      }
    }
    expect(where).toEqual({
      // "Delete my account" and its confirm; and (owner, Prompt 91, 30 Nov: Delete on a single promise or meeting is
      // alert too) the button that deletes one meeting and the Delete in a promise's sheet. Pin moved.
      // (owner, Prompt 94 follow-up, 12 Dec: "Delete and disconnect-and-delete controls use alert red.") Pin moved: the
      // two Connect WhatsApp controls that delete ("Delete what Tovira holds", "Disconnect and delete") join the list.
      delete: ['account/AccountControls.tsx', 'account/AccountControls.tsx', 'meetings/Meetings.tsx', 'promises/PromisesTracker.tsx', 'whatsapp-connect/ConnectWhatsApp.tsx', 'whatsapp-connect/WhatsAppConnectSetting.tsx'],
      meter: ['usage/UsageMeter.tsx'],
      overdue: ['clients/page/Sections.tsx', 'find/Find.tsx', 'hero/HeroInsights.tsx', 'promises/PromisesTracker.tsx'],
      payment: ['billing/Billing.tsx'],
    });
    // files that hold only states that stay ink or muted reach no alert class at all
    for (const f of ['clients/page/RecordingTimer.tsx', 'monday/MondayDigest.tsx', 'bookscan/BookScan.tsx', 'proactive/Alerts.tsx', 'clients/LeadStatus.tsx', 'confirm/ConfirmChit.tsx']) expect(strip(read(`apps/web/src/${f}`)), f).not.toMatch(ALERT_CLASS);
    expect(read('apps/web/src/ui/Badge.tsx')).toContain("tone?: 'alert' | 'danger' | 'warning' | 'success' | 'accent'");
  });
  it('the guard catches a stray use', () => {
    expect("style={{ color: 'var(--alert)' }}").toMatch(/--(color-)?alert\b/);
    expect('<Badge tone="alert">Failed</Badge>').not.toMatch(/Overdue/);
    expect(spread('#3F6B4C')).toBeGreaterThan(8);
    expect(spread('#7A5318')).toBeGreaterThan(8);
    expect(spread('#5A5A5F')).toBeLessThanOrEqual(8);
  });
});

describe('[P93] touch targets are at least 44px tall', () => {
  const css = `${strip(read('packages/brand/primitives.css'))}\n${strip(read('apps/web/src/styles/components.css'))}\n${strip(read('apps/web/src/styles/theme.css'))}`;
  /** Every declaration block whose selector list names `sel` exactly, joined. */
  const rule = (sel: string): string => {
    const found = [...css.matchAll(/([^{}@]+)\{([^}]*)\}/g)].filter((m) => m[1]!.split(',').map((x) => x.trim()).includes(sel)).map((m) => m[2]!);
    expect(found.length, `no rule for ${sel}`).toBeGreaterThan(0);
    return found.join('\n');
  };
  it('--touch is 44px, and a plain button or field is at least that', () => {
    expect(vars(systemCss)['--touch']).toBe('44px');
    expect(rule('button')).toMatch(/min-height: 44px/);
    expect(rule('input')).toMatch(/min-height: 44px/);
    expect(rule('select')).toMatch(/min-height: 44px/);
  });
  it.each(['.ui-btn', '.ui-btn--sm', '.ui-chip', '.ui-tab', '.ui-input', '.ui-row__main', '.ui-menu__item', '.ui-sheet__option', '.ui-native-select', '.tov-acc__btn', '.tov-sidebar__item', '.lead-chip'])('%s is --touch tall', (sel) => {
    expect(rule(sel)).toMatch(/min-height: var\(--touch\)/);
  });
  it.each([['.ui-iconbtn', /min-width: var\(--touch\); min-height: var\(--touch\)/], ['.tov-tab', /min-height: 56px/], ['.tov-sheet__item', /min-height: 44px/], ['.tov-filebtn', /min-height: 44px/], ['.lead-sheet__option', /min-height: 44px/], ['.tov-rowmenu', /min-height: 44px; min-width: 44px/]] as const)('%s', (sel, re) => {
    expect(rule(sel)).toMatch(re);
  });
  it('a control drawn smaller keeps its look and gets a 44px-tall tap area', () => {
    const hit = /([^{}]+)\{\s*content: ''; position: absolute; left: 0; right: 0; top: 50%; height: var\(--touch\); transform: translateY\(-50%\);\s*\}/.exec(css);
    expect(hit).not.toBeNull();
    const sels = hit![1]!.split(',').map((s) => s.trim());
    for (const s of ['.lead-pill::after', '.tov-link::after', '.tov-chip-link::after', '.clients-search__clear::after', '.tov-bubble__readmore::after', '.tov-chit-action::after', 'summary::after']) expect(sels, s).toContain(s);
  });
  it('NEGATIVE: no component sets a control shorter than 44px in an inline style', () => {
    const offenders: string[] = [];
    for (const f of walk(SRC, /\.tsx$/)) for (const m of strip(read(f)).matchAll(/minHeight:\s*(\d+)\b/g)) if (Number(m[1]) < 44 && Number(m[1]) > 0) offenders.push(`${f} minHeight: ${m[1]}`);
    expect(offenders).toEqual([]);
  });
});
