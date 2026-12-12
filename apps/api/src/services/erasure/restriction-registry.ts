/**
 * [P88-2 · owner, 26 Nov] The restriction registry: every place Tovira stores text or facts, and for each one built from
 * a third party's messages, how an open erasure restriction hides it. "A new feature then cannot ship without declaring
 * how a restriction hides it": restriction-registry.guard.test.ts fails when
 *  - a table exists that is not listed here, or a listed table's text columns (text, varchar, json, jsonb, vector, and
 *    arrays of them) differ from the schema: a new column is a new place to hold their words, so it is declared again;
 *  - a store outside Postgres (object storage, memory, the device, outbound messages) is added without an entry: every
 *    adapter folder and every service that keeps text in memory must be named in OTHER_STORES;
 *  - a `withheld` entry names a function that does not exist, or a proof test that does not exist or does not name it.
 * In CI (migrations-pg) the same check runs against the columns of a migrated real Postgres.
 *
 * Kinds:
 *  - withheld:    built from their messages and shown somewhere; `how` says what hides it, `via` names the code,
 *                 `proof` names the tests that show it hidden (each names this store).
 *  - never-shown: built from their messages (or naming them by design) but read by no rep-facing surface.
 *  - not-derived: holds nothing read from a third party's messages.
 */
export type StoreEntry =
  | { kind: 'withheld'; holds: string; how: string; via: string[]; proof: string[] }
  | { kind: 'never-shown'; why: string }
  | { kind: 'not-derived'; why: string };

export type TableEntry = { text: string[] } & StoreEntry;

