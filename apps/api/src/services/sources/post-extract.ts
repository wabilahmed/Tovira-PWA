import type { ImportedMessage } from '../../ports/note-repository.js';
import type { Extraction } from '../extraction/types.js';

/**
 * [P101 · owner, Prompt 96, 22 Dec] Deterministic write-time checks for the two new sources. The certified extraction
 * prompt is not changed and the model is never asked to police itself: these run on what it returned, before storage.
 * Tovira may remove a date for safety; it never adds or changes a word.
 */
const squash = (s: string): string => s.trim().toLowerCase().replace(/\s+/g, ' ');

/** Emails: a person who was only copied in is recorded as a person, never as the client. Returns how many were added. */
export function addCopiedIn(extraction: Extraction, messages: ImportedMessage[]): number {
  const known = new Set(extraction.people.map((p) => squash(p.name ?? '')).filter(Boolean));
  for (const m of messages) known.add(squash(m.sender.replace(/<[^>]*>/g, ''))); // someone who wrote is not "copied in"
  let added = 0;
  for (const m of messages) {
    for (const raw of m.copiedIn ?? []) {
      const name = raw.trim().replace(/\s+/g, ' ');
      if (!name || known.has(squash(name))) continue;
      known.add(squash(name));
      extraction.people.push({ name, role: null, reports_to: null, decision_role: 'unknown', notes: 'Copied in on the emails.', source_span: null, source_message_at: m.sentAt });
      added += 1;
    }
  }
  return added;
}

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const DAYS_IN = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const NO_SUCH_DAY = /\b(thirty[- ]?(second|third|fourth|fifth|sixth|seventh|eighth|ninth)|fortieth|forty[- ]?\w+th|fiftieth|fifty[- ]?\w+|sixtieth|seventieth|eightieth|ninetieth|hundredth)\b/i;
/** What a transcriber writes where it could not hear. */
const UNCLEAR = /[[(]\s*(inaudible|unclear|unintelligible|crosstalk|indistinct|\?+)\s*[\])]|\?{3,}/i;

function dayNumber(raw: string): number | null {
  const m = /\b(\d{1,3})(?:st|nd|rd|th)\b/i.exec(raw) ?? /\b(?:the|on)\s+(\d{1,3})\b/i.exec(raw) ?? new RegExp(`\\b(?:${MONTHS.join('|')})\\s+(\\d{1,3})\\b`, 'i').exec(raw);
  return m ? Number(m[1]) : null;
}

/** True when the phrase cannot be trusted as a date: a day that does not exist, or a weekday that contradicts the
 *  date it was resolved to (the classic mishearing: "the 15th" for "the 12th"). */
function unclearDate(raw: string | null | undefined, resolved: string | null | undefined): boolean {
  if (!raw) return false;
  if (NO_SUCH_DAY.test(raw)) return true;
  const day = dayNumber(raw);
  const month = MONTHS.findIndex((m) => new RegExp(`\\b${m}\\b`, 'i').test(raw));
  if (day !== null && (day < 1 || day > (month >= 0 ? DAYS_IN[month]! : 31))) return true;
  const weekday = WEEKDAYS.findIndex((w) => new RegExp(`\\b${w}\\b`, 'i').test(raw));
  if (weekday >= 0 && day !== null && resolved && /^\d{4}-\d{2}-\d{2}/.test(resolved)) {
    const d = new Date(`${resolved.slice(0, 10)}T00:00:00Z`);
    if (d.getUTCDate() === day && d.getUTCDay() !== weekday) return true;
  }
  return false;
}

/**
 * Calls: a promise or a date that does not read clearly is not stored as fact. Its date is cleared (the words stay,
 * so the rep is asked to confirm it: "check this") and a promise is marked low confidence. Returns how many items
 * were marked.
 */
export function checkTranscriptClarity(extraction: Extraction): number {
  let marked = 0;
  for (const p of extraction.promises) {
    const garbled = UNCLEAR.test(p.source_span ?? '');
    if (!garbled && !unclearDate(p.due_raw, p.resolved_due_date ?? p.due_date)) continue;
    p.due_date = null;
    p.resolved_due_date = null;
    p.resolution = null;
    p.confidence = 'low';
    marked += 1;
  }
  for (const k of extraction.key_dates) {
    const garbled = UNCLEAR.test(k.source_span ?? '');
    if (!garbled && !unclearDate(k.date_raw, k.resolved_date ?? k.date)) continue;
    k.date = null;
    k.resolved_date = null;
    k.resolution = null;
    marked += 1;
  }
  return marked;
}
