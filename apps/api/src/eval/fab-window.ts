import { GATE_FAB } from './gate.js';

/**
 * [P25-2/3] The rolling fabrication window — the reason the CI gate can now FAIL on fabrication.
 *
 * The 1.2% ceiling needs ≥ 960 extractions to mean anything (owner ruling, 2 Sep), and one CI gate is 147,
 * so on its own every gate was "provisional" and the bar could never fail. Now every CI gate run — re-runs
 * included — appends a record to an append-only ledger, and the gate POOLS this run with the most recent
 * records that share its prompt version + model + extraction fingerprint until there are ≥ 960 extractions,
 * then fails if the pooled rate is over the ceiling. A change to any of the three starts the window fresh.
 * A single gate over the 3% tripwire fails at once, whatever the window says. The ledger must be readable and
 * start with a genesis line: an empty, missing or corrupt ledger FAILS CLOSED (it never reads as "no data").
 *
 * [P26-3] A gate job also appends a "started" record when it begins. A start with no matching result
 * (same run id + attempt) — a job cancelled or killed before it scored — counts as a FAILURE for as long
 * as it sits inside the pooled window, so cancelling a bad run can never make it disappear.
 */
/**
 * [P102 · owner, Prompt 97, 23 Dec] THE RULE TODAY: an invented promise in any pass fails the gate. Zero, not a rate.
 *  - This run invented one or more promises → FAIL, whatever the window says. (This replaces the 3% single-run
 *    tripwire, under which a gate passed with up to 6 invented promises in 225.)
 *  - This run invented none, but the pooled window holds fewer than 960 extractions → PROVISIONAL, never a pass.
 *  - This run invented none and the window is full → PASS, unless the window is over the 1.2% pooled ceiling (which
 *    only failed runs can now put it over) or holds a run that started and never reported.
 * A failed run stays in the ledger and in the window.
 * [P103 · owner, 23 Dec] After a failed gate, two clean runs in a row are needed before it counts as a pass; a single
 * clean re-run is not enough. That rule is applied where a pass is used, in deploy-decision.ts (twoCleanRunsBlock).
 */
export const FAB_ZERO_TOLERANCE = true;

export interface FabWindowKey {
  promptVersion: string;
  model: string;
  /** [P107 · owner, Prompt 100, 24 Dec] The effort the model is sent ("default" for a model that takes none). A change
   *  to the effort alone is a full certification, the same as a change of model. Absent on lines written before the
   *  rule: read through keyEffort(). */
  effort?: string;
  /** The narrow extraction-code fingerprint — the window key: any change starts a fresh window. */
  fingerprint: string;
  /** [owner ruling 18 Oct] The certification surface (certified prompt + gate + scorer + eval set): a change
   *  here — or to the prompt version / model — makes the next gate run the in-job ≥ 960 full certification. */
  certFingerprint: string;
}
export interface FabLedgerRecord extends FabWindowKey {
  type: 'run';
  sha: string;
  at: string;
  runId: string;
  attempt: number;
  extractions: number;
  fabricated: number;
}
/** [P26-3] Appended when a gate job begins, before any model call. */
export interface FabStartedRecord extends FabWindowKey {
  type: 'started';
  sha: string;
  at: string;
  runId: string;
  attempt: number;
}
export type FabLedgerEntry = FabLedgerRecord | FabStartedRecord;
export interface FabRunRef { runId: string; attempt: number }
export interface FabCount { extractions: number; fabricated: number }
export interface FabWindow extends FabCount { runs: number; filled: boolean; unreported?: Array<FabRunRef & { sha: string }> }
export type FabVerdict = { status: 'pass' | 'fail' | 'provisional'; reasons: string[] };

export class LedgerUnreadable extends Error {}

const isStr = (v: unknown): v is string => typeof v === 'string' && v.length > 0;
const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;

