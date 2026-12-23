# Legal document archive

Frozen copies of every published version of the Terms of Service and Privacy Policy, keyed by
version identifier. A stored acceptance record (`users.terms_version_accepted`,
`access_requests.confirmation_text_version`) points at one of these identifiers; this directory is
how that string resolves back to the **exact wording the person saw**. The version constants live in
`apps/api/src/services/legal/versions.ts`, and `versions.test.ts` fails the build if a published page
drifts from its constant.

## Contents

- `2026-12-23/`: the current **published Terms** (owner, 23 Dec 2026, Prompt 96 follow-up). New acceptances record this
  `TERMS_VERSION`. Three words of 6.9 changed from `2026-12-22`: "never less than one message" became "never less than
  two messages" (the owner's minimum per item). Nothing else changed. Privacy unchanged (`2026-11-18`).
- `2026-12-22/`: the prior published Terms (owner, 22 Dec 2026, Prompt 96). One sentence of 6.9 changed from
  `2026-12-09`: "Every voice note you record and every note you type counts as one message." became the counting rule
  (one message for every 140 characters of the text Tovira reads, rounded up, never less than one; one item uses at
  most 3,000 messages). Privacy unchanged (`2026-11-18`).
- `2026-12-09/`: the prior published Terms (owner, 8 Dec 2026, Prompt 92 follow-up). New acceptances record this
  `TERMS_VERSION`. One sentence changed from `2026-12-08`: 6.5 ends "Payments are not refunded, except as set out in
  clause 13.3 or where the law requires a refund." It took the next identifier because `2026-12-08` had already been
  published that day with the earlier sentence. Privacy unchanged (`2026-11-18`).
