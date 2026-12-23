import { API_BASE } from './apiBase.js';
import { sendVisit } from './marketing/visit.js';
import { ProcessingClient, readingToast, readyToast, type CaptureKind, type ProcessingItem } from './processing/processingClient.js';
import { useProcessing } from './processing/useProcessing.js';
import { ProcessingCard, type SectionLink } from './processing/ProcessingCard.js';
import { Toast } from './ui/feedback.js';
import { AdminApp, opsRedirect } from './admin/AdminApp.js';
import { HttpAdminClient } from './admin/adminClient.js';
import { useEffect, useRef, useState } from 'react';
import { AuthClient, type Session } from './auth/authClient.js';
import { ResetPassword } from './auth/PasswordReset.js';
import { InviteAccept } from './auth/InviteAccept.js';
import { RequestAccess } from './access/RequestAccess.js';
import { AnswersGate, AccessAnswersClient } from './access/AccessAnswers.js';
import { HttpAccessRequestClient } from './access/requestAccessClient.js';
import { LoginScreen } from './auth/LoginScreen.js';
import { VerifyEmailPage, VerifyBanner } from './auth/EmailVerification.js';
import { ClientsClient, anyExtractionInProgress, isDailyLimit, type DailyLimit, type ClientSummary, type NoteSummary, type Brief, type LeadStatus, type Stakeholder, type StatusSnapshot } from './clients/clientsClient.js';
import { HttpClientPageClient, type ClientOverview } from './clients/page/clientPageClient.js';
import { Accordion } from './ui/Accordion.js';
import { ClientNameMenu } from './clients/page/ClientNameMenu.js';
import { Page, PageHeader, Section, ListRow, Button, IconButton, SearchInput, Sheet, EmptyState, LoadError, LOAD_FAILED } from './ui/index.js';

/** [P36-6] The client-list sort orders. */
const SORT_OPTIONS: Array<{ value: 'last' | 'name' | 'overdue'; label: string }> = [
  { value: 'last', label: 'Last message' },
  { value: 'name', label: 'Name' },
  { value: 'overdue', label: 'Overdue promises' },
];
import { ClientHeader, headerLine } from './clients/page/ClientHeader.js';
import { Conversations, conversationsSummary } from './clients/page/Conversations.js';
import { WantsSection, wantsSummary, PromisesSection, promisesSummary, MeetingsSection, meetingsSummary } from './clients/page/Sections.js';
import { useSections } from './clients/page/useSections.js';
import { PointersCard, type Pointer } from './clients/PointersCard.js';
import { CaresAboutList, caresSummary, CARES_TITLE } from './clients/page/CaresAbout.js';
import { LeadStatusFilterBar, LeadStatusSheet, OutcomeSheet, leadStatusCounts, matchesLeadFilter, leadStatusLabel, type LeadFilter, type StatusSuggestion } from './clients/LeadStatus.js';
import { searchClients } from './clients/searchClients.js';
import { ClientRow, type RowSummary } from './clients/ClientRow.js';
import { OnboardingClient, type SeedingStatus } from './onboarding/onboardingClient.js';
import { BookScanClient } from './bookscan/bookScanClient.js';
import { GetStarted } from './onboarding/GetStarted.js';
import { BulkImportClient } from './import/bulkImportClient.js';
import { BulkImport } from './import/BulkImport.js';
import { BookScan } from './bookscan/BookScan.js';
import { Inventory } from './inventory/Inventory.js';
import { aiText } from './format/aiText.js';
import { InventoryClient } from './inventory/inventoryClient.js';
import { ClientInventory } from './inventory/ClientInventory.js';
import { BriefMatches } from './inventory/BriefMatches.js';
import { ImportChat } from './import/ImportChat.js';
import { SharedChatPicker } from './import/SharedChatPicker.js';
import { consumeSharedChat, idbSharedChatStore } from './pwa/sharedChat.js';
import { resumePendingNotes } from './capture/resume.js';
import { PromisesClient } from './promises/promisesClient.js';
import { PromisesTracker } from './promises/PromisesTracker.js';
import { ConfirmChitQueue, type StatusSuggestionsApi } from './confirm/ConfirmChitQueue.js';
import { Locked, PaymentLocked } from './billing/Locked.js';
import { LOCKED } from './billing/gated.js';
import { NoteTooLong, noteTooLong } from './notes/noteLimit.js';
import { HeroClient } from './hero/heroClient.js';
import { HeroInsights } from './hero/HeroInsights.js';
import { ProactiveClient } from './proactive/proactiveClient.js';
import { Alerts } from './proactive/Alerts.js';
import { MeetingsClient } from './meetings/meetingsClient.js';
import { Meetings } from './meetings/Meetings.js';
import { BillingClient } from './billing/billingClient.js';
import { AllowanceClient } from './usage/allowanceClient.js';
import { AddSource } from './sources/AddSource.js';
import { SourcesClient, type AddedSource } from './sources/sourcesClient.js';
import { UsesLine } from './notes/noteLimit.js';
import { UsageMeter } from './usage/UsageMeter.js';
import { UsageBanner } from './usage/UsageBanner.js';
import { Tour } from './tour/Tour.js';
import { HttpTourClient } from './tour/tourClient.js';
import { Billing } from './billing/Billing.js';
import { BillingReturn } from './billing/BillingReturn.js';
import { PaymentBanner } from './billing/PaymentBanner.js';
import { AiPausedBanner } from './usage/AiPausedBanner.js';
import type { Entitlement } from './billing/billingClient.js';
import { AccountClient } from './account/accountClient.js';
import { AccountControls } from './account/AccountControls.js';
import { FollowUpDraft } from './followup/FollowUpDraft.js';
import { NoteMoveClient } from './notes/noteMoveClient.js';
import { notesToExtract } from './notes/extractQueue.js';
import { MoveSuggestions } from './notes/MoveSuggestions.js';
import { ClientPhoneField } from './clients/ClientPhoneField.js';
import { StakeholderMap } from './stakeholders/StakeholderMap.js';
import { RecallClient } from './recall/recallClient.js';
import { Find, type FindScreen } from './find/Find.js';
import { FindClient } from './find/findClient.js';
import { MondayClient } from './monday/mondayClient.js';
import { MondayDigest } from './monday/MondayDigest.js';
import { LedgerClient } from './ledger/ledgerClient.js';
import { Ledger } from './ledger/Ledger.js';
import { ShareCardClient } from './share/shareCardClient.js';
import { ShareCard } from './share/ShareCard.js';
import { PushClient } from './push/pushClient.js';
import { ensureDevicePush, type DeviceStatus, type DevicePushDeps, type PushManagerLike } from './push/devicePush.js';
import { enablePush } from './push/enablePush.js';
import { NotificationSetup, type NotificationApi } from './push/NotificationSetup.js';
import { TimezoneSetting } from './settings/TimezoneSetting.js';
import { WhatsAppSetting } from './whatsapp/WhatsAppSetting.js';
import { WhatsAppStatusProvider } from './whatsapp/useWhatsApp.js';
import { WhatsAppBanner } from './whatsapp/WhatsAppBanner.js';
import { WhatsAppFirstStep } from './whatsapp/WhatsAppFirstStep.js';
import { WhatsAppClient } from './whatsapp/whatsappClient.js';
import { LinkedWhatsAppContext } from './whatsapp/linkedNumber.js';
import { ConnectClient } from './whatsapp-connect/connectClient.js';
import { WhatsAppConnectProvider } from './whatsapp-connect/useWhatsAppConnect.js';
import { ConnectWhatsApp } from './whatsapp-connect/ConnectWhatsApp.js';
import { WhatsAppConnectSetting } from './whatsapp-connect/WhatsAppConnectSetting.js';
import { ConnectWindowNotice } from './whatsapp-connect/ConnectWindowNotice.js';
import { useReadWaiting, ReadingWhatsApp, WaitingWhatsApp } from './whatsapp-connect/useReadWaiting.js';
import { DisclosureLine } from './settings/DisclosureLine.js';
import { BriefOpenPromises } from './brief/BriefOpenPromises.js';
import { AppShell } from './shell/AppShell.js';
import { ErrorBoundary } from './components/ErrorBoundary.js';
import { NotFound } from './components/NotFound.js';

/** [AUDIT item 2] Paths the SPA legitimately serves; anything else is a 404. */
// [BILL-13] The Stripe return paths are real app routes (not a 404): success/cancel land on the return
// pages below; /billing is the Customer Portal return → the Billing (Settings) page.
export const BILLING_RETURN_PATHS = ['/billing/success', '/billing/cancel', '/billing'] as const;
export const KNOWN_SPA_PATHS = new Set(['/', '/app', '/reset-password', '/invite', '/verify-email', '/request-access', '/ops/access', '/ops/costs', '/admin', '/admin/set-password', '/admin/leads', '/admin/funnel', '/admin/access', '/admin/costs', '/admin/audit', ...BILLING_RETURN_PATHS]);
import { InstallBanner } from './pwa/InstallBanner.js';
import { PushView } from './shell/PushView.js';
import type { View } from './shell/nav.js';
import { isView, VIEW_LABEL } from './shell/nav.js';
import type { Plan } from './billing/plans.js';
import { useIsDesktop } from './shell/useIsDesktop.js';
import { hapticTick } from './haptics.js';
import { ReceiptThread } from './receipts/ReceiptThread.js';
import { detectStandalone, type OnboardingState } from './onboarding/onboarding.js';
import { Outbox, type PendingRecording } from './capture/outbox.js';
import { registerUnsavedSource } from './pwa/unsavedWork.js';
import { IdbRecordingStore, VOICE_DRAFTS_DB } from './capture/idbRecordingStore.js';
import { HttpUploader } from './capture/uploader.js';
import { requestMicrophone } from './capture/microphone.js';
import { startRecording, MAX_RECORDING_MS, type ActiveRecording } from './capture/recorder.js';
import { RecordingTimer } from './clients/page/RecordingTimer.js';
import { NewClient, type StartRecorder } from './clients/NewClient.js';

const auth = new AuthClient(API_BASE);
const accessRequestApi = new HttpAccessRequestClient(API_BASE);
const adminApi = new HttpAdminClient(API_BASE); // [P45-4] the admin console (/admin), its own session
const clientsApi = new ClientsClient(API_BASE);
const whatsappApi = new WhatsAppClient(API_BASE); // [P67] send chats on WhatsApp (absent while switched off)
const connectApi = new ConnectClient(API_BASE); // Connect WhatsApp (absent while switched off: GET /whatsapp/connect answers 404)
const processingApi = new ProcessingClient(API_BASE); // [P65] what Tovira is doing with what the rep sent
const clientPageApi = new HttpClientPageClient(API_BASE); // [P36-5]
const tourApi = new HttpTourClient(API_BASE); // [P37]
const onboardingApi = new OnboardingClient(API_BASE);
const bulkImportApi = new BulkImportClient(API_BASE);
const bookScanApi = new BookScanClient(API_BASE);
const inventoryApi = new InventoryClient(API_BASE);
const promisesApi = new PromisesClient(API_BASE);
const heroApi = new HeroClient(API_BASE);
const proactiveApi = new ProactiveClient(API_BASE);
const meetingsApi = new MeetingsClient(API_BASE);
const noteMoveApi = new NoteMoveClient(API_BASE);
const billingApi = new BillingClient(API_BASE);
const usageApi = new AllowanceClient(API_BASE);
const sourcesApi = new SourcesClient(API_BASE); // [P101] an email thread or a call transcript, pasted or uploaded
const accountApi = new AccountClient(API_BASE);
const recallApi = new RecallClient(API_BASE);
const findApi = new FindClient(API_BASE);
const mondayApi = new MondayClient(API_BASE);
const ledgerApi = new LedgerClient(API_BASE);
const shareCardApi = new ShareCardClient(API_BASE);
const pushClient = new PushClient(API_BASE);
const accessAnswersApi = new AccessAnswersClient(API_BASE);
/** [P36-7] The To Confirm status cards: the rep's answer is the only thing that changes a status.
 *  Mark cold → Cold. Keep warm → Warm + "still open" (resets the going-quiet clock, so it stops suggesting).
 *  Mark lost → Done + lost. Keep open → "still open" (clears the inferred loss, resets the clock). */