/** Parse the JSONL ledger. Throws LedgerUnreadable on anything it cannot vouch for (fail closed). */
export function parseFabLedger(text: string): FabLedgerEntry[] {
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  if (lines.length === 0) throw new LedgerUnreadable('the fabrication ledger is empty (no genesis line) — failing closed');
  const parse = (l: string, i: number): Record<string, unknown> => {
    try { return JSON.parse(l) as Record<string, unknown>; } catch { throw new LedgerUnreadable(`ledger line ${i + 1} is not valid JSON — failing closed`); }
  };
  if (parse(lines[0]!, 0).type !== 'genesis') throw new LedgerUnreadable('the fabrication ledger has no genesis line — failing closed');
  return lines.slice(1).map((l, i) => {
    const o = parse(l, i + 1);
    const effortOk = o.effort === undefined || isStr(o.effort); // [P107] absent on old lines; never an empty or non-text value
    const keyOk = isStr(o.promptVersion) && isStr(o.model) && isStr(o.fingerprint) && isStr(o.certFingerprint) && effortOk;
    if (o.type === 'started') {
      if (!(isStr(o.sha) && isStr(o.at) && isStr(o.runId) && isCount(o.attempt) && keyOk)) throw new LedgerUnreadable(`ledger line ${i + 2} is not a valid started record — failing closed`);
      return o as unknown as FabStartedRecord;
    }
    const ok = o.type === 'run' && isStr(o.sha) && isStr(o.at) && isStr(o.runId) && isCount(o.attempt) && isCount(o.extractions) && isCount(o.fabricated)
      && keyOk && (o.fabricated as number) <= (o.extractions as number);
    if (!ok) throw new LedgerUnreadable(`ledger line ${i + 2} is not a valid run record — failing closed`);
    return o as unknown as FabLedgerRecord;
  });
}

/** [P26-3] The "started" line CI appends when a gate job begins. */
export function fabStartedLine(r: FabStartedRecord): string {
  const { type, sha, at, runId, attempt, promptVersion, model, effort, fingerprint, certFingerprint } = r;
  return JSON.stringify({ type, sha, at, runId, attempt, promptVersion, model, ...(effort ? { effort } : {}), fingerprint, certFingerprint }) + '\n';
}

/** One ledger line for this run (what CI appends). */
export function fabRecordLine(r: FabLedgerRecord): string {
  const { type, sha, at, runId, attempt, extractions, fabricated, promptVersion, model, effort, fingerprint, certFingerprint } = r;
  return JSON.stringify({ type, sha, at, runId, attempt, extractions, fabricated, promptVersion, model, ...(effort ? { effort } : {}), fingerprint, certFingerprint }) + '\n';
}

/**
 * [P107 · owner] The effort a key or a ledger line stands for. Lines written before the rule carry none: every CI gate
 * on Sonnet 5.6 before it ran at medium (ci.yml, from the commit that introduced the model), so those read as medium
 * and today's window stands. For any other model an old line reads as "default", which no explicit effort matches:
 * the next gate certifies in full (fail closed).
 */
export function keyEffort(k: Pick<FabWindowKey, 'model' | 'effort'>): string {
  return k.effort ?? (k.model.startsWith('claude-sonnet-5-6') ? 'medium' : 'default');
}
const sameModel = (r: FabWindowKey, k: FabWindowKey): boolean => r.model === k.model && keyEffort(r) === keyEffort(k);
const sameKey = (r: FabWindowKey, k: FabWindowKey): boolean =>
  r.promptVersion === k.promptVersion && sameModel(r, k) && r.fingerprint === k.fingerprint && r.certFingerprint === k.certFingerprint;
const sameCertSurface = (r: FabWindowKey, k: FabWindowKey): boolean =>
  r.promptVersion === k.promptVersion && sameModel(r, k) && r.certFingerprint === k.certFingerprint;

export type FreshWindowMode = 'normal' | 'refill' | 'full-cert';
/**
 * [owner ruling, 18 Oct] What this CI gate must do before it runs:
 *  - normal    — the same-key window already holds ≥ min extractions;
 *  - refill    — a code-only change (narrow fingerprint) on a certification surface that has already been
 *                gated: the fresh window refills from ordinary gates (provisional; the 3% tripwire applies);
 *  - full-cert — the prompt version, model, effort [P107], gate code or scorer changed (or the ledger is new): this job runs
 *                the full ≥ min-extraction certification itself.
 */
export function freshWindowPlan(entries: FabLedgerEntry[], key: FabWindowKey, min: number = GATE_FAB.minExtractions): { mode: FreshWindowMode; sameKeyExtractions: number } {
  const records = entries.filter((e): e is FabLedgerRecord => e.type === 'run');
  const sameKeyExtractions = records.filter((r) => sameKey(r, key)).reduce((n, r) => n + r.extractions, 0);
  if (sameKeyExtractions >= min) return { mode: 'normal', sameKeyExtractions };
  return { mode: records.some((r) => sameCertSurface(r, key)) ? 'refill' : 'full-cert', sameKeyExtractions };
}

