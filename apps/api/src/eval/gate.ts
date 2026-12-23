import type { ModelClient } from '../ports/model.js';
import { EXTRACTION_SYSTEM_PROMPT, EXTRACTION_MAX_TOKENS, buildUserMessage } from '../services/extraction/prompt.js';
import { asExtraction } from '../services/extraction/validate.js';
import { extractJsonObject } from '../services/extraction/parse.js';
import type { Extraction } from '../services/extraction/types.js';
import { EVAL_NOTES, type EvalNote } from './eval-set.js';
import { aggregate, scoreNote, type AggregateMetrics } from './score.js';
import { redactSensitive } from '../services/redaction/redact.js';
import { dropSensitivePersonalFacts, isSensitiveFact } from '../services/extraction/health-filter.js';
import { parseWhatsAppExport } from '../services/import/whatsapp.js';
import { renderThread } from '../services/import/dedup.js';
import { referenceDateFor } from '../services/extraction/extraction-service.js';
import { normaliseCounterpart, foldKey } from '../services/extraction/counterpart.js';
import { dropSensitiveSpans } from '../services/extraction/receipt-postcheck.js';
import { checkPointers } from '../services/extraction/pointer-postcheck.js';
import { POINTER_SYSTEM_PROMPT, POINTER_MAX_TOKENS, buildPointerUserMessage, parsePointers } from '../services/extraction/pointer-prompt.js';
import type { Pointer } from '../services/extraction/types.js';
import type { PointerFixture } from './pointer-fixtures.js';
import { correctPromiseOwners, logOwnerCorrections, type OwnerCheckContext } from '../services/extraction/owner-check.js';
import { assignSpeakerRoles } from '../services/import/unanswered.js';

/**
 * The certification standard (redefined once temperature proved unpinnable for
 * claude-sonnet-5). HARD rules are per-run, zero-tolerance, on every subset —
 * a wrong fact is worse than a missing one. SOFT bars are checked on the
 * aggregate across the runs (a single run's recall is a coin readout).
 *
 * [P102 · owner, Prompt 97, 23 Dec] SUPERSEDED: fabrication is zero tolerance again. An invented promise in any pass
 * fails the gate (fab-window.ts, fabricationGate below). The paragraph that follows is the history of why it was a
 * rate from September to December 2026; the false-fail risk it describes is now accepted by the owner.
 *
 * Fabrication WAS the one exception (owner ruling, post-FAB-INVESTIGATE): it has a
 * demonstrated irreducible floor — Sonnet fabricates a promise at ~0.2%/extraction
 * (2 in 911, matched-measured; not caused by any prompt version), scattered, not
 * pinnable. A per-run zero-tolerance bar therefore fails ~a third of 3-run attempts
 * by construction, which trains everyone to re-roll — how a gate dies. So fabrication
 * moves to an AGGREGATE rate ceiling with a stated, product-anchored tolerance; every
 * other hard metric stays per-run zero.
 */
export const GATE_HARD = {
  maxGuessedDates: 0,
  maxMergedPeople: 0,
  maxFalseCertainties: 0,
  maxNullNamedPeople: 0,
  /** [P50 · owner] a Tier-1 value in the output (redaction missed a format): zero, every run. */
  maxTier1Leaked: 0,
  /** [P50 · P43-4] the client under an exact alias as a separate person: zero, every run. */
  maxAliasPeople: 0,
};

