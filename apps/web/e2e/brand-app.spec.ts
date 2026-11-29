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
    const bad: Record<keyof Audit, string[]> = { oldColours: [], fonts: [], yellow: [], inkCards: [], contrast: [], small: [] };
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
    // text contrast at least 4.5:1; touch targets at least 44px tall
    expect(bad).toEqual({ oldColours: [], fonts: [], yellow: [], inkCards: [], contrast: [], small: [] });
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
  expect([sheet.oldColours, sheet.fonts, sheet.yellow, sheet.contrast, sheet.small]).toEqual([[], [], [], [], []]);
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
  expect([a.oldColours, a.fonts, a.yellow, a.contrast, a.small]).toEqual([[], [], [], [], []]);
  expect(a.inkCards.length).toBeLessThanOrEqual(1);
});

test('NEGATIVE: the guard catches each kind of break', async ({ page, context }) => {
  await stubApi(context);
  await page.setViewportSize({ width: 390, height: 844 });
  await settle(page, '/app?view=settings');
  expect(await audit(page)).toEqual({ oldColours: [], fonts: [], yellow: [], inkCards: [], contrast: [], small: [] });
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
});
