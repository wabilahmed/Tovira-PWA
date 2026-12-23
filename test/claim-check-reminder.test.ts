import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { claimCheckReminder, productionModel } from '../scripts/ops/claim-check-reminder.js';

/**
 * [P106 · owner, Prompt 99, 23 Dec] "Add the script to CI as a manual job I can trigger, not on every push. A model
 * change must print a reminder to run it."
 */
const ecs = (model: string, effort = 'medium'): string => `       { name = "MODEL_EXTRACT", value = "${model}" },\n       { name = "EFFORT_EXTRACT", value = "${effort}" },`;
const diff = (minus: string, plus: string): string => `--- a/x\n+++ b/x\n@@ -1,2 +1,2 @@\n context\n-${minus}\n+${plus}\n`;

describe('[P106-2] the claim-check reminder', () => {
  it('a new extraction model in the production settings prints the reminder, with the command', () => {
    const r = claimCheckReminder(diff('      { name = "MODEL_EXTRACT", value = "claude-sonnet-5-6" },', '      { name = "MODEL_EXTRACT", value = "claude-sonnet-6" },'), '');
    expect(r).toContain('gh workflow run claim-check.yml');
    expect(r).toMatch(/model/i);
  });
  it('a new effort alone prints it too; so does the model the gate runs in CI', () => {
    expect(claimCheckReminder(diff('      { name = "EFFORT_EXTRACT", value = "medium" },', '      { name = "EFFORT_EXTRACT", value = "high" },'), '')).not.toBeNull();
    expect(claimCheckReminder('', diff('          MODEL_EXTRACT: claude-sonnet-5-6', '          MODEL_EXTRACT: claude-sonnet-6'))).not.toBeNull();
  });
  it('NEGATIVE: a change that touches no model setting prints nothing', () => {
    expect(claimCheckReminder(diff('      { name = "LOG_LEVEL", value = "info" },', '      { name = "LOG_LEVEL", value = "debug" },'), diff('      - run: npm ci', '      - run: npm ci --ignore-scripts'))).toBeNull();
    expect(claimCheckReminder('', '')).toBeNull();
  });
  it('NEGATIVE: a model line that is only context in the diff (not added or removed) prints nothing', () => {
    expect(claimCheckReminder(' { name = "MODEL_EXTRACT", value = "claude-sonnet-5-6" },\n-      { name = "LOG_LEVEL", value = "info" },\n+      { name = "LOG_LEVEL", value = "debug" },', '')).toBeNull();
  });
  it('reads the model and effort production runs from the settings file', () => {
    expect(productionModel(ecs('claude-sonnet-5-6'))).toEqual({ model: 'claude-sonnet-5-6', effort: 'medium' });
    expect(productionModel('nothing here')).toBeNull();
  });
});

describe('[P106-2] the claim check in CI', () => {
  const wf = readFileSync(new URL('../.github/workflows/claim-check.yml', import.meta.url), 'utf8');
  const ci = readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8');
  it('is a manual job: it runs only when triggered, never on a push, a pull request or a clock', () => {
    expect(wf).toMatch(/^on:\s*\n\s+workflow_dispatch:/m);
    expect(wf).not.toMatch(/^\s+(push|pull_request|schedule|workflow_run):/m);
  });
  it('checks the model production runs, read from the settings file, and runs the script', () => {
    expect(wf).toContain('scripts/ops/claim-check-reminder.ts --production');
    expect(wf).toContain('scripts/eval/claim-check.ts');
    expect(wf).not.toMatch(/MODEL_EXTRACT:\s*claude/); // never a second copy of the model name to forget
  });
  it('CI prints the reminder on a push', () => {
    expect(ci).toContain('scripts/ops/claim-check-reminder.ts');
  });
});