- `2026-12-08/`: the prior published Terms, live for a few hours on 8 Dec 2026 (owner's decisions of 8 Dec 2026, Prompt 92; the drafts are with the
  lawyer, see `terms-changes-for-lawyer.md` in the owner's folder). The
  corrected Terms for "choose your messages": 6.1 and 6.3 (price per message, US dollars), 6.2 (the trial's 5,000
  messages), 6.5 ("Payments are not refunded, unless the law requires a refund."; the 7-day first-payment refund
  removed), 6.6, 6.7, 6.9 and 6.10 rewritten, 6.11 to 6.13 added, 7.1 (daily limits), 11.4 (the floor is USD 19) and
  13.4 (one sentence added). 13.3, 11.1, 14.3 and 15.8 unchanged. Privacy unchanged (`2026-11-18`).
- `2026-11-17/`: the prior published Terms (owner-approved, lawyer-approved wording, P71). Acceptances recorded this
  `TERMS_VERSION` until 2026-12-08. Adds section "9. AI-generated information", word for word, straight after section 8 (Accuracy,
  output, and no reliance). The old sections 9 to 15 became 10 to 16; their clause numbers and the five cross-references
  inside the Terms that point at them moved with them (10.1 → 11.1 twice, 10.2 → 11.2, 12.2/12.3 → 13.2/13.3, and the
  survival list "4, 8, 9, 10, 13, and 14" → "4, 8, 10, 11, 14, and 15"). Nothing else changed. Privacy unchanged
  (`2026-11-16`).
- `2026-11-18/`: the current **published Privacy** (owner-approved, lawyer-approved line, P75). New Privacy
  acceptances record this `PRIVACY_VERSION`. Adds one line, word for word, straight after the anonymous statistics lines
  ("We keep anonymous statistics about how the product is used. We count anonymous game interactions to improve the
  page."): "When you request beta access, we ask for your WhatsApp number. Once your request is approved, we use it to
  verify that the number is yours and to link it to your Tovira account, so you can send chat exports to Tovira on
  WhatsApp. Messages and files you send to Tovira's WhatsApp number pass through Meta's WhatsApp Business Platform, which
  acts as our service provider, before they reach us." Nothing else changed. Terms unchanged (`2026-11-17`).
- `2026-11-16/`: the prior published Privacy (owner-approved, lawyer-approved line, P71). Privacy acceptances recorded
  this `PRIVACY_VERSION` until 2026-11-18. Adds one line, word for word, straight after "We keep anonymous
  statistics about how the product is used.": "We count anonymous game interactions to improve the page." Nothing
  else changed. Terms unchanged (`2026-10-21`).
- `2026-10-27/`: the prior published Privacy (owner-approved, lawyer-approved line, P48). Privacy
  acceptances recorded this `PRIVACY_VERSION` until 2026-11-16. Adds one line to section 13, word for word: "While a privacy request
  about someone else is being reviewed, data about that person may be held back from your copy. It is not deleted."
  Nothing else changed. Terms unchanged (`2026-10-21`).
- `2026-10-21/` — the prior published Terms (owner-approved, P38). Terms acceptances recorded this
  `TERMS_VERSION` until 2026-11-17. Removes the unnumbered top-up paragraph under 6.9 ("…non-refundable once any of it has
  been used"), which contradicted 6.10, and adds 14.8 (the lawyer-approved consumer-rights sentence, word
  for word); nothing renumbered. Privacy unchanged (`2026-10-05`).
- `2026-10-20/` — the prior published Terms (P37): added clause 6.10, the lawyer-verified extra-usage
  sentence, word for word.
- `2026-10-05/` — the prior published Terms, and the current **published Privacy** (owner-approved). This is
  the version Privacy acceptances recorded until 2026-10-27. Snapshotted from `apps/web/{terms,privacy}/index.html`.
  The revision added the failed-payment procedure (Terms 6.7–6.8: pause AI, daily retry/remind, suspend at
  7 days, end at 30, 90-day retention then deletion), the same-date/time renewal wording (Terms 6.3), the
  Privacy retention row for an ended-after-failed-payment account, and changed every contact address to
  `hello@tovira.io`.
- `2026-10-03/` — the prior published **Terms** (added clause 6.9, the usage-allowance + top-ups wording).
- `2026-10-02/` — the prior published Terms and Privacy. The revision corrected the voice-redaction claim,
  added the recording-retention / access-request / image disclosures (Privacy), and rewrote the voice-note
  clause to Terms 4.10.
- `2026-09-22/` — the prior published Terms and Privacy (the first published version). Frozen here because
  acceptance records still point at it.
- `2026-08-01/` — **no published text exists for this version**; see `2026-08-01/UNRECOVERABLE.md`. The
  pages were never published at `2026-08-01` (first published version is `2026-09-22`); the only git
  artifact bearing that version is a pre-publication lawyer-review skeleton, which no user accepted as
  terms. An account holding `terms_version_accepted = '2026-08-01'` points at wording this repository
  cannot produce. Those stored values are NOT rewritten (BETA-2c).

## Taking a snapshot when the terms change (manual — do NOT automate the overwrite)

1. **Before** editing `apps/web/terms/index.html` or `apps/web/privacy/index.html`, copy the CURRENT
   published file into `legal-archive/<its current version>/` if it is not already archived. The outgoing
   text must be frozen first, or the version it is keyed to becomes unresolvable.
2. Edit the live page: update the visible `Last updated:` date, and the `data-doc-version="..."` attribute
   and its visible `· Version <id>` text, to the new identifier (`YYYY-MM-DD`, the date the wording changed).
3. Bump the matching constant in `apps/api/src/services/legal/versions.ts` to the same identifier.
4. Copy the new published file into `legal-archive/<new version>/`.
5. Run `npx vitest run apps/api/src/services/legal/versions.test.ts` — the reconcile guard must be green
   (the page's `data-doc-version` equals the constant).

The overwrite of the live page stays a deliberate human step: adding a version marker is not a revision,
but changing the text or the date asserts a revision, and that assertion must be made by a person.

## If a version's text is ever genuinely unrecoverable

If git does not contain a version that an acceptance record points at, do not leave a dangling reference:
create `legal-archive/<id>/UNRECOVERABLE.md` recording that the `<id>` text could not be recovered and
why. This is exactly the case for `2026-08-01` (see that folder): it was never a published version.
