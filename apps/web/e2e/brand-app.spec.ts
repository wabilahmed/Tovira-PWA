import { test, expect, type BrowserContext, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { stubApi } from './fixtures/app-api.js';
import { audit, type Audit } from './fixtures/brand-audit.js';

/**
 * [P93 · owner, Prompt 90] "Recolour the whole signed-in app to the Marker brand." The brand guard, in a real browser:
 * on every signed-in screen, at phone and desktop widths, whatever theme an older build saved and whatever the device
 * prefers, what is PAINTED is Marker. One theme (the white page, Geist); nothing in the old colours or fonts; the yellow
 * (#FFE45C) only on the Marker component and the logo bar; at most one dark (ink) card; text contrast at least 4.5:1;
 * touch targets at least 44px tall. The admin console is held to the same rules. (The source-level half of this guard
 * is src/styles/marker-app.guard.test.ts.)
 */
test.use({ serviceWorkers: 'block' });

const SCREENS = ['clients', 'today', 'week', 'find', 'promises', 'meetings', 'alerts', 'bookscan', 'ledger', 'inventory', 'getstarted', 'confirm', 'settings', 'subscription', 'account', 'connect'];
const APP_PATHS = [...SCREENS.map((v) => `/app?view=${v}`), '/app?client=c1'];
const GROUND = 'rgb(250, 250, 250)';

const saved = (context: BrowserContext, theme: string) => context.addInitScript((t) => {
  try { localStorage.setItem('tovira.theme', t as string); localStorage.setItem('tovira.signedIn', '1'); } catch { /* private mode */ }
}, theme);

async function settle(page: Page, path: string): Promise<void> {
  await page.goto(path);
  await page.waitForLoadState('networkidle');
  await page.evaluate(() => document.fonts.ready);
}

for (const [width, height] of [[390, 844], [1440, 900]] as const) {
  for (const theme of ['vault', 'ledger', 'system'] as const) {
    test(`${width}px, saved "${theme}", dark device: every app screen is Marker; the saved choice is gone`, async ({ page, context }) => {
      await page.setViewportSize({ width, height });
      await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
      await saved(context, theme);
      await stubApi(context);
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      for (const path of APP_PATHS) {
        await settle(page, path);
        expect(await page.evaluate(() => document.documentElement.getAttribute('data-theme')), path).toBe('marker');
        expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor), path).toBe(GROUND);
        expect(await page.evaluate(() => getComputedStyle(document.body).fontFamily), path).toMatch(/^Geist/);
        expect(await page.evaluate(() => [localStorage.getItem('tovira.theme'), localStorage.getItem('tovira.signedIn')]), `${path}: migrated`).toEqual([null, null]);
        expect(await page.locator('meta[name="theme-color"]').evaluateAll((ms) => ms.map((m) => m.getAttribute('content'))), path).toEqual(['#FAFAFA']);
      }
      expect(errors, 'migrating a saved preference raises no error').toEqual([]);
    });
  }

  test(`${width}px: every app screen passes the brand guard (colours, font, yellow, ink cards, contrast, touch targets)`, async ({ page, context }) => {
    await page.setViewportSize({ width, height });
    await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
    await stubApi(context);
    const bad: Record<keyof Audit, string[]> = { oldColours: [], fonts: [], yellow: [], status: [], bubbles: [], inkCards: [], contrast: [], small: [] };
    for (const path of APP_PATHS) {
      await settle(page, path);
      const a = await audit(page);
      for (const k of Object.keys(bad) as (keyof Audit)[]) {
        if (k === 'inkCards') { if (a.inkCards.length > 1) bad.inkCards.push(`${path}: ${a.inkCards.join(' | ')}`); continue; }
        for (const v of a[k]) bad[k].push(`${path}: ${v}`);
      }
    }
    // one assertion, so a failure lists every kind of problem at once: nothing painted in the old palettes; one
    // typeface, Geist; the yellow only on the Marker component and the logo bar; at most one dark (ink) card per screen;
    // text contrast at least 4.5:1; touch targets at least 44px tall. [P94] No more than two marks, never on the rep's
    // own; no colour but the marker and alert, and alert only on an overdue item or a failed payment
    expect(bad).toEqual({ oldColours: [], fonts: [], yellow: [], status: [], bubbles: [], inkCards: [], contrast: [], small: [] });
  });
}