/** This run + the most recent same-key records (newest first) until ≥ min extractions. Every record counts —
 *  a re-run's failed attempts stay in the window; nothing is skipped or deduplicated. [P26-3] A same-key
 *  "started" record met on the way with no result for its run id + attempt (and not this job's own) is
 *  collected as unreported — the verdict fails on it. */
export function poolFabWindow(entries: FabLedgerEntry[], key: FabWindowKey, current: FabCount, min: number = GATE_FAB.minExtractions, self?: FabRunRef): FabWindow {
  const w: FabWindow = { runs: 1, extractions: current.extractions, fabricated: current.fabricated, filled: current.extractions >= min, unreported: [] };
  const ref = (r: FabRunRef) => `${r.runId}#${r.attempt}`;
  const reported = new Set(entries.filter((e) => e.type === 'run').map(ref));
  for (let i = entries.length - 1; i >= 0 && !w.filled; i--) {
    const r = entries[i]!;
    if (!sameKey(r, key)) continue;
    if (r.type === 'started') {
      const isSelf = self !== undefined && ref(self) === ref(r);
      if (!isSelf && !reported.has(ref(r))) w.unreported!.push({ runId: r.runId, attempt: r.attempt, sha: r.sha });
      continue;
    }
    w.runs += 1;
    w.extractions += r.extractions;
    w.fabricated += r.fabricated;
    w.filled = w.extractions >= min;
  }
  return w;
}

const pct = (f: number, n: number): number => (n === 0 ? 0 : (f / n) * 100);

/** pass / fail / provisional. Provisional is never a pass. [P102 · owner] Any invented promise in this run fails it. */
export function fabWindowVerdict(input: { current: FabCount; pooled: FabWindow; ceilingPct?: number }): FabVerdict {
  const ceiling = input.ceilingPct ?? GATE_FAB.maxRatePct;
  const reasons: string[] = [];
  const f = input.current.fabricated;
  if (f > 0) reasons.push(`this run invented ${f} promise${f === 1 ? '' : 's'} in ${input.current.extractions} extractions. Zero tolerance: any invented promise in any pass fails the gate`);
  const poolRate = pct(input.pooled.fabricated, input.pooled.extractions);
  for (const u of input.pooled.unreported ?? []) reasons.push(`gate run ${u.runId}/${u.attempt} (${u.sha.slice(0, 7)}) started and never reported a result — counts as a failure while it is in the window`);
  if (input.pooled.filled && poolRate > ceiling) reasons.push(`pooled ${input.pooled.fabricated}/${input.pooled.extractions} (${poolRate.toFixed(2)}%) over ${input.pooled.runs} runs — over the ${ceiling}% ceiling`);
  if (reasons.length > 0) return { status: 'fail', reasons };
  return { status: input.pooled.filled ? 'pass' : 'provisional', reasons };
}

const n = (x: number): string => x.toLocaleString('en-US');

/** "fabricated promises: 0/225 (0.00%): none (zero tolerance)" | "… 1/225 (0.44%): FAIL, zero tolerance, …". */
export function formatThisRun(fabricated: number, extractions: number): string {
  const r = pct(fabricated, extractions);
  return `fabricated promises: ${n(fabricated)}/${n(extractions)} (${r.toFixed(2)}%): ${fabricated > 0 ? 'FAIL, zero tolerance, any invented promise fails the gate' : 'none (zero tolerance)'}`;
}

/** "pooled 9/1,029 (0.87%) over 7 runs — PASS" | "… — FAIL (over the 1.2% ceiling)" | "… — provisional (612/960)". */
export function formatPooled(w: FabWindow, ceilingPct: number = GATE_FAB.maxRatePct, min: number = GATE_FAB.minExtractions): string {
  const r = pct(w.fabricated, w.extractions);
  const head = `pooled ${n(w.fabricated)}/${n(w.extractions)} (${r.toFixed(2)}%) over ${w.runs} run${w.runs === 1 ? '' : 's'}`;
  const unreported = w.unreported?.length ?? 0;
  if (unreported > 0) return `${head} — FAIL (${unreported} run${unreported === 1 ? '' : 's'} started and never reported)`;
  if (!w.filled) return `${head} — provisional (${n(w.extractions)}/${n(min)})`;
  return r > ceilingPct ? `${head} — FAIL (over the ${ceilingPct}% ceiling)` : `${head} — PASS`;
}
