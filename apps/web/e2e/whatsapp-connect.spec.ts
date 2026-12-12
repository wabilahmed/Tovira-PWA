import { test, expect, type Page } from '@playwright/test';
import { stubApi, stubConnect, connectStub, CONNECT_BASE, CONNECT_CONTACTS, type ConnectStub } from './fixtures/app-api.js';
import { audit } from './fixtures/brand-audit.js';

/**
 * Connect WhatsApp at 390px, the API stubbed: the two equal choices on + New client, the intro, the link to Meta's
 * sign-up, waiting, the contacts arriving, the picker, stop following, the count of older messages and its
 * confirmation, the summary, Settings and Disconnect, the disconnected state and an error. Every screen is held to the
 * brand guard (colours, font, the yellow, contrast, 44px touch targets) and never scrolls sideways. With SHOTS_DIR set
 * each screen is saved as a PNG there (for review; not committed). Switched off, nothing of it appears.
 *
 * (owner, Prompt 94 follow-up, 12 Dec) Also: the three warnings and the "I understand" tick before Meta's window opens,
 * how long is left to bring in chat history (the picker, Settings, and a notice on every other screen), the window
 * closed, "Is this the same person?", "Not followed yet", the delete questions in alert, read on demand on a client's
 * page, and the marks (the clients picked, the message count, "Connected").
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
const HOUR = 3_600_000;
const windowOpen = (msLeft: number) => ({ state: 'open', closesAt: Date.now() + msLeft, msLeft });
const ALERT = 'rgb(179, 38, 30)';
/** A delete control: alert text and border on a white button, never a red fill (as Delete on a promise). */
const paint = (page: Page, name: string) => page.getByRole('button', { name }).evaluate((el) => { const s = getComputedStyle(el); return `${s.backgroundColor} | ${s.borderTopColor} | ${s.color}`; });
const DELETE_PAINT = `rgb(255, 255, 255) | ${ALERT} | ${ALERT}`;
const marks = (page: Page) => page.locator('.tov-marker').allTextContents();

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
  // a contact who shares a NAME with a client (asked about), one who shares a NUMBER (joins quietly), two unsaved numbers
  stub.contacts[0] = { ...stub.contacts[0]!, ask: [{ id: 'c9', name: 'Client A' }] };
  stub.contacts[1] = { ...stub.contacts[1]!, joins: { id: 'c8', name: 'Client B' } };
  stub.notFollowedYet = ['+15550009999', '+15550008888'];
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

  // 2c. before you connect: the three things connecting changes, and "I understand" (never ticked for the rep)
  const before = page.getByTestId('connect-before');
  // (owner, Prompt 94 small fixes, 12 Dec) the owner's sentence leads into the three changes; "as before" is gone
  await expect(before).toContainText('You keep using your WhatsApp Business app. Three things change:');
  await expect(page.getByTestId('connect-intro')).not.toContainText('as before');
  await expect(before).toContainText('Disappearing messages and view once are turned off.');
  await expect(before).toContainText('Your linked devices are logged out, such as WhatsApp Web. You can link them again afterwards, up to four.');
  await expect(before).toContainText('Your broadcast lists become read-only.');
  const understand = page.getByRole('checkbox', { name: 'I understand' });
  await expect(understand).not.toBeChecked();
  await expect(page.getByRole('button', { name: 'Connect WhatsApp' })).toBeDisabled();
  expect(await marks(page), 'nothing on the intro is marked').toEqual([]);
  await centre(page, 'connect-before');
  await shot(page, 'p94-18-intro-before-you-connect');
  await understand.check();
  await expect(page.getByRole('button', { name: 'Connect WhatsApp' })).toBeEnabled();
  await shot(page, 'p94-18b-intro-understood-ticked');

  // 3. the link to Meta's sign-up (a browser tab: a real link in a new tab)
  await page.getByRole('button', { name: 'Connect WhatsApp' }).click();
  expect(stub.calls.find((c) => c.path === '/start')?.body, 'the server is told the rep understood').toEqual({ understood: true });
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

  // 6. the picker follows connecting, nothing ticked, and it says how long is left to bring in chat history
  stub.status = connected({ window: windowOpen(21.5 * HOUR) });
  await expect(page.getByTestId('connect-picker')).toBeVisible({ timeout: 10_000 });
  await expect(page.getByTestId('connect-time-left')).toHaveText('21 hours left to bring in your chat history. Pick your clients before then.');
  await expect(page.getByRole('button', { name: 'Done' })).toHaveCount(0); // no way past it
  await expect(page.getByRole('checkbox', { name: /Client B/ }).locator('xpath=ancestor::li')).toContainText('This chat will be added to your client Client B.');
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
  expect(await marks(page), 'the one mark: the clients picked').toEqual(['3 chosen']);
  await shot(page, 'p94-07-picker-search-ticks');

  // 7b. Not followed yet: the unsaved numbers, and the name asked for when one is added
  const unsaved = page.getByTestId('connect-unsaved');
  await expect(unsaved.getByRole('heading', { name: 'Not followed yet' })).toBeVisible();
  await expect(unsaved).toContainText('Tovira keeps only the number until you add it.');
  await unsaved.getByRole('button', { name: 'Add +15550009999' }).click();
  await expect(unsaved.getByRole('button', { name: 'Follow this client' })).toBeDisabled();
  await unsaved.getByRole('textbox', { name: 'Client’s name for +15550009999' }).fill('Buyer J');
  await centre(page, 'connect-unsaved');
  await expect(unsaved.getByRole('button', { name: 'Hide +15550008888' })).toBeVisible(); // Hide sits next to Add
  await shot(page, 'p94-23-not-followed-yet-name');
  await unsaved.getByRole('button', { name: 'Cancel' }).click();
  expect(stub.calls.some((c) => c.path === '/follow')).toBe(false);

  // 7b2. Hide (owner, Prompt 94 small fixes): the number leaves the list, and it stays hidden
  await expect(unsaved).toContainText('Hide a number and it stays hidden, even if it messages again.');
  const [addBox, hideBox] = [await unsaved.getByRole('button', { name: 'Add +15550008888' }).boundingBox(), await unsaved.getByRole('button', { name: 'Hide +15550008888' }).boundingBox()];
  expect(Math.abs(addBox!.y - hideBox!.y), 'Hide is on the same line as Add').toBeLessThan(2);
  await unsaved.getByRole('button', { name: 'Hide +15550008888' }).click();
  await expect(unsaved).not.toContainText('+15550008888');
  await expect(unsaved).toContainText('+15550009999');
  expect(stub.calls.find((c) => c.path === '/hide')?.body).toEqual({ number: '+15550008888' });
  await expect(page.getByRole('alert')).toHaveCount(0);
  await centre(page, 'connect-unsaved');
  await shot(page, 'p94-25-not-followed-yet-hidden');

  // 7c. never merged by name: Client A shares a name with a client, so the rep is asked; a new client is the default
  await page.getByRole('button', { name: 'Follow these clients' }).click();
  const same = page.getByTestId('connect-same');
  await expect(same.getByRole('heading', { name: 'Is this the same person?' })).toBeVisible();
  await expect(same).toContainText('You picked Client A from WhatsApp. You already have a client called Client A, with a different number or none.');
  expect(await same.getByRole('button', { name: 'No, a new client' }).evaluate((el) => getComputedStyle(el).backgroundColor), 'the default is the primary button').toBe('rgb(10, 10, 10)');
  expect(await same.getByRole('button', { name: 'Yes, same person' }).evaluate((el) => getComputedStyle(el).backgroundColor)).toBe('rgb(255, 255, 255)');
  expect(stub.calls.some((c) => c.path === '/follow'), 'nothing is followed until the rep answers').toBe(false);
  await shot(page, 'p94-22-same-person-question');

  // 9. follow: the older messages are being counted
  stub.afterFollow = { ...connected({ following: 3, history: { state: 'waiting', progress: 40 } }), fromToday: false };
  stub.contacts = followed(['k1', 'k2', 'k3']);
  await same.getByRole('button', { name: 'No, a new client' }).click();
  await expect(page.getByTestId('connect-counting')).toContainText('40% so far.');
  expect(stub.calls.find((c) => c.path === '/follow')?.body).toEqual({ keys: ['k1', 'k2', 'k3'] }); // no `same`: a new client
  await shot(page, 'p94-09-history-counting');

  // 10. counted, and there are enough messages
  stub.status = connected({ following: 3, history: ready(10_000) });
  await expect(page.getByTestId('connect-history')).toContainText('These 3 clients have about 8,400 messages. You have 10,000 left.', { timeout: 10_000 });
  await expect(page.getByRole('button', { name: 'Read these chats' })).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Skip older messages' })).toBeVisible();
  expect(await marks(page), 'the one mark: the message count').toEqual(['8,400 messages']);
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
  expect(await marks(page), 'the one mark: Connected').toEqual(['Connected']);
  await shot(page, 'p94-13-connected-summary');

  // 8. Stop following asks: keep, or delete
  await page.getByRole('button', { name: 'Choose who Tovira follows' }).click();
  await page.getByRole('button', { name: 'Stop following Client B' }).click();
  await expect(page.getByTestId('connect-stop')).toContainText('Stop following Client B?');
  // Pin moved (owner, Prompt 94 follow-up, 12 Dec): the button read "Delete what Tovira learned"; it is in alert now, and
  // the question says what a delete removes (a client that exists only because of the connection goes too).
  await expect(page.getByTestId('connect-stop')).toContainText('If Client B exists in Tovira only because of the connection, the client is removed too. A client that also has imported chats or notes stays.');
  expect(await paint(page, 'Delete what Tovira holds')).toBe(DELETE_PAINT);
  expect(await paint(page, 'Keep what Tovira learned'), 'keeping is not in alert').not.toContain(ALERT);
  await centre(page, 'connect-stop');
  await shot(page, 'p94-08-stop-following-question');
  stub.afterUnfollow = connected({ following: 2, history: { state: 'done', progress: null }, removedClients: ['c8'] });
  await page.getByRole('button', { name: 'Delete what Tovira holds' }).click();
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
  await expect(page.getByTestId('whatsapp-connect-state')).toHaveText('Connected');
  expect(await marks(page), 'the one mark: Connected').toEqual(['Connected']);
  await shot(page, 'p94-14-settings-connected');

  // 15. the question
  await section.getByRole('button', { name: 'Disconnect WhatsApp' }).click();
  await expect(page.getByTestId('whatsapp-connect-ask')).toBeVisible();
  await expect(page.getByTestId('whatsapp-connect-ask')).toContainText('A client that exists in Tovira only because of the connection is removed too. Clients that also have imported chats or notes stay.');
  expect(await paint(page, 'Disconnect and delete')).toBe(DELETE_PAINT);
  expect(await paint(page, 'Keep what Tovira already learned'), 'keeping is not in alert').not.toContain(ALERT);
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
  await expect(page.getByRole('button', { name: 'Connect WhatsApp again' })).toBeDisabled(); // the tick is asked again
  await page.getByRole('checkbox', { name: 'I understand' }).check();
  await page.getByRole('button', { name: 'Connect WhatsApp again' }).click();
  await expect(page.getByRole('alert')).toHaveText('Couldn’t start the connection just now. Check your internet and try again.');
  await page.getByRole('alert').evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await shot(page, 'p94-17-error-start-failed');

  // "I use normal WhatsApp" opens the existing import
  await page.getByRole('button', { name: 'I use normal WhatsApp' }).click();
  await expect(page.getByTestId('clients-action')).toBeVisible();
  await expect(page.getByRole('heading', { level: 1, name: 'New client from a chat' })).toBeVisible();
});