test('the Settings screen has no theme switch and no Appearance section', async ({ page, context }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await stubApi(context);
  await settle(page, '/app?view=settings');
  await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();
  await expect(page.getByText('Appearance')).toHaveCount(0);
  await expect(page.getByRole('group', { name: 'Theme' })).toHaveCount(0);
  for (const label of ['Light', 'Dark', 'Auto']) await expect(page.getByRole('button', { name: label, exact: true })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Time zone' })).toBeVisible(); // its neighbours are untouched
});

test('the More menu, a sheet and the desktop sidebar pass the same guard', async ({ page, context }) => {
  await stubApi(context);
  await page.setViewportSize({ width: 390, height: 844 });
  await settle(page, '/app?view=clients');
  await page.locator('.tov-tabbar').getByText('More', { exact: true }).click();
  await expect(page.locator('.tov-sheet')).toBeVisible();
  const sheet = await audit(page);
  expect([sheet.oldColours, sheet.fonts, sheet.yellow, sheet.status, sheet.bubbles, sheet.contrast, sheet.small]).toEqual([[], [], [], [], [], [], []]);
  await page.setViewportSize({ width: 1440, height: 900 });
  await settle(page, '/app?view=today');
  await expect(page.locator('.tov-sidebar .tov-logo')).toHaveText('Tovira'); // the shared logo, not the old wordmark
  expect(await page.locator('.tov-sidebar .tov-logo__disc rect').first().getAttribute('fill')).toBe('#FFE45C');
});

// In production a CloudFront function serves app.html for /admin; the preview server has no such fallback.
test('the admin console: the same colours, font and components (sign-in screen)', async ({ page, context }) => {
  const appHtml = readFileSync(resolve('apps/web/dist/app.html'), 'utf8');
  await context.route((url) => /^\/admin(\/.*)?$/.test(url.pathname), (route) => route.request().resourceType() === 'document' ? route.fulfill({ status: 200, contentType: 'text/html', body: appHtml }) : route.continue());
  await context.route('**/api/**', (route) => route.fulfill({ status: new URL(route.request().url()).pathname.startsWith('/api/admin') ? 401 : 404, contentType: 'application/json', body: '{}' }));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: 'dark' });
  await settle(page, '/admin');
  expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe(GROUND);
  const a = await audit(page);
  expect([a.oldColours, a.fonts, a.yellow, a.status, a.contrast, a.small]).toEqual([[], [], [], [], [], []]);
  expect(a.inkCards.length).toBeLessThanOrEqual(1);
});