export const TABLES: Record<string, TableEntry> = {
  access_requests: { text: ["company_name", "confirmation_text_version", "conversation_ownership", "conversation_ownership_other", "employer_permission_text", "expected_volume", "full_name", "industry", "industry_other", "ownership", "phone", "referral_code", "reviewed_note", "role_title", "source", "source_ip", "status", "trade_licence_number", "user_agent", "whatsapp_e164", "work_email"], kind: 'not-derived', why: "what an applicant typed on the request form" },
  admin_audit: { text: ["action", "admin_email", "detail", "target"], kind: 'not-derived', why: "operator actions; the admin console never reads rep data (admin-isolation.guard.test.ts)" },
  admin_invites: { text: ["token_hash"], kind: 'not-derived', why: "operator invites" },
  admin_recovery_codes: { text: ["code_hash"], kind: 'not-derived', why: "hashed codes" },
  admin_sessions: { text: ["token_hash"], kind: 'not-derived', why: "operator sessions" },
  admin_users: { text: ["email", "password_hash", "totp_pending_enc", "totp_secret_enc"], kind: 'not-derived', why: "operators" },
  ai_global_month: { text: ["ym"], kind: 'not-derived', why: "spend totals" },
  ai_message_charge: { text: ["period_key"], kind: 'not-derived', why: "message charges" },
  ai_pause: { text: [], kind: 'not-derived', why: "a pause flag" },
  ai_reservation: { text: ["period_key", "status"], kind: 'not-derived', why: "spend reservations" },
  ai_usage_month: { text: ["period_key"], kind: 'not-derived', why: "spend totals" },
  client_aliases: { text: ["alias", "kind"], kind: 'withheld', holds: "names a client was called in a chat (learned aliases)", how: "the export drops an alias naming them; a client who is them is withheld everywhere by name", via: ["services/account/account-service.ts#AccountService"], proof: ["http/erasure-export.test.ts"] },
  client_deal_values: { text: [], kind: 'not-derived', why: "deal values the rep entered" },
  client_name_history: { text: ["new_name", "old_name"], kind: 'not-derived', why: "old and new client names the rep set (the export drops one naming them)" },
  client_outcome_history: { text: ["new_outcome", "prev_outcome", "source"], kind: 'not-derived', why: "lead status changes" },
  client_pointers: { text: ["pointers", "retrospective_disclosure"], kind: 'withheld', holds: "pointers read from the chat, with receipts", how: "withoutRestrictedPointers: wording names them or any receipt is theirs (brief, pointer card, export)", via: ["services/erasure/surface-filter.ts#withoutRestrictedPointers"], proof: ["test-support/erasure-fixture.ts", "http/erasure-unnamed-sources.test.ts"] },
  clients: { text: ["company", "email", "industry", "lead_status", "name", "outcome", "outcome_source", "phone", "title"], kind: 'not-derived', why: "the client record the rep entered; a client who is the restricted person is withheld by name on every surface" },
  corrections: { text: ["correction_kind", "entity_type", "field", "prompt_version", "verdict"], kind: 'not-derived', why: "metadata and verdicts only since 0077 (before_value and after_value were dropped)" },
  daily_limits: { text: ["day", "kind"], kind: 'not-derived', why: "daily limit counts (follow-up drafts, brief opens)" },
  daily_priorities: { text: ["actions"], kind: 'withheld', holds: "the cached Today list (text and receipts), written by the nightly precompute", how: "restrictedTodayView re-filters the cached list on every read (Today, the daily digest count)", via: ["services/hero/today-restriction.ts#restrictedTodayView"], proof: ["http/erasure-unnamed-sources.test.ts"] },
  email_log: { text: ["event_key"], kind: 'not-derived', why: "which emails were sent (event keys)" },
  email_verifications: { text: ["token_hash"], kind: 'not-derived', why: "hashed tokens" },
  erasure_audit: { text: ["categories", "requester_names"], kind: 'never-shown', why: "that an erasure ran, by category and requester name; never on a rep surface" },
  erasure_receipts: { text: ["categories"], kind: 'never-shown', why: "categories of a completed erasure, no user id; never on a rep surface" },
  erasure_requests: { text: ["requester_names", "status"], kind: 'never-shown', why: "the requester names: the restriction itself. Shown only on the erasure screens that run it" },
  explee_sync_state: { text: ["banner", "last_status"], kind: 'not-derived', why: "sync status" },
  extraction_counters: { text: ["period_key"], kind: 'not-derived', why: "counts" },
  extraction_logs: { text: ["model", "prompt_version", "rejected_by_reason", "status"], kind: 'not-derived', why: "metadata only since 0078 (model, version, counts); input and raw_output were dropped" },
  game_events: { text: ["bucket", "event", "industry", "place", "route"], kind: 'not-derived', why: "landing game events" },
  going_quiet_alerts: { text: ["reached_via"], kind: 'withheld', holds: "that a going-quiet alert reached the rep, and whether they wrote back (read from their reply)", how: "WinBackService reads the restricted notes view", via: ["services/ledger/win-back.ts#WinBackService"], proof: ["test-support/erasure-fixture.ts"] },
  hot_lead_tombstones: { text: ["person_id"], kind: 'not-derived', why: "ids of removed leads" },
  hot_leads: { text: ["campaign_name", "company_domain", "company_name", "country", "email", "invite_delivery", "invite_token_hash", "job_title", "linkedin_url", "name", "notes", "person_id", "phone", "status", "why_hot"], kind: 'not-derived', why: "Explee lead data about prospects, not chat content" },
  images: { text: ["content_type", "storage_key"], kind: 'not-derived', why: "photo metadata (photos removed in P36)" },
  import_acknowledgements: { text: [], kind: 'not-derived', why: "that the rep confirmed an import" },
  inventory_items: { text: ["description", "disabled_reason", "embedding", "status", "title"], kind: 'not-derived', why: "the rep's own listings and their embedding" },
  inventory_match_badge_views: { text: [], kind: 'not-derived', why: "when the rep last saw the badge" },
  inventory_matches: { text: ["confidence", "status"], kind: 'withheld', holds: "a match exists because of their requirement (ids and confidence, no text)", how: "surfaced only through the requirement, read with restrictingRequirements.findByIdForUser (null when theirs)", via: ["services/erasure/surface-filter.ts#restrictingRequirements"], proof: ["test-support/erasure-fixture.ts"] },
  inventory_shares: { text: ["outcome", "outcome_set_by"], kind: 'not-derived', why: "which listing was shared with which client, and the outcome" },
  invites: { text: ["created_by", "token_hash"], kind: 'not-derived', why: "hashed invite tokens" },
  invoice_tax: { text: ["country", "invoice_id", "trn"], kind: 'not-derived', why: "tax ids" },
  key_dates: { text: ["capture_at", "date_raw", "description", "source_span", "type"], kind: 'withheld', holds: "a key date and its quote", how: "restrictingFacts, as promises", via: ["services/erasure/surface-filter.ts#restrictingFacts"], proof: ["test-support/erasure-fixture.ts"] },
  ledger_events: { text: ["dedupe_key", "source_id", "type"], kind: 'withheld', holds: "a Ledger entry built on their requirement or promise (ids only; the text is read at display time)", how: "ledgerEntries reads the restricted requirement and fact views", via: ["services/ledger/ledger-entries.ts#ledgerEntries"], proof: ["test-support/erasure-fixture.ts"] },
  meetings: { text: ["capture_at", "date_status", "datetime_raw", "source_span", "title"], kind: 'withheld', holds: "a meeting, its wording and quote", how: "restrictingMeetings, as promises", via: ["services/erasure/surface-filter.ts#restrictingMeetings"], proof: ["test-support/erasure-fixture.ts"] },
  model_call_events: { text: ["conversation_id", "model", "period_key", "spend_class", "user_id"], kind: 'not-derived', why: "model call metadata" },
  note_move_audit: { text: ["counts", "kind"], kind: 'not-derived', why: "counts of what a move carried" },
  notes: { text: ["audio_key", "embedding", "extracted", "messages", "move_suggestion", "raw_text", "source", "status"], kind: 'withheld', holds: "their messages and raw text, and the model output read from them: summary, concerns, next steps, copies of every fact with its quote, the \"Move it?\" card, the embedding", how: "every rep-facing read goes through restrictingNotes, which applies restrictNote: their messages and lines go, the model output read from them goes (named or not), and a card naming them goes. The export applies restrictNote too. The embedding is read only by the old Ask search, which nothing serves", via: ["services/erasure/surface-filter.ts#restrictingNotes", "services/erasure/restrict-note.ts#restrictNote"], proof: ["test-support/erasure-fixture.ts", "http/erasure-derived-stores.test.ts", "services/erasure/restrict-derived.test.ts"] },
  notifications: { text: ["body", "dedupe_key", "title", "type"], kind: 'withheld', holds: "alert title and body, written when the alert fired", how: "the notifications route withholds an alert whose source fact is withheld (withheldFactIds via its dedupe key) or whose text names them; push and the Monday alert are built from restricted views", via: ["services/erasure/surface-filter.ts#withheldFactIds", "services/erasure/surface-filter.ts#alertSourceId"], proof: ["test-support/erasure-fixture.ts", "http/erasure-unnamed-sources.test.ts"] },
  ops_alerts: { text: ["dedupe_key", "detail", "kind", "user_id"], kind: 'not-derived', why: "spend and failure alerts: kinds, ids and numbers" },
  page_views: { text: ["device", "page", "referrer_domain", "utm_campaign", "utm_source", "visitor_hash"], kind: 'not-derived', why: "cookieless visits" },
  password_resets: { text: ["token_hash"], kind: 'not-derived', why: "hashed tokens" },
  person_link_questions: { text: ["person_key", "person_name", "quote", "quote_at", "status"], kind: 'withheld', holds: "a name in the chat and the message it came from", how: "SamePersonService.list: the name, the client, or the quote (factWithholder)", via: ["services/clients/same-person.ts#SamePersonService"], proof: ["test-support/erasure-fixture.ts"] },
  promise_kept_suggestions: { text: ["delivery_at", "delivery_body", "promise_at", "promise_key", "promise_owner", "promise_span", "promise_text", "status"], kind: 'withheld', holds: "the promise quote and the delivery message, both verbatim", how: "KeptSuggestionService.listOpen: the promise through restrictingFacts, and [P88-2] the delivery and promise quotes through factWithholder", via: ["services/promises/kept-suggestion-service.ts#KeptSuggestionService", "services/erasure/surface-filter.ts#factWithholder"], proof: ["test-support/erasure-fixture.ts", "http/erasure-derived-stores.test.ts"] },
  promises: { text: ["capture_at", "confidence", "date_status", "due_raw", "owner", "source_span", "text"], kind: 'withheld', holds: "a promise and its quote", how: "restrictingFacts drops one read from them (quote is theirs, names them, or the client is them)", via: ["services/erasure/surface-filter.ts#restrictingFacts", "services/erasure/surface-filter.ts#factWithholder"], proof: ["test-support/erasure-fixture.ts"] },
  push_budget: { text: [], kind: 'not-derived', why: "push counts" },
  push_subscriptions: { text: ["auth", "endpoint", "p256dh"], kind: 'not-derived', why: "push endpoints" },
  recall_daily: { text: ["day", "user_id"], kind: 'not-derived', why: "Ask counts per day" },
  recall_messages: { text: ["content", "role"], kind: 'withheld', holds: "old Ask questions and answers (Find replaced Ask in P39; nothing writes them now)", how: "read only by the export: while a window is open every stored answer is withheld (no receipts to tell), and a question naming them", via: ["services/account/account-service.ts#AccountService"], proof: ["http/erasure-derived-stores.test.ts"] },
  recall_sessions: { text: [], kind: 'not-derived', why: "Ask session ids and times (the messages are recall_messages)" },
  referrals: { text: ["referred_email"], kind: 'not-derived', why: "referred email" },
  rep_glossary: { text: ["right_term", "wrong_term"], kind: 'withheld', holds: "transcription fixes the rep made (their own words, may name a person)", how: "the export and the extraction prompt drop an entry naming them (restrictsText)", via: ["services/account/account-service.ts#AccountService", "services/extraction/extraction-service.ts#ExtractionService"], proof: ["http/erasure-export.test.ts"] },
  rep_names: { text: ["whatsapp_name"], kind: 'not-derived', why: "the rep's own WhatsApp name" },
  requirements: { text: ["confidence", "embedding", "requirement_raw", "status", "text"], kind: 'withheld', holds: "a requirement, its quote and embedding", how: "restrictingRequirements, on list, batched and single reads (so a match or a Ledger entry built on one cannot quote it); the embedding is never shown", via: ["services/erasure/surface-filter.ts#restrictingRequirements"], proof: ["test-support/erasure-fixture.ts"] },
  revenue_events: { text: ["currency", "kind", "period_key", "stripe_id", "user_id"], kind: 'not-derived', why: "payments" },
  scheduled_job_runs: { text: ["job_name", "last_error"], kind: 'not-derived', why: "job name, time and last error" },
  schema_migrations: { text: ["name"], kind: 'not-derived', why: "applied migration names (created by the runner, not a migration)" },
  sensitive_flag_restores: { text: ["category", "span"], kind: 'never-shown', why: "a global count of restored sensitive flags by detector category and matched span, with no user, note or client column; nothing in the app reads or writes it now" },
  sessions: { text: ["token"], kind: 'not-derived', why: "session tokens" },
  spend_ledger: { text: ["cost_class", "period_key", "user_id"], kind: 'not-derived', why: "spend rows" },
  spend_overrides: { text: ["period_key", "raised_by", "reason", "user_id"], kind: 'not-derived', why: "a raised cap and why (operator)" },
  subscriptions: { text: ["billing_company", "billing_name", "billing_state", "free_access_by", "hosted_invoice_url", "open_invoice_id", "pending_plan_interval", "plan_interval", "plan_schedule_id", "status", "stripe_customer_id", "stripe_subscription_id"], kind: 'not-derived', why: "billing" },
  tour_funnel: { text: ["event"], kind: 'not-derived', why: "tour steps" },
  transcription_events: { text: ["model", "period_key", "user_id"], kind: 'not-derived', why: "transcription metadata" },
  trial_grants: { text: ["email"], kind: 'not-derived', why: "an inbox that had a trial" },
  users: { text: ["email", "password_hash", "referral_code", "terms_accepted_ip", "terms_version_accepted", "timezone", "ui_prefs"], kind: 'not-derived', why: "the rep's account" },
  visit_days: { text: [], kind: 'not-derived', why: "visit counts" },
  visit_excluded: { text: ["visitor_hash"], kind: 'not-derived', why: "excluded visitors" },
  visit_salts: { text: ["salt"], kind: 'not-derived', why: "daily salts" },
  wa_blocked_numbers: { text: ["fingerprint"], kind: 'not-derived', why: "a keyed fingerprint of the number of a person whose erasure is complete, so their later WhatsApp messages are dropped on arrival; it cannot be turned back into the number and holds no name" },
  wa_connect_windows: { text: ["token_hash"], kind: 'not-derived', why: "a hashed one-time token for the WhatsApp sign-up page" },
  wa_connections: { text: ["disconnected_by", "display_number", "history_counts", "history_state", "phone_number_id", "status", "token_enc", "waba_id"], kind: 'not-derived', why: "the rep's own connected WhatsApp number, Meta's ids, the encrypted token and message counts per followed contact; no message content" },
  wa_contacts: { text: ["contact_key", "name", "phone", "wa_user_id"], kind: 'withheld', holds: "the rep's WhatsApp address book (names and numbers, no messages), shown in the Connect WhatsApp picker", how: "the picker drops a contact whose name is restricted; once the erasure is complete the row is deleted and the number stays shut", via: ["services/wa-connect/connect-service.ts#WaConnectService"], proof: ["http/wa-connect.test.ts"] },
  wa_feed_messages: { text: ["contact_key", "body", "kind", "media_id", "message_id", "origin", "state"], kind: 'never-shown', why: "a followed chat's messages waiting to be read into a note (the text is cleared once read); no rep surface reads the text here, only counts; the note it becomes is read through restrictingNotes like any import" },
  wa_unsaved_numbers: { text: ["phone"], kind: 'withheld', holds: "numbers that wrote to the rep, are not saved contacts and are not followed (the number only), shown under Not followed yet in the Connect WhatsApp picker", how: "a number whose fingerprint is shut is not listed, and it cannot be followed under a restricted or erased name", via: ["services/wa-connect/connect-service.ts#WaConnectService"], proof: ["http/wa-connect.test.ts"] },
  webhook_events: { text: ["id"], kind: 'not-derived', why: "Stripe event ids" },
  whatsapp_inbound: { text: ["message_id"], kind: 'not-derived', why: "a WhatsApp message id, for dedupe; the chat goes to notes" },
  whatsapp_link_codes: { text: ["code_hash", "phone_e164"], kind: 'not-derived', why: "a hashed link code" },
  whatsapp_link_confirms: { text: ["phone_e164", "wa_user_id"], kind: 'not-derived', why: "a phone awaiting confirmation" },
  whatsapp_links: { text: ["phone_e164", "wa_user_id"], kind: 'not-derived', why: "the rep's linked phone" },
};