test('390px: the 24 hours to bring in chat history: the notice on every screen, minutes under an hour, Settings, and the window closed', async ({ page, context }) => {
  const stub = connectStub({ status: connected({ window: windowOpen(21.5 * HOUR) }) });
  await stubApi(context);
  await stubConnect(context, stub);
  await page.emulateMedia({ reducedMotion: 'reduce' });

  // 20. the rep left without picking: the app keeps saying so, wherever they land, and it cannot be dismissed
  await open(page, stub, '/app');
  const notice = page.getByTestId('connect-window-notice');
  await expect(notice).toContainText('WhatsApp is connected. 21 hours left to bring in your chat history. Pick your clients before then.');
  await expect(notice.getByRole('button')).toHaveText(['Pick your clients']);
  expect(await marks(page)).toEqual([]);
  await shot(page, 'p94-20-shell-notice-time-left');
  for (const view of ['today', 'promises', 'settings']) {
    await open(page, stub, `/app?view=${view}`);
    await expect(page.getByTestId('connect-window-notice'), view).toBeVisible();
  }
  await expect(page.getByTestId('whatsapp-connect-time-left')).toHaveText('21 hours left to bring in your chat history. Pick your clients before then.'); // Settings says it too
  await page.getByTestId('connect-window-notice').getByRole('button', { name: 'Pick your clients' }).click();
  await expect(page.getByTestId('connect-picker')).toBeVisible();
  await expect(page.getByTestId('connect-window-notice'), 'the Connect screen says it itself').toHaveCount(0);

  // 19. under an hour: minutes
  stub.status = connected({ window: windowOpen(40 * 60_000) });
  await open(page, stub);
  await expect(page.getByTestId('connect-time-left')).toHaveText('40 minutes left to bring in your chat history. Pick your clients before then.');
  await expect(page.getByRole('checkbox')).toHaveCount(CONNECT_CONTACTS.length);
  await shot(page, 'p94-19-picker-time-left-minutes');

  // once someone is picked the notice is gone
  stub.status = connected({ following: 1, history: { state: 'done', progress: null }, window: { state: 'used', closesAt: null, msLeft: null } });
  await open(page, stub, '/app');
  await expect(page.getByTestId('clients-page')).toBeVisible();
  await expect(page.getByTestId('connect-window-notice')).toHaveCount(0);

  // 21. the 24 hours passed with nobody picked: said kindly, nothing in alert, and the export for older history
  stub.status = connected({ history: { state: 'unavailable', progress: null }, window: { state: 'closed', closesAt: null, msLeft: null } });
  await open(page, stub, '/app');
  await expect(page.getByTestId('connect-window-notice')).toHaveCount(0);
  await open(page, stub);
  const closed = page.getByTestId('connect-window-closed');
  await expect(closed).toContainText('The time to bring in older chats has passed. That is okay. The clients you pick start from today. For older history, send or upload a chat.');
  await expect(page.getByRole('alert')).toHaveCount(0);
  expect(await page.evaluate((alert) => [...document.querySelectorAll('[data-testid="whatsapp-connect"] *')].filter((el) => getComputedStyle(el).color === alert).length, ALERT)).toBe(0);
  await expect(page.getByRole('checkbox')).toHaveCount(CONNECT_CONTACTS.length); // the rep can still pick
  await shot(page, 'p94-21-window-closed');
  await closed.getByRole('button', { name: 'Send or upload a chat' }).click();
  await expect(page.getByTestId('clients-action')).toBeVisible(); // the existing import
});