test('NEGATIVE: the guard catches each kind of break', async ({ page, context }) => {
  await stubApi(context);
  await page.setViewportSize({ width: 390, height: 844 });
  await settle(page, '/app?view=settings');
  expect(await audit(page)).toEqual({ oldColours: [], fonts: [], yellow: [], status: [], bubbles: [], inkCards: [], contrast: [], small: [] });
  await page.evaluate(() => {
    const add = (html: string): void => { const d = document.createElement('div'); d.innerHTML = html; document.querySelector('[data-testid="settings"]')!.append(d); };
    add('<p class="x-old" style="color:#d14821">old accent text</p>');
    add('<div class="x-oldbg" style="background:#171412;width:40px;height:20px"></div>');
    add('<p class="x-serif" style="font-family:Georgia,serif">a serif line</p>');
    add('<button type="button" class="x-yellowbtn" style="background:#FFE45C">a yellow button</button>');
    add('<span class="x-yellowtext" style="color:#FFE45C;background:#0A0A0A">yellow text</span>');
    add('<div class="x-ink1" style="background:#0A0A0A;width:300px;height:120px"></div><div class="x-ink2" style="background:#0A0A0A;width:300px;height:120px"></div>');
    add('<p class="x-faint" style="color:#9A9A9A;background:#FFFFFF">too faint to read</p>');
    add('<button type="button" class="x-small" style="min-height:0;height:30px">small</button>');
    add('<span class="tov-marker x-marked">a caught detail</span>'); // the Marker itself is allowed
    // [P94] the status colours: alert is allowed on an overdue item or a failed payment, as text, and nowhere else
    add('<span class="tov-overdue x-overdue">overdue since 3 Nov</span><span class="ui-badge ui-badge--alert x-badge">Overdue</span><p class="ui-alert x-pay">Your last payment failed.</p>');
    add('<p class="x-strayalert" style="color:#B3261E">silent 40 days, in alert</p>');
    // [P95] the widened uses pass: an error, the delete button (text and border on white), the used-up bar
    add('<p class="ui-danger x-error" role="alert">Could not save.</p><button type="button" class="ui-btn--delete x-delete">Delete my account</button><div style="width:200px;height:8px"><div class="ui-meter-used x-used" style="width:100%;height:100%"></div></div>');
    add('<button type="button" class="x-redborder" style="border:1px solid #B3261E">a stray alert border</button>');
    add('<div class="ui-alert"><button type="button" class="x-alertfill" style="background:#B3261E;color:#FFFFFF">a red button</button></div>');
    add('<p class="x-green" style="color:#3F6B4C">done, in green</p><p class="x-brown" style="color:#7A5318">unsure, in brown</p>');
    add('<div class="x-tint" style="background:#F8EFEE;border:1px solid #C99B96;width:40px;height:20px"></div>');
  });
  const a = await audit(page);
  expect(a.oldColours.join(' | ')).toMatch(/p\.x-old color/);
  expect(a.oldColours.join(' | ')).toMatch(/div\.x-oldbg backgroundColor/);
  expect(a.fonts.join(' | ')).toMatch(/p\.x-serif/);
  expect(a.yellow.sort()).toEqual(['button.x-yellowbtn: yellow as a button fill', 'span.x-yellowtext: yellow as a text, line or icon colour']);
  expect(a.inkCards).toHaveLength(2);
  expect(a.contrast.join(' | ')).toMatch(/p\.x-faint/);
  expect(a.contrast.join(' | ')).toMatch(/span\.x-yellowtext|p\.x-old/); // the old accent on the white page is under 4.5 too
  expect(a.small.join(' | ')).toMatch(/button\.x-small "small" 30px/);
  expect(a.contrast.join(' | ')).not.toMatch(/x-marked/); // ink on the marker passes
  // [P94] alert outside its two uses, alert as a fill, the old green and brown, and a tinted surface are all caught
  const status = a.status.join(' | ');
  for (const caught of [/p\.x-strayalert color/, /button\.x-alertfill backgroundColor/, /p\.x-green color/, /p\.x-brown color/, /div\.x-tint backgroundColor/, /div\.x-tint borderTopColor/, /p\.x-old color/]) expect(status).toMatch(caught);
  expect(status).not.toMatch(/x-overdue|x-badge|x-pay|x-marked|x-error|x-delete|x-used/); // the allowed uses, and the marker, pass
  expect(status).toMatch(/button\.x-redborder borderTopColor/);
  const del = (): Promise<string> => page.locator('.x-delete').evaluate((e) => { const s = getComputedStyle(e); return `${s.backgroundColor} | ${s.borderTopColor} | ${s.color}`; });
  expect(await del(), 'the delete button: alert text and border on white, not a red fill').toBe('rgb(255, 255, 255) | rgb(179, 38, 30) | rgb(179, 38, 30)');
  await page.locator('.x-delete').hover();
  expect(await del(), 'and under the pointer').toBe('rgb(255, 255, 255) | rgb(179, 38, 30) | rgb(179, 38, 30)');
  expect(a.contrast.join(' | ')).not.toMatch(/x-overdue|x-badge|x-pay/); // alert is readable on the page
});

