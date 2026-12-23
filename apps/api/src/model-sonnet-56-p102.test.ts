import { describe, it, expect, vi, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadConfig } from './config.js';
import { createModelClient, createExtractionModelRouter } from './container.js';
import { AnthropicModelClient } from './adapters/model/anthropic.js';
import { modelCapabilities } from './adapters/model/capabilities.js';
import { AI_PRICES, anthropicCostUsd } from './services/spend/ai-prices.js';

/**
 * [P102 · owner, Prompt 97, 23 Dec] Extraction moves to Claude Sonnet 5.6 at effort MEDIUM.
 * Sonnet 5.6 (platform.claude.com, checked 2026-12-22): effort defaults to medium when none is sent, thinking cannot be
 * turned off, sampling parameters are refused, and it is priced as Sonnet 5 except the cache read ($0.10 per MTok).
 * It has its OWN row so the effort is sent explicitly: without a row it fell under the Sonnet 5 prefix, which sends none.
 */
afterEach(() => vi.unstubAllGlobals());
const root = resolve(__dirname, '../../..');
const read = (p: string) => readFileSync(resolve(root, p), 'utf8');
function bodies(): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [];
  vi.stubGlobal('fetch', vi.fn(async (_u: string, init: RequestInit) => {
    out.push(JSON.parse(String(init.body)));
    return new Response(JSON.stringify({ content: [{ type: 'text', text: '{}' }], usage: { input_tokens: 1, output_tokens: 1 } }), { status: 200 });
  }));
  return out;
}
const msg = { messages: [{ role: 'user' as const, content: 'x' }], temperature: 0 };
const M = 1_000_000;

describe('[P102] Sonnet 5.6 model row', () => {
  it('capabilities: explicit effort, no sampling, thinking cannot be disabled', () => {
    expect(modelCapabilities('claude-sonnet-5-6')).toEqual({ explicitEffort: true, sampling: false, canDisableThinking: false });
  });
  it('NEGATIVE: the Sonnet 5 and Sonnet 5.5 rows are unchanged', () => {
    expect(modelCapabilities('claude-sonnet-5')).toEqual({ explicitEffort: false, sampling: false, canDisableThinking: false });
    expect(modelCapabilities('claude-sonnet-5-5')).toEqual({ explicitEffort: true, sampling: false, canDisableThinking: false });
  });
  it('the request carries the effort, and never a temperature or a thinking switch', async () => {
    const b = bodies();
    await new AnthropicModelClient({ apiKey: 'k', baseUrl: 'http://t', model: 'claude-sonnet-5-6', effort: 'medium', thinking: 'disabled' }).complete(msg);
    expect(b[0]).toMatchObject({ model: 'claude-sonnet-5-6', output_config: { effort: 'medium' } });
    expect(b[0]).not.toHaveProperty('thinking');
    expect(b[0]).not.toHaveProperty('temperature');
  });
  it('NEGATIVE: a 5.6 client with no effort refuses to be built (it would run at the API default, unmeasured)', () => {
    expect(() => new AnthropicModelClient({ apiKey: 'k', baseUrl: 'http://t', model: 'claude-sonnet-5-6' })).toThrow(/effort/);
  });
});

describe('[P102] Sonnet 5.6 price row', () => {
  it('$2 in, $10 out, $2.50 5-minute write, $4 1-hour write, $0.10 read', () => {
    const p = AI_PRICES.anthropic['claude-sonnet-5-6']!;
    expect(p).toBeDefined();
    expect([p.inputPerMTok, p.outputPerMTok, p.cacheWrite5mPerMTok, p.cacheWritePerMTok, p.cacheReadPerMTok]).toEqual([2, 10, 2.5, 4, 0.1]);
  });
  it('a cached read is billed at the 5.6 rate, not the Sonnet 5 fallback', () => {
    expect(anthropicCostUsd('claude-sonnet-5-6', { inputTokens: 0, outputTokens: 0, cacheReadInputTokens: 10_000 })).toBeCloseTo(10_000 * 0.1 / M, 12);
    expect(anthropicCostUsd('claude-sonnet-5', { inputTokens: 0, outputTokens: 0, cacheReadInputTokens: 10_000 })).toBeCloseTo(10_000 * 0.2 / M, 12);
  });
});

describe('[P102] wiring: MODEL_EXTRACT=claude-sonnet-5-6, EFFORT_EXTRACT=medium', () => {
  const env = { DATABASE_URL: 'x', MODEL_PROVIDER: 'anthropic', ANTHROPIC_API_KEY: 'k', ANTHROPIC_BASE_URL: 'http://t', MODEL_EXTRACT: 'claude-sonnet-5-6', EFFORT_EXTRACT: 'medium', MODEL_AUX: 'claude-haiku-5-5' };
  it('the extraction client and the per-account router (paid and trial) send 5.6 at medium', async () => {
    const b = bodies();
    const cfg = loadConfig(env);
    await createModelClient(cfg, 'extraction').complete(msg);
    for (const status of ['active', 'trialing']) {
      const route = await createExtractionModelRouter(cfg, async () => status)!.resolve('u');
      expect(route.modelId).toBe('claude-sonnet-5-6');
      await route.model.complete(msg);
    }
    expect(b.map((x) => [x.model, (x.output_config as { effort?: string } | undefined)?.effort])).toEqual([['claude-sonnet-5-6', 'medium'], ['claude-sonnet-5-6', 'medium'], ['claude-sonnet-5-6', 'medium']]);
    for (const x of b) expect(x).not.toHaveProperty('thinking');
  });
  it('NEGATIVE: the other AI tasks stay on Haiku 5.5 at their own effort', async () => {
    const b = bodies();
    await createModelClient(loadConfig(env), 'recall').complete(msg);
    expect(b[0]).toMatchObject({ model: 'claude-haiku-5-5', output_config: { effort: 'low' } });
  });
  it('production settings: ecs.tf sets the model and the effort together', () => {
    const ecs = read('infra/terraform/ecs.tf');
    expect(ecs).toContain('{ name = "MODEL_EXTRACT", value = "claude-sonnet-5-6" }');
    expect(ecs).toContain('{ name = "EFFORT_EXTRACT", value = "medium" }');
    expect(ecs).toContain('{ name = "MODEL_AUX", value = "claude-haiku-5-5" }');
  });
  it('the CI gate certifies the same model and effort production runs (every gate step that reads the model)', () => {
    const ci = read('.github/workflows/ci.yml');
    const gate = ci.slice(ci.indexOf('\n  gate:'));
    const steps = gate.split('\n      - name: ').filter((s) => /MODEL_PROVIDER: anthropic/.test(s));
    expect(steps.length).toBeGreaterThanOrEqual(2); // the "started" record and the gate run both key the window on the model
    for (const s of steps) { expect(s).toContain('MODEL_EXTRACT: claude-sonnet-5-6'); expect(s).toContain('EFFORT_EXTRACT: medium'); }
  });
});
