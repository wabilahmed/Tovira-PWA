import { test, expect, type Page } from '@playwright/test';
import { stubApi, stubConnect, connectStub, CONNECT_BASE, CONNECT_CONTACTS, type ConnectStub } from './fixtures/app-api.js';
import { audit } from './fixtures/brand-audit.js';

/**
 * Connect WhatsApp at 390px, the API stubbed: the two equal choices on + New client, the intro, the link to Meta's
 * sign-up, waiting, the contacts arriving, the picker, stop following, the count of older messages and its
 * confirmation, the summary, Settings and Disconnect, the disconnected state and an error. Every screen is held to the
 * brand guard (colours, font, the yellow, contrast, 44px touch targets) and never scrolls sideways. With SHOTS_DIR set
 * each screen is saved as a PNG there (for review; not committed). Switched off, nothing of it appears.
 */
test.use({ serviceWorkers: 'block', viewport: { width: 390, height: 844 } });

const NUMBER = '+00 555 010 0199';
const connected = (over: Record<string, unknown> = {}) => ({ ...CONNECT_BASE, state: 'connected', number: NUMBER, contactsReady: true, ...over });
const ready = (left: number) => ({
  state: 'ready', progress: null, clients: 3, messages: 8400, left, enough: left >= 8400,
  line: `These 3 clients have about 8,400 messages. You have ${left.toLocaleString('en-US')} left.`,
  perClient: [{ key: 'k1', name: 'Client A', messages: 5200 }, { key: 'k2', name: 'Client B', messages: 2300 }, { key: 'k3', name: 'Client C', messages: 900 }],
});
const followed = (keys: string[]) => CONNECT_CONTACTS.map((c) => ({ ...c, followed: keys.includes(c.key) }));

async function shot(page: Page, name: string): Promise<void> {
  await page.waitForTimeout(350); // a sheet's slide-in
  await page.evaluate(() => document.fonts.ready);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${name}: no sideways scroll`).toBeLessThanOrEqual(0);
  const a = await audit(page);
  expect({ ...a, inkCards: a.inkCards.length > 1 ? a.inkCards : [] }, `${name}: the brand guard`).toEqual({ oldColours: [], fonts: [], yellow: [], status: [], bubbles: [], inkCards: [], contrast: [], small: [] });
  if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/${name}.png`, fullPage: false });
}
/** Bring a block to the middle of the phone screen (clear of the tab bar) before its picture. */
const centre = (page: Page, testId: string) => page.getByTestId(testId).evaluate((el) => el.scrollIntoView({ block: 'center' }));
async function open(page: Page, stub: ConnectStub, path = '/app?view=connect'): Promise<void> {
  await page.goto(path);
  await page.waitForLoadState('networkidle');
  void stub;
}

test('switched off: no Connect WhatsApp on + New client or in Settings', async ({ page, context }) => {
  await stubApi(context);
  await page.goto('/app');
  await page.getByTestId('clients-page').getByTestId('page-header').getByRole('button', { name: '+ New client' }).click();
  await expect(page.getByRole('button', { name: /^Import a WhatsApp chat/ })).toBeVisible();
  await expect(page.getByText('Connect WhatsApp')).toHaveCount(0);
  await expect(page.getByText('Send or upload a chat')).toHaveCount(0);
  await page.goto('/app?view=settings');
  await expect(page.getByRole('heading', { name: 'Time zone' })).toBeVisible();
  await expect(page.getByTestId('whatsapp-connect-setting')).toHaveCount(0);
});

