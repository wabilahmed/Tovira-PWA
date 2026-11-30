import { ProcessingStatusService } from '../services/processing/processing-status.js';
import { AppPresence } from '../services/processing/presence.js';
import { extractionBlockReason } from './notes-routes.js';
import { zonedTodayIso } from '../services/time/zone.js';
import { InMemoryAdminStore } from '../adapters/admin/in-memory-admin-store.js';
import { SamePersonService } from '../services/clients/same-person.js';
import { InMemoryPersonLinkRepository } from '../adapters/clients/in-memory-person-link-repository.js';
import { extractionAliasesFor } from './../services/clients/extraction-aliases.js';
import { InMemoryHotLeadsStore } from '../adapters/leads/in-memory-hot-leads-store.js';
import { AdminAuthService } from '../services/admin/admin-auth-service.js';
import { newAdminLimiter } from './admin-routes.js';
import type { Pool } from 'pg';
import type { ApiDeps } from '../server.js';
import { AuthService } from '../services/auth/auth-service.js';
import { ScryptHasher } from '../services/auth/password.js';
import { InMemoryUserRepository } from '../adapters/auth/in-memory-user-repository.js';
import { InMemorySessionRepository } from '../adapters/auth/in-memory-session-repository.js';
import { InMemoryPasswordResetRepository } from '../adapters/auth/in-memory-password-reset-repository.js';
import { InMemoryEmailVerificationRepository } from '../adapters/auth/in-memory-email-verification-repository.js';
import { AccountEmailService } from '../services/email/account-email-service.js';
import { StubEmailSender } from '../adapters/email/stub-email-sender.js';
import { InMemoryEmailLogRepository } from '../adapters/email/in-memory-email-log-repository.js';
import { InMemoryClientRepository } from '../adapters/clients/in-memory-client-repository.js';
import { InMemoryInventoryRepository } from '../adapters/inventory/in-memory-inventory-repository.js';
import { InventoryService } from '../services/inventory/inventory-service.js';
import { InMemoryNoteRepository } from '../adapters/notes/in-memory-note-repository.js';
import { InMemoryNoteMoveAuditRepository } from '../adapters/notes/in-memory-note-move-audit-repository.js';
import { InMemoryNoteMoveTx } from '../adapters/notes/in-memory-note-move-tx.js';
import { NoteMoveService } from '../services/import/note-move-service.js';
import { IsolatingModelClient } from '../services/import/chat-isolation.js';
import { BulkImportService } from '../services/import/bulk-import-service.js';
import { BulkUpsellService } from '../services/import/bulk-upsell.js';
import { bulkConcurrency } from '../services/import/bulk-extraction.js';
import { TOP_UP_OPTIONS, DEFAULT_MONTHLY_AI_ALLOWANCE_AED, MONTHLY_MESSAGES, TRIAL_MESSAGES } from '../config.js';
import { InMemoryRequirementRepository } from '../adapters/requirements/in-memory-requirement-repository.js';
import { InMemoryInventoryMatchRepository } from '../adapters/inventory/in-memory-inventory-match-repository.js';
import { MatchingService } from '../services/inventory/matching-service.js';
import { InMemoryStorage } from '../adapters/storage/in-memory.js';
import { StubTranscriber } from '../adapters/transcription/stub.js';
import { LeadInviteService } from '../services/leads/lead-invite-service.js';
import { AdminEvents, notesWithFirstCapture } from '../services/access/admin-events.js';
import { accessRequestNotifier } from '../services/access/admin-notify.js';
import type { Transcriber } from '../ports/transcriber.js';
import { TranscriptionService } from '../services/transcription/transcription-service.js';
import { DraftTranscriptCache } from '../services/transcription/draft-transcripts.js';
import { StubModelClient } from '../adapters/model/stub.js';
import type { ModelClient } from '../ports/model.js';
import { NoteSweepService, EXTRACTION_CLAIM_TIMEOUT_MS } from '../services/notes/note-sweep-service.js';
import { createClaimAndExtract } from '../services/notes/claim-and-extract.js';
import { InMemoryFactsRepository } from '../adapters/facts/in-memory-facts-repository.js';
import { InMemoryExtractionLogRepository } from '../adapters/logs/in-memory-extraction-log-repository.js';
import { InMemoryExtractionCounter } from '../adapters/extraction/in-memory-extraction-counter.js';
import { TrialExtractionLimiter } from '../services/extraction/limiter.js';
import { periodKeyFrom } from '../services/spend/period.js';
import { SpendService } from '../services/spend/spend-service.js';
import { InMemorySpendLedgerRepository } from '../adapters/spend/in-memory-spend-ledger-repository.js';
import { InMemoryAiAllowanceRepository } from '../adapters/spend/in-memory-ai-allowance-repository.js';
import { InMemoryAiPauseRepository } from '../adapters/spend/in-memory-ai-pause-repository.js';
import { AllowanceStatusService } from '../services/spend/allowance-status.js';
import { allowanceWindow } from '../services/spend/ai-period.js';
import { createPackCreditor } from '../services/billing/credit-pack.js';
import { messagesToRead } from '../services/import/reading-estimate.js';
import { InMemoryModelCallEventStore } from '../adapters/spend/in-memory-model-call-event-store.js';
import { InMemoryTrainingLogStatsRepository } from '../adapters/logs/in-memory-training-log-stats-repository.js';
import { TrainingLogStatsService } from '../services/facts/training-log-stats.js';
import { InMemorySpendOverrideRepository } from '../adapters/spend/in-memory-spend-override-repository.js';

