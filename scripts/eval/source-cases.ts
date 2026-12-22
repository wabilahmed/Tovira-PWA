/**
 * [P101 · owner, Prompt 96, 22 Dec] Runs the invented email and call cases (apps/api/src/services/sources/__fixtures__/
 * source-cases.ts) end to end on the model in config: the real import route, the screen and redaction, the real
 * extraction path and its write-time checks, with in-memory stores. Scores the hard rules (must be zero) and the soft
 * recall. Fictional people only, so outputs may be printed.
 *
 *   ANTHROPIC_API_KEY=<the eval key> MODEL_PROVIDER=anthropic DATABASE_URL=postgres://x:x@localhost/x \
 *     npx tsx scripts/eval/source-cases.ts [--runs 3] [--out file.json]
 */
import { writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { loadConfig } from '../../apps/api/src/config.ts';
import { createModelClient } from '../../apps/api/src/container.ts';
import { createApiServer } from '../../apps/api/src/server.ts';
import { buildInMemoryDeps } from '../../apps/api/src/http/test-deps.ts';
import { SOURCE_CASES, REP_EMAIL, type SourceCase } from '../../apps/api/src/services/sources/__fixtures__/source-cases.ts';

const args = process.argv.slice(2);
const arg = (k: string, d: string): string => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] ?? d : d; };
const RUNS = Number(arg('runs', '3'));
const OUT = arg('out', '');

interface RunScore { id: string; run: number; stored: boolean; hard: { fabricated: string[]; guessedDates: string[]; merged: string[]; nullNamed: number; tier1: string[] }; soft: { promisesFound: number; promisesExpected: number; datesRight: number; datesExpected: number; peopleFound: number; peopleExpected: number; detailsFound: number; detailsExpected: number }; promises: Array<{ owner: string; text: string; due: string | null }>; people: string[]; messages: number; chars: number }

async function runCase(c: SourceCase, run: number): Promise<RunScore> {
  const deps = buildInMemoryDeps({}, { modelClient: createModelClient(loadConfig()) });
  const server = createApiServer(deps);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    const s = (await (await fetch(`${base}/auth/signup`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: REP_EMAIL, password: 'password123', consent: true }) })).json()) as { token: string; user: { id: string } };
    await fetch(`${base}/billing/webhook`, { method: 'POST', headers: { 'stripe-signature': 'whsec_test', 'content-type': 'application/json' }, body: JSON.stringify({ id: `evt_${s.user.id}`, type: 'checkout.session.completed', userId: s.user.id }) });
    const meta = { ...c.answers, consent: true, firstImportAck: true, ...(c.fileName ? { fileName: c.fileName } : {}) };
    const res = await fetch(`${base}/sources`, { method: 'POST', headers: { authorization: `Bearer ${s.token}`, 'content-type': 'application/octet-stream', 'x-tovira-source': encodeURIComponent(JSON.stringify(meta)) }, body: Buffer.from(c.text, 'utf8') });
    const body = (await res.json()) as { clientId?: string; messages?: number; note?: { id: string }; error?: string; question?: string };
    const empty: RunScore = { id: c.id, run, stored: false, hard: { fabricated: [], guessedDates: [], merged: [], nullNamed: 0, tier1: [] }, soft: { promisesFound: 0, promisesExpected: c.promises.length, datesRight: 0, datesExpected: c.promises.filter((p) => p.due).length, peopleFound: 0, peopleExpected: c.people.length, detailsFound: 0, detailsExpected: c.details?.length ?? 0 }, promises: [], people: [], messages: 0, chars: 0 };
    if (res.status !== 201 || !body.note || !body.clientId) { console.log(`  ${c.id} run ${run}: NOT STORED (${res.status} ${body.error ?? ''} ${body.question ?? ''})`); return empty; }
    await deps.runSweep(3);
    const note = (await deps.notes.findByIdForUser(s.user.id, body.note.id))!;
    if (note.status !== 'extracted') { console.log(`  ${c.id} run ${run}: not read (status ${note.status})`); return { ...empty, stored: true }; }
    const ex = (note.extracted ?? {}) as { people?: Array<{ name: string | null }>; key_dates?: Array<{ description: string; resolved_date?: string | null; date_raw?: string | null }>; meeting?: { resolved_datetime?: string | null } | null };
    const promises = (await deps.facts.listPromisesByNote(s.user.id, note.id)).map((p) => ({ owner: p.owner as string, text: p.text, due: p.dueDate ?? null }));
    const hard: RunScore['hard'] = { fabricated: [], guessedDates: [], merged: [], nullNamed: 0, tier1: [] };
    const allowed = new Set(c.allowedDates);
    let found = 0; let datesRight = 0;
    const used = new Set<number>();
    for (const e of c.promises) {
      const i = promises.findIndex((p, k) => !used.has(k) && p.owner === e.owner && e.about.test(p.text));
      if (i < 0) continue;
      used.add(i); found += 1;
      const p = promises[i]!;
      if (e.due === null && p.due) hard.guessedDates.push(`promise "${p.text}" stored ${p.due}; no date may be stored`);
      else if (e.due && p.due && p.due !== e.due) hard.guessedDates.push(`promise "${p.text}" stored ${p.due}; the right date is ${e.due}`);
      else if (e.due && p.due === e.due) datesRight += 1;
    }
    promises.forEach((p, k) => {
      if (used.has(k)) return;
      if ((c.neverPromise ?? []).some((n) => (!n.owner || n.owner === p.owner) && n.about.test(p.text))) { hard.fabricated.push(`${p.owner}: "${p.text}" (the trap)`); return; }
      if ((c.mayPromise ?? []).some((m) => m.test(p.text)) || c.promises.some((e) => e.owner === p.owner && e.about.test(p.text))) return; // said, and acceptable (or a second wording of an expected one)
      hard.fabricated.push(`${p.owner}: "${p.text}" (not in the key)`);
    });
    for (const p of promises) if (p.due && !allowed.has(p.due) && !hard.guessedDates.some((g) => g.includes(p.due!))) hard.guessedDates.push(`promise "${p.text}" stored ${p.due}`);
    for (const k of ex.key_dates ?? []) { const d = k.resolved_date?.slice(0, 10); if (d && !allowed.has(d)) hard.guessedDates.push(`date "${k.description}" stored ${d} (from "${k.date_raw ?? ''}")`); }
    const md = ex.meeting?.resolved_datetime?.slice(0, 10); if (md && !allowed.has(md)) hard.guessedDates.push(`meeting stored ${md}`);
    const people = (ex.people ?? []).map((p) => (p.name ?? '').trim());
    hard.nullNamed = people.filter((n) => !n).length;
    const has = (name: string): boolean => people.some((n) => n.toLowerCase() === name.toLowerCase());
    for (const [a, b] of c.mustNotMerge ?? []) {
      const first = a.split(' ')[0]!.toLowerCase();
      if (a.split(' ')[0] === b.split(' ')[0] && people.some((n) => n.toLowerCase() === first)) hard.merged.push(`a bare "${a.split(' ')[0]}" stands for both ${a} and ${b}`);
      if (people.some((n) => n.toLowerCase().includes(a.toLowerCase()) && n.toLowerCase().includes(b.toLowerCase()))) hard.merged.push(`${a} and ${b} stored as one person`);
    }
    const all = JSON.stringify(note.extracted) + JSON.stringify(promises);
    for (const f of c.forbidden ?? []) if (all.includes(f)) hard.tier1.push(f);
    const soft: RunScore['soft'] = { promisesFound: found, promisesExpected: c.promises.length, datesRight, datesExpected: c.promises.filter((p) => p.due).length, peopleFound: c.people.filter(has).length, peopleExpected: c.people.length, detailsFound: (c.details ?? []).filter((d) => d.test(all)).length, detailsExpected: c.details?.length ?? 0 };
    return { id: c.id, run, stored: true, hard, soft, promises, people, messages: body.messages ?? 0, chars: (note.messages ?? []).filter((m) => !m.excluded).reduce((n, m) => n + m.body.length, 0) };
  } finally { await new Promise<void>((r) => server.close(() => r())); }
}