test('390px: from + New client to connected, the picker, older messages and the summary', async ({ page, context }) => {
  const stub = connectStub();
  await stubApi(context);
  await stubConnect(context, stub);
  await page.emulateMedia({ reducedMotion: 'reduce' });

  // 1. the two equal choices
  await page.goto('/app');
  await page.getByTestId('clients-page').getByTestId('page-header').getByRole('button', { name: '+ New client' }).click();
  const connect = page.getByRole('button', { name: /^Connect WhatsApp/ });
  const send = page.getByRole('button', { name: /^Send or upload a chat/ });
  await expect(connect).toBeVisible();
  await expect(send).toBeVisible();
  const [a, b] = [await connect.boundingBox(), await send.boundingBox()];
  expect(Math.round(a!.width), 'the same width').toBe(Math.round(b!.width));
  expect(Math.round(a!.height), 'the same height').toBe(Math.round(b!.height));
  expect(Math.round(a!.y), 'side by side').toBe(Math.round(b!.y));
  expect(await connect.evaluate((el) => getComputedStyle(el).fontWeight + getComputedStyle(el).borderTopColor + getComputedStyle(el).backgroundColor))
    .toBe(await send.evaluate((el) => getComputedStyle(el).fontWeight + getComputedStyle(el).borderTopColor + getComputedStyle(el).backgroundColor));
  await expect(page.getByRole('button', { name: /^Import a WhatsApp chat/ })).toHaveCount(0);
  await shot(page, 'p94-01-add-sheet-two-choices');

  // 2. the intro
  await connect.click();
  await expect(page.getByRole('heading', { level: 1, name: 'Connect WhatsApp' })).toBeVisible();
  await expect(page.getByTestId('connect-intro')).toContainText('Tovira never sends a message and never replies for you.');
  await shot(page, 'p94-02-intro');
  await centre(page, 'connect-normal');
  await shot(page, 'p94-02b-intro-normal-whatsapp');

  // 3. the link to Meta's sign-up (a browser tab: a real link in a new tab)
  await page.getByRole('button', { name: 'Connect WhatsApp' }).click();
  const link = page.getByRole('link', { name: 'Open Meta’s sign-up' });
  await expect(link).toHaveAttribute('target', '_blank');
  await expect(link).toHaveAttribute('rel', 'noopener');
  await expect(link).toHaveAttribute('href', /\/api\/whatsapp\/connect\/signup\/one-time-abc123$/);
  await expect(page.getByTestId('connect-link')).toContainText('This link works for 30 minutes.'); // the server's expiresInMinutes
  await shot(page, 'p94-03-open-link');

  // 4. waiting, once the link is opened
  const [popup] = await Promise.all([context.waitForEvent('page'), link.click()]);
  await popup.close();
  await expect(page.getByTestId('connect-waiting')).toContainText('Waiting for WhatsApp');
  await shot(page, 'p94-04-waiting');

  // 5. connected; the contacts are on their way (the screen moves on by itself)
  stub.status = connected({ contactsReady: false });
  await expect(page.getByTestId('connect-fetching')).toContainText('Fetching your contacts', { timeout: 10_000 });
  await shot(page, 'p94-05-fetching-contacts');

  // 6. the picker: nothing ticked
  stub.status = connected();
  await expect(page.getByTestId('connect-picker')).toBeVisible({ timeout: 10_000 });
  await expect(page.getByRole('checkbox')).toHaveCount(CONNECT_CONTACTS.length);
  expect(await page.getByRole('checkbox').evaluateAll((els) => els.filter((e) => (e as HTMLInputElement).checked).length)).toBe(0);
  await expect(page.getByTestId('connect-chosen')).toHaveText('None chosen');
  await shot(page, 'p94-06-picker-empty');

  // 7. search, and Select all shown ticks only what is shown
  await page.getByRole('searchbox', { name: 'Search your contacts' }).fill('client');
  await expect(page.getByRole('checkbox')).toHaveCount(4);
  await page.getByRole('button', { name: 'Select all shown' }).click();
  await page.getByRole('checkbox', { name: /Client H/ }).uncheck();
  await expect(page.getByTestId('connect-chosen')).toHaveText('3 chosen');
  await shot(page, 'p94-07-picker-search-ticks');

  // 9. follow: the older messages are being counted
  stub.afterFollow = { ...connected({ following: 3, history: { state: 'waiting', progress: 40 } }), fromToday: false };
  stub.contacts = followed(['k1', 'k2', 'k3']);
  await page.getByRole('button', { name: 'Follow these clients' }).click();
  await expect(page.getByTestId('connect-counting')).toContainText('40% so far.');
  expect(stub.calls.find((c) => c.path === '/follow')?.body).toEqual({ keys: ['k1', 'k2', 'k3'] });
  await shot(page, 'p94-09-history-counting');

  // 10. counted, and there are enough messages
  stub.status = connected({ following: 3, history: ready(10_000) });
  await expect(page.getByTestId('connect-history')).toContainText('These 3 clients have about 8,400 messages. You have 10,000 left.', { timeout: 10_000 });
  await expect(page.getByRole('button', { name: 'Read these chats' })).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Skip older messages' })).toBeVisible();
  await shot(page, 'p94-10-history-ready-enough');

  // 11. counted, and there are not enough: it cannot be confirmed until fewer are chosen
  stub.status = connected({ following: 3, history: ready(5000) });
  await open(page, stub);
  await expect(page.getByTestId('connect-too-many')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Read these chats' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Add messages' })).toBeVisible();
  await shot(page, 'p94-11-history-ready-not-enough');
  await page.getByRole('checkbox', { name: /Client A/ }).uncheck();
  await expect(page.getByTestId('connect-total')).toHaveText('Chosen: 3,200 messages. You have 5,000 left.');
  stub.afterHistory = connected({ following: 3, history: { state: 'reading', progress: null } });
  await page.getByRole('button', { name: 'Read these chats' }).click();
  await expect(page.getByTestId('connect-summary')).toContainText('Tovira is reading the older chats you chose.');
  expect(stub.calls.find((c) => c.path === '/history')?.body).toEqual({ keys: ['k2', 'k3'] });

  // 13. the summary
  stub.status = connected({ following: 3, history: { state: 'done', progress: null } });
  await open(page, stub);
  await expect(page.getByTestId('connect-summary')).toContainText(NUMBER);
  await expect(page.getByTestId('connect-following')).toHaveText('3 clients');
  await shot(page, 'p94-13-connected-summary');

  // 8. Stop following asks: keep, or delete
  await page.getByRole('button', { name: 'Choose who Tovira follows' }).click();
  await page.getByRole('button', { name: 'Stop following Client B' }).click();
  await expect(page.getByTestId('connect-stop')).toContainText('Stop following Client B?');
  await centre(page, 'connect-stop');
  await shot(page, 'p94-08-stop-following-question');
  stub.afterUnfollow = connected({ following: 2, history: { state: 'done', progress: null } });
  await page.getByRole('button', { name: 'Delete what Tovira learned' }).click();
  await expect(page.getByRole('checkbox', { name: /Client B/ })).toBeVisible();
  expect(stub.calls.find((c) => c.path === '/unfollow')?.body).toEqual({ key: 'k2', keep: false });

  // 12. the rep chose in WhatsApp not to share older messages: from today
  stub.status = connected({ following: 2, history: { state: 'declined', progress: null } });
  await open(page, stub);
  await expect(page.getByTestId('connect-from-today')).toContainText('You chose not to share older messages. Tovira follows these clients from today.');
  await shot(page, 'p94-12-declined-from-today');
  await page.getByTestId('connect-from-today').getByRole('button', { name: 'Import a chat' }).click();
  await expect(page.getByTestId('clients-action')).toBeVisible(); // the existing import

  // Skip older messages: an empty list is sent, and the clients are followed from today
  stub.status = connected({ following: 2, history: ready(5000) });
  stub.afterHistory = connected({ following: 2, history: { state: 'done', progress: null } });
  stub.calls.length = 0;
  await open(page, stub);
  await page.getByRole('button', { name: 'Skip older messages' }).click();
  await expect(page.getByTestId('connect-from-today')).toContainText('Tovira follows these clients from today.');
  expect(stub.calls.find((c) => c.path === '/history')?.body).toEqual({ keys: [] });
});

