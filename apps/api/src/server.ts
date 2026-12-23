import { createServer, type Server, type IncomingMessage } from 'node:http';
import type { Pool } from 'pg';
import { PROMPT_VERSION } from './services/extraction/prompt.js';
import type { AuthService } from './services/auth/auth-service.js';
import type { RateLimiter } from './services/security/rate-limiter.js';
import type { ClientRepository } from './ports/client-repository.js';
import type { InventoryService } from './services/inventory/inventory-service.js';
import type { MatchingService } from './services/inventory/matching-service.js';
import type { NoteRepository } from './ports/note-repository.js';
import type { Storage } from './ports/storage.js';
import type { TranscriptionService } from './services/transcription/transcription-service.js';
import type { ExtractionService } from './services/extraction/extraction-service.js';
import type { FollowUpService } from './services/followup/follow-up-service.js';
import type { FactsRepository } from './ports/facts-repository.js';
import type { CorrectionRepository } from './ports/correction-repository.js';
import type { RepGlossaryRepository } from './ports/rep-glossary-repository.js';
import type { ExtractionLogRepository } from './ports/extraction-log-repository.js';
import type { BriefService } from './services/brief/brief-service.js';
import type { MeetingRepository } from './ports/meeting-repository.js';
import type { MeetingParser } from './services/meetings/meeting-parser.js';
import type { NotificationRepository } from './ports/notification-repository.js';
import type { ScanService, ScanConfig } from './services/scan/scan-service.js';
import type { PushSender, PushSubscriptionRepository } from './ports/push.js';
import type { PushDispatchService } from './services/push/push-dispatch-service.js';
import type { JobRun, JobRunStore } from './ports/scheduled-jobs.js';
import type { RecallMetrics } from './services/metrics/recall-metrics.js';
import type { ImportCostMetrics } from './services/metrics/import-cost-metrics.js';
import type { ModelMetricsRegistry } from './services/metrics/model-metrics.js';
import type { ImageRepository } from './ports/image-repository.js';
import type { HeroService } from './services/hero/hero-service.js';
import type { PrioritiesService } from './services/hero/priorities-service.js';
import type { BillingService } from './services/billing/billing-service.js';
import type { UserRepository } from './ports/user-repository.js';
import type { AccountService } from './services/account/account-service.js';
import type { ActivationService } from './services/analytics/activation-service.js';
import { handleAuthRoute } from './http/auth-routes.js';
import type { AccountEmailService } from './services/email/account-email-service.js';
import { handleAccessRequestRoute } from './http/access-request-routes.js';
import type { AccessRequestService } from './services/access/access-request-service.js';
import type { AccessApprovalService } from './services/access/access-approval-service.js';
import type { Restriction } from './services/erasure/restriction.js';
import type { AccessRequestRecord } from './ports/access-request-repository.js';
import { handleProactiveRoute } from './http/proactive-routes.js';
import { handlePushRoute } from './http/push-routes.js';
import { handleClientRoute } from './http/clients-routes.js';
import { handleSamePersonRoute } from './http/same-person-routes.js';
import type { SamePersonService } from './services/clients/same-person.js';
import { reattributeRenamedClient } from './services/clients/live-names.js';
import { handleClientOverviewRoute } from './http/client-overview-routes.js';
import { handleTourRoute } from './http/tour-routes.js';
import type { TourService } from './services/tour/tour-service.js';
import type { ClientOverviewService } from './services/clients/client-overview.js';
import { handleInventoryRoute } from './http/inventory-routes.js';
import { handleNoteRoute } from './http/notes-routes.js';
import { handleWhatsAppRoute } from './http/whatsapp-routes.js';
import { handleWaConnectRoute } from './http/wa-connect-routes.js';
import { handleBulkImportRoute } from './http/bulk-import-routes.js';
import { handleSourceRoute } from './http/source-routes.js';
import type { BulkImportService } from './services/import/bulk-import-service.js';
import type { BulkUpsellService } from './services/import/bulk-upsell.js';
import type { ClientPointerRepository } from './ports/client-pointer-repository.js';
import type { NoteMoveService } from './services/import/note-move-service.js';
import type { ContactAliasRepository, RepNameRepository } from './ports/contact-alias-repository.js';
import type { ImportAckRepository } from './ports/import-ack-repository.js';
import { handleFactsRoute } from './http/facts-routes.js';
import { handleKeptSuggestionRoute } from './http/kept-suggestion-routes.js';
import { handleReceiptRoute } from './http/receipt-routes.js';
import { ReceiptSourceService } from './services/receipts/receipt-source-service.js';
import type { KeptSuggestionService } from './services/promises/kept-suggestion-service.js';
import { handleBriefRoute } from './http/brief-routes.js';
import { handleMeetingRoute } from './http/meetings-routes.js';
import { handleInsightsRoute } from './http/insights-routes.js';
import { restrictingFacts, restrictingMeetings, restrictingNotes, withheldFactIds } from './services/erasure/surface-filter.js';
import { handleImageRoute } from './http/images-routes.js';
import { handleHeroRoute } from './http/hero-routes.js';
import type { QuietView } from './services/clients/quiet-view.js';
import { restrictedTodayView } from './services/hero/today-restriction.js';
import { handleBookScanRoute } from './http/book-scan-routes.js';
import type { BookScanService } from './services/book-scan/book-scan-service.js';
import { handleRecallRoute } from './http/recall-routes.js';
import { handleAccessAnswersRoute } from './http/access-answers-routes.js';
import { handleFindRoute } from './http/find-routes.js';
import type { FindService } from './services/find/find-service.js';
import { handleOpsRoute, opsTokenOk, type OpsRouteDeps } from './http/ops-routes.js';
import { handleAdminRoute, type AdminRouteDeps } from './http/admin-routes.js';
import { adminAccessRoute, adminCostsRoute } from './http/admin-console-routes.js';
import type { LeadInviteService } from './services/leads/lead-invite-service.js';
import type { AdminEvents } from './services/access/admin-events.js';
import { adminLeadsRoute } from './http/admin-leads-routes.js';
import { adminFunnelRoute } from './http/admin-funnel-routes.js';
import { adminFreeAccessRoute } from './http/admin-free-access-routes.js';
import { handleVisitRoute, handleGameEventRoute } from './http/visit-routes.js';
import type { GameEvents } from './services/visits/game-events.js';
import { handleProcessingRoute } from './http/processing-routes.js';
import type { ProcessingStatusService } from './services/processing/processing-status.js';
import type { AppPresence } from './services/processing/presence.js';
import { handleResendWebhook } from './http/resend-webhook-routes.js';
import type { VisitService } from './services/visits/visits.js';
import type { FunnelSource } from './services/funnel/funnel.js';
import type { HotLeadsStore } from './ports/hot-leads.js';
import type { AccessRequestRepository } from './ports/access-request-repository.js';
import type { CostReportService } from './services/spend/cost-report-service.js';
import type { AskCaptureService } from './services/recall/ask-capture-service.js';
import { handleCorpusRoute } from './http/corpus-routes.js';
import type { CorpusStatsService } from './services/corpus/corpus-service.js';
import { handleMondayRoute } from './http/monday-routes.js';
import type { MondayDigestService } from './services/monday/monday-service.js';
import { handleLedgerRoute } from './http/ledger-routes.js';
import type { LedgerService } from './services/ledger/ledger-service.js';
import { handleShareCardRoute } from './http/share-card-routes.js';
import type { ReferralService } from './services/referral/referral-service.js';
import { handleBillingRoute } from './http/billing-routes.js';
import { handleAllowanceRoute } from './http/allowance-routes.js';
import type { AllowanceStatusService } from './services/spend/allowance-status.js';
import { handleAccountRoute } from './http/account-routes.js';
import { handleOnboardingRoute } from './http/onboarding-routes.js';
import { sendJson, extractToken, clientIp } from './http/helpers.js';
import { billingGateDecision, blockedBody } from './services/billing/billing-access.js';

