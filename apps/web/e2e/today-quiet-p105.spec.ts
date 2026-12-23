import { test, expect, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { stubApi } from './fixtures/app-api.js';
import { audit } from './fixtures/brand-audit.js';

/**
 * [P105 · owner, Prompt 98] "First import is calm": Today at 390px, the API stubbed. Clients who were already quiet
 * when their chat, email or call was added get one summary, not a going-cold card each. The first five are listed and
 * the rest are one tap away. No sideways scroll, and the screen is held to the brand guard. A full-page picture of
 * each state is saved for the owner's review (not committed). Every person here is invented.
 */
test.use({ serviceWorkers: 'block', viewport: { width: 390, height: 844 } });

const SHOTS = process.env.SHOTS_DIR ?? '/Users/wabil/Tovira-p98-2026-12-23/screenshots';
mkdirSync(SHOTS, { recursive: true });
const json = (status: number, body: unknown) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });
const NAMES = ['Layla Haddad', 'Omar Aziz', 'Mira Solberg', 'Jonas Vale', 'Ines Okafor', 'Petra Lindqvist', 'Karim Nasser'];
const quiet = (n: number) => ({ count: n, clients: NAMES.slice(0, n).map((name, i) => ({ id: `c${i + 1}`, name, silentDays: 212 - i * 23 })) });

async function shot(page: Page, name: string): Promise<void> {
  await page.waitForTimeout(350);
  await page.evaluate(() => document.fonts.ready);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${name}: no sideways scroll`).toBeLessThanOrEqual(0);
  const a = await audit(page);
  expect({ ...a, inkCards: a.inkCards.length > 1 ? a.inkCards : [] }, `${name}: the brand guard`).toEqual({ oldColours: [], fonts: [], yellow: [], status: [], bubbles: [], inkCards: [], contrast: [], small: [] });
  await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
}

test('Today: one summary for clients who were already quiet when they were added', async ({ page, context }) => {
  await stubApi(context);
  await context.route('**/api/today', (route) => route.fulfill(json(200, { actions: [], refreshesRemaining: 1, quietSummary: quiet(7) })));
  await page.goto('/app');
  await page.getByRole('navigation', { name: 'Sections' }).getByRole('button', { name: 'Today' }).click();
  const card = page.getByTestId('quiet-summary');
  await expect(card).toContainText('7 clients haven’t heard from you in over a month. Here they are.');
  await expect(page.getByTestId('quiet-summary-row')).toHaveCount(5);
  await expect(page.getByTestId('today-list')).toHaveCount(0); // no going-cold card each
  await shot(page, '01-today-first-import-summary');
  await page.getByRole('button', { name: 'Show all 7' }).click();
  await expect(page.getByTestId('quiet-summary-row')).toHaveCount(7);
  await shot(page, '02-today-first-import-summary-all');
});

test('Today: the summary sits above the day\'s own list, and one client reads as one', async ({ page, context }) => {
  await stubApi(context);
  await context.route('**/api/today', (route) => route.fulfill(json(200, {
    actions: [{ kind: 'promise', reason: 'promise_due', priority: 3, text: 'Due soon: Send the revised quote', clientId: 'c9', clientName: 'Sam Karimi', title: 'Send the revised quote', owner: 'rep', subline: 'due 24 Dec', dueDate: '2026-12-24', receipt: { quote: null, source: 'none', at: null } }],
    refreshesRemaining: 1, quietSummary: quiet(1),
  })));
  await page.goto('/app');
  await page.getByRole('navigation', { name: 'Sections' }).getByRole('button', { name: 'Today' }).click();
  await expect(page.getByTestId('quiet-summary')).toContainText('1 client hasn’t heard from you in over a month.');
  await expect(page.getByTestId('today-list')).toBeVisible();
  await shot(page, '03-today-one-quiet-client-with-list');
});
