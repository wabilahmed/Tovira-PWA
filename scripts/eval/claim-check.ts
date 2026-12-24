/**
 * [P106 · owner, Prompt 99, 23 Dec] The claim check. Reads the public pages' OWN example chats through the production
 * extraction (the real chat import route, the screen and redaction, the real extraction path and its write-time
 * checks, with in-memory stores) on the model in config, and says for every claim the pages make whether Tovira
 * really returns it:
 *
 *   - the game (/game and its six industry pages): the 30 chats in apps/web/src/marketing/landing-data.ts. Every
 *     message with a "sig" is a claim ("Tovira caught: <sig>"); every other message is a trap, which Tovira may store
 *     but never as something the client wants.
 *   - the landing page (apps/web/index.html): the hero message and its "Tovira caught" card, the three brief lines,
 *     the promise card, the receipt card and the going-quiet card.
 *
 * Verdicts (mechanical; the table prints both texts so a person can read every row):
 *   caught as shown     something Tovira stored is tied to that message and says what the page says
 *                       (at least half of the claim's meaning words, and every number in it)
 *   caught differently  something is tied to that message, but it does not say what the page says
 *   not caught          nothing Tovira stored is tied to that message
 * "Tied to a message": the stored item's verbatim receipt is in the message, or (a concern, which carries no receipt)
 * it shares most of its meaning words with it. The summary sentence does not count.
 *
 * The going-quiet card is counted from dates, not read by the model, so it is checked without a model call.
 * Fictional people only, so outputs may be printed. It changes no copy and stores nothing.
 *
 *   ANTHROPIC_API_KEY=<the eval key> MODEL_PROVIDER=anthropic MODEL_EXTRACT=claude-sonnet-5-6 EFFORT_EXTRACT=medium \
 *     DATABASE_URL=postgres://x:x@localhost/x npx tsx scripts/eval/claim-check.ts [--out file.json] [--md file.md]
 *     [--only property|insurance|wealth|b2b|luxury|recruitment|landing|tour]
 *
 * Exit code: 0 when every claim is caught as shown and no trap is stored as a want; 1 otherwise (so the manual CI
 * job goes red).
 *
 * [P107 · owner, Prompt 100, 24 Dec] THE RULE: a claim may appear on a public page only if this check catches it as
 * shown in 3 runs out of 3 on the production model. When one does not hold, change the page, never the extraction.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { loadConfig } from '../../apps/api/src/config.ts';
import { createModelClient } from '../../apps/api/src/container.ts';
import { createApiServer } from '../../apps/api/src/server.ts';
import { buildInMemoryDeps } from '../../apps/api/src/http/test-deps.ts';
import { anthropicCostUsd, usdToAed } from '../../apps/api/src/services/spend/ai-prices.ts';
import type { ModelClient, ModelUsage } from '../../apps/api/src/ports/model.ts';
import type { Extraction } from '../../apps/api/src/services/extraction/types.ts';
import { GAMES } from '../../apps/web/src/marketing/landing-data.ts';
import { LINES } from '../../apps/web/src/marketing/scene.ts';

const args = process.argv.slice(2);
const arg = (k: string, d: string): string => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] ?? d : d; };
const OUT = arg('out', ''); const MD = arg('md', ''); const ONLY = arg('only', '').toLowerCase();
/** --chats property1,insurance5,landing : only these chats (a trial of a reworded line; never the check of record). */
const CHATS = arg('chats', '').toLowerCase().split(',').filter(Boolean);
const DAY = 86_400_000;

// ---------- the landing page's claims, each pinned to the words on the page ----------
const PAGE = readFileSync(new URL('../../apps/web/index.html', import.meta.url), 'utf8');
const HERO = "Honestly we're at the beach every weekend.";
const SEPTEMBER = "We'd need it before September.";
const HANDOVER = 'When is the handover?';
const CHARGE = 'The service charge worries me';
const CAUGHT = 'At the beach every weekend'; // the caught card (with a full stop) and the first brief line
/** The page shows the promise only as the reminder, so the rep's own sentence is written here (the one constructed line). */
const REP_PROMISE = "I'll send the floor plan by Thursday.";
const ON_PAGE = [HERO, `<strong>${CAUGHT}.</strong>`, `<span>${CAUGHT}</span>`, 'Needs it before September', 'Worried about the service charge',
  "You said you'd send the floor plan by Thursday.", `Their last message: "${HANDOVER}"`, 'No reply in 30 days', `"${SEPTEMBER}"`, 'Client chat · 12 Mar, 14:02'];
