/**
 * [P98 · owner, Prompt 93, 7 Dec] The /install page: "Put Tovira on your home screen". A real static page with its own
 * title, description, canonical and share tags, written to apps/web/install/index.html by scripts/gen-install-page.ts
 * (install.test.ts fails if the written page drifts from this). Three tabs, iPhone, Android and Computer, each a
 * numbered list of steps with one picture per step (install-steps.ts). As served, all three lists are on the page, one
 * under the other, each under its own name, so the page reads in full without JavaScript; install-main.ts then turns
 * the names into tabs and opens the one that matches the visitor's device.
 */
import { CHROME_CSS, footerHtml, headerHtml } from './marker.js';
import { GUIDES, STEPS_CSS, stepsHtml } from './install-steps.js';

export const INSTALL_ROUTE = '/install';
export const INSTALL_FILE = 'install/index.html';
export const INSTALL_H1 = 'Put Tovira on your home screen';
export const INSTALL_SUB = 'No app store. A few taps, and it opens like any other app.';
export const INSTALL_TITLE = 'Put Tovira on your home screen | Tovira';
export const WHY_HEADING = 'Why add it';
export const WHY_LINES = [
  'Opens in one tap.',
  'Full screen, with no browser bars.',
  'On iPhone, notifications only work once Tovira is on your home screen.',
] as const;
export const HELP_LINE = "Can't find the option? Make sure you opened tovira.io in Safari on iPhone, or Chrome on Android.";
export { INSTALLED_LINE, INSTALL_BUTTON } from './install-device.js';
const ORIGIN = 'https://tovira.io';

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const PAGE_CSS = `
:root{--ground:#FAFAFA;--ink:#0A0A0A;--soft:#5A5A5F;--muted:#6B6B70;--line:#E6E6E6;--hl:#FFE45C;--head-w:500;color-scheme:light}
*{box-sizing:border-box}
html,body{margin:0;background:var(--ground);color:var(--ink);font-family:Geist,'Geist Fallback',system-ui,sans-serif}
body{overflow-x:clip}
a{color:inherit}
${CHROME_CSS.trim()}
.in-main{max-width:1120px;margin:0 auto;padding:104px 20px 56px;display:flex;flex-direction:column;gap:36px}
.in-head{display:flex;flex-direction:column;gap:14px;max-width:680px}
.in-h1{margin:0;font-weight:var(--head-w);font-size:clamp(32px,5vw,52px);line-height:1.06;letter-spacing:-.04em;text-wrap:balance}
.in-sub{margin:0;font-size:clamp(17px,1.8vw,20px);line-height:1.5;color:var(--soft)}
.in-tabs{display:none}
.in-panels{display:flex;flex-direction:column;gap:36px}
.in-panel{display:flex;flex-direction:column;gap:16px}
.in-name{margin:0;font-weight:var(--head-w);font-size:26px;line-height:1.2;letter-spacing:-.03em}
.tabs-on .in-tabs{display:flex;gap:4px;padding:4px;border-radius:999px;background:#F2F2F2;align-self:flex-start;max-width:100%}
.tabs-on .in-tabs button{min-height:44px;padding:0 18px;border:0;border-radius:999px;background:none;color:var(--soft);font:inherit;font-size:15px;font-weight:600;cursor:pointer}
.tabs-on .in-tabs button[aria-selected="true"]{background:#FFFFFF;color:var(--ink);box-shadow:0 1px 2px rgba(10,10,10,.12)}
.in-tabs button:focus-visible,.in-go:focus-visible{outline:2px solid var(--ink);outline-offset:3px}
.tabs-on .in-name{display:none}
.tabs-on .in-panel[hidden]{display:none}
.in-go{align-self:flex-start;border:0;cursor:pointer;font-family:inherit}
.in-h2{margin:0;font-weight:var(--head-w);font-size:clamp(26px,3.4vw,38px);line-height:1.06;letter-spacing:-.035em}
.in-why{display:flex;flex-direction:column;gap:14px}
.in-why ul{margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:6px;font-size:clamp(17px,1.6vw,20px);line-height:1.45;color:var(--soft)}
.in-help,.in-done{margin:0;font-size:16px;line-height:1.5;color:var(--soft);max-width:680px}
.in-done{font-size:clamp(20px,2.4vw,26px);color:var(--ink)}
${STEPS_CSS.trim()}
`;

