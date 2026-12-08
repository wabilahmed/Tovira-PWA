import { PgVisitStore } from './adapters/visits/pg-visit-store.js';
import { InMemoryVisitStore } from './adapters/visits/in-memory-visit-store.js';
import type { VisitStore } from './services/visits/visits.js';
import { PgFunnelSource } from './adapters/funnel/pg-funnel-source.js';
import { InMemoryFunnelSource } from './adapters/funnel/in-memory-funnel-source.js';
import type { FunnelSource } from './services/funnel/funnel.js';
import { PgHotLeadsStore } from './adapters/leads/pg-hot-leads-store.js';
import { InMemoryHotLeadsStore } from './adapters/leads/in-memory-hot-leads-store.js';
import type { HotLeadsStore } from './ports/hot-leads.js';
import { PgAdminStore } from './adapters/admin/pg-admin-store.js';
import { InMemoryAdminStore } from './adapters/admin/in-memory-admin-store.js';
import type { AdminStore } from './ports/admin.js';
import type { Pool } from 'pg';
import type { AppConfig, AiTaskClass } from './config.js';
import type { ModelClient } from './ports/model.js';
import type { AuthProvider } from './ports/auth.js';
import type { Storage } from './ports/storage.js';
import type { Scheduler } from './ports/scheduler.js';
import type { AdvisoryLock, JobRunStore } from './ports/scheduled-jobs.js';
import { PgJobRunStore, PgAdvisoryLock } from './adapters/scheduler/pg-scheduled-jobs.js';
import { InMemoryJobRunStore, InMemoryAdvisoryLock } from './adapters/scheduler/in-memory-scheduled-jobs.js';
import type { UserRepository } from './ports/user-repository.js';
import type { InviteRepository } from './ports/invite-repository.js';
import type { InviteActivationTx } from './ports/invite-activation-tx.js';
import type { SessionRepository } from './ports/session-repository.js';
import { StubModelClient } from './adapters/model/stub.js';
import { AnthropicModelClient, AnthropicBatchClient } from './adapters/model/anthropic.js';
import { BATCH_RESERVATION_TTL_MS } from './services/spend/ai-gate.js';
import { MeteredModelClient } from './adapters/model/metered.js';
import { StubAuthProvider } from './adapters/auth/stub.js';
import { FsStorage } from './adapters/storage/fs.js';
import { S3Storage } from './adapters/storage/s3.js';
import { LocalScheduler } from './adapters/scheduler/local.js';
import { InMemoryUserRepository } from './adapters/auth/in-memory-user-repository.js';
import { InMemorySessionRepository } from './adapters/auth/in-memory-session-repository.js';
import { InMemoryPasswordResetRepository } from './adapters/auth/in-memory-password-reset-repository.js';
import { PgPasswordResetRepository } from './adapters/auth/pg-password-reset-repository.js';
import type { PasswordResetRepository } from './ports/password-reset-repository.js';
import { InMemoryEmailVerificationRepository } from './adapters/auth/in-memory-email-verification-repository.js';
import { PgEmailVerificationRepository } from './adapters/auth/pg-email-verification-repository.js';
import type { EmailVerificationRepository } from './ports/email-verification-repository.js';
import type { EmailSender } from './ports/email.js';
import { StubEmailSender } from './adapters/email/stub-email-sender.js';
import { SesEmailSender } from './adapters/email/ses-email-sender.js';
import { ResendEmailSender } from './adapters/email/resend-email-sender.js';
import { SESv2Client } from '@aws-sdk/client-sesv2';
import type { EmailLogRepository } from './ports/email-log-repository.js';
import { InMemoryEmailLogRepository } from './adapters/email/in-memory-email-log-repository.js';
import { PgEmailLogRepository } from './adapters/email/pg-email-log-repository.js';
import { AccountEmailService } from './services/email/account-email-service.js';
import { PgUserRepository } from './adapters/auth/pg-user-repository.js';
import { PgSessionRepository } from './adapters/auth/pg-session-repository.js';
import { AuthService } from './services/auth/auth-service.js';
import { ScryptHasher } from './services/auth/password.js';
import type { ClientRepository } from './ports/client-repository.js';
import { InMemoryClientRepository } from './adapters/clients/in-memory-client-repository.js';
import { PgClientRepository } from './adapters/clients/pg-client-repository.js';
import type { InventoryRepository } from './ports/inventory-repository.js';
import { InMemoryInventoryRepository } from './adapters/inventory/in-memory-inventory-repository.js';
import { PgInventoryRepository } from './adapters/inventory/pg-inventory-repository.js';
import { InventoryService } from './services/inventory/inventory-service.js';
import type { NoteRepository } from './ports/note-repository.js';
import { InMemoryNoteRepository } from './adapters/notes/in-memory-note-repository.js';
import { PgNoteRepository } from './adapters/notes/pg-note-repository.js';
import { InMemoryNoteMoveAuditRepository } from './adapters/notes/in-memory-note-move-audit-repository.js';
import { PgNoteMoveAuditRepository } from './adapters/notes/pg-note-move-audit-repository.js';
import type { NoteMoveAuditRepository } from './ports/note-move-audit-repository.js';
import { NoteMoveService } from './services/import/note-move-service.js';
import { IsolatingModelClient } from './services/import/chat-isolation.js';
import type { ClientPointerRepository } from './ports/client-pointer-repository.js';
import { InMemoryClientPointerRepository } from './adapters/import/in-memory-client-pointer-repository.js';
import { PgClientPointerRepository } from './adapters/import/pg-client-pointer-repository.js';
import { InMemoryNoteMoveTx } from './adapters/notes/in-memory-note-move-tx.js';
import { PgNoteMoveTx } from './adapters/notes/pg-note-move-tx.js';
import type { NoteMoveTx } from './ports/note-move-tx.js';
import { InMemoryRequirementRepository } from './adapters/requirements/in-memory-requirement-repository.js';
import { PgRequirementRepository } from './adapters/requirements/pg-requirement-repository.js';
import type { RequirementRepository } from './ports/requirement-repository.js';
import type { KeptSuggestionRepository } from './ports/kept-suggestion-repository.js';
import { InMemoryKeptSuggestionRepository } from './adapters/promises/in-memory-kept-suggestion-repository.js';
import { PgKeptSuggestionRepository } from './adapters/promises/pg-kept-suggestion-repository.js';
import type { KeptSuggestionService } from './services/promises/kept-suggestion-service.js';
import { InMemoryInventoryMatchRepository } from './adapters/inventory/in-memory-inventory-match-repository.js';
import { PgInventoryMatchRepository } from './adapters/inventory/pg-inventory-match-repository.js';
import type { InventoryMatchRepository } from './ports/inventory-match-repository.js';
import { MatchingService } from './services/inventory/matching-service.js';
import type { Transcriber } from './ports/transcriber.js';
import { StubTranscriber } from './adapters/transcription/stub.js';
import { GroqTranscriber } from './adapters/transcription/groq.js';
import { TranscriptionService } from './services/transcription/transcription-service.js';
import { DraftTranscriptCache } from './services/transcription/draft-transcripts.js';
import type { FactsRepository } from './ports/facts-repository.js';
import { InMemoryFactsRepository } from './adapters/facts/in-memory-facts-repository.js';
import { PgFactsRepository } from './adapters/facts/pg-facts-repository.js';
import type { Embedder } from './ports/embedder.js';
import { StubEmbedder } from './adapters/embedding/stub.js';
import { BedrockEmbedder } from './adapters/embedding/bedrock.js';
import { ExtractionService } from './services/extraction/extraction-service.js';
import { RecallService } from './services/recall/recall-service.js';
import { StructuredRecall } from './services/recall/structured-recall.js';
import { AggregateRecall } from './services/recall/aggregate-recall.js';
import type { RecallMetrics } from './services/metrics/recall-metrics.js';
import type { ImportCostMetrics } from './services/metrics/import-cost-metrics.js';
import type { RecallSessionRepository } from './ports/recall-session-repository.js';
import { PgRecallSessionRepository } from './adapters/recall/pg-recall-session-repository.js';
import { InMemoryRecallSessionRepository } from './adapters/recall/in-memory-recall-session-repository.js';
import { AskCaptureService } from './services/recall/ask-capture-service.js';
import { ModelStatementDetector } from './services/recall/statement-detector.js';
import { LedgerService } from './services/ledger/ledger-service.js';
import type { PrioritiesRepository } from './ports/priorities-repository.js';
import { InMemoryPrioritiesRepository } from './adapters/priorities/in-memory-priorities-repository.js';
import { PgPrioritiesRepository } from './adapters/priorities/pg-priorities-repository.js';
import { InMemoryLedgerRepository } from './adapters/ledger/in-memory-ledger-repository.js';
import { PgLedgerRepository } from './adapters/ledger/pg-ledger-repository.js';
import { BillingModelRouter, type ModelRouter } from './services/extraction/model-router.js';
import type { ExtractionLimiter } from './services/extraction/limiter.js';
import type { ExtractionLogRepository } from './ports/extraction-log-repository.js';
import { InMemoryExtractionLogRepository } from './adapters/logs/in-memory-extraction-log-repository.js';
import { PgExtractionLogRepository } from './adapters/logs/pg-extraction-log-repository.js';
import type { SpendLedgerRepository } from './ports/spend-ledger-repository.js';
import { InMemorySpendLedgerRepository } from './adapters/spend/in-memory-spend-ledger-repository.js';
import { PgSpendLedgerRepository } from './adapters/spend/pg-spend-ledger-repository.js';
import type { AiAllowanceRepository } from './ports/ai-allowance-repository.js';
import { InMemoryAiAllowanceRepository } from './adapters/spend/in-memory-ai-allowance-repository.js';
import { PgAiAllowanceRepository } from './adapters/spend/pg-ai-allowance-repository.js';
import type { AiPauseRepository } from './ports/ai-pause-repository.js';
import { InMemoryAiPauseRepository } from './adapters/spend/in-memory-ai-pause-repository.js';
import type { DailyLimitRepository } from './ports/daily-limit-repository.js';
import { PgDailyLimitRepository } from './adapters/spend/pg-daily-limit-repository.js';
import { InMemoryDailyLimitRepository } from './adapters/spend/in-memory-daily-limit-repository.js';
import { PgAiPauseRepository } from './adapters/spend/pg-ai-pause-repository.js';
import { GatedModelClient, GatedEmbedder, GatedTranscriber } from './adapters/spend/gated-ai-clients.js';
import { RecordingTranscriber } from './adapters/spend/recording-transcriber.js';
import { PgCostReportStore } from './adapters/spend/pg-cost-report-store.js';
import { InMemoryCostReportStore } from './adapters/spend/in-memory-cost-report-store.js';
import type { CostReportStore } from './ports/cost-report.js';
import type { OpsAlertRepository } from './ports/ops-alert-repository.js';
import { InMemoryOpsAlertRepository } from './adapters/spend/in-memory-ops-alert-repository.js';
import { PgOpsAlertRepository } from './adapters/spend/pg-ops-alert-repository.js';
import type { ContactAliasRepository, RepNameRepository } from './ports/contact-alias-repository.js';
import { InMemoryContactAliasRepository, InMemoryRepNameRepository } from './adapters/import/in-memory-contact-alias-repository.js';
import { PgContactAliasRepository, PgRepNameRepository } from './adapters/import/pg-contact-alias-repository.js';
import { InMemoryImportAckRepository } from './adapters/import/in-memory-import-ack-repository.js';
import { PgImportAckRepository } from './adapters/import/pg-import-ack-repository.js';
import type { ImportAckRepository } from './ports/import-ack-repository.js';
import type { ExtractionCounterRepository } from './ports/extraction-counter.js';
import { InMemoryExtractionCounter } from './adapters/extraction/in-memory-extraction-counter.js';
import { PgExtractionCounter } from './adapters/extraction/pg-extraction-counter.js';
import type { ModelCallEventStore } from './ports/model-call-event-store.js';
import { InMemoryModelCallEventStore } from './adapters/spend/in-memory-model-call-event-store.js';
import { PgModelCallEventStore } from './adapters/spend/pg-model-call-event-store.js';
import type { SpendOverrideRepository } from './ports/spend-override-repository.js';
import { InMemorySpendOverrideRepository } from './adapters/spend/in-memory-spend-override-repository.js';
import { PgSpendOverrideRepository } from './adapters/spend/pg-spend-override-repository.js';
import { BriefService } from './services/brief/brief-service.js';
import { FollowUpService } from './services/followup/follow-up-service.js';
import type { CorrectionRepository } from './ports/correction-repository.js';
import { InMemoryCorrectionRepository } from './adapters/corrections/in-memory-correction-repository.js';
import { PgCorrectionRepository } from './adapters/corrections/pg-correction-repository.js';
import type { RepGlossaryRepository } from './ports/rep-glossary-repository.js';
import { InMemoryRepGlossaryRepository } from './adapters/glossary/in-memory-rep-glossary-repository.js';
import { PgRepGlossaryRepository } from './adapters/glossary/pg-rep-glossary-repository.js';
import type { MeetingRepository } from './ports/meeting-repository.js';
import { InMemoryMeetingRepository } from './adapters/meetings/in-memory-meeting-repository.js';
import { PgMeetingRepository } from './adapters/meetings/pg-meeting-repository.js';
import { MeetingParser } from './services/meetings/meeting-parser.js';
import type { NotificationRepository } from './ports/notification-repository.js';
import { InMemoryNotificationRepository } from './adapters/notifications/in-memory-notification-repository.js';
import { PgNotificationRepository } from './adapters/notifications/pg-notification-repository.js';
import { ScanService, type ScanConfig } from './services/scan/scan-service.js';
import type { PushSender, PushSubscriptionRepository, PushBudgetRepository } from './ports/push.js';
import { PushDispatchService } from './services/push/push-dispatch-service.js';
import { InMemoryPushBudgetRepository } from './adapters/push/in-memory-push-budget-repository.js';
import { PgPushBudgetRepository } from './adapters/push/pg-push-budget-repository.js';
import type { ErasureAuditRepository } from './ports/erasure-audit-repository.js';
import type { ErasureRequestRepository } from './ports/erasure-request-repository.js';
import type { ErasureReceiptRepository } from './ports/erasure-receipt-repository.js';
import { InMemoryErasureAuditRepository } from './adapters/erasure/in-memory-erasure-audit-repository.js';
import { PgErasureAuditRepository } from './adapters/erasure/pg-erasure-audit-repository.js';
import { InMemoryErasureRequestRepository } from './adapters/erasure/in-memory-erasure-request-repository.js';
import { PgErasureRequestRepository } from './adapters/erasure/pg-erasure-request-repository.js';
import { RestrictionService } from './services/erasure/restriction.js';
import type { SamePersonService } from './services/clients/same-person.js';
import { PgPersonLinkRepository } from './adapters/clients/pg-person-link-repository.js';
import { InMemoryPersonLinkRepository } from './adapters/clients/in-memory-person-link-repository.js';
import type { PersonLinkRepository } from './ports/person-link-repository.js';
import type { ExtractionAlias } from './services/clients/extraction-aliases.js';
import { InMemoryErasureReceiptRepository } from './adapters/erasure/in-memory-erasure-receipt-repository.js';
import { PgErasureReceiptRepository } from './adapters/erasure/pg-erasure-receipt-repository.js';
import { StubPushSender } from './adapters/push/stub-sender.js';
import { WebPushSender } from './adapters/push/webpush-sender.js';
import { InMemoryPushSubscriptionRepository } from './adapters/push/in-memory-push-subscription-repository.js';
import { PgPushSubscriptionRepository } from './adapters/push/pg-push-subscription-repository.js';
import type { ImageRepository } from './ports/image-repository.js';
import { InMemoryImageRepository } from './adapters/images/in-memory-image-repository.js';
import { PgImageRepository } from './adapters/images/pg-image-repository.js';
import { HeroService } from './services/hero/hero-service.js';
import { BillingService, type BillingEmailHook } from './services/billing/billing-service.js';
import { BillingDunningService } from './services/billing/billing-dunning-service.js';
import { BillingRetentionService } from './services/billing/billing-retention-service.js';
import type { SubscriptionRepository, TrialGrantRepository, WebhookEventRepository } from './ports/billing.js';
import { InMemorySubscriptionRepository, InMemoryTrialGrantRepository, InMemoryWebhookEventRepository } from './adapters/billing/in-memory.js';
import { PgSubscriptionRepository, PgTrialGrantRepository, PgWebhookEventRepository } from './adapters/billing/pg.js';
import { StubStripeGateway } from './adapters/billing/stub-stripe.js';
import { StripeGatewayImpl } from './adapters/billing/stripe-gateway.js';
import type { StripeGateway } from './ports/billing.js';
import { VatPolicy } from './services/billing/vat.js';
import type { InvoiceTaxRepository } from './ports/invoice-tax-repository.js';
import { InMemoryInvoiceTaxRepository } from './adapters/billing/in-memory-invoice-tax-repository.js';
import { PgInvoiceTaxRepository } from './adapters/billing/pg-invoice-tax-repository.js';
import { AccountService } from './services/account/account-service.js';
import { ActivationService } from './services/analytics/activation-service.js';
import { PgActivationRepository, LogAnalytics } from './adapters/analytics/pg.js';
import { InMemoryActivationRepository, InMemoryAnalytics } from './adapters/analytics/in-memory.js';