const statusSuggestionsApi: StatusSuggestionsApi = {
  // [P105] a client in the calm summary is not asked about card by card: the suggestion stays on its own page
  list: () => clientsApi.statusSuggestions().then((l) => l.filter((x) => !x.calm)),
  apply: async (s) => {
    const ok = (await clientsApi.setLeadStatus(s.clientId, s.status)) !== null;
    if (ok && s.status === 'done') await clientsApi.setOutcome(s.clientId, s.outcome ?? 'lost');
    return ok;
  },
  keep: async (s) => {
    if (s.status === 'cold' && (await clientsApi.setLeadStatus(s.clientId, 'warm')) === null) return false;
    return clientsApi.setOutcome(s.clientId, 'open');
  },
};


// Read the current push capability/permission, guarding for non-browser/jsdom.
function readPushState(): OnboardingState {
  const permission =
    typeof Notification !== 'undefined' ? Notification.permission : 'default';
  const pushSupported =
    typeof navigator !== 'undefined' &&
    'serviceWorker' in navigator &&
    typeof window !== 'undefined' &&
    'PushManager' in window;
  const standalone =
    typeof window !== 'undefined'
      ? detectStandalone(window as unknown as Parameters<typeof detectStandalone>[0])
      : false;
  return { standalone, notificationPermission: permission, pushSupported };
}

// [P46-2] Push: the VAPID public key comes from the server at runtime (the web build never had one, so the live app
// never subscribed). On open and in Settings the app makes sure this device's subscription is stored.
const pushRegistration = (): Promise<{ pushManager?: PushManagerLike } | null> =>
  typeof navigator !== 'undefined' && navigator.serviceWorker
    ? (navigator.serviceWorker.ready as unknown as Promise<{ pushManager?: PushManagerLike }>)
    : Promise.resolve(null);
const devicePushDeps: DevicePushDeps = {
  state: readPushState,
  getRegistration: pushRegistration,
  api: { config: () => pushClient.config(), isStored: (e) => pushClient.isStored(e), save: (s) => pushClient.saveSubscription(s) },
};
let thisDeviceEndpoint: string | null = null;
async function syncThisDevice(): Promise<DeviceStatus> {
  const r = await ensureDevicePush(devicePushDeps);
  thisDeviceEndpoint = r.endpoint;
  return r.status;
}
const notificationApi: NotificationApi = {
  enable: async () =>
    enablePush({
      vapidPublicKey: (await pushClient.config()) ?? '',
      requestPermission: () => Notification.requestPermission(),
      getRegistration: () => pushRegistration() as Promise<import('./push/enablePush.js').PushRegistrationLike | null>,
      saveSubscription: (s) => pushClient.saveSubscription(s),
    }),
  status: syncThisDevice,
  sendTest: async () => {
    if (!thisDeviceEndpoint) await syncThisDevice();
    return pushClient.sendTest(thisDeviceEndpoint);
  },
};
const outbox = new Outbox(new IdbRecordingStore(), new HttpUploader(API_BASE));
// [P14-4b] A recording still waiting to upload is unsaved work — a service-worker update must prompt,
// not silently reload, while any is pending. Registered once (the outbox is a singleton).
registerUnsavedSource(async () => (await outbox.pending()).length > 0);

/** [P58-P1] Unconfirmed voice "new client" recordings, kept on the device until Create client or Discard. */
const voiceDrafts = new IdbRecordingStore(VOICE_DRAFTS_DB, 'drafts');
// [P58-P1] a kept draft is unsaved work too: an app update must ask, never reload over it
registerUnsavedSource(async () => (await voiceDrafts.list().catch(() => [])).length > 0);

/** [P57] The microphone for a voice "new client": the same recorder as a client's voice note. */
const startNewClientRecorder: StartRecorder = async () => {
  const mic = await requestMicrophone();
  if (!mic.granted || !mic.stream) return { ok: false, message: mic.guidance ?? 'Microphone unavailable.' };
  const rec = startRecording(mic.stream);
  return { ok: true, stop: () => rec.stop() };
};

function randomId(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : String(Math.random());
}

export function App(): JSX.Element {
  const [loading, setLoading] = useState(true);
  const [session, setSession] = useState<Session | null>(null);
  // [P67] Tovira's WhatsApp number for the export steps, only once the rep's own number is linked (switched off: never set).
  // [P75] read from the one shared WhatsApp status (WhatsAppStatusProvider below), which Settings, the Today banner and
  // the first sign-in step use too.
  const [linkedWhatsApp, setLinkedWhatsApp] = useState<string | null>(null);
  // Reached via the emailed reset link (/reset-password?token=…), before auth.
  const [resetToken, setResetToken] = useState<string | null>(() =>
    typeof window !== 'undefined' && window.location.pathname === '/reset-password'
      ? new URLSearchParams(window.location.search).get('token')
      : null,
  );
  // [BETA-6] Reached via the emailed invite link (/invite?token=…), before auth.
  const [inviteToken, setInviteToken] = useState<string | null>(() =>
    typeof window !== 'undefined' && window.location.pathname === '/invite'
      ? new URLSearchParams(window.location.search).get('token')
      : null,
  );
  // Reached via the emailed confirmation link (/verify-email?token=…). Works with
  // or without a session — verification is soft and never gates access.
  const [verifyToken, setVerifyToken] = useState<string | null>(() =>
    typeof window !== 'undefined' && window.location.pathname === '/verify-email'
      ? new URLSearchParams(window.location.search).get('token')
      : null,
  );

  // [P63-7] cookieless page views: request access and sign-in (the landing and privacy pages send their own)
  useEffect(() => {
    if (typeof window !== 'undefined' && window.location.pathname === '/request-access') sendVisit('request_access');
  }, []);
  useEffect(() => {
    if (!loading && !session && !resetToken && !inviteToken && !verifyToken && typeof window !== 'undefined' && (window.location.pathname === '/' || window.location.pathname === '/app')) sendVisit('sign_in');
  }, [loading, session]);
  useEffect(() => {
    // On load / refresh: ask the server who we are. Cookie → still logged in.
    auth
      .getSession()
      .then(setSession)
      .finally(() => setLoading(false));
  }, []);

  // [INV-12] Whether self-serve signup is open (public /version flag). Default false = invite-only, so
  // the login page shows "Request beta access" by default and only reveals "Sign up" when it's really on.
  const [signupEnabled, setSignupEnabled] = useState(false);
  // [P46-3] REFERRALS_ENABLED (off by default): referral UI and copy show only when it is on.
  const [referralsEnabled, setReferralsEnabled] = useState(false);
  const [startOnForgot, setStartOnForgot] = useState(false); // [P90] from an expired reset link
  useEffect(() => {
    void auth.signupEnabled().then(setSignupEnabled);
    void auth.referralsEnabled().then(setReferralsEnabled);
  }, []);

  // Public, pre-auth: the beta access-request form (reached from the landing page). Like /reset-password
  // and /verify-email, it is served by the SPA before the session gate (no infra route needed).
  if (typeof window !== 'undefined' && window.location.pathname === '/request-access') {
    return <RequestAccess client={accessRequestApi} referralsEnabled={referralsEnabled} />;
  }
  // [P45-4] The former ops-token pages moved into the admin console: send the old links there.
  const movedTo = typeof window !== 'undefined' ? opsRedirect(window.location.pathname) : null;
  if (movedTo) { window.location.replace(movedTo); return <p className="ui-secondary">Opening the admin console…</p>; }
  // [P45-4] The admin console: its own sign-in (password + 2FA); never the rep session or the tour.
  if (typeof window !== 'undefined' && (window.location.pathname === '/admin' || window.location.pathname.startsWith('/admin/'))) {
    return <AdminApp api={adminApi} />;
  }
  // [BILL-13] Stripe return pages — a rep must never hit a 404 after paying. These render before the
  // session gate (the rep is authed by cookie); the pages poll billing status and route onward.
  if (typeof window !== 'undefined' && window.location.pathname === '/billing/success') {
    return <BillingReturn mode="success" billing={billingApi} />;
  }
  if (typeof window !== 'undefined' && window.location.pathname === '/billing/cancel') {
    return <BillingReturn mode="cancel" billing={billingApi} />;
  }
  // The Customer Portal returns to /billing → send the rep to the Billing page (lives under Settings).
  if (typeof window !== 'undefined' && window.location.pathname === '/billing') {
    window.location.replace('/app?view=settings');
    return <Centered>Returning to Billing…</Centered>;
  }
  if (inviteToken) {
    return (
      <InviteAccept
        auth={auth}
        token={inviteToken}
        onDone={() => {
          // [P75 · owner] the first sign-in opens on "Verify your WhatsApp" (skipped when WhatsApp is off for the rep)
          if (typeof window !== 'undefined') window.history.replaceState({}, '', '/app?verify=whatsapp');
          setInviteToken(null);
        }}
      />
    );
  }
  if (resetToken) {
    return (
      <ResetPassword
        api={auth}
        token={resetToken}
        onDone={() => {
          if (typeof window !== 'undefined') window.history.replaceState({}, '', '/app');
          setResetToken(null);
        }}
        /* [P90] an expired link's "Send a new link": the forgot-password screen */
        onRequestNew={() => {
          if (typeof window !== 'undefined') window.history.replaceState({}, '', '/app');
          setStartOnForgot(true);
          setResetToken(null);
        }}
      />
    );
  }
  if (verifyToken) {
    return (
      <VerifyEmailPage
        api={auth}
        token={verifyToken}
        onDone={() => {
          if (typeof window !== 'undefined') window.history.replaceState({}, '', '/app');
          setVerifyToken(null);
          // Re-read the session so a now-verified account drops the banner.
          void auth.getSession().then(setSession);
        }}
      />
    );
  }
  // [AUDIT item 2] An unknown SPA path is a 404, not a silent fall-through to the app shell.
  if (typeof window !== 'undefined' && !KNOWN_SPA_PATHS.has(window.location.pathname)) {
    return <Centered><NotFound /></Centered>;
  }
  if (loading) return <Centered>Loading…</Centered>;
  if (!session) return <LoginScreen auth={auth} onAuthed={setSession} signupEnabled={signupEnabled} referralsEnabled={referralsEnabled} initialMode={startOnForgot ? 'forgot' : 'login'} />;

  // [P46-6c.2] A rep approved from a hot lead answers the blank questions and ticks the confirmation before Clients.
  return (
    <LinkedWhatsAppContext.Provider value={{ number: linkedWhatsApp, set: setLinkedWhatsApp }}>
      <WhatsAppStatusProvider api={whatsappApi} onChange={(s) => setLinkedWhatsApp(s?.linked ? s.businessNumber : null)}>
        <WhatsAppConnectProvider api={connectApi}>
          <AnswersGate api={accessAnswersApi}>
            <ClientsScreen session={session} referralsEnabled={referralsEnabled} onLogout={() => void auth.logout().then(() => setSession(null))} />
          </AnswersGate>
        </WhatsAppConnectProvider>
      </WhatsAppStatusProvider>
    </LinkedWhatsAppContext.Provider>
  );
}

