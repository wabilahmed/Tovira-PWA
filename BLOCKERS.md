# BLOCKERS

## Resolved

- **[P10 item 1] "Undo a move" cannot use `/notes/:id/undo` — that endpoint DELETES the note.**
  **Resolved (owner, P11): Undo-a-move = reverse move; /notes/:id/undo is import-undo only.**
  `/notes/:id/undo` is *import-undo*: `NoteMoveTx.undo` deletes the note and everything derived from it.
  So the Undo-move toast performs a **reverse move** (`POST /notes/:id/move {toClientId: <original
  client>}`), which restores the note, its facts, pointers, meetings and both clients' last-contact
  atomically. `/notes/:id/undo` stays reserved for undoing a whole *import*.

- **[TASK 2] Erasure window had no reject/withdraw state** — the lifecycle was only
  `pending | retention_asserted | completed`, so a restriction could end only by completion (erasure).
  **Decision (owner):** build `rejected` + `withdrawn` now (statuses + service methods + ops routes +
  a migration extending the `erasure_requests.status` CHECK constraint); restriction lifts on either.
- **[TASK 3] No in-app cancellation control vs Terms 6.5** — app had no cancel button / portal link /
  cancel route; Terms 6.5 says "cancel at any time from your account… access continues until the end of
  the period you have paid for." VAT is inclusive (decomposed, never added on top) and off by default.
  **Decision (owner):** build a **"Manage subscription"** button opening a **Stripe Customer Portal**
  session (cancel at period end, update payment method, invoice history); reuse the portal for the
  dunning "update your payment" link only if it can pay the open invoice with 3DS, else keep the hosted
  invoice page. Disclosure: prices include VAT, renews same date & time, cancel anytime from Billing,
  access continues to end of the paid period. Dashboard Customer Portal settings to be listed in the report.

## Resolved

- **Load-induced test-suite timing flakes** — `password.test.ts` `[LOGIN-TIMING]`,
  `share-referral.test.ts`, and `inventory-share.test.ts` intermittently failed the verify-on-stop full
  run under CPU contention (inflated wall-clock measurements; a starved scrypt signup returning a
  non-JSON body). **Fixed** by a sequential timing pool: those three files are excluded from the
  parallel `vitest.config.ts` and run alone, `fileParallelism: false`, in `vitest.timing.config.ts`,
  which `npm test` runs immediately after the main suite (so they still gate — locally and in CI, which
  invokes `npm test`). No assertion or timeout was changed; the timing tests' teeth were re-proven by
  mutation. See the `TIMING-POOL` commit.

## [P14-3] Ambiguous numeric dates: day-first vs month-first is a product decision (not resolved)
The deterministic date resolver (`resolve-date.ts`) resolves relative phrases against the message date
and resolves explicit numeric dates ONLY when the day/month order is forced (one component > 12, e.g.
`22/08/2026`). A fully-ambiguous numeric date where both components are ≤ 12 — `12/04/2026` is 12 Apr OR
4 Dec — stays **null**, exactly as the certified extraction prompt does (it refuses to guess a locale
because a WhatsApp export carries no reliable locale and the note origin is unknown).

The 14-Oct retest expected `12/04/2026 at 3pm` on a day-first (Android, UAE) device to resolve to 12 Apr.
Doing that requires a **day-first policy** for ambiguous numerics, which **contradicts the locked prompt
rule**. Per CLAUDE.md ("never invent a product decision; a wrong fact is worse than a missing one"), this
is left to the owner:
  - Option A (keep): ambiguous numeric → null + keep the raw phrase (current; safest, zero wrong dates).
  - Option B: adopt a documented day-first policy for the deterministic resolver (NOT the model), keyed
    off the rep's region/timezone (we store IANA tz per rep). Resolve `12/04/2026` → 12 Apr for a
    day-first rep, mark `resolution:'explicit'`. Risk: a month-first (US) rep's export mis-resolves.
Recommendation: Option B gated on a stored, explicit rep locale (not inferred), else Option A.

## [P30] RESOLVED (owner, 2026-11-15, P70-4): Option B. Canonical and hreflang are absolute: https://tovira.io/ on the landing page, https://tovira.io/privacy and https://tovira.io/terms on the legal pages; [SITE-5] now pins the absolute URL
_Original entry, kept for the record:_ Landing canonical: relative "/" (pinned by [SITE-5]) vs absolute https://tovira.io/
`apps/web/index.html` has `<link rel="canonical" href="/">`, and `apps/web/src/marketing/a11y.test.ts`
([SITE-5]) pins exactly `'/'`. After the move to tovira.io, staging.tovira.io keeps serving the same page
(old invite links), and a relative canonical makes each host canonical to itself — so search engines may
index both. An absolute `https://tovira.io/` would consolidate them on tovira.io. Changing it means
changing the [SITE-5] test, which the rules forbid without an owner decision — so it is left as `/`.
The share tags (og:url, og:image, twitter:image) were made absolute (not pinned by any test).
  - Option A (keep): relative canonical; accept staging may be indexed until it is retired.
  - Option B: absolute `https://tovira.io/`, update [SITE-5] to pin that instead.
Recommendation: B (staging is a legacy alias now; tovira.io is the one public host).

## [P70-3] Next certification batch: "who really decides" is unreliable inside longer chats (logged, not fixed)
Owner, 2026-11-15: log for the next certification batch, don't fix now. The landing claim check (real model,
Sonnet 5, shipped prompt) caught "the CFO makes the call" (MD signs, CFO decides) as follows:
  - alone, one message (the B2B tab): 5/5.
  - inside an 8-message B2B chat, three versions: 2/5 (support worry said "she" right after it, so the two
    merged), 4/5 (reordered, with "the office is chaos this week"), 0/5 (same, with "noted").
It is only ever stored as a concern; there is no decision-maker field, so in a longer chat it is dropped.
The landing page no longer claims it inside a chat (game chat 4 now uses "Wants a named account manager";
"How it works" drops "who really decides"); the B2B tab and marquee keep "The CFO really decides" (5/5 alone).
  - To do in the next cert batch: add an eval fixture for it in apps/api/src/eval/eval-set.ts (CERT_SURFACE),
    next to the guessed-details / vague-date fixture ('unresolved-vague-date'): the 8-message chat above,
    expecting the decider captured. That changes the certified surface, so it needs the full certification run.

## [P71] Next certification batch: a bare budget is dropped (logged, not fixed)
Owner, 2026-11-17: log for the next certification batch, don't fix now. Budgets are one of the most useful things a
rep can know, so a bare budget should be stored. The landing claim check (real model, Sonnet 5, shipped prompt):
  - "budget is around 800 a month", inside a 6-message insurance chat: 0/5. Nothing about the budget was stored in
    any run (only the scuba-diving fact and its next step).
  - Cause: prompt rule 8 stores a requirement only when it is something the client wants found, so a budget not tied
    to a product is dropped. Tied to one, it is kept ("my husband signs off on anything over 3M": 5/5).
The landing game now ties both budgets to what the client wants ("I'm looking for a policy around 800 a month",
"I'm looking for something around 20k").
  - To do in the next cert batch: add an eval fixture with a bare budget in apps/api/src/eval/eval-set.ts
    (CERT_SURFACE), next to the decision-maker fixture above and the guessed-details / vague-date fixture
    ('unresolved-vague-date'): the insurance chat above with "budget is around 800 a month", expecting the budget
    stored. Rule 8 (prompt.ts, also CERT_SURFACE) would change with it, so it needs the full certification run.
  - Same pattern seen later in the same check (evidence for that fixture, nothing else to do): a plain company fact
    ("we're 40 people now, maybe 60 next year": 0/5) and a condition ("if it saves us one hire, it pays for itself":
    0/5) were never stored; stated as a need or a worry they were 5/5. A fact about "she" with no one named
    ("she only wears gold, never silver": 0/5) was never stored either; "my wife only wears gold, never silver" was 5/5.

## [P73] Next API batch: game score buckets as percentages (logged, not changed)
Owner, 2026-11-17: log for the next API batch, don't change it now. The landing game's score bucket (Admin → Funnel,
the game_done / game_cta / game_signup events) is fixed to a 12-detail game: '0-3', '4-6', '7-9', '10-11', '12'
(apps/web/src/marketing/game-track.ts bucketOf, apps/api/src/services/visits/game-events.ts bucketOf, and the CHECK in
migration 0116_game_events.sql). Since P73 an industry has 10 or 11 details, so a perfect score lands in '10-11' and '12'
can't be reached.
  - To do: change the buckets to percentages of that industry's total: '0-25%', '26-50%', '51-75%', '76-99%', '100%', so
    they work whatever the totals are. The page sends the bucket from score and total; the API accepts the new five;
    a new migration replaces the CHECK (keep the old values readable, or map them, for the rows already stored); the
    Funnel card's bucket labels follow. Tests first, as usual.