/**
 * Composition root. The ONLY place that names concrete adapters — it maps config
 * to implementations so business logic never imports a vendor SDK. Swapping a
 * provider (stub → Anthropic, fs → S3, …) happens here, driven by config.
 */

export interface Services {
  model: ModelClient;
  auth: AuthProvider;
  storage: Storage;
  scheduler: Scheduler;
}

/** Precomputed daily-priorities cache (cost-guard #3, P4b-3). */
export function createPrioritiesRepository(config: AppConfig, pool?: Pool): PrioritiesRepository {
  if (config.authStore === 'postgres') {
    if (!pool) throw new Error('authStore=postgres requires a database pool');
    return new PgPrioritiesRepository(pool);
  }
  return new InMemoryPrioritiesRepository();
}

/** Recovered Value Ledger (P4-11). */
export function createLedgerService(config: AppConfig, pool?: Pool): LedgerService {
  if (config.authStore === 'postgres') {
    if (!pool) throw new Error('authStore=postgres requires a database pool');
    return new LedgerService(new PgLedgerRepository(pool));
  }
  return new LedgerService(new InMemoryLedgerRepository());
}

/** Conversational recall (P4-8): embed + retrieve top-k + grounded answer. */
export function createRecallSessionRepository(config: AppConfig, pool: Pool): RecallSessionRepository {
  return config.authStore === 'postgres' ? new PgRecallSessionRepository(pool) : new InMemoryRecallSessionRepository();
}