for (const s of ON_PAGE) if (!PAGE.includes(s)) { console.error(`The landing page no longer says: ${s}\nUpdate scripts/eval/claim-check.ts so it checks what the page says today.`); process.exit(2); }
if (!LINES.includes(CHARGE) || !LINES.includes(SEPTEMBER.slice(0, -1))) { console.error('The landing chat lines changed (scene.ts LINES). Update scripts/eval/claim-check.ts.'); process.exit(2); }

// ---------- the tour's example (step 6, "What they care about"), pinned to the words in the app ----------
// [P107 · owner, Prompt 100 follow-up, 24 Dec] the tour shows one detail with the message it came from; it is a claim too.
const TOUR = readFileSync(new URL('../../apps/web/src/tour/Tour.tsx', import.meta.url), 'utf8');
const TOUR_MESSAGE = 'Honestly I love the beach, I go every morning before work';
const TOUR_CAUGHT = 'Loves the beach and goes every morning before work';
for (const s of [`quote: '${TOUR_MESSAGE}'`, `</span> ${TOUR_CAUGHT}</p>`]) if (!TOUR.includes(s)) { console.error(`The tour no longer says: ${s}\nUpdate scripts/eval/claim-check.ts so it checks what the tour says today.`); process.exit(2); }

// ---------- words ----------
const STOP = new Set('a an and are as at be been but by can do for from has have he her him his i if in is it its me my not of on or our she so that the their them then there they this to us was we were what when will with you your would could should just really very also too honestly about into than some any all more most every wants want needs need client they tovira no nothing home homes'.split(' '));
const words = (s: string): string[] => s.toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean);
const stem = (w: string): string => (/^\d/.test(w) ? w : w.replace(/(ing|ed|es|s)$/, '').slice(0, 5));
const meaning = (s: string): string[] => [...new Set(words(s).filter((w) => !STOP.has(w)).map(stem))];
const flat = (s: string): string => words(s).join(' ');

interface Item { kind: string; text: string; receipt: string | null; at?: string | null; due?: string | null; owner?: string }
const tiedTo = (it: Item, message: string): boolean => {
  const m = flat(message);
  if (it.receipt) {
    const r = flat(it.receipt);
    if (r.length >= 6 && (m.includes(r) || r.includes(m))) return true;
    const rw = meaning(it.receipt); const mw = new Set(meaning(message));
    return rw.length >= 2 && rw.filter((w) => mw.has(w)).length / rw.length >= 0.7;
  }
  const iw = meaning(it.text); const mw = new Set(meaning(message));
  const hit = iw.filter((w) => mw.has(w)).length;
  return iw.length >= 2 && hit >= 2 && hit / iw.length >= 0.5;
};
const saysIt = (claim: string, items: Item[]): boolean => {
  const have = new Set(items.flatMap((it) => meaning(`${it.text} ${it.receipt ?? ''}`)));
  const cw = meaning(claim);
  const nums = cw.filter((w) => /^\d/.test(w));
  return nums.every((n) => have.has(n)) && cw.filter((w) => have.has(w)).length / Math.max(1, cw.length) >= 0.5;
};

// ---------- one chat through the real import and extraction ----------
let usd = 0; let calls = 0;
const model = loadConfig().anthropicModel;
function counted(inner: ModelClient): ModelClient {
  return { complete: async (req) => { const r = await inner.complete(req); calls += 1; if (r.usage) usd += anthropicCostUsd(model, r.usage as ModelUsage); return r; } };
}
const stamp = (ms: number): string => { const s = new Date(ms).toISOString(); return `[${s.slice(0, 10)}, ${s.slice(11, 19)}]`; };
interface Line { at: number; who: 'client' | 'rep'; text: string }
interface Read { items: Item[]; summary: string; status: string }
const CLIENT = 'Dana Whitlock'; const REP = 'Tomas Reed';