/** [HEALTH-LEAK] a known ops token so tests can exercise the authenticated /health + /ops surfaces. */
export const TEST_OPS_TOKEN = 'test-ops-token';
/** [P46-6c.1] the dedicated admin 2FA key in tests (never the ops token). */
export const TEST_ADMIN_TOTP_KEY = 'test-admin-totp-key-0123456789abcdef';
/** [P45] the admin email configured in tests (ADMIN_EMAILS). */
export const TEST_ADMIN_EMAIL = 'wabil@tovira.io';
import { StubEmbedder } from '../adapters/embedding/stub.js';
import { ExtractionService } from '../services/extraction/extraction-service.js';
import type { ExtractionLimiter } from '../services/extraction/limiter.js';
import { BriefService } from '../services/brief/brief-service.js';
import { FollowUpService } from '../services/followup/follow-up-service.js';
import { InMemoryCorrectionRepository } from '../adapters/corrections/in-memory-correction-repository.js';
import { InMemoryRepGlossaryRepository } from '../adapters/glossary/in-memory-rep-glossary-repository.js';
import { InMemoryClientPointerRepository } from '../adapters/import/in-memory-client-pointer-repository.js';
import { InMemoryContactAliasRepository, InMemoryRepNameRepository } from '../adapters/import/in-memory-contact-alias-repository.js';
import { InMemoryImportAckRepository } from '../adapters/import/in-memory-import-ack-repository.js';
import { InMemoryMeetingRepository } from '../adapters/meetings/in-memory-meeting-repository.js';
import { ClientOverviewService } from '../services/clients/client-overview.js';
import { TourService } from '../services/tour/tour-service.js';
import { InMemoryTourFunnelRepository } from '../adapters/tour/in-memory-tour-funnel-repository.js';
import { MeetingParser } from '../services/meetings/meeting-parser.js';
import { InMemoryNotificationRepository } from '../adapters/notifications/in-memory-notification-repository.js';
import { ScanService } from '../services/scan/scan-service.js';
import { HeroService } from '../services/hero/hero-service.js';
import { PrioritiesService } from '../services/hero/priorities-service.js';
import { InMemoryPrioritiesRepository } from '../adapters/priorities/in-memory-priorities-repository.js';
import { BookScanService } from '../services/book-scan/book-scan-service.js';
import { FindService } from '../services/find/find-service.js';
import { KeptSuggestionService } from '../services/promises/kept-suggestion-service.js';
import { InMemoryKeptSuggestionRepository } from '../adapters/promises/in-memory-kept-suggestion-repository.js';
import { BulkBatchNotifier } from '../services/import/bulk-batch-notifier.js';
import { InMemoryVisitStore } from '../adapters/visits/in-memory-visit-store.js';
import { VisitService } from '../services/visits/visits.js';
import { GameEvents } from '../services/visits/game-events.js';
import { ImportCompletionService } from '../services/notes/import-completion-service.js';
import { InMemoryRecallSessionRepository } from '../adapters/recall/in-memory-recall-session-repository.js';
import { AskCaptureService } from '../services/recall/ask-capture-service.js';
import { CorpusStatsService } from '../services/corpus/corpus-service.js';
import { MondayDigestService } from '../services/monday/monday-service.js';
import { LedgerService } from '../services/ledger/ledger-service.js';
import { InMemoryLedgerRepository } from '../adapters/ledger/in-memory-ledger-repository.js';
import { ReferralService } from '../services/referral/referral-service.js';
import { InMemoryReferralRepository } from '../adapters/referral/in-memory-referral-repository.js';
import { BillingService } from '../services/billing/billing-service.js';
import { canRunAi } from '../services/billing/billing-access.js';
import { InMemorySubscriptionRepository, InMemoryTrialGrantRepository, InMemoryWebhookEventRepository } from '../adapters/billing/in-memory.js';
import { StubStripeGateway } from '../adapters/billing/stub-stripe.js';
import { AccountService } from '../services/account/account-service.js';
import { ActivationService } from '../services/analytics/activation-service.js';
import { InMemoryActivationRepository, InMemoryAnalytics } from '../adapters/analytics/in-memory.js';
import { InMemoryPushSubscriptionRepository } from '../adapters/push/in-memory-push-subscription-repository.js';
import { StubPushSender } from '../adapters/push/stub-sender.js';
import { PushDispatchService } from '../services/push/push-dispatch-service.js';
import { InMemoryImageRepository } from '../adapters/images/in-memory-image-repository.js';
import { InMemoryJobRunStore } from '../adapters/scheduler/in-memory-scheduled-jobs.js';
import { InMemoryAccessRequestRepository } from '../adapters/access/in-memory-access-request-repository.js';
import { InMemoryInviteRepository } from '../adapters/access/in-memory-invite-repository.js';
import { InMemoryErasureRequestRepository } from '../adapters/erasure/in-memory-erasure-request-repository.js';
import { RestrictionService } from '../services/erasure/restriction.js';
import { surfacingRepos, restrictingRequirements, restrictingFacts } from '../services/erasure/surface-filter.js';
import { InMemoryAccessApprovalTx } from '../adapters/access/in-memory-access-approval-tx.js';
import { InMemoryInviteActivationTx } from '../adapters/access/in-memory-invite-activation-tx.js';
import { AccessRequestService } from '../services/access/access-request-service.js';
import { AccessApprovalService, INVITE_RESEND_MAX_PER_DAY } from '../services/access/access-approval-service.js';
import { FixedWindowRateLimiter } from '../services/security/rate-limiter.js';
import { ModelMetricsRegistry } from '../services/metrics/model-metrics.js';
import { ledgerEntries } from '../services/ledger/ledger-entries.js';
import { AccessAnswersService } from '../services/access/access-answers-service.js';
import { syncWonEntry } from '../services/ledger/won-after-suggestion.js';
import { WinBackService } from '../services/ledger/win-back.js';
import { InMemoryGoingQuietAlertRepository } from '../adapters/ledger/in-memory-going-quiet-alert-repository.js';
import { longChatLimit } from '../services/import/long-chat.js';

