import { describe, it, expect } from 'vitest';
import { fabWindowVerdict, formatThisRun, formatPooled } from './fab-window.js';
import { fabricationGate, GATE_FAB } from './gate.js';

/**
 * [P102 · owner, Prompt 97, 23 Dec] GATE RULE: an invented promise in any pass fails the gate. Zero, not a rate.
 * This replaces the 3% single-run tripwire. The sample rule stays: below 960 pooled extractions a clean run is
 * PROVISIONAL, never a pass. The pooled 1.2% ceiling stays as a second net (it can only be met by failed runs).
 */
const clean = { notes: 0, fabricatedPromises: 0 } as unknown as Parameters<typeof fabricationGate>[0];

describe('[P102] zero invented promises', () => {
  it('one invented promise in a gate fails it, whatever the pooled window says (1 of 225)', () => {
    const v = fabWindowVerdict({ current: { extractions: 225, fabricated: 1 }, pooled: { runs: 5, extractions: 1125, fabricated: 1, filled: true } });
    expect(v.status).toBe('fail');
    expect(v.reasons.join(' ')).toMatch(/invented 1 promise.*zero/i);
  });
  it('one invented promise fails a gate whose window is still filling: fail, not provisional', () => {
    expect(fabWindowVerdict({ current: { extractions: 225, fabricated: 1 }, pooled: { runs: 1, extractions: 225, fabricated: 1, filled: false } }).status).toBe('fail');
  });
  it('one invented promise fails the full certification (1 of 975)', () => {
    expect(fabWindowVerdict({ current: { extractions: 975, fabricated: 1 }, pooled: { runs: 1, extractions: 975, fabricated: 1, filled: true } }).status).toBe('fail');
    const g = fabricationGate({ ...clean, notes: 975, fabricatedPromises: 1 }, 'm');
    expect(g.passed).toBe(false);
    expect(g.reasons.join(' ')).toMatch(/zero/i);
  });
  it('a clean gate over a full window passes', () => {
    expect(fabWindowVerdict({ current: { extractions: 225, fabricated: 0 }, pooled: { runs: 5, extractions: 1125, fabricated: 0, filled: true } }).status).toBe('pass');
    const g = fabricationGate({ ...clean, notes: GATE_FAB.minExtractions, fabricatedPromises: 0 }, 'm');
    expect(g).toMatchObject({ passed: true, provisional: false });
  });
  it('NEGATIVE (kept): a clean gate on a small sample is provisional, never a pass', () => {
    expect(fabWindowVerdict({ current: { extractions: 225, fabricated: 0 }, pooled: { runs: 2, extractions: 450, fabricated: 0, filled: false } }).status).toBe('provisional');
    expect(fabricationGate({ ...clean, notes: 225, fabricatedPromises: 0 }, 'm')).toMatchObject({ passed: true, provisional: true });
  });
  it('kept: a clean run still fails while the pooled window is over 1.2%, and while a started run never reported', () => {
    expect(fabWindowVerdict({ current: { extractions: 225, fabricated: 0 }, pooled: { runs: 5, extractions: 1125, fabricated: 14, filled: true } }).status).toBe('fail');
    expect(fabWindowVerdict({ current: { extractions: 225, fabricated: 0 }, pooled: { runs: 5, extractions: 1125, fabricated: 0, filled: true, unreported: [{ runId: '9', attempt: 1, sha: 'abcdefg1' }] } }).status).toBe('fail');
  });
  it('the log line says what happened', () => {
    expect(formatThisRun(0, 225)).toBe('fabricated promises: 0/225 (0.00%): none (zero tolerance)');
    expect(formatThisRun(1, 225)).toBe('fabricated promises: 1/225 (0.44%): FAIL, zero tolerance, any invented promise fails the gate');
    expect(formatPooled({ runs: 5, extractions: 1125, fabricated: 0, filled: true })).toBe('pooled 0/1,125 (0.00%) over 5 runs — PASS');
  });
});
