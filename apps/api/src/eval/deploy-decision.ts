import type { DeployLedgerEntry, ForcedDeployRecord, VerdictRecord } from './deploy-ledger.js';
export type { DeployLedgerEntry } from './deploy-ledger.js';

/**
 * [P52 · owner] Whether a commit may deploy. Pure: deploy.yml's decide job feeds it the ledger and the trigger, and both
 * the api and the web job depend on its answer, so neither half ever moves on a refusal.
 *
 *  auto (after CI)   CI green, and the commit's latest gate verdict is a deploy-gate PASS with no certification FAIL.
 *  manual            the commit has a CI-green record and no certification FAIL. A commit from before the ledger
 *                    existed is checked against GitHub's CI result instead (legacyCiGreen), unless the ledger holds a
 *                    FAIL for it. A rollback to an older green commit is therefore allowed.
 *  forced            any commit, with a reason (10+ characters); recorded (who, when, why) and emailed to ADMIN_EMAILS,
 *                    so it needs both email secrets. A failed email refuses the deploy.
 *  policy            'provisional-ok' lets PROVISIONAL through. 'pass-required' [P56-1 · owner] lets a PROVISIONAL commit
 *                    through only when the latest full certification of its CERT_SURFACE is a PASS (an ordinary 3-run
 *                    gate can never certify on its own); a FAIL is always refused.
 *  after a failure   [P103 · owner, 23 Dec] After a failed gate, two clean runs in a row are needed before it counts as
 *                    a pass. A single clean re-run is not enough. See twoCleanRunsBlock below.
 */
export interface DecideInput {
  trigger: 'auto' | 'manual';
  sha: string;
  ledger: DeployLedgerEntry[];
  policy: 'provisional-ok' | 'pass-required';
  ciConclusion?: string;
  legacyCiGreen?: boolean;
  force?: boolean;
  reason?: string;
  actor?: string;
  now?: string;
  runId?: string;
  emailConfigured: boolean;
  /** [P55-1] the target commit's CERT_SURFACE fingerprint (computed from git by the decide job) */
  certFingerprint?: string;
  /** [P55-1] fingerprints for verdicts written before they were recorded, by sha (computed from git) */
  certOf?: Record<string, string>;
}
export interface Decision { allow: boolean; reason: string; forced?: ForcedDeployRecord }

const MIN_REASON = 10;

function latestVerdict(ledger: DeployLedgerEntry[], sha: string): VerdictRecord | undefined {
  return ledger
    .filter((e): e is VerdictRecord => e.type === 'verdict' && e.sha === sha)
    .sort((a, b) => (a.at === b.at ? a.attempt - b.attempt : a.at < b.at ? -1 : 1))
    .at(-1);
}

function verdictAllows(v: VerdictRecord, i: DecideInput): Decision {
  if (v.certification === 'FAIL') return { allow: false, reason: `certification FAIL for ${v.sha.slice(0, 7)} (run ${v.runId}/${v.attempt})` };
  if (v.deployGate !== 'PASS') return { allow: false, reason: `deploy gate FAIL for ${v.sha.slice(0, 7)} (run ${v.runId}/${v.attempt})` };
  if (v.certification === 'PROVISIONAL' && i.policy === 'pass-required') {
    // [P56-1 · owner] backed only by the LATEST full certification of the same CERT_SURFACE, and only when it passed
    const c = i.certFingerprint ? latestCertification(i.ledger, i.certFingerprint, i.certOf) : undefined;
    if (c?.certification === 'PASS') return { allow: true, reason: `gate PASS, certification PROVISIONAL (${v.mode}, run ${v.runId}/${v.attempt}), backed by the PASS certification of ${c.sha.slice(0, 7)} (run ${c.runId}/${c.attempt}) of the same CERT_SURFACE` };
    const why = !i.certFingerprint ? 'its CERT_SURFACE fingerprint could not be computed'
      : !c ? 'no certification of its CERT_SURFACE is on record'
      : `the latest certification of its CERT_SURFACE (${c.sha.slice(0, 7)}, run ${c.runId}/${c.attempt}) is ${c.certification}`;
    return { allow: false, reason: `certification PROVISIONAL for ${v.sha.slice(0, 7)}, and the policy requires PASS: ${why}` };
  }
  return { allow: true, reason: `gate ${v.deployGate}, certification ${v.certification} (${v.mode}, run ${v.runId}/${v.attempt})` };
}