test('390px: "Yes, same person", an unsaved number followed by name, and a name that cannot be followed', async ({ page, context }) => {
  const stub = connectStub({ status: connected(), notFollowedYet: ['+15550009999'] });
  stub.contacts[0] = { ...stub.contacts[0]!, ask: [{ id: 'c9', name: 'Client A' }] };
  await stubApi(context);
  await stubConnect(context, stub);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await open(page, stub);

  // a name the server cannot follow: its own line, shown as an error, and the tick is kept (the stub answers 409 here)
  await context.route((u) => u.pathname === '/api/whatsapp/connect/follow', (route) => route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: 'cannot_follow', message: 'Buyer D is already followed from another number.' }) }), { times: 1 });
  await page.getByRole('checkbox', { name: /Buyer D/ }).check();
  await page.getByRole('button', { name: 'Follow these clients' }).click();
  await expect(page.getByRole('alert')).toHaveText('Buyer D is already followed from another number.');
  await expect(page.getByRole('checkbox', { name: /Buyer D/ })).toBeChecked();
  await page.getByRole('checkbox', { name: /Buyer D/ }).uncheck();

  // "Yes, same person": the contact is sent with the client it is
  stub.afterFollow = { ...connected({ following: 1, history: { state: 'waiting', progress: null } }), fromToday: false };
  await page.getByRole('checkbox', { name: /Client A/ }).check();
  await page.getByRole('button', { name: 'Follow these clients' }).click();
  await page.getByTestId('connect-same').getByRole('button', { name: 'Yes, same person' }).click();
  await expect(page.getByTestId('connect-counting')).toBeVisible();
  expect(stub.calls.find((c) => c.path === '/follow')?.body).toEqual({ keys: ['k1'], same: { k1: 'c9' } });

  // an unsaved number: the rep names it, and it is followed by that name
  stub.status = connected({ following: 1, history: { state: 'done', progress: null } });
  stub.contacts = followed(['k1']);
  stub.calls.length = 0;
  await open(page, stub);
  await page.getByRole('button', { name: 'Choose who Tovira follows' }).click();
  const unsaved = page.getByTestId('connect-unsaved');
  await unsaved.getByRole('button', { name: 'Add +15550009999' }).click();
  await unsaved.getByRole('textbox', { name: 'Client’s name for +15550009999' }).fill('  Buyer J ');
  stub.afterFollow = { ...connected({ following: 2, history: { state: 'done', progress: null } }), fromToday: true };
  await unsaved.getByRole('button', { name: 'Follow this client' }).click();
  await expect(page.getByTestId('connect-following')).toHaveText('2 clients');
  expect(stub.calls.find((c) => c.path === '/follow')?.body).toEqual({ keys: [], numbers: [{ number: '+15550009999', name: 'Buyer J' }] });
});

