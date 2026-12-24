/**
 * [P106 · owner, Prompt 99, 23 Dec] "A model change must print a reminder to run it."
 *
 * The claim check (scripts/eval/claim-check.ts) reads the public pages' own example chats through the production
 * extraction. It is a manual job (.github/workflows/claim-check.yml), so a push that changes the model the
 * extraction runs on prints this reminder in CI: the pages' claims were last checked on the model before.
 *
 *   BEFORE=<sha> SHA=<sha> npx tsx scripts/ops/claim-check-reminder.ts     prints the reminder, or nothing (exit 0)
 *   npx tsx scripts/ops/claim-check-reminder.ts --production                prints MODEL_EXTRACT=… and EFFORT_EXTRACT=…
 *                                                                           as production runs them (infra/terraform/ecs.tf)
 */
import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { ECS_TF, modelSettingChanged } from './gate-graph.js';

const CI_YML = '.github/workflows/ci.yml';
export const REMINDER = [
  'The extraction model or its effort changed in this push.',
  'The claims on the landing page and the game were last checked on the model before.',
  'Run the claim check on the new one: gh workflow run claim-check.yml',
].join(' ');

/** The reminder when a model setting was added or removed in the production settings or in the gate's CI step. */
export function claimCheckReminder(ecsDiff: string, ciDiff: string): string | null {
  const names = (diff: string): boolean => diff.split('\n').some((l) => /^[+-](?![+-])/.test(l) && /\b(MODEL_EXTRACT|EFFORT_EXTRACT)\b/.test(l));
  // the gate's own rule (modelSettingChanged) counts the effort since P107; the gate's CI step is checked here as well
  return modelSettingChanged(ecsDiff) || names(ecsDiff) || names(ciDiff) ? REMINDER : null;
}

/** The extraction model and effort production runs, read from the settings file; null when it names no model. */
export function productionModel(ecsTf: string): { model: string; effort: string | null } | null {
  const model = /name\s*=\s*"MODEL_EXTRACT",\s*value\s*=\s*"([^"]+)"/.exec(ecsTf)?.[1];
  if (!model) return null;
  return { model, effort: /name\s*=\s*"EFFORT_EXTRACT",\s*value\s*=\s*"([^"]+)"/.exec(ecsTf)?.[1] ?? null };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.includes('--production')) {
    const p = productionModel(readFileSync(ECS_TF, 'utf8'));
    if (!p) { console.error(`No MODEL_EXTRACT in ${ECS_TF}: the claim check does not know which model production runs.`); process.exit(1); }
    console.log(`MODEL_EXTRACT=${p.model}`);
    if (p.effort) console.log(`EFFORT_EXTRACT=${p.effort}`);
  } else {
    const before = process.env.BEFORE ?? ''; const sha = process.env.SHA ?? 'HEAD';
    const diffOf = (path: string): string => {
      if (!/^[0-9a-f]{7,40}$/.test(before) || /^0+$/.test(before)) return '';
      try { return execFileSync('git', ['diff', before, sha, '--', path], { encoding: 'utf8' }); } catch { return ''; }
    };
    const r = claimCheckReminder(diffOf(ECS_TF), diffOf(CI_YML));
    if (r) {
      console.log(`::warning title=Run the claim check::${r}`);
      if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### Run the claim check\n\n${r}\n`);
    } else console.log('No model change in this push: no claim check needed.');
  }
}