/**
 * Stores outside Postgres. `adapters` are the adapter folders each one covers (every folder under src/adapters must be
 * named here or by a table: see ADAPTER_TABLES); `memory` names a service file that keeps text in process memory.
 */
export const OTHER_STORES: Record<string, StoreEntry & { adapters?: string[]; memory?: string[] }> = {
  'object storage: voice recordings': { kind: 'not-derived', why: 'the rep\'s own voice, recorded in the app (a voice note is the rep\'s words; its transcript is notes.raw_text). Deleted 30 days after transcription', adapters: ['storage', 'transcription'] },
  'object storage: bulk import staging': { kind: 'never-shown', why: 'chat files uploaded for a bulk import, read only by the import, which writes notes (read through restrictingNotes). The status route shows file names and counts only', memory: ['services/import/bulk-batch-store.ts'] },
  'object storage: photos': { kind: 'not-derived', why: 'photos the rep took (removed in P36; the route returns an empty list)' },
  'memory: voice drafts': { kind: 'not-derived', why: 'a transcript of the rep\'s own voice, kept 30 minutes before the rep saves it', memory: ['services/transcription/draft-transcripts.ts'] },
  'memory: counters and in-flight work': { kind: 'not-derived', why: 'model call numbers per spend class, rate-limit windows, when a rep was last seen, bulk batches, WhatsApp imports and Connect WhatsApp deliveries in flight (ids and promises, no text)', memory: ['services/metrics/model-metrics.ts', 'services/metrics/model-budget.ts', 'services/security/rate-limiter.ts', 'services/processing/presence.ts', 'services/import/bulk-batch-notifier.ts', 'services/whatsapp/whatsapp-service.ts', 'services/wa-connect/connect-service.ts'] },
  'push payloads': { kind: 'withheld', holds: 'the text of a push, sent once', how: 'built at send time from the restricted views (the scan) and the restricted Monday Statement; nothing is stored but the notification row', via: ['services/erasure/surface-filter.ts#surfacingRepos'], proof: ['http/erasure-unnamed-sources.test.ts'], adapters: ['push'] },
  'emails': { kind: 'not-derived', why: 'account, trial, invite and admin-event emails: names, dates and counts, never chat content', adapters: ['email'] },
  'WhatsApp replies': { kind: 'not-derived', why: 'fixed replies about an import (linked, received, too long); the chat itself goes to notes', adapters: ['whatsapp'] },
  'model calls': { kind: 'withheld', holds: 'their words sent to a model (extraction, Find, drafts)', how: 'every model path reads the restricted views, so their messages are never sent while a window is open', via: ['services/erasure/surface-filter.ts#restrictingNotes'], proof: ['test-support/erasure-fixture.ts'], adapters: ['model', 'embedding', 'extraction'] },
  'the phone': { kind: 'not-derived', why: 'the service worker caches only the marketing pages and the app shell, never an API response; the device keeps UI preferences, a dismissed-card list and, until it is uploaded, a recording or a shared chat file' },
  'the admin console': { kind: 'not-derived', why: 'reads only admin data; never a rep\'s clients, notes, facts or receipts (admin-isolation.guard.test.ts)', adapters: ['admin', 'leads'] },
};