/**
 * [HEALTH-LEAK] The ONLY keys an unauthenticated caller (the load balancer) may see in the /health
 * body — liveness, nothing identifying. This is an ALLOW-LIST, so a field added to the rich body is
 * PRIVATE by default: it is invisible publicly until its key is added here on purpose. `status` alone
 * is what an LB needs; everything else (adapters, jobs + their raw error strings, cache/recall/import
 * cost metrics, trainingLog volume, and spend alerts naming reps) is ops-token-gated.
 */
// `opsConfigured` is deliberately public (OPS-VISIBILITY): a boolean, no secret, so the first
// unauthenticated curl reveals a dark ops surface (OPS_TOKEN unset → false) instead of it going
// unnoticed. Everything else stays private by default (fail-closed).
const PUBLIC_HEALTH_KEYS: ReadonlySet<string> = new Set(['status', 'opsConfigured']);

/** Filter a full health body down to the public allow-list (fail-closed on unknown keys). Exported
 *  so the fail-closed property is unit-testable independent of the route. */
export function publicHealthView(full: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(full).filter(([k]) => PUBLIC_HEALTH_KEYS.has(k)));
}

/** Shape each job's last-run for /health: ISO time + age so "is it alive" is at a glance. */
function summarizeJobs(jobs: JobRun[], nowMs: number) {
  return jobs.map((j) => ({
    name: j.name,
    ok: j.ok,
    lastRunAt: new Date(j.lastRunAt).toISOString(),
    ageSeconds: Math.max(0, Math.round((nowMs - j.lastRunAt) / 1000)),
    ...(j.error ? { error: j.error } : {}),
  }));
}