const fpOf = (v: VerdictRecord, certOf: Record<string, string> = {}): string | undefined => v.certFingerprint ?? certOf[v.sha];
const byTime = (a: VerdictRecord, b: VerdictRecord) => (a.at === b.at ? a.attempt - b.attempt : a.at < b.at ? -1 : 1);

/** [P55-1] The latest full certification of this CERT_SURFACE, or undefined when none is on record. */
function latestCertification(ledger: DeployLedgerEntry[], fp: string, certOf?: Record<string, string>): VerdictRecord | undefined {
  return ledger.filter((e): e is VerdictRecord => e.type === 'verdict' && e.mode === 'full-cert' && fpOf(e, certOf) === fp).sort(byTime).at(-1);
}

/** [P55-1] The gate side: a surface whose latest certification failed is certified again (not an ordinary 3-run gate),
 *  otherwise a later certification could never happen without editing a surface. */
export function mustRecertify(ledger: DeployLedgerEntry[], certFingerprint: string): boolean {
  return latestCertification(ledger, certFingerprint)?.certification === 'FAIL';
}

/** [P55-1] Refuse while the latest certification of the target's CERT_SURFACE failed (or, under pass-required, did not pass). */
function certificationBlocks(i: DecideInput): Decision | null {
  if (!i.certFingerprint) {
    const anyFailed = i.ledger.some((e) => e.type === 'verdict' && e.mode === 'full-cert' && e.certification === 'FAIL');
    return anyFailed ? { allow: false, reason: `the CERT_SURFACE fingerprint of ${i.sha.slice(0, 7)} could not be computed, and a failed certification is on record: refusing (closed)` } : null;
  }
  const c = latestCertification(i.ledger, i.certFingerprint, i.certOf);
  if (!c) return null;
  if (c.certification === 'FAIL') return { allow: false, reason: `the latest certification of this CERT_SURFACE (${c.sha.slice(0, 7)}, run ${c.runId}/${c.attempt}) FAILED; a later certification must pass before it deploys` };
  if (c.certification === 'PROVISIONAL' && i.policy === 'pass-required') return { allow: false, reason: `the latest certification of this CERT_SURFACE (${c.sha.slice(0, 7)}) is PROVISIONAL, and the policy requires PASS` };
  return null;
}

/**
 * [P103 · owner, Prompt 97 follow-up, 23 Dec] THE RULE: after a failed gate, two clean runs in a row are needed before
 * it counts as a pass. A single clean re-run is not enough.
 *  - A failed gate is any scored gate run whose deploy gate or certification is FAIL (an invented promise, any hard
 *    rule, a soft bar, a tip case), on any commit of the same CERT_SURFACE. Another surface's failure does not count
 *    [P55-1 stands]; when this commit's surface cannot be computed, every failure counts (closed).
 *  - A clean run is a scored gate run with neither. A full certification is one run. A verdict carried forward from an
 *    ancestor (inheritedFrom) is not a run: nothing was scored.
 *  - The rule holds back every commit whose own verdict is at or after the failure, so a fix pushed as a new commit
 *    needs two clean runs as well. A commit whose verdict is older than the failure is untouched (a rollback).
 *  - A forced deploy is unchanged: it is recorded and emailed as before.
 * The second run is a re-run of the gate job in CI on the same commit (one ordinary gate).
 */
export const CLEAN_RUNS_AFTER_FAIL = 2;
const isFailedGate = (v: VerdictRecord): boolean => v.deployGate !== 'PASS' || v.certification === 'FAIL';
const isScoredRun = (v: VerdictRecord): boolean => !(v as VerdictRecord & { inheritedFrom?: string }).inheritedFrom;

function twoCleanRunsBlock(i: DecideInput): Decision | null {
  const own = latestVerdict(i.ledger, i.sha);
  if (!own) return null;
  const sameSurface = (e: VerdictRecord): boolean => !i.certFingerprint || fpOf(e, i.certOf) === i.certFingerprint;
  const scored = i.ledger.filter((e): e is VerdictRecord => e.type === 'verdict' && isScoredRun(e) && sameSurface(e)).sort(byTime);
  const lastFail = scored.map(isFailedGate).lastIndexOf(true);
  if (lastFail < 0) return null;
  const failed = scored[lastFail]!;
  if (byTime(own, failed) < 0) return null; // this commit's verdict is older than the failure
  const clean = scored.length - 1 - lastFail; // every scored run after the latest failure is clean, so they are in a row
  if (clean >= CLEAN_RUNS_AFTER_FAIL) return null;
  const more = CLEAN_RUNS_AFTER_FAIL - clean;
  return { allow: false, reason: `the gate failed on ${failed.sha.slice(0, 7)} (run ${failed.runId}/${failed.attempt}), and ${clean} of ${CLEAN_RUNS_AFTER_FAIL} clean runs in a row have followed it: ${more === 1 ? 'one more clean run is' : `${more} more clean runs are`} needed before this counts as a pass (re-run the gate job)` };
}