function ClientsScreen({ session, onLogout, referralsEnabled = false }: { session: Session; onLogout: () => void; referralsEnabled?: boolean }): JSX.Element {
  const [clients, setClients] = useState<ClientSummary[]>([]);
  // [P90-1 · owner, Prompt 88] A list that did not come back is an error with Try again, never "No clients yet.": a
  // failed read keeps whatever was already loaded and raises the flag (shown only when there is nothing to show).
  const [clientsFailed, setClientsFailed] = useState(false);
  const reloadClients = async (): Promise<ClientSummary[]> => {
    const r = await clientsApi.listResult();
    if (r === LOAD_FAILED) { setClientsFailed(true); return []; }
    setClientsFailed(false); setClients(r);
    return r;
  };
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<ClientSummary | null>(null);
  // [P37] The required first-login tour: shown whenever the account hasn't completed it (resuming at its saved
  // step), before anything else; "Take the tour again" (More) replays it without touching the record.
  const [tour, setTour] = useState<{ mode: 'required' | 'replay'; start: number } | null>(null);
  // [P75 · owner] The first sign-in step "Verify your WhatsApp" (after the invite, or from the invite email's button,
  // /app?verify=whatsapp): before the tour; Do it later leaves the Today banner and Settings → WhatsApp.
  const [waStep, setWaStep] = useState(() => { try { return new URLSearchParams(window.location.search).get('verify') === 'whatsapp'; } catch { return false; } });
  const closeWaStep = (): void => {
    setWaStep(false);
    try { const u = new URL(window.location.href); u.searchParams.delete('verify'); window.history.replaceState({}, '', `${u.pathname}${u.search}`); } catch { /* no history */ }
  };
  useEffect(() => {
    if (typeof window !== 'undefined' && (window.location.pathname.startsWith('/ops') || window.location.pathname.startsWith('/admin'))) return; // never on /ops/* or /admin
    void tourApi.state().then((t) => { if (t?.required) { setOpen(null); setTour({ mode: 'required', start: t.step }); } });
  }, []);
  // [P39] Every sub-screen has a "← Back" to where the rep came from: a small stack of the screens visited.
  const [trail, setTrail] = useState<View[]>([]);
  const navigate = (v: View): void => {
    if (v === 'tour') { setOpen(null); setTour({ mode: 'replay', start: 0 }); return; }
    if (v === 'ask') v = 'find';
    setOpen(null);
    if (v !== view) setTrail((t) => [...t.slice(-9), view]);
    setView(v);
  };
  /** Back to the previous screen (or `fallback` when there is none, e.g. after a deep link). */
  const goBack = (fallback: View): void => {
    const prev = trail[trail.length - 1];
    setTrail((t) => t.slice(0, -1));
    setView(prev ?? fallback);
  };
  const isDesktop = useIsDesktop();
  // [P46-1] "← More" on a More sub-page reopens the More sheet on a phone; the desktop sidebar is always there.
  const [moreRequest, setMoreRequest] = useState(0);
  const backToMore = isDesktop ? undefined : { label: 'More', onBack: () => setMoreRequest((n) => n + 1) };
  const backTo = (fallback: View): { label: string; onBack: () => void } => {
    const prev = trail[trail.length - 1] ?? fallback;
    return { label: VIEW_LABEL[prev] ?? 'Back', onBack: () => goBack(fallback) };
  };
  // [P37] Settings → Subscription is the one home of "Buy more usage" — every banner and message links here.
  const openSubscription = (): void => navigate('subscription');
  // [P96] a plan change lifts this month's messages: the meter under it reads them again
  const [planVersion, setPlanVersion] = useState(0);
  /** [P11-ship → P96 · owner, Prompt 91] One place every "Choose your plan" button goes: the Subscription screen, where
   *  the picker is (the number of messages, monthly or yearly, the price). Shared by the usage meter, the import
   *  prompts and every locked surface. */
  const startCheckout = (_plan?: Plan): void => openSubscription();
  // [P37] Back from a top-up checkout (?topup=1): the usage shows "Updating your balance…" until it lands.
  const [awaitingTopUp, setAwaitingTopUp] = useState(() => {
    try { return new URLSearchParams(window.location.search).get('topup') === '1'; } catch { return false; }
  });
  // [P36-1] A chat for a client who doesn't exist yet (or several chats) comes in from the Clients list.
  const [clientsAction, setClientsAction] = useState<'newFromChat' | 'importSeveral' | null>(null);
  /** [P104 · owner, 23 Dec] a chat pasted or chosen in "Add a chat, an email or a call" on the way to a new client: carried into the chat import */
  const [chatSeed, setChatSeed] = useState<File | null>(null);
  useEffect(() => { if (clientsAction !== 'newFromChat') setChatSeed(null); }, [clientsAction]); // never reused by a later import
  // Connect WhatsApp: Settings' "Choose who Tovira follows" opens the screen on its picker.
  const [connectPicker, setConnectPicker] = useState(false);
  // [P36-3] First-run: "New client from a chat" finishes on the batch summary + Open Book Scan (Day One).
  const [onboardingImport, setOnboardingImport] = useState(false);
  // [P36-2] A chat shared into the app waits here until the rep picks its client, then rides to that
  // client's page prefilled (the import there still needs the rep's consent + Import).
  const [sharedFor, setSharedFor] = useState<{ clientId: string; content: string; contentB64: string } | null>(null);
  /** [P36-1] The import started for `clientId` → reload the book and open that client's page. */
  // [P36-2] The prefill is one-shot: leaving that client's page drops it (it never reappears later).
  useEffect(() => { if (sharedFor && open?.id !== sharedFor.clientId) setSharedFor(null); }, [open]);
  /** [P36-2] The rep picked (or created) the shared chat's client → open it with the chat prefilled. */
  const openSharedOn = (c: ClientSummary): void => {
    setSharedFor({ clientId: c.id, content: sharedContent, contentB64: sharedContentB64 });
    setSharedContent('');
    setSharedContentB64('');
    setOpen(c);
  };
  // [P65 · owner] What Tovira is doing with what the rep sent, from the server: polled while something is working. A
  // toast the moment something is sent; another when it is ready and the rep is not on that client's page.
  const openRef = useRef<ClientSummary | null>(null);
  openRef.current = open;
  const [procToast, setProcToast] = useState<{ text: string; clientId?: string } | null>(null);
  const processing = useProcessing(processingApi, {
    onSettled: (i) => { if (openRef.current?.id !== i.clientId) setProcToast({ text: readyToast(i), clientId: i.clientId }); },
  });
  useEffect(() => {
    if (!procToast) return;
    const t = setTimeout(() => setProcToast(null), 6000);
    return () => clearTimeout(t);
  }, [procToast]);
  // [P101 · owner, Prompt 96, 22 Dec] the rep's messages left, for "This will use about N messages. You have N left."
  // under a typed note and before an email or a call is added. null until the server has said.
  const [messagesLeft, setMessagesLeft] = useState<number | null>(null);
  const loadMessagesLeft = (): void => { void usageApi.status().then((s) => { if (typeof s?.messagesLeft === 'number') setMessagesLeft(s.messagesLeft); }); };
  const announce = (kind: CaptureKind, name: string, waiting = false): void => {
    // [P101] a read the rep cannot cover waits: said in the same toast, never as a failure
    setProcToast({ text: waiting ? `Saved for ${name}. It is waiting for messages.` : readingToast(kind, name) });
    processing.kick();
    loadMessagesLeft();
  };
  const itemsFor = (clientId: string): ProcessingItem[] => processing.status.items.filter((i) => i.clientId === clientId);
  const rowProcessing = (clientId: string): 'reading' | 'failed' | 'held' | undefined => {
    const its = itemsFor(clientId);
    return its.some((i) => i.state === 'working') ? 'reading' : its.some((i) => i.state === 'failed') ? 'failed' : its.some((i) => i.state === 'held') ? 'held' : undefined;
  };
  function renderProcessingToast(): JSX.Element | null {
    if (!procToast) return null;
    const target = procToast.clientId ? clients.find((c) => c.id === procToast.clientId) : undefined;
    return (
      <Toast data-testid="processing-toast" action={target ? <Button variant="text" size="sm" onClick={() => { setProcToast(null); setOpen(target); }}>Open</Button> : undefined}>
        {procToast.text}
      </Toast>
    );
  }
  const openImportedClient = async (clientId: string): Promise<void> => {
    const list = await reloadClients();
    setClientsAction(null);
    const c = list.find((x) => x.id === clientId);
    if (c) { setOpen(c); announce('chat', c.name); } // [P65] a chat for a new client: its page, and the toast
  };
  // [LEAD-STATUS] The active filter chip, remembered per device (not per account — it's a view
  // preference). Wrapped in try/catch: a private window or blocked storage falls back to "All".
  const [leadFilter, setLeadFilter] = useState<LeadFilter>(() => {
    try {
      const saved = localStorage.getItem('tovira.clients.leadFilter');
      return saved === 'warm' || saved === 'cold' || saved === 'done' || saved === 'unsorted' ? saved : 'all';
    } catch { return 'all'; }
  });
  // The client whose status sheet is open, and a transient toast (rollback error, or drop-out Undo).
  const [statusSheetFor, setStatusSheetFor] = useState<ClientSummary | null>(null);
  const [leadToast, setLeadToast] = useState<{ kind: 'error'; message: string } | { kind: 'undo'; clientId: string; prev: StatusSnapshot; name: string; nowLabel: string } | null>(null);
  // [P36-7] Done asks how it ended (won / lost → the existing outcome); and what the inference would change,
  // shown in the sheet as a suggestion only.
  const [outcomeFor, setOutcomeFor] = useState<ClientSummary | null>(null);
  const [suggestions, setSuggestions] = useState<Map<string, StatusSuggestion>>(new Map());
  // [P36-6] What each row says (wants line, last message, overdue promises, aliases) and the list's order.
  const [rows, setRows] = useState<Record<string, RowSummary>>({});
  const [sortBy, setSortBy] = useState<'last' | 'name' | 'overdue'>('last');
  const [sortSheet, setSortSheet] = useState(false);
  const [findScreen, setFindScreen] = useState<FindScreen>({ kind: 'home' }); // [P39-7] kept across opening a client
  const [addSheet, setAddSheet] = useState<'menu' | null>(null); // [P57] the + New client sheet
  const loadRows = (): void => void clientsApi.rowSummaries().then(setRows);
  const loadSuggestions = (): void => void clientsApi.statusSuggestions().then((list) => setSuggestions(new Map(list.map((x) => [x.clientId, x]))));
  useEffect(loadSuggestions, []);
  const [view, setView] = useState<View>(() => {
    // A `?view=<section>` deep-link opens that section directly (shared links, screenshots-by-URL).
    // Any known view is honoured; an unknown or missing value falls back to Clients. [AUDIT item 2]
    // "Back to Today" from the 404 lands on Today via ?view=today.
    try {
      const params = new URLSearchParams(window.location.search);
      const q = params.get('view');
      if (q === 'ask') return 'find'; // [P39] Ask became Find
      if (q === 'settings' && params.get('topup') === '1') return 'subscription'; // back from a top-up checkout
      if (isView(q)) return q;
      // [P36-3] A retired or unknown view (the retired standalone Capture screen) → the Clients list, and the
      // address bar says so — never a blank screen or a 404.
      if (q !== null) {
        const u = new URL(window.location.href);
        u.searchParams.set('view', 'clients');
        window.history.replaceState({}, '', `${u.pathname}${u.search}`);
      }
      return 'clients';
    } catch { return 'clients'; }
  });
  const [seeding, setSeeding] = useState<SeedingStatus | null>(null);
  const [entitled, setEntitled] = useState(true); // default open; the server 402s regardless
  const [billing, setBilling] = useState<Entitlement | null>(null); // [BILLING-DUNNING] drives the failed-payment banner
  const [aiPaused, setAiPaused] = useState(false); // [AUDIT item 4] ops AI-pause → slim "processing delayed" banner
  const [sharedContent, setSharedContent] = useState('');
  const [sharedContentB64, setSharedContentB64] = useState('');
  // Quiet "confirm your email" nudge (EMAIL-VERIFY) — dismissible for the session,
  // never blocks anything. Absent once the account is verified.
  const [bannerDismissed, setBannerDismissed] = useState(false);
  // INV-MATCH: the strong-match unseen count on the Inventory tab (server-computed, per-rep
  // last-viewed). Fetched on load; cleared the moment the rep opens Inventory (marks it seen).
  const [matchBadge, setMatchBadge] = useState(0);

  const loadSeeding = (): void => void onboardingApi.status().then(setSeeding);
  useEffect(loadSeeding, []);
  // [P46-2] On app open: when notifications are allowed, make sure this phone's subscription exists and is stored on
  // the server (re-subscribes after an expiry, a key change, or a subscription the server deleted as gone). Never prompts.
  useEffect(() => { void syncThisDevice(); }, []);

  // Entitlement: gate the premium views behind one calm locked state when the
  // trial has lapsed. Default open on a fetch failure — the server 402s anyway.
  useEffect(() => {
    void billingApi.status().then((e) => { setEntitled(e?.entitled ?? true); setBilling(e); });
  }, []);
  // [AUDIT item 4] Surface the ops AI-pause flag (from /allowance/status) so a paused rep sees a reason.
  useEffect(() => {
    void usageApi.status().then((s) => { setAiPaused(s?.aiPaused ?? false); if (typeof s?.messagesLeft === 'number') setMessagesLeft(s.messagesLeft); });
  }, []);
  // [P39-8] A locked screen still sits in the page template under its own title.
  const gated = (node: JSX.Element): JSX.Element => (entitled ? node : (
    <Page testId="locked-page" label={VIEW_LABEL[view] ?? 'Tovira'}>
      <PageHeader title={VIEW_LABEL[view] ?? 'Tovira'} />
      <Locked onSubscribe={startCheckout} status={billing?.status} />
    </Page>
  ));

  // INV-MATCH badge: load the strong-unseen count, and clear it (marking seen) when Inventory opens.
  useEffect(() => {
    void inventoryApi.matches().then((r) => setMatchBadge(r.badge));
  }, []);
  useEffect(() => {
    if (view !== 'inventory' || matchBadge === 0) return;
    void inventoryApi.markMatchesSeen();
    setMatchBadge(0);
  }, [view]);

  // A chat shared into the app via the Android share-target lands in IndexedDB
  // (stashed by the service worker); pick it up once and open seeding prefilled.
  useEffect(() => {
    void consumeSharedChat(idbSharedChatStore, (chat) => {
      setSharedContent(chat.text ?? '');
      setSharedContentB64(chat.base64 ?? '');
      setOpen(null);
      setView('clients'); // [P36-2] → the client picker on the Clients list
    });
  }, []);

  // Resume path (FLOWS-5): advance any note stuck awaiting transcription/extraction
  // on load, across all clients — so a voice note never stalls just because the
  // rep didn't reopen that client's screen.
  useEffect(() => {
    void resumePendingNotes(clientsApi);
  }, []);

  // Load the full client list once, recents-first. [CLIENT-SEARCH] Search is done ON THIS LIST in the
  // browser (below) — the query is NEVER sent to the server, so a client name or phone number can't
  // leak into a CloudFront / ALB access log via the URL.
  useEffect(() => {
    void reloadClients();
  }, []);
  // [P36-7] A status answered elsewhere (a To Confirm card) shows on the list the moment the rep comes back.
  useEffect(() => {
    if (view !== 'clients') return;
    void reloadClients();
    loadSuggestions();
    loadRows();
  }, [view]);

  // [CLIENT-SEARCH] Debounce the typed query (~200ms) so highlight re-renders stay smooth.
  const [debouncedQuery, setDebouncedQuery] = useState('');
  useEffect(() => {
    const id = setTimeout(() => setDebouncedQuery(query), 200);
    return () => clearTimeout(id);
  }, [query]);

  // [LEAD-STATUS] Remember the last chosen filter chip on this device (best-effort).
  useEffect(() => {
    try { localStorage.setItem('tovira.clients.leadFilter', leadFilter); } catch { /* storage optional */ }
  }, [leadFilter]);

  // [LEAD-STATUS] Apply a rep's status choice with OPTIMISTIC UI: the list updates instantly (no
  // reload). On a save failure we roll the row back and show a toast. [P36-7] Every change shows an Undo
  // (like Delete); Done then asks Won or Lost unless the rep already said (a "Done (lost)" suggestion).
  async function changeLeadStatus(client: ClientSummary, next: LeadStatus | null, opts: { outcome?: 'won' | 'lost'; undo?: boolean } = {}): Promise<void> {
    const prev = client.leadStatus ?? null;
    const snapshot: StatusSnapshot = { leadStatus: prev, leadStatusChangedAt: client.leadStatusChangedAt ?? null, outcome: client.outcome ?? 'open', outcomeSource: client.outcomeSource ?? null, outcomeChangedAt: client.outcomeChangedAt ?? null };
    setStatusSheetFor(null);
    if (prev === next && !opts.outcome) return; // one tap, one choice — re-picking the current status is a no-op
    setClients((list) => list.map((c) => (c.id === client.id ? { ...c, leadStatus: next, leadStatusChangedAt: Date.now() } : c)));
    const saved = await clientsApi.setLeadStatus(client.id, next);
    if (!saved) {
      // Roll back the optimistic change and tell the rep — nothing was lost.
      setClients((list) => list.map((c) => (c.id === client.id ? { ...c, leadStatus: prev } : c)));
      setLeadToast({ kind: 'error', message: 'Could not update status. Please try again.' });
      return;
    }
    // Keep the open book in sync if it's this client.
    setOpen((o) => (o && o.id === client.id ? { ...o, leadStatus: next, leadStatusChangedAt: saved.leadStatusChangedAt } : o));
    if (opts.outcome) await setClientOutcome(client, opts.outcome);
    loadSuggestions();
    if (opts.undo) { setLeadToast(null); return; }
    setLeadToast({ kind: 'undo', clientId: client.id, prev: snapshot, name: client.name, nowLabel: next === 'done' && opts.outcome ? `Done (${opts.outcome})` : leadStatusLabel(next) });
    if (next === 'done' && !opts.outcome) setOutcomeFor({ ...client, leadStatus: next });
  }

  /** [P49-5] A rename (or its Undo): the list row and the open page take the new name at once, keeping everything else
   *  the list knows about the client. */
  function applyRename(c: ClientSummary): void {
    setClients((list) => list.map((x) => (x.id === c.id ? { ...x, name: c.name } : x)));
    setOpen((o) => (o && o.id === c.id ? { ...o, name: c.name } : o));
  }

  /** [P36-7] The existing outcome: won / lost (rep-sourced — the nightly inference never overwrites it). */
  async function setClientOutcome(client: ClientSummary, outcome: 'won' | 'lost' | 'open'): Promise<void> {
    if (!(await clientsApi.setOutcome(client.id, outcome))) return;
    const stored = outcome === 'lost' ? 'lost_confirmed' : outcome;
    setClients((list) => list.map((c) => (c.id === client.id ? { ...c, outcome: stored } : c)));
    setLeadToast((t) => (t && t.kind === 'undo' && t.clientId === client.id && outcome !== 'open' ? { ...t, nowLabel: `Done (${outcome})` } : t));
  }

  // Deep link (NUDGE-CONTENT): a pre-meeting nudge opens `/app?client=<id>`. Once the book has
  // loaded, open that client's brief directly (not home), then strip the param so a refresh is clean.
  const [deepClientId, setDeepClientId] = useState<string | null>(() =>
    typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('client') : null,
  );
  useEffect(() => {
    if (!deepClientId || !session) return;
    const match = clients.find((c) => c.id === deepClientId);
    if (!match) return;
    setOpen(match);
    setView('clients');
    setDeepClientId(null);
    if (typeof window !== 'undefined' && window.history?.replaceState) {
      const u = new URL(window.location.href);
      u.searchParams.delete('client');
      window.history.replaceState({}, '', `${u.pathname}${u.search}`);
    }
  }, [deepClientId, clients, session]);

  // [P67] The WhatsApp reply's link `/app?import=<batch>` opens the confirm step (New client from a chat) on the chat the
  // rep sent to Tovira's number. Nothing has been read yet; the rep confirms who it's with there. The param is stripped.
  const [stagedImport, setStagedImport] = useState<string | null>(() => {
    try { const id = new URLSearchParams(window.location.search).get('import'); return id && /^[A-Za-z0-9_-]{1,100}$/.test(id) ? id : null; } catch { return null; }
  });
  useEffect(() => {
    if (!stagedImport || !session) return;
    setOpen(null);
    setView('clients');
    setClientsAction('newFromChat');
    if (typeof window !== 'undefined' && window.history?.replaceState) {
      const u = new URL(window.location.href);
      u.searchParams.delete('import');
      window.history.replaceState({}, '', `${u.pathname}${u.search}`);
    }
  }, [stagedImport, session]);

  // [P101 · owner, Prompt 96, 22 Dec] The WhatsApp reply's link `/app?source=<id>`: an email or a transcript file the
  // rep sent to Tovira's number. Signed in, its text is fetched and "Add a chat, an email or a call" opens with it (no
  // client: the rep says who it is). Nothing has been read yet. The param is stripped, so a refresh does not reopen it.
  const [stagedSourceId, setStagedSourceId] = useState<string | null>(() => {
    try { const id = new URLSearchParams(window.location.search).get('source'); return id && /^[A-Za-z0-9_-]{1,100}$/.test(id) ? id : null; } catch { return null; }
  });
  const [stagedSource, setStagedSource] = useState<{ text: string; fileName?: string; stagedId?: string; notice?: string } | null>(null);
  useEffect(() => {
    if (!stagedSourceId || !session) return;
    const id = stagedSourceId;
    setStagedSourceId(null);
    if (typeof window !== 'undefined' && window.history?.replaceState) {
      const u = new URL(window.location.href);
      u.searchParams.delete('source');
      window.history.replaceState({}, '', `${u.pathname}${u.search}`);
    }
    void sourcesApi.staged(id).then((s) => {
      setStagedSource(s ? { text: s.text, fileName: s.fileName, stagedId: id } : { text: '', notice: 'That file is no longer waiting. Send it again or add it here.' });
      setOpen(null);
      setClientsAction(null);
      setView('clients');
      setAddSheet('menu');
    });
  }, [stagedSourceId, session]);
  // [P101] an email or a call was added from + New client: the list is read again (the client may be new), its page opens
  const openAfterSource = async (added: AddedSource): Promise<void> => {
    setStagedSource(null);
    setAddSheet(null);
    const list = await reloadClients();
    const c = list.find((x) => x.id === added.clientId);
    if (c) setOpen(c);
    announce(added.kind, added.clientName || c?.name || 'your client', added.waiting);
  };

  // Mobile pushes the client detail full-screen; desktop keeps it beside the
  // list rail (the §8 split view), so the push only happens off desktop.
  if (open && !isDesktop)
    return (
      <PushView onDismiss={() => setOpen(null)}>
        {(dismiss) => (
          <>
            <ClientDetail
              client={open}
              clients={clients.map((c) => ({ id: c.id, name: c.name }))}
              onBack={() => dismiss()}
              backLabel={VIEW_LABEL[view] ?? 'Clients'}
              onSubscribe={startCheckout}
              onOpenLeadSheet={() => setStatusSheetFor(open)}
              timeZone={session.user.timezone}
              billingStatus={billing?.status}
              onOpenClient={(id) => { const c = clients.find((x) => x.id === id); if (c) setOpen(c); }}
              onRenamed={applyRename}
              initialImport={sharedFor && sharedFor.clientId === open.id ? sharedFor : undefined}
              onOpenSubscription={openSubscription}
              processing={itemsFor(open.id)}
              onCaptured={(kind, waiting) => announce(kind, open.name, waiting)} messagesLeft={messagesLeft}
              onRetry={async (noteId) => { const ok = await processingApi.retry(noteId); processing.kick(); return ok; }}
              onWaitingRead={processing.kick}
            />
            <LeadStatusSheet client={statusSheetFor} suggestion={statusSheetFor ? suggestions.get(statusSheetFor.id) ?? null : null} onClose={() => setStatusSheetFor(null)} onPick={(s, outcome) => void changeLeadStatus(statusSheetFor!, s, { outcome })} />
            <OutcomeSheet client={outcomeFor} onClose={() => setOutcomeFor(null)} onPick={(o) => { const c = outcomeFor!; setOutcomeFor(null); void setClientOutcome(c, o); }} />
            {renderLeadToast()}
            {renderProcessingToast()}
          </>
        )}
      </PushView>
    );

  // [P57 · owner] + New client: open the client it made (or the existing one the rep added this to).
  function openAfterNewClient(id: string, created: ClientSummary | null): void {
    if (created) setClients((prev) => [created, ...prev.filter((c) => c.id !== created.id)]);
    const c = created ?? clients.find((x) => x.id === id);
    if (c) setOpen(c);
  }

  // [LEAD-STATUS] Counts come from the FULL loaded list; the rendered list is the active-filter slice.
  const leadCounts = leadStatusCounts(clients);
  // [P36-6] Last message first by default (no message → after everyone with one); or by name; or most overdue.
  const lastAt = (c: ClientSummary): string => rows[c.id]?.lastMessageAt ?? '';
  const sorted = clients.slice().sort((a, b) =>
    sortBy === 'name' ? a.name.localeCompare(b.name)
      : sortBy === 'overdue' ? (rows[b.id]?.overduePromises ?? 0) - (rows[a.id]?.overduePromises ?? 0) || lastAt(b).localeCompare(lastAt(a))
        : lastAt(b).localeCompare(lastAt(a)) || a.name.localeCompare(b.name));
  const visibleClients = sorted.filter((c) => matchesLeadFilter(c, leadFilter));
  // [CLIENT-SEARCH] When a query is active, the list is the ranked search hits that ALSO match the
  // active status chip (search + filter combine). Below the min length, search is inactive.
  const search = searchClients(clients.map((c) => ({ ...c, aliases: rows[c.id]?.aliases ?? [] })), debouncedQuery);
  const visibleHits = search.active ? search.hits.filter((h) => matchesLeadFilter(h.client, leadFilter)) : [];
  /** [P36-7] Undo puts back EXACTLY what the change replaced — the status with its own changed-at, and the
   *  outcome (value, source, time) if a Done changed it. Never "still open": the going-quiet clock is untouched. */
  function undoLeadStatus(t: { clientId: string; prev: StatusSnapshot }): void {
    const c = clients.find((x) => x.id === t.clientId);
    setLeadToast(null);
    setOutcomeFor(null);
    if (!c) return;
    const restoreOutcome = (c.outcome ?? 'open') !== t.prev.outcome;
    const back = (x: ClientSummary): ClientSummary => ({ ...x, leadStatus: t.prev.leadStatus, leadStatusChangedAt: t.prev.leadStatusChangedAt, ...(restoreOutcome ? { outcome: t.prev.outcome, outcomeSource: t.prev.outcomeSource, outcomeChangedAt: t.prev.outcomeChangedAt } : {}) });
    setClients((list) => list.map((x) => (x.id === c.id ? back(x) : x)));
    setOpen((o) => (o && o.id === c.id ? back(o) : o));
    void clientsApi.restoreStatus(c.id, t.prev, restoreOutcome).then((ok) => {
      if (!ok) setLeadToast({ kind: 'error', message: 'Could not undo. Please try again.' });
      loadSuggestions();
    });
  }

  /** The status toast — an error, or the change with its Undo. [P36-7] Also on the phone's full-screen client page. */
  function renderLeadToast(): JSX.Element | null {
    if (!leadToast) return null;
    return (
      <div className="lead-toast" role="status" data-testid="lead-toast">
        {leadToast.kind === 'error' ? (
          <>
            <span>{leadToast.message}</span>
            <button type="button" onClick={() => setLeadToast(null)}>Dismiss</button>
          </>
        ) : (
          <>
            <span><strong>{leadToast.name}</strong> moved to {leadToast.nowLabel}.</span>
            <button type="button" onClick={() => undoLeadStatus(leadToast)}>Undo</button>
          </>
        )}
      </div>
    );
  }

  const needsSeeding = seeding !== null && !seeding.seeded;

  // [P90-2 · owner, Prompt 88] Suspended (or ended) after a failed payment: the server refuses everything but the payment
  // page, the export and sign-in, so every screen but Settings, Subscription and Account is one payment panel. Never
  // "Your trial has ended", never an empty list.
  if (billing && (billing.billingState === 'suspended' || billing.billingState === 'ended') && !['settings', 'subscription', 'account'].includes(view)) {
    return (
      <AppShell view={view} onNavigate={navigate} needsSeeding={false} badges={{ inventory: 0 }} moreRequest={moreRequest}>
        <Page testId="payment-locked-page" label={VIEW_LABEL[view] ?? 'Tovira'}>
          <PageHeader title={VIEW_LABEL[view] ?? 'Tovira'} />
          <PaymentLocked ent={billing} onOpenSubscription={openSubscription} onOpenAccount={() => navigate('account')} />
        </Page>
      </AppShell>
    );
  }

  return (
    <AppShell
      view={view}
      onNavigate={navigate}
      needsSeeding={needsSeeding}
      badges={{ inventory: matchBadge }}
      moreRequest={moreRequest}
    >
      <ErrorBoundary key={view}>
      <DevCrash />{/* dev-only: ?boom=1 throws here so the view ErrorBoundary fallback can be exercised */}
      <InstallBanner />

      {!session.user.emailVerified && !bannerDismissed && (
        <VerifyBanner api={auth} onDismiss={() => setBannerDismissed(true)} />
      )}

      <AiPausedBanner paused={aiPaused} />{/* [AUDIT item 4] ops AI-pause — processing delayed, not broken */}
      <PaymentBanner ent={billing} />{/* [BILLING-DUNNING] shown on every visit while a payment has failed */}
      {/* Connect WhatsApp (owner, Prompt 94 follow-up): connected, nobody picked yet, and the 24 hours to bring in chat
          history are running. Shown on every screen but the Connect screen itself (which says it too); no dismiss. */}
      {view !== 'connect' && <ConnectWindowNotice onPick={() => { setConnectPicker(true); navigate('connect'); }} />}

      {view === 'getstarted' && seeding && (
        <Page testId="getstarted-page" label="Get started">
        <PageHeader title="Get started" />
        <GetStarted
          seeding={seeding}
          clients={clients}
          onCreateClient={async (n) => {
            const created = await clientsApi.create(n);
            setClients((prev) => [created, ...prev]);
            return created;
          }}
          importApi={clientsApi}
          bulkImportApi={bulkImportApi}
          sharedContent={sharedContent}
          sharedContentB64={sharedContentB64}
          onAddInventory={() => setView('inventory')}
          onSubscribe={startCheckout}
          onViewBookScan={() => setView('bookscan')}
          onSeeded={() => {
            loadSeeding();
            setSharedContent('');
            setView('bookscan');
          }}
          onFallback={() => setView('clients')}
          onStartImport={() => { setOnboardingImport(true); setClientsAction('newFromChat'); setView('clients'); }}
        />
        </Page>
      )}

      {view === 'today' && gated(
        <>
          {/* [P37] 80 / 95 / 100% of the allowance → a banner that opens Settings → Subscription. */}
          <HeroInsights
            api={heroApi}
            onOpenClient={(id) => { const c = clients.find((x) => x.id === id); if (c) setOpen(c); }}
            top={<>
              {/* [P75 · owner] until the rep's WhatsApp is verified: one compact line, never dismissed */}
              <WhatsAppBanner />
              {/* [P37] 80 / 95 / 100% of the allowance → a banner that opens Settings → Subscription. */}
              <UsageBanner api={usageApi} onOpenSubscription={openSubscription} />
              <MoveSuggestions api={noteMoveApi} clients={clients.map((c) => ({ id: c.id, name: c.name }))} />
            </>}
            /* [P34-3] the newest 3 on Today; the rest one tap away */
            needsAnswer={<ConfirmChitQueue api={promisesApi} captures={recallApi} kept={promisesApi} statusSuggestions={statusSuggestionsApi} dates={promisesApi} samePerson={clientsApi} limit={3} onSeeAll={() => navigate('confirm')} />}
          />
        </>,
      )}

      {view === 'confirm' && (
        <ConfirmChitQueue api={promisesApi} captures={recallApi} kept={promisesApi} statusSuggestions={statusSuggestionsApi} dates={promisesApi} samePerson={clientsApi} standalone back={backTo('today')} />
      )}

      {view === 'week' && gated(
        <>
          <MondayDigest api={mondayApi} onSetOutcome={async (id, choice) => { await clientsApi.setOutcome(id, choice); }} />
          <ConfirmChitQueue api={promisesApi} heading="Guesses to confirm" kept={promisesApi} />
        </>,
      )}

      {/* [P39-7] Ask became Find: fixed questions over stored data — no free text, no voice, no model. */}
      {(view === 'find' || view === 'ask') && gated(
        <Find
          api={findApi}
          screen={findScreen}
          onScreen={setFindScreen}
          onOpenClient={(id) => { const c = clients.find((x) => x.id === id); if (c) setOpen(c); }}
          onOpenClients={() => navigate('clients')}
        />,
      )}

      {view === 'promises' && <PromisesTracker api={promisesApi} {...(backToMore ? { back: backToMore } : {})} />}

      {view === 'meetings' && (
        <Meetings
          api={meetingsApi}
          clients={clients.map((c) => ({ id: c.id, name: c.name }))}
          timeZone={session.user.timezone}
          onCreateClient={async (name) => {
            const created = await clientsApi.create(name);
            setClients((prev) => [created, ...prev]);
            return { id: created.id, name: created.name };
          }}
        />
      )}

      {view === 'alerts' && (
        <>
          <Alerts api={proactiveApi} onSetOutcome={async (id, choice) => { await clientsApi.setOutcome(id, choice); }} />
          <MoveSuggestions api={noteMoveApi} clients={clients.map((c) => ({ id: c.id, name: c.name }))} />
          <ConfirmChitQueue api={promisesApi} captures={recallApi} kept={promisesApi} />
        </>
      )}

      {view === 'bookscan' && gated(
        <>
          <BookScan api={bookScanApi} />
          <ShareCard api={shareCardApi} referralCode={session.user.referralCode} referralsEnabled={referralsEnabled} />
        </>,
      )}

      {view === 'ledger' && <Ledger api={ledgerApi} {...(backToMore ? { back: backToMore } : {})} onOpenInventory={() => navigate('inventory')} />}

      {view === 'inventory' && <Inventory api={inventoryApi} clients={clients.map((c) => ({ id: c.id, name: c.name, phone: c.phone ?? null }))} onSubscribe={startCheckout} {...(backToMore ? { back: backToMore } : {})} />}

      {view === 'settings' && (
        <Page testId="settings" label="Settings">
          <PageHeader title="Settings" />
          <Section>
            <ul className="ui-list">
              <ListRow title="Subscription" meta="Your plan, messages, and adding more" onOpen={() => navigate('subscription')} openLabel="Subscription" trailing={<span aria-hidden="true" className="ui-caption">›</span>} />
              <ListRow title="Account" meta="Your email, signing out, your data" onOpen={() => navigate('account')} openLabel="Account" trailing={<span aria-hidden="true" className="ui-caption">›</span>} />
            </ul>
          </Section>
          <Section title="Time zone"><TimezoneSetting current={session.user.timezone} api={auth} /></Section>
          <Section title="Notifications"><NotificationSetup state={readPushState()} api={notificationApi} /></Section>
          <WhatsAppSetting />
          {/* Connect WhatsApp (absent while switched off for the rep) */}
          <WhatsAppConnectSetting onOpen={(where) => { setConnectPicker(where === 'picker'); navigate('connect'); }} onClientsRemoved={() => void reloadClients()} />
          <Section title="Tell clients you keep notes"><DisclosureLine /></Section>
        </Page>
      )}

      {/* Connect WhatsApp: the rep connects their WhatsApp Business app once and picks who Tovira follows. Its other
          path ("I use normal WhatsApp") is the existing import of an exported chat. */}
      {view === 'connect' && (
        <ConnectWhatsApp
          key={connectPicker ? 'picker' : 'connect'}
          startInPicker={connectPicker}
          back={backTo('clients')}
          onImportChat={() => { setClientsAction('newFromChat'); navigate('clients'); }}
          onOpenSubscription={openSubscription}
          onClientsRemoved={() => void reloadClients()}
        />
      )}

      {/* [P37 → P39] Subscription: the plan, the trial or renewal date, the usage bar, "Buy more usage" right under
          it (an active subscriber only), and Manage billing. The one home of the top-up picker. */}
      {view === 'subscription' && (
        <Page testId="subscription" label="Subscription">
          <PageHeader title="Subscription" back={backTo('settings')} />
          <section id="subscription" aria-label="Subscription" className="ui-section">
            <Billing api={billingApi} timeZone={session.user.timezone ?? null} onChanged={() => setPlanVersion((n) => n + 1)} />
            {/* [P11-1] a trial rep at 100% gets Subscribe now here → checkout, instead of a dead end. */}
            <UsageMeter
              key={`usage-${planVersion}`}
              api={usageApi}
              onSubscribe={startCheckout}
              onUpdateCard={() => void billingApi.portal().then((url) => { if (url) window.location.href = url; })}
              awaitingTopUp={awaitingTopUp}
              onTopUpSettled={() => {
                setAwaitingTopUp(false);
                try { const u = new URL(window.location.href); u.searchParams.delete('topup'); window.history.replaceState({}, '', `${u.pathname}${u.search}`); } catch { /* jsdom */ }
              }}
            />
          </section>
        </Page>
      )}

      {/* [P39] Account: who is signed in, Log out (moved off every page), and the rep's data. */}
      {view === 'account' && (
        <Page testId="account" label="Account">
          <PageHeader title="Account" back={backTo('settings')} />
          <Section title="Signed in as">
            <p className="ui-body" data-testid="account-email">{session.user.email}</p>
            <p className="ui-secondary">{session.user.emailVerified ? 'Email confirmed' : 'Email not confirmed yet'}</p>
            <div><Button onClick={onLogout}>Log out</Button></div>
          </Section>
          <Section title="Your data"><AccountControls api={accountApi} onDeleted={onLogout} /></Section>
        </Page>
      )}

      {view === 'clients' && (
        <div className={isDesktop ? 'tov-split' : undefined}>
          <div className={isDesktop ? 'tov-split__rail' : undefined}>
          {clientsAction ? (
            /* [P39] "New client from a chat" / "Import several chats" are sub-screens with a back to Clients. */
            <Page testId="clients-action" label={clientsAction === 'newFromChat' ? 'New client from a chat' : 'Import several chats'}>
              <PageHeader
                title={clientsAction === 'newFromChat' ? 'New client from a chat' : 'Import several chats'}
                back={{ label: 'Clients', onBack: () => { setClientsAction(null); setOnboardingImport(false); setStagedImport(null); setChatSeed(null); } }}
              />
              {clientsAction === 'newFromChat'
                ? <BulkImport
                    key={stagedImport ? `staged-${stagedImport}` : 'single'} api={bulkImportApi} single onSubscribe={startCheckout} onOpenSubscription={openSubscription}
                    {...(stagedImport ? { stagedBatchId: stagedImport } : {})}
                    {...(chatSeed && !stagedImport ? { initialFile: chatSeed } : {})}
                    onOpenBookScan={() => { loadSeeding(); setClientsAction(null); setOnboardingImport(false); setView('bookscan'); }}
                    onClientReady={onboardingImport ? undefined : (id) => void openImportedClient(id)}
                  />
                : <BulkImport key="several" api={bulkImportApi} onSubscribe={startCheckout} onOpenSubscription={openSubscription} onOpenBookScan={() => setView('bookscan')} />}
            </Page>
          ) : (
          <Page testId="clients-page" label="Clients">
          {/* [P39] One primary action: "+ Add client" opens a sheet with the three ways in. */}
          <PageHeader
            title="Clients"
            action={<Button variant="primary" size="sm" data-tour="add-client" aria-haspopup="dialog" onClick={() => setAddSheet('menu')}>+ New client</Button>}
          />
          {/* [P36-1] Capture lives inside a client; a chat for a client you don't have yet starts here. */}
          {(sharedContent || sharedContentB64) && (
            <div data-testid="shared-chat">
              <SharedChatPicker
                api={bulkImportApi}
                clients={clients.map((c) => ({ id: c.id, name: c.name }))}
                content={sharedContent}
                contentB64={sharedContentB64}
                onChooseClient={(id) => { const c = clients.find((x) => x.id === id); if (c) openSharedOn(c); }}
                onNewClient={(n) => void clientsApi.create(n).then((created) => { setClients((prev) => [created, ...prev]); openSharedOn(created); })}
              />
            </div>
          )}

          <div className="ui-stack">
            {/* [CLIENT-SEARCH] One box searches name + alias + phone + email together. The value stays in React
                state and is matched in the browser — it is never put in the request URL. [P39-3] The sort is an
                icon button on the same row, opening a sheet. */}
            <SearchInput
              label="Search clients by name, alias, phone or email"
              placeholder="Search clients"
              value={query}
              onChange={setQuery}
              trailing={<IconButton label="Sort clients" aria-haspopup="dialog" onClick={() => setSortSheet(true)}>⇅</IconButton>}
            />
            {/* [LEAD-STATUS] Filter chips with per-bucket counts; the active one is highlighted. */}
            <LeadStatusFilterBar filter={leadFilter} counts={leadCounts} onChange={setLeadFilter} />
          </div>

          {renderLeadToast()}
          {renderProcessingToast()}

          {(search.active ? visibleHits.length === 0 : visibleClients.length === 0) ? (
            clients.length === 0 && clientsFailed ? (
              /* [P90-1] the list did not come back: an error with Try again, never "No clients yet." */
              <LoadError what="your clients" onRetry={() => void reloadClients()} />
            ) : clients.length === 0 ? (
              <EmptyState
                data-testid="clients-empty"
                title="No clients yet."
                action={<Button variant="primary" onClick={() => setAddSheet('menu')}>+ New client</Button>}
              >
                Add your first client: type it, record a voice note, or import a WhatsApp chat.
              </EmptyState>
            ) : search.active ? (
              <EmptyState
                data-testid="clients-empty"
                title={`No clients match “${query.trim()}”.`}
                action={<Button data-testid="search-clear-empty" onClick={() => setQuery('')}>Clear search</Button>}
              />
            ) : (
              <EmptyState
                data-testid="clients-empty"
                title="No clients match this filter."
                action={leadFilter !== 'all' ? <Button onClick={() => setLeadFilter('all')}>Show all</Button> : undefined}
              />
            )
          ) : (
            <ul className="ui-list" data-testid="clients-list">
              {search.active
                ? visibleHits.map((h) => (
                    <ClientRow
                      key={h.client.id}
                      client={h.client}
                      onOpen={() => setOpen(h.client)}
                      onOpenStatus={() => setStatusSheetFor(h.client)}
                      match={{ field: h.field, value: h.value, ranges: h.ranges }}
                      summary={rows[h.client.id]}
                      processing={rowProcessing(h.client.id)}
                    />
                  ))
                : visibleClients.map((c) => (
                    <ClientRow key={c.id} client={c} summary={rows[c.id]} processing={rowProcessing(c.id)} onOpen={() => setOpen(c)} onOpenStatus={() => setStatusSheetFor(c)} />
                  ))}
            </ul>
          )}

          {/* [P57 · owner] + New client: Type it, Record a voice note, or Import a WhatsApp chat (the existing flow). */}
          <NewClient
            open={addSheet === 'menu'}
            onClose={() => { setAddSheet(null); setStagedSource(null); }}
            api={clientsApi}
            sources={sourcesApi}
            messagesLeft={messagesLeft}
            initialSource={stagedSource}
            onSourceAdded={(added) => void openAfterSource(added)}
            startRecorder={startNewClientRecorder}
            drafts={voiceDrafts}
            onSaveRecording={(clientId, blob, recordedAt) => outbox.enqueue({ id: randomId(), clientId, blob, createdAt: recordedAt }).then(() => undefined)}
            onDone={openAfterNewClient}
            onSent={(c, kind) => announce(kind, c.name)} // [P65]
            onImportChat={(seed) => { setChatSeed(seed?.file ?? (seed?.text ? new File([seed.text], 'WhatsApp chat.txt', { type: 'text/plain' }) : null)); setClientsAction('newFromChat'); }}
            onImportSeveral={() => setClientsAction('importSeveral')}
            onConnectWhatsApp={() => { setConnectPicker(false); navigate('connect'); }}
          />
          <Sheet open={sortSheet} onClose={() => setSortSheet(false)} title="Sort clients">
            {/* [P36-6] Sort: last message (default), name, or most overdue promises. */}
            <div role="radiogroup" aria-label="Sort clients" className="ui-stack ui-gap-1">
              {SORT_OPTIONS.map((o) => (
                <button key={o.value} type="button" role="radio" aria-checked={sortBy === o.value} className="ui-sheet__option" onClick={() => { setSortBy(o.value); setSortSheet(false); }}>
                  <span>{o.label}{sortBy === o.value ? ' ✓' : ''}</span>
                </button>
              ))}
            </div>
          </Sheet>
          </Page>
          )}
          </div>
          {isDesktop && (
            <div className="tov-split__detail">
              {open ? (
                <ClientDetail client={open} clients={clients.map((c) => ({ id: c.id, name: c.name }))} onBack={() => setOpen(null)} onSubscribe={startCheckout} onOpenLeadSheet={() => setStatusSheetFor(open)} timeZone={session.user.timezone} billingStatus={billing?.status} onOpenClient={(id) => { const c = clients.find((x) => x.id === id); if (c) setOpen(c); }} onRenamed={applyRename} initialImport={sharedFor && sharedFor.clientId === open.id ? sharedFor : undefined} onOpenSubscription={openSubscription} processing={itemsFor(open.id)} onCaptured={(kind, waiting) => announce(kind, open.name, waiting)} messagesLeft={messagesLeft} onRetry={async (noteId) => { const ok = await processingApi.retry(noteId); processing.kick(); return ok; }} onWaitingRead={processing.kick} />
              ) : (
                <p style={{ color: 'var(--text-secondary)' }}>Select a client to open their book.</p>
              )}
            </div>
          )}
          <LeadStatusSheet client={statusSheetFor} suggestion={statusSheetFor ? suggestions.get(statusSheetFor.id) ?? null : null} onClose={() => setStatusSheetFor(null)} onPick={(s, outcome) => void changeLeadStatus(statusSheetFor!, s, { outcome })} />
            <OutcomeSheet client={outcomeFor} onClose={() => setOutcomeFor(null)} onPick={(o) => { const c = outcomeFor!; setOutcomeFor(null); void setClientOutcome(c, o); }} />
        </div>
      )}
      </ErrorBoundary>
      {waStep && <WhatsAppFirstStep onDone={closeWaStep} />}
      {tour && !waStep && (
        <Tour
          mode={tour.mode}
          startStep={tour.start}
          api={tourApi}
          billing={billingApi}
          usage={usageApi}
          notifications={notificationApi}
          standalone={readPushState().standalone}
          onNavigate={(v) => { setOpen(null); setClientsAction(null); setView(v); }}
          onFinish={() => {
            // "Import your first chat" → New client from a chat; the Day-One Book Scan follows the import.
            setTour(null);
            setOnboardingImport(true);
            setClientsAction('newFromChat');
            setView('clients');
          }}
        />
      )}
    </AppShell>
  );
}