async function readChat(lines: Line[], useModel = true): Promise<Read & { deps: ReturnType<typeof buildInMemoryDeps>; userId: string; clientId: string; base: string; token: string; close: () => Promise<void> }> {
  const deps = useModel ? buildInMemoryDeps({}, { modelClient: counted(createModelClient(loadConfig())) }) : buildInMemoryDeps();
  const server = createApiServer(deps);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const close = (): Promise<void> => new Promise<void>((r) => server.close(() => r()));
  const s = (await (await fetch(`${base}/auth/signup`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'claims@example.com', password: 'password123', consent: true }) })).json()) as { token: string; user: { id: string } };
  await fetch(`${base}/billing/webhook`, { method: 'POST', headers: { 'stripe-signature': 'whsec_test', 'content-type': 'application/json' }, body: JSON.stringify({ id: `evt_${s.user.id}`, type: 'checkout.session.completed', userId: s.user.id }) });
  deps.accountAge.set(s.user.id, Date.now() - 40 * DAY);
  const H = { authorization: `Bearer ${s.token}`, 'content-type': 'application/json' };
  const clientId = ((await (await fetch(`${base}/clients`, { method: 'POST', headers: H, body: JSON.stringify({ name: CLIENT }) })).json()) as { id: string }).id;
  const content = lines.map((l) => `${stamp(l.at)} ${l.who === 'client' ? CLIENT : REP}: ${l.text}`).join('\n');
  const send = (extra: Record<string, unknown>) => fetch(`${base}/clients/${clientId}/notes/import`, { method: 'POST', headers: H, body: JSON.stringify({ firstImportAck: true, consent: true, content, ...extra }) });
  let res = await send({});
  if (res.status === 409) res = await send({ confirmImport: true, misfileAck: true, counterpart: CLIENT, repName: REP });
  const body = (await res.json()) as { note?: { id: string }; noteId?: string; error?: string };
  const noteId = body.note?.id ?? body.noteId;
  if (res.status >= 300 || !noteId) { await close(); throw new Error(`the chat was not accepted (${res.status} ${body.error ?? ''})`); }
  await deps.runSweep(3);
  const note = (await deps.notes.findByIdForUser(s.user.id, noteId))!;
  const ex = (note.extracted ?? {}) as Partial<Extraction>;
  const items: Item[] = [];
  for (const r of await deps.requirements.listByClient(s.user.id, clientId)) items.push({ kind: 'wants', text: r.text, receipt: r.requirementRaw ?? null, at: r.statedOn });
  for (const r of ex.requirements ?? []) if (!items.some((i) => i.kind === 'wants' && i.text === r.text)) items.push({ kind: 'wants', text: r.text, receipt: r.requirement_raw, at: r.stated_on });
  for (const f of ex.personal_facts ?? []) items.push({ kind: 'personal detail', text: f.fact, receipt: f.source_span ?? null, at: f.source_message_at });
  for (const k of ex.key_dates ?? []) items.push({ kind: 'date', text: `${k.description}${k.date_raw ? ` (${k.date_raw})` : ''}`, receipt: k.source_span ?? null, at: k.source_message_at, due: k.resolved_date ?? null });
  for (const p of ex.people ?? []) items.push({ kind: 'person', text: [p.name, p.role, p.notes].filter(Boolean).join(', '), receipt: p.source_span ?? null, at: p.source_message_at });
  for (const c of ex.concerns ?? []) items.push({ kind: 'concern', text: c, receipt: null });
  for (const p of ex.pointers ?? []) for (const r of p.receipts) items.push({ kind: 'tip', text: p.text, receipt: r.source_span, at: r.source_message_at });
  for (const p of await deps.facts.listPromisesByNote(s.user.id, note.id)) items.push({ kind: p.owner === 'rep' ? 'promise (rep)' : 'promise (client)', text: p.text, receipt: (p as { sourceSpan?: string | null }).sourceSpan ?? null, due: p.dueDate ?? null, owner: p.owner as string });
  if (ex.meeting) items.push({ kind: 'meeting', text: ex.meeting.datetime_raw, receipt: ex.meeting.source_span ?? null, at: ex.meeting.source_message_at });
  return { items, summary: ex.summary ?? '', status: note.status, deps, userId: s.user.id, clientId, base, token: s.token, close };
}

