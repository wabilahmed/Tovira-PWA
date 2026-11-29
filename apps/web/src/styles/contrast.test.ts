import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// [TOKENS §2] Body text meets AA; every accent and status
// pairing is verified. We parse the SHARED tokens file (the single source of
// truth imported by both apps/web and apps/site) so the test can never drift
// from the shipped tokens — and so it covers the marketing site's palette too.
const css = readFileSync(fileURLToPath(new URL('../../../../packages/brand/tokens.css', import.meta.url)), 'utf8');

function block(selector: string): Record<string, string> {
  // Grab the first `{ ... }` after the selector and pull `--name: #hex;` pairs.
  const start = css.indexOf(selector);
  if (start === -1) throw new Error(`selector not found: ${selector}`);
  const open = css.indexOf('{', start);
  const close = css.indexOf('}', open);
  const body = css.slice(open + 1, close);
  const out: Record<string, string> = {};
  for (const m of body.matchAll(/(--[\w-]+):\s*(#[0-9a-fA-F]{6});/g)) out[m[1]!] = m[2]!;
  return out;
}

function srgbToLin(c: number): number {
  const s = c / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}
function luminance(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  return 0.2126 * srgbToLin(r) + 0.7152 * srgbToLin(g) + 0.0722 * srgbToLin(b);
}
function contrast(a: string, b: string): number {
  const la = luminance(a), lb = luminance(b);
  const [hi, lo] = la > lb ? [la, lb] : [lb, la];
  return (hi + 0.05) / (lo + 0.05);
}

// [P93 · owner, Prompt 90] "Marker light is the only theme. Remove ... the old dark and light palettes." This file
// held Ledger (light) and Vault (dark) to the same floors; both are gone, so the same floors now hold for the one
// palette that is left, the file's single `:root` block. No floor is lowered.
const marker = block(':root {');

describe.each([
  ['Marker (the only theme)', marker],
])('%s token contrast', (_name, t) => {
  // Body text: AA is the floor, AAA (7.0) is the target for the PRIMARY reading
  // colour — both themes must actually hit it.
  it('primary body text clears AAA (7.0) on base, raised and elevated surfaces', () => {
    for (const surface of ['--surface-base', '--surface-raised', '--surface-elevated']) {
      expect(contrast(t['--text-primary']!, t[surface]!)).toBeGreaterThanOrEqual(7.0);
    }
  });

  it('secondary text clears AA (4.5) on base, raised and elevated surfaces', () => {
    for (const surface of ['--surface-base', '--surface-raised', '--surface-elevated']) {
      expect(contrast(t['--text-secondary']!, t[surface]!)).toBeGreaterThanOrEqual(4.5);
    }
  });

  // [P94 · owner, 30 Nov] "Add one status colour ...: 'alert' ... Replace the dark green and brown status colours with
  // ink or muted text." --claret, --amber and --green are gone, so these two tests now hold the accent and the one
  // status colour to the same floors: the pins moved from three removed hues to alert. (Alert is text, so it is held
  // to 4.5, above the 3.0 a component edge needs.)
  it('the accent clears the UI-component floor (3.0) and alert the text floor (4.5) on every surface', () => {
    for (const surface of ['--surface-base', '--surface-raised', '--surface-elevated']) {
      expect(contrast(t['--brass']!, t[surface]!), `--brass on ${surface}`).toBeGreaterThanOrEqual(3.0);
      expect(contrast(t['--alert']!, t[surface]!), `--alert on ${surface}`).toBeGreaterThanOrEqual(4.5);
    }
    for (const gone of ['--claret', '--amber', '--green']) expect(t[gone], gone).toBeUndefined();
  });

  // The accent (ink) can never be mistaken for alert (overdue, a failed payment).
  it('accent and alert are visibly distinct colours', () => {
    expect(contrast(t['--brass']!, t['--alert']!)).not.toBe(1);
    expect(t['--brass']).not.toBe(t['--alert']);
    expect(contrast(t['--brass']!, t['--alert']!)).toBeGreaterThanOrEqual(2);
  });

  // A brass FILL carries brass-ink text (buttons) — that pairing must be legible.
  it('brass-ink on a brass fill clears AA (4.5)', () => {
    expect(contrast(t['--brass-ink']!, t['--brass']!)).toBeGreaterThanOrEqual(4.5);
  });
});