export interface ApiDeps {
  pool: Pool;
  /** [P37] The required first-login tour (GET/PUT /me/tour, POST /me/tour/complete). */
  tour?: TourService;
  /** [P36-5] The client page's header + section summaries (GET /clients/:id/overview). */
  clientOverview?: ClientOverviewService;
  auth: AuthService;
  clients: ClientRepository;
  inventory: InventoryService;
  /** INV-MATCH surfacing (A5): suggestions, badge, dismiss, share-from-suggestion. */
  matching?: MatchingService;
  notes: NoteRepository;
  storage: Storage;
  transcription: TranscriptionService;
  extraction: ExtractionService;
  followUp: FollowUpService;
  /** [P99 · owner, Prompt 92] 50 follow-up drafts and 200 brief opens a day per rep. */
  dailyLimits?: import('./services/limits/daily-limits.js').DailyLimitService;
  facts: FactsRepository;
  /** [TASK 2] Erasure-window restriction reader — withholds a restricted counterparty in the rep's book
   *  and pointer surfaces. Optional (older wiring → no restriction). */
  restriction?: { forUser(userId: string): Promise<Restriction> };
  /** [P50-2] "Is 'Khalid' the same person as Khalid Al Mansoori?" cards (Needs your answer). */
  samePerson?: SamePersonService;
  /** [P35-3] Receipt sources as chat bubbles; defaults to one built from notes + restriction. */
  receiptSources?: ReceiptSourceService;
  corrections: CorrectionRepository;
  extractionLog: ExtractionLogRepository;
  /** [NO-TRAINING-RETENTION] operational per-rep glossary (P4-9) — fed by edit verdicts. */
  repGlossary: RepGlossaryRepository;
  brief: BriefService;
  meetings: MeetingRepository;
  meetingParser: MeetingParser;
  notifications: NotificationRepository;
  scan: ScanService;
  scanConfig: ScanConfig;
  pushSubscriptions: PushSubscriptionRepository;
  pushSender: PushSender;
  /** [P46-2] served at GET /push/config so the app can subscribe (public key only). */
  vapidPublicKey?: string;
  pushDispatch: PushDispatchService;
  images: ImageRepository;
  hero: HeroService;
  /** [P105 · owner, Prompt 98] first import is calm: the clients with no going-cold card, and the one summary. */
  quiet?: QuietView;
  priorities: PrioritiesService;
  billing: BillingService;
  account: AccountService;
  activation: ActivationService;
  bookScan: BookScanService;
  /** [P24-2] "Looks like you sent it — Mark done?" suggestions (To Confirm). */
  keptSuggestions: KeptSuggestionService;
  /** [POINTERS] per-client relationship/closing pointer store — read for the thread card (D8). */
  clientPointers?: ClientPointerRepository;
  /** [BULK-IMPORT] multi-file chat import: local parse + review + parallel per-chat extraction. */
  bulkImport?: BulkImportService;
  /** [BULK-IMPORT · RULING 2] the top-up / subscribe upsell for a batch that exceeds the allowance. */
  bulkUpsell?: BulkUpsellService;
  /** [P39-7] Find — fixed questions over stored data (replaces the free-text Ask). */
  find?: FindService;
  /** [ASK-CAPTURE] pending-capture queue + confirm/reject. */
  askCapture?: AskCaptureService;
  /** [NOTE-MOVE/IMPORT-UNDO] move a misfiled note or undo an import (B3/B4). */
  noteMove?: NoteMoveService;
  /** [ALIAS] learned WhatsApp contact aliases + the rep's own display name. */
  aliases?: ContactAliasRepository;
  repNames?: RepNameRepository;
  /** [PRIVACY-5] first-import acknowledgement store. */
  importAck: ImportAckRepository;
  /** [P67-1] The most messages one chat may have to read (null = no limit: windowed extraction). */
  longChatLimit?: number | null;
  corpus: CorpusStatsService;
  /** [P46-6c.2] A hot-lead invitee's blank answers + the confirmation, asked on first sign-in; gates captures. */
  accessAnswers?: import('./services/access/access-answers-service.js').AccessAnswersService;
  allowanceStatus?: AllowanceStatusService;
  /** [AUDIT item 4] ops AI-pause kill switch, surfaced via /allowance/status for the in-app banner. */
  aiPaused?: () => Promise<boolean>;
  monday: MondayDigestService;
  ledger: LedgerService;
  /** [P47-1] keeps "Won after a suggestion" in step with a client's outcome */
  onOutcomeChanged?: (userId: string, clientId: string) => Promise<void>;
  /** [P47-2] going-quiet alerts that reached the rep, and win-backs */
  winBack?: import('./services/ledger/win-back.js').WinBackService;
  /** [P46-5] The Ledger's entries, built from the stored links (see services/ledger/ledger-entries.ts). */
  ledgerEntries?: (userId: string) => Promise<import('./services/ledger/ledger-entries.js').LedgerEntry[]>;
  referral: ReferralService;
  accountEmail: AccountEmailService;
  appBaseUrl: string;
  /** Which pluggable adapters are live vs stub (health/observability). */
  adapterModes?: Record<string, 'live' | 'stub'>;
  /** [P22-3] non-secret email setup (provider/From/Reply-To/link origin) for the ops-gated /health. */
  emailConfig?: { provider: string; from: string; replyTo: string; appOrigin: string };
  /** Last-run records for the scheduled brain, surfaced in /health (SWEEP-NEVER-RUNS). */
  jobRuns?: JobRunStore;
  /** Per-task-class prompt-cache metrics, surfaced in /health (CACHE-1). */
  modelMetrics?: ModelMetricsRegistry;
  /** Rolling per-turn recall cost, surfaced in /health (RECALL-METRICS). */
  recallMetrics?: RecallMetrics;
  /** Rolling per-rep import cost, surfaced in /health (COST-IMPORT-METRIC). */
  importCost?: ImportCostMetrics;
  /** Extraction health — starved-output count, surfaced in /health (EXTRACT-STOPREASON). */
  extractionHealth?: { snapshot(): { starvedOutputs: number } };
  /** Extraction-log volume — total / last24h / empty-output / corrections / by-version, surfaced in
   *  /health so an empty log can never masquerade as a working one (EXTRACTION-METRICS). Counts only,
   *  no content ([NO-TRAINING-RETENTION]). Cached. */
  trainingLog?: { snapshot(): { total: number; last24h: number; emptyOutput: number; corrections: number; byPromptVersion: Record<string, number>; computedAtMs: number | null } };
  /** Per-account spend cap config, surfaced in /health (SPEND-CAP). */
  spend?: { snapshot(): { alertAedPerThousandMessages: number; jobAlertAed: number } };
  /** Recent ops alerts (e.g. spend warnings), surfaced in /health for the operator (SPEND-CAP). */
  opsAlerts?: { listRecent(limit: number): Promise<Array<{ kind: string; userId: string; detail: Record<string, unknown>; createdAt: number }>> };
  /** Ops-only cap-override endpoints (CAP-OVERRIDE). Absent → /ops/* is not served. */
  opsRoute?: OpsRouteDeps;
  /** [P45] The admin console API (/admin/…): its own login, 2FA and sessions; never a rep session. */
  adminRoute?: Omit<AdminRouteDeps, 'cookieSecure'>;
  /** [P45-2] the console's cost report (falls back to the ops one). */
  adminCosts?: Pick<CostReportService, 'report'>;
  /** [P65-1] the rep's processing status (GET /processing) and whether their app is open (P65-5). */
  processing?: { status: Pick<ProcessingStatusService, 'status'>; presence?: AppPresence; now?: () => number };
  /** [P63-9] Resend's webhook signing secret. Not wired in this push (key-first): absent, the webhook refuses every call. */
  resendWebhookSecret?: string;
  /** [P67] Send a chat export to Tovira's WhatsApp number. Absent = switched off (every route 404s). */
  whatsapp?: import('./http/whatsapp-routes.js').WhatsAppRouteDeps['whatsapp'];
  /** [P100] Connect WhatsApp (Meta's official route); absent = every path a 404. */
  waConnect?: import('./http/wa-connect-routes.js').WaConnectRouteDeps['waConnect'];
  /** [P63-7] cookieless site visits (owner plane): POST /visit, and Admin → Funnel's visits. */
  visits?: VisitService;
  visitLimiter?: RateLimiter;
  /** [P71-T] cookieless landing-game counts (owner plane): POST /game-event, and Admin → Funnel's game funnel. */
  games?: GameEvents;
  /** [P63-6] Admin → Funnel: the funnel's rows (owner plane). */
  adminFunnel?: { source: FunnelSource; now?: () => number };
  /** [P72-2] Admin → Give free access: looks an account up by email (and back, for the list). */
  adminFreeAccessUsers?: Pick<UserRepository, 'findByEmail' | 'findById'>;
  /** [P45-3] hot leads (owner plane) for the console's Leads tab. */
  hotLeads?: HotLeadsStore;
  /** [P45-3] where Invite to beta writes the pending request. */
  accessRequestsForLeads?: Pick<AccessRequestRepository, 'create'>;
  /** [P58] the founder's invite email to a hot lead, its prefilled form, and its auto-approval */
  leadInvites?: LeadInviteService;
  /** [P60] short emails to ADMIN_EMAILS when someone joins and starts */
  adminEvents?: AdminEvents;
  cookieSecure?: boolean;
  /** Optional brute-force throttle for /auth/login (defaults to none in tests). */
  loginLimiter?: RateLimiter;
  /** [BETA-7] Public self-registration flag. Default off (prod); /auth/signup 404s when false. */
  signupEnabled?: boolean;
  /** [P46-3] whether the app shows referral UI and copy (public, on /version). */
  referralsEnabled?: boolean;
  /** [BETA-3] Public beta access-request intake. Absent → /access-request is not served. */
  accessRequest?: AccessRequestService;
  /** [BETA-8] Self-serve expired-invite resend (public /auth/invite/resend). Absent → not served. */
  accessApproval?: Pick<AccessApprovalService, 'resendInvite'>;
  /** [BETA-3] Per-IP throttle for the access-request form. Counts EVERY request (a submit endpoint has
   *  no failed-vs-succeeded to key on), unlike loginLimiter which counts only failures. */
  accessRequestLimiter?: RateLimiter;
  /** [P63-3] the invite prefill's own per-IP limit */
  accessRequestPrefillLimiter?: RateLimiter;
  /** [BETA-3] Best-effort owner notification of a new request. The access_requests row is written FIRST
   *  and never depends on this; a throw here is logged and swallowed. */
  accessRequestNotify?: (record: AccessRequestRecord) => Promise<void>;
}