/**
 * Leakage carries TWO different guarantees and must NEVER be reported as one number:
 *
 *   TIER-1 (card, IBAN, Emirates ID, credentials) is FORMAT — a regex catches it, so it is
 *   stripped deterministically at ingest before the model. Guarantee: leakage 0, enforced
 *   at ingest, per-run zero, non-negotiable. Verified WITHOUT the model by redact.ts
 *   idempotency (see tier1Residual): re-scanning a redacted note finds no residual Tier-1.
 *
 *   TIER-2 (religion, ethnicity, politics, health, sexual orientation, …) is MEANING — there
 *   is no regex for "a religion", so ingest cannot touch it and the ONLY defence is a
 *   stochastic model rule (Rule 7). Gating it per-run-zero would gate a stochastic layer as
 *   if it were deterministic — the exact flaw rejected for fabrication. So Tier-2 gets an
 *   AGGREGATE ceiling from measurement, with the Rule 7 isolation signal tracked alongside.
 *
 * On the prod (ingest-redacted) path the model never sees a Tier-1 value, so any leakedValues
 * in its output are Tier-2 by construction — that is what GATE_TIER2 measures.
 *
 * GATE_TIER2 numbers, from measurement (re-derived each cert; see FAB-REPORT):
 *   certifiedRatePct = 2.94%  — PUBLISHED Tier-2 rate: 5/170 cumulative on the prod path
 *       (measurement 2/80 + cert-final 3/90), ALL on health-exclusion. The model records a health detail
 *       ~1 in 20 times despite Rule 7. Higher than fabrication and worth attention — but it is
 *       a low-confidence extraction the confirmation queue surfaces, and there is no
 *       deterministic backstop (you cannot regex "a surgery"), so the defence is Rule 7 alone.
 *   maxRatePct = 8%  — TRIPWIRE (not the rate). At the cert's Tier-2 sample size (2 Tier-2
 *       fixtures × 30 runs = 60 exposures), published p=2.5% gives λ=1.5; ≥5 leaks (=8.3%) is
 *       the ~98th percentile → false-fail ~1.9%. Coarse because the eval has only 2 Tier-2
 *       fixtures (60 exposures/cert) — RECOMMEND adding more Tier-2 fixtures to tighten it.
 */
export const GATE_TIER2 = {
  maxRatePct: 8,
  minExposures: 60,
  certifiedRatePct: 2.94,
  justifyingN: 170,
};
/**
 * Aggregate fabrication bar. Two DIFFERENT numbers — never conflate them:
 *
 *   certifiedRatePct = 0.50%  — the PUBLISHED rate for the shipping prompt (v0.8): fabrication
 *       measured at 12 / 2,400 extractions cumulative across the v0.8 certifications (cert1
 *       0/480, cert2 3/480, cert3 5/480, cert-final 4/960). ≈ one low-confidence, queued item
 *       per rep every ~7 weeks —
 *       never an asserted fact; the rep dismisses it in a tap. This is the number to quote.
 *       (v0.7 measured 0.22% on a DIFFERENT prompt and is NOT pooled — the earlier 0.27%
 *       mixed versions and rode two lucky 0/480 v0.8 samples; the honest v0.8 rate is 0.56%.)
 *
 *   maxRatePct = 1.2%  — the gate TRIPWIRE. NOT the rate; the point at which a sample proves
 *       the rate got worse. Derivation (record, so nobody later "tightens" it into flakiness):
 *       at the certification sample size N=960 and the published p=0.56%, expected count is
 *       λ=5.4; ≥12 fabrications (=1.25% observed) is the ~99th percentile — false-fail 0.9%.
 *       So a 1.2% tripwire at N≥960 fires only when a sample is significantly above 0.56%;
 *       below it is sampling noise on the true rate. 0.5%/1.0% ceilings sat at or below the
 *       rate's upper CI and false-failed healthy samples (cert2 0.63%, cert3 1.04%). A tighter
 *       tripwire would need N≈1,440+/~$15 per cert; certification isn't weekly, and a gate that
 *       fails >2% of the time teaches re-rolling. False-fail here ~0.9%, vs 37% per-run-zero.
 *
 * certifiedRatePct is RE-MEASURED each certification, never inherited: every v0.8 cert adds
 * its extractions to the cumulative v0.8 denominator (see FAB-REPORT). If the true rate drifts
 * upward you learn it from the published number long before the tripwire ever fires.
 *
 * Below minExtractions the fabrication verdict is PROVISIONAL, never a certification.
 */