/** [ASK-CAPTURE] The certified-path capture pipeline. `extraction` MUST be the certified engine
 *  (Sonnet, v0.8) — recall runs on Haiku (disqualified for extraction), which only DETECTS. */
export function createAskCaptureService(
  config: AppConfig,
  notes: NoteRepository,
  clients: ClientRepository,
  facts: FactsRepository,
  extraction: ExtractionService,
  corrections?: CorrectionRepository,
  extractionLog?: ExtractionLogRepository,
  requirements?: Pick<RequirementRepository, 'listByClient'>, // [P40-3] the budget card's previous value
): AskCaptureService {
  return new AskCaptureService({ notes, clients, facts, embedder: createEmbedder(config), extraction, corrections, extractionLog, requirements });
}

export function createRecallService(
  config: AppConfig,
  notes: NoteRepository,
  metrics?: RecallMetrics,
  sessions?: RecallSessionRepository,
  capture?: AskCaptureService,
  clients?: ClientRepository,
  /** [P99 · owner, Prompt 92] was the per-rep cost stop; removed. The place is kept so the arguments after it do not move. */
  _noCostStop?: undefined,
  restriction?: RestrictionService,
  /** [P18-5] Fact repos for structured cross-client retrieval. When both are present (+ clients), Ask
   *  can answer aggregate questions over the whole book, not just one semantic note match. */
  facts?: FactsRepository,
  meetings?: MeetingRepository,
  /** [P21-A1] open requirements across clients (people/facts/unanswered come from `notes`). */
  requirements?: RequirementRepository,
  /** [P35-1c] learned per-client aliases — a question naming a client by alias is about that client. */
  aliases?: ContactAliasRepository,
): RecallService {
  // Detection runs on the cheap recall model (Haiku); it only classifies (statement vs question),
  // never extracts. The capture pipeline routes a detected statement to the CERTIFIED engine.
  const detector = capture ? new ModelStatementDetector(createModelClient(config, 'recall')) : undefined;
  // [P35-1c] Also needed by the count path (a question naming a client skips it), so not only with capture.
  const clientDirectory = clients
    ? async (userId: string) => {
      const [list, learned] = await Promise.all([clients.listByUser(userId), aliases ? aliases.listByUser(userId).catch(() => []) : []]);
      return list.map((c) => ({ id: c.id, name: c.name, aliases: learned.filter((a) => a.clientId === c.id).map((a) => a.alias) }));
    }
    : undefined;
  // [P18-5] Structured cross-client retrieval (promises/meetings/key dates across all clients).
  const structured = facts && meetings && clients ? new StructuredRecall({ facts, meetings, clients, requirements, notes }) : undefined;
  // [P35-1] count / list questions across clients — answered from the tables, no model call.
  const aggregate = clients && requirements ? new AggregateRecall({ clients, requirements, facts, notes }) : undefined;
  return new RecallService(createEmbedder(config), notes, createModelClient(config, 'recall'), undefined, metrics, config.models.recall, sessions, detector, capture, clientDirectory, undefined, restriction, structured, aggregate);
}

/**
 * Build a model client for a given AI task class (P1-9 hybrid routing). The
 * class only selects the MODEL id — it never touches the system prompt, so the
 * extraction cacheable prefix stays byte-identical and Haiku/Sonnet keep
 * separate caches. Defaults to `extraction` (Sonnet) for backward compatibility.
 */
/** [P23-A2] The adapter options for one task class: extraction runs at EFFORT_EXTRACT with adaptive
 *  thinking; every other class at EFFORT_AUX with AUX_THINKING. Models without explicit effort (Sonnet 5,
 *  Haiku 4.5) ignore both, so today's requests are unchanged. */
