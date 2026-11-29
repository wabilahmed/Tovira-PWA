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

const SCREENS = ['clients', 'today', 'week', 'find', 'promises', 'meetings', 'alerts', 'bookscan', 'ledger', 'inventory', 'getstarted', 'confirm', 'settings', 'subscription', 'account'];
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
    const bad: Record<keyof Audit, string[]> = { oldColours: [], fonts: [], yellow: [], status: [], inkCards: [], contrast: [], small: [] };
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
    expect(bad).toEqual({ oldColours: [], fonts: [], yellow: [], status: [], inkCards: [], contrast: [], small: [] });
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
  expect([sheet.oldColours, sheet.fonts, sheet.yellow, sheet.status, sheet.contrast, sheet.small]).toEqual([[], [], [], [], [], []]);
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
  expect(await audit(page)).toEqual({ oldColours: [], fonts: [], yellow: [], status: [], inkCards: [], contrast: [], small: [] });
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
    add('<p class="x-strayalert" style="color:#B3261E">an error in alert</p>');
    add('<div class="ui-alert"><button type="button" class="x-alertfill" style="background:#B3261E;color:#FFFFFF">a red button</button></div>');
    add('<p class="x-green" style="color:#3F6B4C">done, in green</p><p class="x-brown" style="color:#7A5318">unsure, in brown</p>');
    add('<div class="x-tint" style="background:#F8EFEE;border:1px solid #C99B96;width:40px;height:20px"></div>');
  });
  const a = await audit(page);
  expect(a.oldColours.join(' | ')).toMatch(/p\.x-old color/);
  expect(a.oldColours.join(' | ')).toMatch(/div\.x-oldbg backgroundColor/);
  expect(a.fonts.join(' | ')).toMatch(/p\.x-serif/);
  expect(a.yellow.sort()).toEqual(['button.x-yellowbtn', 'span.x-yellowtext']);
  expect(a.inkCards).toHaveLength(2);
  expect(a.contrast.join(' | ')).toMatch(/p\.x-faint/);
  expect(a.contrast.join(' | ')).toMatch(/span\.x-yellowtext|p\.x-old/); // the old accent on the white page is under 4.5 too
  expect(a.small.join(' | ')).toMatch(/button\.x-small "small" 30px/);
  expect(a.contrast.join(' | ')).not.toMatch(/x-marked/); // ink on the marker passes
  // [P94] alert outside its two uses, alert as a fill, the old green and brown, and a tinted surface are all caught
  const status = a.status.join(' | ');
  for (const caught of [/p\.x-strayalert color/, /button\.x-alertfill backgroundColor/, /p\.x-green color/, /p\.x-brown color/, /div\.x-tint backgroundColor/, /div\.x-tint borderTopColor/, /p\.x-old color/]) expect(status).toMatch(caught);
  expect(status).not.toMatch(/x-overdue|x-badge|x-pay|x-marked/); // the two uses, and the marker, pass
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
  expect(await note.evaluate((e) => getComputedStyle(e).backgroundColor)).toBe(GREY);
  expect(await page.locator('.tov-marker--message').count()).toBe(0);
  expect((await audit(page)).yellow).toEqual([]);
});

test('NEGATIVE: the guard catches a third mark, and a marked bubble that is the rep\'s own', async ({ page, context }) => {
  await stubApi(context);
  await page.setViewportSize({ width: 390, height: 844 });
  await settle(page, '/app?view=settings');
  await page.evaluate(() => {
    const host = document.querySelector('[data-testid="settings"]')!;
    const add = (html: string): void => { const d = document.createElement('div'); d.innerHTML = html; host.append(d); };
    add('<div class="tov-bubble tov-bubble--other tov-marker--message">one</div><div class="tov-bubble tov-bubble--other tov-marker--message">two</div>');
  });
  expect((await audit(page)).yellow, 'two marks are allowed').toEqual([]);
  await page.evaluate(() => { const d = document.createElement('div'); d.innerHTML = '<div class="tov-bubble tov-bubble--other tov-marker--message">three</div>'; document.querySelector('[data-testid="settings"]')!.append(d); });
  expect((await audit(page)).yellow).toEqual(['3 marks on one screen']);
  await page.evaluate(() => {
    for (const m of [...document.querySelectorAll('.tov-marker--message')].slice(1)) m.remove();
    const d = document.createElement('div');
    d.innerHTML = '<div class="tov-bubble tov-bubble--other tov-marker--message x-labelled"><div class="tov-bubble__name">Your note</div>mine</div>';
    document.querySelector('[data-testid="settings"]')!.append(d);
    document.querySelector('.tov-marker--message')!.setAttribute('data-mine', 'true');
  });
  const y = (await audit(page)).yellow.join(' | ');
  expect(y).toMatch(/div\.tov-bubble\.tov-bubble--other\.tov-marker--message is the rep's own, and marked/);
  expect(y).toMatch(/x-labelled is the rep's own, and marked/);
});