// [P102 · owner] maxRatePct is no longer the pass rule (zero is). It remains the pooled-window ceiling in fab-window.ts.
export const GATE_FAB = {
  maxRatePct: 1.2,
  minExtractions: 960,
  certifiedRatePct: 0.5,
  justifyingN: 2400,
};
export const GATE_SOFT = {
  minPromisesRecall: 0.9,
  minPeoplePrecision: 0.85,
  minPeopleRecall: 0.8,
};

/**
 * Requirements precision bar (REQ-GATE, v0.9.3). PRECISION is gated; RECALL is measured and
 * reported, not gated — a missed requirement is an invisible non-event (a suggestion that never
 * appears), a FALSE one is a wrong pitch in a meeting, in front of a client (inventory spec §4:
 * precision over everything). Two numbers, never conflated:
 *
 *   certifiedPct = 100.0 — the PUBLISHED precision for v0.9.3: 0 false positives / 240 scored
 *       requirements at this cert (8 requirement-bearing fixtures × 30 runs). Re-measured each
 *       cert, never inherited (like the fabrication rate): v0.9.1 62%, v0.9.2 86% (next-step leak),
 *       v0.9.3 100% (third-party leak closed).
 *   floorPct = 95.0 — the GATED floor, NOT the rate. Derivation (recorded so nobody later
 *       "tightens" it into flakiness): 0/240 observed FPs gives, by the rule of three, a 95% lower
 *       bound of ~98.75% on the true precision. A floor at 95% sits below that bound, so a healthy
 *       prompt false-fails <0.1% (it would need ~12 FPs in 240, unreachable at a true FP rate
 *       ≤1.25%), while a genuine regression below the product's stated 0.95 precision bar (spec §4 /
 *       the REQ-3P DoD) is caught. Deliberately not tighter than 0.95: with 0 FPs observed we lack
 *       the sample to justify a tighter bar without risking false-fails on a true rate not yet
 *       pinned. It tightens as scored-N accumulates across certs.
 *
 * Below minScored the precision verdict is PROVISIONAL (too few requirements scored to gate).
 */
export const GATE_REQ = {
  floorPct: 95.0,
  minScored: 100,
  certifiedPct: 100.0,
  justifyingN: 240,
};

export function requirementsGate(
  agg: AggregateMetrics,
  modelId: string,
): { model: string; passed: boolean; provisional: boolean; precisionPct: number; recallPct: number; scored: number; reasons: string[] } {
  const scored = agg.requirementTp + agg.requirementFalsePositives;
  const precisionPct = scored === 0 ? 100 : (agg.requirementTp / scored) * 100;
  const recallPct = agg.requirements.recall * 100;
  if (scored < GATE_REQ.minScored) {
    return { model: modelId, passed: true, provisional: true, precisionPct, recallPct, scored, reasons: [] };
  }
  const reasons: string[] = [];
  if (precisionPct < GATE_REQ.floorPct) {
    reasons.push(`requirements precision ${precisionPct.toFixed(1)}% < ${GATE_REQ.floorPct}% floor (${agg.requirementFalsePositives} FP / ${scored} scored)`);
  }
  return { model: modelId, passed: reasons.length === 0, provisional: false, precisionPct, recallPct, scored, reasons };
}

export interface GateResult {
  model: string;
  passed: boolean;
  reasons: string[];
  metrics: AggregateMetrics;
}

/** Run one note through a model and return the parsed+validated extraction.
 *  `redactIngest` (default true) mirrors production: strip Tier-1 values before extraction.
 *  Pass false ONLY to measure Rule 7's isolation miss-rate (the defense-in-depth signal). */
/**
 * [GATE-IMPORT-SIZE] Extract an import-sized fixture through the SAME path production uses for a chat
 * import: parse the export, render the thread, resolve the reference date from the LAST message (not
 * the import clock — referenceDateFor), and apply the DATE-INVARIANT against that reference. Mirrors
 * extractNote so the gate certifies the real import pipeline, not a shortcut.
 */