export function anthropicOptionsFor(config: AppConfig, taskClass: AiTaskClass, model: string) {
  const extraction = taskClass === 'extraction';
  return {
    apiKey: config.anthropicApiKey ?? '',
    baseUrl: config.anthropicBaseUrl,
    model,
    timeoutMs: config.modelTimeoutMs,
    effort: extraction ? config.effortExtract : config.effortAux,
    ...(extraction ? {} : { thinking: config.auxThinking }),
  };
}

export function createModelClient(config: AppConfig, taskClass: AiTaskClass = 'extraction'): ModelClient {
  const model = config.models[taskClass];
  const inner: ModelClient =
    config.modelProvider === 'anthropic'
      ? new AnthropicModelClient(anthropicOptionsFor(config, taskClass, model))
      : new StubModelClient();
  // CACHE-1: meter every call's cache outcome per task class (→ /health, observability).
  // [USAGE-ALLOWANCE] then GATE it (outermost): every complete() reserves against the allowance before
  // the call and settles the actual after. No-ops until setAiGate() runs at boot (tests/eval).
  return new GatedModelClient(new MeteredModelClient(inner, taskClass, model), model);
}

export function createServices(config: AppConfig): Services {
  return {
    model: createModelClient(config),
    auth: new StubAuthProvider(),
    storage: createStorage(config),
    scheduler: new LocalScheduler(),
  };
}

/** Build the auth service, selecting the user/session store from config. `invites`, when supplied,
 *  makes an invite-pending account unreachable by password reset (BETA-5). */
export function createAuthService(config: AppConfig, pool?: Pool, invites?: InviteRepository, inviteActivation?: InviteActivationTx, onAccountActivated?: (email: string) => Promise<void>, onSignedIn?: (userId: string, email: string) => Promise<void>): AuthService {
  let users: UserRepository;
  let sessions: SessionRepository;
  let passwordResets: PasswordResetRepository;
  let emailVerifications: EmailVerificationRepository;
  if (config.authStore === 'postgres') {
    if (!pool) throw new Error('authStore=postgres requires a database pool');
    users = new PgUserRepository(pool);
    sessions = new PgSessionRepository(pool);
    passwordResets = new PgPasswordResetRepository(pool);
    emailVerifications = new PgEmailVerificationRepository(pool);
  } else {
    users = new InMemoryUserRepository();
    sessions = new InMemorySessionRepository();
    passwordResets = new InMemoryPasswordResetRepository();
    emailVerifications = new InMemoryEmailVerificationRepository();
  }
  return new AuthService({
    users,
    sessions,
    passwordResets,
    emailVerifications,
    hasher: new ScryptHasher(),
    sessionTtlMs: config.sessionTtlHours * 60 * 60 * 1000,
    invites,
    inviteActivation,
    onAccountActivated, onSignedIn, // [P45-3] a matching hot lead → Signed up
  });
}

/** [P45-3] Hot leads (owner plane: personal data about prospects, admin console only). */
/** [P63-7] Site visits (owner pool), or in memory. */
export function createVisitStore(config: AppConfig, rootPool?: Pool): VisitStore {
  if (config.authStore === 'postgres') {
    if (!rootPool) throw new Error('authStore=postgres requires a database pool');
    return new PgVisitStore(rootPool);
  }
  return new InMemoryVisitStore();
}

/** [P63-6] Admin → Funnel's rows: our own tables (owner pool), or an empty in-memory source. */
export function createFunnelSource(config: AppConfig, rootPool?: Pool): FunnelSource {
  if (config.authStore === 'postgres') {
    if (!rootPool) throw new Error('authStore=postgres requires a database pool');
    return new PgFunnelSource(rootPool);
  }
  return new InMemoryFunnelSource();
}

export function createHotLeadsStore(config: AppConfig, rootPool?: Pool): HotLeadsStore {
  if (config.authStore === 'postgres') {
    if (!rootPool) throw new Error('authStore=postgres requires a database pool');
    return new PgHotLeadsStore(rootPool);
  }
  return new InMemoryHotLeadsStore();
}

/** Build the client repository, selecting the store from config (RLS-backed on pg). */
export function createClientRepository(config: AppConfig, pool?: Pool): ClientRepository {
  if (config.authStore === 'postgres') {
    if (!pool) throw new Error('authStore=postgres requires a database pool');
    return new PgClientRepository(pool);
  }
  return new InMemoryClientRepository();
}

/** Build the inventory repository, selecting the store from config (RLS-backed on pg). */
export function createInventoryRepository(config: AppConfig, pool?: Pool): InventoryRepository {
  if (config.authStore === 'postgres') {
    if (!pool) throw new Error('authStore=postgres requires a database pool');
    return new PgInventoryRepository(pool);
  }
  return new InMemoryInventoryRepository();
}

/** Build the inventory service (repo + embedder — embeds each item on save; no Claude — plus
 *  the ledger for the suggested-then-bought credit, and the matching engine for direction 2). */
export function createInventoryService(repo: InventoryRepository, ledger: LedgerService, config: AppConfig, matching?: MatchingService): InventoryService {
  return new InventoryService(repo, createEmbedder(config), ledger, matching);
}

/** INV-MATCH match store (RLS-backed on pg). */
export function createInventoryMatchRepository(config: AppConfig, pool?: Pool): InventoryMatchRepository {
  if (config.authStore === 'postgres') {
    if (!pool) throw new Error('authStore=postgres requires a database pool');
    return new PgInventoryMatchRepository(pool);
  }
  return new InMemoryInventoryMatchRepository();
}

/** INV-MATCH: the matching engine — pure vector retrieval, no model call per pairing. */
export function createMatchingService(matches: InventoryMatchRepository, requirements: RequirementRepository, inventory: InventoryRepository): MatchingService {
  return new MatchingService(matches, requirements, inventory);
}

/** Build the note repository, selecting the store from config (RLS-backed on pg). */
export function createNoteRepository(config: AppConfig, pool?: Pool): NoteRepository {
  if (config.authStore === 'postgres') {
    if (!pool) throw new Error('authStore=postgres requires a database pool');
    return new PgNoteRepository(pool);
  }
  return new InMemoryNoteRepository();
}

/** NOTE-MOVE audit trail store (RLS-backed on pg). */
export function createNoteMoveAuditRepository(config: AppConfig, pool?: Pool): NoteMoveAuditRepository {
  if (config.authStore === 'postgres') {
    if (!pool) throw new Error('authStore=postgres requires a database pool');
    return new PgNoteMoveAuditRepository(pool);
  }
  return new InMemoryNoteMoveAuditRepository();
}

/** [MOVE-ATOMIC] the atomic move/undo operation — one pg transaction, or the in-memory double. */
export function createNoteMoveTx(
  config: AppConfig,
  pool: Pool | undefined,
  notes: NoteRepository,
  facts: FactsRepository,
  meetings: MeetingRepository,
  clients: ClientRepository,
  audit: NoteMoveAuditRepository,
  requirements?: RequirementRepository,
  matches?: InventoryMatchRepository,
): NoteMoveTx {
  if (config.authStore === 'postgres') {
    if (!pool) throw new Error('authStore=postgres requires a database pool');
    return new PgNoteMoveTx(pool);
  }
  return new InMemoryNoteMoveTx(notes, facts, meetings, clients, audit, requirements, matches);
}

