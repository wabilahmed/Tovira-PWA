import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from './App.js';

// [P91 · owner, 28 Nov] The annual tests moved to monthly in P90-3 are restored as they were, and run with the annual
// switch turned on here, so the annual path stays covered whatever the app shows. The hidden state is pinned in
// billing/annual-hidden-p90.test.tsx.
vi.mock('./billing/plans.js', async (importOriginal) => ({ ...(await importOriginal<typeof import('./billing/plans.js')>()), ANNUAL_AVAILABLE: true }));

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

/** Route fetch by URL substring; first match wins. */
function routeFetch(routes: Array<[string, () => Response]>): void {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      for (const [pattern, make] of routes) if (url.includes(pattern)) return make();
      return json(404, {});
    }),
  );
}

const SESSION = { user: { id: 'u1', email: 'rep@example.com', referralCode: 'r1', emailVerified: true } };
// An unverified variant to exercise the soft-verification banner (EMAIL-VERIFY).
const SESSION_UNVERIFIED = { user: { ...SESSION.user, emailVerified: false } };
const NOT_SEEDED = {
  hasClient: false, hasNote: false, briefReachable: false, seeded: false, bookScanReady: false,
  nextStep: 'Export a chat.',
  seeding: { primary: 'whatsapp_export', requiresPasteEntry: false, steps: { android: ['share'], ios: ['files'] } },
  fallbacks: [{ kind: 'voice_note', label: 'Record a note' }],
};
const SCAN = {
  isEmpty: false, message: null, invitation: 'Export your next chat.',
  items: [{ kind: 'unanswered_question', clientId: 'c1', clientName: 'Sara Lee', headline: 'Sara Lee asked something', receipt: { quote: 'Can you do bulk pricing?', date: '2026-01-16' }, framing: 'worth_checking' }],
};

afterEach(() => vi.unstubAllGlobals());