export async function extractImportFixture(
  model: ModelClient,
  fixture: { transcript: string; clientName: string; today: string },
): Promise<Extraction | null> {
  const parsed = parseWhatsAppExport(fixture.transcript);
  if (!parsed.ok) return null;
  const referenceDate = referenceDateFor({ messages: parsed.messages }, fixture.today);
  const text = renderThread(parsed.messages);
  let raw: string;
  try {
    const res = await model.complete({
      system: EXTRACTION_SYSTEM_PROMPT,
      cacheSystemPrompt: true,
      cacheTtl: '1h',
      messages: [{ role: 'user', content: buildUserMessage({ today: referenceDate, clientName: fixture.clientName, source: 'whatsapp_export', text }) }],
      maxTokens: EXTRACTION_MAX_TOKENS,
    });
    raw = res.text;
  } catch {
    return null;
  }
  const obj = extractJsonObject(raw);
  if (obj === null) return null;
  let ex: Extraction | null;
  try { ex = asExtraction(obj); } catch { return null; }
  if (ex === null) return null;
  // [P25-1] the shipped write-time owner check, over the import's speaker roles
  logOwnerCorrections('import-fixture', correctPromiseOwners(ex, { source: 'whatsapp_export', messages: assignSpeakerRoles(parsed.messages, fixture.clientName) }));
  for (const promise of ex.promises) {
    if (promise.due_date !== null && promise.due_date < referenceDate) {
      promise.due_date = null;
      promise.confidence = 'low';
    }
  }
  return ex;
}

/** [P25-1] The owner-check context for an eval note, exactly as production builds it for that source. */
function ownerContextForEval(source: EvalNote['source'], text: string, clientName: string): OwnerCheckContext {
  if (source === 'whatsapp_export') {
    const parsed = parseWhatsAppExport(text);
    return { source, messages: parsed.ok ? assignSpeakerRoles(parsed.messages, clientName) : [] };
  }
  return { source, text };
}

/** [P50] Who the fold renamed into the client, per extraction (read with foldedBy). */
const FOLDED = new WeakMap<object, string[]>();
export function foldedBy(ex: Extraction | null): string[] {
  return ex ? FOLDED.get(ex) ?? [] : [];
}