## [P83-6] RESOLVED (owner, 22 Nov): "end of month" keeps resolving to the last day of the month. No certification. The v1 answer key's M07 now expects 2026-05-31; nothing was re-scored.
Owner, 21 Nov: "end of month must stay null (vague phrase; key M07)". The resolver does NOT leave it null today:
resolve-date.ts tryRelative has resolved "end of month" / "end of the month" (also after "by") to the last day of the
message's month since P16/P18, and the certified prompt (rule 2) lists "end of month" as a relative phrase to resolve.
So M07 ("if the bank approves by end of month we'll sign", sent 27 May) stores 2026-05-31 today. The same batch said
not to change anything that already resolves, so P83-6 left it as it is.
  - To decide: should "end of month" go to null + "date to confirm" (one line in tryRelative, plus a test from M07)?
    The answer key's M07 note says null; the prompt's rule 2 says resolve. Both touch what the gate scores
    (resolve-date.ts is in the gate's import graph), so a change runs the gate.

## [P84-3] Next batch: Arabic and Hindi observance words on the precise list (logged, not built)
Owner, 22 Nov: the English observance words (Umrah, Hajj, fasting, Ramadan as an observance) are on the precise list
since P83-7. The Arabic and Hindi forms were left out because a plain word match cuts far too much. To add later, with
the same rule as English (an observance is withheld; a time anchor, a trip and a trade are kept):
  - Arabic: عمرة / العمرة, حج / الحج / حاج, صيام / صائم / صايم, رمضان only as an observance ("أنا صايم"), اعتكاف.
  - Hindi / Hinglish: उमरा, हज, रोज़ा / रोजा / roza / roze (rakha hai), उपवास / व्रत / vrat / upvas, "fast rakha hai".
  - False-match tests to write first (each must stay unchanged, nothing cut):
    - "بعد رمضان نوقع العقد" (after Ramadan we sign: a time anchor)
    - "رجعنا من العمرة امس" (back from Umrah: a trip)
    - "عندنا باقات عمرة للعائلات" (Umrah packages: the trade) and "مكتب حج وعمرة" (a Hajj and Umrah office)
    - "الحاج محمد" (Hajji as an honorific for a person's name)
    - "حجز" / "حجزت الشقة" (booking: shares the letters ح ج)
    - "रोज़ाना डिलीवरी" / "roz delivery" (daily: shares the stem of roza)
    - "हज़ार" / "hazaar" (thousand: shares the letters of हज)
    - "vrat ke baad milte hain" (a time anchor, kept) vs "aaj mera vrat hai" (an observance, cut)
  - Positive tests: "أنا صايم اليوم", "رايحين عمرة في فبراير فبنكون مسافرين", "मेरा रोज़ा है", "hum Umrah pe ja rahe hain".
  - Only removal, never a word added or changed (P69-14). screening/precise-screen.ts is in the gate's import graph,
    so the batch runs the gate.

## [P85] Before January 2027: move the API runtime from Node 20 to Node 22 (logged, plan only, not done)

**Why.** Every API boot (the service and the backfill task alike, seen in /tovira/prod/api on 23 Nov) logs: "NodeVersionSupportWarning: The AWS SDK for JavaScript (v3) versions published after the first week of January 2027 will require node >=22. You are running node v20.20.2." (Node 20 itself reached end of life in April 2026.) Upgrade before January 2027 so the SDK keeps shipping fixes to us.

**Where Node 20 is pinned today.**
- `docker/api.prod.Dockerfile` (both stages: `node:20-bookworm-slim`), `docker/api.Dockerfile`, `docker/web.Dockerfile`.
- GitHub Actions `node-version: 20`: ci.yml (5), deploy.yml (3), extraction-gate.yml (1).
- `package.json` engines `"node": ">=20"` (raise to `>=22`).
- To check in the infra folder (human-gated): any Lambda runtime such as `nodejs20.x` (the stub EventBridge Lambda).

**Plan (one batch, owner approves the push).**
1. Local: switch to Node 22, `npm ci`, then the full verify (typecheck, lint, unit, integration, Playwright). Watch the native and Node-sensitive pieces: pg, scrypt hashing, `fetch`/undici behaviour, `node:test` helpers, timers in the suite.
2. Bump the three Dockerfiles to `node:22-bookworm-slim` and all workflow `node-version` pins in the same commit, plus engines.
3. Build the arm64 prod image in CI as usual (a real rebuild, not a retag). Boot checks: migrations run, `/api/health` 200, `/api/version` shows the build, the scheduled brain's `jobs[]` present, one backfill task run shows no Node 20 warning.
4. Any Lambda on `nodejs20.x`: change through provision.yml (plan, show the owner, apply on their yes).
5. Rollback: redeploy the previous commit through Deploy (the Node 20 image is still in ECR).

**Not now.** Owner, 22 Nov: plan only.

## [P87-3] Erasure: alerts and pointers built from a restricted person's words without naming them (fixed 25 Nov)

- What leaked, while an erasure window was open: a notification written before the window that quoted the person without naming them (fixed in P86); a stored pointer read from their own message whose wording did not name them, in the pre-meeting brief, the client's pointer card and (from 27 Oct) the data export; and the daily digest's count included a cached Today item the restriction withholds (a number, no words). Since the restriction shipped on 5 Oct 2026 (31ddbde).
- Nobody was exposed in prod, as far as the database can show. The gap shows something only while an erasure request is open. Prod check on 26 Nov (`erasure-exposure-check`, read-only): 0 erasure requests stored (all statuses), 0 completed erasures on record (receipts outlive account deletion), 0 erasure audit rows. Prod has 2 accounts: the one account the 18 Nov clean-up kept (created 1 Nov) and the owner's, created 19 Nov. Limit: a request is deleted with its account, so a request opened and then withdrawn, on one of the 13 accounts deleted on 18 Nov, would leave no trace. The API logs keep 30 days and cannot rule it out. Tests: http/erasure-unnamed-sources.test.ts, services/erasure/withheld-alerts.test.ts.

## [P88-2 → next gated deploy] Restriction registry and the unnamed-words fix, held (26 Nov)

**CLOSED 30 Nov by [P96]:** shipped with the gated push of Prompt 91 (the branch's commit carried onto main; the registry now lists `game_events.route` and `place`, and the seven new `subscriptions` columns).

Committed as 526a934 on the local branch `p88-2-restriction-registry`, not pushed: it changes `services/erasure/restrict-note.ts`, `services/erasure/surface-filter.ts` and `services/promises/kept-suggestion-service.ts`, which are in the extraction gate's import graph, so pushing it runs the gate (about AED 5 to 13). Full suite and Playwright green on the branch.
- Live in prod until it ships, each only while an erasure request is open (prod has none, 26 Nov): a note's own model output read from the restricted person's messages (summary, concerns, next steps, and the note's copies of each promise, key date, requirement, meeting and pointer, which quote their message word for word) on the client page, the brief, the notes list, Today's "cares" line and the export; the "Move it?" card naming them; a kept-promise suggestion whose delivery message is theirs when the promise is someone else's; old Ask answers quoting them in the export.
- Also on the branch: the restriction registry (`services/erasure/restriction-registry.ts`) and its guard, the P47 fixture carrying the unnamed class, and a CI step comparing the registry with a migrated real Postgres.
- To ship: merge the branch into main and push with the next change that runs the gate anyway, or on its own with the owner's yes.

## [P86 → next gated deploy] Two N+1 loops held back because they sit in the extraction gate's import graph

**CLOSED 30 Nov by [P96]:** both loops read once with `listForClients`, the in-memory note and requirement repositories have `listByClients`, the note port has it, and both HELD entries are off the guard's `ALLOWED` list.

Ship both with the next change that runs the gate anyway (each spends a gate run on its own, about AED 5 to 13). Both are on the `ALLOWED` list in `db/n-plus-one.guard.test.ts`, marked HELD; remove them there when fixed.
- `services/extraction/extraction-service.ts` `detectAndStoreMisfile`: reads each candidate client's notes one client at a time after every extraction. Fix: `listForClients` (services/notes/list-for-clients.ts).
- `services/recall/structured-recall.ts` `forUser`: reads notes and requirements per client. Fix: `listForClients` for both.
- With them: give `InMemoryNoteRepository` and `InMemoryRequirementRepository` (also in the graph) a `listByClients`, and add it to the note port, like the Postgres repositories have.

## [P86] Indexes nothing uses (report only, nothing dropped)

No app query filters or sorts on these on the seeded audit database; each still costs a write. Re-check after 30 days of real usage with `SELECT relname, indexrelname, idx_scan FROM pg_stat_user_indexes WHERE idx_scan = 0 ORDER BY relname;` (run on prod by the owner), and drop only what is still at zero, in a no-transaction migration (`DROP INDEX CONCURRENTLY IF EXISTS`; the runner would need to allow it).
- `access_requests_work_email_idx`
- `extraction_logs_created_at_idx`
- `model_call_events_period` and `model_call_events_user_period`: the table is an audit log; the AED gate and the failsafe total a rep's spend from `ai_usage_month` and `spend_ledger`, and every read of the log is by time range, by conversation, or the whole table (the admin cost report)
- `revenue_events_user_period`
- `transcription_events_user_period`
- `hot_leads_became_hot`: the list sorts `became_hot_at DESC NULLS LAST`, which this index (`DESC`, nulls first) cannot serve; `hot_leads_status_hot_idx` (P86) does

## [P89-routing] Owner: apply the CloudFront routing for the game pages (27 Nov)
**CLOSED 7 Dec by [P98]:** the owner applied it on 30 Nov (provision run 46435918461); the seven live pages return their own files, checked in a browser. The temporary script's game part and its test are removed.
The seven game pages are static files at `game/index.html` and `game/<industry>/index.html`. Their canonical tags and the sitemap use the clean addresses (`https://tovira.io/game/property`).
- **The change:** the CloudFront function's MARKETING list in `infra/terraform/functions/frontend-viewer-request.js` gains the seven paths. It is tested in `apps/api/src/infra-cloudfront-function.test.ts`, and nothing else in terraform changes.
- **Until it is applied:** a clean `/game…` address reaches the app shell, and a temporary script in `apps/web/app.html` sends it on to the page's file (`/game/property/index.html`). The page works, but the address bar shows the file path.
- **Once it is applied:** after the live `/game` returns the game page itself, remove that script and its test in `game-pages.test.ts`.

## [P89-annual] Annual price removed from the landing until annual checkout works (27 Nov)
- **CLOSED 28 Nov by [P92]:** the yearly price is verified in production (USD 690.00 every year), the annual plan is on in the app and back on the landing.
- **What was checked:** in Stripe test mode, the only AED 2,990 price is a *monthly* recurring price, and no yearly price exists. This is the P14 problem: STRIPE_ANNUAL_PRICE_ID pointed at a monthly price. So annual checkout could not be proven end to end.
- **What changed:** the landing shows AED 299 a month only. The copy guard (`copy-guard.test.ts`) fails if an annual price comes back before this is fixed.
- **The fix (owner):**
  1. Create a yearly AED 2,990 price in Stripe.
  2. Set STRIPE_ANNUAL_PRICE_ID in the secret store.
  3. Prove annual checkout in test mode.
  4. Then restore the line "a month · or AED 2,990 a year" and lift the guard.
- **Not changed:** the in-app billing screen still offers the annual plan to signed-in reps.

## [P89-game] The game's chats keep examples the copy rule now avoids (logged, not changed)
- **The owner's rule (27 Nov):** no public example may show a bare budget or a decision-maker named only by role, until the next certification covers them.
- **The conflict:** the game's content is frozen by Prompt 86 ("Game rules, content, scoring ... stay exactly as they are"). Its chats include "Husband signs off over 3M" and a budget line.
- **Why it was kept:** those details passed the P71/P73 claim checks on the real model as written (27/27 and 30/30).
- **How the guard is scoped:** it covers the landing and the game pages' own words, not the chats. The chats are still held to the places, names and currency rules.
- **Decide:** change those chats, or keep them as certified.

## [P89-copy] Copy outside the public pages that still says "send chats straight to Tovira" (logged, not changed)
- **Rule 9 (owner, 27 Nov):** no copy may tell visitors to send chats to the WhatsApp number while it is limited to the owner's account.
- **Fixed:** the request-access form's hint (a public page) now stops at "verify this number with one WhatsApp message."
- **Still in place, for signed-in reps:**
  - the WhatsApp banner and first step (shown only to the allowlist);
  - the invite email's INVITE_WHATSAPP_LINE (`apps/api/src/services/email/account-email-service.ts`), which every invitee gets.
- **Decide:** say whether the invite email should change too.

## [P89 → P88-2] When the restriction registry ships
- Migration 0121 adds `route`, `beat` and `place` (text and smallint) to game_events.
- The registry on `p88-2-restriction-registry` must add the text columns `route` and `place`, as not-derived from messages (cookieless counts), or its guard fails on rebase.

## [P90-4] Owner: run the concerns-format check in prod (28 Nov, Prompt 88)
- **Why:** the pre-meeting brief crashed in the browser on a note whose concerns are stored as `{ text }` objects (the repo demo seed's old shape).
- **Fixed regardless:** the brief now answers with plain text whatever the stored shape (`brief-service.ts`), and `aiText` never throws on a value that is not text.
- **Not known:** whether prod holds any such note. The extraction prompt asks for text, but the stored-output check only requires a list.
- **Run (read-only, counts only, no content):** `AWS_PROFILE=prospera scripts/ops/run-backfill.sh --script concerns-format-check`
- **If the count is above zero:** nothing more to fix for the brief. Say so, and I will check the other readers of concerns (What they care about already skips anything that is not text).

## [P90-3] The annual plan is hidden in the app until annual checkout is proven (28 Nov, Prompt 88)
- **CLOSED 28 Nov by [P92]:** the yearly price is verified in production (USD 690.00 every year), the annual plan is on in the app and back on the landing.
- **Owner:** "The trial Subscription screen: hide the annual price until annual checkout is proven end to end."
- **Done:** one switch, `ANNUAL_AVAILABLE` in `apps/web/src/billing/plans.ts`, is off. The trial Subscription screen and every Subscribe prompt (trial ended, messages used up, locked screens) offer the monthly plan only.
- **Wider than asked:** the same dead-end button sat on the Subscribe prompts, so they follow the same switch.
- **Left as it was:** the checkout disclosure sentence ("monthly plans each month, yearly plans each year"), which mirrors the Terms.
- **To bring it back:** create the yearly Stripe price ([P89-annual]), prove a test-mode checkout, then set the switch to true.

## [P91] Annual checkout proven in Stripe test mode; the switch stays off for the owner (28 Nov)
- **CLOSED 28 Nov by [P92]:** the yearly price is verified in production (USD 690.00 every year), the annual plan is on in the app and back on the landing.
- **Tests:** the annual tests moved to monthly in P90-3 are restored as they were. Each of the eight files turns the annual switch on for itself, so the annual path is tested whatever the app shows. All pass: the app's annual code was never the broken part.
- **What was broken:** Stripe, not the code. Test mode had no yearly price; the only AED 2,990 price bills every month. The API checks the price's interval before every checkout and refuses a mismatch (503 "Billing is being set up"), which is why annual never worked.
- **Fixed in test mode:** a yearly AED 2,990 price now exists on "Tovira Yearly Subscription": `price_1UgmSARouYBVUKS02C8dGyub`. The old monthly-interval AED 2,990 price is left as it was.
- **Proof (local API on Stripe test mode, stub model):** Subscription → "Subscribe annually: AED 2,990 / year" → Stripe showed "AED 2,990.00 per year, billed annually" → test card → back on "You're subscribed to the Yearly plan." All 12 webhooks answered 200. The account went active with the period 28 Nov 2026 to 28 Nov 2027, and Stripe shows the same yearly subscription. With the old price in the annual slot, the checkout is still refused. Screenshots: `~/Tovira-screens-2026-11-28/annual-checkout-proof/`. The test subscription was cancelled afterwards.
- **Not yet safe to switch on in prod:** prod's STRIPE_ANNUAL_PRICE_ID has not changed, and I cannot read it. Owner steps:
  1. Set STRIPE_ANNUAL_PRICE_ID in the prod secret to a yearly AED 2,990 price in the mode prod uses (the id above if prod is on test mode; a new yearly price if it is live), then redeploy.
  2. Check the ops health view: the annual plan check must read `ok: true` with interval `year`.
  3. Then set `ANNUAL_AVAILABLE` to true, and separately restore the landing line ([P89-annual]).

## [P99] No cost cap, notes count as messages, daily limits, the corrected Terms (owner, Prompt 92, 8 Dec)

Owner decisions (these replace earlier locked ones: the per-rep AED allowance gate and failsafe of USAGE-ALLOWANCE, P83 and P96; "notes and voice notes do not count" of P83):
- **No per-rep AI cost stop.** A rep is limited only by messages (plan plus packs). The gate never refuses for an account's cost; `account_limit`, `allowance_exhausted`, the `allowance` hold, `isExhausted`, `canSpend` (cost half) and the bulk start-gate are gone. Kept: the global pause switch, the per-job limits (3,000 messages a chat, output ceilings, upload sizes, retry bounds, extraction count ceilings).
- **Owner alerts, blocking nothing:** a rep's Claude cost passes AED 9 per 1,000 messages they are entitled to in the billing period (once per rep per period); one chat read costs more than AED 30. Email to ADMIN_EMAILS plus an ops alert (`cost_alert_rep`, `cost_alert_job`).
- **Every voice note and typed note counts as 1 message**, counted once when it is read. With none left it is saved and waits (not transcribed, not read, no attempt counted).
- **Daily limits:** 50 follow-up drafts and 200 brief opens a day per rep, the rep's own day (migration 0124 `daily_limits`).
- **Terms 2026-12-08** published from the owner's decisions; the lawyer has the changes (`~/Tovira-p96-2026-11-30/terms-changes-for-lawyer.md`). No one is made to re-accept.

Open, for the owner:
- **[P99-typed-limit] CLOSED 8 Dec (owner, Prompt 92 follow-up):** the typed note limit is 5,000 characters (server and both screens; a held note too). Over it nothing is stored and nothing is lost: the text stays in the box, the rep is told it looks like a whole chat, and the chat import opens with the text in it. Notes stored before are untouched. Was: the typed note limit that already existed is 100,000 characters (kept, as instructed). At 1 message a note, a rep can paste a whole chat as one "note" for 1 message. The owner's fallback figure was 5,000. Decide.
- **[P99-7.1]** Terms 7.1 was changed without being asked: the daily limit on briefs made "Capture, briefs, export and deletion always continue to work" untrue. Lawyer to confirm the wording.
- **[P99-notice]** Terms 15.5 promises 30 days' notice of material changes; no notice was sent to existing accounts and nothing in the code sends one. A draft email is in `~/Tovira-p96-2026-11-30/terms-notice-email-draft.md` (not sent). Count who it would reach: `scripts/ops/run-backfill.sh --script terms-acceptance-audit` (read-only, counts only). A proper notice needs: a one-time email per account (deduped in email_log), a send script with a dry run, a one-time in-app line with the link, and a decided start date for existing accounts. No gated file.
- **[P99-PF1]** The paid check's pointer fixture PF1-reacts-badly is not new: it failed in 9 of the last 20 gate runs back to 29 Oct (reported, never gating), including the run before P99. It is a flaky fixture, not a regression.
- **[P99-6.5-13.3] FIXED 8 Dec, pending lawyer confirmation:** 6.5 now ends "Payments are not refunded, except as set out in clause 13.3 or where the law requires a refund." Terms version 2026-12-09 (2026-12-08 was live for a few hours and stays archived, so the new wording took the next identifier; the page says 9 December). Was: 6.5 says payments are not refunded unless the law requires it; 13.3 (kept) refunds prepaid fees when we end the contract without cause. The two read against each other. Lawyer.
- **[P99-alert-scope]** The AED 9 alert counts Claude cost only (the spend ledger never held transcription or embeddings). The AED 30 job alert covers a chat read, not a single note.
- **[P99-leftovers]** Still in the code, unused by anything a rep can hit: the window's AED bookkeeping (`ai_usage_month.allowance_aed`, `spent_aed`, `display_exhausted`), the settings `SPEND_CAP_AED`, `SPEND_WARN_FRACTION`, `MONTHLY_AI_ALLOWANCE_AED`, the `/ops/spend-cap/override` route (it now sets the alert line), the `recall_daily` table, and the admin report's `cap` field names.
- **[P99-landing]** The landing page never said what counts as a message, so nothing was changed there. Suggested line under the picker: "A message is one message read from a chat, one voice note, or one note."
- **Found and fixed:** a chat waiting for messages had a retry counted on every background pass and was marked "couldn't read" after five (about 75 seconds). Anything waiting for messages is now left untouched.

## [P98] Landing: lighter headings, the cuts, and the home screen guide (owner, Prompt 93, 7 Dec)

### [P98-routing] Owner: apply the CloudFront routing for /install
**CLOSED 16 Dec:** the owner applied it. In a browser, https://tovira.io/install keeps that address (desktop and phone,
first and second visit). The temporary forward in `apps/web/app.html` is now unused and can go with the next web change.

`/install` is a static file at `install/index.html`. Its canonical tag, the sitemap and every link use the clean address.
- **The change:** the CloudFront function's MARKETING list in `infra/terraform/functions/frontend-viewer-request.js` gains `/install` (tested in `apps/api/src/infra-cloudfront-function.test.ts`). Nothing else in terraform changes. Run `gh workflow run provision.yml -f action=plan`, check it changes only the function, then `-f action=apply`.
- **Until it is applied:** the clean address reaches the app shell, and a temporary script in `apps/web/app.html` sends it on to `/install/index.html`. The page works, but the address bar shows the file path, and a search engine asking for `/install` gets the app shell.
- **Once it is applied:** remove that script and its two tests (`install.test.ts`, `game-pages.test.ts`).

### Decisions taken without asking
- **The hero's old maximum was 84px, not 80px.** It is now 96px, as asked. At 1440px wide it paints at 95px.
- **The game pages have no heading-sized h2.** Their only h2 is "Try another industry", a 12px label, and the brand guide keeps labels at 600. It is left at 600. The game pages' headline (h1) and closing statement were 600 and are now 500, so the public pages match. Say if the game pages should stay as they were.
- **Privacy and Terms are not touched** (their headings stay as they are).
- **"Different on purpose"** is three cards in one row on desktop and one column on phones (it was a 2x2 grid).
- **The privacy section's two lines** are plain ink text under the sentence; the card titles "You choose" and "Not used for training" went with the cards.
- **The footer link "Use as an app"** is in the shared footer, so the seven game pages and /install carry it too. Privacy and Terms have their own footer and do not.
- **The landing's steps are drawn when the third question is opened**, for the visitor's device, and their pictures are fetched only then. Without JavaScript the answer and the link to the guide still show.
- **/install visits are not counted.** The visit counter accepts a fixed list of pages on the server, and this prompt was public pages only.
- **The last picture of each device shows the Tovira icon where it lands**, as asked, so the tap on "Add" or "Install" in that step has no picture of its own.
- **Computer has three steps**, so its three pictures sit side by side.
- **Removed lines that were claim corrections of 27 Nov** ("Finds it in one tap", the voice note card, "Every day it tells you what needs your attention.", "It never logs in, never sends as you and never messages your clients.") went with their sections. The false wordings they replaced stay banned by the copy guard.

### Step wording, as checked on 7 Dec 2026
- **iPhone, changed.** The owner wrote "Tap the Share button." On iOS 26 Safari's default bar has no Share button: it shows Back, the address and three dots, and Share is in the menu the three dots open (seen in the iOS 26.3 simulator, where Safari's own tip says so; Apple's iPhone User Guide for iOS 26 says to tap the page menu button, then Share). Step 2 is now "Tap the three dots at the bottom right, then tap Share.", with one line under the steps: "On an older iPhone, the Share button is in the bar at the bottom of Safari." "Add to Home Screen" and "Add" are Apple's labels. The simulator could not be tapped from here, so the share list and the Add dialog were not seen on screen; Apple's guide also mentions an "Open as Web App" switch on the Add screen, which the steps do not name.
- **Android, one phrase added, not checked on a device.** The Android emulator on this machine never became usable (and its Chrome is version 134, from early 2025). Google's Chrome Help page "Use web apps" (Android, 2026 footer, no version) reads "tap More, and then Install and create shortcut, and then Install", and does not contain "Add to Home screen". Other documentation says the item reads "Install" or "Add to Home Screen" depending on the version. Step 3 keeps the owner's wording and adds the third name: 'Tap "Add to Home screen". On some phones it says "Install app" or "Install and create shortcut".' **Owner: open the menu on a real Android phone and say which name it shows; the step and its picture then take that one.**
- **Computer, unchanged.** Google's help page: "On some websites, at the top right of the address bar, select Install", then follow the instructions; the menu route is More, "Cast, save, and share", "Install page as app...". Microsoft's page says Edge "will prompt you" for a site that can be installed, with the menu route "Settings and more", "More tools", "Apps", "Install this site as an app". Not clicked through in a browser here (Chrome 158 is on this Mac; Edge is not installed).
- **The "Install Tovira" button** was exercised with a simulated browser offer only. Whether a given browser makes the offer on /install is the browser's decision.
- **The installed app** was checked from the build, not on a phone: the manifest names it "Tovira" (name and short name), display is standalone (full screen), it opens at /app; the icons are the black disc with the white stem and the level yellow bar, the Android maskable icon and the iPhone icon are full-bleed black (no white box), and every public page links the manifest and the iPhone icon. Nothing needed fixing (`apps/web/src/pwa/icons.test.ts`, `manifest.test.ts`).

### The notifications line
"On iPhone, notifications only work once Tovira is on your home screen." is kept. Production sends web push (`PUSH_SENDER=webpush` with its keys), Safari on iPhone allows web push only for a site added to the Home Screen, and the app's own notification setup already tells iPhone users to add Tovira first. The landing's rule "nothing promises an alert or a push" still holds for the landing and the game pages; /install is held to "the only mention of notifications is this one condition".

## [P96] Choose your messages: the rep picks a number, the price follows (owner, Prompt 91, 30 Nov)

- **Owner step before anyone can subscribe in production:** the four price ids are in the secret, but the running task does not read them until the task definition maps them. `infra/terraform/ecs.tf` now does (four lines). Run `gh workflow run provision.yml -f action=plan`, check the plan adds only those four secrets, then `-f action=apply`, then redeploy. Until then every checkout and plan change answers "Billing is being set up" (503) and the health view and boot log name each id as NOT SET. If a name in the secret differs from `STRIPE_MONTHLY_BASE_PRICE_ID`, `STRIPE_MONTHLY_UNIT_PRICE_ID`, `STRIPE_YEARLY_BASE_PRICE_ID`, `STRIPE_YEARLY_UNIT_PRICE_ID`, the new task will not start (the old one keeps serving).
- **Then:** read the health view. All four must be `ok`, `livemode: true`, `usageType: licensed`. A unit price created as metered or tiered is refused.
- **The old prices:** `STRIPE_PRICE_ID` and `STRIPE_ANNUAL_PRICE_ID` are no longer read. Archive them in Stripe once the health view is green; leave the two keys in the secret until the two old lines are taken out of `ecs.tf` (a mapped key that is missing stops a task from starting).
- **A subscription from before the change** (one old price, no chosen number) keeps 10,000 messages and its old price, cannot use Update plan, and is told to write to hello@tovira.io. Nothing moves it automatically.
- **Decisions taken while building (say if any is wrong):**
  - "Start now / Start next month" is two radio buttons, not one checkbox.
  - Yearly "Start next month" is charged at once for the months after this one; the messages rise at the next monthly refill.
  - Yearly to monthly is refused while a year is running; the rep cancels in Manage subscription and subscribes monthly when the year ends. There is no scheduled switch back.
  - While a switch to yearly is waiting, the number cannot be changed; the rep can keep the monthly plan instead ("Keep my plan as it is").
  - A card that needs the bank's approval (3DS) for a raise is treated as a failed payment: nothing changes, and the rep is pointed to Start next month.
  - "Payments are not refunded." is shown on the plan-change review, before the confirm. It is NOT on the first-subscription screen, because Terms 6.5 still gives a 7-day refund of the first payment (lawyer).
  - Every Subscribe prompt outside the Subscription screen is now one button, "Choose your plan", with "From $22 a month".
  - The meter reads "6,200 of 10,000 plan messages left this month", "1,500 extra messages (these carry over)", and a third line with the refill day.
- **The spending stop:** AED 6 per 1,000 messages entitled this month (plan plus packs); the ledger failsafe is the same line, times twelve for a yearly period. A rep CAN hit it while holding paid messages: see the report (notes, voice notes, Find and briefs cost AI money and use no messages).
- **Lawyer:** the clauses the model makes wrong and the draft wording are in `~/Tovira-p96-2026-11-30/terms-review.md`. Terms and Privacy are untouched.
- **Closed here:** [P88-2], the two [P86] loops, the dirham numbers in `config.ts` ([P92]), the unused font packages ([P93], [P94]), and Delete on a single promise ([P95]: it is alert now, with Remove on a meeting).

## [P95] Three kinds of bubble with a legend; alert widened; the yellow rule (owner, 30 Nov)
- **Bubbles (replaces P94's "plain grey for everything"):** the client's is grey on the left (white with a 1px line on a grey panel); the rep's own message, note or voice note is ink with white text on the right; the marked one is yellow, only a client's, only once opened or tapped. The tight corner is the bottom one on the sender's side (it was the top corner of the first bubble in a run).
- **Legend:** one above each group of bubbles: "Client", "You", and "Where this came from" only while a bubble in that group is marked. It is hidden from screen readers; each bubble keeps its own label.
- **A chat where the import never identified the rep** puts everyone on the left in grey, so the legend's "You" has no bubble there.
- **Grey panels that turn a client's bubble white:** `.tov-confirm-chit`, `.ui-card--warning`, the three banners, and anything with `.tov-on-grey`. A new grey panel that holds bubbles must join that list; the browser guard fails on a screen where one does not.
- **Alert now means "something is wrong or cannot be undone":** overdue, failed payments, error messages everywhere (sign-in too), "Delete my account" and its confirm (alert text and border on white), a used-up messages bar and its label, a negative margin in the admin cost report. Also alert, as errors: a failed import row, "couldn't analyse" on a note, a failed delivery or "Over AED" badge in admin.
- **Left ink, not on the list:** the Delete button on a single promise (it cannot be undone either). Say if it should be alert. **CLOSED 30 Nov by [P96]:** it is alert now.
- **The yellow rule** in `plan/brand.md` is now "look here": one or two marks per screen, behind ink text or as a small dot with an ink outline, never a button fill or page background. The guard counts marks (the legend's dot is not one) and fails on a third. No mark was added to any screen.
- **Still to do on the next gated push:** remove the unused font packages (see [P94]).

## [P100] Connect WhatsApp (Meta's official route), beside the export (owner, Prompt 94, 12 Dec)

Built behind a switch (WA_CONNECT_ENABLED) and an allowlist. **16 Dec (owner): ecs.tf turns it on for the owner's account
only**; it takes effect when the owner applies it and the API is redeployed. Receive only. Open items:

- **Nothing was tested against Meta.** There is no approved Meta app yet, so every Meta call runs against a fake in the
  tests. Meta's payload shapes are from the docs read on 12 Dec (the owner's meta-facts.md). First real check: the
  owner's own number (how-to-test.md).
- **The installed iPhone app and Meta's popup.** The sign-up runs on a page the API serves, opened with a one-time
  link, so it needs no session and opens in any browser. On an installed iPhone app the button uses the
  `x-safari-https://` address to open Safari, with "Copy the link" as the fallback. Not checked on a device.
- **Cost per 1,000 live messages is not measured.** A measurement needs AI spend that was not approved. A live read
  is one extraction call (plus the pointer call) per quiet conversation, so a trickle of very short conversations costs
  more per message than a 120-message import piece. Knobs: WA_CONNECT_QUIET_MINUTES (30), WA_CONNECT_MAX_WAIT_MINUTES
  (360). The owner alert at AED 9 per 1,000 entitled messages covers a rep on the feed.
- **CLOSED 12 Dec (Prompt 94 follow-up):** deleting what came through the connection also removes a client that exists
  only because of the connection (made by a pick, and with no note, promise, date, meeting, need or picture left on it).
  A client that existed before, or holds anything else, stays. Client pointers already written are not recomputed.
- **After a message is read into a note, a later edit or delete in WhatsApp does not change the note** (the same as an
  export taken before the edit). Before the read, both are honoured.
- **History voice notes and media are placeholders.** Meta sends history media as `media_placeholder`; the follow-up
  media webhooks (14 days) are not documented well enough to build on. Live customer voice notes are transcribed. A
  rep's own voice notes are not documented as echoed.
- **CLOSED 12 Dec (Prompt 94 follow-up):** a number that is not a saved contact and writes to the rep is listed under
  "Not followed yet" by its number alone (at most 200, cleared on disconnect; old history and the rep's own outgoing
  messages do not list a number). The rep adds it with a name, or hides it (Prompt 94 small fixes): a hidden number is
  kept, marked hidden, so it stays hidden when it writes again; disconnecting forgets it.
- **The contact list is stored** (names and numbers of every WhatsApp contact, no messages) while connected, for the
  picker. Deleted on "delete everything" and with the account; kept on "keep".
- **CLOSED 12 Dec (Prompt 94 follow-up):** the owner's rule is one or two yellow marks per screen on what matters most;
  the guard and plan/brand.md were updated, and delete controls use alert red.
- **Terms and Privacy are drafts only.** Before the switch is opened to anyone but the owner: the Privacy page's
  processor list and the notice it promises ([P67] switch-on rule), through the lawyer.
- **Disconnect on Meta's side.** Meta documents no call for a partner to end a coexistence connection. Tovira deletes
  its token and stops the webhooks; the rep is told to disconnect in the WhatsApp Business app as well.
- **[Prompt 94 follow-up, 12 Dec] Erased and restricted people.** While a request is open, the person's messages are
  dropped on arrival (not held) and they cannot be followed; the name match is the wide one the restriction uses, so a
  contact who shares one word of the name loses feed messages for the length of the review (an export brings them
  back). After the erasure the match is the exact name, the contact row is deleted and a keyed fingerprint of the
  number is kept. The number is known only if the person was in the rep's WhatsApp contact list: an erased person who
  was never a saved contact can still show as a bare number under "Not followed yet", and is refused only if the rep
  types the erased name.
- **[Prompt 94 follow-up] Joining a client by phone number** needs the same digits, a "00" prefix, or a local form with
  a leading 0 whose 7+ remaining digits end the WhatsApp number. Anything else is a new client (or the rep is asked,
  when the name is the same).
- **[Prompt 94 small fixes] Read on demand:** opening a client or a brief hands its waiting messages to the reader at
  once and shows "Reading N new messages"; the page and the brief refresh when the read is done.
- **[Prompt 94 small fixes] Two reminders** (push and email) when 12 and when 3 of Meta's 24 hours are left. Push has never been
  proven on a real phone ([P46]); the email is the one that can be relied on.

## [P94] Recolour follow-ups: one mark at a time, plain grey bubbles, one status colour (owner, 30 Nov)
- **The yellow "Your note" bubble on Today:** the colour was wrong, the label was right. A receipt drawn from its quote (before the stored note loads, or when it cannot be found) was drawn as the client's. A bubble under "Your note" or "Voice note" is now the rep's whatever side it was given, and one rule (`isMarked` in `receipts/ReceiptThread.tsx`) decides the mark: never the rep's own.
- **One mark at a time:** a source message is marked only while it is the one the rep opened ("Show the conversation", or the "why" disclosure it sits in) or tapped. Opening or tapping another moves the mark, so a screen shows one at most (the limit asked for was two). Until the rep acts, nothing on a screen is yellow but the logo bar.
- **Plain grey bubbles (replaced by [P95]):** every ordinary bubble is `surface-sunk` (the brand's "ordinary chat bubbles"), the client's too (they were white with a line). The source message has no outline. On a grey panel (a question to confirm, a banner) a bubble is the same grey as the panel behind it.
- **The tour's two example receipts** follow the same rule: grey until tapped. Say if the tour should show its example already marked.
- **One status colour:** `alert` (#B3261E, 6.5:1 on white) is in `plan/brand-tokens.json`, `plan/brand.md` and the tokens. It is used in five places: the Overdue badge (Today, Promises, Find), the "overdue since" line on a client page, and "Your last payment failed" in Subscription. The dark red, the dark green and the brown are removed.
- **What turned ink or muted because it is neither overdue nor a failed payment:** every error line (sign-in, forms, imports, admin), "Delete my account" and its confirm button, the recording timer and "Stop & save", "silent N days" (Alerts, Book Scan, the Monday Statement), a used-up allowance bar, the Done badge, "to confirm" labels and the confirm tick, the Cold and Won status pills, a negative margin in the admin cost report. Say if any of these should count as overdue.
- **Now alike:** the Warm and Won status pills and dots are both ink (told apart by their label); the danger, warning and success banners share one grey.
- **The failed-payment strip** at the top of the app stays an ink strip with white text; alert is text only (the guard refuses it as a fill).
- **CLOSED 30 Nov by [P96]:** Fraunces, Archivo, IBM Plex Sans and IBM Plex Mono are removed from `apps/web/package.json` and the lockfile. Three stylesheets nothing loads still name them (`marketing/fonts.css`, `marketing/landing-fonts.css`, `packages/brand/fonts.css`), kept because `legal-fonts.test.ts` reads them; they are not in any build.
- ~~NEXT GATED PUSH: remove the unused font packages.~~ `@fontsource-variable/fraunces`, Archivo, IBM Plex Sans and IBM Plex Mono are still in `apps/web/package.json`. Nothing imports them. Removing them changes `package-lock.json`, which is on the gate's fixed list, so do it on the next push that runs the gate anyway (owner, 30 Nov).

## [P93] The signed-in app, the admin console and the emails in the Marker brand; one theme (owner, Prompt 90, 29 Nov)
- **One theme:** Marker light. The Light and Dark palettes and the theme switch (Settings, "Appearance") are removed. A saved choice (`tovira.theme`) and the signed-in hint (`tovira.signedIn`) are deleted on boot; storage that throws is ignored.
- **A recolour only:** the same layout, flows and words. The spacing scale moved to the brand's (20, 36, 56 where it was 24, 32, 48), cards are 20px radius with 20px padding, fields 14px, buttons pills, so heights shift by a few pixels.
- **Status colours:** closed by [P94]: one brand status colour, alert; the dark red, green and brown are removed.
- **Where the yellow is:** the logo bar, and the CLIENT message a detail came from (the Marker component). The rep's own messages and notes are never marked. Repeated marks are closed by [P94]: one mark at a time.
- **No ink card yet:** the brand allows one dark card per screen; a recolour adds none (it would be a new element). The guard holds the limit at one.
- **Emails:** one template draws every email. The logo is drawn with table cells (no image, no new address). Mail clients cannot be given Geist reliably: the font list starts with Geist and falls back to the reader's system sans.
- **Arabic text** keeps IBM Plex Sans Arabic: Geist has no Arabic letters.
- **HELD, gated file:** `package-lock.json` (and with it the unused font packages in `apps/web/package.json`: Fraunces, Archivo, IBM Plex Sans and Mono). Nothing imports them any more; removing them changes the lockfile, which is on the gate's fixed list.
- **Left in the repo, not shipped:** the retired public-site font loaders (`apps/web/src/styles/site-fonts.css`, `apps/web/src/marketing/landing-fonts.css`, `apps/web/src/marketing/fonts.css`, `packages/brand/fonts.css`) and the Inter and JetBrains Mono files. No page loads them. Two older tests (`legal-fonts.test.ts`, and the P89 guard's import check) still read them, so deleting them means deleting or rewriting those tests: the owner's call.
- **Tests replaced, with notes in each:** `theme-p71.test.ts` (the Dark palette, "Dark is the default") and `ThemeToggle.test.tsx` went with what they tested; `theme-public.test.ts`, `contrast.test.ts`, `fonts-sitewide.test.ts` and the app half of `e2e/theme-public.spec.ts` now hold the one theme to the same floors. Pins moved: the email header and sign-off, the payment strip's fill.

## [P92] Prices in US dollars: $69 a month, $690 a year, dollar packs (owner, Prompt 89, 28 Nov)
- **Verified first (point 1):** after the deploy of 5bddebb, production's boot line read `monthly = USD 69.00 every month (live) ok | annual = USD 690.00 every year (live) ok`. Production Stripe is in **live mode**. The ops health view now carries the same facts (amount, currency, interval, count, mode, and what each must be); I read them from the service log because I do not hold the ops token.
- **One price table:** `apps/api/src/services/billing/prices.ts`. The plan checkout refuses any Stripe price that is not exactly that amount, currency and interval. Packs are charged inline from it (no Stripe price ids to create). `test/prices-match.test.ts` fails if the screens and the table ever disagree.
- **Annual is on:** `ANNUAL_AVAILABLE = true`. This closes [P89-annual], [P90-3] and [P91].
- **CLOSED 30 Nov by [P96]:** the dirham plan and pack numbers are removed from `config.ts`; a dirham payment for a custom pack is no longer credited (a checkout lasts a day).
- ~~HELD, gated file:~~ `apps/api/src/config.ts` still holds the old dirham numbers (`PLAN_PRICE_AED = 299`, `PLAN_RATE_AED_PER_1000 = 30`, the AED 50 / 100 / 150 packs, the AED 33 / 30 custom bands). Nothing charges from them any more. They are read in one place: a custom-pack checkout opened before this change and paid in dirhams afterwards is still credited at its old dirham price. Removing them touches a gated file, so it waits for a push that runs the gate anyway.
- **HELD, lawyer:** Terms 6.1, 6.3 and 11.4 still state the dirham price (see the report). The copy guard exempts the Terms and Privacy pages and pins exactly those three clauses, so nothing new can join them.
- **Open decision, the rep's own money:** the Ledger ("Deal value (AED)", "AED 12,500") and a client's budget on a card or in Find ("AED 2M to 5M") still say AED. Those are the rep's deals and their clients' budgets, not Tovira's prices (owner, P83: "their money, not Tovira usage"), and the budget wording comes from a gated file (`services/clients/requirement-summary.ts`). So "no screen shows dirhams" is true of every Tovira price, and not yet of these. Decide what currency a rep's own money should be shown in.
- **Internal numbers left as they are (owner: "internal cost limits, not prices"):** the AED 60 monthly spending stop and the AED 30 trial stop. Against the new price (USD 69 = AED 253.40 at the fixed 3.6725): AED 60 is 23.7% of a monthly subscription (it was 20.1% of AED 299), and 28.4% of a yearly subscriber's month (USD 57.50 = AED 211.17). The trial stop is 11.8%.
- **Also still tied to AED 299, not changed:** the admin report's "Over AED 67" flag (`MARGIN_CEILING_AED`, set as 22.4% of AED 299; it is now 26.4% of USD 69); the dormant VAT code (`vat.ts`, `invoice_tax`: "AED 299 is VAT-inclusive", amounts read as fils; VAT is switched off); the AED 300 total-spend alert email to the owner.
- **Fixed for revenue:** a payment is recorded in the currency Stripe charged (none on the event = not recorded, never guessed); the admin cost report shows it as charged ("USD 69.00") and converts it to dirhams at the fixed peg for the margin; a custom pack is credited only for the dollar price in dollars.
- **Existing subscribers:** anyone already subscribed stays on the dirham Stripe price they bought until moved. Terms 6.6 promises 30 days' notice before a price change. I cannot see how many there are.
- **Proof (point 7):** production is live, so nothing was bought there. The same code was run locally against Stripe test mode with two new test-mode prices (`price_1UgpJlRouYBVUKS0OXulnVNy` USD 69.00 monthly, `price_1UgpJmRouYBVUKS0INBcL4q7` USD 690.00 yearly): monthly, yearly, the +1,500 pack and a 5,500 custom pack, each through the app's own button, Stripe's page and a test card. Screenshots: `~/Tovira-screens-2026-11-28/usd-checkout-proof/`.

## [P90-5] A rep cannot delete one client (findings only, 28 Nov, Prompt 88)
- **In the app:** a rep can delete a single promise, a single meeting, or the whole account. There is no button and no API route to delete one client and what was derived from it.
- **Privacy Policy:** conversations "are deleted when you close your account"; "You can ask us to give you a copy of your data, correct it, delete it"; a person in a chat can ask for erasure, which the operator handles.
- **Terms:** "Capture, briefs, export and deletion always continue to work"; "If you close your account, everything is deleted immediately and cannot be recovered."
- **So:** neither page promises a per-client delete in the app. A rep who wants one client gone today must ask by email or close the account.
- **Decide:** whether to build "Delete this client" (the client, its notes and recordings, promises, meetings, pointers, embeddings and ledger entries, in one transaction).

## [P90-1] What counts as a failed load (28 Nov, Prompt 88)
- A list request that throws (offline) or answers anything but 200 is a failed load: the screen shows an error with "Try again", never its empty state. That includes 401, 403, 404 and 5xx.
- A 402 is not a failure: it means the feature is paused or locked, which each screen already explains.
- A refresh that fails keeps the clients already on screen.
- Not covered: a client page's own note list and the small cards inside Today (the To Confirm preview stays quiet when its read fails; Today reports its own).

## [P90] Signed-out screens, batch 1: what differs from the reference (28 Nov, Prompt 88)
- **Field borders** use the form-field edge token (#6B6B70), darker than the reference's #CFCFCF, so a field clears 3:1 contrast (the P71 rule).
- **Pills** are 44px tall (the reference draws 40px; the rule in the prompt is 44px).
- **An approved invitee's received screen** keeps its own sentence ("Your access is approved: we have emailed … a link to set your password.") under the heading "Request received." "You're in the queue." would be wrong for someone already approved.
- **The shared shell also restyles** the checkout return pages and the hot-lead answers screen, which use the same frame. Their wording is unchanged; their old sub-heading is now the heading.
- **"Please complete every question."** can no longer be reached: Next and Request access are disabled until the step is complete.

## [P101] Emails, call transcripts and the 140-character counting rule (owner, Prompt 96, 22 Dec)

Built and tested on invented cases only. Open items, none of them fixed by guessing:

- **Never tried on a real file.** The .msg reader, the PDF reader and every meeting-tool layout (Zoom, Teams, Google
  Meet, Otter, Fireflies style) were tested on files built in the tests from the documented layouts, not on files
  exported from the real tools. The first real file of each kind should be watched.
- **Terms 15.5 says material changes are notified 30 days ahead.** The counting sentence in 6.9 was published on
  22 Dec on the owner's instruction with no notice period. The question is with the lawyer
  (`~/Tovira-p96b-2026-12-22/terms-changes-for-lawyer.md`). If notice was needed, existing accounts can be counted
  the old way for 30 days: the rule is one function (`messagesToCharge`); a per-account start date is not built.
- **Owner decision: a repeated short note.** "The same content added twice is not counted twice" is applied to
  email threads and call transcripts (by email / turn) and to a typed note longer than one message. A typed note of
  one message or less is always kept and counted, because "Called, no answer." twice may be two real events.
- **Owner decision: an email pasted with no header at all** (no From line) has no sender Tovira can name. It is
  refused with "Choose who the client is" and cannot be completed. The rep can add it as a typed note.
- **Dates with a weekday and a day but no year** ("Thursday 12 November") and "next Thursday" are left for the rep
  to confirm, as in chats. On the nine invented cases this left 2 of 6 dates unconfirmed and none wrong.
- **A short email costs more to read than its messages pay for** (a 10-email thread of 2,200 characters: 16
  messages). The same is true of short notes. See the Prompt 96 report.
- **PDF reading runs in the API process with no time limit** (capped at 20 MB and 300 pages). A hostile PDF could
  hold the process busy. A worker with a timeout is the fix; not built.
- **The WhatsApp-number path stages only a file Tovira is sure is an email or a call transcript.** Anything it
  cannot tell is refused with the existing "not a chat export" reply, which does not mention emails or calls.
- **Email forwarding address:** design only (`~/Tovira-p96b-2026-12-22/email-forwarding-plan.md`).
- ~~Still held for a gated deploy~~ **Corrected 23 Dec ([P102]):** this line was wrong. [P88-2] the restriction
  registry and the two [P86] N+1 loops shipped on 30 Nov with [P96] (see their CLOSED notes above). Only
  `@fontsource/ibm-plex-sans-arabic` remains in `apps/web/package.json`.

## [P104] Prompt 96 follow-up (owner, 23 Dec)

- **Minimum per item:** every email thread, call transcript, typed note and voice note uses at least 2 messages; chats
  unchanged. Terms 6.9 says "never less than two messages", version 2026-12-23 (published on the owner's instruction;
  the lawyer file has the questions). A later reply added to a thread already on record also uses at least 2.
- **Dates from an item's own date (emails and calls only):** `services/sources/item-dates.ts`, after the certified
  resolver, which is unchanged. A day and month with no year: a deadline takes the coming one when it is no more than
  six months ahead; a key date needs its weekday. "Next <weekday>" is worked out only when one day can be meant.
  **Owner decision open:** "next Thursday" said on a Monday to Wednesday (or any case where the coming one is still in
  the same week by either week start) is left for the rep, because it can mean this week or the one after. Say if it
  should always mean the coming one. Meetings ("next Tuesday at 3") are not covered.
- **Going quiet for chats:** the client's last message in the chat, not the import day (`services/import/
  chat-contact.ts`). It had been the import day since chat import was built (23 Jul). Open: (1) existing clients are
  not corrected, no backfill was written (the stored date also holds meetings and other touches; lowering it on deploy
  would fire going-cold alerts and the 90-day "looks lost" rule); (2) moving a misfiled note or undoing an import still
  recomputes the date from the note's created day; (3) emails and calls use the last message from anyone and only move
  the date forward, so a NEW client made from an old thread still shows the day it was added.
- **Gmail and Outlook print-to-PDF:** read by the email parser. Built from knowledge of the layouts, never tried on a
  real printed file. An all-number date on a printed row is read only when it can be read one way (a day above 12).
- **Not enough messages for a held note:** with some left but fewer than the note needs, the reply now says what it
  needs and what is left (it said "You have no messages left", untrue with 1 left).
- **Email threads still cost more than they earn when the emails are short** (see the cost table in the report):
  the second call that writes the tips is about 40% of the cost. Moving it to the small model would fix it and needs
  the tip cases scored first; not done.
- **Accounts count for the 30-day notice:** needs the owner to run
  `scripts/ops/run-backfill.sh --script terms-acceptance-audit` (read-only).

## [P102] Extraction on Sonnet 5.6 at medium; zero invented promises; "back" (owner, Prompt 97, 23 Dec)
- **The gate rule today:** an invented promise in any pass fails the gate. Zero, not a rate. A clean run with fewer
  than 960 pooled extractions is provisional. The pooled 1.2% ceiling stays as a second net.
- **[P103] After a failed gate, two clean runs in a row (owner, 23 Dec).** A single clean re-run is not enough. A
  failed gate is any scored run whose deploy gate or certification is FAIL; a clean run is a scored run with neither;
  a full certification is one run; a verdict carried forward from an ancestor is not a run. It holds back every commit
  of the same CERT_SURFACE whose verdict is at or after the failure, so a fix pushed as a new commit needs two runs
  too; a commit whose verdict is older (a rollback) and a forced deploy are unchanged. Applied in
  `apps/api/src/eval/deploy-decision.ts` (`twoCleanRunsBlock`), where a pass is used. The second run is a re-run of the
  gate job in CI (one ordinary gate, about AED 7 to 9 on Sonnet 5.6). Not changed: a change to the prompt, gate code,
  scorer or eval set is a new CERT_SURFACE, certified in full, and starts without the old surface's failure [P55-1].
- **Expect false fails.** Sonnet 5 invented a promise about once in 500 extractions; Sonnet 5.6 invented none in 1,350
  (six local gates, 22 Dec). A normal gate is 225 extractions and a certification 975.
- **The tip screen and everyday words.** The broad list runs only on the tips the AI writes (a flagged tip is dropped,
  nobody reviews it). Fixed: "back" (a body only) and "pain point". NOT fixed, still drop a whole tip, none seen in
  the recorded tips so far: health "operation", "treatment", "ill", "doctor", "clinic", "pain", "stroke", "sick...",
  "medic...", "depress...", "injur..."; political "party", "vote...", "govern...", "minist...", "protest",
  "conservative", "liberal..."; criminal "court", "charged", "police", "drug...", "fraud..."; religion "church",
  "temple", "Eid", "Ramadan", "fasting"; ethnicity nationalities, "Western", "expat..."; sexual life "affair",
  "orientation", "trans". "cold", "heart", "pressure" and "patient" alone were never on any list.
- **Until the owner applies the settings, production stays on Sonnet 5** with the new code (the screen fix included).
  The certification covers Sonnet 5.6 at medium.
- **Roll back:** remove the MODEL_EXTRACT and EFFORT_EXTRACT lines from `infra/terraform/ecs.tf`, provision, redeploy.


## [P105] First import is calm; real dates everywhere (owner, Prompt 98, 23 Dec)

- **The rule (owner):** for a chat, email or call added in a rep's first 7 days, or any item whose last message was
  more than 30 days old when it was added, no going-cold alert is sent for that client. One summary on Today instead.
  Normal alerts start from new activity. Nothing is stored for this: it is read from the client's last-contact date and
  the moment its newest item was stored (`services/clients/contact-clock.ts`, `quiet-view.ts`). A date more than a
  minute older than that moment was read from messages.
- **Where it applies (my reading of "alert"):** the nightly going-cold notification and push, the going-cold card on
  Today (and so the daily digest count), the Monday statement's cooling list, the silence reason under Deals at risk,
  and the "Mark as Cold?" card in Needs your answer. **Unchanged, because the rep asks for them:** Find's Cold list,
  Book Scan, the client's own page and status sheet. Say if any of these should move.
- **"Looks lost" (owner):** the nightly rule counts silence from when Tovira has watched it, so adding an old chat never
  marks a deal lost; 90 days after the item was stored with nothing since, it does, as it did before 23 Dec. A last
  message 90 or more days old suggests "This deal looks lost" on the client's status sheet; only the rep's tap sets it.
  A deal the nightly rule marked because of an import is opened again on its next run.
- **Open: the summary has no "Got it".** It stays on Today while those clients stay quiet. Say if it should be
  dismissable.
- **Open: emails and calls use the last dated message from anyone; chats use the client's own last message** (the
  owner's two earlier decisions, P101 D4 and P104). Say if emails should follow the chat rule.
- **Open: win-back credit.** A client shown only in the summary is not recorded as "alert reached the rep", so
  re-contacting them earns no "won back" line in the Ledger.
- **Backfill (owner runs it):** `scripts/ops/run-backfill.sh --script last-contact` (dry run, counts only), then
  `--apply`. It corrects a client only while its date is still the import stamp. It was not run. It reads every
  account with the script's database role, like `ledger-backfill`; "Accounts checked: 0" would mean that role cannot.
- **Feed messages (Connect WhatsApp) in a moved note** are read as UTC when the date is worked out again, so the date
  can be off by the rep's UTC offset (hours).
- **Test runs:** at most 5 test files at once (`vitest.config.ts`); `VITEST_MAX_WORKERS` overrides.
- **Claim check:** no claim-check script was ever committed (run from a scratch folder in November). No test or CI job
  runs the model on the landing page's chats. The 30 game chats are unchanged since the last check (17 Nov, on
  Sonnet 5; seven late fixes were not re-checked). The hero lines "Decides before September" and "Worried about the
  service charge" (27 Nov) were never run through the model. Nothing has been checked on Sonnet 5.6 except the email
  and call cases.

## [P106] Claim check in the repo; emails count from the client; "Got it"; summary win-backs (owner, Prompt 99, 23 Dec)

- **Claim check:** `scripts/eval/claim-check.ts` reads the 30 game chats (`landing-data.ts`) and the landing page's own
  lines through the real chat import and extraction, on the model in config. It refuses to run if a claim it checks is
  no longer on the page. Manual CI job: `gh workflow run claim-check.yml` (never on a push); it reads the model and
  effort production runs from `infra/terraform/ecs.tf`. A push that changes the extraction model or effort prints a
  reminder in CI (`scripts/ops/claim-check-reminder.ts`, gate job).
- **The one run (23 Dec, Sonnet 5.6 at medium, AED 2.10; a five-chat trial before it, AED 0.45):** 73 claims.
  Not caught: "Selling current home first" (Property 3; caught in the trial, missed in the run), "Wants one point of
  contact" (Insurance 5), "Wants a sea view" (landing brief; no message on the page says it), "Worried about the
  service charge" (landing brief; the page's line is the question "What's the service charge?", and Tovira stores no
  worry from a question). Caught, but not as the page words it: "Tenth anniversary in May" (Tovira: a ten-year
  milestone, occasion not stated), "Decides before September" (Tovira: needs it before September), "Loves the beach.
  Every weekend." (Tovira: at the beach every weekend). No copy was changed. Proposals are in the owner's report.
- **Traps stored as a want (4):** "Somewhere nice", "To be properly covered", "For their money to grow", "Open to
  hearing what's out there". The game tells the player these say nothing; Tovira stores each as a want.
- **The mechanical verdict is a word match.** Six rows it called "caught differently" say the same thing in other
  words (for example "Won't take a pay cut" against "A package no lower than their current one"). A person reads the
  table; the job goes red on anything not "caught as shown".
- **FINDING, not changed (owner decision):** the gate's own rule for "a model setting changed in ecs.tf"
  (`gate-graph.ts`, `modelSettingChanged`) matches `MODEL*`, `ANTHROPIC*`, `BEDROCK*` and `EXTRACT_*`, so a change to
  `EFFORT_EXTRACT` alone does not force a gate run. The claim-check reminder does cover it.
- **Emails (owner):** going quiet counts from the client's own last email, as chats do; a call keeps the call date. A
  thread with no email from the client leaves the date alone. Pins moved with owner notes (four tests).
- **Win-back (my reading; owner to confirm):** the summary on Today counts as the going-quiet alert reaching the rep,
  so its clients can be win-backs under the existing rule, unchanged: the client's first own message within 7 days
  after it was shown. The owner's wording was "if the rep re-contacts them and the deal is later won"; the existing
  rule needs neither a won deal nor the rep's message, and has the 7-day window. Nothing in the rule was changed.
- **"Got it" (owner):** kept with the account (`users.ui_prefs.quietSummaryDismissedAt`, no migration), so it is gone
  on every device. My addition: an old chat added after "Got it" is summarised on its own, because it gets no alert
  and would otherwise be dropped silently. The clients stay under Find.

## [P107] Every claim on the public pages is true (owner, Prompt 100, 24 Dec)

- **THE RULE (owner):** a claim may appear on a public page only if the claim check catches it as shown in 3 runs out
  of 3 on the production model. When one does not hold, change the page, never the extraction prompt or a gated file.
  The check (scripts/eval/claim-check.ts) now also fails when a trap line is stored as something the client wants.
- **Result:** 72 claims, all caught as shown in three full runs on Sonnet 5.6 at medium; no trap stored as a want.
  Spend AED 14.35 on the eval key. Evidence: ~/Tovira-p100-2026-12-24/.
- **Landing:** caught card "At the beach every weekend." (was "Loves the beach. Every weekend."); brief lines "At the
  beach every weekend" (was "Wants a sea view", which no message said), "Needs it before September" (was "Decides
  before September"); the background chat line "The service charge worries me" (was "What's the service charge?"), so
  "Worried about the service charge" is true.
- **Game, details reworded to the client's own words:** "Has to sell current place first" (message reworded too),
  "Wants to be near the office", "Last insurer took four months to pay a claim", "Nothing he can't explain to his
  wife", "Hated the last advisor pushing products", "Has to plug into Microsoft", "Ten years in May", "Something to
  wear every day, nothing flashy", "Collects vintage watches, mostly from the 60s", "Won't go below current package".
- **Game, removed:** Insurance chat 5 "one person to call": reworded, then still missed in 1 full run of 3, so the
  detail is gone and the line is a trap. Insurance now has 9 details (the others 11); the "caught all N" totals are
  computed from the data.
- **Game, traps replaced (5):** "The area seems nice, from what I hear", "Insurance is never fun to think about, is
  it", "Markets go up and down, I know that", "The market seems busy at the moment", and "It's been a busy few months"
  (the older trap "I'm keen to see what you have" was stored as a want in 1 run of 3).
- **Still stored for trap lines, not as a want:** a meeting ("Can we move the viewing to 6pm instead?"), a client
  promise ("I'll read it properly tonight", "Let me get back to you on that"), the client as a person on a thank-you
  line. The game calls these logistics, a maybe, or polite; none is shown as a buying signal. Owner's call whether
  that is close enough to "tells you nothing".
- **The check is a word match:** "caught as shown" means something stored is tied to the message and holds at least
  half of the claim's meaning words. That is why every game line now uses the client's own words.
- **Gate (item 8):** the effort is part of the certification key (eval/fab-window.ts keyEffort, fab-started.ts
  gateEffort); a change to the effort alone is a full certification, and an EFFORT setting in ecs.tf runs the gate.
  Ledger lines from before the rule on Sonnet 5.6 read as medium, so nothing is re-certified today. A guard test keeps
  the model and effort in the CI gate steps equal to the production settings.
- **Outside the site:** the exact lines were not in the emails, the tour or the brand tokens. plan/brand.md had two
  sea-view examples, changed. tovira-landing-reference.dc.html (untracked, the owner's) still says "Loves the beach.
  Every weekend, with the kids." The tour's "Loves the beach" example has its own message ("Honestly I love the
  beach, I go every morning before work"), labelled Example; it was not run through the claim check.
- **Follow-up (owner, 24 Dec), the tour:** the tour's example is now a claim the check reads (`--only tour`). Its
  message read three times on Sonnet 5.6 at medium returned "Loves the beach and goes every morning before work"
  (twice) and the same with a semicolon (once). The tour now says "Loves the beach and goes every morning before
  work" (it said "Loves the beach"); caught as shown 3 of 3. The check of record is now 73 claims.
- **Follow-up (owner, 24 Dec), trap explanations:** no explanation said Tovira ignores a line. One implied it: "Every
  maybe sounds like this. There is nothing specific to act on.", on five lines Tovira keeps as something the client
  said they would do. It now reads "Every maybe sounds like this. Follow up, but it tells you nothing about what they
  want." Lines stored as a meeting keep "Logistics. Handle it, but it will not change what you offer." (true). Thank-you
  lines store only the client as a person. The round line "This chat had N useful details. Tovira caught all N" is
  unchanged: a meeting or a client's own to-do is not counted as a detail in the game.
