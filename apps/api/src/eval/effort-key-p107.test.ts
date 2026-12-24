import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { parseFabLedger, poolFabWindow, freshWindowPlan, fabRecordLine, fabStartedLine, LedgerUnreadable, type FabLedgerRecord, type FabWindowKey } from './fab-window.js';
import { gateEffort, gateWindowKey } from './fab-started.js';
import { loadConfig } from '../config.js';

/**
 * [P107 · owner, Prompt 100, 24 Dec] "A change to the effort setting alone now forces a full certification, the same
 * as a change of model." The effort is part of the gate's window key. Records written before this rule carry no
 * effort: for Sonnet 5.6 they were all run at medium (the only effort CI has ever run it at), so they read as medium;
 * for any other model they read as "default", which no explicit effort matches (fail closed: certify again).
 */
const key: FabWindowKey = { promptVersion: 'tovira-extract-v0.9.7', model: 'claude-sonnet-5-6', effort: 'medium', fingerprint: 'fp-A', certFingerprint: 'cert-A' };
const rec = (o: Partial<FabLedgerRecord> = {}): FabLedgerRecord => ({ type: 'run', sha: 'abc', at: '2026-12-23T12:00:00Z', runId: '1', attempt: 1, extractions: 975, fabricated: 0, ...key, ...o });
const legacy = (o: Partial<FabLedgerRecord> = {}): FabLedgerRecord => { const r = rec(o); delete (r as { effort?: string }).effort; return r; };
const ledger = (lines: string[]) => [JSON.stringify({ type: 'genesis', createdAt: '2026-10-18T00:00:00Z' }), ...lines].join('\n') + '\n';

describe('[P107] the effort is part of what the gate certifies', () => {
  it('the same model at the same effort: an ordinary gate', () => {
    expect(freshWindowPlan([rec()], key).mode).toBe('normal');
  });
  it('NEGATIVE: the same model at another effort is a full certification, as a change of model is', () => {
    expect(freshWindowPlan([rec()], { ...key, effort: 'high' })).toEqual({ mode: 'full-cert', sameKeyExtractions: 0 });
    expect(freshWindowPlan([rec()], { ...key, effort: 'low' }).mode).toBe('full-cert');
    expect(freshWindowPlan([rec()], { ...key, model: 'claude-sonnet-5-7' }).mode).toBe('full-cert');
  });
  it('NEGATIVE: runs at another effort are never pooled into this window', () => {
    const w = poolFabWindow([rec({ effort: 'high', fabricated: 3 }), rec({ sha: 'def' })], key, { extractions: 225, fabricated: 0 }, 960);
    expect(w).toMatchObject({ runs: 2, extractions: 1200, fabricated: 0 });
  });
  it('a record from before the rule, on Sonnet 5.6, reads as medium (no new certification today)', () => {
    expect(freshWindowPlan([legacy()], key).mode).toBe('normal');
    expect(freshWindowPlan([legacy()], { ...key, effort: 'high' }).mode).toBe('full-cert');
  });
  it('NEGATIVE: a record from before the rule on any other model reads as "default", which no explicit effort matches', () => {
    const k = { ...key, model: 'claude-sonnet-5-5' };
    expect(freshWindowPlan([legacy({ model: 'claude-sonnet-5-5' })], k).mode).toBe('full-cert');
    // a model that takes no effort is keyed "default", and its old records still count
    const s5 = { ...key, model: 'claude-sonnet-5', effort: 'default' };
    expect(freshWindowPlan([legacy({ model: 'claude-sonnet-5' })], s5).mode).toBe('normal');
  });
  it('a code-only change at the same effort still refills; it is not a certification', () => {
    expect(freshWindowPlan([rec()], { ...key, fingerprint: 'fp-B' }).mode).toBe('refill');
  });
});

describe('[P107] the ledger lines', () => {
  it('a run line and a started line carry the effort and round-trip', () => {
    const r = rec({ runId: '7' });
    expect(JSON.parse(fabRecordLine(r)).effort).toBe('medium');
    expect(parseFabLedger(ledger([fabRecordLine(r).trim()]))).toEqual([r]);
    const s = { type: 'started' as const, sha: 'abc', at: '2026-12-24T09:00:00Z', runId: '8', attempt: 1, ...key };
    expect(JSON.parse(fabStartedLine(s)).effort).toBe('medium');
    expect(parseFabLedger(ledger([fabStartedLine(s).trim()]))).toEqual([s]);
  });
  it('a line from before the rule (no effort) is still readable', () => {
    expect(parseFabLedger(ledger([JSON.stringify(legacy())]))).toHaveLength(1);
  });
  it('NEGATIVE: an effort that is not a word is unreadable (fail closed)', () => {
    expect(() => parseFabLedger(ledger([JSON.stringify({ ...rec(), effort: 3 })]))).toThrow(LedgerUnreadable);
    expect(() => parseFabLedger(ledger([JSON.stringify({ ...rec(), effort: '' })]))).toThrow(LedgerUnreadable);
  });
});

describe('[P107] the key the gate builds', () => {
  const cfg = (env: Record<string, string>) => loadConfig({ DATABASE_URL: 'postgres://x:x@localhost/x', MODEL_PROVIDER: 'anthropic', ...env } as NodeJS.ProcessEnv);
  it('names the effort the model is really sent', () => {
    expect(gateEffort(cfg({ MODEL_EXTRACT: 'claude-sonnet-5-6', EFFORT_EXTRACT: 'medium' }))).toBe('medium');
    expect(gateEffort(cfg({ MODEL_EXTRACT: 'claude-sonnet-5-6', EFFORT_EXTRACT: 'high' }))).toBe('high');
    expect(gateWindowKey('claude-sonnet-5-6', 'high').effort).toBe('high');
  });
  it('a model that takes no effort is "default", whatever the setting says', () => {
    expect(gateEffort(cfg({ MODEL_EXTRACT: 'claude-sonnet-5', EFFORT_EXTRACT: 'high' }))).toBe('default');
  });
});

describe('[P107] the gate certifies what production runs', () => {
  const ecs = readFileSync(new URL('../../../../infra/terraform/ecs.tf', import.meta.url), 'utf8');
  const prod = { model: /name\s*=\s*"MODEL_EXTRACT",\s*value\s*=\s*"([^"]+)"/.exec(ecs)?.[1], effort: /name\s*=\s*"EFFORT_EXTRACT",\s*value\s*=\s*"([^"]+)"/.exec(ecs)?.[1] };
  it.each(['ci.yml', 'extraction-gate.yml'])('every gate step in %s names the model and the effort in the production settings', (f) => {
    const yml = readFileSync(new URL(`../../../../.github/workflows/${f}`, import.meta.url), 'utf8');
    const models = [...yml.matchAll(/^\s*MODEL_EXTRACT:\s*(\S+)/gm)].map((m) => m[1]);
    const efforts = [...yml.matchAll(/^\s*EFFORT_EXTRACT:\s*(\S+)/gm)].map((m) => m[1]);
    expect(prod.model).toBeTruthy(); expect(prod.effort).toBeTruthy();
    expect(models.length).toBeGreaterThan(0);
    expect(efforts).toHaveLength(models.length);
    expect(new Set(models)).toEqual(new Set([prod.model]));
    expect(new Set(efforts)).toEqual(new Set([prod.effort]));
  });
});