// [P94 · owner, 30 Nov] "On any screen, only the source message the rep has opened or tapped is marked. Every other
// source message uses the plain grey bubble. No screen shows more than two yellow marks." And a bubble is never both
// yellow and the rep's ("Your note").
const YELLOW = 'rgb(255, 228, 92)';
const GREY = 'rgb(242, 242, 242)';
test('receipts: every source message is a plain grey bubble until the rep taps or opens it; one mark at a time; never "Your note"', async ({ page, context }) => {
  await stubApi(context);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await settle(page, '/app?view=promises');
  const source = page.locator('.tov-bubble[data-source="true"]');
  await expect(source.first()).toBeVisible();
  const n = await source.count();
  expect(n).toBeGreaterThanOrEqual(3);
  const colours = (): Promise<string[]> => source.evaluateAll((els) => els.map((e) => getComputedStyle(e).backgroundColor));
  const outlines = await source.evaluateAll((els) => els.map((e) => { const s = getComputedStyle(e); return `${s.outlineStyle} ${s.borderTopColor}`; }));
  expect(await colours(), 'nothing is marked until the rep acts').toEqual(Array(n).fill(GREY));
  expect(outlines, 'no outline, no visible border').toEqual(Array(n).fill('none rgba(0, 0, 0, 0)'));
  await source.nth(0).click();
  expect(await colours()).toEqual([YELLOW, ...Array(n - 1).fill(GREY)]);
  await source.nth(2).click();
  expect((await colours()).map((c, i) => (c === YELLOW ? i : -1)).filter((i) => i >= 0), 'the mark moves; never two').toEqual([2]);
  expect((await audit(page)).yellow).toEqual([]);
  expect(await page.locator('.tov-marker--message').count()).toBeLessThanOrEqual(2);
  // [P95] one legend per group; "Where this came from" (a yellow dot, ink outline) only in the group that holds the mark
  expect(await page.locator('.tov-legend').count()).toBe(n);
  // (owner, Prompt 91, 30 Nov: the legend shows only the kinds present) each legend names the kinds its own bubbles
  // hold, "Client" before "You"; the pin was 'Client / You' on every group. Pin moved.
  const kinds = await page.locator('.tov-thread').evaluateAll((ts) => ts.map((t) => { const mine = [...t.querySelectorAll('.tov-bubble')].map((b) => b.getAttribute('data-mine') === 'true'); return [mine.includes(false) ? 'Client' : '', mine.includes(true) ? 'You' : ''].filter(Boolean).join(' / '); }));
  expect(kinds.every((k) => k !== ''), 'every group holds a bubble').toBe(true);
  expect(await page.locator('.tov-thread').evaluateAll((ts) => ts.map((t) => [...t.querySelectorAll('.tov-legend__item')].map((i) => i.textContent).join(' / ')))).toEqual(kinds.map((k, i) => (i === 2 ? `${k} / Where this came from` : k)));
  expect(kinds[2], 'the marked group is a client message').toMatch(/^Client/);
  expect(await page.locator('.tov-legend__dot--marked').evaluate((e) => { const s = getComputedStyle(e); return `${s.backgroundColor} ${s.borderTopWidth} ${s.borderTopColor} ${e.getBoundingClientRect().width}`; })).toMatch(/^rgb\(255, 228, 92\) 1(\.5)?px rgb\(10, 10, 10\) 12$/); // 1.5px, drawn as 1px on a 1x screen
  expect((await audit(page)).bubbles).toEqual([]);
});