test('390px: read on demand: opening a client reads its waiting messages; with none left they wait, in the usual words', async ({ page, context }) => {
  const stub = connectStub({ status: connected({ following: 3, history: { state: 'done', progress: null } }), read: { read: 0, waiting: 5 } });
  await stubApi(context);
  await stubConnect(context, stub);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await open(page, stub, '/app?client=c1');
  await expect(page.getByTestId('wa-waiting')).toContainText('Waiting for messages: add messages to read this chat');
  await expect(page.getByTestId('wa-waiting')).toContainText('5 new WhatsApp messages are saved.');
  expect(stub.calls.filter((c) => c.path === '/read').map((c) => c.body)).toEqual([{ clientId: 'c1' }]);
  await page.getByTestId('wa-waiting').evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await shot(page, 'p94-24-client-waiting-for-messages');
  // opening the brief reads first
  await page.getByRole('button', { name: 'Pre-meeting brief' }).click();
  await expect.poll(() => stub.calls.filter((c) => c.path === '/read').length).toBe(2);
  // messages left: nothing waits, nothing is said
  stub.read = { read: 12, waiting: 0 };
  await open(page, stub, '/app?client=c1');
  await expect(page.getByRole('heading', { level: 1, name: 'Sara Khan' })).toBeVisible();
  await expect.poll(() => stub.calls.filter((c) => c.path === '/read').length).toBe(3);
  await expect(page.getByTestId('wa-waiting')).toHaveCount(0);
});

