import { test, expect, type Page, type BrowserContext, type Route } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { stubApi } from './fixtures/app-api.js';
import { audit } from './fixtures/brand-audit.js';

/**
 * [P101 · owner, Prompt 96, 22 Dec] "Add a chat, an email or a call" at 390px, the API stubbed: the email flow (paste,
 * who is the client, confirm) from a client's page, and the call flow with "Speaker 1 / Speaker 2" (name the speakers,
 * the client, yourself, the date, confirm) from + New client; then "Is this the same person?", "Is this an email or a
 * call?", an item that is longer than one item can be, the client page with an Email and a Call (each with the messages
 * it used), and a call waiting for messages. No screen scrolls sideways, and each is held to the brand guard. A
 * full-page picture of every step is saved for the owner's review (not committed). Every person here is invented.
 */
test.use({ serviceWorkers: 'block', viewport: { width: 390, height: 844 } });

const SHOTS = process.env.SHOTS_DIR ?? '/Users/wabil/Tovira-p96b-2026-12-22/screenshots';
mkdirSync(SHOTS, { recursive: true });
const json = (status: number, body: unknown) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });
const DAY = 86_400_000;

async function shot(page: Page, name: string): Promise<void> {
  await page.waitForTimeout(350); // a sheet's slide-in
  await page.evaluate(() => document.fonts.ready);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${name}: no sideways scroll`).toBeLessThanOrEqual(0);
  const a = await audit(page);
  expect({ ...a, inkCards: a.inkCards.length > 1 ? a.inkCards : [] }, `${name}: the brand guard`).toEqual({ oldColours: [], fonts: [], yellow: [], status: [], bubbles: [], inkCards: [], contrast: [], small: [] });
  await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
}

const EMAIL_TEXT = [
  'From: Layla Haddad <layla@haddad.example>', 'To: Sam Karimi <sam@karimi.example>', 'Cc: Omar Aziz <omar@aziz.example>', 'Date: Tue, 1 Dec 2026 09:15', 'Subject: Revised quote', '',
  'Hello Sam, could you send the revised quote before Thursday? We need delivery before March.',
].join('\n');
const CALL_TEXT = ['Speaker 1: Thanks for making time today.', 'Speaker 2: Of course. We need delivery before March.', 'Speaker 1: I will send the revised quote on Thursday.', 'Speaker 2: Karim will sign once he has seen it.', 'Speaker 1: Understood.'].join('\n');
const EMAIL = {
  kind: 'email', questions: [{ kind: 'client' }],
  participants: [
    { key: 'layla@haddad.example', name: 'Layla Haddad', email: 'layla@haddad.example', wrote: true, copiedOnly: false, isYou: false },
    { key: 'sam@karimi.example', name: 'Sam Karimi', email: 'sam@karimi.example', wrote: true, copiedOnly: false, isYou: true },
    { key: 'omar@aziz.example', name: 'Omar Aziz', email: 'omar@aziz.example', wrote: false, copiedOnly: true, isYou: false },
  ],
  emails: [
    { index: 0, from: 'Layla Haddad', sentAt: '2026-12-01T09:15', subject: 'Revised quote', forwarded: false },
    { index: 1, from: 'Sam Karimi', sentAt: '2026-12-01T11:40', subject: 'Re: Revised quote', forwarded: false },
    { index: 2, from: 'Layla Haddad', sentAt: '2026-12-02T08:05', subject: 'Re: Revised quote', forwarded: false },
  ],
  attachments: ['revised-quote-v2.pdf'], messages: 3, messagesLeft: 10_000, line: 'This will use about 3 messages. You have 10,000 left.',
};
const CALL = {
  kind: 'call_transcript', questions: [{ kind: 'speakers', labels: ['Speaker 1', 'Speaker 2'] }, { kind: 'client' }, { kind: 'rep' }, { kind: 'date' }],
  speakers: [{ label: 'Speaker 1', generic: true, turns: 3 }, { label: 'Speaker 2', generic: true, turns: 2 }],
  callDate: null, callStartTime: null, messages: 5, messagesLeft: 2, line: 'This will use about 5 messages. You have 2 left.', notEnough: true,
};
const TOO_LONG = 'This is longer than Tovira can read in one go. Your text is still here. Split it into two or more parts and add each one.';

interface State {
  clients: Array<{ id: string; name: string }>;
  processing: unknown[];
  previews: Array<{ meta: Record<string, unknown>; text: string }>;
  adds: Array<Record<string, unknown>>;
}
const client = (c: { id: string; name: string }) => ({ ...c, phone: null, createdAt: Date.now() - 30 * DAY, leadStatus: null, outcome: 'open', outcomeSource: null, outcomeChangedAt: null });
const metaOf = (route: Route): Record<string, unknown> => JSON.parse(decodeURIComponent(route.request().headers()['x-tovira-source'] ?? '%7B%7D')) as Record<string, unknown>;

async function stubSources(context: BrowserContext, state: State): Promise<void> {
  await stubApi(context);
  // registered after stubApi, so these answer first
  await context.route('**/api/clients', (route) => (route.request().method() === 'GET' ? route.fulfill(json(200, { clients: state.clients.map(client) })) : route.fallback()));
  await context.route('**/api/processing', (route) => route.fulfill(json(200, { items: state.processing, working: 0 })));
  await context.route((u) => /^\/api\/clients\/c\d+\//.test(u.pathname) || u.pathname.startsWith('/api/receipts/'), (route) => {
    const p = new URL(route.request().url()).pathname;
    const c1 = p.startsWith('/api/clients/c1/');
    if (p.endsWith('/overview')) {
      return route.fulfill(json(200, {
        caresAbout: [], lastMessageAt: c1 ? '2026-12-03T14:05' : null, openPromises: 0, overduePromises: 0,
        wants: { summary: null, listLine: null, budgets: [], items: [] }, promises: [], nextMeeting: null, meetingsCount: 0, statusSuggestion: null,
        conversations: c1 ? [
          { noteId: 'n-email', kind: 'email', messageCount: 3, lastAt: '2026-12-02T08:05', createdAt: Date.parse('2026-12-02T09:00:00Z'), messagesUsed: 12 },
          { noteId: 'n-call', kind: 'call', messageCount: 5, lastAt: '2026-12-03T14:05', createdAt: Date.parse('2026-12-03T15:00:00Z'), messagesUsed: 1 },
        ] : [],
      }));
    }
    if (p.endsWith('/notes')) {
      return route.fulfill(json(200, { notes: c1 ? [
        { id: 'n-email', source: 'email', rawText: 'Hello Sam', status: 'extracted', extractionState: 'done', createdAt: Date.parse('2026-12-02T09:00:00Z') },
        { id: 'n-call', source: 'call_transcript', rawText: 'Thanks for making time today.', status: 'extracted', extractionState: 'done', createdAt: Date.parse('2026-12-03T15:00:00Z') },
      ] : [] }));
    }
    if (p.endsWith('/stakeholders')) return route.fulfill(json(200, { people: [] }));
    if (p.endsWith('/pointers')) return route.fulfill(json(200, { pointers: [], disclosure: null }));
    return route.fulfill(json(404, {}));
  });
  await context.route('**/api/sources/preview', (route) => {
    const text = route.request().postData() ?? '';
    const meta = metaOf(route);
    state.previews.push({ meta, text });
    if (text.startsWith('LONG')) return route.fulfill(json(413, { error: 'item_too_long', message: TOO_LONG, maxChars: 420_000, kind: 'call_transcript' }));
    if (text.startsWith('From:')) return route.fulfill(json(200, EMAIL));
    if (text.startsWith('Speaker 1:') || meta.kind === 'call_transcript') return route.fulfill(json(200, CALL));
    return route.fulfill(json(200, { kind: 'unsure', questions: [{ kind: 'what' }], message: 'Tovira could not tell what this is. Is it an email or a call?' }));
  });
  await context.route('**/api/sources', (route) => {
    const meta = metaOf(route);
    state.adds.push(meta);
    if (meta.clientKey) {
      state.processing = [{ noteId: 'n-new', clientId: 'c1', clientName: 'Layla Haddad', kind: 'email', state: 'working', stage: 'reading', messageCount: 3, etaMinutes: 1, startedAt: Date.now(), settledAt: null }];
      return route.fulfill(json(201, { note: { id: 'n-new', source: 'email', clientId: 'c1' }, clientId: 'c1', clientName: 'Layla Haddad', messages: 3, added: 3, skipped: 0 }));
    }
    // the call: the same name as a client the rep already has is a question, never a join
    if (!meta.samePerson) return route.fulfill(json(409, { error: 'same_person', message: 'Is this the same person?', candidates: [{ id: 'c1', name: 'Layla Haddad', company: 'Haddad Trading' }], defaultAnswer: 'new' }));
    state.clients = [{ id: 'c9', name: 'Layla Haddad' }, ...state.clients];
    state.processing = [{ noteId: 'n-call-new', clientId: 'c9', clientName: 'Layla Haddad', kind: 'call', state: 'held', hold: 'messages', messageCount: 5, startedAt: Date.now(), settledAt: null }];
    return route.fulfill(json(201, { note: { id: 'n-call-new', source: 'call_transcript', clientId: 'c9' }, clientId: 'c9', clientName: 'Layla Haddad', messages: 5, added: 5, skipped: 0, waiting: true }));
  });
}
const fresh = (): State => ({ clients: [{ id: 'c1', name: 'Layla Haddad' }, { id: 'c2', name: 'Karim Haddad' }], processing: [], previews: [], adds: [] });
const flow = (page: Page) => page.getByTestId('add-source');
const next = (page: Page) => flow(page).getByRole('button', { name: 'Continue' }).click();

test('an email thread, from a client\'s page: paste, who is the client, confirm', async ({ page, context }) => {
  const state = fresh();
  await stubSources(context, state);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/app');
  await page.getByRole('button', { name: 'Open Layla Haddad' }).click();
  await page.getByRole('button', { name: '+ Add note' }).click();
  await expect(page.getByRole('button', { name: /^Import a WhatsApp chat/ })).toHaveCount(0);
  await page.getByRole('button', { name: /^Add a chat, an email or a call/ }).click();
  await expect(flow(page).getByRole('heading', { name: 'Add a chat, an email or a call' })).toBeVisible();
  await expect(flow(page).getByLabel('Upload a file')).toHaveAttribute('accept', '.txt,.eml,.msg,.pdf,.vtt,.srt,.docx,.zip');
  await flow(page).getByLabel('Paste it here').fill(EMAIL_TEXT);
  await shot(page, '01-add-source');

  await next(page);
  await expect(flow(page).getByRole('heading', { name: 'Who is the client?' })).toBeVisible();
  expect(state.previews[0]).toEqual({ meta: { clientId: 'c1' }, text: EMAIL_TEXT });
  await expect(flow(page).getByRole('radio', { name: /^Omar Aziz/ })).toBeDisabled(); // copied in: cannot be the client
  await expect(flow(page).getByRole('radio', { name: /^Omar Aziz/ })).toContainText('Copied in');
  await flow(page).getByRole('radio', { name: /^Layla Haddad/ }).click();
  await shot(page, '02-email-who-is-client');

  await next(page);
  await expect(flow(page).getByTestId('source-found')).toHaveText('3 emails from Layla Haddad and Sam Karimi');
  await expect(flow(page).getByTestId('source-attachments')).toContainText('revised-quote-v2.pdf');
  await expect(flow(page).getByTestId('source-attachments')).toContainText('Attachments are not read.');
  await expect(flow(page).getByTestId('source-uses')).toHaveText('This will use about 3 messages. You have 10,000 left.');
  await expect(flow(page).getByRole('button', { name: 'Add', exact: true })).toBeDisabled();
  await flow(page).getByRole('checkbox').check();
  await shot(page, '03-email-confirm');

  await flow(page).getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.getByTestId('processing-toast')).toHaveText('Analysing your email with Layla Haddad…');
  await expect(page.getByText('Tovira is analysing this email.')).toBeVisible();
  expect(state.adds).toEqual([{ clientId: 'c1', consent: true, clientKey: 'layla@haddad.example' }]);
  expect(await page.locator('body').innerText()).not.toMatch(/AED|USD|\$\s?\d|—/);
});

test('a call with "Speaker 1 / Speaker 2", from + New client: speakers, client, you, date, confirm; the same name is a question; it waits for messages', async ({ page, context }) => {
  const state = fresh();
  await stubSources(context, state);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/app');
  await page.getByTestId('clients-page').getByTestId('page-header').getByRole('button', { name: '+ New client' }).click();
  await expect(page.getByRole('button', { name: /^Import a WhatsApp chat/ })).toBeVisible(); // every option the sheet had stays
  await page.getByRole('button', { name: /^Add an email or a call/ }).click();
  await flow(page).getByLabel('Paste it here').fill(CALL_TEXT);
  await next(page);

  await expect(flow(page).getByRole('heading', { name: 'Who is speaking?' })).toBeVisible();
  await flow(page).getByLabel('Speaker 1 is…').fill('Speaker 1');
  await flow(page).getByLabel('Speaker 2 is…').fill('Layla Haddad');
  await next(page); // a placeholder is not a name
  await expect(flow(page).getByRole('alert')).toHaveText('Give each speaker their real name. A placeholder such as "Speaker 1" is not a name.');
  await flow(page).getByLabel('Speaker 1 is…').fill('Sam Karimi');
  await shot(page, '04-call-name-speakers');

  await next(page);
  await expect(flow(page).getByRole('heading', { name: 'Who is the client?' })).toBeVisible();
  await flow(page).getByRole('radio', { name: /^Layla Haddad/ }).click();
  await shot(page, '05-call-who-is-client');

  await next(page);
  await expect(flow(page).getByRole('heading', { name: 'Which one is you?' })).toBeVisible();
  await expect(flow(page).getByRole('radio')).toHaveCount(1); // the same list, without the client
  await flow(page).getByRole('radio', { name: /^Sam Karimi/ }).click();
  await shot(page, '06-call-which-is-you');

  await next(page);
  await expect(flow(page).getByRole('heading', { name: 'When was the call?' })).toBeVisible();
  await expect(flow(page)).toContainText('Tovira never guesses a date.');
  await expect(flow(page).getByLabel('Date of the call')).toHaveValue('');
  await flow(page).getByLabel('Date of the call').fill('2026-12-03');
  await flow(page).getByLabel('Start time (optional)').fill('14:00');
  await shot(page, '07-call-date');

  await next(page);
  await expect(flow(page).getByTestId('source-found')).toHaveText('5 turns, 2 speakers');
  await expect(flow(page).getByTestId('source-uses')).toHaveText('This will use about 5 messages. You have 2 left.');
  await expect(flow(page).getByTestId('source-will-wait')).toHaveText('You do not have enough messages left, so this will wait. Nothing is lost.');
  await flow(page).getByRole('checkbox').check();
  await shot(page, '08-call-confirm');

  await flow(page).getByRole('button', { name: 'Add', exact: true }).click();
  await expect(flow(page).getByRole('heading', { name: 'Is this the same person?' })).toBeVisible();
  await expect(flow(page).getByRole('radio', { name: 'No, a new client' })).toHaveAttribute('aria-checked', 'true');
  await expect(flow(page).getByRole('radio', { name: /^Yes, Layla Haddad/ })).toHaveAttribute('aria-checked', 'false');
  await shot(page, '09-same-person');

  await next(page);
  await expect(page.getByTestId('processing-toast')).toHaveText('Saved for Layla Haddad. It is waiting for messages.');
  expect(state.adds[1]).toEqual({
    consent: true, speakerNames: { 'Speaker 1': 'Sam Karimi', 'Speaker 2': 'Layla Haddad' }, clientSpeaker: 'Speaker 2', repSpeaker: 'Speaker 1', callDate: '2026-12-03', callStartTime: '14:00', samePerson: 'new',
  });
  // the new client's page: the call is saved and waits, with what it needs, in messages
  const card = page.getByTestId('processing-n-call-new');
  await expect(card).toContainText('Waiting for messages: add messages to read this call');
  await expect(card.getByTestId('processing-uses')).toHaveText('This call uses 5 messages.');
  await page.waitForTimeout(6200); // the toast leaves
  await shot(page, '13-processing-waiting');
});

test('Tovira cannot tell what it is: one question; and an item longer than one item can be keeps its text', async ({ page, context }) => {
  const state = fresh();
  await stubSources(context, state);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/app');
  await page.getByTestId('clients-page').getByTestId('page-header').getByRole('button', { name: '+ New client' }).click();
  await page.getByRole('button', { name: /^Add an email or a call/ }).click();
  await flow(page).getByLabel('Paste it here').fill('Notes from Tuesday. Layla wants delivery before March. Karim signs.');
  await next(page);
  await expect(flow(page).getByRole('heading', { name: 'Is this an email or a call?' })).toBeVisible();
  await expect(flow(page).getByRole('button', { name: 'An email' })).toBeVisible();
  await expect(flow(page).getByRole('button', { name: 'A call' })).toBeVisible();
  await shot(page, '10-unsure');
  await flow(page).getByRole('button', { name: 'A call' }).click();
  await expect(flow(page).getByRole('heading', { name: 'Who is speaking?' })).toBeVisible();
  expect(state.previews[1]!.meta).toEqual({ kind: 'call_transcript' });

  await flow(page).getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('button', { name: /^Add an email or a call/ }).click();
  const long = `LONG ${'Layla said the same thing again. '.repeat(40)}`;
  await flow(page).getByLabel('Paste it here').fill(long);
  await next(page);
  await expect(flow(page).getByTestId('source-problem')).toHaveText(TOO_LONG);
  await expect(flow(page).getByLabel('Paste it here')).toHaveValue(long); // the text is still here
  await shot(page, '11-too-long');
});

test('the client page: an Email and a Call, each labelled, each with the messages it used', async ({ page, context }) => {
  const state = fresh();
  await stubSources(context, state);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/app');
  await page.getByRole('button', { name: 'Open Layla Haddad' }).click();
  const section = page.getByTestId('section-conversations');
  await expect(page.getByTestId('section-conversations-summary')).toContainText('1 Email · 1 Call');
  if ((await section.getAttribute('data-open')) === null) await section.getByRole('button').first().click();
  await expect(section.getByRole('button', { name: /^Call · 3 Dec 2026 · 5 turns · used 1 message/ })).toBeVisible();
  await expect(section.getByRole('button', { name: /^Email · 2 Dec 2026 · 3 emails · used 12 messages/ })).toBeVisible();
  await section.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await shot(page, '12-client-page-labels');
});
