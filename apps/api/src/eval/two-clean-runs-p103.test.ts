import { describe, it, expect } from 'vitest';
import { decideDeploy, CLEAN_RUNS_AFTER_FAIL, type DeployLedgerEntry } from './deploy-decision.js';

// [P103 · owner, 23 Dec] After a failed gate, two clean runs in a row are needed before it counts as a pass. A single
// clean re-run is not enough. A run is a scored gate run: a verdict carried forward from an ancestor is not a run.
type V = Extract<DeployLedgerEntry, { type: 'verdict' }>;
const A = 'a'.repeat(40);
const B = 'b'.repeat(40);
const OLD = 'c'.repeat(40);
const t = (h: number): string => `2026-12-23T${String(h).padStart(2, '0')}:00:00Z`;
const v = (sha: string, hour: number, over: Partial<V> & { inheritedFrom?: string } = {}): V =>
  ({ type: 'verdict', sha, runId: String(hour), attempt: 1, at: t(hour), mode: 'normal', deployGate: 'PASS', certification: 'PROVISIONAL', counters: {}, ...over });
const failed = (sha: string, hour: number, over: Partial<V> = {}): V => v(sha, hour, { deployGate: 'FAIL', certification: 'FAIL', ...over });
const green = (sha: string): DeployLedgerEntry => ({ type: 'ci_green', sha, runId: '1', at: t(23) });
const auto = (sha: string, ledger: DeployLedgerEntry[]) => decideDeploy({ policy: 'provisional-ok', emailConfigured: true, trigger: 'auto', sha, ciConclusion: 'success', ledger });

describe('[P103] two clean runs in a row after a failed gate', () => {
  it('the rule is two', () => expect(CLEAN_RUNS_AFTER_FAIL).toBe(2));

  it('no failure on record: one clean run is a pass, as before', () => {
    expect(auto(A, [v(A, 1)]).allow).toBe(true);
  });
  it('NEGATIVE: one clean re-run of the same commit after a failure is not a pass', () => {
    const d = auto(A, [failed(A, 1), v(A, 2, { attempt: 2 })]);
    expect(d.allow).toBe(false);
    expect(d.reason).toMatch(/1 of 2 clean runs/);
    expect(d.reason).toMatch(/one more clean run/i);
  });
  it('two clean runs in a row after the failure are a pass', () => {
    expect(auto(A, [failed(A, 1), v(A, 2, { attempt: 2 }), v(A, 3, { attempt: 3 })]).allow).toBe(true);
  });
  it('NEGATIVE: clean, failed, clean is not two in a row', () => {
    const d = auto(A, [failed(A, 1), v(A, 2, { attempt: 2 }), failed(A, 3, { attempt: 3 }), v(A, 4, { attempt: 4 })]);
    expect(d.allow).toBe(false);
    expect(d.reason).toMatch(/1 of 2 clean runs/);
  });
  it('NEGATIVE: a new commit after a failed gate also needs two clean runs (a fix is not taken on one run)', () => {
    expect(auto(B, [failed(A, 1), v(B, 2)]).allow).toBe(false);
    expect(auto(B, [failed(A, 1), v(B, 2), v(B, 3, { attempt: 2 })]).allow).toBe(true);
  });
  it('NEGATIVE: a failed full certification followed by one clean certification is not a pass', () => {
    const ledger = [failed(A, 1, { mode: 'full-cert', certFingerprint: 'f' }), v(A, 2, { attempt: 2, mode: 'full-cert', certification: 'PASS', certFingerprint: 'f' })];
    const d = decideDeploy({ policy: 'pass-required', emailConfigured: true, trigger: 'auto', sha: A, ciConclusion: 'success', ledger, certFingerprint: 'f' });
    expect(d.allow).toBe(false);
    expect(d.reason).toMatch(/1 of 2 clean runs/);
  });
  it('a deploy-gate FAIL that is not a certification FAIL (a hard rule, a tip case) is a failed gate too', () => {
    expect(auto(A, [v(A, 1, { deployGate: 'FAIL' }), v(A, 2, { attempt: 2 })]).allow).toBe(false);
  });
  it('NEGATIVE: a verdict carried forward from an ancestor is not a clean run', () => {
    const ledger = [failed(A, 1), v(A, 2, { attempt: 2 }), v(B, 3, { inheritedFrom: A })];
    expect(auto(B, ledger).allow).toBe(false);
    expect(auto(B, [...ledger, v(B, 4, { attempt: 2 })]).allow).toBe(true);
  });
  it('the same CERT_SURFACE counts; a failure on another surface does not [P55-1 stands]', () => {
    const run = (fp: string) => decideDeploy({ policy: 'provisional-ok', emailConfigured: true, trigger: 'auto', sha: B, ciConclusion: 'success', certFingerprint: 'f',
      ledger: [failed(A, 1, { certFingerprint: fp }), v(B, 2, { certFingerprint: 'f' })] });
    expect(run('f').allow).toBe(false);
    expect(run('other').allow).toBe(true);
  });
  it('a commit whose own verdict is older than the failure is not held back (a rollback stays possible)', () => {
    const ledger = [v(OLD, 1), green(OLD), failed(A, 2)];
    expect(decideDeploy({ policy: 'provisional-ok', emailConfigured: true, trigger: 'manual', sha: OLD, ledger }).allow).toBe(true);
  });
  it('NEGATIVE: a manual deploy of the commit that has one clean run after a failure is refused', () => {
    const ledger = [failed(A, 1), v(A, 2, { attempt: 2 }), green(A)];
    expect(decideDeploy({ policy: 'provisional-ok', emailConfigured: true, trigger: 'manual', sha: A, ledger }).allow).toBe(false);
  });
  it('the failed run itself is still refused for its own reason', () => {
    expect(auto(A, [failed(A, 1)]).reason).toMatch(/certification FAIL/i);
  });
  it('a forced deploy is not changed by this rule', () => {
    const d = decideDeploy({ policy: 'provisional-ok', emailConfigured: true, trigger: 'manual', sha: A, ledger: [failed(A, 1), v(A, 2, { attempt: 2 })], force: true, reason: 'owner decision, recorded', actor: 'owner', now: t(5), runId: '9' });
    expect(d.allow).toBe(true);
  });
});