const head = (): string => {
  const url = ORIGIN + INSTALL_ROUTE;
  const img = `${ORIGIN}/og.png`;
  const alt = 'Tovira: Walk into every meeting knowing what matters to them, with &quot;what matters&quot; marked in yellow.';
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <link rel="icon" type="image/png" sizes="32x32" href="/favicon-32.png" />
    <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
    <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
    <meta name="theme-color" content="#FAFAFA" />
    <meta name="color-scheme" content="light" />
    <title>${esc(INSTALL_TITLE)}</title>
    <meta name="description" content="${esc(INSTALL_SUB)}" />
    <link rel="canonical" href="${url}" />
    <meta property="og:type" content="website" />
    <meta property="og:title" content="${esc(INSTALL_H1)}" />
    <meta property="og:description" content="${esc(INSTALL_SUB)}" />
    <meta property="og:url" content="${url}" />
    <meta property="og:image" content="${img}" />
    <meta property="og:image:width" content="1200" />
    <meta property="og:image:height" content="630" />
    <meta property="og:image:type" content="image/png" />
    <meta property="og:image:alt" content="${alt}" />
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:title" content="${esc(INSTALL_H1)}" />
    <meta name="twitter:description" content="${esc(INSTALL_SUB)}" />
    <meta name="twitter:image" content="${img}" />
    <meta name="twitter:image:alt" content="${alt}" />
    <link rel="preload" href="/src/marketing/fonts/geist-latin-wght-normal.woff2" as="font" type="font/woff2" crossorigin />
    <link rel="stylesheet" href="/src/styles/geist.css" />
    <!-- [P98 · owner, Prompt 93] Written by scripts/gen-install-page.ts from src/marketing/install-page.ts. Do not edit by hand. -->
    <style>${PAGE_CSS}</style>
    <script type="module" src="/src/marketing/install-main.ts"></script>
  </head>`;
};

/** The whole page. */
export function installPageHtml(): string {
  const tabs = GUIDES.map((g) => `<button type="button" role="tab" id="tab-${g.device}" aria-controls="panel-${g.device}" aria-selected="false" data-tab="${g.device}">${g.label}</button>`).join('');
  const panels = GUIDES.map((g) => `<div class="in-panel" role="tabpanel" id="panel-${g.device}" aria-labelledby="name-${g.device}" data-panel="${g.device}">\n<h2 class="in-name" id="name-${g.device}">${g.label}</h2>\n${stepsHtml(g.device)}\n</div>`).join('\n');
  return `${head()}
  <body>
${headerHtml({ logoHref: '/', links: [{ href: '/game', label: 'The game' }, { href: '/#privacy', label: 'Privacy' }, { href: '/#pricing', label: 'Pricing' }] })}
<main class="in-main">
<section class="in-head" aria-labelledby="install-h">
<h1 class="in-h1" id="install-h">${esc(INSTALL_H1)}</h1>
<p class="in-sub">${esc(INSTALL_SUB)}</p>
</section>
<section class="in-panels" data-guide aria-label="The steps">
<div class="in-tabs" role="tablist" aria-label="Your device">${tabs}</div>
${panels}
</section>
<section class="in-why" aria-labelledby="why-h">
<h2 class="in-h2" id="why-h">${WHY_HEADING}</h2>
<ul>${WHY_LINES.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>
</section>
<p class="in-help" data-help>${esc(HELP_LINE)}</p>
</main>
${footerHtml()}
  </body>
</html>
`;
}
