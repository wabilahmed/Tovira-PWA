import { test, expect, type BrowserContext, type Page } from '@playwright/test';
import { stubApi } from './fixtures/app-api.js';
import { audit } from './fixtures/brand-audit.js';

/**
 * [P96 · owner, Prompt 91, 30 Nov] "Choose your messages" in a real browser, at phone and desktop widths: the picker on
 * the Subscription screen and on the landing, and the review of a raise and of a lower. The pages must be Marker (the
 * brand audit), fit the width, and say the owner's sentences. With P96_SHOTS set to a folder, each state is saved
 * there as a picture.
 */
test.use({ serviceWorkers: 'block' });
const SHOTS = process.env.P96_SHOTS;
const DEC28 = Date.UTC(2026, 11, 28, 14, 3);
const shot = async (page: Page, name: string, w: number): Promise<void> => {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}-${w === 390 ? 'phone' : 'desktop'}.png` });
};
const fits = async (page: Page): Promise<boolean> => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
const clean = async (page: Page): Promise<void> => {
  const a = await audit(page);
  expect({ oldColours: a.oldColours, fonts: a.fonts, yellow: a.yellow, status: a.status, contrast: a.contrast, small: a.small }).toEqual({ oldColours: [], fonts: [], yellow: [], status: [], contrast: [], small: [] });
};
const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });

/** A subscriber on 5,000 messages a month ($34), 6,200 used... the server's answers, stubbed. */
async function subscriber(context: BrowserContext, plan: { messages: number; pending?: boolean } = { messages: 5000 }): Promise<void> {
  await stubApi(context);
  await context.route('**/api/billing/status', (r) => r.fulfill(json({
    entitled: true, status: 'active', trialEndsAt: 0, renewsAt: DEC28, periodStart: DEC28 - 30 * 86_400_000, billingState: 'active', hostedInvoiceUrl: null,
    planMessages: plan.messages, planInterval: 'month', pendingPlan: plan.pending ? { messages: 5000, interval: 'month', effectiveAt: DEC28 } : null,
  })));
  await context.route('**/api/allowance/status', (r) => r.fulfill(json({
    messagesAllowance: plan.messages, messagesUsed: plan.messages - 3800 > 0 ? plan.messages - 3800 : 0, messagesTotal: plan.messages + 1500, messagesLeft: 5300, packMessagesLeft: 1500, lastTopupMessages: null,
    exhausted: false, messagesExhausted: false, trial: false, timeZone: 'Asia/Dubai', resetAt: new Date(DEC28).toISOString(), canTopUp: true, currency: 'usd', options: [], custom: null, aiPaused: false, subscription: 'active',
  })));
  await context.route('**/api/billing/plan/quote', async (r) => {
    const b = r.request().postDataJSON() as { messages: number; startNow: boolean };
    const from = plan.messages;
    const cents = (n: number): number => 1900 + (n / 100) * 30;
    const raise = b.messages > from;
    await r.fulfill(json({
      ok: true, kind: raise ? (b.startNow ? 'raise_now' : 'raise_next') : 'lower', interval: 'month', fromMessages: from, toMessages: b.messages, fromPriceCents: cents(from), toPriceCents: cents(b.messages),
      chargeNowCents: raise && b.startNow ? cents(b.messages) - cents(from) : 0, messagesAddedNow: raise && b.startNow ? b.messages - from : 0,
      messagesFrom: raise && b.startNow ? null : DEC28, priceFrom: DEC28,
    }));
  });
}
async function open(page: Page, path: string): Promise<void> {
  await page.goto(path);
  await page.waitForLoadState('networkidle');
  await page.evaluate(() => document.fonts.ready);
}
const setNumber = async (page: Page, n: number): Promise<void> => {
  const i = page.getByTestId('plan-messages');
  await i.fill(String(n));
  await i.press('Enter');
};

for (const [width, height] of [[390, 844], [1440, 900]] as const) {
  test(`${width}px: the picker on the Subscription screen (a trial): the number, the steps, Monthly / Yearly, the price, Subscribe`, async ({ page, context }) => {
    await page.setViewportSize({ width, height });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await stubApi(context);
    await open(page, '/app?view=subscription');
    const picker = page.getByTestId('plan-picker');
    await expect(picker).toBeVisible();
    await expect(page.getByTestId('plan-messages')).toHaveValue('10,000');
    await expect(page.getByTestId('plan-price')).toHaveText('$49 a month');
    await expect(picker.getByText('Not sure? Start with 10,000. You can change it any time.')).toBeVisible();
    expect(await fits(page)).toBe(true);
    await picker.scrollIntoViewIfNeeded();
    await shot(page, '1-picker-opens', width);
    await page.getByRole('button', { name: 'Remove 1,000 messages' }).click();
    await page.getByRole('button', { name: 'Remove 1,000 messages' }).click();
    await page.getByRole('button', { name: 'Remove 500 messages' }).click();
    await expect(page.getByTestId('plan-messages')).toHaveValue('7,500');
    await expect(page.getByTestId('plan-price')).toHaveText('$41.50 a month');
    await setNumber(page, 1050);
    await expect(page.getByTestId('plan-messages')).toHaveValue('1,100'); // snapped
    await setNumber(page, 50_100);
    await expect(page.getByTestId('plan-messages')).toHaveValue('50,000'); // it stops
    await expect(page.getByTestId('plan-more')).toHaveText('Need more than 50,000? Contact our sales team.');
    await setNumber(page, 10_000);
    await page.getByTestId('plan-annual').click();
    await expect(page.getByTestId('plan-price')).toHaveText('$490 a year');
    await expect(page.getByTestId('plan-annual')).toHaveText('Yearly 2 months free');
    await expect(page.getByTestId('plan-submit')).toHaveText('Subscribe');
    // every control of the picker is at least 44px tall, and the whole of it is inside the screen
    const boxes = await picker.locator('button, input').evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return { h: Math.round(r.height), left: r.left, right: r.right }; }));
    expect(boxes.filter((b) => b.h < 44)).toEqual([]);
    expect(boxes.filter((b) => b.left < 0 || b.right > width + 0.5)).toEqual([]);
    expect(await fits(page)).toBe(true);
    // the whole number is shown: nothing of it is cut off inside its box
    await setNumber(page, 50_000);
    expect(await page.getByTestId('plan-messages').evaluate((i: HTMLInputElement) => i.scrollWidth <= i.clientWidth)).toBe(true);
    await setNumber(page, 10_000);
    await shot(page, '2-picker-yearly', width);
    await clean(page);
  });

  test(`${width}px: raising a plan: the plan now and after, the sentence, Start now / Start next month, no refunds, a button that names the amount`, async ({ page, context }) => {
    await page.setViewportSize({ width, height });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await subscriber(context);
    await open(page, '/app?view=subscription');
    await expect(page.getByTestId('plan-current')).toHaveText('5,000 messages a month · $34 a month');
    await expect(page.getByTestId('usage-used')).toHaveText('3,800 of 5,000 plan messages left this month');
    await expect(page.getByTestId('usage-extra')).toHaveText('1,500 extra messages (these carry over)');
    await expect(page.getByTestId('plan-submit')).toHaveText('Update plan');
    await expect(page.getByTestId('plan-submit')).toBeDisabled();
    await page.getByTestId('subscription').scrollIntoViewIfNeeded();
    await shot(page, '3-subscriber', width);
    await setNumber(page, 10_000);
    await page.getByTestId('plan-submit').click();
    const change = page.getByTestId('plan-change');
    await expect(page.getByTestId('change-from')).toHaveText('5,000 messages a month · $34 a month');
    await expect(page.getByTestId('change-to')).toHaveText('10,000 messages a month · $49 a month');
    await expect(page.getByTestId('change-sentence')).toHaveText("You'll pay $15 today and get 5,000 more messages now. From 28 Dec you'll pay $49 a month.");
    await expect(page.getByTestId('change-no-refunds')).toHaveText('Payments are not refunded.');
    await expect(page.getByTestId('change-confirm')).toHaveText('Pay $15 and add 5,000 messages');
    await expect(page.getByRole('radio', { name: 'Start now' })).toBeChecked();
    expect(await fits(page)).toBe(true);
    await change.scrollIntoViewIfNeeded();
    await shot(page, '4-raise-start-now', width);
    await clean(page);
    await page.getByRole('radio', { name: 'Start next month' }).check();
    await expect(page.getByTestId('change-sentence')).toHaveText("Nothing changes this month. From 28 Dec you'll have 10,000 messages for $49 a month.");
    await expect(page.getByTestId('change-confirm')).toHaveText('Change to 10,000 messages from 28 Dec');
    await shot(page, '5-raise-start-next-month', width);
    expect(await fits(page)).toBe(true);
  });

  test(`${width}px: lowering a plan: nothing changes this month, and no Start now choice`, async ({ page, context }) => {
    await page.setViewportSize({ width, height });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await subscriber(context, { messages: 10_000 });
    await open(page, '/app?view=subscription');
    await setNumber(page, 5000);
    await page.getByTestId('plan-submit').click();
    await expect(page.getByTestId('change-sentence')).toHaveText("Nothing changes this month. From 28 Dec you'll have 5,000 messages for $34 a month.");
    await expect(page.getByTestId('change-confirm')).toHaveText('Change to 5,000 messages from 28 Dec');
    await expect(page.getByTestId('change-when')).toHaveCount(0);
    await expect(page.getByTestId('change-no-refunds')).toBeVisible();
    expect(await fits(page)).toBe(true);
    await page.getByTestId('plan-change').scrollIntoViewIfNeeded();
    await shot(page, '6-lower', width);
    await clean(page);
  });

  test(`${width}px: the landing's pricing section is the picker, with Start free and the trial line`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.route('**/api/**', (r) => r.fulfill({ status: 204, body: '' }));
    await page.goto('/#pricing');
    await page.waitForLoadState('networkidle');
    const card = page.locator('[data-picker]');
    await card.scrollIntoViewIfNeeded();
    await expect(card.locator('[data-messages]')).toHaveValue('10,000');
    await expect(card.locator('[data-price]')).toHaveText('$49 a month');
    expect(await card.locator('[data-messages]').evaluate((i: HTMLInputElement) => i.scrollWidth <= i.clientWidth && i.clientWidth >= 200)).toBe(true); // the whole number is shown
    await shot(page, '7-landing-picker', width);
    await card.locator('[data-step="-1000"]').click();
    await card.locator('[data-step="-500"]').click();
    await expect(card.locator('[data-price]')).toHaveText('$44.50 a month');
    await card.locator('[data-messages]').fill('25000');
    await card.locator('[data-messages]').press('Enter');
    await expect(card.locator('[data-price]')).toHaveText('$94 a month');
    await card.locator('[data-plan="annual"]').click();
    await expect(card.locator('[data-price]')).toHaveText('$940 a year');
    await card.locator('[data-messages]').fill('99999');
    await card.locator('[data-messages]').press('Enter');
    await expect(card.locator('[data-messages]')).toHaveValue('50,000');
    await expect(card.locator('[data-more]')).toHaveText('Need more than 50,000? Contact our sales team.');
    await expect(card.getByRole('link', { name: 'Start free' })).toHaveAttribute('href', /^\/request-access/);
    await expect(card).toContainText('14 days free with 5,000 messages. No card.');
    const boxes = await card.locator('button, input, a.t2-cta').evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return { h: Math.round(r.height), left: r.left, right: r.right }; }));
    expect(boxes.filter((b) => b.h < 44)).toEqual([]);
    expect(boxes.filter((b) => b.left < 0 || b.right > width + 0.5)).toEqual([]);
    expect(await fits(page)).toBe(true);
    await shot(page, '8-landing-picker-yearly-max', width);
  });
}