test('receipts: the rep\'s own note ("Your note") stays grey when tapped (Needs your answer)', async ({ page, context }) => {
  await stubApi(context);
  const mine = { id: 'pm', clientId: 'c1', clientName: 'Sara Khan', text: 'Send Sara the floor plans', owner: 'rep', dueDate: null, dueRaw: null, confidence: 'high', done: false, confirmed: false, createdAt: Date.now(), noteId: 'n7', sourceSpan: 'Send Sara the floor plans', sourceMessageAt: null, receipt: { quote: 'Send Sara the floor plans', source: 'capture', at: '2026-10-10', label: '' }, stale: false, dateStatus: null };
  await context.route((url) => url.pathname === '/api/confirmations', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ promises: [mine], meetings: [], moveSuggestions: [] }) }));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await settle(page, '/app?view=confirm');
  const note = page.locator('.tov-bubble', { hasText: 'Send Sara the floor plans' }).first();
  await expect(note).toBeVisible();
  await expect(note.locator('.tov-bubble__name')).toHaveText('Your note');
  await expect(note).toHaveAttribute('data-mine', 'true');
  await note.click();
  // [P95 · owner] "Rep's own message or note (including voice notes): ink fill, white text, right side" (it was the plain
  // grey for a day, P94-3). Pin moved: tapped, it is ink, never yellow.
  expect(await note.evaluate((e) => { const s = getComputedStyle(e); return `${s.backgroundColor} ${s.color} ${s.justifySelf}`; })).toBe('rgb(10, 10, 10) rgb(255, 255, 255) end');
  expect(await page.locator('.tov-marker--message').count()).toBe(0);
  expect((await audit(page)).yellow).toEqual([]);
});

