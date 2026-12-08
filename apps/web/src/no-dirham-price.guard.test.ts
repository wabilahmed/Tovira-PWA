// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs';
import { join, relative, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * [P92 · owner, Prompt 89, 28 Nov] "The copy guard fails the build if 'AED', '299' as a price, or '2,990' appears on any
 * public page or in any app copy or email. After this prompt no screen shows dirhams." "Currency may appear only in the
 * pricing section, the purchase screens and checkout. Usage is always described in messages."
 *
 * Three scans: the public pages (text, meta, titles, structured data), the app's own strings, and the server's emails
 * and rep-facing copy. Every exception is listed below with its reason; a new occurrence anywhere else fails.
 *
 * Not Tovira's prices, so not this guard's business (and reported to the owner as an open decision, BLOCKERS [P92]):
 * the rep's OWN money. A deal value in the Ledger and a client's budget on a card are still written with "AED".
 */
const WEB_SRC = dirname(fileURLToPath(import.meta.url));
const WEB = join(WEB_SRC, '..');
const API = join(WEB, '..', 'api', 'src');

/** A dirham price, or either of the old prices: "AED", "dirham(s)", "fils", "299" as a number on its own, "2,990". */
const DIRHAM = /\bAED\b|\bdirhams?\b|\bfils\b|(?<![\d.,])299(?![\d]|[.,]\d)|2,990|\b2990\b/i;
/** Any currency at all: for the places that must speak in messages only. */
const MONEY = /\bAED\b|\bUSD\b|\bdirhams?\b|\bdollars?\b|\bfils\b|\bcents?\b|\$\s?\d|\$\$\{/i;

const walk = (d: string, keep: (name: string, path: string) => boolean, out: string[] = []): string[] => {
  for (const n of readdirSync(d)) {
    const p = join(d, n);
    if (statSync(p).isDirectory()) { if (!['node_modules', 'dist', 'dev-dist', '.vite'].includes(n)) walk(p, keep, out); }
    else if (keep(n, p)) out.push(p);
  }
  return out;
};
/** What a person or a crawler reads in an HTML page: the body text, every meta content, the title, any JSON-LD. */
function pageText(html: string): string {
  const d = new DOMParser().parseFromString(html, 'text/html');
  const ld = [...d.querySelectorAll('script[type="application/ld+json"]')].map((s) => s.textContent ?? '').join('\n');
  d.querySelectorAll('script, style').forEach((n) => n.remove());
  const metas = [...d.querySelectorAll('meta[content]')].map((m) => m.getAttribute('content') ?? '').join('\n');
  const attrs = [...d.querySelectorAll('[alt], [aria-label], [title]')].map((e) => `${e.getAttribute('alt') ?? ''} ${e.getAttribute('aria-label') ?? ''} ${e.getAttribute('title') ?? ''}`).join('\n');
  return `${d.title}\n${metas}\n${ld}\n${attrs}\n${d.body?.textContent ?? ''}`.replace(/\s+/g, ' ');
}
/** The text a person could see in a source file: string and template literals and JSX text; comments and imports removed. */
function visibleText(src: string): string[] {
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1').replace(/^import .*$/gm, '');
  const out: string[] = [];
  for (const m of code.matchAll(/'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"|`((?:[^`\\]|\\.)*)`/g)) out.push(m[1] ?? m[2] ?? m[3] ?? '');
  for (const m of code.matchAll(/>([^<>{}]+)</g)) out.push(m[1]!);
  return out;
}
const hits = (files: string[], root: string, re: RegExp, allowed: Record<string, string>): string[] =>
  files.flatMap((f) => {
    const rel = relative(root, f);
    if (allowed[rel]) return [];
    // a regex back-reference (", $1, ") or a route path is code, not copy
    return visibleText(readFileSync(f, 'utf8')).filter((t) => re.test(t) && !/^[\s,.;:]*\$\d[\s,.;:]*$/.test(t) && !/^\/[\w/-]+$/.test(t.trim())).map((t) => `${rel}: "${t.slice(0, 100)}"`);
  });

// ---- 1. the public pages --------------------------------------------------------------------------------------------
/** [P99 · owner, Prompt 92, 8 Dec] Pin moved: the Terms were held here with the old dirham price in three clauses (6.1,
 *  6.3 and 11.4) until the owner decided the new wording. He has: the corrected Terms are published in US dollars, so
 *  nothing is held any more and the legal pages are scanned like every other page. */
const LEGAL_HELD: string[] = [];
const publicPages = walk(WEB, (n, p) => n.endsWith('.html') && !p.includes(`${join(WEB, 'src')}`)).map((p) => relative(WEB, p)).sort();

describe('[P92] no dirham price on any public page', () => {
  it('the scan covers the landing, the app shell, the game pages and the legal pages', () => {
    for (const must of ['index.html', 'app.html', 'game/index.html', 'game/property/index.html', 'terms/index.html', 'privacy/index.html']) expect(publicPages, must).toContain(must);
  });
  it('NEGATIVE: no page (text, meta, title, structured data) says AED, 299 or 2,990, the Terms and the Privacy Policy included', () => {
    const bad = publicPages.filter((p) => !LEGAL_HELD.includes(p)).flatMap((p) => {
      const m = pageText(readFileSync(join(WEB, p), 'utf8')).match(DIRHAM);
      return m ? [`${p}: "${m[0]}"`] : [];
    });
    expect(bad).toEqual([]);
  });
  it('the web manifest, robots and sitemap say nothing about money', () => {
    const files = ['src/pwa/manifest.ts', 'public/robots.txt', 'public/sitemap.xml'].filter((f) => existsSync(join(WEB, f)));
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) expect(readFileSync(join(WEB, f), 'utf8').match(MONEY)?.[0] ?? null, f).toBeNull();
  });
  it('the Terms state the price in US dollars and no dirham figure; Privacy states no price', () => {
    const terms = pageText(readFileSync(join(WEB, 'terms/index.html'), 'utf8'));
    expect(terms.match(/\bAED\b/g)).toBeNull();
    expect(terms.match(DIRHAM)?.[0] ?? null).toBeNull();
    expect(terms).toContain('USD 19.00 a month plus USD 0.30 for every 100 messages');
    expect(terms).toContain('charged in US dollars');
    expect(terms).toContain('or USD 19, whichever is greater');
    expect(pageText(readFileSync(join(WEB, 'privacy/index.html'), 'utf8')).match(DIRHAM)?.[0] ?? null).toBeNull();
  });
  it('currency appears on the landing only inside the pricing card, and nowhere on a game page', () => {
    const d = new DOMParser().parseFromString(readFileSync(join(WEB, 'index.html'), 'utf8'), 'text/html');
    const card = d.querySelector('[data-pricing]')!;
    // [P96 · owner, Prompt 91, 30 Nov] moved: the card's one price as served is "$49 a month" (this expected /\$69/)
    expect(card.textContent).toMatch(/\$49 a month/);
    expect(card.textContent!.match(/\$[\d,.]+/g)).toEqual(['$49']);
    card.remove();
    // [P96 · owner, Prompt 91, 30 Nov] moved: outside the card the one price allowed is "From $22 a month" (owner: "the only fixed price that may appear
    // outside the picker"); this allowed no money at all outside the card
    const outside = pageText(d.documentElement.outerHTML).split('From $22 a month').join(' ');
    expect(outside.match(MONEY)?.[0] ?? null).toBeNull();
    expect('Plans. From $22 a month.'.split('From $22 a month').join(' ').match(MONEY)).toBeNull();
    expect('Plans. From $19 a month.'.split('From $22 a month').join(' ').match(MONEY)?.[0]).toBe('$1');
    for (const p of publicPages.filter((x) => x.startsWith('game/'))) expect(pageText(readFileSync(join(WEB, p), 'utf8')).match(MONEY)?.[0] ?? null, p).toBeNull();
  });
});

// ---- 2. the app's own copy ------------------------------------------------------------------------------------------
/** The rep's own money, not a Tovira price (owner, P83: "their money, not Tovira usage"). Still in dirhams: an open
 *  decision for the owner (BLOCKERS [P92]). */
const OWN_MONEY: Record<string, string> = {
  'ledger/Ledger.tsx': "the rep's own deal values (sales won): their money, not a Tovira price",
  'ledger/ledgerClient.ts': "the deal-value field of the rep's own ledger",
  'confirm/cardCopy.ts': "a client's price or budget as the rep stated it",
};
/** The operator's own pages: what each account costs to run, in dirhams (owner, Prompt 89: "internal cost limits, not
 *  prices", left unchanged). No rep ever sees them. */
const OPERATOR: Record<string, string> = {
  'admin/CostsPanel.tsx': 'the operator cost and margin report: costs and the spending stops are in dirhams',
};
/** The only app files allowed to name a currency: the purchase screens and the checkout. */
const PURCHASE: Record<string, string> = {
  'billing/plans.ts': 'the plan prices: "$69 a month", "$690 a year"',
  'billing/Billing.tsx': 'the checkout disclosure: "Prices are in US dollars."',
  'usage/purchaseCopy.ts': 'the purchase screen\'s price formatting: "$14.00"',
};
const appFiles = walk(WEB_SRC, (n) => /\.(ts|tsx)$/.test(n) && !/\.test\.tsx?$/.test(n));

describe('[P92] no dirham price in the app', () => {
  it('NEGATIVE: no string in the app says AED, 299 or 2,990 (the rep\'s own money and the operator cost report excepted)', () => {
    // a colour (#299...), an id or a class is code, not copy
    const real = hits(appFiles, WEB_SRC, DIRHAM, { ...OWN_MONEY, ...OPERATOR }).filter((h) => !/#[0-9a-f]*299|[\w-]299[\w-]|299[\w-]*px/i.test(h));
    expect(real).toEqual([]);
  });
  it('NEGATIVE: a currency is named only on the purchase screens and at checkout', () => {
    const outside = appFiles.filter((f) => !relative(WEB_SRC, f).startsWith(`admin${'/'}`) && !relative(WEB_SRC, f).startsWith(`marketing${'/'}`));
    expect(hits(outside, WEB_SRC, /\bUSD\b|\bUS dollars?\b|\$\s?\d|\$\$\{/, { ...PURCHASE, ...OWN_MONEY })).toEqual([]);
  });
  it('every excepted file still exists (remove it from the list when it goes)', () => {
    for (const f of Object.keys({ ...OWN_MONEY, ...OPERATOR, ...PURCHASE })) expect(statSync(join(WEB_SRC, f)).isFile(), f).toBe(true);
  });
  it('the game and the landing data name no money at all', () => {
    for (const f of ['marketing/landing-data.ts']) expect(visibleText(readFileSync(join(WEB_SRC, f), 'utf8')).filter((t) => MONEY.test(t))).toEqual([]);
  });
});

// ---- 3. emails and the server's rep-facing copy -----------------------------------------------------------------------
const EMAIL_AND_COPY = [
  'services/email', 'services/leads/lead-invite-email.ts', 'services/leads/lead-invite-service.ts', 'adapters/email', 'adapters/push',
  'services/spend/messages-copy.ts', 'services/import/bulk-upsell.ts', 'services/whatsapp/copy.ts', 'services/import/bulk-batch-notifier.ts',
  'services/import/reading-estimate.ts', 'services/import/long-chat.ts', 'http/allowance-routes.ts', 'http/billing-routes.ts', 'http/notes-routes.ts',
  'http/bulk-import-routes.ts',
];
const serverFiles = EMAIL_AND_COPY.flatMap((f) => {
  const p = join(API, f);
  // a pg-* file is a database adapter (SQL with $1 placeholders), not copy
  return statSync(p).isDirectory() ? walk(p, (n) => /\.ts$/.test(n) && !/\.test\.ts$/.test(n) && !n.startsWith('pg-')) : [p];
});

describe('[P92] no price or currency in an email, a push or a reply', () => {
  it('the scan reaches the account emails, the invite email, the senders and the rep-facing routes', () => {
    const rel = serverFiles.map((f) => relative(API, f));
    for (const must of ['services/email/account-email-service.ts', 'services/leads/lead-invite-email.ts', 'http/billing-routes.ts']) expect(rel).toContain(must);
  });
  it('NEGATIVE: none says AED, 299 or 2,990, and none names a currency (emails speak in messages)', () => {
    const log = (h: string) => /: "\[[a-z0-9-]+\]/i.test(h); // a console line is a log, not copy
    expect(hits(serverFiles, API, DIRHAM, {}).filter((h) => !log(h))).toEqual([]);
    expect(hits(serverFiles, API, /\bUSD\b|\bUS dollars?\b|\$\s?\d|\$\$\{/, {}).filter((h) => !log(h))).toEqual([]);
  });
});

describe('[P92] the guard is not vacuous', () => {
  it('catches each banned form, and lets the new prices and ordinary numbers through', () => {
    for (const bad of ['AED 299', 'Only 299 a month', 'AED 2,990 a year', '2,990', 'charged in dirhams', '5,000 fils', 'aed 14']) expect(DIRHAM.test(bad), bad).toBe(true);
    for (const ok of ['$69 a month · or $690 a year', '10,000 messages a month', '1,299 messages', 'width: 1299px', '$14.00', '299,000 messages', '12.299', '0.299']) {
      expect(DIRHAM.test(ok), ok).toBe(false);
    }
    expect(visibleText(`const a = 'Your plan is AED 299';`).some((t) => DIRHAM.test(t))).toBe(true);
    expect(visibleText(`// AED 299 in a comment is fine\nconst b = 'You have 299 messages left.';`).some((t) => DIRHAM.test(t))).toBe(true); // "299" alone is caught: say it another way
    expect(pageText('<html><head><title>Tovira</title><meta name="description" content="From AED 299"></head><body>Hi</body></html>')).toMatch(DIRHAM);
    expect(pageText('<html><head><script type="application/ld+json">{"price":"299","priceCurrency":"AED"}</script></head><body>Hi</body></html>')).toMatch(DIRHAM);
  });
});