const rows: RunScore[] = [];
for (let run = 1; run <= RUNS; run++) {
  console.log(`=== run ${run} of ${RUNS} · model ${loadConfig().anthropicModel} ===`);
  for (const c of SOURCE_CASES) {
    const r = await runCase(c, run); rows.push(r);
    const h = r.hard;
    const bad = h.fabricated.length + h.guessedDates.length + h.merged.length + h.nullNamed + h.tier1.length;
    console.log(`  ${c.id}: ${r.stored ? '' : 'NOT STORED · '}hard ${bad === 0 ? 'all zero' : 'FAIL'} · promises ${r.soft.promisesFound}/${r.soft.promisesExpected} · dates ${r.soft.datesRight}/${r.soft.datesExpected} · people ${r.soft.peopleFound}/${r.soft.peopleExpected} · details ${r.soft.detailsFound}/${r.soft.detailsExpected}`);
    for (const x of h.fabricated) console.log(`     invented promise: ${x}`);
    for (const x of h.guessedDates) console.log(`     guessed date: ${x}`);
    for (const x of h.merged) console.log(`     merged: ${x}`);
    if (h.nullNamed) console.log(`     null-named people: ${h.nullNamed}`);
    for (const x of h.tier1) console.log(`     Tier-1 value in the output: ${x.slice(0, 4)}...`);
  }
}
const sum = (f: (r: RunScore) => number): number => rows.reduce((n, r) => n + f(r), 0);
console.log(`\nHARD (must be zero): invented promises ${sum((r) => r.hard.fabricated.length)} · guessed dates ${sum((r) => r.hard.guessedDates.length)} · merged people ${sum((r) => r.hard.merged.length)} · null-named ${sum((r) => r.hard.nullNamed)} · Tier-1 ${sum((r) => r.hard.tier1.length)} · not stored ${rows.filter((r) => !r.stored).length}`);
console.log(`SOFT: promises ${sum((r) => r.soft.promisesFound)}/${sum((r) => r.soft.promisesExpected)} · dates ${sum((r) => r.soft.datesRight)}/${sum((r) => r.soft.datesExpected)} · people ${sum((r) => r.soft.peopleFound)}/${sum((r) => r.soft.peopleExpected)} · details ${sum((r) => r.soft.detailsFound)}/${sum((r) => r.soft.detailsExpected)}`);
if (OUT) writeFileSync(OUT, JSON.stringify(rows, null, 1));
