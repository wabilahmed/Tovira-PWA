import type { NoteRecord, ImportedMessage } from '../../ports/note-repository.js';
import type { Restriction } from './restriction.js';

/**
 * [TASK 2] Return a SURFACING VIEW of a note with restricted content withheld — the single transform
 * every read/model path applies after loading notes, so a restricted counterparty is held out of
 * extraction, briefs, answers, the daily list, pointers, search and alerts in one place.
 *
 * It mirrors the erasure "about vs mention" doctrine: it strips the restricted party's own MESSAGES and
 * the STRUCTURED who-fields about them (people[].name, personal_facts[].subject,
 * unanswered_questions[].sender); in a note with none of their words it leaves free-text that merely
 * MENTIONS them (promises, concerns, summaries) intact, exactly as the erasure keeps mentions. [P88-2] In a
 * note that holds their words, what the model read from them is withheld too (see restrictExtracted). A note whose messages were ENTIRELY the
 * restricted party's loses its rendered text too (nothing left to send), and a message-free note (voice/
 * paste) that is ABOUT the restricted party has its raw text withheld whole.
 *
 * It never mutates the stored note — the real record is untouched (still stored, still exported). It
 * returns a shallow copy for consumers to read.
 */
export function restrictNote(note: NoteRecord, r: Restriction): NoteRecord {
  if (!r.active) return note;

  const hadMessages = (note.messages?.length ?? 0) > 0;
  const messages: ImportedMessage[] | null = note.messages
    ? note.messages.filter((m) => !r.restrictsWho(m.sender))
    : note.messages;
  const extracted = restrictExtracted(note.extracted, r, theirWords(note, r));
  // [P88-2] a "Move it?" card lists names read from the chat: one naming them is withheld
  const move = note.moveSuggestion;
  const moveSuggestion = move && (move.mentioned.some((n) => r.restrictsWho(n)) || r.restrictsWho(move.toClientName) || r.restrictsText(move.reason)) ? null : move;

  let rawText = note.rawText;
  if (hadMessages) {
    // A message note's rendered text is derived from its messages; when none survive, there is nothing
    // left to surface, so drop the stale raw concatenation too.
    if ((messages?.length ?? 0) === 0) rawText = null;
    // [P40-2] Some were removed: the stored concatenation still holds their lines, so the surfacing text is
    // rebuilt from the surviving messages only.
    else if (messages!.length < note.messages!.length) rawText = messages!.map((m) => `${m.sender}: ${m.body}`).join('\n');
  } else if (noteIsAboutRestricted(note, r)) {
    // A message-free note (voice/paste) that is about the restricted party is withheld whole.
    rawText = null;
  } else if (rawText) {
    // [P47] A pasted chat not yet parsed: their own lines ("Khalid: …", "[date] Khalid: …") are their messages, withheld
    // like parsed ones; the rest stays. A paste in the rep's own words that only mentions them has no such line: kept.
    rawText = withoutTheirLines(rawText, r);
  }

  return { ...note, messages, extracted, rawText, ...(move !== undefined ? { moveSuggestion } : {}) };
}

/** "Name: text" or "[when] Name: text" (a WhatsApp-style line); the speaker is the part before the first colon. */
const SPEAKER_LINE = /^\s*(?:\[[^\]]{1,40}\]\s*(?:-\s*)?)?([^:\n]{1,60}):\s/;

function withoutTheirLines(text: string, r: Restriction): string | null {
  const lines = text.split('\n');
  const kept = lines.filter((l) => { const m = SPEAKER_LINE.exec(l); return !(m && r.restrictsWho(m[1]!.trim())); });
  if (kept.length === lines.length) return text;
  return kept.some((l) => l.trim()) ? kept.join('\n') : null;
}

/** True if the note (its messages or its structured who-fields) is about a restricted counterparty. */
export function noteIsAboutRestricted(note: NoteRecord, r: Restriction): boolean {
  if (!r.active) return false;
  if ((note.messages ?? []).some((m) => r.restrictsWho(m.sender))) return true;
  const ex = note.extracted;
  if (!ex || typeof ex !== 'object') return false;
  const e = ex as Record<string, unknown>;
  const whoIn = (arr: unknown, key: string): boolean =>
    Array.isArray(arr) && arr.some((x) => r.restrictsWho((x as Record<string, unknown>)?.[key] as string | undefined));
  return whoIn(e.people, 'name') || whoIn(e.personal_facts, 'subject') || whoIn(e.unanswered_questions, 'sender');
}