/**
 * The Phase 0 API: health, auth (signup/login/logout), and a protected /me.
 * Everything cloud-swappable is injected (pool, auth) — the server just routes.
 */
export function createApiServer(deps: ApiDeps): Server {
  const cookieSecure = deps.cookieSecure ?? false;
  const receiptSources = deps.receiptSources ?? new ReceiptSourceService({ notes: deps.notes, restriction: deps.restriction });
  // [P40-2] Read surfaces see the restricted views (the restricted person's messages, who-fields and the facts read
  // from them withheld); writes go through the same object to the one real store. The export keeps everything.
  const readNotes = restrictingNotes(deps.notes, deps.restriction);
  const readFacts = restrictingFacts(deps.facts, deps.restriction, deps.notes, deps.clients);
  const readMeetings = restrictingMeetings(deps.meetings, deps.restriction, deps.notes, deps.clients);

  return createServer((req, res) => {
    void dispatch(req, res).catch((err: unknown) => {
      // Never leak internals (no stack/message in the body); never leave a hanging
      // socket. MALFORMED-ID sweep: a malformed path id reaches Postgres as an
      // invalid uuid (SQLSTATE 22P02) and would otherwise surface as a 500. Map it
      // to a generic 400 for EVERY id-taking route at once — no route can forget.
      console.error(`[api] unhandled: ${err instanceof Error ? err.message : String(err)}`);
      const code = (err as { code?: unknown })?.code;
      if (!res.headersSent) {
        if (code === '22P02') sendJson(res, 400, { error: 'bad_request', message: 'Invalid identifier.' });
        else sendJson(res, 500, { error: 'internal_error' });
      }
    });

    async function dispatch(
      request: typeof req,
      response: typeof res,
    ): Promise<void> {
      // Behind CloudFront the PWA calls the API under /api/* (a single cache
      // behavior forwards that prefix to the ALB). Strip it so routing is
      // identical whether the request came in prefixed or same-origin/local.
      // The ALB/ECS health check hits /health directly and is unaffected.
      if (request.url) {
        const stripped = request.url.replace(/^\/api(?=\/|\?|$)/, '');
        request.url = stripped === '' ? '/' : stripped;
      }
      const url = (request.url ?? '/').split('?')[0];

      // /version: what is actually deployed — the prompt version + build sha — so
      // "what is staging running" is a curl, not an investigation (FAB-INVESTIGATE).
      // Unauthenticated, no DB: a build identity read, safe to expose.
      if (request.method === 'GET' && url === '/version') {
        sendJson(response, 200, {
          promptVersion: PROMPT_VERSION,
          build: process.env.BUILD_SHA ?? process.env.GIT_SHA ?? 'unknown',
          env: process.env.DEPLOY_ENV ?? process.env.NODE_ENV ?? 'unknown',
          // [INV-12] Public, no secret: lets the login page hide the sign-up link when self-serve
          // signup is off (invite-only beta). Drives the UI from the same flag the API enforces.
          signupEnabled: deps.signupEnabled ?? false,
          referralsEnabled: deps.referralsEnabled ?? false, // [P46-3]
        });
        return;
      }

      if (request.method === 'GET' && (url === '/health' || url === '/healthz')) {
        try {
          await deps.pool.query('SELECT 1'); // liveness — all the load balancer needs
          // [HEALTH-LEAK] The rich body — adapters, jobs (with raw error strings), cost metrics,
          // trainingLog volume, and spend alerts that NAME REPS + their spend — is identifying and/or
          // internal, so it is gated by the ops token (same credential as /ops/*), never public. An
          // unauthenticated caller gets liveness only. The DB reads for the rich body are also skipped
          // when unauthenticated, so a public ping costs a single SELECT 1.
          const authed = opsTokenOk(
            typeof request.headers['x-ops-token'] === 'string' ? (request.headers['x-ops-token'] as string) : undefined,
            deps.opsRoute?.opsToken,
          );
          // [OPS-VISIBILITY] public boolean — is the ops surface actually enabled? Unset OPS_TOKEN in
          // prod means every /ops/* is 403 and this rich body is gated; surface that on the first curl.
          const opsConfigured = Boolean(deps.opsRoute?.opsToken);
          if (!authed) {
            sendJson(response, 200, publicHealthView({ status: 'ok', opsConfigured }));
            return;
          }
          const jobs = deps.jobRuns ? await deps.jobRuns.list().catch(() => undefined) : undefined;
          const spendAlerts = deps.opsAlerts ? await deps.opsAlerts.listRecent(20).catch(() => undefined) : undefined;
          sendJson(response, 200, {
            status: 'ok',
            opsConfigured,
            ...(deps.adapterModes ? { adapters: deps.adapterModes } : {}),
            ...(deps.emailConfig ? { email: deps.emailConfig } : {}),
            ...(jobs ? { jobs: summarizeJobs(jobs, Date.now()) } : {}),
            ...(deps.modelMetrics ? { cache: deps.modelMetrics.snapshot() } : {}),
            ...(deps.recallMetrics ? { recall: deps.recallMetrics.snapshot() } : {}),
            ...(deps.importCost ? { imports: deps.importCost.snapshot() } : {}),
            ...(deps.extractionHealth ? { extraction: deps.extractionHealth.snapshot() } : {}),
            ...(deps.trainingLog ? { trainingLog: deps.trainingLog.snapshot() } : {}),
            ...(deps.spend ? { spend: { ...deps.spend.snapshot(), ...(spendAlerts ? { alerts: spendAlerts } : {}) } } : {}),
            // [PAY-04] Each plan's Stripe price interval — a wrong one (yearly SKU billing monthly) shows
            // up here without needing to open a checkout. Best-effort; a lookup failure just omits it.
            pricing: await deps.billing.verifyPlanPrices().catch(() => undefined),
          });
        } catch {
          sendJson(response, 503, { status: 'degraded', reason: 'database unavailable' }); // liveness only
        }
        return;
      }

      // [P45] The admin console (its own cookie + store), before any rep routing.
      if (deps.adminRoute) {
        const costs = deps.adminCosts ?? deps.opsRoute?.costReport;
        const extra = [
          // [P63-7] a signed-in admin's own visits today don't count (never handles the request)
          ...(deps.visits ? [async (req: IncomingMessage) => { await deps.visits!.markAdmin({ ip: clientIp(req), ua: String(req.headers['user-agent'] ?? '') }).catch(() => undefined); return false; }] : []),
          ...(deps.adminRoute.extra ?? []),
          ...(deps.opsRoute?.accessApproval ? [adminAccessRoute(deps.opsRoute.accessApproval, deps.whatsapp ? (u) => deps.whatsapp!.service.verifiedOf(u) : undefined)] : []),
          ...(costs ? [adminCostsRoute(costs)] : []),
          ...(deps.hotLeads && deps.accessRequestsForLeads ? [adminLeadsRoute({ store: deps.hotLeads, invites: deps.leadInvites, deliveryConnected: !!deps.resendWebhookSecret })] : []),
          ...(deps.adminFunnel ? [adminFunnelRoute({ ...deps.adminFunnel, visits: deps.visits, games: deps.games })] : []),
          ...(deps.adminFreeAccessUsers ? [adminFreeAccessRoute({ billing: deps.billing, users: deps.adminFreeAccessUsers })] : []),
        ];
        if (await handleAdminRoute(request, response, { ...deps.adminRoute, extra, cookieSecure })) return;
      }

      // [SPEND-CAP · CAP-OVERRIDE] Ops-only, token-gated (not a rep session), before auth routing.
      if (deps.opsRoute && (await handleOpsRoute(request, response, deps.opsRoute))) return;

      if (await handleAuthRoute(request, response, deps.auth, {
        cookieSecure,
        appBaseUrl: deps.appBaseUrl,
        onSignup: async (userId, email, via) => {
          await deps.billing.onSignup(userId, email, Date.now());
          // Best-effort welcome — never on the signup critical path (an email
          // must not slow signup or make its wall-clock timing depend on the
          // mailer). Idempotent, so a missed one can be re-sent. Carries the
          // email-confirmation link (EMAIL-VERIFY); a failed token mint just
          // sends the welcome without it.
          void (async () => {
            const [ent, token] = await Promise.all([
              deps.billing.entitlement(userId, Date.now()),
              // [P61-4] an invited person is verified already: no confirm link
              via === 'invite' ? Promise.resolve(undefined) : deps.auth.createEmailVerification(userId).catch(() => undefined),
            ]);
            const verifyUrl = token ? `${deps.appBaseUrl}/verify-email?token=${encodeURIComponent(token)}` : undefined;
            await deps.accountEmail.sendWelcome(userId, email, ent.trialEndsAt, verifyUrl, { timezone: await deps.auth.timezoneFor(userId), now: Date.now() }); // [P61-2]
          })().catch(() => undefined);
        },
        onReferral: (code, userId, email) => deps.referral.apply(code, userId, email), // returns whether credited (REFERRAL-ENTRY)
        sendResetEmail: (to, resetUrl) => deps.accountEmail.sendPasswordReset(to, resetUrl),
        sendVerifyEmail: (to, verifyUrl) => deps.accountEmail.sendVerification(to, verifyUrl),
        loginLimiter: deps.loginLimiter,
        signupEnabled: deps.signupEnabled ?? false,
        accessApproval: deps.accessApproval, // [BETA-8] self-serve expired-invite resend
      })) return;

      // [P63-9] Resend's delivery webhooks (public, signature-verified; refused while the secret isn't wired).
      if (await handleWaConnectRoute(request, response, { auth: deps.auth, waConnect: deps.waConnect, ...(deps.whatsapp?.enabled ? { alsoAccept: (b: unknown) => deps.whatsapp!.service.accept(b) } : {}) })) return; // [P100] before /whatsapp/link's handler: its paths are its own
      if (await handleWhatsAppRoute(request, response, { auth: deps.auth, whatsapp: deps.whatsapp, ...(deps.waConnect?.enabled ? { alsoAccept: (b: unknown) => deps.waConnect!.service.accept(b) } : {}) })) return; // [P67]
      if (deps.hotLeads && (await handleResendWebhook(request, response, { secret: deps.resendWebhookSecret, leads: deps.hotLeads }))) return;

      // [P63-7] Public, cookieless page-view beacon (no session).
      if (deps.visits && (await handleVisitRoute(request, response, { visits: deps.visits, limiter: deps.visitLimiter }))) return;
      // [P71-T] Public, cookieless landing-game beacon (no session).
      if (deps.games && (await handleGameEventRoute(request, response, { games: deps.games, limiter: deps.visitLimiter }))) return;

      // [BETA-3] Public beta access-request intake (no session). Served only when wired.
      if (
        deps.accessRequest &&
        (await handleAccessRequestRoute(request, response, {
          service: deps.accessRequest,
          limiter: deps.accessRequestLimiter,
          prefillLimiter: deps.accessRequestPrefillLimiter, // [P63-3]
          notify: deps.accessRequestNotify,
          // [P58-5] the founder's invite link: prefill, locked email, auto-approval (the Access tab's own approval)
          leadInvites: deps.leadInvites,
          autoApprove: deps.opsRoute?.accessApproval ? async (id) => { await deps.opsRoute!.accessApproval!.approve(id, { createdBy: 'lead invite link' }); } : undefined,
          audit: deps.adminRoute ? (e) => deps.adminRoute!.store.audit(e) : undefined,
          joined: deps.adminEvents ? (r) => deps.adminEvents!.joinedViaInvite(r) : undefined, // [P60]
          submitted: deps.visits ? (w) => deps.visits!.submitted(w) : undefined, // [P63-7]
        }))
      )
        return;
      // [BILLING-DUNNING · D3/D5 · guards 1/2] The failed-payment chokepoint. Runs after the public
      // routes (auth/ops/health/access-request) and before every feature route. For an authenticated rep:
      //   payment_failed → the AI (model) paths are refused (402 ai_paused); everything else passes.
      //   suspended/ended → everything is refused (403) EXCEPT the payment page, data export and auth.
      // Export, sign-in/out and /billing/* stay open in every state (D5). Single source of truth:
      // billingGateDecision. Unauthenticated requests fall through to the routes' own 401 handling.
      {
        const path = (request.url ?? '/').split('?')[0]!;
        const method = request.method ?? 'GET';
        const identity = await deps.auth.authenticate(extractToken(request));
        if (identity) {
          const ent = await deps.billing.entitlement(identity.userId, Date.now());
          const decision = billingGateDecision(ent.billingState, method, path);
          if (decision !== 'allow') {
            const { status, body } = blockedBody(decision, ent.billingState, ent.hostedInvoiceUrl);
            sendJson(response, status, body);
            return;
          }
        }
      }

      // Notes routes are matched before the generic client routes so
      // /clients/:id/notes/* isn't misread as /clients/:id.
      if (
        await handleNoteRoute(request, response, {
          auth: deps.auth,
          clients: deps.clients,
          notes: deps.notes,
          storage: deps.storage,
          transcription: deps.transcription,
          extraction: deps.extraction,
          followUp: deps.followUp,
          dailyLimits: deps.dailyLimits,
          notifications: deps.notifications,
          ledger: deps.ledger,
          billing: deps.billing,
          noteMove: deps.noteMove,
          aliases: deps.aliases,
          repNames: deps.repNames,
          importAck: deps.importAck,
          ...(deps.allowanceStatus ? { messagesLeft: async (u: string) => { const st = await deps.allowanceStatus!.status(u); return { left: st.messagesLeft, allowance: st.messagesAllowance, resetAtMs: st.resetAtMs, trial: st.trial, timeZone: await deps.auth.timezoneFor(u).catch(() => undefined) }; } } : {}), // [P83]
          ...(deps.accessAnswers ? { answersRequired: (u: string) => deps.accessAnswers!.required(u) } : {}),
          restriction: deps.restriction,
          longChatLimit: deps.longChatLimit,
        })
      )
        return;
      // [P101 · owner, Prompt 96] an email thread or a call transcript, pasted or uploaded
      if (await handleSourceRoute(request, response, {
        auth: deps.auth, clients: deps.clients, notes: deps.notes, importAck: deps.importAck, billing: deps.billing, storage: deps.storage,
        repEmail: async (u: string) => (await deps.auth.getPublicUser(u))?.email ?? null,
        ...(deps.allowanceStatus ? { messagesLeft: async (u: string) => ({ left: (await deps.allowanceStatus!.status(u)).messagesLeft }) } : {}),
        ...(deps.accessAnswers ? { answersRequired: (u: string) => deps.accessAnswers!.required(u) } : {}),
      })) return;
      if (
        await handleBulkImportRoute(request, response, {
          auth: deps.auth,
          bulkImport: deps.bulkImport,
          billing: deps.billing, // [P14-1] gate the confirmed import on entitlement
          importAck: deps.importAck,
          storage: deps.storage,
          notes: deps.notes,
          bulkUpsell: deps.bulkUpsell,
          ...(deps.accessAnswers ? { answersRequired: (u: string) => deps.accessAnswers!.required(u) } : {}), // [P46-6c.2]
        })
      )
        return;
      if (
        await handlePushRoute(request, response, {
          auth: deps.auth,
          subscriptions: deps.pushSubscriptions,
          sender: deps.pushSender,
          vapidPublicKey: deps.vapidPublicKey ?? '',
        })
      )
        return;
      if (await handleKeptSuggestionRoute(request, response, { auth: deps.auth, keptSuggestions: deps.keptSuggestions })) return;
      // [P35-3] receipts as WhatsApp-style chat — one batched request per list, the thread on tap.
      if (await handleReceiptRoute(request, response, { auth: deps.auth, receipts: receiptSources })) return;
      if (
        await handleFactsRoute(request, response, {
          auth: deps.auth,
          facts: readFacts, // [P40-2]
          clients: deps.clients, // [P34-2] To Confirm cards name their client
          corrections: deps.corrections,
          extractionLog: deps.extractionLog,
          glossary: deps.repGlossary,
          ledger: deps.ledger,
          meetings: readMeetings, // [P40-2]
          notes: readNotes, // [P88-2] the "Move it?" cards, restricted like every other read
        })
      )
        return;
      if (await handleBriefRoute(request, response, { auth: deps.auth, brief: deps.brief, billing: deps.billing, activation: deps.activation, meetings: deps.meetings, ledger: deps.ledger, dailyLimits: deps.dailyLimits })) return;
      if (await handleSamePersonRoute(request, response, { auth: deps.auth, samePerson: deps.samePerson })) return; // [P50-2]
      if (await handleInsightsRoute(request, response, { auth: deps.auth, notes: readNotes, clients: deps.clients, aliases: deps.aliases })) return; // [P40-2]
      if (
        await handleMeetingRoute(request, response, {
          auth: deps.auth,
          clients: deps.clients,
          meetings: readMeetings, // [P40-2]
          parser: deps.meetingParser,
          billing: deps.billing, // [P16-1] capture-friendly gate: model when entitled, deterministic when not
          corrections: deps.corrections,
          extractionLog: deps.extractionLog,
        })
      )
        return;
      if (
        await handleProactiveRoute(request, response, {
          auth: deps.auth,
          restriction: deps.restriction, // [P40-2]
          withheldSources: (uid) => withheldFactIds(uid, deps.restriction, { facts: deps.facts, meetings: deps.meetings }, deps.notes, deps.clients), // [P86]
          clients: deps.clients,
          notifications: deps.notifications,
          scan: deps.scan,
          scanConfig: deps.scanConfig,
          pushDispatch: deps.pushDispatch,
        })
      )
        return;
      if (await handleImageRoute(request, response, { auth: deps.auth, clients: deps.clients, images: deps.images, storage: deps.storage })) return;
      if (await handleHeroRoute(request, response, {
        auth: deps.auth, hero: deps.hero, priorities: deps.priorities, billing: deps.billing, clients: deps.clients,
        // [P47] a restriction opened after Today's list was computed applies when it is served
        withholdRestricted: restrictedTodayView(deps.restriction, deps.notes, deps.clients), // [P87-3] the digest counts with the same view
        ...(deps.clientOverview ? { careLines: (uid: string, ids: ReadonlyMap<string, string>) => deps.clientOverview!.careLines(uid, ids) } : {}), // [P69]
        ...(deps.quiet ? { quiet: deps.quiet } : {}), // [P105]
        quietDismiss: { get: (uid: string) => deps.auth.quietSummaryDismissedAt(uid), set: (uid: string, atMs: number) => deps.auth.dismissQuietSummary(uid, atMs) }, // [P106]
      })) return;
      if (await handleBookScanRoute(request, response, { auth: deps.auth, bookScan: deps.bookScan, billing: deps.billing })) return;
      if (deps.accessAnswers && (await handleAccessAnswersRoute(request, response, { auth: deps.auth, answers: deps.accessAnswers }))) return; // [P46-6c.2]
      if (await handleRecallRoute(request, response, { auth: deps.auth, billing: deps.billing, capture: deps.askCapture, ...(deps.allowanceStatus ? { messages: { left: async (u: string) => { const st = await deps.allowanceStatus!.status(u); return { left: st.messagesLeft, trial: st.trial }; }, take: (u: string, id: string, n: number) => deps.allowanceStatus!.chargeMessages(u, id, n) } } : {}), ...(deps.accessAnswers ? { answersRequired: (u: string) => deps.accessAnswers!.required(u) } : {}) })) return;
      // [P39-7] Find: fixed questions over stored data — no model call.
      if (deps.find && (await handleFindRoute(request, response, { auth: deps.auth, billing: deps.billing, find: deps.find }))) return;
      if (await handleCorpusRoute(request, response, { auth: deps.auth, corpus: deps.corpus })) return;
      if (await handleMondayRoute(request, response, { auth: deps.auth, monday: deps.monday, billing: deps.billing })) return;
      if (deps.processing && (await handleProcessingRoute(request, response, { auth: deps.auth, ...deps.processing }))) return; // [P65-1]
      if (await handleLedgerRoute(request, response, { auth: deps.auth, ledger: deps.ledger, clients: deps.clients, ...(deps.ledgerEntries ? { entries: deps.ledgerEntries } : {}), ...(deps.winBack ? { winBack: deps.winBack } : {}) })) return;
      if (await handleShareCardRoute(request, response, { auth: deps.auth, bookScan: deps.bookScan })) return;
      if (await handleBillingRoute(request, response, { auth: deps.auth, billing: deps.billing, appBaseUrl: deps.appBaseUrl })) return;
      if (await handleAllowanceRoute(request, response, { auth: deps.auth, allowanceStatus: deps.allowanceStatus, billing: deps.billing, aiPaused: deps.aiPaused })) return;
      if (await handleAccountRoute(request, response, { auth: deps.auth, account: deps.account })) return;
      if (await handleOnboardingRoute(request, response, { auth: deps.auth, clients: deps.clients, notes: deps.notes })) return;
      if (await handleTourRoute(request, response, { auth: deps.auth, tour: deps.tour })) return;
      if (await handleClientOverviewRoute(request, response, { auth: deps.auth, overview: deps.clientOverview })) return;
      if (await handleClientRoute(request, response, deps.auth, deps.clients, deps.clientPointers, deps.restriction, deps.onOutcomeChanged, deps.aliases, (u, c, from, to) => reattributeRenamedClient(deps.notes, u, c, from, to).then(() => undefined), deps.notes)) return;
      if (await handleInventoryRoute(request, response, { auth: deps.auth, inventory: deps.inventory, clients: deps.clients, billing: deps.billing, matching: deps.matching })) return;

      if (request.method === 'GET' && url === '/') {
        sendJson(response, 200, { name: 'tovira-api', status: 'ok' });
        return;
      }

      sendJson(response, 404, { error: 'not_found' });
    }
  });
}
