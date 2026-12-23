import { ProcessingStatusService } from './services/processing/processing-status.js';
import { AppPresence } from './services/processing/presence.js';
import { extractionBlockReason } from './http/notes-routes.js';
import { zonedTodayIso } from './services/time/zone.js';
import { fileURLToPath } from 'node:url';
import { SamePersonService } from './services/clients/same-person.js';
import { extractionAliasesFor } from './services/clients/extraction-aliases.js';
import { dirname, resolve } from 'node:path';
import { loadConfig, assertDeployReady, describeAdapters, emailConfigSummary, opsSurfaceWarning, TOP_UP_OPTIONS, planGateAed } from './config.js';
import { ClientOverviewService } from './services/clients/client-overview.js';
import { TourService } from './services/tour/tour-service.js';
import { PgTourFunnelRepository } from './adapters/tour/pg-tour-funnel-repository.js';
import { FixedWindowRateLimiter } from './services/security/rate-limiter.js';
import { AccessRequestService } from './services/access/access-request-service.js';
import { PgAccessRequestRepository } from './adapters/access/pg-access-request-repository.js';
import { PgInviteRepository } from './adapters/access/pg-invite-repository.js';
import { PgAccessApprovalTx } from './adapters/access/pg-access-approval-tx.js';
import { PgInviteActivationTx } from './adapters/access/pg-invite-activation-tx.js';
import { AccessApprovalService, INVITE_RESEND_MAX_PER_DAY } from './services/access/access-approval-service.js';
import { AccessRequestRetentionService, ACCESS_REQUEST_RETENTION_DAYS } from './services/access/access-request-retention.js';
import { AudioRetentionService, AUDIO_RETENTION_DAYS } from './services/media/audio-retention-service.js';
import { BulkImportService } from './services/import/bulk-import-service.js';
import { BulkBatchNotifier } from './services/import/bulk-batch-notifier.js';
import { withClaimHeartbeat } from './services/import/claim-heartbeat.js';
import { createCostAlerts } from './services/spend/cost-alerts.js';
import { DailyLimitService } from './services/limits/daily-limits.js';
import { messagesToCharge, messagesToRead } from './services/import/reading-estimate.js';
import { createPackCreditor } from './services/billing/credit-pack.js';
import { planPriceLogLine } from './services/billing/plan-price-log.js';
import { KeptSuggestionService } from './services/promises/kept-suggestion-service.js';
import { BulkBatchRetentionService, BULK_BATCH_TTL_MS } from './services/import/bulk-batch-retention.js';
import { BulkUpsellService } from './services/import/bulk-upsell.js';
import { bulkConcurrency } from './services/import/bulk-extraction.js';
import { PgUserRepository } from './adapters/auth/pg-user-repository.js';
import { PgNoteStoredTimes } from './adapters/notes/pg-note-stored-times.js';
import { InMemoryNoteStoredTimes } from './adapters/notes/in-memory-note-stored-times.js';
import { QuietView } from './services/clients/quiet-view.js';
import { ScanService } from './services/scan/scan-service.js';
import { LeadInviteService } from './services/leads/lead-invite-service.js';
import { AdminEvents, notesWithFirstCapture } from './services/access/admin-events.js';
import { ScryptHasher } from './services/auth/password.js';
import { createPool } from './db/pool.js';
import { loadMigrations, runMigrations } from './db/migrate.js';
import { createApiServer } from './server.js';
import { BookScanService } from './services/book-scan/book-scan-service.js';
import { TrialExtractionLimiter } from './services/extraction/limiter.js';
import { CorpusStatsService } from './services/corpus/corpus-service.js';
import { PrioritiesService } from './services/hero/priorities-service.js';
import { NoteSweepService, DEFAULT_MAX_SWEEP_ATTEMPTS, EXTRACTION_CLAIM_TIMEOUT_MS } from './services/notes/note-sweep-service.js';
import { PgNoteSweepSource } from './adapters/notes/pg-note-sweep-source.js';
import { createClaimAndExtract } from './services/notes/claim-and-extract.js';
import { VisitService } from './services/visits/visits.js';
import { GameEvents } from './services/visits/game-events.js';
import { ImportCompletionService } from './services/notes/import-completion-service.js';
import { TrialEmailService } from './services/email/trial-email-service.js';
import { MondayDigestService } from './services/monday/monday-service.js';
import { DailyDigestService } from './services/digest/daily-digest-service.js';
import { restrictedTodayView } from './services/hero/today-restriction.js';
import { ErasureService } from './services/erasure/erasure-service.js';
import { ErasureRequestService } from './services/erasure/erasure-request-service.js';
import { ReferralService } from './services/referral/referral-service.js';
import { InMemoryReferralRepository } from './adapters/referral/in-memory-referral-repository.js';
import { PgReferralRepository } from './adapters/referral/pg-referral-repository.js';
import {
  createAuthService,
  createClientRepository,
  createInventoryRepository,
  createInventoryService,
  createNoteRepository,
  createStorage,
  createTranscriptionService,
  createTranscriber,
  createFactsRepository,
  createExtractionService,
  createKeptSuggestionRepository,
  createExtractionModelRouter,
  createRecallSessionRepository,
  createAskCaptureService,
  createLedgerService,
  createFollowUpService,
  createExtractionLogRepository,
  createSpendLedgerRepository,
  createAiAllowanceRepository,
  createAiPauseRepository,
  createDailyLimitRepository,
  createEmailSender,
  createEmailLogRepository,
  createOpsAlertRepository,
  createExtractionCounter,
  createModelCallEventStore,
  createCostReportStore,
  createAdminStore,
  createHotLeadsStore,
  createFunnelSource,
  createVisitStore,
  createSpendOverrideRepository,
  createBriefService,
  createCorrectionRepository,
  createRepGlossaryRepository,
  createClientPointerRepository,
  createMeetingRepository,
  createRequirementRepository,
  createInventoryMatchRepository,
  createMatchingService,
  createNoteMoveAuditRepository,
  createNoteMoveTx,
  createNoteMoveService,
  createContactAliasRepository,
  createPersonLinkRepository,
  createImportAckRepository,
  createRepNameRepository,
  createMeetingParser,
  createNotificationRepository,
  scanConfigFrom,
  meetingNudgeWindowMs,
  createPushSubscriptionRepository,
  createPushSender,
  createPushDispatchService,
  createErasureAuditRepository,
  createErasureRequestRepository,
  createRestrictionService,
  createErasureReceiptRepository,
  createAccountEmailService,
  createImageRepository,
  createHeroService,
  createModelClient,
  createPrioritiesRepository,
  createBillingService,
  createBillingDunningService,
  createBillingRetentionService,
  createAccountService,
  createActivationService,
  createJobRunStore,
  createAdvisoryLock,
} from './container.js';
import { ScheduledBrain } from './services/scheduler/scheduled-brain.js';
import { canRunAi } from './services/billing/billing-access.js';
import { OutcomeInferenceService } from './services/outcomes/outcome-inference-service.js';
import { TrainingLogStatsService } from './services/facts/training-log-stats.js';
import { PgTrainingLogStatsRepository } from './adapters/logs/pg-training-log-stats-repository.js';
import { MeetingNudgeService } from './services/scheduler/meeting-nudge-service.js';
import { ScanRunnerService } from './services/scheduler/scan-runner-service.js';
import { NudgeSignalsProvider } from './services/scheduler/nudge-signals.js';
import { modelMetrics } from './services/metrics/model-metrics.js';
import { RecallMetrics } from './services/metrics/recall-metrics.js';
import { FindService } from './services/find/find-service.js';
import { surfacingRepos, restrictingRequirements, restrictingFacts } from './services/erasure/surface-filter.js';
import { ImportCostMetrics } from './services/metrics/import-cost-metrics.js';
import { ExtractionHealthRegistry } from './services/metrics/extraction-health.js';
import { ExtractionCanaryService } from './services/extraction/extraction-canary.js';
import { modelCapabilities } from './adapters/model/capabilities.js';
import { COST_ALERT_AED_PER_1000_MESSAGES, SpendService } from './services/spend/spend-service.js';
import { periodKeyFrom } from './services/spend/period.js';
import { setSpendSink, setModelCallEventSink } from './adapters/model/metered.js';
import { AiGate, setAiGate, PauseFlagCache } from './services/spend/ai-gate.js';
import { AllowanceStatusService } from './services/spend/allowance-status.js';
import { allowanceWindow } from './services/spend/ai-period.js';
import { ModelCallEventService } from './services/spend/model-call-event-service.js';
import { setTranscriptionEventSink } from './adapters/spend/recording-transcriber.js';
import { CostReportService } from './services/spend/cost-report-service.js';
import { AdminAuthService } from './services/admin/admin-auth-service.js';
import { HotLeadSyncService } from './services/leads/hot-lead-sync.js';
import { HttpExpleeClient } from './adapters/leads/explee-client.js';
import { newAdminLimiter } from './http/admin-routes.js';
import { EXTRACTION_SYSTEM_PROMPT, estimateTokens } from './services/extraction/prompt.js';
import { appLinks } from './services/email/email-links.js';
import { ledgerEntries } from './services/ledger/ledger-entries.js';
import { reencryptAdminTotp } from './services/admin/reencrypt-totp.js';
import { AccessAnswersService } from './services/access/access-answers-service.js';
import { accessRequestNotifier, adminAlertSender } from './services/access/admin-notify.js';
import { syncWonEntry } from './services/ledger/won-after-suggestion.js';
import { WinBackService } from './services/ledger/win-back.js';
import { PgGoingQuietAlertRepository } from './adapters/ledger/pg-going-quiet-alert-repository.js';
import { buildWhatsApp } from './whatsapp-wiring.js';
import { buildWaConnect, type BuiltWaConnect } from './wa-connect-wiring.js';
import { waConnectConfigFrom } from './services/wa-connect/config.js';
import { COPY as WA_CONNECT_COPY } from './services/wa-connect/copy.js';
import { isActiveErasure } from './ports/erasure-request-repository.js';
import { withTenant } from './db/tenant.js';
import { PgWaConnectStore } from './adapters/whatsapp/pg-connect-store.js';
import { redactSensitive } from './services/redaction/redact.js';
import { PgWhatsAppLinkStore } from './adapters/whatsapp/pg-whatsapp-store.js';
import { longChatLimit, EMERGENCY_MAX_MESSAGES } from './services/import/long-chat.js';