export interface TestDeps extends ApiDeps {
  /** [P83] the stub Stripe gateway (a test reads the checkouts it opened, with the amount charged). */
  stripeStub: StubStripeGateway;
  /** [P47] the kept-suggestion store (the erasure guard seeds one). */
  keptSuggestionRepo: InMemoryKeptSuggestionRepository;
  /** [P50-2] */
  samePerson: SamePersonService;
  storage: InMemoryStorage;
  notes: InMemoryNoteRepository;
  clients: InMemoryClientRepository;
  inventory: InventoryService;
  inventoryRepo: InMemoryInventoryRepository;
  inventoryMatches: InMemoryInventoryMatchRepository;
  requirements: InMemoryRequirementRepository;
  ledger: LedgerService;
  recallSessions: InMemoryRecallSessionRepository;
  extractionCounter: InMemoryExtractionCounter;
  /** [ASYNC-EXTRACT] Run the background sweep (the real async processor) N passes — how tests drive
   *  extraction now that /extract only accepts + queues. Defaults to 2 passes (transcription → extraction). */
  runSweep: (passes?: number) => Promise<void>;
  /** [USAGE-ALLOWANCE] drive an account to 100% of the monthly allowance (stopped-state tests). */
  exhaustAllowance: (userId: string) => Promise<void>;
  /** [SPEND-INSTRUMENT] the spend cap service — seed spend with `spend.recordAed(...)` to test at-cap behaviour. */
  spend: SpendService;
  /** [USAGE-ALLOWANCE] the monthly-allowance ledger + status — seed to test the stopped state (D4/D5). */
  aiAllowance: InMemoryAiAllowanceRepository;
  aiPause: InMemoryAiPauseRepository;
  allowanceStatus: AllowanceStatusService;
  /** [SPEND-INSTRUMENT] the durable per-call event store — seed with `.record(...)` to test /ops/spend/by-class. */
  modelCallEvents: InMemoryModelCallEventStore;
  /** [BETA-3] the in-memory access-request store, exposed so tests can assert persistence (.count()). */
  accessRequests: InMemoryAccessRequestRepository;
  /** [P63-7] the cookieless visit counter's store (assert nothing personal is kept). */
  visitStore: InMemoryVisitStore;
  /** [BETA-5] the approval/invite service + the invite store, exposed for ops + unusable-account tests. */
  accessApproval: AccessApprovalService;
  invites: InMemoryInviteRepository;
  /** [BETA-5/6] the stub email sender, exposed so tests can read sent emails (e.g. the invite link). */
  emailSender: StubEmailSender;
  /** [TASK 2] the erasure-request store, exposed so tests can open/withdraw a processing restriction. */
  erasureRequests: InMemoryErasureRequestRepository;
  /** [P45] the admin plane (wabil@tovira.io is the configured admin), exposed for admin tests. */
  adminStore: InMemoryAdminStore;
  hotLeads: InMemoryHotLeadsStore;
  /** [P58-4] shifts the lead-invite clock (Resend after 3 days, the 14-day link) */
  leadInviteClock: { offsetMs: number };
  /** [P65-1] shifts the processing status's clock ("a day later") */
  processingClock: { offsetMs: number };
  /** [P65-5] whether the rep's app is open (a recent status poll) */
  presence: AppPresence;
  adminAuth: AdminAuthService;
}

/**
 * Build a full in-memory ApiDeps for HTTP tests. Central so adding a dependency
 * touches one place, not every test file.
 */