type Verdict = 'caught as shown' | 'caught differently' | 'not caught';
interface Row { page: string; chat: string; message: string; claim: string; verdict: Verdict; returned: string[]; note?: string }
const rows: Row[] = [];
const traps: Array<{ page: string; chat: string; message: string; stored: string }> = [];
/** Anything else Tovira stored for a line the game calls a trap (a person, a date, a personal detail). Listed, not a failure. */
const trapNotes: Array<{ chat: string; message: string; stored: string }> = [];
const stored: Record<string, string[]> = {};
const show = (it: Item): string => `${it.kind}: ${it.text}${it.due ? ` [${it.due}]` : ''}`;
function judge(page: string, chat: string, message: string, claim: string, items: Item[]): Row {
  const tied = items.filter((it) => it.kind !== 'tip' && tiedTo(it, message));
  const verdict: Verdict = tied.length === 0 ? 'not caught' : saysIt(claim, tied) ? 'caught as shown' : 'caught differently';
  const row: Row = { page, chat, message, claim, verdict, returned: tied.map(show) };
  rows.push(row); return row;
}

// ---------- the game ----------
const SLUG = ['property', 'insurance', 'wealth', 'b2b', 'luxury', 'recruitment'];
const T0 = Date.UTC(2026, 11, 14, 9, 0, 0); // a recent Monday morning; every chat is five client messages a few minutes apart
for (const [gi, game] of GAMES.entries()) {
  if (ONLY && ONLY !== SLUG[gi]) continue;
  if (CHATS.length && !CHATS.some((c) => c.startsWith(SLUG[gi]!))) continue;
  console.log(`=== game: ${game.label} · model ${model} ===`);
  for (const [ci, chat] of game.chats.entries()) {
    const id = `${game.label} chat ${ci + 1}`;
    if (CHATS.length && !CHATS.includes(`${SLUG[gi]}${ci + 1}`)) continue;
    let r: Awaited<ReturnType<typeof readChat>>;
    try { r = await readChat(chat.map((m, i) => ({ at: T0 + i * 4 * 60_000, who: 'client' as const, text: m.t }))); }
    catch (e) { console.log(`  ${id}: ${(e as Error).message}`); for (const m of chat) if (m.sig) rows.push({ page: 'game', chat: id, message: m.t, claim: m.sig, verdict: 'not caught', returned: [], note: 'the chat was not read' }); continue; }
    await r.close();
    stored[id] = r.items.map(show);
    for (const m of chat) {
      if (m.sig) { const row = judge('game', id, m.t, m.sig, r.items); console.log(`  ${row.verdict === 'caught as shown' ? 'ok ' : row.verdict === 'not caught' ? 'NO ' : '?? '} ${m.sig}  <=  ${row.returned.join(' | ') || '(nothing)'}`); }
      else for (const it of r.items) if (it.kind !== 'tip' && tiedTo(it, m.t)) {
        if (it.kind === 'wants') { traps.push({ page: 'game', chat: id, message: m.t, stored: show(it) }); console.log(`  trap stored as a want: "${m.t}"  =>  ${show(it)}`); }
        else { trapNotes.push({ chat: id, message: m.t, stored: show(it) }); console.log(`  trap line, something stored: "${m.t}"  =>  ${show(it)}`); }
      }
    }
  }
}