export function decideDeploy(i: DecideInput): Decision {
  if (i.force) {
    if (i.trigger !== 'manual') return { allow: false, reason: 'force is only for a manual deploy' };
    const reason = (i.reason ?? '').trim();
    if (reason.length < MIN_REASON) return { allow: false, reason: `a forced deploy needs a reason (at least ${MIN_REASON} characters)` };
    if (!i.emailConfigured) return { allow: false, reason: 'a forced deploy emails ADMIN_EMAILS: set the RESEND_API_KEY and ADMIN_EMAILS secrets first' };
    if (!i.actor || !i.now || !i.runId) return { allow: false, reason: 'a forced deploy must record who and when' };
    return { allow: true, reason: `FORCED by ${i.actor}: ${reason}`, forced: { type: 'forced_deploy', sha: i.sha, actor: i.actor, at: i.now, reason, runId: i.runId } };
  }
  // the commit's own verdict speaks first; then [P55-1] its CERT_SURFACE's latest certification
  const own = decideOwn(i);
  if (!own.allow) return own;
  return certificationBlocks(i) ?? twoCleanRunsBlock(i) ?? own;
}

function decideOwn(i: DecideInput): Decision {
  const v = latestVerdict(i.ledger, i.sha);
  if (i.trigger === 'auto') {
    if (i.ciConclusion !== 'success') return { allow: false, reason: `CI did not succeed (${i.ciConclusion ?? 'unknown'})` };
    if (!v) return { allow: false, reason: `no gate verdict recorded for ${i.sha.slice(0, 7)} (the gate was skipped or stopped before scoring)` };
    return verdictAllows(v, i);
  }
  const known = i.ledger.some((e) => e.sha === i.sha);
  if (!known) {
    return i.legacyCiGreen
      ? { allow: true, reason: `${i.sha.slice(0, 7)} predates the deploy ledger; GitHub shows its CI green` }
      : { allow: false, reason: `${i.sha.slice(0, 7)} is not green: no CI-green record, and GitHub shows no successful CI run` };
  }
  if (v && v.certification === 'FAIL') return verdictAllows(v, i);
  if (!i.ledger.some((e) => e.type === 'ci_green' && e.sha === i.sha)) return { allow: false, reason: `${i.sha.slice(0, 7)} is not green: no CI-green record` };
  if (!v) return { allow: false, reason: `no gate verdict recorded for ${i.sha.slice(0, 7)}` };
  return verdictAllows(v, i);
}

type FetchFn = (url: string, init: { method: string; headers: Record<string, string>; body: string }) => Promise<Response>;

/** Email ADMIN_EMAILS about a forced deploy, through Resend, from hello@tovira.io. Throws when the send fails. */
export async function sendForceEmail(fetchFn: FetchFn, apiKey: string, adminEmails: string, f: ForcedDeployRecord, repo: string): Promise<void> {
  const to = adminEmails.split(',').map((e) => e.trim()).filter((e) => e.includes('@'));
  if (to.length === 0) throw new Error('ADMIN_EMAILS has no address');
  const text = [
    `A deploy of Tovira was forced past the release checks.`,
    ``,
    `Commit: ${f.sha.slice(0, 7)} (${f.sha})`,
    `By: ${f.actor}`,
    `When: ${f.at}`,
    `Reason: ${f.reason}`,
    `Run: https://github.com/${repo}/actions/runs/${f.runId}`,
  ].join('\n');
  const res = await fetchFn('https://api.resend.com/emails', {
    method: 'POST',
    headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
    body: JSON.stringify({ from: 'Tovira <hello@tovira.io>', to, subject: `Forced deploy: ${f.sha.slice(0, 7)} by ${f.actor}`, text }),
  });
  if (!res.ok) throw new Error(`the forced-deploy email was not sent (Resend ${res.status})`);
}