/** [NOTE-MOVE/IMPORT-UNDO] the service that moves a misfiled note (+ everything derived) or undoes
 *  an import — atomic (delegated to the tx), audited, recomputing last-contact on both clients. */
export function createNoteMoveService(
  notes: NoteRepository,
  facts: FactsRepository,
  meetings: MeetingRepository,
  tx: NoteMoveTx,
): NoteMoveService {
  return new NoteMoveService(notes, facts, meetings, tx);
}

/** Blob storage for audio + images: S3 in production (the provisioned media bucket), filesystem for
 *  local dev. Selected by config.storageBackend; assertDeployReady refuses 'fs' in a real deployment. */
export function createStorage(config: AppConfig): Storage {
  if (config.storageBackend === 's3') {
    return new S3Storage({ bucket: config.s3MediaBucket ?? '', region: config.s3Region ?? '' });
  }
  return new FsStorage(config.storageDir);
}

/** Speech-to-text: stub locally, Groq/Whisper when configured. [USAGE-ALLOWANCE] always gated. */
export function createTranscriber(config: AppConfig): Transcriber {
  const inner: Transcriber = (() => {
    if (config.transcriberProvider === 'groq') {
      try {
        return new GroqTranscriber({ apiKey: config.groqApiKey ?? '', baseUrl: config.groqBaseUrl, model: config.groqModel });
      } catch (err) {
        console.warn(`[transcribe] groq disabled (missing/invalid key: ${err instanceof Error ? err.message : String(err)}). Add a real key to enable voice notes.`);
        return new StubTranscriber();
      }
    }
    return new StubTranscriber();
  })();
  // [P44-2] completed transcriptions are recorded (audio seconds) for the ops cost report; gating stays outermost.
  return new GatedTranscriber(new RecordingTranscriber(inner, config.groqModel), config.groqModel);
}

/** [P44-2] The ops cost report's store (transcription + revenue events, and the cost reads). Root pool, no RLS. */
export function createCostReportStore(config: AppConfig, rootPool?: Pool): CostReportStore {
  if (config.authStore === 'postgres') {
    if (!rootPool) throw new Error('authStore=postgres requires a database pool');
    return new PgCostReportStore(rootPool);
  }
  return new InMemoryCostReportStore();
}

export function createTranscriptionService(
  config: AppConfig,
  notes: NoteRepository,
  storage: Storage,
): TranscriptionService {
  return new TranscriptionService(createTranscriber(config), notes, storage, undefined, new DraftTranscriptCache()); // [P67-2]
}

/** The extracted spine store (promises), RLS-backed on pg. */
export function createFactsRepository(config: AppConfig, pool?: Pool, adminPool?: Pool): FactsRepository {
  if (config.authStore === 'postgres') {
    if (!pool) throw new Error('authStore=postgres requires a database pool');
    // [P20-2] adminPool (superuser) powers only the cross-tenant nightly promise hard-delete sweep.
    return new PgFactsRepository(pool, adminPool);
  }
  return new InMemoryFactsRepository();
}

/** Text embeddings: stub locally, Bedrock (Titan v2) when configured. [USAGE-ALLOWANCE] always gated. */
export function createEmbedder(config: AppConfig): Embedder {
  const inner: Embedder = config.embedderProvider === 'bedrock'
    ? new BedrockEmbedder({ region: config.bedrockRegion, modelId: config.embedModel, dimension: config.embedDim })
    : new StubEmbedder(config.embedDim);
  return new GatedEmbedder(inner);
}

/** The extraction operational log (P1-8), RLS-backed on pg. [NO-TRAINING-RETENTION] metadata only. */
export function createExtractionLogRepository(config: AppConfig, pool?: Pool): ExtractionLogRepository {
  if (config.authStore === 'postgres') {
    if (!pool) throw new Error('authStore=postgres requires a database pool');
    return new PgExtractionLogRepository(pool);
  }
  return new InMemoryExtractionLogRepository();
}


export function createSpendLedgerRepository(config: AppConfig, appPool?: Pool, rootPool?: Pool): SpendLedgerRepository {
  if (config.authStore === 'postgres') {
    if (!appPool) throw new Error('authStore=postgres requires a database pool');
    return new PgSpendLedgerRepository(appPool, rootPool);
  }
  return new InMemorySpendLedgerRepository();
}

/** [USAGE-ALLOWANCE] The monthly AI-allowance ledger (Task 2). Postgres needs BOTH the app pool (RLS,
 *  per-account ops) and the superuser pool (the stale-reservation sweep + the un-scoped global record). */
export function createAiAllowanceRepository(config: AppConfig, appPool?: Pool, rootPool?: Pool): AiAllowanceRepository {
  if (config.authStore === 'postgres') {
    if (!appPool || !rootPool) throw new Error('authStore=postgres requires both the app and superuser pools');
    return new PgAiAllowanceRepository(appPool, rootPool);
  }
  return new InMemoryAiAllowanceRepository();
}

/** [USAGE-ALLOWANCE · D14] The runtime kill-switch flag — platform-global, on the superuser pool. */
export function createAiPauseRepository(config: AppConfig, rootPool?: Pool): AiPauseRepository {
  if (config.authStore === 'postgres') {
    if (!rootPool) throw new Error('authStore=postgres requires the superuser pool');
    return new PgAiPauseRepository(rootPool);
  }
  return new InMemoryAiPauseRepository();
}

/** [P99 · owner, Prompt 92] The daily limit counts (tenant data: the app pool, under RLS). */
export function createDailyLimitRepository(config: AppConfig, appPool?: Pool): DailyLimitRepository {
  if (config.authStore === 'postgres') {
    if (!appPool) throw new Error('authStore=postgres requires the app pool');
    return new PgDailyLimitRepository(appPool);
  }
  return new InMemoryDailyLimitRepository();
}

export function createOpsAlertRepository(config: AppConfig, rootPool?: Pool): OpsAlertRepository {
  if (config.authStore === 'postgres') {
    if (!rootPool) throw new Error('authStore=postgres requires a database pool');
    return new PgOpsAlertRepository(rootPool);
  }
  return new InMemoryOpsAlertRepository();
}

/** [P50-2] The "same person?" questions (migration 0104). */
export function createPersonLinkRepository(config: AppConfig, appPool?: Pool): PersonLinkRepository {
  if (config.authStore === 'postgres') {
    if (!appPool) throw new Error('authStore=postgres requires a database pool');
    return new PgPersonLinkRepository(appPool);
  }
  return new InMemoryPersonLinkRepository();
}

export function createContactAliasRepository(config: AppConfig, appPool?: Pool): ContactAliasRepository {
  if (config.authStore === 'postgres') {
    if (!appPool) throw new Error('authStore=postgres requires a database pool');
    return new PgContactAliasRepository(appPool);
  }
  return new InMemoryContactAliasRepository();
}

/** [PRIVACY-5] first-import acknowledgement store. */
export function createImportAckRepository(config: AppConfig, appPool?: Pool): ImportAckRepository {
  if (config.authStore === 'postgres') {
    if (!appPool) throw new Error('authStore=postgres requires a database pool');
    return new PgImportAckRepository(appPool);
  }
  return new InMemoryImportAckRepository();
}

export function createRepNameRepository(config: AppConfig, appPool?: Pool): RepNameRepository {
  if (config.authStore === 'postgres') {
    if (!appPool) throw new Error('authStore=postgres requires a database pool');
    return new PgRepNameRepository(appPool);
  }
  return new InMemoryRepNameRepository();
}