/** Each adapter folder, and the tables (or other stores) it reads and writes. */
export const ADAPTER_TABLES: Record<string, string[]> = {
  access: ['access_requests', 'invites'], analytics: ['game_events'], auth: ['users', 'sessions', 'password_resets', 'email_verifications'],
  billing: ['subscriptions', 'invoice_tax', 'revenue_events', 'webhook_events', 'trial_grants'], clients: ['clients', 'client_aliases', 'client_name_history', 'client_outcome_history', 'person_link_questions', 'rep_names'],
  corrections: ['corrections'], erasure: ['erasure_requests', 'erasure_audit', 'erasure_receipts'], facts: ['promises', 'key_dates'],
  funnel: ['tour_funnel'], glossary: ['rep_glossary'], images: ['images'], import: ['client_pointers', 'import_acknowledgements'],
  inventory: ['inventory_items', 'inventory_matches', 'inventory_shares', 'inventory_match_badge_views'], ledger: ['ledger_events', 'client_deal_values', 'going_quiet_alerts'],
  logs: ['extraction_logs'], meetings: ['meetings'], notes: ['notes', 'note_move_audit'], notifications: ['notifications'], priorities: ['daily_priorities'],
  promises: ['promise_kept_suggestions'], recall: ['recall_sessions', 'recall_messages', 'recall_daily'], referral: ['referrals'], requirements: ['requirements'],
  scheduler: ['scheduled_job_runs'], spend: ['spend_ledger', 'spend_overrides', 'ai_global_month', 'ai_usage_month', 'ai_message_charge', 'daily_limits', 'ai_reservation', 'ai_pause', 'model_call_events', 'ops_alerts', 'extraction_counters'],
  tour: ['tour_funnel'], visits: ['page_views', 'visit_days', 'visit_excluded', 'visit_salts'],
};