export function buildInMemoryDeps(
  overrides: Partial<ApiDeps> = {},
  opts: { extractionLimiter?: ExtractionLimiter; enforceVerification?: boolean; modelClient?: ModelClient; /** [P57-4] what the recording "said" */ transcriber?: Transcriber } = {},
): TestDeps {
  const stubPool = { query: async () => ({ rows: [] }) } as unknown as Pool;
  const authUsers = new InMemoryUserRepository();
  const invites = new InMemoryInviteRepository();
  const accessRequests = new InMemoryAccessRequestRepository();
  const hasher = new ScryptHasher();
  const inviteActivation = new InMemoryInviteActivationTx(invites, authUsers, accessRequests);
  const hotLeads = new InMemoryHotLeadsStore(); // [P45-3]
  const visitStore = new InMemoryVisitStore(); // [P63-7]
  const visitService = new VisitService(visitStore);
  let adminEvents: AdminEvents | null = null; // [P60] set once the email sender exists (below)
  const auth = new AuthService({
    users: authUsers,
    sessions: new InMemorySessionRepository(),
    passwordResets: new InMemoryPasswordResetRepository(),
    emailVerifications: new InMemoryEmailVerificationRepository(),
    hasher,
    sessionTtlMs: 60 * 60 * 1000,
    invites, // [BETA-5] invite-pending accounts are unreachable by password reset
    inviteActivation, // [BETA-6] invite acceptance: consume + set password + accept terms, atomic
    onAccountActivated: async (email) => { await hotLeads.markSignedUpByEmail(email, Date.now()); }, // [P45-3]
    onSignedIn: async (userId, email) => { await adminEvents?.signedIn(userId, email); }, // [P60]
  });
  // [P60] a person's first chat import or voice note tells the admin (the one place such notes are created)
  const notes = notesWithFirstCapture(new InMemoryNoteRepository(), async (userId, kind) => {
    const u = await authUsers.findById(userId);
    if (u && adminEvents) await adminEvents.captured(userId, u.email, kind);
  });
  const storage = new InMemoryStorage();
  const clients = new InMemoryClientRepository();
  const inventoryRepo = new InMemoryInventoryRepository();
  const facts = new InMemoryFactsRepository();
  const transcription = new TranscriptionService(opts.transcriber ?? new StubTranscriber('clear transcript'), notes, storage, undefined, new DraftTranscriptCache()); // [P67-2] as in production
  const embedder = new StubEmbedder(8);
  const ledger = new LedgerService(new InMemoryLedgerRepository());
  const requirements = new InMemoryRequirementRepository();
  const inventoryMatches = new InMemoryInventoryMatchRepository();
  const matching = new MatchingService(inventoryMatches, restrictingRequirements(requirements, { forUser: (u) => restriction.forUser(u) }, notes, clients), inventoryRepo); // [P47]
  const inventory = new InventoryService(inventoryRepo, embedder, ledger, matching); // direction 2 trigger
  const extractionLog = new InMemoryExtractionLogRepository();
  const corrections = new InMemoryCorrectionRepository();
  const repGlossary = new InMemoryRepGlossaryRepository();
  const clientPointers = new InMemoryClientPointerRepository(); // [POINTERS]
  const contactAliases = new InMemoryContactAliasRepository();
  const repNames = new InMemoryRepNameRepository();
  const importAck = new InMemoryImportAckRepository();
  // [TRIAL-FARM] durable extraction counter + the status-aware ceiling (mirrors prod). The resolver
  // forward-references `billing` (declared below); it is only invoked at extraction time, after
  // construction completes, so the reference is resolved by then.
  const extractionCounter = new InMemoryExtractionCounter();
  const defaultExtractionLimiter = new TrialExtractionLimiter(
    (uid, now) => billing.entitlement(uid, now).then((e) => ({
      status: e.status,
      periodKey: periodKeyFrom({ status: e.status, trialEndsAt: e.trialEndsAt, renewsAt: e.renewsAt, periodStart: e.periodStart }, now).key,
    })),
    extractionCounter,
    { trial: 100, paid: 2000 },
  );
  const extractionLimiter = opts.extractionLimiter ?? defaultExtractionLimiter;
  // [TASK 2] One erasure-request store + restriction reader, shared across every surfacing/model path,
  // so a test can open a restriction (erasureRequests.create / ErasureRequestService.open) and see it
  // withheld everywhere. Exposed on TestDeps as `erasureRequests`.
  const erasureRequestRepo = new InMemoryErasureRequestRepository();
  const restriction = new RestrictionService({ requests: erasureRequestRepo });
  // [P24-2] delivered promises → To Confirm suggestions (never auto-done), same as index.ts.
  const keptSuggestionRepo = new InMemoryKeptSuggestionRepository();
  // [P47] a restricted person's promise never surfaces as a suggestion: promises are read through the restriction
  const keptSuggestions = new KeptSuggestionService({ suggestions: keptSuggestionRepo, facts: restrictingFacts(facts, restriction, notes, clients), clients, restriction, notes });
  // [P50-2] "same person?" questions, as in index.ts
  const personLinks = new InMemoryPersonLinkRepository();
  const samePerson = new SamePersonService({ links: personLinks, clients, notes, aliases: contactAliases, restriction });
  const extraction = new ExtractionService(
    // [BULK-IMPORT · Task 4 / D1] enforce one-chat-per-request in the harness too.
    new IsolatingModelClient(opts.modelClient ?? new StubModelClient()),
    clients,
    notes,
    facts,
    embedder,
    extractionLog,
    'stub',
    repGlossary,
    undefined, // router
    extractionLimiter,
    undefined, // cacheTtl
    undefined, // meetings
    (uid: string) => auth.timezoneFor(uid), // meetingTimezone: the rep's zone, as index.ts wires it ([P57-2] the capture day)
    requirements,
    matching, // direction 1 trigger
    undefined, // importCost
    // [USAGE-ALLOWANCE · D4] extraction defers when the rep is at 100% of the allowance (forward-refs
    // `allowanceStatus`, declared below; invoked only at extraction time). Replaces the retired cap.
    (uid: string) => allowanceStatus.isExhausted(uid), // allowanceExhausted
    extractionAliasesFor(contactAliases), // [ALIAS-NORMALISE] + [P49-3] previous names fold on the exact name only
    undefined, // health
    // [TRIAL-FARM] verification gate — extraction requires a verified email (the one paid op). Tests
    // default to VERIFIED (verification is a precondition, proven by the dedicated verification test);
    // pass opts.enforceVerification to exercise the real emailVerified-backed gate.
    opts.enforceVerification
      ? { isVerified: (uid: string) => auth.getPublicUser(uid).then((u) => u?.emailVerified ?? false) }
      : { isVerified: async () => true },
    clientPointers, // [POINTERS]
    restriction, // [TASK 2]
    undefined, // windowing (EXTRACT_WINDOWED off, as in prod)
    keptSuggestions, // [P24-2]
    samePerson, // [P50-2]
  );
  const meetings = new InMemoryMeetingRepository();
  // [P40-2] read-only surfaces see the restricted views; the export and the erasure read the real repos.
  const surfacing = surfacingRepos({ notes, facts, meetings, requirements, clients }, restriction);
  const brief = new BriefService(clients, notes, surfacing.facts, embedder, clientPointers, restriction, contactAliases, surfacing.requirements);
  const followUp = new FollowUpService(new StubModelClient(), notes, restriction);
  const noteMove = new NoteMoveService(notes, facts, meetings, new InMemoryNoteMoveTx(notes, facts, meetings, clients, new InMemoryNoteMoveAuditRepository(), requirements, inventoryMatches));
  const meetingParser = new MeetingParser(new StubModelClient(), clients);
  const notifications = new InMemoryNotificationRepository();
  const scan = new ScanService(clients, surfacing.meetings, surfacing.facts, notifications, surfacing.notes); // [P40-2]
  const pushSubscriptions = new InMemoryPushSubscriptionRepository();
  const pushSender = new StubPushSender();
  const pushDispatch = new PushDispatchService(pushSender, pushSubscriptions, notifications);
  const images = new InMemoryImageRepository();
  const recallSessions = new InMemoryRecallSessionRepository();
  const askCapture = new AskCaptureService({ notes, clients, facts, embedder, extraction, corrections, extractionLog, requirements });
  const hero = new HeroService({ clients, facts: surfacing.facts, meetings: surfacing.meetings, notes }, { minClients: 5, minNotes: 20 }, 30, 90, matching, restriction); // [P47] restricted views
  const stripeStub = new StubStripeGateway('whsec_test');
  const billing = new BillingService(new InMemorySubscriptionRepository(), new InMemoryTrialGrantRepository(), new InMemoryWebhookEventRepository(), stripeStub, 7);
  // [SPEND-INSTRUMENT] The durable spend cap (mirrors prod): status-aware caps (trial 20 / paid 45),
  // period-bucketed. Wired into the sweep's canSpend skip + the extraction spendGate so a capped rep's
  // extraction QUEUES (sweep leaves it untouched) rather than spends — now testable end-to-end.
  const spend = new SpendService(
    new InMemorySpendLedgerRepository(),
    (uid, now) => billing.entitlement(uid, now).then((e) => periodKeyFrom({ status: e.status, trialEndsAt: e.trialEndsAt, renewsAt: e.renewsAt, periodStart: e.periodStart }, now).key),
    { capAed: 45, trialCapAed: 20, warnFraction: 0.8 },
  );
  // [USAGE-ALLOWANCE] The monthly-allowance ledger + status (mirrors prod). Exposed on deps so a test can
  // exhaust an account (reserve/settle to 100%, or trigger a refusal for the sticky-exhausted display).
  const aiAllowance = new InMemoryAiAllowanceRepository();
  const aiPause = new InMemoryAiPauseRepository();
  const allowanceStatus = new AllowanceStatusService({
    allowance: aiAllowance,
    allowanceAed: DEFAULT_MONTHLY_AI_ALLOWANCE_AED,
    messagesAllowance: MONTHLY_MESSAGES,
    trialAllowanceAed: 30, // [P84-5] mirrors prod: a trial has 5,000 messages and an AED 30 gate
    trialMessagesAllowance: TRIAL_MESSAGES,
    // [P96] mirrors index.ts: the rep's chosen plan and its AED gate (AED 6 per 1,000 messages)
    planFor: async (uid) => { const e = await billing.entitlement(uid, Date.now()); return e.planMessages != null ? { messages: e.planMessages, aed: (e.planMessages * DEFAULT_MONTHLY_AI_ALLOWANCE_AED) / MONTHLY_MESSAGES } : null; },
    billingWindowFor: (uid) => billing.entitlement(uid, Date.now()).then((e) => ({ status: e.status, trialEndsAt: e.trialEndsAt, renewsAt: e.renewsAt, periodStart: e.periodStart })),
  });
  // [USAGE-ALLOWANCE · D12] credit a confirmed top-up to the rep's current window (mirrors index.ts).
  const creditPack = createPackCreditor({
    allowance: aiAllowance, monthlyAllowanceAed: DEFAULT_MONTHLY_AI_ALLOWANCE_AED, monthlyMessages: MONTHLY_MESSAGES,
    windowFor: async (userId) => {
      const e = await billing.entitlement(userId, Date.now());
      const w = allowanceWindow({ status: e.status, trialEndsAt: e.trialEndsAt, renewsAt: e.renewsAt, periodStart: e.periodStart }, Date.now());
      return { key: w.key, startMs: w.startMs };
    },
    warn: () => {},
  });
  billing.setTopUpHandler(async (eventId, userId, optionId, amountPaid, currency) => { await creditPack(eventId, userId, optionId, amountPaid, currency); });
  const modelCallEvents = new InMemoryModelCallEventStore();
  // [ASYNC-EXTRACT] The production processor — extraction is async by default, so tests drive it via
  // the SWEEP (the real path), not by an inline /extract. `runSweep()` runs a bounded number of passes
  // (transcription → extraction takes two), mirroring index.ts wiring incl. the verification skip.
  const claimAndExtract = createClaimAndExtract({
    claim: (u, id, now) => notes.claimForExtraction(u, id, now),
    extract: (u, id, today, o) => extraction.extractNote(u, id, today, o),
    chargeMessages: async (u, id) => allowanceStatus.chargeMessages(u, id, messagesToRead((await notes.findByIdForUser(u, id))?.messages ?? [])), // [P83] mirrors index.ts
    refundMessages: async (u, id) => { await allowanceStatus.refundMessages(u, id); }, // [P84-6] mirrors index.ts
  });
  // [P21-D / BULK-08] Same notification wiring as index.ts: per-note import_complete on settle, suppressed
  // for notes in a bulk batch, which emits one aggregate instead.
  const bulkBatch = new BulkBatchNotifier((userId, alerts, nowMs) => pushDispatch.dispatch(userId, alerts, nowMs));
  const importCompletion = new ImportCompletionService({
    notes,
    clients,
    dispatch: (userId, alerts, nowMs) => pushDispatch.dispatch(userId, alerts, nowMs),
    isBulkNote: bulkBatch.isBulkNote,
    // [P65-5 · owner] every kind; pushed only when the app is closed and reading took over 30 seconds
    kinds: ['chat', 'voice', 'typed'],
    shouldPush: (u, n) => (n.settledAt ?? Date.now()) - n.createdAt > 30_000 && !presence.isOpen(u),
    onFailure: async (u, n, kind) => { const user = await authUsers.findById(u); if (user && adminEvents) await adminEvents.processingFailed(user.email, kind, n); }, // [P65-6] as index.ts
  });
  const noteSweep = new NoteSweepService({
    allUserIds: () => auth.allUserIds(),
    listPending: (u) => notes.listPendingByUser(u).then((rows) => rows.map((n) => ({ id: n.id, status: n.status, sweepAttempts: n.sweepAttempts }))),
    transcribe: (u, id) => transcription.transcribeNote(u, id).then(() => undefined),
    extract: (u, id, today) => claimAndExtract(u, id, today).then(() => undefined),
    reclaim: (u) => notes.reclaimStaleExtracting(u, Date.now(), EXTRACTION_CLAIM_TIMEOUT_MS).then(() => undefined),
    onSettled: (u, id) => importCompletion.onNoteSettled(u, id), // IMPORT-DONE (mirrors index.ts)
    setAttempts: (u, id, n) => notes.update(u, id, { sweepAttempts: n }),
    markNeedsReview: (u, id) => notes.update(u, id, { status: 'needs_review' }),
    refundMessages: async (u, id) => { await allowanceStatus.refundMessages(u, id); }, // [P84-6]
    isVerified: opts.enforceVerification ? (u: string) => auth.getPublicUser(u).then((x) => x?.emailVerified ?? false) : undefined,
    allow: (u: string) => extractionLimiter.allow(u), // [ASYNC-EXTRACT] ceiling skip (mirrors prod)
    // [USAGE-ALLOWANCE · D4 / BILLING-DUNNING · D3 / P14-1] queue waits unless the rep may spend now:
    // NOT exhausted AND canRunAi (entitled + not AI-paused). Mirrors the production wiring in index.ts.
    canSpend: async (u: string) => !(await allowanceStatus.isExhausted(u)) && canRunAi(await billing.entitlement(u, Date.now())),
  });
  const runSweep = async (passes = 2): Promise<void> => {
    const today = new Date().toISOString().slice(0, 10);
    for (let i = 0; i < passes; i++) await noteSweep.sweep(today);
  };
  // [USAGE-ALLOWANCE] Drive an account to 100% for stopped-state tests: reserve the whole allowance in
  // this rep's current window (leaves it exhausted — spent+reserved >= available).
  const exhaustAllowance = async (userId: string): Promise<void> => {
    const e = await billing.entitlement(userId, Date.now());
    const w = allowanceWindow({ status: e.status, trialEndsAt: e.trialEndsAt, renewsAt: e.renewsAt, periodStart: e.periodStart }, Date.now());
    await aiAllowance.ensureMonth(userId, w.key, w.startMs, DEFAULT_MONTHLY_AI_ALLOWANCE_AED);
    await aiAllowance.reserve(userId, w.key, DEFAULT_MONTHLY_AI_ALLOWANCE_AED, Date.now() + 3_600_000);
  };
  const emailSender = new StubEmailSender();
  adminEvents = new AdminEvents({ email: emailSender, adminEmails: [TEST_ADMIN_EMAIL], log: new InMemoryEmailLogRepository(), requests: accessRequests, appBaseUrl: 'https://tovira.io' });
  const accountEmail = new AccountEmailService(emailSender, new InMemoryEmailLogRepository(), 'http://localhost:5173');
  const referral = new ReferralService(new InMemoryReferralRepository(), billing, (code) => auth.findUserIdByReferralCode(code));
  const accessApproval = new AccessApprovalService({
    requests: accessRequests,
    tx: new InMemoryAccessApprovalTx(authUsers, invites, accessRequests),
    hasher,
    invites, // [BETA-8] the resend flow reads/re-issues invites
    resendLimiter: new FixedWindowRateLimiter(INVITE_RESEND_MAX_PER_DAY, 24 * 60 * 60 * 1000),
    sendInvite: (to, url, extra) => accountEmail.sendInvite(to, url, extra),
    applyReferral: (code, userId, email) => referral.apply(code, userId, email),
    appBaseUrl: 'http://localhost:5173',
  });

  const bulkImport = new BulkImportService({
    clients,
    notes,
    aliases: contactAliases, // [P49-2] as in production (index.ts): bulk matching and speaker roles see every alias
    extract: (u, id, today) => claimAndExtract(u, id, today),
    isExhausted: (u) => allowanceStatus.isExhausted(u),
    isPaused: () => aiPause.getPaused(),
    concurrency: bulkConcurrency(5),
    longChatLimit: longChatLimit(true), // [P79-EMERGENCY] as in production (index.ts: windowing on, the emergency limit)
    requirements, // [P85-1] as in production
    allowanceAed: DEFAULT_MONTHLY_AI_ALLOWANCE_AED,
    modelId: 'stub',
    repNames,
    bulkNotes: bulkBatch.bulkNotes,
    onBatchComplete: bulkBatch.onBatchComplete,
  });
  const bulkUpsell = new BulkUpsellService({
    topUpOptions: TOP_UP_OPTIONS,
    messagesLeft: async (uid) => (await allowanceStatus.status(uid)).messagesLeft, // [P83]
    canTopUp: async (uid) => (await billing.entitlement(uid, Date.now())).status === 'active',
  });

  // [P37] the required tour + its anonymous funnel
  const tourFunnel = new InMemoryTourFunnelRepository();
  const tour = new TourService({ users: authUsers, funnel: tourFunnel });
  // [P45] the admin plane: its own store and login, separate from reps
  const adminStore = new InMemoryAdminStore();
  const adminAuth = new AdminAuthService({ store: adminStore, hasher: new ScryptHasher(), adminEmails: [TEST_ADMIN_EMAIL], totpKey: TEST_ADMIN_TOTP_KEY, appBaseUrl: 'https://tovira.io', email: emailSender });
  const leadInviteClock = { offsetMs: 0 };
  const processingClock = { offsetMs: 0 }; // [P65-1]
  const presence = new AppPresence(); // [P65-5]
  return {
    hotLeads,
    visitStore,
    visits: visitService, // [P63-7]
    games: new GameEvents(visitStore, visitService), // [P71-T]
    accessRequestsForLeads: accessRequests,
    leadInviteClock,
    leadInvites: new LeadInviteService({ store: hotLeads, users: authUsers, email: emailSender, appBaseUrl: 'https://tovira.io', now: () => Date.now() + leadInviteClock.offsetMs, trialEndedFor: (e) => billing.inboxTrialEndedAt(e, Date.now() + leadInviteClock.offsetMs) }),
    adminStore,
    adminAuth,
    adminRoute: { auth: adminAuth, store: adminStore, limiter: newAdminLimiter() },
    adminFreeAccessUsers: authUsers, // [P72-2]
    clientOverview: new ClientOverviewService({ clients, ...surfacing, aliases: contactAliases, coldThresholdDays: 30, promiseStaleThresholdDays: 90 }),
    pool: stubPool,
    auth,
    clients,
    clientPointers,
    bulkImport,
    bulkUpsell,
    inventory,
    matching,
    inventoryRepo,
    inventoryMatches,
    requirements,
    notes,
    storage,
    transcription,
    extraction,
    followUp,
    facts,
    noteMove,
    aliases: contactAliases,
    repNames,
    corrections,
    repGlossary,
    extractionLog,
    // [HEALTH-LEAK] ops surface with a known token; only opsToken is read by the /health split.
    tour,
    opsRoute: {
      tourFunnel,
      opsToken: TEST_OPS_TOKEN,
      overrides: new InMemorySpendOverrideRepository(),
      spend: { status: async () => ({ periodKey: 'test', spentAed: 0, capAed: 45, state: 'ok' }), report: async () => [] },
      allUserIds: () => auth.allUserIds(),
      modelCallEvents,
      accessApproval,
      aiPause,
    },
    // [TRAINING-METRICS] ttl 0 so tests see fresh numbers on every snapshot() (each call refreshes).
    trainingLog: new TrainingLogStatsService(new InMemoryTrainingLogStatsRepository(extractionLog, corrections), 0),
    brief,
    meetings,
    meetingParser,
    notifications,
    scan,
    scanConfig: { coldThresholdDays: 30, nudgeLeadMs: 24 * 60 * 60 * 1000, reminderWindowDays: 7, chatRefreshStaleDays: 21 },
    pushSubscriptions,
    pushSender,
    vapidPublicKey: 'test-vapid-public',
    pushDispatch,
    images,
    hero,
    priorities: new PrioritiesService(hero, new StubModelClient(), new InMemoryPrioritiesRepository()),
    billing,
    // [PRIVACY-3] purgeables covers every in-memory store the users FK cascade purges in Postgres, so
    // account deletion leaves zero rows in the in-memory model too (recall + S3 archive are purged by
    // AccountService directly). A new store added here without a purge fails the deletion test.
    account: new AccountService(auth, clients, notes, facts, meetings, images, recallSessions, [clients, notes, facts, meetings, inventoryRepo, inventoryMatches, requirements, extractionLog, corrections, images, importAck, extractionCounter, repGlossary, clientPointers, keptSuggestionRepo, personLinks], undefined, contactAliases /* [P49-4] as in production (container.ts): the export carries the aliases */, extractionLog, corrections, repGlossary, storage, clientPointers, inventoryRepo, restriction, requirements),
    recallSessions,
    extractionCounter,
    runSweep,
    exhaustAllowance,
    spend,
    aiAllowance,
    aiPause,
    aiPaused: () => aiPause.getPaused(), // [AUDIT item 4] surfaced via /allowance/status
    allowanceStatus,
    allowanceExhausted: (u: string) => allowanceStatus.isExhausted(u),
    processingClock,
    presence,
    // [P65-1] as index.ts wires it
    processing: {
      status: new ProcessingStatusService({
        notes, clients, facts, requirements, meetings,
        holdReason: (u) => extractionBlockReason({ billing, allowanceExhausted: (x: string) => allowanceStatus.isExhausted(x) } as never, u),
        today: async (u, nowMs) => zonedTodayIso(await auth.timezoneFor(u), new Date(nowMs)),
        // [P84-9] a chat with more to read than is left waits for messages
        messages: { left: async (u) => (await allowanceStatus.status(u)).messagesLeft, isCharged: (u, id) => allowanceStatus.isCharged(u, id) },
      }),
      presence,
      now: () => Date.now() + processingClock.offsetMs,
    },
    modelCallEvents,
    importAck,
    longChatLimit: longChatLimit(true), // [P79-EMERGENCY] as in production (index.ts: windowing on, the emergency limit)
    activation: new ActivationService(new InMemoryActivationRepository(), new InMemoryAnalytics()),
    bookScan: new BookScanService({ clients, notes: surfacing.notes, facts: surfacing.facts }, { coldThresholdDays: 30, upcomingWindowDays: 30 }, keptSuggestions),
    keptSuggestions,
    // [P39-7] Find replaces the free-text Ask: fixed questions over stored data, no model.
    find: new FindService({ clients, facts, notes, requirements: surfacing.requirements /* [P47] a restricted person's wants never reach Find */, hero, restriction, coldThresholdDays: 30, promiseStaleThresholdDays: 90 }),
    askCapture,
    corpus: new CorpusStatsService(clients, notes),
    monday: new MondayDigestService(clients, surfacing.notes, surfacing.facts, notifications, 30, pushDispatch),
    ledger,
    stripeStub,
    keptSuggestionRepo, // [P47] the erasure guard's fixture seeds one
    samePerson, // [P50-2]
    accessAnswers: new AccessAnswersService(accessRequests), // [P46-6c.2]
    // [P47-1] keep "Won after a suggestion" in step with the client's outcome (set, undo, restore)
    onOutcomeChanged: (uid: string, cid: string) => syncWonEntry({ ledger: { listByUser: (u) => ledger.listEvents(u), record: (u, e) => ledger.record(u, e), removeWhere: (u, w) => ledger.removeWhere(u, w) }, clients, shares: inventoryRepo }, uid, cid),
    // [P47-2] going-quiet alerts that reached the rep (Today card shown) and the clients who wrote back within a week
    winBack: new WinBackService({ notesView: surfacing.notes, alerts: new InMemoryGoingQuietAlertRepository(), clients, notes, timezoneFor: (u) => auth.timezoneFor(u), coldThresholdDays: 30, restriction }), // the same rule as Today's card (HeroService, 30)
    ledgerEntries: (uid: string) => ledgerEntries(uid, { ledger: { listByUser: (u) => ledger.listEvents(u) }, inventory: inventoryRepo, matches: inventoryMatches, requirements: surfacing.requirements, clients, restriction }), // [P47] the restricted views: a deal built on a withheld requirement is withheld
    referral,
    accountEmail,
    appBaseUrl: 'http://localhost:5173',
    jobRuns: new InMemoryJobRunStore(),
    modelMetrics: new ModelMetricsRegistry(),
    accessRequest: new AccessRequestService(accessRequests),
    // [P60] what reaches ADMIN_EMAILS, as in production: the request email, and the join/start events
    accessRequestNotify: accessRequestNotifier(accountEmail, [TEST_ADMIN_EMAIL], 'https://tovira.io'),
    adminEvents: adminEvents!,
    accessRequests,
    accessApproval,
    invites,
    emailSender,
    restriction, // [TASK 2] erasure-window restriction, shared with the services above
    erasureRequests: erasureRequestRepo, // [TASK 2] open/withdraw a restriction in tests
    signupEnabled: true, // [BETA-7] tests seed accounts via /auth/signup; prod default is false
    ...overrides,
  } as TestDeps;
}