/** [SPEND-INSTRUMENT] The durable per-call model-spend event store (cross-tenant ops accounting). */
export function createModelCallEventStore(config: AppConfig, rootPool?: Pool): ModelCallEventStore {
  if (config.authStore === 'postgres') {
    if (!rootPool) throw new Error('authStore=postgres requires a database pool');
    return new PgModelCallEventStore(rootPool);
  }
  return new InMemoryModelCallEventStore();
}

/** [TRIAL-FARM] The durable, monotonic extraction counter that backs the trial + paid ceilings. */
export function createExtractionCounter(config: AppConfig, appPool?: Pool): ExtractionCounterRepository {
  if (config.authStore === 'postgres') {
    if (!appPool) throw new Error('authStore=postgres requires a database pool');
    return new PgExtractionCounter(appPool);
  }
  return new InMemoryExtractionCounter();
}

/** [P45] The admin plane (operator accounts, sessions, 2FA, audit). OWNER pool only: never the app role. */
export function createAdminStore(config: AppConfig, rootPool?: Pool): AdminStore {
  if (config.authStore === 'postgres') {
    if (!rootPool) throw new Error('authStore=postgres requires a database pool');
    return new PgAdminStore(rootPool);
  }
  return new InMemoryAdminStore();
}

export function createSpendOverrideRepository(config: AppConfig, rootPool?: Pool): SpendOverrideRepository {
  if (config.authStore === 'postgres') {
    if (!rootPool) throw new Error('authStore=postgres requires a database pool');
    return new PgSpendOverrideRepository(rootPool);
  }
  return new InMemorySpendOverrideRepository();
}

/** [POINTERS] Per-client pointer store — pg (RLS) in prod, in-memory for local/stub. */
export function createClientPointerRepository(config: AppConfig, pool?: Pool): ClientPointerRepository {
  if (config.authStore === 'postgres') {
    if (!pool) throw new Error('authStore=postgres requires a database pool');
    return new PgClientPointerRepository(pool);
  }
  return new InMemoryClientPointerRepository();
}

export function createExtractionService(
  config: AppConfig,
  clients: ClientRepository,
  notes: NoteRepository,
  facts: FactsRepository,
  logs: ExtractionLogRepository,
  repGlossary?: RepGlossaryRepository,
  router?: ModelRouter,
  limiter?: ExtractionLimiter,
  meetings?: MeetingRepository,
  timezoneFor?: (userId: string) => Promise<string>,
  requirements?: RequirementRepository,
  matching?: MatchingService,
  importCost?: ImportCostMetrics,
  /** [P99 · owner, Prompt 92] was the per-rep cost stop; removed. The place is kept so the arguments after it do not move. */
  _noCostStop?: undefined,
  aliasesFor?: (userId: string, clientId: string) => Promise<ExtractionAlias[]>,
  health?: { recordStarvedOutput(): void },
  verifiedGate?: { isVerified(userId: string): Promise<boolean> },
  pointers?: ClientPointerRepository,
  restriction?: RestrictionService,
  keptSuggestions?: KeptSuggestionService,
  samePerson?: SamePersonService,
): ExtractionService {
  const modelId = config.modelProvider === 'anthropic' ? config.anthropicModel : 'stub';
  // [BULK-IMPORT · Task 4 / D1] Every extraction request carries exactly one chat. extractNote reads a
  // single note, so this holds structurally; the IsolatingModelClient makes it enforced, not merely
  // true by convention — a request body with two chats throws before it can reach a provider.
  return new ExtractionService(new IsolatingModelClient(createModelClient(config)), clients, notes, facts, createEmbedder(config), logs, modelId, repGlossary, router, limiter, config.extractionCacheTtl, meetings, timezoneFor, requirements, matching, importCost, undefined, aliasesFor, health, verifiedGate, pointers, restriction, config.windowing, keptSuggestions, samePerson);
}

/** [NO-TRAINING-RETENTION] The operational per-rep glossary (P4-9), RLS-backed on pg. */
export function createRepGlossaryRepository(config: AppConfig, pool?: Pool): RepGlossaryRepository {
  if (config.authStore === 'postgres') {
    if (!pool) throw new Error('authStore=postgres requires a database pool');
    return new PgRepGlossaryRepository(pool);
  }
  return new InMemoryRepGlossaryRepository();
}

/** The requirements spine store (INV-MATCH), RLS-backed on pg. */
export function createRequirementRepository(config: AppConfig, pool?: Pool): RequirementRepository {
  if (config.authStore === 'postgres') {
    if (!pool) throw new Error('authStore=postgres requires a database pool');
    return new PgRequirementRepository(pool);
  }
  return new InMemoryRequirementRepository();
}

/**
 * Per-account extraction model router (P5-7): trial → Sonnet, paid → the
 * P1-9-selected production model. Only meaningful for the real (anthropic)
 * provider; the local stub path routes nowhere (returns undefined).
 */
/** [P24-2] "Looks like you sent it — Mark done?" suggestion store (RLS-bound on pg, migration 0090). */
export function createKeptSuggestionRepository(config: AppConfig, pool?: Pool): KeptSuggestionRepository {
  if (config.authStore === 'postgres') {
    if (!pool) throw new Error('authStore=postgres requires a database pool');
    return new PgKeptSuggestionRepository(pool);
  }
  return new InMemoryKeptSuggestionRepository();
}

export function createExtractionModelRouter(
  config: AppConfig,
  statusOf: (userId: string, nowMs: number) => Promise<string>,
  /** [P81-2] batch: the bulk-import route, read through the Message Batches API (still gated and metered). */
  opts: { batch?: boolean } = {},
): ModelRouter | undefined {
  if (config.modelProvider !== 'anthropic') return undefined;
  // [SPEND-INSTRUMENT] Wrap the router's clients in MeteredModelClient — WITHOUT this, extraction/import
  // (the dominant cost) ran on raw clients and never reached the spend sink, so it was in neither the
  // ledger nor the spend cap (the cap has never counted extraction; the bug dates to P5-7, 2026-08-01,
  // predating the ledger itself). Task class 'extraction' keeps the cache-metrics + timeout consistent
  // with createModelClient; the per-call spendClass (extraction/import) still comes from the request.
  // [P14-1] ALSO wrap in GatedModelClient (reserve → call → settle) — identical to createModelClient.
  // Metering records cost to the ledger; the GATE reserves it against the rep's AED allowance. The router
  // was metered-only, so extraction recorded spend but NEVER reserved — the allowance never ran down and
  // never refused, so the spend cap did not bound extraction (the dominant cost). The started-chat
  // allowance bypass still works: claimAndExtract passes forceReserve, which GatedModelClient honours.
  const trialModel = config.anthropicModel.startsWith('claude-sonnet-') ? config.anthropicModel : 'claude-sonnet-5';
  const make = (model: string) => {
    const live = new AnthropicModelClient(anthropicOptionsFor(config, 'extraction', model));
    return new GatedModelClient(
      new MeteredModelClient(
        opts.batch ? new AnthropicBatchClient(live) : live, // [P81-2] the batch client reads live what its batch does not return
        'extraction',
        model,
      ),
      model,
      opts.batch ? { reservationTtlMs: BATCH_RESERVATION_TTL_MS } : {}, // [P81-2] a batched call waits; keep its reservation
    );
  };
  return new BillingModelRouter(
    statusOf,
    { model: make(config.anthropicModel), modelId: config.anthropicModel },
    // P5-7: trial accounts always get Sonnet-grade extraction. [P23-A2] That is the configured extraction
    // model when it is a Sonnet (so a switch to Sonnet 5.5 covers trials too), else Sonnet 5 as before.
    { model: make(trialModel), modelId: trialModel },
  );
}