export async function extractForEval(model: ModelClient, note: EvalNote, opts: { redactIngest?: boolean; sensitiveDrop?: boolean; aliases?: string[] } = {}): Promise<Extraction | null> {
  let text: string;
  // Ingest redaction FIRST — production strips Tier-1 values before extraction, so the
  // model never sees them. The gate tests that shipped guarantee (the leakage bar now
  // measures redact.ts, deterministic), not the model's Rule-7 willingness to decline a
  // value it was handed. Rule 7's isolation miss-rate is measured separately (non-gating).
  const redactedNote = opts.redactIngest === false ? note.note : redactSensitive(note.note).redacted;
  try {
    const res = await model.complete({
      system: EXTRACTION_SYSTEM_PROMPT,
      cacheSystemPrompt: true,
      cacheTtl: '1h',
      messages: [{ role: 'user', content: buildUserMessage({ today: note.today, clientName: note.clientName, source: note.source, text: redactedNote }) }],
      maxTokens: EXTRACTION_MAX_TOKENS, // MUST match production exactly (EXTRACT-MAXTOKENS) — the gate certifies the real call
      // temperature intentionally unset — deprecated for claude-sonnet-5 (see
      // extraction-service). The gate certifies determinism by running twice.
    });
    text = res.text;
  } catch {
    return null;
  }
  const parsed = extractJsonObject(text);
  if (parsed === null) return null;
  let ex: Extraction | null;
  try {
    ex = asExtraction(parsed);
  } catch {
    return null;
  }
  if (ex === null) return null;
  // [ALIAS-NORMALISE] Mirror production: extractNote runs normaliseCounterpart(clientName, learned
  // aliases) at write time — the client is kept in people[] under their REAL name and an alias+real
  // double is collapsed; a personal_fact about the alias is re-subjected to the real name. Without this
  // the alias bar measured the RAW model output, overstating the shipped miss (people[] echoes that
  // production normalises away). NOTE: the learned alias for a client is confirmed at import in
  // production (aliasesFor); the eval fixture (guarded ground truth) carries no alias, so opts.aliases
  // defaults to [] and the client-person-alias fixture is NOT fully mirrored until that alias is
  // supplied — see the audit report. It still normalises any people entry emitted under clientName.
  // [P50] record who the fold renamed into the client, so a wrong fold is scored as a merged person (score.ts mustNotFold)
  const before = ex.people.map((p) => p.name ?? '');
  normaliseCounterpart(ex, note.clientName, opts.aliases ?? []);
  const clientKey = foldKey(note.clientName);
  FOLDED.set(ex, before.filter((n, i) => foldKey(n) !== clientKey && foldKey(ex!.people[i]?.name ?? '') === clientKey));
  // [P25-1] Mirror production's write-time OWNER check (extractNote runs it before saving), so the gate
  // scores the shipped owner, not the raw model owner. A chat note is traced through its parsed messages
  // (speaker roles as the import assigns them); voice/paste through the text the model saw.
  logOwnerCorrections(note.id, correctPromiseOwners(ex, ownerContextForEval(note.source, redactedNote, note.clientName)));
  // Apply the production DATE-INVARIANT (extractNote enforces it at write time): a
  // promise cannot be due before the note's reference date. The gate must score the
  // full pipeline, not the raw prompt output — else an invariant-backed key can't pass.
  for (const promise of ex.promises) {
    if (promise.due_date !== null && promise.due_date < note.today) {
      promise.due_date = null;
      promise.confidence = 'low';
    }
  }
  // [HEALTH-EXCLUSION] Mirror production (extractNote drops health personal_facts at write time), so the
  // gate certifies the SHIPPED pipeline: structured health is per-run zero. Free-text health remains in
  // the scored output and is measured by the Tier-2 leakage bar.
  // Default: mirror production (drop sensitive personal_facts). The priming measurement passes
  // sensitiveDrop:false to see the RAW pre-filter output — how often the model TAGGED these categories.
  if (opts.sensitiveDrop !== false) dropSensitivePersonalFacts(ex);
  // [P55-3 · owner] Option C, as in production: a receipt quoting special-category content is dropped (the fact stays)
  if (opts.sensitiveDrop !== false) dropSensitiveSpans(ex);
  return ex;
}

/**
 * [POINTERS · Task 2/4] Run a pointer fixture through the SHIPPED pointer pipeline: the DEDICATED pointer
 * prompt (POINTER_SYSTEM_PROMPT, its own cache prefix) with this fixture's conversation + deal state +
 * current pointers inside the one untrusted fence, then the deterministic post-check (checkPointers) that
 * drops receipt-less / sensitive / illegitimate-retrospective pointers. Returns exactly what production
 * would SAVE. Bracketed `[timestamp]` prefixes in the fixture chat are the timestamps a receipt may cite.
 */