function ClientDetail({ client, clients = [], onBack, backLabel = 'Clients', onSubscribe, onOpenLeadSheet, timeZone, billingStatus, onOpenClient, initialImport, onOpenSubscription, onRenamed, processing = [], onCaptured, onRetry, onWaitingRead, messagesLeft = null }: { client: ClientSummary; clients?: Array<{ id: string; name: string }>; onBack: () => void; /** [P39-8] where back goes ("Clients", "Find", "Today") */ backLabel?: string; onSubscribe: (plan: Plan) => void; onOpenLeadSheet?: () => void; timeZone?: string; billingStatus?: string; onOpenClient?: (clientId: string) => void; /** [P36-2] a shared chat to import here, prefilled */ initialImport?: { content: string; contentB64: string }; /** [P37] */ onOpenSubscription?: () => void; /** [P49] the client was renamed (or the rename undone) */ onRenamed?: (c: ClientSummary) => void; /** [P65] what Tovira is doing with this client's captures */ processing?: ProcessingItem[]; /** [P65] the rep just sent something ([P101] waiting: it waits for messages) */ onCaptured?: (kind: CaptureKind, waiting?: boolean) => void; /** [P101] the rep's messages left; null until known */ messagesLeft?: number | null; /** [P65] Try again */ onRetry?: (noteId: string) => Promise<boolean>; /** Connect WhatsApp: waiting messages were just handed to the reader */ onWaitingRead?: () => void }): JSX.Element {
  const [notes, setNotes] = useState<NoteSummary[]>([]);
  const [pending, setPending] = useState<PendingRecording[]>([]);
  // [P84-9] the packs a chat waiting for messages offers (labels only); none for a trial
  const [packs, setPacks] = useState<Array<{ id: string; label: string }>>([]);
  const waitingForMessages = processing.some((i) => i.state === 'held' && i.hold === 'messages');
  useEffect(() => {
    if (!waitingForMessages) return;
    let live = true;
    void usageApi.status().then((s) => { if (live) setPacks(s?.canTopUp ? s.options.map((o) => ({ id: o.id, label: o.label })) : []); });
    return () => { live = false; };
  }, [waitingForMessages]);
  const [active, setActive] = useState<ActiveRecording | null>(null);
  const [recStartedAt, setRecStartedAt] = useState<number | null>(null); // [P36-5] the recorder's timer
  const [status, setStatus] = useState<string | null>(null);
  const [paste, setPaste] = useState('');
  const [brief, setBrief] = useState<Brief | typeof LOCKED | DailyLimit | null>(null);
  const [showImport, setShowImport] = useState(!!initialImport);
  const [phone, setPhone] = useState<string | null>(client.phone);
  // Notes the server refused to extract because of the trial seeding ceiling. We
  // stop retrying them and show the non-scary ceiling state (no client-side math).
  const [ceilingNoteIds, setCeilingNoteIds] = useState<Set<string>>(new Set());
  // [POINTERS · D8] the client-thread pointers card — appears once pointers exist (after an import),
  // and updates silently as later voice/paste extractions revise the set (refreshed with the notes).
  const [pointers, setPointers] = useState<{ pointers: Pointer[]; disclosure: string | null }>({ pointers: [], disclosure: null });
  // [P36-5] the page's summaries (from the stored record) and the people around the deal.
  const [overview, setOverview] = useState<ClientOverview | null>(null);
  const [stakeholders, setStakeholders] = useState<Stakeholder[]>([]);
  const [addOpen, setAddOpen] = useState(!!initialImport);
  const [capture, setCapture] = useState<'voice' | 'paste' | 'import' | 'source' | null>(initialImport ? 'import' : null);


  const refresh = (): void => {
    void clientsApi.getPointers(client.id).then(setPointers);
    void clientPageApi.overview(client.id).then(setOverview);
    void clientsApi.getStakeholders(client.id).then(setStakeholders).catch(() => setStakeholders([]));
    void clientsApi.listNotes(client.id).then(async (list) => {
      setNotes(list);
      // Advance any notes through the pipeline: transcribe, then extract. Skip
      // notes already blocked by the ceiling — retrying just hits it again.
      const toTranscribe = list.filter((n) => n.status === 'pending_transcription');
      // [P16-3c] Skip a note already at the ceiling OR blocked by billing (lapsed trial / failed payment /
      // spent allowance) — the server would only 402 it and the sweep skips it anyway; it resumes when the
      // block clears. (Pure helper so the skip is unit-tested.)
      const toExtract = notesToExtract(list, ceilingNoteIds);
      if (toTranscribe.length > 0 || toExtract.length > 0) {
        const extractResults: Array<{ id: string; status?: string }> = [];
        await Promise.all([
          ...toTranscribe.map((n) => clientsApi.transcribeNote(n.id)),
          ...toExtract.map(async (n) => {
            const r = await clientsApi.extractNote(n.id);
            extractResults.push({ id: n.id, status: r.status });
          }),
        ]);
        const blocked = extractResults.filter((r) => r.status === 'trial_limit').map((r) => r.id);
        if (blocked.length > 0) setCeilingNoteIds((prev) => new Set([...prev, ...blocked]));
        setNotes(await clientsApi.listNotes(client.id));
      }
    });
    // [P36-3] This client's queued recordings (they always carry their client) — not every client's.
    void outbox.pending().then((p) => setPending(p.filter((r) => r.clientId === client.id)));
  };
  useEffect(() => {
    void outbox.flush().then(refresh);
  }, []);
  // Connect WhatsApp (owner, Prompt 94 follow-up): "Opening a client or a brief reads any waiting messages for that
  // client first, if the rep has messages left." Messages handed to the reader show the way an import does: the
  // processing status is asked again (the status card) and so are this client's notes. Never holds the page.
  // (owner, Prompt 94 small fixes) While they are read the page and an open brief say "Reading N new messages"; when
  // this client has nothing left in flight the line goes, the page reads its data again and so does the open brief.
  const briefRef = useRef(brief);
  briefRef.current = brief;
  const waRead = useReadWaiting(client.id, () => { onWaitingRead?.(); refresh(); }, {
    inFlight: processing.some((i) => i.state === 'working'),
    onDone: () => {
      refresh();
      const b = briefRef.current;
      if (b && b !== LOCKED && !isDailyLimit(b)) void clientsApi.getBrief(client.id).then(setBrief);
    },
  });
  // [ASYNC-EXTRACT] Extraction runs in the background sweep now, so the timeline must POLL to reflect
  // completion (before this, a note sat on "analysing…" forever until a manual action). Poll every 4s
  // while any note is queued/processing; stop the moment all notes are terminal (done/failed).
  useEffect(() => {
    if (!anyExtractionInProgress(notes)) return;
    const t = setInterval(() => {
      void clientsApi.listNotes(client.id).then(setNotes);
    }, 4000);
    return () => clearInterval(t);
  }, [notes, client.id]);

  // [P14-4b → P36-3] A live recording is unsaved work (its audio is only in memory until stop() enqueues it):
  // a service-worker update must prompt, not reload mid-capture. Moved here with capture from the old screen.
  const recordingRef = useRef(false);
  recordingRef.current = active !== null;
  useEffect(() => registerUnsavedSource(() => recordingRef.current), []);

  async function startRec(): Promise<void> {
    setStatus(null);
    const mic = await requestMicrophone();
    if (!mic.granted || !mic.stream) {
      setStatus(mic.guidance ?? 'Microphone unavailable.');
      return;
    }
    setActive(startRecording(mic.stream));
    setRecStartedAt(Date.now());
  }

  async function stopRec(): Promise<void> {
    if (!active) return;
    const blob = await active.stop();
    setActive(null);
    setRecStartedAt(null);
    await outbox.enqueue({ id: randomId(), clientId: client.id, blob, createdAt: Date.now() });
    hapticTick(); // the recording is captured — a commit
    onCaptured?.('voice'); // [P65]
    setCapture(null);
    setAddOpen(false);
    refresh();
  }

  const [pasteTooLong, setPasteTooLong] = useState(false);
  /** [P101 · owner, Prompt 96, 22 Dec] a WhatsApp chat given to "Add a chat, an email or a call": its text, or its file,
   *  carried into the existing chat import so nothing is pasted or chosen twice */
  const [importFromNote, setImportFromNote] = useState<string | null>(null);
  const [importFile, setImportFile] = useState<string | null>(null);
  const chatFromSource = (input: { text?: string; file?: File }): void => {
    if (!input.file) { setImportFile(null); setImportFromNote(input.text ?? ''); setCapture('import'); return; }
    const reader = new FileReader();
    reader.onload = () => {
      if (!(reader.result instanceof ArrayBuffer)) return;
      const bytes = new Uint8Array(reader.result);
      let binary = '';
      for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      setImportFromNote(null); setImportFile(btoa(binary)); setCapture('import');
    };
    reader.readAsArrayBuffer(input.file); // bytes, never text: a .zip must survive intact
  };
  async function savePaste(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    if (!paste.trim()) return;
    setStatus(null);
    // [P101 · owner, Prompt 96, 22 Dec] over 420,000 characters (3,000 messages): nothing is sent and nothing is lost
    if (noteTooLong(paste)) { setPasteTooLong(true); return; }
    try {
      await clientsApi.createPasteNote(client.id, paste);
      hapticTick(); // the message is saved — a commit
      onCaptured?.('typed'); // [P65]
      setPaste('');
      setCapture(null);
      setAddOpen(false);
      refresh();
    } catch (err) {
      setStatus(err instanceof Error ? err.message : 'Could not save the message.');
    }
  }

  // [P36-5] The page's summaries + people count, and which sections the rep keeps open (saved with the account).
  const nowMs = Date.now();
  const { open: sections, toggle } = useSections(clientPageApi);
  // [P65 · owner] When something for this client finishes, the page reloads what was found (before, the details only
  // appeared after reopening the client). A count in the summary opens its section.
  const workingIds = processing.filter((i) => i.state === 'working').map((i) => i.noteId).join(',');
  const prevWorking = useRef(workingIds);
  useEffect(() => {
    const was = prevWorking.current.split(',').filter(Boolean);
    prevWorking.current = workingIds;
    if (was.some((id) => !workingIds.split(',').includes(id))) refresh();
  }, [workingIds]);
  const openSection = (s: SectionLink): void => {
    if (!sections[s]) toggle(s);
    setTimeout(() => document.querySelector(`[data-testid="section-${s}"]`)?.scrollIntoView?.({ behavior: 'smooth', block: 'start' }), 50);
  };
  const people = stakeholders.length;
  const thingsToKeep = pointers.pointers.length;
  const recording = active !== null;

  return (
    <main className="tov-clientpage">
      <Page testId="client-page" label={client.name}>
      {/* [P39-8] PageHeader: the client's name, and a back to wherever the rep came from. */}
      {/* [P49-5] the ⋯ menu: Edit name (absent for a client under an erasure restriction) */}
      <PageHeader title={client.name} back={{ label: backLabel, onBack }} action={onRenamed ? <ClientNameMenu client={client} api={clientsApi} onRenamed={onRenamed} /> : undefined} />
      <ClientHeader
        name={client.name}
        status={client.leadStatus}
        line={headerLine(overview, nowMs)}
        phone={phone}
        phoneEditor={
          <ClientPhoneField
            phone={phone}
            onSave={async (p) => {
              const updated = await clientsApi.setPhone(client.id, p);
              setPhone(updated ? updated.phone : p);
            }}
          />
        }
        onStatus={() => onOpenLeadSheet?.()}
        addOpen={addOpen}
        onAdd={() => { setAddOpen((o) => !o); setCapture(null); }}
      >
        {/* [P36-5] Add: every capture for this client starts here — voice note, a pasted message, a WhatsApp chat. */}
        {/* [P39-8] The Add menu is a sheet; the chosen capture opens under the header. */}
        {/* [P57 · owner] "+ Add note": Type (the pasted-note path, the same as + New client → Type it) or Record (the
            voice-note path); a WhatsApp chat as before. The held "Add a note" capture stays with Find. */}
        <Sheet open={addOpen && !capture} onClose={() => setAddOpen(false)} title={`Add to ${client.name}`}>
          <div className="ui-stack ui-gap-1" role="group" aria-label="Add to this client">
            <button type="button" className="ui-sheet__option" onClick={() => setCapture('paste')}>
              <span>Type</span><span className="ui-sheet__hint">Type or paste a note: needs, budget, dates, what you promised.</span>
            </button>
            <button type="button" className="ui-sheet__option" onClick={() => { setCapture('voice'); void startRec(); }}>
              <span>Record</span><span className="ui-sheet__hint">A voice note, up to 10 minutes.</span>
            </button>
            {/* [P101 · owner, Prompt 96, 22 Dec] one way in for a chat, an email thread or a call transcript (it read
                "Import a WhatsApp chat"); a chat goes on to the same chat import as before */}
            <button type="button" className="ui-sheet__option" onClick={() => setCapture('source')}>
              <span>Add a chat, an email or a call</span><span className="ui-sheet__hint">Paste it or upload a file.</span>
            </button>
          </div>
        </Sheet>
        {(capture === 'voice' || recording) && (
          <div className="tov-capture">
            {recording && recStartedAt !== null && <RecordingTimer startedAt={recStartedAt} maxMs={MAX_RECORDING_MS} />}
            {recording ? (
              <button onClick={() => void stopRec()} style={{ background: 'var(--surface-sunk)', borderColor: 'var(--ink)', color: 'var(--ink)', fontWeight: 600 }}>■ Stop &amp; save</button>
            ) : (
              <button className="tov-primary" onClick={() => void startRec()}>● Record voice note</button>
            )}
          </div>
        )}
        {capture === 'paste' && (
          <form onSubmit={savePaste} className="tov-capture">
            <textarea
              value={paste}
              onChange={(e) => { setPaste(e.target.value); if (!noteTooLong(e.target.value)) setPasteTooLong(false); }}
              placeholder="What do you know? Needs, budget, dates, what you promised."
              aria-label="Type a note"
              rows={3}
              style={{ width: '100%' }}
              dir="auto"
            />
            <UsesLine text={paste} messagesLeft={messagesLeft} />
            {pasteTooLong && <NoteTooLong />}
            <button type="submit" disabled={!paste.trim()}>Save note</button>
          </form>
        )}
        {capture === 'source' && (
          <div className="tov-capture">
            <AddSource
              api={sourcesApi}
              clientId={client.id}
              clientName={client.name}
              messagesLeft={messagesLeft}
              onChat={chatFromSource}
              onAdded={(added) => { setCapture(null); setAddOpen(false); refresh(); onCaptured?.(added.kind, added.waiting); }}
              onCancel={() => { setCapture(null); setAddOpen(false); }}
            />
          </div>
        )}
        {(capture === 'import' || showImport) && (
          <div className="tov-capture">
            <ImportChat
              clientId={client.id}
              api={clientsApi}
              onImported={() => {
                setImportFromNote(null); setImportFile(null); // [P101] what "Add a chat, an email or a call" handed over went in
                setShowImport(false);
                setCapture(null);
                setAddOpen(false);
                refresh();
                onCaptured?.('chat'); // [P65]
              }}
              onOpenClient={onOpenClient}
              key={importFromNote !== null ? 'from-text' : importFile ? 'from-file' : 'import'}
              initialContent={importFromNote ?? (importFile ? undefined : initialImport?.content)}
              initialContentBase64={importFile ?? (importFromNote !== null ? undefined : initialImport?.contentB64)}
              onOpenSubscription={onOpenSubscription}
            />
          </div>
        )}
        {status && <p className="ui-danger">{status}</p>}
        {pending.length > 0 && (
          <p style={{ color: 'var(--ink-soft)' }}>
            {pending.length} recording(s) pending upload — they’re saved and will retry automatically.
          </p>
        )}
      </ClientHeader>

      {/* [P65 · owner] what Tovira is doing with what the rep sent here, and what it found */}
      <ProcessingCard
        items={processing}
        onOpenSection={openSection}
        onRetry={onRetry ?? (async () => false)}
        onTopUp={onOpenSubscription}
        onSubscribe={() => onSubscribe('monthly')}
        onUpdatePayment={onOpenSubscription}
        packs={packs}
      />
      {/* Connect WhatsApp: new messages that wait because the rep has none left */}
      <ReadingWhatsApp reading={waRead.reading} />
      <WaitingWhatsApp waiting={waRead.waiting} onAddMessages={onOpenSubscription} />

      {/* [P69 · owner] the core promise, first on the page: what the client said they care about, each with its source */}
      <Accordion id="cares" title={CARES_TITLE} summary={caresSummary(overview?.caresAbout)} open={sections.cares} onToggle={() => toggle('cares')}>
        {overview ? <CaresAboutList items={overview.caresAbout ?? []} /> : <p className="tov-muted">Loading…</p>}
      </Accordion>

      <Accordion id="meeting" title="Before your next meeting" summary={thingsToKeep > 0 ? `${thingsToKeep} thing${thingsToKeep === 1 ? '' : 's'} to keep in mind` : null} open={sections.meeting} onToggle={() => toggle('meeting')}>
        {pointers.pointers.length > 0 && <PointersCard clientName={client.name} clientId={client.id} pointers={pointers.pointers} disclosure={pointers.disclosure} />}
        <button onClick={() => void waRead.read().then(() => clientsApi.getBrief(client.id)).then(setBrief)} style={{ marginTop: 'var(--space-3)' }}>Pre-meeting brief</button>
        {brief === LOCKED ? (
          <Locked onSubscribe={onSubscribe} status={billingStatus} />
        ) : isDailyLimit(brief) ? (
          /* [P99 · owner, Prompt 92] 200 brief opens a day: said kindly, and that it resets tomorrow */
          <p role="status" data-testid="brief-daily-limit" className="ui-secondary">{brief.dailyLimit}</p>
        ) : (
          brief && <><ReadingWhatsApp reading={waRead.reading} brief /><BriefPanel brief={brief} clientId={client.id} onChange={() => void clientsApi.getBrief(client.id).then(setBrief)} /></>
        )}
      </Accordion>

      <Accordion id="wants" title="What they want" summary={wantsSummary(overview)} open={sections.wants} onToggle={() => toggle('wants')}>
        {overview ? <WantsSection overview={overview} /> : <p className="tov-muted">Loading…</p>}
        <ClientInventory api={inventoryApi} clientId={client.id} />
      </Accordion>

      <Accordion id="promises" title="Promises" summary={promisesSummary(overview)} open={sections.promises} onToggle={() => toggle('promises')}>
        {overview ? <PromisesSection overview={overview} clientName={client.name} clientId={client.id} /> : <p className="tov-muted">Loading…</p>}
      </Accordion>

      <Accordion id="meetings" title="Meetings" summary={meetingsSummary(overview, timeZone)} open={sections.meetings} onToggle={() => toggle('meetings')}>
        {overview ? <MeetingsSection overview={overview} timeZone={timeZone} /> : <p className="tov-muted">Loading…</p>}
      </Accordion>

      <Accordion id="people" title="People involved" summary={people > 0 ? `${people} ${people === 1 ? 'person' : 'people'}` : null} open={sections.people} onToggle={() => toggle('people')}>
        <StakeholderMap clientId={client.id} api={{ getStakeholders: async () => stakeholders }} />
      </Accordion>

      <Accordion id="conversations" title="Conversations" summary={conversationsSummary(overview?.conversations ?? [])} open={sections.conversations} onToggle={() => toggle('conversations')}>
        <Conversations
          notes={notes}
          entries={overview?.conversations ?? []}
          ceilingNoteIds={ceilingNoteIds}
          onSubscribe={onSubscribe}
          renderFollowUp={(noteId) => <FollowUpDraft noteId={noteId} api={clientsApi} phone={phone ?? undefined} onSubscribe={onSubscribe} status={billingStatus} />}
          move={{
            api: noteMoveApi,
            clientId: client.id,
            clients: clients.filter((c) => c.id !== client.id),
            // The row stays in place showing "Moved to X · Undo" (the control owns that state) so the
            // reverse-move Undo stays reachable; on the next reload the note is correctly gone from here.
          }}
        />
      </Accordion>
      </Page>
    </main>
  );
}