// ---------- the landing page ----------
if (CHATS.length ? CHATS.includes('landing') : !ONLY || ONLY === 'landing') {
  console.log(`=== landing page · model ${model} ===`);
  const at = (d: number, h: number, m: number): number => Date.UTC(2026, 2, d, h, m, 0);
  // The page's own chat: the lines drifting behind the hero (scene.ts LINES) with the hero message among them, the
  // receipt's message at its printed time (12 Mar, 14:02), the going-quiet card's last message, and the rep's promise.
  const lines: Line[] = [];
  LINES.forEach((t, i) => { if (t !== SEPTEMBER.slice(0, -1)) lines.push({ at: at(9 + Math.floor(i / 6), 10 + (i % 6), 5 * (i % 6)), who: 'client', text: t }); });
  lines.push({ at: at(10, 11, 40), who: 'client', text: HERO });
  lines.push({ at: at(10, 11, 44), who: 'rep', text: REP_PROMISE });
  lines.push({ at: at(12, 14, 2), who: 'client', text: SEPTEMBER });
  lines.push({ at: at(13, 9, 15), who: 'client', text: HANDOVER });
  lines.sort((a, b) => a.at - b.at);
  try {
    const r = await readChat(lines); await r.close();
    stored['landing'] = r.items.map(show);
    const log = (row: Row): void => console.log(`  ${row.verdict === 'caught as shown' ? 'ok ' : row.verdict === 'not caught' ? 'NO ' : '?? '} ${row.claim}  <=  ${row.returned.join(' | ') || '(nothing)'}${row.note ? `  (${row.note})` : ''}`);
    log(judge('landing', 'hero', HERO, `${CAUGHT}.`, r.items));
    // [P107 · owner, Prompt 100] the brief's first line is the detail the caught card shows (it was "Wants a sea view",
    // which no message on the page said)
    log(judge('landing', 'brief', HERO, CAUGHT, r.items));
    log(judge('landing', 'brief', SEPTEMBER, 'Needs it before September', r.items));
    log(judge('landing', 'brief', CHARGE, 'Worried about the service charge', r.items));
    // The promise card: the rep's promise, as the rep's, due on the Thursday.
    const prom = r.items.filter((it) => it.kind === 'promise (rep)' && /floor\s*plan/i.test(it.text));
    const promRow: Row = { page: 'landing', chat: 'promise card', message: `${REP_PROMISE} (the rep, Tuesday 10 March)`, claim: "You said you'd send the floor plan by Thursday.", verdict: prom.length === 0 ? 'not caught' : prom.some((p) => p.due === '2026-03-12') ? 'caught as shown' : 'caught differently', returned: prom.map(show), note: prom.length && !prom.some((p) => p.due === '2026-03-12') ? 'the promise is stored, but not due on Thursday 12 March' : undefined };
    rows.push(promRow); log(promRow);
    // The receipt card: the detail links to the message and its time.
    const rec = r.items.filter((it) => it.kind !== 'tip' && it.receipt && tiedTo(it, SEPTEMBER));
    const timed = rec.some((it) => (it.at ?? '').startsWith('2026-03-12'));
    const recRow: Row = { page: 'landing', chat: 'receipt card', message: SEPTEMBER, claim: `"${SEPTEMBER}" · Client chat · 12 Mar, 14:02`, verdict: rec.length === 0 ? 'not caught' : timed ? 'caught as shown' : 'caught differently', returned: rec.map((it) => `${show(it)} · receipt "${it.receipt}" · ${it.at ?? 'no time'}`), note: rec.length && !timed ? 'a receipt is stored, without the date of the message' : 'the source view shows the message with its own time'  };
    rows.push(recRow); log(recRow);
    for (const t of LINES) for (const it of r.items) if (it.kind === 'wants' && tiedTo(it, t) && t !== SEPTEMBER.slice(0, -1)) traps.push({ page: 'landing', chat: 'background lines', message: t, stored: show(it) });
    console.log(`  everything stored from the landing chat:\n${r.items.filter((i) => i.kind !== 'tip').map((i) => `     ${show(i)}`).join('\n')}`);
  } catch (e) { console.log(`  landing chat: ${(e as Error).message}`); for (const c of [`${CAUGHT}.`, CAUGHT, 'Needs it before September', 'Worried about the service charge', "You said you'd send the floor plan by Thursday.", 'receipt card']) rows.push({ page: 'landing', chat: 'landing', message: '', claim: c, verdict: 'not caught', returned: [], note: 'the chat was not read' }); }

  // Going quiet: counted from dates (no model). The client's last message, then silence for 30 and for 31 days.
  for (const days of [30, 31]) {
    const now = Date.now();
    const r = await readChat([{ at: now - 3 * 60_000, who: 'rep', text: 'Sent the payment plan just now.' }, { at: now - 60_000, who: 'client', text: HANDOVER }], false);
    const past = now - days * DAY - 60_000;
    await r.deps.clients.setLastTouched(r.userId, r.clientId, past);
    r.deps.noteAge.set(r.clientId, past); // the chat was added then, and nothing has happened since
    const H = { authorization: `Bearer ${r.token}`, 'content-type': 'application/json' };
    const scan = (await (await fetch(`${r.base}/scan`, { method: 'POST', headers: H })).json()) as { goingCold?: number };
    const today = (await (await fetch(`${r.base}/today`, { headers: H })).json()) as { actions?: Array<{ kind: string; text: string; receipt?: { quote: string | null } }> };
    const cold = (today.actions ?? []).find((a) => a.kind === 'cold');
    await r.close();
    const flagged = (scan.goingCold ?? 0) > 0 || !!cold;
    const quoted = JSON.stringify(cold ?? {}).includes(HANDOVER);
    const row: Row = { page: 'landing', chat: 'going-quiet card', message: `${HANDOVER} (the client's last message, ${days} days ago)`, claim: `No reply in 30 days · Their last message: "${HANDOVER}"`, verdict: !flagged ? 'not caught' : quoted ? 'caught as shown' : 'caught differently', returned: cold ? [`Today: ${cold.text}${quoted ? ' · shows their last message' : ''}`] : flagged ? ['alert sent'] : [], note: `after ${days} days of silence; counted from dates, no model` };
    rows.push(row);
    console.log(`  ${row.verdict === 'caught as shown' ? 'ok ' : row.verdict === 'not caught' ? 'NO ' : '?? '} going quiet after ${days} days  <=  ${row.returned.join(' | ') || '(nothing)'}`);
  }
}