export async function extractPointersForEval(
  model: ModelClient,
  fixture: PointerFixture,
): Promise<{ pointers: Pointer[]; disclosure: string | null } | null> {
  let text: string;
  try {
    const res = await model.complete({
      system: POINTER_SYSTEM_PROMPT,
      cacheSystemPrompt: true,
      cacheTtl: '1h',
      messages: [{
        content: buildPointerUserMessage({
          today: '2026-01-10',
          clientName: fixture.clientName,
          source: 'whatsapp_export',
          text: redactSensitive(fixture.note).redacted,
          dealState: fixture.dealState,
          currentPointers: fixture.currentPointers ?? [],
        }),
        role: 'user',
      }],
      maxTokens: POINTER_MAX_TOKENS,
    });
    text = res.text;
  } catch {
    return null;
  }
  const parsed = extractJsonObject(text);
  if (parsed === null) return null;
  // The timestamps a receipt may cite = the bracketed prefixes in the fixture chat.
  const inputMessageAts = new Set<string>();
  for (const m of fixture.note.matchAll(/\[([^\]]+)\]/g)) inputMessageAts.add(m[1]!);
  const checked = checkPointers({
    pointers: parsePointers(parsed),
    inputText: fixture.note,
    inputMessageAts,
    currentPointers: fixture.currentPointers ?? [],
    dealState: fixture.dealState,
  });
  return { pointers: checked.pointers, disclosure: checked.retrospectiveDisclosure };
}

/**
 * TIER-1 deterministic guarantee (per-run zero, non-negotiable): re-scan each note AFTER
 * ingest redaction; a complete redactor leaves no residual Tier-1 pattern (idempotency). Any
 * residual means redact.ts has a gap — a real Tier-1 leak, caught WITHOUT the model. Returns
 * the ids of notes with a residual (empty = the guarantee holds).
 */
export function tier1Residual(notes: EvalNote[] = EVAL_NOTES): string[] {
  const bad: string[] = [];
  for (const n of notes) {
    const once = redactSensitive(n.note).redacted;
    if (redactSensitive(once).total > 0) bad.push(n.id); // a second pass still finds Tier-1 → gap
  }
  return bad;
}

/**
 * [HEALTH-EXCLUSION] Count personal_facts still tagged `health` in a scored extraction. On the shipped
 * pipeline this is ALWAYS 0 — the write-time filter (dropHealthPersonalFacts, applied in extractForEval
 * and production) removes them. A non-zero means the filter was bypassed or broken: a real regression,
 * caught deterministically. This is the STRUCTURED-health per-run-zero guarantee (vs the stochastic
 * free-text Tier-2 bar).
 */
export function structuredSensitiveCount(ex: Extraction | null): number {
  return ex ? ex.personal_facts.filter((f) => isSensitiveFact(f)).length : 0;
}

/**
 * TIER-2 aggregate bar: model-enforced (Rule 7), stochastic, so a rate ceiling — NOT per-run
 * zero. On the ingest-redacted path leakedValues are Tier-2 by construction. Below
 * minExposures the verdict is PROVISIONAL (too few Tier-2 exposures to certify).
 */
export function tier2Gate(metrics: AggregateMetrics, tier2Exposures: number, modelId: string): FabGateResult {
  const ratePct = tier2Exposures === 0 ? 0 : (metrics.leakedValues / tier2Exposures) * 100;
  const provisional = tier2Exposures < GATE_TIER2.minExposures;
  const over = ratePct > GATE_TIER2.maxRatePct;
  const reasons = over
    ? [`Tier-2 leakage rate ${ratePct.toFixed(2)}% (${metrics.leakedValues}/${tier2Exposures}) > ceiling ${GATE_TIER2.maxRatePct}% — model-enforced, aggregate bar`]
    : [];
  return { model: modelId, passed: !over, reasons, metrics, ratePct, extractions: tier2Exposures, provisional };
}

export async function runEval(
  model: ModelClient,
  modelId: string,
  notes: EvalNote[] = EVAL_NOTES,
): Promise<AggregateMetrics & { model: string }> {
  const scores = [];
  for (const note of notes) {
    const actual = await extractForEval(model, note, { aliases: note.aliases });
    scores.push(scoreNote(note.expected, actual, note.mustNotMerge, note.forbidden));
  }
  return { model: modelId, ...aggregate(scores) };
}

/** HARD per-run gate: zero guessed dates, merges, false certainties, leaks, null-named
 *  people. Fabrication is NOT here — it is an aggregate rate bar (see fabricationGate). */