/** [P46-4] exported for the AI-text render guard. */
export function BriefPanel({ brief, clientId, onChange }: { brief: Brief; clientId?: string; onChange: () => void }): JSX.Element {
  if (brief.empty) {
    return (
      <section style={briefBox}>
        <p style={{ color: 'var(--text-secondary)', margin: 0 }}>Nothing logged yet for {brief.clientName}. Capture a note to build a brief.</p>
      </section>
    );
  }
  return (
    // A prepared memo (§6): the client name in Fraunces, sections ruled by hairlines.
    <section style={briefBox}>
      <h2 style={{ marginTop: 0, marginBottom: 'var(--space-1)' }}>{brief.clientName}</h2>
      <p className="tov-stamp" style={{ margin: '0 0 var(--space-2)' }}>Pre-meeting brief</p>
      {/* [P69 · owner] first: what the client said they care about, each with its source (was "Personal notes", at the bottom) */}
      {brief.caresAbout && brief.caresAbout.length > 0 && (
        <div style={briefSection} data-testid="brief-cares">
          <div className="tov-stamp">{CARES_TITLE}</div>
          <div style={{ marginTop: 'var(--space-2)' }}><CaresAboutList items={brief.caresAbout} /></div>
        </div>
      )}
      {brief.pointers && brief.pointers.length > 0 && (
        <div style={briefSection}>
          <PointersCard clientName={brief.clientName} clientId={clientId} pointers={brief.pointers} disclosure={brief.pointersDisclosure ?? null} />
        </div>
      )}
      {brief.openPromises.length > 0 && (
        <div style={briefSection}>
          {/* [P18-10b] open promises now carry their receipt (verbatim quote + date). */}
          <BriefOpenPromises promises={brief.openPromises} />
        </div>
      )}
      {brief.needsConfirmation.length > 0 && (
        <div style={briefSection}>
          <div className="tov-stamp" style={{ color: 'var(--ink-soft)' }}>To confirm (not yet facts)</div>
          <ul>
            {brief.needsConfirmation.map((p) => (
              <li key={p.id}>
                {aiText(p.text)}{' '}
                <button onClick={() => void clientsApi.confirmPromise(p.id).then(onChange)} style={{ marginLeft: 'var(--space-1)' }}>Confirm</button>{' '}
                <button onClick={() => void clientsApi.rejectPromise(p.id).then(onChange)}>Reject</button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {/* [INV-MATCH] The inventory suggestions — the primary surface. Receipt visible, share + dismiss inline. */}
      {clientId && <BriefMatches api={inventoryApi} clientId={clientId} />}
      {brief.keyPeople.length > 0 && (
        <div style={briefSection}>
          <div className="tov-stamp">People</div>
          <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>
            {brief.keyPeople.map((p, i) => {
              const word = ROLE_WORD[p.decision_role] ?? '';
              const blocks = p.decision_role === 'blocker';
              return (
                <li key={i} style={{ display: 'flex', justifyContent: 'space-between', gap: 'var(--space-4)', padding: 'var(--space-1) 0' }}>
                  <span>{p.name ?? 'Unknown'}{p.role ? `, ${aiText(p.role)}` : ''}</span>
                  {word && <span className="tov-stamp" style={blocks ? { color: 'var(--ink)' } : undefined}>{word}</span>}
                </li>
              );
            })}
          </ul>
        </div>
      )}
      {brief.concerns.length > 0 && (
        <div style={briefSection}><div className="tov-stamp">Concerns</div><ul>{brief.concerns.map((c, i) => <li key={i}>{aiText(c)}</li>)}</ul></div>
      )}
      {/* [P69] personal notes now lead the brief inside "What they care about"; an older server without it still shows them here */}
      {!brief.caresAbout && brief.personalNotes.length > 0 && (
        <div style={briefSection}><div className="tov-stamp">Personal notes</div><ul>{brief.personalNotes.map((f, i) => <li key={i}>{f.subject}: {aiText(f.fact)}</li>)}</ul></div>
      )}
      {brief.relatedNotes.length > 0 && (
        <div style={briefSection}>
          <div className="tov-stamp">Recent context</div>
          <div style={{ display: 'grid', gap: 'var(--space-2)', marginTop: 'var(--space-2)' }}>
            {brief.relatedNotes.map((n) => <ReceiptThread key={n.noteId} compact={false} refInfo={{ noteId: n.noteId, span: n.snippet, quote: n.snippet }} />)}
          </div>
        </div>
      )}
    </section>
  );
}

/** Decision-role → the memo's verb (brand: "blocks" is the one claret role). */
const ROLE_WORD: Record<string, string> = {
  decision_maker: 'decides',
  influencer: 'influences',
  blocker: 'blocks',
  unknown: '',
};

const briefBox: React.CSSProperties = {
  border: '1px solid var(--hairline)',
  borderRadius: 'var(--radius-card)',
  padding: 'var(--space-4) var(--space-5)',
  margin: 'var(--space-4) 0',
  background: 'var(--surface-raised)',
};
const briefSection: React.CSSProperties = { borderTop: '1px solid var(--hairline)', paddingTop: 'var(--space-2)', marginTop: 'var(--space-2)' };

/**
 * Dev-only crash trigger. In a production build `import.meta.env.DEV` is false, so this is a no-op that
 * tree-shakes away — it can never throw for a real rep. In dev, `?boom=1` makes it throw during render so
 * the view ErrorBoundary's calm fallback can be captured for QA. Not a route, nothing shippable.
 */
function DevCrash(): JSX.Element | null {
  if (!import.meta.env.DEV) return null;
  let boom = false;
  try { boom = new URLSearchParams(window.location.search).get('boom') === '1'; } catch { boom = false; }
  if (boom) throw new Error('DevCrash: forced render error for ErrorBoundary QA');
  return null;
}

function Centered({ children }: { children: React.ReactNode }): JSX.Element {
  return (
    <div style={{ fontFamily: 'var(--font-sans)', display: 'grid', placeItems: 'center', minHeight: '100vh' }}>
      {children}
    </div>
  );
}