describe('<App> integration', () => {
  it('shows the login screen when unauthenticated (401 from /me)', async () => {
    routeFetch([['/me', () => json(401, { error: 'unauthorized' })]]);
    render(<App />);
    expect(await screen.findByRole('button', { name: /log in/i })).toBeInTheDocument();
  });

  // POSITIVE: filling the form and logging in reaches the authed shell.
  it('logs in and enters the app (API integration)', async () => {
    routeFetch([
      ['/auth/login', () => json(200, SESSION)],
      ['/me', () => json(401, {})],
      ['onboarding', () => json(200, NOT_SEEDED)],
      ['/clients', () => json(200, { clients: [] })],
    ]);
    const user = userEvent.setup();
    render(<App />);
    await user.type(await screen.findByLabelText(/email/i), 'rep@example.com');
    await user.type(screen.getByLabelText(/password/i), 'password123');
    await user.click(screen.getByRole('button', { name: /log in/i }));
    // [P39 · owner] the email no longer shows on every page (it moved to More → Account): the Clients heading is the loaded signal.
    expect(await screen.findByRole('heading', { name: 'Clients' })).toBeInTheDocument();
  });

  // POSITIVE: the Sign up toggle switches mode and creates an account.
  it('toggles to Sign up, creates an account, and enters the app (API integration)', async () => {
    let signupCalled = false;
    routeFetch([
      ['/version', () => json(200, { signupEnabled: true })], // [INV-12] signup link shows only when enabled
      ['/auth/signup', () => { signupCalled = true; return json(201, SESSION); }],
      ['/me', () => json(401, {})],
      ['onboarding', () => json(200, NOT_SEEDED)],
      ['/clients', () => json(200, { clients: [] })],
    ]);
    const user = userEvent.setup();
    render(<App />);
    await user.click(await screen.findByRole('button', { name: /need an account\? sign up/i }));
    expect(screen.getByRole('button', { name: /create account/i })).toBeInTheDocument();
    await user.type(screen.getByLabelText(/email/i), 'new@example.com');
    await user.type(screen.getByLabelText(/password/i), 'password123');
    // [P5-4] consent is required — the button is disabled until the terms are accepted.
    expect(screen.getByRole('button', { name: /create account/i })).toBeDisabled();
    await user.click(screen.getByLabelText(/accept terms/i));
    await user.click(screen.getByRole('button', { name: /create account/i }));
    // [P39 · owner] the email no longer shows on every page (it moved to More → Account): the Clients heading is the loaded signal.
    expect(await screen.findByRole('heading', { name: 'Clients' })).toBeInTheDocument();
    expect(signupCalled).toBe(true);
  });

  // NEGATIVE: a rejected signup shows the server's message and stays on the form.
  it('shows an error when signup is rejected (duplicate email)', async () => {
    routeFetch([
      ['/version', () => json(200, { signupEnabled: true })], // [INV-12] signup link shows only when enabled
      ['/auth/signup', () => json(409, { error: 'email_in_use', message: 'That email is already registered.' })],
      ['/me', () => json(401, {})],
    ]);
    const user = userEvent.setup();
    render(<App />);
    await user.click(await screen.findByRole('button', { name: /need an account\? sign up/i }));
    await user.type(screen.getByLabelText(/email/i), 'dup@example.com');
    await user.type(screen.getByLabelText(/password/i), 'password123');
    await user.click(screen.getByLabelText(/accept terms/i));
    await user.click(screen.getByRole('button', { name: /create account/i }));
    expect(await screen.findByText(/already registered/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /create account/i })).toBeInTheDocument(); // still on the form
  });

  it('renders the authed shell with a Get started nav when not yet seeded', async () => {
    routeFetch([
      ['book-scan', () => json(200, SCAN)],
      ['onboarding', () => json(200, NOT_SEEDED)],
      ['/me', () => json(200, SESSION)],
      ['/clients', () => json(200, { clients: [] })],
    ]);
    render(<App />);
    // [P39 · owner] the email no longer shows on every page (it moved to More → Account): the Clients heading is the loaded signal.
    expect(await screen.findByRole('heading', { name: 'Clients' })).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: /get started/i })).toBeInTheDocument();
  });

  // [EMAIL-VERIFY] an unverified account gets the quiet, dismissible nudge — and
  // still lands in the full app (verification never gates access).
  it('shows the confirm-email banner for an unverified account and can dismiss it', async () => {
    routeFetch([
      ['book-scan', () => json(200, SCAN)],
      ['onboarding', () => json(200, NOT_SEEDED)],
      ['/me', () => json(200, SESSION_UNVERIFIED)],
      ['/clients', () => json(200, { clients: [] })],
    ]);
    const user = userEvent.setup();
    render(<App />);
    expect(await screen.findByText(/confirm your email so we can reach you/i)).toBeInTheDocument();
    // Full app is still reachable — the banner blocks nothing.
    // [P39 · owner] the email no longer shows on every page (it moved to More → Account): the Clients heading is the loaded signal.
    expect(screen.getByRole('heading', { name: 'Clients' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /dismiss/i }));
    expect(screen.queryByText(/confirm your email so we can reach you/i)).not.toBeInTheDocument();
  });

  // [LOCKED-EMBEDDED] the embedded brief surface shows the shared Locked state on
  // a 402 (not empty/error), and its plan buttons start checkout.
  // [P96 · owner, Prompt 91, 30 Nov] moved: the Locked card has one action, "Choose your plan", which opens the
  // Subscription screen and its picker; checkout starts only from the picker's "Subscribe", for the plan and the number
  // chosen (it used to expect subscribe-monthly and subscribe-annual buttons, and the annual one calling
  // /billing/checkout straight away).
  it('renders <Locked> on the brief surface when the trial has lapsed', async () => {
    routeFetch([
      ['/billing/status', () => json(200, { entitled: false, status: 'trial_expired', trialEndsAt: 0 })],
      ['/clients/c1/brief', () => json(402, { error: 'payment_required' })],
      ['/clients/c1/notes', () => json(200, { notes: [] })],
      ['/clients/c1/stakeholders', () => json(200, { people: [] })],
      ['/clients/c1/images', () => json(200, { images: [] })],
      ['/billing/checkout', () => json(200, { url: 'https://checkout.stripe.test/x' })],
      ['book-scan', () => json(200, SCAN)],
      ['onboarding', () => json(200, NOT_SEEDED)],
      ['/me', () => json(200, SESSION)],
      ['/clients', () => json(200, { clients: [{ id: 'c1', name: 'Meridian', createdAt: 1 }] })],
    ]);
    const user = userEvent.setup();
    render(<App />);
    await user.click(await screen.findByRole('button', { name: /meridian/i })); // open the client
    await user.click(await screen.findByRole('button', { name: /pre-meeting brief/i }));
    expect(await screen.findByText(/your trial has ended/i)).toBeInTheDocument();
    const checkouts = (): unknown[][] => (globalThis.fetch as unknown as { mock: { calls: unknown[][] } }).mock.calls.filter((c) => String(c[0]).includes('/billing/checkout'));
    // The Locked card names one price, "From $22 a month", and offers no plan button of its own.
    expect(screen.getByTestId('subscribe-from')).toHaveTextContent('From $22 a month');
    expect(screen.queryByTestId('subscribe-monthly')).toBeNull();
    expect(screen.queryByTestId('subscribe-annual')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Choose your plan' }));
    // It opens the Subscription screen and its picker; nothing has gone to Stripe yet.
    const subscription = await screen.findByTestId('subscription');
    expect(await within(subscription).findByTestId('plan-picker')).toBeInTheDocument();
    expect((within(subscription).getByTestId('plan-messages') as HTMLInputElement).value).toBe('10,000');
    expect(within(subscription).getByTestId('plan-price')).toHaveTextContent('$49 a month');
    expect(checkouts()).toHaveLength(0);
    // The picker's Subscribe starts checkout for the plan and the number chosen.
    await user.click(within(subscription).getByRole('button', { name: 'Subscribe' }));
    await waitFor(() => expect(checkouts()).toHaveLength(1));
    const init = checkouts()[0]![1] as RequestInit;
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual({ plan: 'monthly', messages: 10_000 });
  });

  it('navigates to the Promises tracker and renders open promises (API integration)', async () => {
    routeFetch([
      ['/confirmations', () => json(200, { promises: [] })],
      ['/promises', () => json(200, { promises: [{ id: 'p1', clientId: 'c1', text: 'send the revised quote', owner: 'rep', dueDate: '2026-08-01', dueRaw: null, confidence: 'high', done: false, confirmed: true }] })],
      ['onboarding', () => json(200, NOT_SEEDED)],
      ['/me', () => json(200, SESSION)],
      ['/clients', () => json(200, { clients: [] })],
    ]);
    const user = userEvent.setup();
    render(<App />);
    await user.click(await screen.findByRole('button', { name: /^more$/i })); // overflow section
    await user.click(await screen.findByRole('button', { name: /promises/i }));
    expect(await screen.findByText(/send the revised quote/i)).toBeInTheDocument();
  });

  it('navigates to Today and renders the ranked actions (API integration)', async () => {
    routeFetch([
      ['/hero/status', () => json(200, { unlocked: false, counts: { clients: 1, notes: 1 }, needed: { clients: 4, notes: 19 }, message: 'warming up' })],
      ['/hero/patterns', () => json(200, { patterns: [] })],
      ['/hero/risk', () => json(200, { atRisk: [] })],
      ['/today', () => json(200, { actions: [{ kind: 'cold', priority: 1, text: 'Nudge Meridian — quiet 3 weeks', clientId: 'c1' }] })],
      ['onboarding', () => json(200, NOT_SEEDED)],
      ['/me', () => json(200, SESSION)],
      ['/clients', () => json(200, { clients: [] })],
    ]);
    const user = userEvent.setup();
    render(<App />);
    await user.click(await screen.findByRole('button', { name: /today/i }));
    expect(await screen.findByText(/nudge meridian/i)).toBeInTheDocument();
  });

  it('navigates to Alerts and renders notifications + cold list (API integration)', async () => {
    routeFetch([
      ['/notifications', () => json(200, { notifications: [{ id: 'n1', type: 'going_cold', clientId: 'c1', title: 'Meridian has gone quiet', body: 'No contact in 30 days.', read: false, createdAt: 1 }] })],
      ['/cold', () => json(200, { clients: [{ id: 'c1', name: 'Meridian', createdAt: 1, lastTouchedAt: 1 }] })],
      ['onboarding', () => json(200, NOT_SEEDED)],
      ['/me', () => json(200, SESSION)],
      ['/clients', () => json(200, { clients: [] })],
    ]);
    const user = userEvent.setup();
    render(<App />);
    await user.click(await screen.findByRole('button', { name: /^more$/i })); // overflow section
    await user.click(await screen.findByRole('button', { name: /alerts/i }));
    expect(await screen.findByText(/meridian has gone quiet/i)).toBeInTheDocument();
  });

  it('navigates to Meetings and lists them (API integration)', async () => {
    routeFetch([
      ['/meetings', () => json(200, { meetings: [{ id: 'm1', clientId: 'c1', datetime: '2026-08-01T15:00', datetimeRaw: 'Tue 3pm', title: 'Kickoff', confirmed: true, createdAt: 1 }] })],
      ['onboarding', () => json(200, NOT_SEEDED)],
      ['/me', () => json(200, SESSION)],
      ['/clients', () => json(200, { clients: [{ id: 'c1', name: 'Acme', createdAt: 1 }] })],
    ]);
    const user = userEvent.setup();
    render(<App />);
    await user.click(await screen.findByRole('button', { name: /^more$/i })); // overflow section
    await user.click(await screen.findByRole('button', { name: /meetings/i }));
    expect(await screen.findByText(/kickoff with acme/i)).toBeInTheDocument();
  });

  it('navigates to Settings and renders the plan status (API integration)', async () => {
    routeFetch([
      ['/billing/status', () => json(200, { entitled: true, status: 'active', trialEndsAt: 0 })],
      ['onboarding', () => json(200, NOT_SEEDED)],
      ['/me', () => json(200, SESSION)],
      ['/clients', () => json(200, { clients: [] })],
    ]);
    const user = userEvent.setup();
    render(<App />);
    await user.click(await screen.findByRole('button', { name: /^more$/i })); // overflow section
    await user.click(await screen.findByRole('button', { name: /^settings$/i }));
    // [P39 · owner] Settings → Subscription (the plan) and Settings → Account (the data) are their own pages now.
    await user.click(await screen.findByRole('button', { name: 'Subscription' }));
    expect(await screen.findByText(/you're subscribed/i)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Back to Settings' }));
    await user.click(await screen.findByRole('button', { name: 'Account' }));
    expect(await screen.findByRole('button', { name: /delete my account/i })).toBeInTheDocument();
  });

  // [P39-7 · owner] Ask became Find: tap a fixed question, get the answer with its receipt (was: type a question).
  it('navigates to Find and answers a fixed question with receipts (API integration)', async () => {
    routeFetch([
      ['/find/missed-promises', () => json(200, { query: 'missed-promises', count: 1, footnote: null, items: [
        { clientId: 'c1', clientName: 'Ahmed', line: 'Send the price list', meta: 'Due 1 Oct', overdue: true, owner: 'rep', tags: ['Yours'], receipt: { quote: "I'll send the price list", at: '2026-09-20T10:00', noteId: 'n1', clientId: 'c1', sender: 'Rep' } },
      ] })],
      ['onboarding', () => json(200, NOT_SEEDED)],
      ['/me', () => json(200, SESSION)],
      ['/clients', () => json(200, { clients: [] })],
    ]);
    const user = userEvent.setup();
    render(<App />);
    await user.click(await screen.findByRole('button', { name: /^find$/i })); // the nav tab
    expect(screen.queryByLabelText(/your question/i)).toBeNull(); // no free text
    await user.click(await screen.findByRole('button', { name: 'Missed promises' }));
    const page = await screen.findByTestId('find-result');
    expect(await within(page).findByText('1 missed promise')).toBeInTheDocument();
    expect(within(page).getByText('Send the price list')).toBeInTheDocument();
    expect(await within(page).findByText("I'll send the price list")).toBeInTheDocument();
  });

  // Responsive: at ≥1180px the shell is a sidebar, not the mobile tab bar.
  it('renders the desktop sidebar layout at ≥1180px', async () => {
    vi.stubGlobal('matchMedia', (q: string) => ({
      matches: true, media: q, onchange: null,
      addEventListener: vi.fn(), removeEventListener: vi.fn(),
      addListener: vi.fn(), removeListener: vi.fn(), dispatchEvent: vi.fn(),
    }));
    routeFetch([
      ['book-scan', () => json(200, SCAN)],
      ['onboarding', () => json(200, NOT_SEEDED)],
      ['/me', () => json(200, SESSION)],
      ['/clients', () => json(200, { clients: [] })],
    ]);
    render(<App />);
    expect(await screen.findByRole('complementary', { name: /sections/i })).toHaveTextContent('Tovira');
    expect(screen.queryByRole('button', { name: /^more$/i })).toBeNull(); // no mobile tab bar
    expect(screen.getByText(/select a client to open their book/i)).toBeInTheDocument(); // split placeholder
  });

  it('navigates to the Book Scan and renders its findings (API integration)', async () => {
    routeFetch([
      ['book-scan', () => json(200, SCAN)],
      ['onboarding', () => json(200, NOT_SEEDED)],
      ['/me', () => json(200, SESSION)],
      ['/clients', () => json(200, { clients: [] })],
    ]);
    const user = userEvent.setup();
    render(<App />);
    await user.click(await screen.findByRole('button', { name: /book scan/i }));
    expect(await screen.findByText(/asked something/i)).toBeInTheDocument();
    expect(screen.getByText(/bulk pricing/i)).toBeInTheDocument();
  });
});

