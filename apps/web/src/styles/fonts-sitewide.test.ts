import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * [P71-F · owner] "Make sure the font on the new landing page and all other pages is the same. Landing page font is the
 * one we use." Then that was Fraunces, Inter and JetBrains Mono.
 * [P89 · owner, Prompt 86] The landing and every public page moved to the Marker brand's one typeface, Geist.
 * [P93 · owner, Prompt 90] "Apply plan/brand-tokens.json to every signed-in screen ... the Geist font." The signed-in
 * app and the admin console follow, so the rule holds again with the landing's font of today: one typeface, Geist, on
 * every page. Each assertion that pinned Fraunces, Inter or JetBrains Mono now pins Geist; IBM Plex Sans Arabic stays
 * only for Arabic text (Geist has no Arabic letters), as before.
 */
const read = (rel: string): string => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');
const tokens = read('../../../../packages/brand/tokens.css');
const token = (name: string): string => new RegExp(`--${name}:\\s*([^;]+);`).exec(tokens)![1]!;

describe('[P71-F → P93] one font on every page: Geist', () => {
  it('the shared tokens lead with Geist for headings, body and labels', () => {
    expect(token('font-sans')).toMatch(/^Geist, 'Geist Fallback'/);
    expect(token('font-mono')).toMatch(/^Geist, 'Geist Fallback'/);
    expect(token('font-display')).toMatch(/^Geist, 'Geist Fallback'/);
    expect(token('font-arabic')).toMatch(/^'IBM Plex Sans Arabic'/);
    expect(tokens).not.toMatch(/'IBM Plex Sans',|'IBM Plex Mono'|Fraunces|'Inter'|JetBrains/);
  });
  it('the app loads Geist (the landing\'s own file), and no longer Fraunces, Inter or JetBrains Mono', () => {
    expect(read('./geist.css')).toMatch(/font-family: Geist;[^}]*geist-latin-wght-normal\.woff2/);
    const main = read('../main.tsx');
    expect(main).toMatch(/import '\.\/styles\/geist\.css'/);
    expect(main).not.toMatch(/site-fonts|fraunces|ibm-plex-sans\/|ibm-plex-mono\//);
    expect(main).toMatch(/ibm-plex-sans-arabic\/arabic-400\.css/);
  });
  it('Privacy and Terms load the same file', () => {
    expect(read('../marketing/site.css')).toContain("@import '../styles/geist.css';");
  });
});