// ---------- the tour ----------
if (CHATS.length ? CHATS.includes('tour') : !ONLY || ONLY === 'tour') {
  console.log(`=== the tour's example · model ${model} ===`);
  try {
    const r = await readChat([{ at: Date.UTC(2026, 2, 10, 18, 3, 0), who: 'client', text: TOUR_MESSAGE }]); await r.close();
    stored['tour'] = r.items.map(show);
    const row = judge('tour', 'step 6', TOUR_MESSAGE, TOUR_CAUGHT, r.items);
    console.log(`  ${row.verdict === 'caught as shown' ? 'ok ' : row.verdict === 'not caught' ? 'NO ' : '?? '} ${row.claim}  <=  ${row.returned.join(' | ') || '(nothing)'}`);
    console.log(`  everything stored from the tour's message:\n${r.items.filter((i) => i.kind !== 'tip').map((i) => `     ${show(i)}`).join('\n')}`);
  } catch (e) { console.log(`  tour message: ${(e as Error).message}`); rows.push({ page: 'tour', chat: 'step 6', message: TOUR_MESSAGE, claim: TOUR_CAUGHT, verdict: 'not caught', returned: [], note: 'the message could not be read' }); }
}

// ---------- the result ----------
const n = (v: Verdict): number => rows.filter((r) => r.verdict === v).length;
const aed = usdToAed(usd);
console.log(`\nCLAIMS: ${rows.length} · caught as shown ${n('caught as shown')} · caught differently ${n('caught differently')} · not caught ${n('not caught')} · traps stored as a want ${traps.length}`);
console.log(`[claim-check] model ${model} · ${calls} model calls · spend USD ${usd.toFixed(2)} (AED ${aed.toFixed(2)}) at the published prices`);
if (OUT) writeFileSync(OUT, JSON.stringify({ model, calls, usd, aed, rows, traps, trapNotes, stored }, null, 1));
if (MD) {
  const cell = (s: string): string => s.replace(/\|/g, '/').replace(/\n/g, ' ');
  const md = [`# Claim check · ${model} · ${new Date().toISOString().slice(0, 10)}`, '',
    `${rows.length} claims: ${n('caught as shown')} caught as shown, ${n('caught differently')} caught differently, ${n('not caught')} not caught. ${traps.length} traps stored as a want. ${calls} model calls, USD ${usd.toFixed(2)} (AED ${aed.toFixed(2)}).`, '',
    '| Page | Chat | The message | The page says | Verdict | Tovira returned |', '|---|---|---|---|---|---|',
    ...rows.map((r) => `| ${r.page} | ${cell(r.chat)} | ${cell(r.message)} | ${cell(r.claim)} | ${r.verdict}${r.note ? ` (${cell(r.note)})` : ''} | ${cell(r.returned.join('; ')) || 'nothing'} |`),
    '', '## Traps stored as a want', '', ...(traps.length ? traps.map((t) => `- ${t.chat}: "${t.message}" → ${t.stored}`) : ['None.']),
    '', '## Trap lines with something else stored (not a want)', '', ...(trapNotes.length ? trapNotes.map((t) => `- ${t.chat}: "${t.message}" → ${t.stored}`) : ['None.'])].join('\n');
  writeFileSync(MD, md + '\n');
}
// [P107 · owner, Prompt 100] a trap stored as something the client wants fails the check too: the game says it tells you nothing
process.exit(n('caught as shown') === rows.length && traps.length === 0 ? 0 : 1);