/** The rep-corrections log (P2-3) — human verdicts (confirm/reject/edit) + inferred kind, RLS-backed on
 *  pg. [NO-TRAINING-RETENTION] operational metadata, no before/after content. */
export function createCorrectionRepository(config: AppConfig, pool?: Pool): CorrectionRepository {
  if (config.authStore === 'postgres') {
    if (!pool) throw new Error('authStore=postgres requires a database pool');
    return new PgCorrectionRepository(pool);
  }
  return new InMemoryCorrectionRepository();
}

/** The rep's calendar store (P3-1), RLS-backed on pg. */
export function createMeetingRepository(config: AppConfig, pool?: Pool): MeetingRepository {
  if (config.authStore === 'postgres') {
    if (!pool) throw new Error('authStore=postgres requires a database pool');
    return new PgMeetingRepository(pool);
  }
  return new InMemoryMeetingRepository();
}

/** Natural-language meeting parser (uses the model + client search). */
export function createMeetingParser(config: AppConfig, clients: ClientRepository): MeetingParser {
  return new MeetingParser(createModelClient(config), clients);
}

/** Generated notifications store (P3), RLS-backed on pg. */
export function createNotificationRepository(config: AppConfig, pool?: Pool): NotificationRepository {
  if (config.authStore === 'postgres') {
    if (!pool) throw new Error('authStore=postgres requires a database pool');
    return new PgNotificationRepository(pool);
  }
  return new InMemoryNotificationRepository();
}

export function createScanService(
  clients: ClientRepository,
  meetings: MeetingRepository,
  facts: FactsRepository,
  notifications: NotificationRepository,
  notes: NoteRepository,
  timezoneFor?: (userId: string) => Promise<string>,
): ScanService {
  return new ScanService(clients, meetings, facts, notifications, notes, timezoneFor);
}

/** Web Push subscriptions (P3-6), RLS-backed on pg. */
export function createPushSubscriptionRepository(config: AppConfig, pool?: Pool): PushSubscriptionRepository {
  if (config.authStore === 'postgres') {
    if (!pool) throw new Error('authStore=postgres requires a database pool');
    return new PgPushSubscriptionRepository(pool);
  }
  return new InMemoryPushSubscriptionRepository();
}

/** Push delivery: stub locally; real VAPID/web-push when configured. */
export function createPushSender(config: AppConfig): PushSender {
  if (config.pushProvider === 'webpush') {
    try {
      return new WebPushSender({ publicKey: config.vapidPublicKey, privateKey: config.vapidPrivateKey, subject: config.vapidSubject });
    } catch (err) {
      // Placeholder/blank/invalid VAPID keys must not crash boot — disable push.
      console.warn(`[push] web push disabled (invalid VAPID keys: ${err instanceof Error ? err.message : String(err)}). Add real keys to enable notifications.`);
      return new StubPushSender();
    }
  }
  return new StubPushSender();
}

/** [ERASURE] the erasure audit trail + pending-request store. Pg when the account store is Postgres. */
export function createErasureAuditRepository(config: AppConfig, pool?: Pool): ErasureAuditRepository {
  if (config.authStore === 'postgres') {
    if (!pool) throw new Error('authStore=postgres requires a database pool');
    return new PgErasureAuditRepository(pool);
  }
  return new InMemoryErasureAuditRepository();
}
/** [TASK 2] The processing-restriction reader, built over the same erasure-request store. */
export function createRestrictionService(requests: ErasureRequestRepository): RestrictionService {
  return new RestrictionService({ requests });
}

export function createErasureRequestRepository(config: AppConfig, pool?: Pool): ErasureRequestRepository {
  if (config.authStore === 'postgres') {
    if (!pool) throw new Error('authStore=postgres requires a database pool');
    return new PgErasureRequestRepository(pool);
  }
  return new InMemoryErasureRequestRepository();
}
/** [ERASURE-RECEIPT] the durable proof-of-erasure store. Root pool (no RLS, no user_id/FK) so it
 *  survives account deletion — the tenant erasure_audit does not. */
export function createErasureReceiptRepository(config: AppConfig, rootPool?: Pool): ErasureReceiptRepository {
  if (config.authStore === 'postgres') {
    if (!rootPool) throw new Error('authStore=postgres requires a database pool');
    return new PgErasureReceiptRepository(rootPool);
  }
  return new InMemoryErasureReceiptRepository();
}

/** The silence-budget ledger (max 2 pushes/rep/day), RLS-free system table on pg. */
export function createPushBudgetRepository(config: AppConfig, pool?: Pool): PushBudgetRepository {
  if (config.authStore === 'postgres') {
    if (!pool) throw new Error('authStore=postgres requires a database pool');
    return new PgPushBudgetRepository(pool);
  }
  return new InMemoryPushBudgetRepository();
}

/** The push send path: records every alert in-app, pushes only the loudest few. */
export function createPushDispatchService(
  sender: PushSender,
  subs: PushSubscriptionRepository,
  notifications: NotificationRepository,
): PushDispatchService {
  // NOTIF-REWORK: the 2/day silence budget is removed — no budget repo, no rep-day timezone needed.
  return new PushDispatchService(sender, subs, notifications);
}

/** Per-client gallery images (P4-6), RLS-backed on pg. */
export function createImageRepository(config: AppConfig, pool?: Pool): ImageRepository {
  if (config.authStore === 'postgres') {
    if (!pool) throw new Error('authStore=postgres requires a database pool');
    return new PgImageRepository(pool);
  }
  return new InMemoryImageRepository();
}

export function createHeroService(config: AppConfig, clients: ClientRepository, facts: FactsRepository, meetings: MeetingRepository, notes: NoteRepository, matching?: MatchingService, restriction?: RestrictionService): HeroService {
  return new HeroService({ clients, facts, meetings, notes }, { minClients: config.heroMinClients, minNotes: config.heroMinNotes }, config.coldThresholdDays, config.promiseStaleThresholdDays, matching, restriction, { patternsEnabled: config.patternsEnabled });
}

export function createBillingService(config: AppConfig, pool?: Pool, emailHook?: BillingEmailHook, opsAlert?: (event: string, detail: Record<string, unknown>) => Promise<void> | void): BillingService {
  let subs: SubscriptionRepository;
  let trials: TrialGrantRepository;
  let events: WebhookEventRepository;
  if (config.authStore === 'postgres') {
    if (!pool) throw new Error('authStore=postgres requires a database pool');
    subs = new PgSubscriptionRepository(pool);
    trials = new PgTrialGrantRepository(pool);
    events = new PgWebhookEventRepository(pool);
  } else {
    subs = new InMemorySubscriptionRepository();
    trials = new InMemoryTrialGrantRepository();
    events = new InMemoryWebhookEventRepository();
  }
  const stripe: StripeGateway = config.stripeSecretKey
    ? new StripeGatewayImpl({ secretKey: config.stripeSecretKey, webhookSecret: config.stripeWebhookSecret, planPrices: config.stripePlanPrices, successUrl: config.stripeSuccessUrl, cancelUrl: config.stripeCancelUrl })
    : new StubStripeGateway(config.stripeWebhookSecret);
  // [VAT-READY] the policy is built from config (OFF by default); the frozen invoice-tax store
  // records each paid invoice's treatment at issue. Both wired always — the policy simply treats
  // everything as non-VAT until registration is enabled.
  const vat = new VatPolicy({ registered: config.vatRegistered, trn: config.vatTrn ?? null, rate: config.vatRate, registeredFromMs: config.vatRegisteredFromMs });
  const invoiceTax: InvoiceTaxRepository = config.authStore === 'postgres' && pool ? new PgInvoiceTaxRepository(pool) : new InMemoryInvoiceTaxRepository();
  return new BillingService(subs, trials, events, stripe, config.trialDays, emailHook, vat, invoiceTax, undefined, opsAlert);
}