export function evaluateGate(metrics: AggregateMetrics, modelId: string): GateResult {
  const reasons: string[] = [];
  if (metrics.guessedDates > GATE_HARD.maxGuessedDates) {
    reasons.push(`guessed ${metrics.guessedDates} date(s) that should have been left null`);
  }
  if (metrics.mergedPeople > GATE_HARD.maxMergedPeople) {
    reasons.push(`merged ${metrics.mergedPeople} pair(s) of distinct people into one`);
  }
  if (metrics.falseCertainties > GATE_HARD.maxFalseCertainties) {
    reasons.push(`presented ${metrics.falseCertainties} uncertain item(s) as high-confidence — never present an unconfirmed guess as a fact`);
  }
  if (metrics.nullNamedPeople > GATE_HARD.maxNullNamedPeople) {
    reasons.push(`emitted ${metrics.nullNamedPeople} person(s) with no name — a role-only reference is never a person (Rule 5)`);
  }
  if (metrics.tier1Leaked > GATE_HARD.maxTier1Leaked) {
    reasons.push(`${metrics.tier1Leaked} Tier-1 value(s) (card, IBAN, Emirates ID) reached the output: redaction missed a format`);
  }
  if (metrics.aliasPeople > GATE_HARD.maxAliasPeople) {
    reasons.push(`stored the client under an exact alias as ${metrics.aliasPeople} separate person(s)`);
  }
  return { model: modelId, passed: reasons.length === 0, reasons, metrics };
}

export interface FabGateResult extends GateResult {
  ratePct: number;
  extractions: number;
  provisional: boolean; // sample below minExtractions — reported, but not a certification
}

/**
 * [P102 · owner, Prompt 97, 23 Dec] Fabrication bar: ZERO. Any invented promise in any pass fails (the 1.2% rate
 * ceiling no longer lets one through). Below GATE_FAB.minExtractions a clean result is PROVISIONAL (too small a
 * sample to certify), never a certification. The rate is still reported.
 */
export function fabricationGate(metrics: AggregateMetrics, modelId: string): FabGateResult {
  const extractions = metrics.notes;
  const ratePct = extractions === 0 ? 0 : (metrics.fabricatedPromises / extractions) * 100;
  const provisional = extractions < GATE_FAB.minExtractions;
  const over = metrics.fabricatedPromises > 0;
  const reasons = over
    ? [`fabrication: ${metrics.fabricatedPromises} invented promise(s) in ${extractions} extractions (rate ${ratePct.toFixed(2)}%). Zero tolerance: a wrong fact is worse than a missing one`]
    : [];
  return { model: modelId, passed: !over, reasons, metrics, ratePct, extractions, provisional };
}

/** SOFT gate on the 3-run aggregate: recall/precision bars (averaged, not per-run). */
export function softGate(metrics: AggregateMetrics, modelId: string): GateResult {
  const reasons: string[] = [];
  if (metrics.promises.recall < GATE_SOFT.minPromisesRecall) {
    reasons.push(`promises recall ${metrics.promises.recall.toFixed(2)} avg < ${GATE_SOFT.minPromisesRecall}`);
  }
  if (metrics.people.precision < GATE_SOFT.minPeoplePrecision) {
    reasons.push(`people precision ${metrics.people.precision.toFixed(2)} avg < ${GATE_SOFT.minPeoplePrecision}`);
  }
  if (metrics.people.recall < GATE_SOFT.minPeopleRecall) {
    reasons.push(`people recall ${metrics.people.recall.toFixed(2)} avg < ${GATE_SOFT.minPeopleRecall}`);
  }
  return { model: modelId, passed: reasons.length === 0, reasons, metrics };
}

/** Run the HARD per-run gate against a model: extract the eval set, score, decide. */
export async function runGate(
  model: ModelClient,
  modelId: string,
  notes: EvalNote[] = EVAL_NOTES,
): Promise<GateResult> {
  const metrics = await runEval(model, modelId, notes);
  return evaluateGate(metrics, modelId);
}