describe('[AUDIT item 6] email-confirm banner is not duplicated', () => {
  it('shows exactly one "Confirm your email" banner on the Settings view', async () => {
    routeFetch([
      ['/billing/status', () => json(200, { entitled: true, status: 'trialing', trialEndsAt: Date.now() + 9e8, billingState: 'active' })],
      ['/allowance/status', () => json(200, { messagesAllowance: 10_000, messagesUsed: 1000, messagesTotal: 10_000, messagesLeft: 9000, packMessagesLeft: 0, lastTopupMessages: null, exhausted: false, resetAt: null, canTopUp: false, options: [], custom: null })],
      ['onboarding', () => json(200, NOT_SEEDED)],
      ['/me', () => json(200, SESSION_UNVERIFIED)],
      ['/clients', () => json(200, { clients: [] })],
    ]);
    const user = userEvent.setup();
    render(<App />);
    await user.click(await screen.findByRole('button', { name: /^more$/i }));
    await user.click(await screen.findByRole('button', { name: /^settings$/i }));
    await screen.findByRole('heading', { level: 1, name: 'Settings' }); // settings view is up [P39: its own page]
    expect(screen.getAllByLabelText('Confirm your email')).toHaveLength(1);
  });
});

describe('[AUDIT item 5] ?view= deep-link opens any section directly', () => {
  it('?view=promises opens the Promises section (not Clients), navigable by URL', async () => {
    window.history.replaceState({}, '', '/?view=promises');
    routeFetch([
      ['/me', () => json(200, SESSION)],
      ['onboarding', () => json(200, NOT_SEEDED)],
      ['/promises', () => json(200, { promises: [] })],
      ['/clients', () => json(200, { clients: [] })],
    ]);
    render(<App />);
    expect(await screen.findByRole('heading', { name: /^Promises$/i })).toBeInTheDocument();
    window.history.replaceState({}, '', '/');
  });

  it('an unknown ?view= value falls back to Clients', async () => {
    window.history.replaceState({}, '', '/?view=not-a-real-view');
    routeFetch([
      ['/me', () => json(200, SESSION)],
      ['onboarding', () => json(200, NOT_SEEDED)],
      ['/clients', () => json(200, { clients: [] })],
    ]);
    render(<App />);
    // [P39 · owner] the email no longer shows on every page (it moved to More → Account): the Clients heading is the loaded signal.
    expect(await screen.findByRole('heading', { name: 'Clients' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: /^Promises$/i })).toBeNull();
    window.history.replaceState({}, '', '/');
  });
});

describe('[AUDIT item 2] unknown SPA path', () => {
  it('renders a 404 for an unknown path instead of the app shell', async () => {
    window.history.replaceState({}, '', '/definitely-not-a-page');
    routeFetch([['/me', () => json(200, SESSION)], ['onboarding', () => json(200, NOT_SEEDED)], ['/clients', () => json(200, { clients: [] })]]);
    render(<App />);
    expect(await screen.findByRole('heading', { name: /page not found/i })).toBeInTheDocument();
    expect(screen.queryByText(/rep@example.com/)).toBeNull(); // not the app shell
    window.history.replaceState({}, '', '/');
  });
});