test('390px: Settings, Disconnect, the disconnected state, and an error', async ({ page, context }) => {
  const stub = connectStub({ status: connected({ following: 3, history: { state: 'done', progress: null } }) });
  await stubApi(context);
  await stubConnect(context, stub);
  await page.emulateMedia({ reducedMotion: 'reduce' });

  // 14. Settings, connected
  await open(page, stub, '/app?view=settings');
  const section = page.getByTestId('whatsapp-connect-setting');
  await centre(page, 'whatsapp-connect-setting');
  await expect(page.getByTestId('whatsapp-connect-number')).toHaveText(NUMBER);
  await expect(page.getByTestId('whatsapp-connect-following')).toHaveText('3 clients');
  await shot(page, 'p94-14-settings-connected');

  // 15. the question
  await section.getByRole('button', { name: 'Disconnect WhatsApp' }).click();
  await expect(page.getByTestId('whatsapp-connect-ask')).toBeVisible();
  await centre(page, 'whatsapp-connect-ask');
  await shot(page, 'p94-15-disconnect-question');
  stub.afterDisconnect = { ...CONNECT_BASE, state: 'disconnected', disconnectedBy: 'you' };
  await page.getByRole('button', { name: 'Keep what Tovira already learned' }).click();
  await expect(page.getByTestId('whatsapp-connect-disconnected')).toContainText('You disconnected WhatsApp.');
  expect(stub.calls.find((c) => c.method === 'DELETE')?.body).toEqual({ keep: true });

  // 16. disconnected from the phone: calm, nothing in the alert colour
  stub.status = { ...CONNECT_BASE, state: 'disconnected', disconnectedBy: 'whatsapp' };
  await open(page, stub);
  await expect(page.getByTestId('connect-disconnected')).toContainText('WhatsApp was disconnected from your phone. Nothing is lost. Connect again when you are ready.');
  await expect(page.getByRole('alert')).toHaveCount(0);
  expect(await page.evaluate(() => [...document.querySelectorAll('[data-testid="whatsapp-connect"] *')].filter((el) => getComputedStyle(el).color === 'rgb(179, 38, 30)').length)).toBe(0);
  await shot(page, 'p94-16-disconnected-by-whatsapp');

  // 17. an error: the start failed
  stub.start = 500;
  await page.getByRole('button', { name: 'Connect WhatsApp again' }).click();
  await expect(page.getByRole('alert')).toHaveText('Couldn’t start the connection just now. Check your internet and try again.');
  await page.getByRole('alert').evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await shot(page, 'p94-17-error-start-failed');

  // "I use normal WhatsApp" opens the existing import
  await page.getByRole('button', { name: 'I use normal WhatsApp' }).click();
  await expect(page.getByTestId('clients-action')).toBeVisible();
  await expect(page.getByRole('heading', { level: 1, name: 'New client from a chat' })).toBeVisible();
});