test('NEGATIVE: the yellow rule: a third mark, a button fill, a page background, text that is not ink, a bare block, the rep\'s own', async ({ page, context }) => {
  await stubApi(context);
  await page.setViewportSize({ width: 390, height: 844 });
  await settle(page, '/app?view=settings');
  const add = (html: string): Promise<void> => page.evaluate((h) => { const d = document.createElement('div'); d.className = 'x-added'; d.innerHTML = h; document.querySelector('[data-testid="settings"]')!.append(d); }, html);
  const clear = (): Promise<void> => page.evaluate(() => { for (const d of document.querySelectorAll('.x-added')) d.remove(); document.body.style.background = ''; });
  const yellow = async (): Promise<string[]> => (await audit(page)).yellow;
  // one or two marks pass: a fill behind ink text, and a small dot with an ink outline
  await add('<span style="background:#FFE45C;color:#0A0A0A">look here</span><span class="x-dot" style="display:inline-block;width:10px;height:10px;border-radius:50%;background:#FFE45C;border:1.5px solid #0A0A0A"></span>');
  expect(await yellow(), 'two marks are allowed').toEqual([]);
  await add('<div class="tov-bubble tov-bubble--other tov-marker--message">three</div>');
  expect(await yellow()).toEqual(['3 marks on one screen']);
  await clear();
  await add('<button type="button" class="x-btn" style="background:#FFE45C;color:#0A0A0A">Subscribe</button>');
  expect(await yellow()).toEqual(['button.x-btn: yellow as a button fill']);
  await clear();
  await page.evaluate(() => { document.body.style.background = '#FFE45C'; });
  expect((await yellow()).join(' | ')).toMatch(/^body[^|]*: yellow as a page background$/);
  await clear();
  await add('<div class="x-panel" style="background:#FFE45C;color:#0A0A0A;width:380px;height:400px">a yellow panel</div>');
  expect(await yellow()).toEqual(['div.x-panel: yellow as a page background']);
  await clear();
  await add('<span class="x-grey" style="background:#FFE45C;color:#6B6B70">muted on yellow</span>');
  expect(await yellow()).toEqual(['span.x-grey: yellow behind text that is not ink']);
  await clear();
  await add('<div class="x-block" style="background:#FFE45C;width:80px;height:40px"></div><span class="x-bare" style="display:inline-block;width:10px;height:10px;border-radius:50%;background:#FFE45C"></span>');
  expect(await yellow()).toEqual(['div.x-block: yellow with no text is a small dot with an ink outline', 'span.x-bare: yellow with no text is a small dot with an ink outline']);
  await clear();
  await add('<div class="tov-bubble tov-bubble--other tov-marker--message x-labelled"><div class="tov-bubble__name">Your note</div>mine</div><div class="tov-bubble tov-bubble--rep tov-marker--message x-rep">mine too</div>');
  const y = (await yellow()).join(' | ');
  expect(y).toMatch(/x-labelled is the rep's own, and marked/);
  expect(y).toMatch(/x-rep is the rep's own, and marked/);
});

// [P95 · owner] "Message bubbles: three kinds, always with a legend ... Guards: fail if a bubble's fill matches its
// background; fail if a rep's bubble is ever yellow; fail if bubbles appear with no legend."
const LEGEND = '<div class="tov-legend"><span class="tov-legend__item"><span class="tov-legend__dot tov-legend__dot--client"></span>Client</span><span class="tov-legend__item"><span class="tov-legend__dot tov-legend__dot--you"></span>You</span></div>';
const paint = (page: Page, sel: string): Promise<string[]> => page.locator(sel).evaluateAll((els) => els.map((e) => { const s = getComputedStyle(e); return `${s.backgroundColor} | ${s.borderTopWidth} ${s.borderTopStyle} ${s.borderTopColor} | ${s.color} | ${s.justifySelf} | ${s.borderBottomLeftRadius} ${s.borderBottomRightRadius}`; }));
test('bubbles: the client\'s grey on the left, the rep\'s ink on the right, white with a line on a grey panel; the three guards catch each break', async ({ page, context }) => {
  await stubApi(context);
  await page.setViewportSize({ width: 390, height: 844 });
  await settle(page, '/app?view=promises');
  await expect(page.locator('.tov-bubble').first()).toBeVisible();
  // a client's message on a white card: grey, ink text, on the left, the tight corner bottom-left
  expect((await paint(page, '.tov-bubble'))[0]).toBe('rgb(242, 242, 242) | 1px solid rgba(0, 0, 0, 0) | rgb(10, 10, 10) | start | 4px 16px');
  expect((await audit(page)).bubbles).toEqual([]);
  const host = await page.evaluate(() => { const h = document.createElement('div'); h.className = 'x-host'; document.querySelector('.tov-bubble')!.closest('.tov-thread')!.parentElement!.append(h); return '.x-host'; });
  const add = (html: string): Promise<void> => page.evaluate(([h, x]) => { const d = document.createElement('div'); d.className = 'x-added'; d.innerHTML = x!; document.querySelector(h!)!.append(d); }, [host, html]);
  const clear = (): Promise<void> => page.evaluate(() => { for (const d of document.querySelectorAll('.x-added')) d.remove(); });
  const pair = '<div class="tov-thread__item"><div class="tov-bubble tov-bubble--other tov-bubble--left x-client">a client message</div></div><div class="tov-thread__item"><div class="tov-bubble tov-bubble--rep tov-bubble--right x-rep" data-mine="true">the rep\'s own</div></div>';
  // on a white surface, and on every grey panel
  await add(`<div class="tov-thread">${LEGEND}${pair}</div>`);
  expect(await paint(page, '.x-client, .x-rep')).toEqual([
    'rgb(242, 242, 242) | 1px solid rgba(0, 0, 0, 0) | rgb(10, 10, 10) | start | 4px 16px',
    'rgb(10, 10, 10) | 1px solid rgb(10, 10, 10) | rgb(255, 255, 255) | end | 16px 4px',
  ]);
  await clear();
  for (const panel of ['tov-confirm-chit', 'ui-card ui-card--warning', 'ui-banner ui-banner--warning', 'ui-banner ui-banner--danger', 'ui-banner ui-banner--success', 'tov-on-grey x-grey'])
    await add(`<div class="${panel}" style="display:block;${panel.includes('x-grey') ? 'background:#F2F2F2;' : ''}"><div class="tov-thread">${LEGEND}${pair}</div></div>`);
  const onPanel = await paint(page, '.x-client, .x-rep');
  expect(onPanel.filter((_, i) => i % 2 === 0), 'the client\'s: white with a 1px line').toEqual(Array(6).fill('rgb(255, 255, 255) | 1px solid rgb(230, 230, 230) | rgb(10, 10, 10) | start | 4px 16px'));
  expect(onPanel.filter((_, i) => i % 2 === 1), 'the rep\'s: ink').toEqual(Array(6).fill('rgb(10, 10, 10) | 1px solid rgb(10, 10, 10) | rgb(255, 255, 255) | end | 16px 4px'));
  expect((await audit(page)).bubbles, 'no bubble matches a grey panel').toEqual([]);
  expect((await audit(page)).contrast.filter((c) => /tov-bubble|tov-legend/.test(c)), 'readable on every panel').toEqual([]);
  await clear();
  // NEGATIVE 1: a fill that matches what is behind it
  await add(`<div style="background:#F2F2F2;padding:8px"><div class="tov-thread">${LEGEND}<div class="tov-bubble tov-bubble--other x-lost">lost on grey</div></div></div><div style="background:#0A0A0A;padding:8px"><div class="tov-thread">${LEGEND}<div class="tov-bubble tov-bubble--rep x-lostink" data-mine="true">lost on ink</div></div></div>`);
  expect((await audit(page)).bubbles).toEqual([expect.stringMatching(/x-lost "lost on grey" rgb\(242, 242, 242\) on the same/), expect.stringMatching(/x-lostink "lost on ink" rgb\(10, 10, 10\) on the same/)]);
  await clear();
  // NEGATIVE 2: the rep's bubble yellow (by its class, or by its mark), or not ink; a client's bubble dark
  await add(`<div class="tov-thread">${LEGEND}<div class="tov-bubble tov-bubble--rep tov-marker--message x-yrep">mine, marked</div><div class="tov-bubble tov-bubble--other tov-marker--message x-ymine" data-mine="true">mine by label</div><div class="tov-bubble tov-bubble--rep x-grep" style="background:#F2F2F2;color:#0A0A0A">mine, grey</div><div class="tov-bubble tov-bubble--other x-dark" style="background:#0A0A0A;color:#FFFFFF">theirs, ink</div></div>`);
  const kinds = (await audit(page)).bubbles.join(' | ');
  expect(kinds).toMatch(/x-yrep "mine, marked" is the rep's own, and yellow/);
  expect(kinds).toMatch(/x-ymine "mine by label" is the rep's own, and yellow/);
  expect(kinds).toMatch(/x-grep "mine, grey" is the rep's own, and not ink/);
  expect(kinds).toMatch(/x-dark "theirs, ink" is the client's, and dark/);
  expect((await audit(page)).yellow.join(' | ')).toMatch(/x-yrep is the rep's own, and marked/);
  await clear();
  // NEGATIVE 3: bubbles with no legend; a legend below them; a marked bubble whose legend has no yellow entry; two legends
  await add('<div class="tov-thread"><div class="tov-bubble tov-bubble--other x-bare">no legend</div></div>');
  await add(`<div class="tov-thread"><div class="tov-bubble tov-bubble--other x-under">legend below</div>${LEGEND}</div>`);
  await add(`<div class="tov-thread">${LEGEND}<div class="tov-bubble tov-bubble--other tov-marker--message x-unsaid">marked</div></div>`);
  await add(`<div class="tov-thread">${LEGEND}${LEGEND}<div class="tov-bubble tov-bubble--other x-twice">two legends</div></div>`);
  const legend = (await audit(page)).bubbles.join(' | ');
  expect(legend).toMatch(/x-bare "no legend" has no legend above it/);
  expect(legend).toMatch(/x-under "legend below" has no legend above it/);
  expect(legend).toMatch(/x-unsaid "marked" is marked, and its legend does not say so/);
  expect(legend).toMatch(/2 legends in one group of bubbles/);
  expect(legend).not.toMatch(/x-twice "two legends" has no legend/);
});

test('bubbles: every screen that shows a bubble shows its legend (Today, Promises, Needs your answer, a client page, Find)', async ({ page, context }) => {
  await stubApi(context);
  await page.setViewportSize({ width: 390, height: 844 });
  let seen = 0;
  for (const path of APP_PATHS) {
    await settle(page, path);
    const n = await page.locator('.tov-bubble').count();
    seen += n;
    if (n > 0) expect(await page.locator('.tov-legend').count(), path).toBe(await page.locator('.tov-thread:has(.tov-bubble)').count());
    expect((await audit(page)).bubbles, path).toEqual([]);
  }
  expect(seen, 'the stubbed screens do show bubbles').toBeGreaterThan(3);
});