test('390px: "Reading 4 new messages" on the client page and on the brief while they are read; then both go and the brief is read again', async ({ page, context }) => {
  const stub = connectStub({ status: connected({ following: 3, history: { state: 'done', progress: null } }), read: { read: 4, waiting: 0 } });
  await stubApi(context);
  await stubConnect(context, stub);
  // the app's processing status: this client's new messages are being read, until the test says they are done
  const state = { working: true, briefs: 0 };
  const item = { noteId: 'w1', clientId: 'c1', clientName: 'Sara Khan', kind: 'chat', state: 'working', stage: 'reading', messageCount: 4, etaMinutes: 1, startedAt: Date.now(), settledAt: null };
  const answer = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  await context.route((u) => u.pathname === '/api/processing', (route) => route.fulfill(answer(state.working ? { items: [item], working: 1 } : { items: [], working: 0 })));
  const brief = (concerns: string[]) => ({ clientName: 'Sara Khan', empty: false, openPromises: [], needsConfirmation: [], keyPeople: [], personalNotes: [], concerns, relatedNotes: [] });
  await context.route((u) => u.pathname === '/api/clients/c1/brief', (route) => { state.briefs += 1; return route.fulfill(answer(brief(state.working ? ['Wants the larger unit'] : ['Wants the larger unit', 'Needs delivery before the holidays']))); });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await open(page, stub, '/app?client=c1');

  // 26. the client page
  const line = page.getByTestId('wa-reading');
  await expect(line).toHaveText('Reading 4 new messages');
  expect(await line.evaluate((el) => getComputedStyle(el).color), 'calm: not the alert colour').not.toBe(ALERT);
  await expect(page.getByRole('alert')).toHaveCount(0);
  expect(await marks(page)).toEqual([]);
  stub.read = { read: 0, waiting: 0 }; // they were handed over once; a later read finds nothing new
  await line.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await shot(page, 'p94-26-client-reading-new-messages');

  // 27. the brief
  await page.getByRole('button', { name: 'Pre-meeting brief' }).click();
  const onBrief = page.getByTestId('wa-reading-brief');
  await expect(onBrief).toHaveText('Reading 4 new messages. This brief will update when it is done.');
  await expect(page.getByText('Needs delivery before the holidays')).toHaveCount(0);
  expect(state.briefs).toBe(1);
  await onBrief.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await shot(page, 'p94-27-brief-reading-new-messages');

  // done: both lines go, and the brief is read again and shows the new detail
  state.working = false;
  await expect(line).toHaveCount(0, { timeout: 20_000 });
  await expect(onBrief).toHaveCount(0);
  await expect(page.getByText('Needs delivery before the holidays')).toBeVisible();
  expect(state.briefs).toBe(2);
});

test('390px: one new message reads "Reading 1 new message"', async ({ page, context }) => {
  const stub = connectStub({ status: connected({ following: 3, history: { state: 'done', progress: null } }), read: { read: 1, waiting: 0 } });
  await stubApi(context);
  await stubConnect(context, stub);
  await open(page, stub, '/app?client=c1');
  await expect(page.getByTestId('wa-reading')).toHaveText('Reading 1 new message');
});

test('switched off: a client page asks nothing of the connection', async ({ page, context }) => {
  const stub = connectStub({ status: null });
  await stubApi(context);
  await stubConnect(context, stub);
  await page.goto('/app?client=c1');
  await expect(page.getByRole('heading', { level: 1, name: 'Sara Khan' })).toBeVisible();
  await page.waitForLoadState('networkidle');
  expect(stub.calls.filter((c) => c.path === '/read')).toEqual([]);
  await expect(page.getByTestId('connect-window-notice')).toHaveCount(0);
});
