import { test, expect } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { stubApi } from './fixtures/app-api.js';
import { audit } from './fixtures/brand-audit.js';

/**
 * [P106 · owner, Prompt 99, 23 Dec] "The first-import summary card gets a 'Got it' button. Once dismissed it stays
 * gone; those clients remain under Find." Today at 390px, the API stubbed. Every person here is invented.
 */
test.use({ serviceWorkers: 'block', viewport: { width: 390, height: 844 } });

const SHOTS = process.env.SHOTS_DIR_P106 ?? '/Users/wabil/Tovira-p99-2026-12-23/screenshots';
mkdirSync(SHOTS, { recursive: true });
const json = (status: number, body: unknown) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });
const NAMES = ['Layla Haddad', 'Omar Aziz', 'Mira Solberg', 'Jonas Vale', 'Ines Okafor', 'Petra Lindqvist', 'Karim Nasser'];
const quiet = { count: 7, clients: NAMES.map((name, i) => ({ id: `c${i + 1}`, name, silentDays: 212 - i * 23 })) };

test('Today: "Got it" takes the first-import summary away, and it tells the server', async ({ page, context }) => {
  await stubApi(context);
  let dismissed = 0; let reported: string[] = [];
  await context.route('**/api/today', (route) => route.fulfill(json(200, { actions: [], refreshesRemaining: 1, ...(dismissed ? {} : { quietSummary: quiet }) })));
  await context.route('**/api/today/quiet-summary/dismiss', (route) => { dismissed += 1; return route.fulfill(json(200, { dismissed: true })); });
  await context.route('**/api/today/cold-shown', (route) => { reported = (route.request().postDataJSON() as { clientIds: string[] }).clientIds; return route.fulfill(json(200, { recorded: reported.length })); });
  await page.goto('/app');
  await page.getByRole('navigation', { name: 'Sections' }).getByRole('button', { name: 'Today' }).click();
  const card = page.getByTestId('quiet-summary');
  await expect(card).toContainText('7 clients haven’t heard from you in over a month. Here they are.');
  await expect(card.getByRole('button', { name: 'Got it' })).toBeVisible();
  await expect.poll(() => reported).toEqual(['c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7']); // the summary reached the rep (win-backs)

  await page.waitForTimeout(350);
  await page.evaluate(() => document.fonts.ready);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), 'no sideways scroll').toBeLessThanOrEqual(0);
  const a = await audit(page);
  expect({ ...a, inkCards: a.inkCards.length > 1 ? a.inkCards : [] }, 'the brand guard').toEqual({ oldColours: [], fonts: [], yellow: [], status: [], bubbles: [], inkCards: [], contrast: [], small: [] });
  await page.screenshot({ path: `${SHOTS}/01-today-first-import-summary-got-it.png`, fullPage: true });

  await card.getByRole('button', { name: 'Got it' }).click();
  await expect(page.getByTestId('quiet-summary')).toHaveCount(0);
  expect(dismissed).toBe(1);
  await page.reload(); // and it stays gone
  await page.getByRole('navigation', { name: 'Sections' }).getByRole('button', { name: 'Today' }).click();
  await expect(page.getByText('Nothing for today yet')).toBeVisible();
  await expect(page.getByTestId('quiet-summary')).toHaveCount(0);
});