const here = dirname(fileURLToPath(import.meta.url));
const migrationsDir = resolve(here, '..', 'migrations');

async function main(): Promise<void> {
  // Fail fast on bad config BEFORE opening any connection or port.
  const config = loadConfig();
  // …and on a half-configured real provider (e.g. EMAIL_SENDER=ses with no
  // sender), with every offending key named at once (DEPLOY-READY).
  assertDeployReady(config);
  // [OPS-VISIBILITY] A missing OPS_TOKEN in prod is fail-closed (safe) but silent — warn loudly so a
  // dark ops surface is noticed at boot, not months later. Public /health also reports opsConfigured.
  const opsWarn = opsSurfaceWarning(config);
  if (opsWarn) console.warn(opsWarn);
  // Startup signal: which adapters are live vs stub, so "staging is representative"
  // is verifiable at a glance (and again on GET /health).
  console.log(`[adapters] ${Object.entries(describeAdapters(config)).map(([k, v]) => `${k}=${v}`).join(' ')}`);
  { const e = emailConfigSummary(config); console.log(`[email] provider=${e.provider} from=${e.from} replyTo=${e.replyTo} appOrigin=${e.appOrigin}`); } // [P22-3]

  // Migrations run as the superuser/owner (creates the app role + RLS policies).
  const migrationPool = createPool(config.databaseUrl);
  const client = await migrationPool.connect();
  try {
    const { applied } = await runMigrations(client, loadMigrations(migrationsDir));
    if (applied.length > 0) {
      console.log(`[migrate] applied ${applied.length} migration(s): ${applied.join(', ')}`);
    } else {
      console.log('[migrate] schema up to date');
    }
    // The migration creates the tovira_app role with a dev password; sync it to
    // whatever APP_DATABASE_URL actually uses (prod generates a random one) so
    // the app can authenticate as its RLS-enforced role. Superuser connection.
    if (config.appDatabaseUrl !== config.databaseUrl) {
      const appPw = new URL(config.appDatabaseUrl).password;
      if (appPw) {
        await client.query(`ALTER ROLE tovira_app WITH LOGIN PASSWORD '${appPw.replace(/'/g, "''")}'`);
        console.log('[migrate] synced tovira_app role password');
      }
    }
  } finally {
    client.release();
  }

  // Request-handling queries run through the non-superuser app pool so RLS is
  // enforced (falls back to the superuser URL if APP_DATABASE_URL is unset).
  const appPool = createPool(config.appDatabaseUrl);
  // [BETA-5] Beta intake/invite stores (pre-tenant; same app pool). The invite repo is shared with the
  // auth service so an invite-pending account is unreachable by password reset.
  const invites = new PgInviteRepository(appPool);
  const accessRequests = new PgAccessRequestRepository(appPool);
  const inviteActivation = new PgInviteActivationTx(appPool, new PgUserRepository(appPool));
  // [P45-3] hot leads (owner plane); an activated account with a lead's email marks that lead Signed up
  const hotLeads = createHotLeadsStore(config, migrationPool);
  const visitStore = createVisitStore(config, migrationPool);
  const visits = new VisitService(visitStore); // [P63-7]
  const games = new GameEvents(visitStore, visits); // [P71-T] landing-game counts, same store and rules
  const appPresence = new AppPresence(); // [P65-5]
  // [P60] short emails to ADMIN_EMAILS when someone joins and starts (first sign-in, first chat or voice note)
  const adminEvents = new AdminEvents({ email: createEmailSender(config), adminEmails: config.adminEmails, log: createEmailLogRepository(config, appPool), requests: accessRequests, appBaseUrl: config.appBaseUrl });
  const auth = createAuthService(config, appPool, invites, inviteActivation, async (email) => { await hotLeads.markSignedUpByEmail(email, Date.now()); }, (userId, email) => adminEvents.signedIn(userId, email));
  const accountEmail = createAccountEmailService(config, appPool);
  const emailFor = (userId: string): Promise<string | null> => auth.getPublicUser(userId).then((u) => u?.email ?? null);
  const clients = createClientRepository(config, appPool);
  const inventoryRepo = createInventoryRepository(config, appPool);
  const notes = notesWithFirstCapture(createNoteRepository(config, appPool), async (userId, kind) => {
    const email = await emailFor(userId);
    if (email) await adminEvents.captured(userId, email, kind);
  });
  const storage = createStorage(config);
  const transcription = createTranscriptionService(config, notes, storage);
  const facts = createFactsRepository(config, appPool, migrationPool);
  const extractionLogs = createExtractionLogRepository(config, appPool);
  const corrections = createCorrectionRepository(config, appPool);
  const repGlossary = createRepGlossaryRepository(config, appPool);
  const clientPointers = createClientPointerRepository(config, appPool); // [POINTERS]
  // Billing is created early so the extraction router can read trial status (P5-7).
  // [BILLING-DUNNING] The failed-payment pay link: the Stripe hosted invoice page (3DS) when we have it,
  // else the billing settings page. Export link for the deletion warnings (D8).
  const payUrlFor = async (userId: string): Promise<string> => {
    const url = (await billing.entitlement(userId, Date.now())).hostedInvoiceUrl;
    return url ?? appLinks(config.appBaseUrl).billing; // [P22-4] Settings → Billing (/settings was a 404)
  };
  const dayStamp = (): string => new Date().toISOString().slice(0, 10);
  const billingEmailHook = {
    paymentFailed: async (userId: string, eventId: string) => { const to = await emailFor(userId); if (to) await accountEmail.sendPaymentFailed(userId, to, eventId, await payUrlFor(userId)); },
    subscriptionConfirmed: async (userId: string, eventId: string, renewsAt: number | null) => { const to = await emailFor(userId); if (to) await accountEmail.sendSubscriptionConfirmed(userId, to, eventId, renewsAt); },
    subscriptionCanceled: async (userId: string, eventId: string) => { const to = await emailFor(userId); if (to) await accountEmail.sendSubscriptionCanceled(userId, to, eventId); },
    dailyReminder: async (userId: string) => { const to = await emailFor(userId); if (to) await accountEmail.sendPaymentReminder(userId, to, dayStamp(), await payUrlFor(userId)); },
    suspended: async (userId: string) => { const to = await emailFor(userId); if (to) await accountEmail.sendSuspended(userId, to, await payUrlFor(userId)); },
    subscriptionEnded: async (userId: string) => { const to = await emailFor(userId); if (to) await accountEmail.sendSubscriptionEnded(userId, to); },
    deletionWarning: async (userId: string, daysLeft: 30 | 7) => { const to = await emailFor(userId); if (to) await accountEmail.sendDeletionWarning(userId, to, daysLeft, appLinks(config.appBaseUrl).export /* [P22-4] the Settings export button (/account/export is an API route, not a page) */); },
  };
  const opsAlerts = createOpsAlertRepository(config, migrationPool);
  // [BILLING-DUNNING · ruling 1] Stripe cancelling a subscription BEFORE our day-30 end is an anomaly —
  // alert ops, never silently treat it as ended.
  const billingOpsAlert = (event: string, detail: Record<string, unknown>): Promise<void> =>
    opsAlerts.createIfAbsent({ kind: event, userId: String(detail.userId ?? ''), dedupeKey: `${event}:${String(detail.userId ?? '')}`, detail }).then(() => undefined);
  const billing = createBillingService(config, appPool, billingEmailHook, billingOpsAlert);
  const billingDunning = createBillingDunningService(config, appPool, billingEmailHook);
  // [SPEND-CAP] Durable per-account spend, bucketed by the rep's billing period. The spend sink is
  // set process-wide so every metered model call records against it (no threading through every
  // createModelClient). Enforcement (the sweep/recall gates + the 80% ops alert + override) is wired
  // further down once its stores exist.
  const spendLedger = createSpendLedgerRepository(config, appPool, migrationPool);
  const spendOverrides = createSpendOverrideRepository(config, migrationPool);
  // [P45] The admin console: operator accounts on the owner pool, its own login + 2FA (TOTP secrets sealed with a key
  // derived from OPS_TOKEN, which is never in the database). ADMIN_EMAILS decides who may have an account.
  const adminStore = createAdminStore(config, migrationPool);
  // [P45-3] the hot-leads job: the key lives only inside the Explee client (never logged or returned)
  const hotLeadSync = new HotLeadSyncService({
    api: new HttpExpleeClient(config.expleeApiKey ?? ''), store: hotLeads, apiKeyConfigured: Boolean(config.expleeApiKey),
    adminEmails: config.adminEmails, appBaseUrl: config.appBaseUrl, email: createEmailSender(config),
  });
  // [P46-6c.1] Admin 2FA is sealed with the dedicated ADMIN_TOTP_KEY, never OPS_TOKEN. On boot, move any secret still
  // sealed with the old OPS_TOKEN-derived key to the new one (idempotent), so an enrolled admin never re-enrols.
  if (config.adminTotpKey) {
    const r = await reencryptAdminTotp({ store: adminStore, legacySecret: config.opsToken ?? null, totpKey: config.adminTotpKey }).catch((e: unknown) => {
      console.error('[admin-2fa] re-encryption failed', e instanceof Error ? e.message : 'unknown error');
      return null;
    });
    if (r && (r.reencrypted || r.failed)) console.log(`[admin-2fa] moved to ADMIN_TOTP_KEY: ${r.reencrypted} re-encrypted, ${r.alreadyCurrent} already current, ${r.failed} could not be opened`);
  } else {
    console.warn('[admin-2fa] ADMIN_TOTP_KEY is not set: admin sign-in is unavailable');
  }
  const adminAuth = new AdminAuthService({ store: adminStore, hasher: new ScryptHasher(), adminEmails: config.adminEmails, totpKey: config.adminTotpKey, appBaseUrl: config.appBaseUrl, email: createEmailSender(config) });
  const spendPeriodFor = (uid: string, now: number) => billing.entitlement(uid, now).then((e) => periodKeyFrom({ status: e.status, trialEndsAt: e.trialEndsAt, renewsAt: e.renewsAt, periodStart: e.periodStart }, now).key);
  // [P99 · owner, Prompt 92, 8 Dec] There is no per-rep cost stop. The owner (never the rep) is emailed when a rep's
  // AI cost passes AED 9 per 1,000 messages they are entitled to, and when a single job costs more than AED 30. Both
  // name the account and the figure, and block nothing.
  const costAlerts = createCostAlerts({ opsAlerts, send: adminAlertSender(createEmailSender(config), config.adminEmails), emailFor });
  const spend = new SpendService(spendLedger, spendPeriodFor, { alertAedPerThousand: COST_ALERT_AED_PER_1000_MESSAGES }, () => Date.now(), (u, pk) => spendOverrides.effectiveCap(u, pk), (e) => costAlerts.repOverLine(e),
    // the messages the rep is entitled to in the ledger's period: plan messages (times twelve for a yearly period,
    // whose ledger period is the whole year) plus pack messages (allowanceStatus is built below; this runs at call time)
    async (u) => {
      const [e, s] = await Promise.all([billing.entitlement(u, Date.now()), allowanceStatus.status(u)]);
      return s.messagesAllowance * (!s.trial && e.planInterval === 'year' ? 12 : 1) + (s.messagesTotal - s.messagesAllowance);
    });
  setSpendSink(spend); // every metered model call now records its AED against the rep's period
  // [SPEND-INSTRUMENT] Per-call event log alongside the ledger: class/model/tokens/cache/cost per call
  // (system calls recorded account-less). Cross-tenant ops accounting → the root pool.
  const modelCallEvents = createModelCallEventStore(config, migrationPool);
  setModelCallEventSink(new ModelCallEventService(modelCallEvents, (uid) => spendPeriodFor(uid, Date.now())));
  // [P44-2] The ops cost report's sources: voice-note seconds per transcription, and paid revenue from the webhook.
  const costReportStore = createCostReportStore(config, migrationPool);
  setTranscriptionEventSink({ periodKeyFor: (uid) => spendPeriodFor(uid, Date.now()), record: (e) => costReportStore.recordTranscription(e) });
  billing.setRevenueRecorder({ periodKeyFor: (uid) => spendPeriodFor(uid, Date.now()), record: (e) => costReportStore.recordRevenue(e) });
  // [USAGE-ALLOWANCE] THE GATE. Built here and armed with setAiGate so every gated provider wrapper
  // (model/embedder/transcriber) reserves against the rep's monthly allowance before each call and
  // settles the actual after. The global monthly total feeds a one-shot email alert; it never blocks.
  const aiAllowance = createAiAllowanceRepository(config, appPool, migrationPool);
  // [USAGE-ALLOWANCE · D14] runtime kill switch: DB-backed, read by the gate with a <=30s cache; the
  // AI_PAUSED env still forces pause ON at boot.
  const aiPause = createAiPauseRepository(config, migrationPool);
  const pauseFlag = new PauseFlagCache(aiPause, config.aiPaused);
  const aiAlertSender = createEmailSender(config);
  const aiBillingWindowFor = (uid: string) =>
    billing.entitlement(uid, Date.now()).then((e) => ({ status: e.status, trialEndsAt: e.trialEndsAt, renewsAt: e.renewsAt, periodStart: e.periodStart }));
  // [P96 · owner, Prompt 91] the rep's chosen plan: its messages a month and its AED gate (AED 6 per 1,000 messages)
  const planFor = async (uid: string): Promise<{ messages: number; aed: number } | null> => {
    const e = await billing.entitlement(uid, Date.now());
    return e.planMessages != null ? { messages: e.planMessages, aed: planGateAed(e.planMessages, config.monthlyAiAllowanceAed, config.monthlyMessages) } : null;
  };
  const aiGate = new AiGate({
    allowance: aiAllowance,
    allowanceAed: config.monthlyAiAllowanceAed,
    messagesAllowance: config.monthlyMessages, // [P84-5] a window the gate opens first gets the same figures as the status
    trialAllowanceAed: config.trialAiAllowanceAed,
    trialMessagesAllowance: config.trialMessages,
    planFor,
    alertThresholdAed: config.aiSpendAlertAed,
    billingWindowFor: aiBillingWindowFor,
    isPaused: () => pauseFlag.paused(),
    onAlert: async (ym, totalAed) => {
      console.error(`[ai-spend-alert] global AI spend for ${ym} crossed AED ${config.aiSpendAlertAed}: now AED ${totalAed.toFixed(2)}`);
      // [P46-6c.3] to every address in ADMIN_EMAILS
      {
        await adminAlertSender(aiAlertSender, config.adminEmails)({
          subject: `Tovira AI spend alert — ${ym} crossed AED ${config.aiSpendAlertAed}`,
          text: `Total AI spend across all accounts for ${ym} is now AED ${totalAed.toFixed(2)}, past the AED ${config.aiSpendAlertAed} alert threshold. This is an alert only — nothing was paused or blocked.`,
        });
      }
    },
  });
  setAiGate(aiGate);
  // [USAGE-ALLOWANCE · D4] The rep-facing status + the pre-call "is AI stopped?" check used by import,
  // questions, and the scheduled AI jobs so they refuse/skip up front instead of calling a model to
  // discover it.
  const allowanceStatus = new AllowanceStatusService({ allowance: aiAllowance, allowanceAed: config.monthlyAiAllowanceAed, messagesAllowance: config.monthlyMessages, trialAllowanceAed: config.trialAiAllowanceAed, trialMessagesAllowance: config.trialMessages, planFor, billingWindowFor: aiBillingWindowFor }); // [P84-5] a trial: 5,000 messages, AED 30
  // [P83 · owner] A chat's messages (stripped) are counted once, against the month and then the packs, before it is read.
  // Not enough left → it waits, unread. [P101 · owner, Prompt 96, 22 Dec] An email, a call transcript, a typed note
  // and a voice note count 1 message per 140 characters of the text read, rounded up, minimum 2 [P104 · owner, 23 Dec; it said 1] (this replaces
  // "every note counts as 1" [P99]). A note that is gone counts nothing.
  const chargeChatMessages = async (u: string, id: string): Promise<boolean> => {
    const n = await notes.findByIdForUser(u, id);
    return n ? allowanceStatus.chargeMessages(u, id, messagesToCharge(n)) : true;
  };
  // [P99 · owner, Prompt 92] A capture not yet counted, with fewer messages left than it needs, waits untouched.
  const waitsForMessages = async (u: string, id: string): Promise<boolean> => {
    const n = await notes.findByIdForUser(u, id);
    if (!n || (await allowanceStatus.isCharged(u, id))) return false;
    return messagesToCharge(n) > (await allowanceStatus.status(u)).messagesLeft;
  };
  // [P84-6 · owner] Reading a chat failed for good: give back what was counted for it.
  const refundChatMessages = async (u: string, id: string): Promise<void> => { await allowanceStatus.refundMessages(u, id); };
  // [USAGE-ALLOWANCE · D12] Credit a confirmed top-up to the rep's current window (idempotent via the
  // webhook_events dedupe). Set here because the allowance repo is built after billing.
  // [P83] a pack's messages (and its AED gate headroom) are added only here, after Stripe confirms the payment.
  const creditPack = createPackCreditor({
    allowance: aiAllowance, monthlyAllowanceAed: config.monthlyAiAllowanceAed, monthlyMessages: config.monthlyMessages,
    windowFor: async (userId) => { const w = allowanceWindow(await aiBillingWindowFor(userId), Date.now()); return { key: w.key, startMs: w.startMs }; },
  });
  billing.setTopUpHandler(async (eventId, userId, optionId, amountPaid, currency) => { await creditPack(eventId, userId, optionId, amountPaid, currency); });
  // CAP-ENFORCE: recall keeps working at the cap but is limited to N/day WHILE capped (Wabil's ruling).
  const modelRouter = createExtractionModelRouter(config, (uid, now) => billing.entitlement(uid, now).then((e) => e.status));
  // [TRIAL-FARM] Durable, monotonic extraction counter (not prunable log rows) backs the ceilings.
  const extractionCounter = createExtractionCounter(config, appPool);
  const extractionLimiter = new TrialExtractionLimiter(
    (uid, now) => billing.entitlement(uid, now).then((e) => ({
      status: e.status,
      periodKey: periodKeyFrom({ status: e.status, trialEndsAt: e.trialEndsAt, renewsAt: e.renewsAt, periodStart: e.periodStart }, now).key,
    })),
    extractionCounter,
    { trial: config.trialExtractionCeiling, paid: config.paidExtractionCeiling },
  );
  const meetings = createMeetingRepository(config, appPool);
  const requirements = createRequirementRepository(config, appPool);
  const inventoryMatches = createInventoryMatchRepository(config, appPool);
  // [P47] suggestions read requirements through the erasure-restricted view (a restricted person's words never surface);
  // the restriction is built below, and only read at request time
  const matching = createMatchingService(inventoryMatches, restrictingRequirements(requirements, { forUser: (u) => restriction.forUser(u) }, notes, clients), inventoryRepo);
  const noteMoveAudit = createNoteMoveAuditRepository(config, appPool);
  const noteMoveTx = createNoteMoveTx(config, appPool, notes, facts, meetings, clients, noteMoveAudit, requirements, inventoryMatches);
  const noteMove = createNoteMoveService(notes, facts, meetings, noteMoveTx);
  // [ALIAS] learned WhatsApp contact aliases + the rep's own display name (import counterpart id).
  const contactAliases = createContactAliasRepository(config, appPool);
  const repNames = createRepNameRepository(config, appPool);
  const importAck = createImportAckRepository(config, appPool);
  // NUDGE-UNCONFIRMED: extraction persists proposed meetings (confirmed:false) so they can be
  // surfaced and confirmed; the timezone resolves a proposed wall-clock to an absolute instant.
  // COST-IMPORT-METRIC: a rolling per-rep import cost, recorded at extraction time for imports.
  // [P99 · owner, Prompt 92] each finished chat read is one job: over AED 30, the owner is told
  const importCost = new ImportCostMetrics(undefined, undefined, (r) => { void costAlerts.job({ userId: r.userId, costAed: r.costAed, calls: r.calls }).catch(() => undefined); });
  const extractionHealth = new ExtractionHealthRegistry(); // [EXTRACT-STOPREASON] starved-output counter
  // [EXTRACTION-METRICS] extraction-log volume on /health, via the SUPERUSER pool (cross-tenant, RLS
  // would hide it). Cached by the service so the ALB health check never triggers a DB scan. Warmed at startup.
  const trainingLogStats = new TrainingLogStatsService(new PgTrainingLogStatsRepository(migrationPool));
  void trainingLogStats.refresh();
  // [TRIAL-FARM] Extraction — the one paid, unbounded-cost operation — is gated on a verified email.
  const verifiedGate = { isVerified: (uid: string) => auth.getPublicUser(uid).then((u) => u?.emailVerified ?? false) };
  // [TASK 2] One erasure-request store + one restriction reader, shared by the erasure service and every
  // surfacing/model path, so a restricted counterparty is withheld everywhere from a single source.
  const erasureRequestRepo = createErasureRequestRepository(config, appPool);
  const restriction = createRestrictionService(erasureRequestRepo);
  // [P24-2] delivered promises become To Confirm suggestions — never auto-completed.
  // [P47] a restricted person's promise never surfaces as a suggestion: promises are read through the restriction
  const keptSuggestions = new KeptSuggestionService({ suggestions: createKeptSuggestionRepository(config, appPool), facts: restrictingFacts(facts, restriction, notes, clients), clients, restriction, notes });
  // [P50-2] "Is 'Khalid' the same person as Khalid Al Mansoori?": asked after extraction, answered in Needs your answer
  const samePerson = new SamePersonService({ links: createPersonLinkRepository(config, appPool), clients, notes, aliases: contactAliases, restriction });
  const extraction = createExtractionService(config, clients, notes, facts, extractionLogs, repGlossary, modelRouter, extractionLimiter, meetings, (userId) => auth.timezoneFor(userId), requirements, matching, importCost, undefined, extractionAliasesFor(contactAliases), extractionHealth, verifiedGate, clientPointers, restriction, keptSuggestions, samePerson);
  // [EXTRACT-CANARY] one real extraction call/day over the SAME Sonnet path, asserting a text block
  // comes back — the pennies/hours tripwire for the decay class that reached a blind test.
  const extractionCanary = new ExtractionCanaryService(createModelClient(config));
  const followUp = createFollowUpService(config, notes, restriction);
  // [P40-2] read-only surfaces see the restricted views; the export and the erasure read the real repos.
  const surfacing = surfacingRepos({ notes, facts, meetings, requirements, clients }, restriction);
  const brief = createBriefService(config, clients, notes, surfacing.facts, clientPointers, restriction, contactAliases, surfacing.requirements);
  const meetingParser = createMeetingParser(config, clients);
  const notifications = createNotificationRepository(config, appPool);
  // [P40-2] alerts, nudges and their push/email are built from the restricted views
  // [P105 · owner, Prompt 98] "First import is calm": no going-cold alert for a client whose quiet comes from an old
  // chat, email or call that was added (or from the rep's first 7 days); one summary on Today instead. Read from
  // stored dates, nothing new is stored. The nightly "looks lost" rule counts from when Tovira has watched the silence.
  const accountUsers = new PgUserRepository(appPool);
  const quiet = new QuietView({
    clients,
    stored: config.authStore === 'postgres' ? new PgNoteStoredTimes(appPool) : new InMemoryNoteStoredTimes(clients, notes),
    accountCreatedAt: (userId) => accountUsers.findById(userId).then((u) => u?.createdAt ?? null).catch(() => null),
    coldThresholdDays: config.coldThresholdDays,
    withheld: async (userId) => { const r = await restriction.forUser(userId); return (name) => r.active && r.restrictsWho(name); },
  });
  const calmIds = (userId: string): Promise<Set<string>> => quiet.calmIds(userId);
  const scan = new ScanService(clients, surfacing.meetings, surfacing.facts, notifications, surfacing.notes, (userId) => auth.timezoneFor(userId), calmIds);
  const pushSubscriptions = createPushSubscriptionRepository(config, appPool);
  const pushSender = createPushSender(config);
  const pushDispatch = createPushDispatchService(pushSender, pushSubscriptions, notifications);
  // [ERASURE] single-counterparty erasure (Terms 4.9), operator-run via the ops route.
  // [ERASURE-SUMMARY] the certified extractor for re-summarising a note after the requester's messages
  // are removed. A metered client, but every rewrite request carries spendClass 'erasure' and NO userId,
  // so it records account-less — never a rep's spend cap or extraction ceiling (erasure is legal, not usage).
  const erasure = new ErasureService({ clients, notes, audit: createErasureAuditRepository(config, appPool), blobStorage: storage, repGlossary, summariser: createModelClient(config, 'extraction'), clientPointers });
  // [ERASURE-RECEIPT] the proof-of-erasure store uses the ROOT pool (migrationPool): it has no RLS and
  // no user_id/FK, so it is not tenant data and it survives the rep deleting their account.
  const erasureRequests = new ErasureRequestService({ erasure, requests: erasureRequestRepo, receipts: createErasureReceiptRepository(config, migrationPool), notifications, dispatch: (userId, alerts) => pushDispatch.dispatch(userId, alerts) });
  const images = createImageRepository(config, appPool);
  // [P47] Today, Deals at risk and patterns read promises and meetings through the erasure-restricted views
  const hero = createHeroService(config, clients, surfacing.facts, surfacing.meetings, notes, matching, restriction);
  // Daily priorities: precomputed nightly, cached; app-opens serve the cache
  // (cost-guard #3, P4b-3). Uses the priorities-class model (see routing).
  const prioritiesRepo = createPrioritiesRepository(config, appPool);
  const priorities = new PrioritiesService(hero, createModelClient(config, 'priorities'), prioritiesRepo, {
    timezoneFor: (userId) => auth.timezoneFor(userId),
    // [P16-JOBS] The nightly precompute runs for every rep; gate the model call per rep on entitlement so
    // it never ranks (and never spends) for a rep who isn't entitled — same canRunAi the sweep uses.
    canUseAi: (userId) => billing.entitlement(userId, Date.now()).then(canRunAi),
  });
  // NOTIF-REWORK: the daily digest reads the SAME precomputed priorities cache (never recomputes).
  const dailyDigest = new DailyDigestService({ priorities: prioritiesRepo, notifications, dispatch: (userId, alerts) => pushDispatch.dispatch(userId, alerts), timezoneFor: (userId) => auth.timezoneFor(userId), withhold: async (userId, actions) => {
    // [P105] the digest counts what Today shows: no going-cold card for a calm client
    const calm = await calmIds(userId);
    return (await restrictedTodayView(restriction, notes, clients)(userId, actions)).filter((a) => !(a.kind === 'cold' && a.clientId && calm.has(a.clientId)));
  } }); // [P87-3]
  // Note sweep (FLOWS-7): advance any rep's stuck pending notes so a voice note or a
  // deferred import (IMPORT-ASYNC) never stalls; bounded retries → terminal
  // needs_review, never lost.
  // [IMPORT-DONE] notify the waiting rep when a deferred import finishes (success or failure).
  // [P20-3 / BULK-08] Notes currently owned by an in-flight bulk batch — their per-note import_complete
  // is suppressed in favour of the batch's one aggregate notification. Shared across the in-process
  // sweep + bulk orchestrator (both run in this process via the ScheduledBrain).
  const bulkBatch = new BulkBatchNotifier((userId, alerts, nowMs) => pushDispatch.dispatch(userId, alerts, nowMs));
  const importCompletion = new ImportCompletionService({
    notes,
    clients,
    dispatch: (userId, alerts, nowMs) => pushDispatch.dispatch(userId, alerts, nowMs),
    isBulkNote: bulkBatch.isBulkNote,
    // [P65-5 · owner] every kind; pushed only when the app is closed and reading took over 30 seconds
    kinds: ['chat', 'voice', 'typed'],
    shouldPush: (u, n) => (n.settledAt ?? Date.now()) - n.createdAt > 30_000 && !appPresence.isOpen(u),
    // [P65-6 · owner] a failure on our side emails the admins (rep, path, error class)
    onFailure: async (u, n, kind) => { const email = await emailFor(u); if (email) await adminEvents.processingFailed(email, kind, n); },
  });
  // [RULING 2 items 2/5/6] The single claim-then-extract path shared by the sweep and the bulk
  // orchestrator. It is the ONE call site that passes forceAllowance (inside createClaimAndExtract).
  // [P81-2 · owner] Bulk and multi-file imports: the same certified extraction, read through the Message Batches API at
  // half price (still gated and metered: createExtractionModelRouter with batch). A single live import stays live. A chat
  // waiting on a batch refreshes its claim every 2 minutes so the sweep never reads it a second time.
  const bulkRouter = config.bulkImportBatch ? createExtractionModelRouter(config, (uid, now) => billing.entitlement(uid, now).then((e) => e.status), { batch: true }) : undefined;
  const bulkExtraction = bulkRouter
    ? createExtractionService(config, clients, notes, facts, extractionLogs, repGlossary, bulkRouter, extractionLimiter, meetings, (userId) => auth.timezoneFor(userId), requirements, matching, importCost, undefined, extractionAliasesFor(contactAliases), extractionHealth, verifiedGate, clientPointers, restriction, keptSuggestions, samePerson)
    : extraction;
  const claimAndExtract = createClaimAndExtract({
    claim: (u, id, now) => notes.claimForExtraction(u, id, now),
    extract: (u, id, today, opts) => extraction.extractNote(u, id, today, opts),
    // [P79-EMERGENCY · owner] a stored note over the emergency limit is never read (no model call), wherever it came from
    tooLong: async (u, id) => {
      const n = await notes.findByIdForUser(u, id);
      return messagesToRead(n?.messages ?? []) > EMERGENCY_MAX_MESSAGES; // [P82-B] stripped
    },
    setAside: async (u, id) => {
      await notes.update(u, id, { status: 'needs_review' });
      console.info(`[extract] note ${id} set aside: over the ${EMERGENCY_MAX_MESSAGES}-message emergency limit, not read`);
    },
    chargeMessages: chargeChatMessages,
    refundMessages: refundChatMessages, // [P84-6] a chat that can't be read never uses messages
  });
  // [P81-2] The bulk path: the same guard and set-aside as claimAndExtract, the batched service, and a fresh claim.
  const bulkClaimAndExtract = createClaimAndExtract({
    claim: (u, id, now) => notes.claimForExtraction(u, id, now),
    extract: (u, id, today, opts) => withClaimHeartbeat(() => notes.touchExtractionClaim(u, id, Date.now()), 2 * 60_000, () => bulkExtraction.extractNote(u, id, today, opts)),
    tooLong: async (u, id) => {
      const n = await notes.findByIdForUser(u, id);
      return messagesToRead(n?.messages ?? []) > EMERGENCY_MAX_MESSAGES; // [P82-B] stripped
    },
    setAside: async (u, id) => {
      await notes.update(u, id, { status: 'needs_review' });
      console.info(`[extract] note ${id} set aside: over the ${EMERGENCY_MAX_MESSAGES}-message emergency limit, not read`);
    },
    chargeMessages: chargeChatMessages,
    refundMessages: refundChatMessages, // [P84-6] a chat that can't be read never uses messages
  });
  // [P86 · index audit] one cross-tenant read names the reps with notes in flight; the sweep visits only those
  const sweepSource = config.authStore === 'postgres' ? new PgNoteSweepSource(migrationPool) : null;
  const noteSweep = new NoteSweepService({
    allUserIds: () => auth.allUserIds(),
    ...(sweepSource ? { usersWithWork: () => sweepSource.usersWithWork(Date.now(), EXTRACTION_CLAIM_TIMEOUT_MS) } : {}),
    listPending: (u) => notes.listPendingByUser(u).then((rows) => rows.map((n) => ({ id: n.id, status: n.status, sweepAttempts: n.sweepAttempts }))),
    transcribe: (u, id) => transcription.transcribeNote(u, id).then(() => undefined),
    extract: (u, id, today) => claimAndExtract(u, id, today).then(() => undefined),
    reclaim: (u) => notes.reclaimStaleExtracting(u, Date.now(), EXTRACTION_CLAIM_TIMEOUT_MS).then(() => undefined),
    setAttempts: (u, id, n) => notes.update(u, id, { sweepAttempts: n }),
    markNeedsReview: (u, id) => notes.update(u, id, { status: 'needs_review' }),
    refundMessages: refundChatMessages, // [P84-6]
    // [BILLING-DUNNING · D3 / P14-1] A queued note waits unless the rep may run AI right now: canRunAi (ENTITLED and
    // not AI-paused for a failed payment). The entitlement gate is the P14-1 fix: a never-subscribed / lapsed-trial
    // account has no subscription row, so its billingState defaults to 'active'; a billingState-only gate let the
    // sweep extract for free forever. The queue is left untouched (no attempt bump, no needs_review) and resumes
    // intact the moment the rep subscribes or pays.
    // [P99 · owner, Prompt 92, 8 Dec] No cost check: a rep is limited only by their messages.
    canSpend: async (u) => canRunAi(await billing.entitlement(u, Date.now())),
    waitsForMessages,
    isVerified: (u) => verifiedGate.isVerified(u), // TRIAL-FARM: an unverified rep's queue waits too
    allow: (u) => extractionLimiter.allow(u), // ASYNC-EXTRACT: a rep at the extraction ceiling waits (no needs_review)
    onSettled: (u, id) => importCompletion.onNoteSettled(u, id), // IMPORT-DONE
  }, DEFAULT_MAX_SWEEP_ATTEMPTS, config.sweepConcurrency);
  // Trial-ending (2 days out) + trial-ended emails (EMAIL-HOOKS 1a), idempotent.
  const trialEmail = new TrialEmailService({ listTrialing: () => billing.listTrialing() }, emailFor, accountEmail);

  // SWEEP-NEVER-RUNS: the EventBridge→Lambda path is a stub and a LocalScheduler only
  // fires when triggered — nothing triggered it, so the sweep, nightly priorities and
  // trial emails silently never ran in prod (imported notes were stranded pending).
  // This persistent task drives them on an in-process timer, coordinated across tasks
  // by a Postgres SESSION advisory lock (auto-released on crash), with each run
  // recorded so /health can show the brain is alive.
  // NUDGE-SCHED: the pre-meeting nudge runs here (every ~minute), NOT on the daily scan —
  // a daily job cannot produce a 2-hour-ahead nudge. Same advisory-lock seam as the sweep;
  // idempotent per meeting (nudged_at on the row), delivered through the silence budget.
  const nudgeSignals = new NudgeSignalsProvider({
    clients,
    facts: surfacing.facts, // [P40-2] no nudge built from a promise the restricted person made
    notes,
    timezoneFor: (userId) => auth.timezoneFor(userId),
    coldThresholdDays: config.coldThresholdDays,
    restriction, // [TASK 2] no nudge from a restricted counterparty's unanswered question
    requirements: surfacing.requirements, // [P69] the "Cares about" line (a restricted person's asks withheld)
  });
  const meetingNudge = new MeetingNudgeService({
    allUserIds: () => auth.allUserIds(),
    generate: (userId, nowMs, windowMs, sink, compose) => scan.nudges(userId, nowMs, windowMs, sink, compose),
    signalsFor: (userId, meeting, nowMs) => nudgeSignals.signalsFor(userId, meeting, nowMs),
    dispatch: (userId, alerts, nowMs) => pushDispatch.dispatch(userId, alerts, nowMs).then(() => undefined),
    windowMs: meetingNudgeWindowMs(config),
  });
  // [SCAN-WIRING] iterate reps, run all scan generators, dispatch through the silence budget.
  const scanRunner = new ScanRunnerService({
    allUserIds: () => auth.allUserIds(),
    runAll: (userId, nowMs) => scan.runAll(userId, nowMs, scanConfigFrom(config)),
    dispatch: (userId, alerts, nowMs) => pushDispatch.dispatch(userId, alerts, nowMs).then(() => undefined),
  });
  // [NO-TRAINING-RETENTION, 2026-10-02] The training archive was deleted: extraction_logs + corrections
  // are operational metadata only (no conversation content), so there is no corpus to archive.
  // [OUTCOME-2] The nightly deterministic silence rule: mark long-silent open clients lost_inferred,
  // revert when activity resumes. No model call. Rep-set outcomes are never touched.
  const outcomeInference = new OutcomeInferenceService({
    clients,
    allUserIds: () => auth.allUserIds(),
    thresholdDays: config.lostInferredThresholdDays,
    observedSince: (userId) => quiet.observedSince(userId), // [P105] never because of an import
  });
  // [AUDIO-RETENTION] Delete voice recordings AUDIO_RETENTION_DAYS after transcription succeeds. Uses
  // the main blob store + the per-rep expirable-audio query; runs on the brain below, not a 2nd scheduler.
  const audioRetention = new AudioRetentionService({ allUserIds: () => auth.allUserIds(), notes, storage });
  const bulkBatchRetention = new BulkBatchRetentionService(storage);
  const PROMISE_SOFT_DELETE_RETENTION_DAYS = 30; // [P20-2 / BOOK-09] Undo window long past before a hard delete.
  const jobRunStore = createJobRunStore(config, appPool);
  const scheduledBrain = new ScheduledBrain({
    store: jobRunStore,
    lock: createAdvisoryLock(config, appPool),
    log: (m, e) => console.warn(m, e ?? ''),
    jobs: [
      // Frequent + cheap-when-idle: deferred imports must extract within ~a minute.
      // [P100] Connect WhatsApp: read the followed conversations that have gone quiet (a cheap no-op when none).
      { name: 'wa-connect-read', lockKey: 4711020, intervalMs: 60_000,
        run: async () => { await waConnectRef.built?.service.tick(); } },
      { name: 'notes-sweep', lockKey: 4711001, intervalMs: 15_000,
        run: async () => { await noteSweep.sweep(new Date().toISOString().slice(0, 10)); } },
      // [TZ-SCHED] Priorities precompute runs HOURLY, not once/24h: with the cache keyed on the
      // rep's LOCAL day, each rep is warmed on the first tick after THEIR midnight (idempotent —
      // precompute skips if their local-day row exists), so the list is fresh for their morning
      // regardless of timezone. The (userId, localDay) row is the per-rep-day idempotency record.
      { name: 'priorities-nightly', lockKey: 4711002, intervalMs: 60 * 60 * 1000,
        run: async () => { await priorities.precomputeAll(await auth.allUserIds(), Date.now()); } },
      { name: 'trial-emails', lockKey: 4711003, intervalMs: 24 * 60 * 60 * 1000,
        run: async () => { await trialEmail.run(Date.now()); } },
      // Pre-meeting nudges: every minute so a meeting is caught inside its 2h ± 15m window.
      { name: 'meeting-nudges', lockKey: 4711004, intervalMs: 60_000,
        run: async () => { await meetingNudge.run(Date.now()); } },
      // [TZ-SCHED] Monday digest: HOURLY; fires each rep's digest on THEIR local Monday morning,
      // idempotent per rep-local-week via the monday:<weekOf> dedupe.
      { name: 'monday-digest', lockKey: 4711005, intervalMs: 60 * 60 * 1000,
        run: async () => { await monday.runScheduled(await auth.allUserIds(), Date.now()); } },
      // NOTIF-REWORK: the daily digest — one discretionary push per rep-day at their local hour.
      // lockKey 4711010: UNIQUE per job (advisory lock). 4711006 is daily-scan, …007 extraction-canary,
      // …008 training-archive, …009 outcomes-inference — so the next free key is …010.
      { name: 'daily-digest', lockKey: 4711010, intervalMs: 60 * 60 * 1000,
        run: async () => { await dailyDigest.runScheduled(await auth.allUserIds(), Date.now()); } },
      // [BILLING-DUNNING · D4–D7] Daily: retry the open invoice (app-driven, Stripe built-in can't do
      // daily-for-30), remind, suspend at day 7, end at day 30. Idempotent to once/UTC-day per account.
      // RETIRED advisory lock keys — never reuse (a reused key would silently share a lock with the job
      // that once held it): 4711008 (training-archive, removed). Next fresh key: 4711017.
      { name: 'billing-dunning', lockKey: 4711015, intervalMs: 24 * 60 * 60 * 1000,
        run: async () => { const r = await billingDunning.run(); if (r.scanned > 0) console.log(`[billing-dunning] scanned=${r.scanned} retried=${r.retried} auth3ds=${r.authRequired} suspended=${r.suspended} ended=${r.ended}`); } },
      // [BILLING-DUNNING · D8] Daily: warn 30d/7d before, then delete ended accounts 90 days after end.
      { name: 'billing-retention', lockKey: 4711016, intervalMs: 24 * 60 * 60 * 1000,
        run: async () => { const r = await billingRetention.run(); if (r.scanned > 0) console.log(`[billing-retention] scanned=${r.scanned} warned30d=${r.warned30d} warned7d=${r.warned7d} deleted=${r.deleted}`); } },
      // [SCAN-WIRING] The daily proactive scan (overdue promises / going cold / date reminders /
      // chat-refresh) — the automated trigger the stub EventBridge Lambda never provided. Every few
      // hours; generators are idempotent (deduped) and the 2/day silence budget bounds pushes.
      { name: 'daily-scan', lockKey: 4711006, intervalMs: 3 * 60 * 60 * 1000,
        run: async () => { await scanRunner.run(Date.now()); } },
      // [EXTRACT-CANARY] Every 6h: one real extraction call asserting a text block returns. A throw
      // records ok:false + the failure reason on /health (jobs[]) within HOURS of any provider drift
      // — the signal that was missing when claude-sonnet-5 started starving the budget. 4 calls/day
      // (~AED 6/mo) is trivial against a silently-broken engine. Combined with boot-retry, a deployed
      // fix re-verifies on the next restart. Logs the reasoning headroom so decay shows BEFORE it breaks.
      { name: 'extraction-canary', lockKey: 4711007, intervalMs: 6 * 60 * 60 * 1000,
        run: async () => { const r = await extractionCanary.run(); console.log(`[canary] extraction ok stop=${r.stopReason} thinking=${r.thinkingTokens} headroom=${r.headroomTokens}`); } },
      // [NO-TRAINING-RETENTION, 2026-10-02] the training-archive job (lockKey 4711008) was removed with
      // the archive subsystem — extraction_logs/corrections are metadata only, nothing to archive.
      // [OUTCOME-2] Daily: mark long-silent open clients lost_inferred and revert those whose activity
      // resumed. Deterministic, no model call. Idempotent, so a restart or extra tick is harmless.
      { name: 'outcomes-inference', lockKey: 4711009, intervalMs: 24 * 60 * 60 * 1000,
        run: async () => { const r = await outcomeInference.recompute(Date.now()); console.log(`[outcomes] inferred=${r.inferred} reverted=${r.reverted}`); } },
      // [BETA-8] Daily: delete stale access requests (rejected + never-acted-on pending) past the
      // retention window. Approved/invited/activated are never touched (authority record). Idempotent.
      { name: 'access-request-retention', lockKey: 4711011, intervalMs: 24 * 60 * 60 * 1000,
        run: async () => { const n = await accessRequestRetention.sweep(Date.now()); console.log(`[retention] access-requests deleted ${n} stale (rejected/abandoned) past ${ACCESS_REQUEST_RETENTION_DAYS}d`); } },
      // [AUDIO-RETENTION] Daily: delete voice recordings past AUDIO_RETENTION_DAYS after transcription
      // succeeded (notes.transcribed_at); the note keeps its transcript and is marked audio-expired.
      // transcription_failed + never-transcribed notes are excluded (recording kept). lockKey 4711012:
      // UNIQUE, the next free key after access-request-retention (…011). Idempotent.
      { name: 'audio-retention', lockKey: 4711012, intervalMs: 24 * 60 * 60 * 1000,
        run: async () => { const n = await audioRetention.sweep(Date.now()); console.log(`[retention] audio deleted ${n} recording(s) past ${AUDIO_RETENTION_DAYS}d after transcription`); } },
      // [USAGE-ALLOWANCE] Free the reservations of calls that crashed mid-flight (expiry past
      // AI_RESERVATION_TTL_MS), so a lost reservation can never permanently eat a rep's headroom.
      // lockKey 4711013: UNIQUE, the next free key. Cross-tenant sweep (superuser pool). Idempotent.
      { name: 'ai-reservation-sweep', lockKey: 4711013, intervalMs: 60_000,
        run: async () => { const n = await aiAllowance.expireStale(Date.now()); if (n > 0) console.log(`[usage-allowance] expired ${n} stale AI reservation(s)`); } },
      // [BULK-IMPORT · FIX 2c] Drop staged chat-upload batches older than the TTL (crash/abandoned-tab
      // leftovers). lockKey 4711014: UNIQUE, next free. Scans the blob store; idempotent.
      { name: 'bulk-batch-retention', lockKey: 4711014, intervalMs: 60 * 60 * 1000,
        run: async () => { const n = await bulkBatchRetention.sweep(Date.now()); if (n > 0) console.log(`[retention] bulk-import deleted ${n} staged batch(es) past ${BULK_BATCH_TTL_MS / 3_600_000}h`); } },
      // [P20-2 / BOOK-09] Hard-delete promises soft-deleted more than 30 days ago (Undo window long past).
      // lockKey 4711017: UNIQUE, next free (…015 and …016 taken). Cross-tenant sweep (superuser). Idempotent.
      { name: 'promise-soft-delete-retention', lockKey: 4711017, intervalMs: 24 * 60 * 60 * 1000,
        run: async () => { const n = await facts.hardDeletePromisesDeletedBefore(Date.now() - PROMISE_SOFT_DELETE_RETENTION_DAYS * 24 * 60 * 60 * 1000); if (n > 0) console.log(`[retention] hard-deleted ${n} promise(s) soft-deleted past ${PROMISE_SOFT_DELETE_RETENTION_DAYS}d`); } },
      // [P45-3] Hot leads from Explee every 10 minutes (lockKey 4711018: UNIQUE, next free after …017). No model calls.
      // Without EXPLEE_API_KEY it logs "Explee key not configured" and does nothing.
      { name: 'hot-leads-sync', lockKey: 4711018, intervalMs: 10 * 60 * 1000,
        run: async () => { await hotLeadSync.run(); } },
      // [P63-7] Close finished visit days: counts kept, hashes cleared, salts thrown away (lockKey 4711019: UNIQUE, next
      // free after …018). Also done on the first visit of a new day.
      { name: 'visit-days', lockKey: 4711019, intervalMs: 60 * 60 * 1000,
        run: async () => { await visits.closeDays(); } },
    ],
  }, 15_000); // [ASYNC-EXTRACT] tick every 15s (was 30s) so the notes-sweep (15s interval) fires on
  // time — first-finding latency ~15s rather than up to 30s, for the day-one wow moment. Other jobs
  // have long intervals, so a faster due-check is negligible overhead.
  const recallSessions = createRecallSessionRepository(config, appPool);
  // [P100] Connect WhatsApp is built further down; deleting an account first stops Meta's deliveries for it.
  const waConnectRef: { built?: BuiltWaConnect } = {};
  const account = createAccountService(auth, clients, notes, facts, meetings, images, recallSessions, async (userId, email) => { await waConnectRef.built?.service.forgetAccount(userId).catch(() => undefined); await accountEmail.sendAccountDeleted(userId, email); }, contactAliases, repNames, extractionLogs, corrections, repGlossary, storage, clientPointers, inventoryRepo, restriction, requirements);
  // [BILLING-DUNNING · D8] retention: delete ended accounts 90 days after they end, via the account path.
  const billingRetention = createBillingRetentionService(config, appPool, (uid) => account.deleteAccount(uid), billingEmailHook);
  const activation = createActivationService(config, appPool);
  const recallMetrics = new RecallMetrics();
  // [ASK-CAPTURE] capture uses the CERTIFIED extraction engine (`extraction`), never the recall model.
  const askCapture = createAskCaptureService(config, notes, clients, facts, extraction, corrections, extractionLogs, requirements);
  // [P39-7] Find replaces the free-text Ask (POST /recall is gone): fixed questions over stored data, no model.
  const find = new FindService({ clients, facts, notes, requirements: surfacing.requirements /* [P47] a restricted person's wants never reach Find */, hero, restriction, coldThresholdDays: config.coldThresholdDays, promiseStaleThresholdDays: config.promiseStaleThresholdDays });
  const corpus = new CorpusStatsService(clients, notes);
  const monday = new MondayDigestService(clients, surfacing.notes, surfacing.facts, notifications, config.coldThresholdDays, pushDispatch, (userId) => auth.timezoneFor(userId), matching, calmIds);
  const ledger = createLedgerService(config, appPool);
  const inventory = createInventoryService(inventoryRepo, ledger, config, matching);
  const referral = new ReferralService(
    config.authStore === 'postgres' ? new PgReferralRepository(appPool) : new InMemoryReferralRepository(),
    billing,
    (code) => auth.findUserIdByReferralCode(code),
  );
  const bookScan = new BookScanService(
    { clients, notes: surfacing.notes, facts: surfacing.facts },
    { coldThresholdDays: scanConfigFrom(config).coldThresholdDays, upcomingWindowDays: 30, promiseStaleThresholdDays: config.promiseStaleThresholdDays },
    keptSuggestions, // [P24-2] "(looks sent — confirm)" on a delivered, still-open promise
  );
  // [BULK-IMPORT · Task 4] Multi-file import: local parse + review + parallel per-chat extraction. Runs
  // one lane below the background sweep so a big import never starves the live capture path.
  const bulkImport = new BulkImportService({
    clients,
    notes,
    extract: (u, id, today) => (bulkRouter ? bulkClaimAndExtract(u, id, today) : claimAndExtract(u, id, today)),
    batch: !!bulkRouter, // [P81-2]
    isPaused: () => pauseFlag.paused(),
    concurrency: bulkConcurrency(config.sweepConcurrency),
    longChatLimit: longChatLimit(config.windowing.enabled), // [P67-1]
    requirements, // [P85-1] the summary counts only current requirements
    allowanceAed: config.monthlyAiAllowanceAed,
    modelId: config.modelProvider === 'anthropic' ? config.anthropicModel : 'stub',
    repNames,
    aliases: contactAliases, // [P28] speaker roles for chats merged into an aliased client
    // [P20-3 / BULK-08] Suppress per-note notifications for batch notes; emit ONE aggregate at the end.
    bulkNotes: bulkBatch.bulkNotes,
    onBatchComplete: bulkBatch.onBatchComplete,
  });
  const bulkUpsell = new BulkUpsellService({
    topUpOptions: TOP_UP_OPTIONS,
    messagesLeft: async (uid) => (await allowanceStatus.status(uid)).messagesLeft, // [P83]
    canTopUp: async (uid) => (await billing.entitlement(uid, Date.now())).status === 'active',
  });
  // [BETA-5] Approval/invite provisioning. applyReferral reuses the existing ReferralService (declared
  // above), so a persisted landing-page referral is credited at approval through the same code path as
  // a signup — never a second one, and never blocking the approval.
  const accessApproval = new AccessApprovalService({
    requests: accessRequests,
    tx: new PgAccessApprovalTx(appPool, new PgUserRepository(appPool)),
    hasher: new ScryptHasher(),
    sendInvite: (to, inviteUrl, extra) => accountEmail.sendInvite(to, inviteUrl, extra),
    // [P75] the invite carries "Verify your WhatsApp" only when WhatsApp is open to this rep (read at send time)
    whatsappOffered: (email) => !!whatsapp && whatsapp.enabled && whatsapp.allowed(email),
    applyReferral: (code, userId, email) => referral.apply(code, userId, email),
    appBaseUrl: config.appBaseUrl,
    invites, // [BETA-8] read/re-issue invites for the expired-link resend flow
    // [BETA-8] 3 resends per invite per 24h. Derivation: enough for a lost email and a typo'd inbox; low
    // enough that the button can't spam an address. In-memory + per-task like the other beta limiters.
    resendLimiter: new FixedWindowRateLimiter(INVITE_RESEND_MAX_PER_DAY, 24 * 60 * 60 * 1000),
  });
  const accessRequestRetention = new AccessRequestRetentionService(accessRequests);
  // [P37] the required first-login tour: state on the users row, anonymous funnel counts in tour_funnel.
  const tourFunnel = new PgTourFunnelRepository(appPool);
  const tour = new TourService({ users: new PgUserRepository(appPool), funnel: tourFunnel });
  // [P72-1] WhatsApp: built only when its three keys are set. Ingest stays off until WHATSAPP_INGEST_ENABLED=true; the
  // Settings section is shown only to WHATSAPP_ALLOWED_EMAILS. One non-secret line says which state it is in.
  const whatsapp = buildWhatsApp(config.whatsapp, {
    store: new PgWhatsAppLinkStore(appPool), storage, appBaseUrl: config.appBaseUrl,
    entitlement: (uid, now) => billing.entitlement(uid, now).then((e) => ({ entitled: e.entitled, status: e.status })),
    longChatLimit: longChatLimit(config.windowing.enabled),
    requestedNumber: async (uid) => (await accessRequests.findByLinkedUser(uid))?.whatsappNumber ?? null, // [P75]
  });
  const waAllow = config.whatsapp.allowedEmails;
  console.log(`[whatsapp] ${whatsapp ? `webhook ready · mode ${config.whatsapp.mode} · ingest ${config.whatsapp.enabled ? 'ON' : 'off'} · allowlist ${waAllow === '*' ? 'everyone' : `${waAllow.length} account(s)`}` : 'not configured (all routes 404)'}`);

  // [P100 · owner, Prompt 94] Connect WhatsApp (Meta's official route), beside the export. Built only when its keys
  // are set; off until WA_CONNECT_ENABLED=true; shown only to WA_CONNECT_ALLOWED_EMAILS. Receive only.
  const waConnectConfig = waConnectConfigFrom(process.env);
  const feedTranscriber = createTranscriber(config);
  const waConnect = buildWaConnect(waConnectConfig, {
    store: new PgWaConnectStore(appPool), notes, clients, appBaseUrl: config.appBaseUrl,
    timezoneFor: (u) => auth.timezoneFor(u), repNameFor: (u) => repNames.get(u),
    messagesLeft: async (u) => (await allowanceStatus.status(u)).messagesLeft,
    longChatLimit: longChatLimit(config.windowing.enabled),
    transcribe: async (u, audio) => redactSensitive((await feedTranscriber.transcribe(u, audio)).text ?? '').redacted || null,
    deleteNote: async (u, id) => { await noteMove.undo(u, id); },
    restriction: (u) => restriction.forUser(u),
    // [Prompt 94 follow-up] erased and restricted people are shut out of the feed
    erasureNames: async (u) => {
      const all = await erasureRequestRepo.listByUser(u);
      return { open: all.filter((x) => isActiveErasure(x.status)).flatMap((x) => x.requesterNames), completed: all.filter((x) => x.status === 'completed').flatMap((x) => x.requesterNames) };
    },
    // "Delete" removes a client that exists only because of the connection: nothing of the rep's own may be left on it.
    deleteClientIfEmpty: (u, cid) => withTenant(appPool, u, async (q) => (await q.query(
      `DELETE FROM clients c WHERE c.id = $1
         AND NOT EXISTS (SELECT 1 FROM notes WHERE client_id = c.id) AND NOT EXISTS (SELECT 1 FROM meetings WHERE client_id = c.id)
         AND NOT EXISTS (SELECT 1 FROM promises WHERE client_id = c.id) AND NOT EXISTS (SELECT 1 FROM key_dates WHERE client_id = c.id)
         AND NOT EXISTS (SELECT 1 FROM requirements WHERE client_id = c.id) AND NOT EXISTS (SELECT 1 FROM images WHERE client_id = c.id)
       RETURNING c.id`, [cid])).rows.length > 0),
    remind: async (u, msLeft) => {
      const hours = Math.max(1, Math.round(msLeft / 3_600_000));
      // one per connection (its closing hour) and per reminder (12 hours left, 3 hours left)
      const key = `wa-pick-${Math.round((Date.now() + msLeft) / 3_600_000)}-${msLeft > 3 * 3_600_000 ? 12 : 3}`;
      await pushDispatch.dispatch(u, [{ type: 'whatsapp_pick', dedupeKey: key, clientId: null, title: WA_CONNECT_COPY.remindTitle(hours), body: WA_CONNECT_COPY.remindBody, url: '/app?view=connect' }]);
      const to = await emailFor(u);
      if (to) await accountEmail.sendWhatsAppPickReminder(u, to, hours, key);
    },
  });
  waConnectRef.built = waConnect;
  const wcAllow = waConnectConfig.allowedEmails;
  console.log(`[wa-connect] ${waConnect ? `ready · ${waConnectConfig.enabled ? 'ON' : 'off'} · allowlist ${wcAllow === '*' ? 'everyone' : `${wcAllow.length} account(s)`} · quiet ${waConnectConfig.quietMinutes} min` : 'not configured (all routes 404)'}`);

  const server = createApiServer({
    tour,
    quiet, // [P105]
    // [P36-5] the client page's summaries — deterministic, no model call.
    clientOverview: new ClientOverviewService({ clients, ...surfacing, aliases: contactAliases, coldThresholdDays: config.coldThresholdDays, promiseStaleThresholdDays: config.promiseStaleThresholdDays, lostThresholdDays: config.lostInferredThresholdDays, calmIds, messagesUsed: (u: string, ids: string[]) => allowanceStatus.chargedMessages(u, ids) }),
    pool: appPool,
    auth,
    clients,
    inventory,
    matching,
    notes,
    storage,
    transcription,
    extraction,
    followUp,
    dailyLimits: new DailyLimitService({ repo: createDailyLimitRepository(config, appPool), timezoneFor: (u) => auth.timezoneFor(u) }), // [P99]
    facts,
    restriction, // [TASK 2] erasure-window restriction for the book + pointer surfaces
    samePerson, // [P50-2] the "same person?" cards
    noteMove,
    aliases: contactAliases,
    repNames,
    importAck,
    longChatLimit: longChatLimit(config.windowing.enabled), // [P67-1]
    whatsapp, // [P72-1]
    waConnect, // [P100]
    // [P65-1] the rep's processing status; [P65-5] whether their app is open
    processing: {
      status: new ProcessingStatusService({
        notes, clients, facts, requirements, meetings,
        holdReason: (u) => extractionBlockReason({ billing }, u),
        today: async (u, nowMs) => zonedTodayIso(await auth.timezoneFor(u), new Date(nowMs)),
        // [P84-9] a chat with more to read than is left waits for messages
        messages: { left: async (u) => (await allowanceStatus.status(u)).messagesLeft, isCharged: (u, id) => allowanceStatus.isCharged(u, id) },
      }),
      presence: appPresence,
    },
    allowanceStatus,
    aiPaused: () => pauseFlag.paused(), // [AUDIT item 4] ops kill switch → /allowance/status → in-app banner
    corrections,
    repGlossary,
    extractionLog: extractionLogs,
    brief,
    meetings,
    meetingParser,
    notifications,
    scan,
    scanConfig: scanConfigFrom(config),
    pushSubscriptions,
    pushSender,
    vapidPublicKey: config.vapidPublicKey,
    pushDispatch,
    images,
    hero,
    priorities,
    billing,
    account,
    activation,
    bookScan,
    keptSuggestions,
    clientPointers,
    bulkImport,
    bulkUpsell,
    find,
    askCapture,
    corpus,
    monday,
    ledger,
    accessAnswers: new AccessAnswersService(accessRequests), // [P46-6c.2]
    // [P46-5] the Ledger's entries: suggested sales the rep marked bought, with their receipts and deal values
    // [P47-1] keep "Won after a suggestion" in step with the client's outcome (set, undo, restore)
    onOutcomeChanged: (uid: string, cid: string) => syncWonEntry({ ledger: { listByUser: (u) => ledger.listEvents(u), record: (u, e) => ledger.record(u, e), removeWhere: (u, w) => ledger.removeWhere(u, w) }, clients, shares: inventoryRepo }, uid, cid),
    // [P47-2] going-quiet alerts that reached the rep (Today card shown) and the clients who wrote back within a week
    winBack: new WinBackService({ notesView: surfacing.notes, alerts: new PgGoingQuietAlertRepository(appPool), clients, notes, timezoneFor: (u) => auth.timezoneFor(u), coldThresholdDays: config.coldThresholdDays, restriction }),
    ledgerEntries: (uid: string) => ledgerEntries(uid, { ledger: { listByUser: (u) => ledger.listEvents(u) }, inventory: inventoryRepo, matches: inventoryMatches, requirements: surfacing.requirements, clients, restriction }), // [P47] the restricted views: a deal built on a withheld requirement is withheld
    referral,
    accountEmail,
    appBaseUrl: config.appBaseUrl,
    adapterModes: describeAdapters(config),
    emailConfig: emailConfigSummary(config), // [P22-3]
    jobRuns: jobRunStore,
    modelMetrics,
    recallMetrics,
    importCost,
    extractionHealth,
    trainingLog: trainingLogStats,
    spend,
    opsAlerts,
    adminRoute: { auth: adminAuth, store: adminStore, limiter: newAdminLimiter() },
    hotLeads,
    adminFunnel: { source: createFunnelSource(config, migrationPool) }, // [P63-6]
    adminFreeAccessUsers: new PgUserRepository(appPool), // [P72-2] Admin → Give free access
    visits, // [P63-7]
    games, // [P71-T]
    visitLimiter: new FixedWindowRateLimiter(120, 60 * 60 * 1000), // [P63-7] one browser can't flood the counts
    accessRequestsForLeads: accessRequests,
    // [P58] the founder's invite email to a hot lead (from wabil@tovira.io), its prefilled form and auto-approval
    adminEvents, // [P60]
    leadInvites: new LeadInviteService({ store: hotLeads, users: new PgUserRepository(appPool), email: createEmailSender(config), appBaseUrl: config.appBaseUrl, trialEndedFor: (e) => billing.inboxTrialEndedAt(e, Date.now()) }), // [P62-1]
    opsRoute: { tourFunnel, opsToken: config.opsToken, overrides: spendOverrides, spend, allUserIds: () => auth.allUserIds(), erasure, erasureRequests, modelCallEvents, accessApproval, aiPause,
      // [P44-2] the ops cost report; emails per id via auth (users-table access stays in the user repository)
      costReport: new CostReportService(costReportStore, async (id) => (await auth.getPublicUser(id))?.email ?? null, (u, p) => spend.alertLineForPeriod(u, p)) },
    cookieSecure: config.nodeEnv === 'production',
    // Brute-force guard: 8 failed logins per IP+email per 15 minutes, then 429.
    loginLimiter: new FixedWindowRateLimiter(8, 15 * 60 * 1000),
    signupEnabled: config.signupEnabled,
    referralsEnabled: config.referralsEnabled, // [BETA-7] default false — self-registration is invite-only

    // [BETA-3] Public access-request intake. Limiter: 5 submissions per IP per hour. Derivation: a
    // genuine applicant submits once; 5/hour tolerates a shared-office NAT or a retry while bounding a
    // scripted flood. NOTE: this limiter is in-memory and PER-TASK, so across N running API tasks the
    // effective limit is N×5/hour — accepted for a beta access form (not a security control).
    accessRequest: new AccessRequestService(accessRequests),
    accessApproval, // [BETA-8] public /auth/invite/resend
    accessRequestLimiter: new FixedWindowRateLimiter(5, 60 * 60 * 1000),
    accessRequestPrefillLimiter: new FixedWindowRateLimiter(30, 60 * 60 * 1000), // [P63-3] opening an invite link, its own budget
    // [P46-6c.3] every address in ADMIN_EMAILS (one admin list): approve via /api, review on /admin/access
    accessRequestNotify: accessRequestNotifier(accountEmail, config.adminEmails, config.appBaseUrl),
  });
  server.listen(config.port, () => {
    console.log(`[api] listening on http://0.0.0.0:${config.port} (${config.nodeEnv})`);
    // [P92 · owner, Prompt 89] what Stripe holds for each plan's price, once at boot (real Stripe only): the same facts
    // as the ops health view, so a deploy shows them in the service log.
    if (config.stripeSecretKey) void billing.verifyPlanPrices().then((checks) => console.log(planPriceLogLine(checks))).catch(() => console.warn('[billing] plan prices: could not be checked at boot'));
    // CACHE-1: name, per task class, the model + prefix size + whether a cache
    // breakpoint is set — so a broken/absent cache is visible at boot, not inferred.
    const prefixTok = estimateTokens(EXTRACTION_SYSTEM_PROMPT);
    console.log(`[cache] extraction: model=${config.models.extraction} effort=${modelCapabilities(config.models.extraction).explicitEffort ? config.effortExtract : 'model default (none sent)'} prefix≈${prefixTok}tok breakpoint=on ttl=${config.extractionCacheTtl} (Sonnet min ~1024)`);
    console.log(`[cache] recall/priorities/brief/followup: model=${config.models.recall} breakpoint=off (system prompts below the cacheable minimum — uncacheable by design)`);
    // Start the scheduled brain once the server is up (migrations have already run,
    // so scheduled_job_runs exists). start() runs one pass immediately.
    scheduledBrain.start();
  });

  const shutdown = () => {
    scheduledBrain.stop();
    server.close(() => {
      void Promise.all([appPool.end(), migrationPool.end()]).then(() => process.exit(0));
    });
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

main().catch((err: unknown) => {
  // Named, actionable failure — never a silent half-up state.
  console.error(`[api] fatal: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