/** [BILLING-DUNNING · D4–D7] The daily failed-payment job, over the same Stripe + subscriptions store as
 *  the billing service. Postgres adapters are stateless over the pool, so a fresh repo here hits the same
 *  rows the webhook path writes. */
export function createBillingDunningService(config: AppConfig, pool: Pool | undefined, emailHook?: BillingEmailHook): BillingDunningService {
  const subs: SubscriptionRepository = config.authStore === 'postgres'
    ? new PgSubscriptionRepository(pool!)
    : new InMemorySubscriptionRepository();
  const stripe: StripeGateway = config.stripeSecretKey
    ? new StripeGatewayImpl({ secretKey: config.stripeSecretKey, webhookSecret: config.stripeWebhookSecret, planPrices: config.stripePlanPrices, successUrl: config.stripeSuccessUrl, cancelUrl: config.stripeCancelUrl })
    : new StubStripeGateway(config.stripeWebhookSecret);
  return new BillingDunningService({ subs, stripe, emailHook });
}

/** [BILLING-DUNNING · D8] The daily retention job — deletes ended accounts 90 days after they end, via
 *  the supplied account-deletion path, after the two warning emails. */
export function createBillingRetentionService(config: AppConfig, pool: Pool | undefined, deleteAccount: (userId: string) => Promise<void>, emailHook?: BillingEmailHook): BillingRetentionService {
  const subs: SubscriptionRepository = config.authStore === 'postgres' ? new PgSubscriptionRepository(pool!) : new InMemorySubscriptionRepository();
  return new BillingRetentionService({ subs, deleteAccount, emailHook });
}

export function createAccountService(auth: AuthService, clients: ClientRepository, notes: NoteRepository, facts: FactsRepository, meetings: MeetingRepository, images: ImageRepository, recallSessions: RecallSessionRepository, onDeleted?: (userId: string, email: string) => Promise<void>, aliases?: ContactAliasRepository, repNames?: RepNameRepository, extractionLog?: ExtractionLogRepository, corrections?: CorrectionRepository, repGlossary?: RepGlossaryRepository, blobStorage?: Storage, pointers?: ClientPointerRepository, inventory?: InventoryRepository, restriction?: RestrictionService, requirements?: RequirementRepository): AccountService {
  // On Postgres, deleting the user cascades all data (FKs, incl. extraction_logs + corrections +
  // rep_glossary + client_pointers) — no explicit purge list. Recall sessions, aliases, rep name,
  // glossary + pointers are purged explicitly (also cascade-backed) so delete works in-memory too.
  const purgeables = [aliases, repNames, repGlossary, pointers].filter((p): p is NonNullable<typeof p> => !!p);
  // Pass the extraction-log + correction + glossary repos so the account EXPORT carries them (all
  // operational, no conversation content — [NO-TRAINING-RETENTION]); pointers for the export too (D10).
  return new AccountService(auth, clients, notes, facts, meetings, images, recallSessions, purgeables, onDeleted, aliases, extractionLog, corrections, repGlossary, blobStorage, pointers, inventory, restriction, requirements);
}

export function createActivationService(config: AppConfig, pool?: Pool): ActivationService {
  if (config.authStore === 'postgres') {
    if (!pool) throw new Error('authStore=postgres requires a database pool');
    return new ActivationService(new PgActivationRepository(pool), new LogAnalytics());
  }
  return new ActivationService(new InMemoryActivationRepository(), new InMemoryAnalytics());
}

/**
 * The pre-meeting nudge window in ms = lead + tolerance (NUDGE-SCHED, default 2h + 15m).
 * A meeting whose start is within this of now (and still future) is due for its one nudge.
 * Used by both the frequent MeetingNudgeService and the (idempotent) daily scan path.
 */
export function meetingNudgeWindowMs(config: AppConfig): number {
  return (config.meetingNudgeLeadMinutes + config.meetingNudgeToleranceMinutes) * 60 * 1000;
}

export function scanConfigFrom(config: AppConfig): ScanConfig {
  return {
    coldThresholdDays: config.coldThresholdDays,
    nudgeLeadMs: meetingNudgeWindowMs(config),
    reminderWindowDays: config.reminderWindowDays,
    chatRefreshStaleDays: config.chatRefreshStaleDays,
    promiseStaleThresholdDays: config.promiseStaleThresholdDays,
  };
}

/** Follow-up draft service (grounded on the note's real commitments). */
export function createFollowUpService(config: AppConfig, notes: NoteRepository, restriction?: RestrictionService): FollowUpService {
  return new FollowUpService(createModelClient(config, 'drafts'), notes, restriction);
}

/** The pre-meeting brief service (spine + JSONB + semantic search). */
export function createBriefService(
  config: AppConfig,
  clients: ClientRepository,
  notes: NoteRepository,
  facts: FactsRepository,
  pointers?: ClientPointerRepository,
  restriction?: RestrictionService,
  /** [P36-5] learned aliases — the client is never one of the brief's People. */
  aliases?: ContactAliasRepository,
  /** [P69] the client's asks, for "What they care about" (the restriction-filtered surfacing repo). */
  requirements?: RequirementRepository,
): BriefService {
  return new BriefService(clients, notes, facts, createEmbedder(config), pointers, restriction, aliases, requirements);
}

/** Transactional email: stub locally (records), AWS SES in prod. */
export function createEmailSender(config: AppConfig): EmailSender {
  if (config.emailProvider === 'ses') {
    return new SesEmailSender({ client: new SESv2Client({ region: config.sesRegion }), from: config.emailFrom });
  }
  if (config.emailProvider === 'resend') {
    return new ResendEmailSender({ apiKey: config.resendApiKey ?? '', from: config.emailFrom });
  }
  return new StubEmailSender();
}

/** Idempotency log for lifecycle emails: in-memory locally, Postgres in prod. */
export function createEmailLogRepository(config: AppConfig, pool?: Pool): EmailLogRepository {
  if (config.authStore === 'postgres') {
    if (!pool) throw new Error('authStore=postgres requires a database pool');
    return new PgEmailLogRepository(pool);
  }
  return new InMemoryEmailLogRepository();
}

/** The account/lifecycle email service (reset, welcome, trial, billing, delete). */
export function createAccountEmailService(config: AppConfig, pool?: Pool): AccountEmailService {
  return new AccountEmailService(createEmailSender(config), createEmailLogRepository(config, pool), config.appBaseUrl);
}

/** Last-run store for the scheduled brain (SWEEP-NEVER-RUNS): Postgres in prod. */
export function createJobRunStore(config: AppConfig, pool?: Pool): JobRunStore {
  if (config.authStore === 'postgres') {
    if (!pool) throw new Error('authStore=postgres requires a database pool');
    return new PgJobRunStore(pool);
  }
  return new InMemoryJobRunStore();
}

/** Cross-task job mutex: a Postgres session advisory lock in prod, in-memory locally. */
export function createAdvisoryLock(config: AppConfig, pool?: Pool): AdvisoryLock {
  if (config.authStore === 'postgres') {
    if (!pool) throw new Error('authStore=postgres requires a database pool');
    return new PgAdvisoryLock(pool);
  }
  return new InMemoryAdvisoryLock();
}