/** [P88-2] Their own words in this note: the bodies of their messages, or, in a paste not yet parsed, their lines. */
function theirWords(note: NoteRecord, r: Restriction): string[] {
  const out: string[] = [];
  if ((note.messages?.length ?? 0) > 0) {
    for (const m of note.messages!) if (r.restrictsWho(m.sender)) out.push(m.body);
  } else if (note.rawText) {
    for (const l of note.rawText.split('\n')) {
      const m = SPEAKER_LINE.exec(l);
      if (m && r.restrictsWho(m[1]!.trim())) out.push(l.slice(m[0].length));
    }
  }
  return out.map((b) => b.trim().toLowerCase()).filter((b) => b.length > 0);
}

type Item = Record<string, unknown>;
const str = (v: unknown): string => (typeof v === 'string' ? v : '');

/**
 * Remove the restricted party's structured who-field entries. [P88-2 · owner, 26 Nov] And when the note holds their
 * own words, what the model read from them, named or not (the rule P87 set for pointers, applied to the note's own
 * output): the free text read from the whole chat (summary, concerns, next steps) cannot be told apart from their
 * part, so it is withheld; a structured copy (promise, key date, requirement, personal fact, pointer, meeting) is
 * withheld when its quote is one of their messages, its text names them, or it has no quote to show it is not
 * theirs. A copy quoting someone else stays. A note with none of their words keeps every mention.
 */
function restrictExtracted(extracted: unknown, r: Restriction, theirs: string[]): unknown {
  if (!extracted || typeof extracted !== 'object') return extracted;
  const e = extracted as Record<string, unknown>;
  const dropBy = (arr: unknown, key: string): unknown =>
    Array.isArray(arr) ? arr.filter((x) => !r.restrictsWho((x as Record<string, unknown>)?.[key] as string | undefined)) : arr;
  const who: Record<string, unknown> = {
    ...e,
    people: dropBy(e.people, 'name'),
    personal_facts: dropBy(e.personal_facts, 'subject'),
    unanswered_questions: dropBy(e.unanswered_questions, 'sender'),
  };
  if (theirs.length === 0) return who;
  const isTheirs = (quote: string): boolean => {
    const q = quote.trim().toLowerCase();
    return q.length > 0 && theirs.some((b) => b.includes(q) || q.includes(b));
  };
  const withheld = (quotes: string[], texts: string[]): boolean =>
    quotes.every((q) => !q.trim()) || quotes.some(isTheirs) || texts.some((t) => r.restrictsText(t));
  const keep = (arr: unknown, quotes: (x: Item) => string[], texts: (x: Item) => string[]): unknown =>
    Array.isArray(arr) ? arr.filter((x: Item) => !withheld(quotes(x), texts(x))) : arr;
  const span = (x: Item) => [str(x.source_span)];
  const meeting = who.meeting as Item | null | undefined;
  const out: Record<string, unknown> = {
    ...who,
    ...(typeof e.summary === 'string' ? { summary: '' } : {}),
    ...(Array.isArray(e.concerns) ? { concerns: [] } : {}),
    ...(Array.isArray(e.next_steps) ? { next_steps: [] } : {}),
    promises: keep(who.promises, span, (x) => [str(x.text)]),
    key_dates: keep(who.key_dates, span, (x) => [str(x.description)]),
    requirements: keep(who.requirements, (x) => [str(x.requirement_raw) || str(x.source_span)], (x) => [str(x.text)]),
    personal_facts: keep(who.personal_facts, span, (x) => [str(x.fact)]),
    pointers: keep(who.pointers, (x) => (Array.isArray(x.receipts) ? (x.receipts as Item[]).map((rc) => str(rc.source_span)) : []), (x) => [str(x.text)]),
    ...(meeting && typeof meeting === 'object' ? { meeting: withheld(span(meeting), [str(meeting.title), str(meeting.datetime_raw)]) ? null : meeting } : {}),
  };
  for (const k of Object.keys(out)) if (out[k] === undefined && !(k in e)) delete out[k]; // add no field the note did not have
  return out;
}
