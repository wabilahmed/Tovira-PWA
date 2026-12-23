/**
 * [P101] Email thread reader: a pasted email or thread (or the text of a PDF of one), or an .eml file.
 *
 * Pure functions: no DB, no clock, no network, no logging (email content is never logged). The trust rules:
 *  - The whole thread is read once. An email that is quoted in several replies appears ONCE.
 *  - A quoted earlier email is not thrown away: it is recovered as its own email, with the sender and date its
 *    quote header gives. Each email keeps its OWN sender and date; a forwarded email keeps the original ones.
 *  - A date is never guessed. No year, or an all-numeric date whose day/month order is unknown, is null.
 *  - Signatures, legal footers and tracking text are cut only from a recognised marker to the end of that
 *    email's body. A sentence in the middle is never removed. When unsure, the text is kept.
 *  - Attachments are listed by name and never read.
 *
 * [P104 · owner, 23 Dec] A conversation printed to PDF from Gmail or from Outlook is read too (see "printed to
 * PDF" below): what the printer added to each page is taken out, and each printed message keeps its own sender and
 * date. The same rules hold: a date that does not read one way only is null, and a sender is never made up.
 */
import type { EmailParseResult, ParsedEmail, ParsedPerson } from './types.js';

// ───────────────────────────────────────────── shared small helpers ─────────────────────────────────────────────

interface Meta {
  from: ParsedPerson;
  to: ParsedPerson[];
  cc: ParsedPerson[];
  sentAt: string | null;
  subject: string | null;
}

/** One email before cleaning: its own lines (quotes already taken out). */
interface RawEmail extends Meta {
  lines: string[];
  forwarded: boolean;
}

const NOBODY: ParsedPerson = { name: null, email: null };
const emptyMeta = (): Meta => ({ from: { ...NOBODY }, to: [], cc: [], sentAt: null, subject: null });

// A thread nested deeper than this is not a real thread; the rest is kept as plain text instead of recursing.
const MAX_DEPTH = 40;

const REASON_EMPTY = 'There is no email text here to read. Paste the email or the whole thread and try again.';
const REASON_NO_TEXT = 'Tovira could not find any email text to read here. Paste the whole email, or upload the email file.';
const REASON_NOT_EML = 'This file does not look like an email. Save the email as an .eml file, or paste its text instead.';

const hasWords = (s: string): boolean => /[\p{L}\p{N}]/u.test(s);
const isBlank = (s: string | undefined): boolean => s === undefined || s.trim() === '';

/** Unix newlines, ordinary spaces, no invisible or control characters. Words are never changed. */
function normalizeText(text: string): string {
  let out = '';
  for (const ch of text.replace(/\r\n?/g, '\n')) {
    const c = ch.codePointAt(0) ?? 0;
    if (c === 0x0a || c === 0x09) out += ch;
    else if (c < 0x20 || c === 0x7f) continue;
    else if (c === 0xa0 || c === 0x202f || c === 0x2007 || c === 0x2009) out += ' ';
    else if (c === 0x200b || c === 0x200e || c === 0x200f || c === 0x2060 || c === 0xfeff) continue;
    else out += ch;
  }
  return out;
}

/** A PDF often flattens an Outlook header block onto one line; put each header back on its own line. */
function toLines(text: string): string[] {
  const lines: string[] = [];
  for (const line of normalizeText(text).split('\n')) {
    if (/^From:\s.+?\s(?:Sent|Date):\s.+?\sTo:\s/.test(line)) {
      lines.push(...line.replace(/\s+(?=(?:Sent|Date|To|Cc|Subject):\s)/g, '\n').split('\n'));
    } else lines.push(line);
  }
  return lines;
}

// ───────────────────────────────────────────────────── dates ─────────────────────────────────────────────────────

const MONTH_NAMES = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const MONTH_ALT = [...MONTH_NAMES, 'jan', 'feb', 'mar', 'apr', 'jun', 'jul', 'aug', 'sept', 'sep', 'oct', 'nov', 'dec'].join('|');
// "3 Nov 2026", "03 November 2026", "3rd of November, 2026", "03-Nov-2026".
const DMY_RE = new RegExp(`(?<!\\d)(\\d{1,2})(?:st|nd|rd|th)?[\\s.-]+(?:of\\s+)?(${MONTH_ALT})(?![a-z])\\.?,?[\\s-]+(\\d{4})(?!\\d)`, 'i');
// "Nov 3, 2026", "November 3rd 2026".
const MDY_RE = new RegExp(`(?<![a-z])(${MONTH_ALT})(?![a-z])\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(\\d{4})(?!\\d)`, 'i');
const ISO_RE = /(?<!\d)(\d{4})-(\d{2})-(\d{2})(?!\d)/;
const TIME_SRC = '(?<![\\d:])(\\d{1,2}):(\\d{2})(?::\\d{2})?(?:\\s*([ap])\\.?m\\b\\.?)?';

const monthNumber = (name: string): number => MONTH_NAMES.findIndex((m) => m.startsWith(name.toLowerCase().slice(0, 3))) + 1;
const pad = (n: number, width = 2): string => String(n).padStart(width, '0');

/**
 * A date as written, to 'YYYY-MM-DDTHH:MM', or null. Never guesses:
 *  - the month must be a NAME, or the date must be ISO (YYYY-MM-DD). 03/04/2026 could be March or April: null.
 *  - no four-digit year: null (a two-digit year is not trusted either).
 *  - the time is the wall-clock time AS WRITTEN; a time-zone offset is ignored, never applied.
 *  - when the text gives a date but no time at all, the time part is '00:00'. That is the one filled-in value
 *    here: the type has no date-only form, and the day itself is what was written.
 *  - a date or time that cannot exist (31 February, 29:14) is null, not rounded.
 */
function parseDate(raw: string | undefined): string | null {
  if (!raw) return null;
  const s = raw.replace(/\s+/g, ' ').trim();
  let y: number;
  let mo: number;
  let d: number;
  let start: number;
  let end: number;
  const iso = ISO_RE.exec(s);
  const dmy = iso ? null : DMY_RE.exec(s);
  const mdy = iso || dmy ? null : MDY_RE.exec(s);
  if (iso) [y, mo, d, start, end] = [Number(iso[1]), Number(iso[2]), Number(iso[3]), iso.index, iso.index + iso[0].length];
  else if (dmy) [y, mo, d, start, end] = [Number(dmy[3]), monthNumber(dmy[2] ?? ''), Number(dmy[1]), dmy.index, dmy.index + dmy[0].length];
  else if (mdy) [y, mo, d, start, end] = [Number(mdy[3]), monthNumber(mdy[1] ?? ''), Number(mdy[2]), mdy.index, mdy.index + mdy[0].length];
  else return null;
  if (y < 1970 || mo < 1 || mo > 12 || d < 1 || d > new Date(Date.UTC(y, mo, 0)).getUTCDate()) return null;

  const time = timeBeside(s, start, end);
  return time === null ? null : `${pad(y, 4)}-${pad(mo)}-${pad(d)}T${time}`;
}

/** The time written beside a date that sits at [start, end) of `s`: 'HH:MM', '00:00' when none is written, and
 *  null when the time cannot exist. The time normally follows the date; some clients put it first. */
function timeBeside(s: string, start: number, end: number): string | null {
  const timeRe = new RegExp(TIME_SRC, 'i');
  const t = timeRe.exec(s.slice(end)) ?? timeRe.exec(s.slice(0, start));
  let hh = 0;
  let mm = 0;
  if (t) {
    hh = Number(t[1]);
    mm = Number(t[2]);
    const half = t[3]?.toLowerCase();
    if (half && hh >= 1 && hh <= 12) hh = (hh % 12) + (half === 'p' ? 12 : 0);
    if (hh > 23 || mm > 59) return null;
  }
  return `${pad(hh)}:${pad(mm)}`;
}

const NUMERIC_DATE_RE = /(?<![\d/.-])(\d{1,2})([/.-])(\d{1,2})\2(\d{4})(?![\d/.-])/;
const WEEKDAY_RE = /(?<![a-z])(sun|mon|tue|wed|thu|fri|sat)(?:s|day|sday|nesday|r|rs|rsday|urday)?(?![a-z])/i;
const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const daysIn = (y: number, mo: number): number => new Date(Date.UTC(y, mo, 0)).getUTCDate();

/**
 * An all-number date on the date line of a printed message ("Tue 12/15/2026 9:41 AM"), or null. It is read only
 * when it can be read ONE way: day-then-month and month-then-day must not both be real dates (12/15 has no month
 * 15; 03/04 could be March or April, so it is null). A weekday written beside it must be that day's weekday, or
 * it is null. Four-digit year only. Nothing is assumed about the country the printer was set to.
 */
function parseNumericDate(raw: string): string | null {
  const s = raw.replace(/\s+/g, ' ').trim();
  const m = NUMERIC_DATE_RE.exec(s);
  if (!m) return null;
  const [a, b, y] = [Number(m[1]), Number(m[3]), Number(m[4])];
  if (y < 1970) return null;
  const readings = new Set<string>();
  if (b >= 1 && b <= 12 && a >= 1 && a <= daysIn(y, b)) readings.add(`${pad(b)}-${pad(a)}`); // day, month
  if (a >= 1 && a <= 12 && b >= 1 && b <= daysIn(y, a)) readings.add(`${pad(a)}-${pad(b)}`); // month, day
  if (readings.size !== 1) return null;
  const day = `${pad(y, 4)}-${[...readings][0] ?? ''}`;
  const weekday = WEEKDAY_RE.exec(s);
  if (weekday && WEEKDAYS[new Date(`${day}T00:00:00Z`).getUTCDay()] !== (weekday[1] ?? '').toLowerCase()) return null;
  const time = timeBeside(s, m.index, m.index + m[0].length);
  return time === null ? null : `${day}T${time}`;
}

// ───────────────────────────────────────────────────── people ─────────────────────────────────────────────────────

const ADDR = "[^\\s<>()\\[\\],;:\"']+@[^\\s<>()\\[\\],;:\"']+";
const ANGLE_RE = new RegExp(`<\\s*(?:mailto:)?(${ADDR})\\s*>`, 'i');
const MAILTO_RE = new RegExp(`\\[\\s*mailto:\\s*(${ADDR})\\s*\\]`, 'i');
const PAREN_RE = new RegExp(`\\(\\s*(?:mailto:)?(${ADDR})\\s*\\)`, 'i');
const BARE_RE = new RegExp(`^(?:mailto:)?(${ADDR})(?:\\s*\\(([^)]*)\\))?$`, 'i');

function cleanName(raw: string, email: string | null): string | null {
  const name = raw
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[*"'\s]+|[*"'\s]+$/g, '')
    .trim();
  // The address repeated as the display name is not a name. A name is never made up from an address.
  if (!hasWords(name) || name.includes('@') || name.toLowerCase() === email) return null;
  return name;
}

/** One person, in any of the forms mail clients write. Never invents a name or an address. */
function parseOnePerson(raw: string): ParsedPerson | null {
  const s = raw.trim();
  if (!s) return null;
  const marked = ANGLE_RE.exec(s) ?? MAILTO_RE.exec(s) ?? PAREN_RE.exec(s);
  if (marked) {
    const email = (marked[1] ?? '').toLowerCase().replace(/\.+$/, '');
    return { name: cleanName(s.slice(0, marked.index), email), email };
  }
  const bare = BARE_RE.exec(s);
  if (bare) {
    const email = (bare[1] ?? '').toLowerCase().replace(/\.+$/, '');
    return { name: cleanName(bare[2] ?? '', email), email };
  }
  const name = cleanName(s, null);
  return name ? { name, email: null } : null;
}

/** Split a recipient list on ; (Outlook) or , (everyone else), but never inside quotes or brackets. */
function splitPeople(list: string): string[] {
  const split = (sep: string): string[] => {
    const out: string[] = [];
    let cur = '';
    let quoted = false;
    let depth = 0;
    for (const ch of list) {
      if (ch === '"') quoted = !quoted;
      else if (!quoted && (ch === '<' || ch === '(' || ch === '[')) depth++;
      else if (!quoted && (ch === '>' || ch === ')' || ch === ']')) depth = Math.max(0, depth - 1);
      if (ch === sep && !quoted && depth === 0) {
        out.push(cur);
        cur = '';
      } else cur += ch;
    }
    out.push(cur);
    return out;
  };
  // With semicolons, a comma belongs to a "Last, First" name. Two people are never merged into one.
  const bySemi = split(';');
  return bySemi.length > 1 ? bySemi : split(',');
}

function parsePeople(list: string | undefined, decode: (s: string) => string = (s) => s): ParsedPerson[] {
  if (!list) return [];
  const people: ParsedPerson[] = [];
  for (const piece of splitPeople(list)) {
    const p = parseOnePerson(decode(piece));
    if (p && !people.some((q) => q.email === p.email && q.name === p.name)) people.push(p);
  }
  return people;
}

// ─────────────────────────────────────── signatures, footers, tracking text ───────────────────────────────────────

// From one of these lines to the end of the email's body is not the sender's message.
const CUT_MARKERS: RegExp[] = [
  /^--\s*$/, // the standard signature delimiter
  /^sent from my\b.{0,60}$/i,
  /^sent from (?:outlook|mail|yahoo mail|proton ?mail|gmail)\b.{0,60}$/i,
  /^get outlook for (?:ios|android|mac)\b.{0,120}$/i,
  /^this (?:e-?mail|message|communication|transmission)\b[^.]{0,80}\b(?:confidential|privileged|intended (?:solely|only))/i,
  /^the information (?:contained )?in this (?:e-?mail|message)\b[^.]{0,80}\b(?:confidential|privileged)/i,
  /^confidentiality (?:notice|note|statement)\b/i,
  /^(?:legal )?disclaimer\s*(?:[:.-]|$)/i,
  /^(?:notice:\s*)?if you are not the intended recipient\b/i,
  /^please consider the environment before printing\b/i,
  /^(?:to |click here to |click to )?unsubscribe\b/i,
  /^you(?:'re| are) receiving this (?:e-?mail|message|newsletter) because\b/i,
  /^manage (?:your )?(?:e-?mail )?preferences\b/i,
];

// Whole lines that a mail tool added, wherever they sit. Never a sentence the sender wrote.
const JUNK_LINES: RegExp[] = [
  /^view (?:this (?:e-?mail|message) )?in (?:your |a )?(?:web )?browser\.?$/i,
  /^<?https?:\/\/\S*[?&]utm_[a-z]+=\S*>?$/i, // a tracking link on a line of its own
  /^virus-free\.?\s*\S*$/i,
  /^this e-?mail has been (?:checked|scanned) for viruses\b.*$/i,
];
const PLACEHOLDER_RE = /\[(?:image|cid):[^\]]*\]/gi;

const SIGNOFF =
  '(?:best regards|kind regards|warm regards|with regards|many thanks|thanks and regards|thanks & regards|best wishes|all the best|yours sincerely|yours faithfully|yours truly|thank you|regards|thanks|cheers|sincerely|warmly|best)';
// "Best regards," alone, or after the end of a sentence on the same line ("Speak soon. Best regards,").
const SIGNOFF_RE = new RegExp(`^(.*[.!?]\\s+)?${SIGNOFF}\\s*[,.!]?$`, 'i');
// "Regards, Omar": the sign-off and a short capitalised name on one line.
const SIGNOFF_NAME_RE = new RegExp(`^(.*[.!?]\\s+)?${SIGNOFF}\\s*,\\s*(\\S.*)$`, 'i');
const NAME_RE = /^\p{Lu}[\p{L}.'-]*(?:\s+\p{Lu}[\p{L}.'-]*){0,2}$/u;
const SIG_CONNECTORS = new Set(['of', 'and', 'for', 'the', 'at', 'in', 'de', 'al', 'bin', 'el', 'van', 'von']);
const MAX_SIGNATURE_LINES = 6;

/** A line that reads like part of a signature (name, title, company, phone, address, link), not a sentence. */
function looksLikeSignatureLine(line: string): boolean {
  const t = line.trim();
  if (t.length > 70 || /^p\.?s\.?(?:\W|$)/i.test(t)) return false;
  if (/[.?!]$/.test(t) && !/\b(?:llc|ltd|inc|co|corp|plc)\.$/i.test(t)) return false;
  const words = t.split(/\s+/);
  if (words.length > 10) return false;
  return words.every((w) => /^[^\p{Ll}]/u.test(w) || /[@.]/.test(w) || SIG_CONNECTORS.has(w.toLowerCase()));
}

/** Cut a trailing sign-off block. Returns the kept lines, or null when there is none to cut. */
function cutSignOff(lines: string[]): string[] | null {
  let tail = 0; // non-blank lines seen below the candidate
  for (let k = lines.length - 1; k >= 0 && tail <= MAX_SIGNATURE_LINES; k--) {
    const line = (lines[k] ?? '').trim();
    if (!line) continue;
    const plain = SIGNOFF_RE.exec(line);
    const named = plain ? null : SIGNOFF_NAME_RE.exec(line);
    if (plain || (named && NAME_RE.test((named[2] ?? '').trim()))) {
      const kept = lines.slice(0, k);
      // The sentence before the sign-off on the same line is the sender's message: keep it.
      const before = ((plain ?? named)?.[1] ?? '').trim();
      if (before) kept.push(before);
      return kept;
    }
    // Anything below a sign-off that reads like a sentence means this is not a signature: keep it all.
    if (!looksLikeSignatureLine(line)) return null;
    tail++;
  }
  return null;
}

/**
 * The email's own words: signature, mobile signature, legal footer and tracking text removed.
 * (Quoted replies are taken out earlier, by the thread reader, because they are recovered as emails.)
 * Conservative on purpose: text is cut only from a recognised marker line to the end, and a sign-off block is
 * cut only when every line under it looks like a name, title, phone or address.
 */
export function cleanEmailBody(body: string): string {
  let lines: string[] = [];
  for (const original of normalizeText(body).split('\n')) {
    const line = original.replace(PLACEHOLDER_RE, '').trimEnd();
    if (line.trim() === '' && original.trim() !== '') continue; // the line was only a placeholder
    if (JUNK_LINES.some((re) => re.test(line.trim()))) continue;
    lines.push(line);
  }
  const cutAt = lines.findIndex((line) => CUT_MARKERS.some((re) => re.test(line.trim())));
  if (cutAt !== -1) lines = lines.slice(0, cutAt);
  for (let pass = 0; pass < 2; pass++) {
    const kept = cutSignOff(lines);
    if (!kept) break;
    lines = kept;
  }
  return lines
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/^\n+/, '')
    .trimEnd();
}

// ─────────────────────────────────────────── thread: quotes and forwards ───────────────────────────────────────────

const HEADER_LINE_RE = /^\*{0,2}(From|Sent|Date|To|Cc|Bcc|Subject|Attachments|Reply-To|Importance)\s*:\*{0,2}[ \t]*(.*)$/i;
const FORWARD_MARK_RE = /^\s*(?:-{2,}\s*Forwarded message\s*-{2,}|Begin forwarded message:)\s*$/i;
const ORIGINAL_MARK_RE = /^\s*-{2,}\s*Original Message\s*-{2,}\s*$/i;
const RULE_LINE_RE = /^\s*[-_]{5,}\s*$/;
const QUOTED_RE = /^\s{0,3}>/;
const FORWARD_SUBJECT_RE = /^\s*(?:fw|fwd)\s*:/i;
const TZ_LEAD_RE = /^(?:[\s,]*(?:[+-]\d{4}|(?:GMT|UTC)(?:[+-]\d{1,2}(?::?\d{2})?)?|\([^)]{1,40}\))(?=[\s,]|$))*[\s,]*/;

const PEOPLE_KEYS = new Set(['to', 'cc', 'bcc', 'reply-to']);
const LEADING_ADDRESS_RE = new RegExp(`^<\\s*(?:mailto:)?${ADDR}\\s*>`, 'i');

/** A recipient list that a PDF wrapped with no indent: the list so far ends in a separator, or the new line opens
 *  with the "<address>" of the name the last line ended on. Anything else is not taken into the list. */
function continuesPeople(soFar: string, line: string): boolean {
  const t = line.trim();
  if (!t || HEADER_LINE_RE.test(t)) return false;
  return /[,;]\s*$/.test(soFar) || LEADING_ADDRESS_RE.test(t);
}

interface HeaderBlock {
  fields: Map<string, string>;
  /** Index of the first line after the block. */
  end: number;
}

/** Read "From: / Sent: / To: / Subject:" lines starting at `start`. Stops at the first line that is not one. */
function readHeaderBlock(lines: string[], start: number): HeaderBlock | null {
  const fields = new Map<string, string>();
  let last: string | null = null;
  let j = start;
  for (; j < lines.length; j++) {
    const line = lines[j] ?? '';
    const m = HEADER_LINE_RE.exec(line);
    if (m) {
      const key = (m[1] ?? '').toLowerCase();
      if (fields.has(key)) break; // a second "From:" is the next email
      fields.set(key, (m[2] ?? '').trim());
      last = key;
    } else if (last && (/^[ \t]+\S/.test(line) || (PEOPLE_KEYS.has(last) && continuesPeople(fields.get(last) ?? '', line)))) {
      fields.set(last, `${fields.get(last) ?? ''} ${line.trim()}`); // a wrapped recipient list
    } else break;
  }
  return fields.size > 0 ? { fields, end: j } : null;
}

function addAttachmentNames(list: string | undefined, attachments: string[]): void {
  if (!list) return;
  for (const piece of list.split(/[;,]/)) {
    const name = piece.replace(/\(\s*[\d.,]+\s*(?:bytes|[kmg]b)\s*\)/i, '').trim();
    if (name && !attachments.includes(name)) attachments.push(name);
  }
}

function metaFromFields(fields: Map<string, string>, attachments: string[]): Meta {
  addAttachmentNames(fields.get('attachments'), attachments);
  return {
    from: parseOnePerson(fields.get('from') ?? '') ?? { ...NOBODY },
    to: parsePeople(fields.get('to')),
    cc: parsePeople(fields.get('cc')),
    sentAt: parseDate(fields.get('sent') ?? fields.get('date')),
    subject: fields.get('subject')?.trim() || null,
  };
}

/** "On <date>, <name> wrote:" at line i, possibly wrapped over up to three lines. */
function readIntro(lines: string[], i: number): { meta: Meta; end: number } | null {
  if (!/^\s*On\s/i.test(lines[i] ?? '')) return null;
  let joined = '';
  for (let n = 0; n < 3 && i + n < lines.length; n++) {
    const part = (lines[i + n] ?? '').trim();
    if (!part) return null;
    joined = joined ? `${joined} ${part}` : part;
    if (joined.length > 400) return null;
    const m = /^On\s+(.{4,}?)\s+wrote:$/i.exec(joined);
    // A real intro carries a date or an address; "On reflection he wrote:" is a sentence.
    if (m && /[\d@]/.test(m[1] ?? '')) return { meta: introMeta(m[1] ?? ''), end: i + n + 1 };
  }
  return null;
}

/** Split "<date>, <person>" from a quote intro. The date is whatever is written; the person is the rest. */
function introMeta(inner: string): Meta {
  let datePart = '';
  let rest: string;
  const lastTime = [...inner.matchAll(new RegExp(TIME_SRC, 'gi'))].pop();
  const year = /(?<!\d)(?:19|20)\d{2}(?!\d)/.exec(inner);
  if (lastTime) {
    const end = lastTime.index + lastTime[0].length;
    datePart = inner.slice(0, end);
    rest = inner.slice(end).replace(TZ_LEAD_RE, '');
  } else if (year) {
    const end = year.index + year[0].length;
    datePart = inner.slice(0, end);
    rest = inner.slice(end);
  } else {
    // No date to anchor on ("On Monday, Sam Karimi <...> wrote:"): the person follows the last comma.
    const angle = inner.indexOf('<');
    const comma = inner.lastIndexOf(',', angle === -1 ? inner.length : angle);
    rest = comma !== -1 ? inner.slice(comma + 1) : angle !== -1 ? inner.slice(angle) : '';
  }
  const from = parseOnePerson(rest.replace(/^[\s,]+/, '')) ?? { ...NOBODY };
  return { ...emptyMeta(), from, sentAt: parseDate(datePart) };
}

/** End of a ">" block that starts at `start`: quoted lines, and blank lines that sit between quoted lines. */
function quoteBlockEnd(lines: string[], start: number): number {
  let end = start;
  for (let j = start; j < lines.length; j++) {
    const line = lines[j] ?? '';
    if (QUOTED_RE.test(line)) end = j + 1;
    else if (line.trim() !== '') break;
  }
  return end;
}

const unquote = (lines: string[]): string[] => lines.map((l) => l.replace(/^\s{0,3}> ?/, ''));

function firstNonBlank(lines: string[], from: number, limit = lines.length): number {
  let j = from;
  while (j < lines.length && j < limit && isBlank(lines[j])) j++;
  return j;
}

/**
 * Read one email's lines: what the sender wrote (`own`) and the earlier emails it quotes or forwards (`older`,
 * oldest first). Each earlier email is read the same way, so a quote inside a quote is recovered too.
 */
function recover(lines: string[], meta: Meta, forwarded: boolean, attachments: string[], depth: number): { older: RawEmail[]; own: RawEmail } {
  const ownLines: string[] = [];
  const older: RawEmail[] = [];
  const take = (rest: string[], m: Meta, fwd: boolean): void => {
    const r = recover(rest, m, fwd, attachments, depth + 1);
    older.push(...r.older, r.own);
  };
  let i = 0;
  while (i < lines.length) {
    const line = lines[i] ?? '';
    if (depth >= MAX_DEPTH) {
      ownLines.push(line);
      i++;
      continue;
    }

    // 1. An explicit forward: everything below is the forwarded thread, with its ORIGINAL senders and dates.
    if (FORWARD_MARK_RE.test(line)) {
      const hb = readHeaderBlock(lines, firstNonBlank(lines, i + 1));
      if (hb && (hb.fields.has('from') || hb.fields.size >= 2)) take(lines.slice(hb.end), metaFromFields(hb.fields, attachments), true);
      else take(lines.slice(i + 1), emptyMeta(), true); // no header lines: the sender is unknown, never the forwarder
      break;
    }

    // 2. "On <date>, <name> wrote:" then the quoted email, with ">" marks or (copied from the screen) without.
    const intro = readIntro(lines, i);
    if (intro) {
      const next = firstNonBlank(lines, intro.end);
      if (next < lines.length && QUOTED_RE.test(lines[next] ?? '')) {
        const end = quoteBlockEnd(lines, next);
        take(unquote(lines.slice(next, end)), intro.meta, forwarded);
        i = end;
        continue; // text under the quote still belongs to this email
      }
      take(lines.slice(intro.end), intro.meta, forwarded);
      break;
    }

    // 3. Outlook: a From/Sent/To/Subject block, under a rule or "-----Original Message-----", or on its own.
    //    Outlook writes a reply and a forward the same way; it is a forward when this email's subject says so.
    const underRule = RULE_LINE_RE.test(line) || ORIGINAL_MARK_RE.test(line);
    if (underRule || /^\*{0,2}From\s*:/i.test(line)) {
      const hb = readHeaderBlock(lines, underRule ? firstNonBlank(lines, i + 1, i + 3) : i);
      // With no rule above it, one stray "From:" line in a sentence must not split the email: ask for more.
      if (hb && hb.fields.has('from') && hb.fields.size >= (underRule ? 2 : 3)) {
        take(lines.slice(hb.end), metaFromFields(hb.fields, attachments), forwarded || FORWARD_SUBJECT_RE.test(meta.subject ?? ''));
        break;
      }
    }

    // 4. A ">" block with no intro: nothing says who wrote it, so it is stripped and given to nobody.
    //    Emails quoted inside it that do name their sender are still recovered.
    if (QUOTED_RE.test(line)) {
      const end = quoteBlockEnd(lines, i);
      older.push(...recover(unquote(lines.slice(i, end)), emptyMeta(), forwarded, attachments, depth + 1).older);
      i = end;
      continue;
    }

    ownLines.push(line);
    i++;
  }
  return { older, own: { ...meta, lines: ownLines, forwarded } };
}

// ─────────────────────────────── printed to PDF: Gmail and Outlook print layouts ───────────────────────────────
// [P104] Built from knowledge of the two print layouts. A PDF's text layer gives lines in drawing order: the sender
// and the date of one printed message may be one line or two, in either order, and what the printer puts on every
// page (the mail address bar, the page number, the time of printing, the window title) lands in the middle of a body.

const PRINT_URL_SRC = 'https?://(?:mail\\.google\\.com/mail|outlook\\.(?:office|office365|live)\\.com)/\\S*';
const PAGE_COUNT_SRC = '(?:Page\\s+)?\\d{1,3}\\s*(?:/|of)\\s*\\d{1,3}';
const PRINT_STAMP_SRC = '\\d{1,2}[/.]\\d{1,2}[/.]\\d{2,4},?\\s+\\d{1,2}:\\d{2}(?::\\d{2})?(?:\\s*[AP]M)?';
const PRINT_TITLE_SRC = '(?:Gmail - .+|.+ - Gmail|Mail - .+ - Outlook)';
// Always the printer's, never a sentence a person wrote: taken out wherever they sit.
const PRINT_URL_LINE_RE = new RegExp(`^(?:${PAGE_COUNT_SRC}\\s+)?${PRINT_URL_SRC}(?:\\s+${PAGE_COUNT_SRC})?$`, 'i');
const PRINT_STAMPED_TITLE_RE = new RegExp(`^(?:${PRINT_STAMP_SRC}\\s+${PRINT_TITLE_SRC}|${PRINT_TITLE_SRC}\\s+${PRINT_STAMP_SRC})$`, 'i');
const PAGE_OF_RE = /^Page \d{1,3} of \d{1,3}$/i;
const QUOTED_HIDDEN_RE = /^\[Quoted text hidden\]$/i;
// A person could have written these on a line of their own, so they are taken out only when the text also carries
// a mail address bar or a stamped title, which says a browser printed it.
const PRINT_TITLE_RE = new RegExp(`^${PRINT_TITLE_SRC}$`, 'i');
const PRINT_STAMP_RE = new RegExp(`^${PRINT_STAMP_SRC}$`, 'i');
const BARE_PAGE_COUNT_RE = /^(\d{1,3})\s*\/\s*(\d{1,3})$/;

/** Take out what the printer added to each page. Words a person wrote are never changed. */
function stripPrintFurniture(lines: string[]): string[] {
  const always = (t: string): boolean => PRINT_URL_LINE_RE.test(t) || PRINT_STAMPED_TITLE_RE.test(t) || PAGE_OF_RE.test(t) || QUOTED_HIDDEN_RE.test(t);
  const browser = lines.some((l) => PRINT_URL_LINE_RE.test(l.trim()) || PRINT_STAMPED_TITLE_RE.test(l.trim()));
  const kept = lines.filter((line) => {
    const t = line.trim();
    if (always(t)) return false;
    if (!browser) return true;
    const count = BARE_PAGE_COUNT_RE.exec(t);
    if (count && Number(count[1]) >= 1 && Number(count[1]) <= Number(count[2])) return false;
    return !PRINT_TITLE_RE.test(t);
  });
  if (!browser) return kept;
  // The time of printing on a line of its own. Outlook prints a message's own date the same way, so a line that
  // is the date line of a printed message is kept.
  const used = new Set<number>();
  kept.forEach((line, i) => {
    if (!PRINT_STAMP_RE.test(line.trim())) return;
    let prev = i - 1;
    if (prev >= 0 && isBlank(kept[prev])) prev--;
    if (readPrintRow(kept, i) || (prev >= 0 && (readPrintRow(kept, prev)?.end ?? 0) > i)) used.add(i);
  });
  return kept.filter((line, i) => used.has(i) || !PRINT_STAMP_RE.test(line.trim()));
}

const BARE_LABEL_RE = /^\*{0,2}(From|Sent|Date|To|Cc|Bcc|Subject|Attachments|Reply-To|Importance)\s*:\*{0,2}\s*$/i;
const BARE_FROM_RE = /^\*{0,2}From\s*:\*{0,2}\s*$/i;

/**
 * A printed header whose labels and values came out on separate lines ("From:" / the sender / "Sent:" / the date):
 * each value goes back beside its label. Only from a bare "From:" line, and only when at least two labels are
 * each followed by a value, so one lone label with body text under it is left alone.
 */
function joinSplitLabels(lines: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? '';
    if (!BARE_FROM_RE.test(line)) {
      out.push(line);
      continue;
    }
    const block: string[] = [];
    let pairs = 0;
    let j = i;
    while (j < lines.length) {
      const label = lines[j] ?? '';
      const value = lines[j + 1] ?? '';
      if (BARE_LABEL_RE.test(label) && value.trim() !== '' && !HEADER_LINE_RE.test(value)) {
        block.push(`${label.trim()} ${value.trim()}`);
        pairs++;
        j += 2;
      } else if (HEADER_LINE_RE.test(label)) {
        block.push(label);
        j++;
      } else break;
    }
    if (pairs >= 2) {
      out.push(...block);
      i = j - 1;
    } else out.push(line);
  }
  return out;
}

/**
 * Classic Outlook prints the name of the mailbox owner on the first line, above the newest email's header. That
 * line is not an email. It is skipped only when it is exactly the name or the address of someone the thread's own
 * header lines name; any other first line is kept and read as before.
 */
function afterMailboxLine(lines: string[], start: number): number {
  const first = (lines[start] ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
  if (!first || first.length > 80 || HEADER_LINE_RE.test(lines[start] ?? '')) return start;
  let j = firstNonBlank(lines, start + 1);
  if (RULE_LINE_RE.test(lines[j] ?? '')) j = firstNonBlank(lines, j + 1);
  const hb = readHeaderBlock(lines, j);
  if (!hb || !hb.fields.has('from') || hb.fields.size < 3) return start;
  for (const line of lines) {
    const m = HEADER_LINE_RE.exec(line);
    const key = (m?.[1] ?? '').toLowerCase();
    if (key !== 'from' && key !== 'to' && key !== 'cc') continue;
    for (const p of parsePeople(m?.[2])) if (p.name?.toLowerCase() === first || p.email === first) return j;
  }
  return start;
}

const PERSON_ONLY_RE = new RegExp(`^[^<>@]{0,100}<\\s*(?:mailto:)?${ADDR}\\s*>$`, 'i');
const MESSAGE_COUNT_RE = /^\d{1,4} messages?$/i;
const RECIPIENT_LINE_RE = /^(To|Cc|Bcc|Reply-To)\s*:[ \t]*(.*)$/i;

/** A short line with a number in it and no address: where a printed message's date sits. Whether it READS as a
 *  date is decided later; a line that does not is a date the rep is asked for, never a reason to merge two emails. */
function isDateLine(line: string): boolean {
  const t = line.trim();
  return t.length >= 4 && t.length <= 60 && /\d/.test(t) && !/[<>@]/.test(t) && t.split(/\s+/).length <= 9 && !HEADER_LINE_RE.test(t) && !MESSAGE_COUNT_RE.test(t);
}

/** "<date> Name <address>" on one line (the date drawn first): the date ends at its time, the sender is the rest. */
function splitDateFirst(line: string): [date: string, person: string] | null {
  if (!line.endsWith('>')) return null;
  for (const t of line.matchAll(new RegExp(TIME_SRC, 'gi'))) {
    const cut = t.index + t[0].length;
    const tail = line.slice(cut).trim();
    if (PERSON_ONLY_RE.test(tail) && isDateLine(line.slice(0, cut))) return [line.slice(0, cut), tail];
  }
  return null;
}

/** "Name <address>" and nothing else on the line (not a date and a sender together). */
const isPersonLine = (line: string): boolean => PERSON_ONLY_RE.test(line) && !splitDateFirst(line);

interface PrintRow {
  start: number;
  /** Index of the first line of the message's body. */
  end: number;
  meta: Meta;
}

/**
 * The head of one message as Gmail and Outlook on the web print it: "Name <address>" and the date (one line or
 * two, either order), then a "To:" or "Cc:" line. All three are needed, and the sender must carry an address:
 * a name with no address, or a name and a date with no recipient line under them, is not a message head.
 */
function readPrintRow(lines: string[], i: number): PrintRow | null {
  const line = (lines[i] ?? '').trim();
  if (!line || line.length > 260) return null;
  const near = (from: number): number => firstNonBlank(lines, from, from + 1); // at most one blank line between
  let person: string | null = null;
  let date = '';
  let next = i + 1;
  const joined = /^(.*>)\s+([^<>]+)$/.exec(line);
  const dateFirst = splitDateFirst(line);
  if (joined && PERSON_ONLY_RE.test(joined[1] ?? '') && isDateLine(joined[2] ?? '')) {
    person = joined[1] ?? '';
    date = joined[2] ?? '';
  } else if (dateFirst) {
    [date, person] = dateFirst;
  } else if (isPersonLine(line)) {
    const j = near(i + 1);
    if (isDateLine(lines[j] ?? '')) {
      person = line;
      date = (lines[j] ?? '').trim();
      next = j + 1;
    }
  } else if (isDateLine(line)) {
    const j = near(i + 1);
    const below = (lines[j] ?? '').trim();
    if (isPersonLine(below)) {
      person = below;
      date = line;
      next = j + 1;
    }
  }
  if (person === null) return null;
  const from = parseOnePerson(person);
  if (!from?.email) return null;

  const fields = new Map<string, string>();
  let last: string | null = null;
  let j = near(next);
  for (; j < lines.length; j++) {
    const m = RECIPIENT_LINE_RE.exec((lines[j] ?? '').trim());
    if (m) {
      const key = (m[1] ?? '').toLowerCase();
      if (fields.has(key)) break;
      fields.set(key, (m[2] ?? '').trim());
      last = key;
    } else if (last && continuesPeople(fields.get(last) ?? '', lines[j] ?? '')) {
      fields.set(last, `${fields.get(last) ?? ''} ${(lines[j] ?? '').trim()}`);
    } else break;
  }
  if (fields.size === 0) return null;
  const sentAt = parseDate(date) ?? parseNumericDate(date);
  return { start: i, end: j, meta: { from, to: parsePeople(fields.get('to')), cc: parsePeople(fields.get('cc')), sentAt, subject: null } };
}

const FILE_SIZE_SRC = '\\d+(?:[.,]\\d+)?\\s?(?:bytes|[KMG]B?)';
const FILE_NAME_SRC = '[^\\s@][^@]{0,118}\\.[A-Za-z][A-Za-z0-9]{1,4}';
const FILE_AND_SIZE_RE = new RegExp(`^(${FILE_NAME_SRC})\\s+${FILE_SIZE_SRC}$`, 'i');
const FILE_SIZE_RE = new RegExp(`^${FILE_SIZE_SRC}$`, 'i');
const FILE_NAME_RE = new RegExp(`^${FILE_NAME_SRC}$`);

/**
 * Gmail lists a message's attachments under it: a file name with its size beside or under it ("quote.pdf", "120K").
 * They are named for the rep and taken out of the body. Only from the END of the message, and only a name that has
 * a size with it: a file name the sender wrote in a sentence, or alone on the last line, stays in the body.
 */
function takeListedAttachments(lines: string[], attachments: string[]): string[] {
  const kept = [...lines];
  const names: string[] = [];
  const lastLine = (): string => {
    while (kept.length > 0 && isBlank(kept[kept.length - 1])) kept.pop();
    return (kept[kept.length - 1] ?? '').trim();
  };
  for (;;) {
    const last = lastLine();
    const both = FILE_AND_SIZE_RE.exec(last);
    if (both && !(both[1] ?? '').includes('://')) {
      names.unshift((both[1] ?? '').trim());
      kept.pop();
      continue;
    }
    const above = (kept[kept.length - 2] ?? '').trim();
    if (FILE_SIZE_RE.test(last) && FILE_NAME_RE.test(above) && !above.includes('://')) {
      names.unshift(above);
      kept.splice(-2);
      continue;
    }
    break;
  }
  if (names.length === 0) return lines;
  if (/^\d{1,3} attachments?$/i.test(lastLine())) kept.pop();
  for (const name of names) if (!attachments.includes(name)) attachments.push(name);
  return kept;
}

/**
 * A printed conversation, message by message, or null when the text has no printed message head in it. Each
 * message's body goes through the same thread reader as a pasted email, so a quoted or forwarded email inside it
 * is recovered with its own sender and date, and the same email printed and quoted is still one email.
 */
function readPrintedMessages(lines: string[], attachments: string[]): RawEmail[] | null {
  const rows: PrintRow[] = [];
  for (let i = 0; i < lines.length; i++) {
    const row = readPrintRow(lines, i);
    if (!row) continue;
    rows.push(row);
    i = row.end - 1;
  }
  const first = rows[0];
  if (!first) return null;
  const raws: RawEmail[] = [];
  // Above the first message the printer puts the account, the subject and "3 messages". The subject is taken only
  // when exactly one line is left for it. More than a title there is somebody's text: kept, and given to nobody.
  const head = lines.slice(0, first.start);
  const extra = head.map((l) => l.trim()).filter((t) => t !== '' && !/^gmail$/i.test(t) && !PERSON_ONLY_RE.test(t) && !MESSAGE_COUNT_RE.test(t));
  let subject: string | null = null;
  if (extra.length > 2) {
    const r = recover(head, emptyMeta(), false, attachments, 0);
    raws.push(...r.older, r.own);
  } else if (extra.length === 1) subject = extra[0] ?? null;
  rows.forEach((row, n) => {
    const body = takeListedAttachments(lines.slice(row.end, rows[n + 1]?.start ?? lines.length), attachments);
    const r = recover(body, { ...row.meta, subject }, false, attachments, 0);
    raws.push(...r.older, r.own);
  });
  return raws;
}

// ──────────────────────────────────────────── de-duplicate, order, result ────────────────────────────────────────────

const bodyKey = (body: string): string => body.toLowerCase().replace(/[\s>]+/g, ' ').trim();

function samePerson(a: ParsedPerson, b: ParsedPerson): boolean {
  if (a.email && b.email) return a.email === b.email;
  if (a.name && b.name) return a.name.toLowerCase() === b.name.toLowerCase();
  return !a.email && !b.email && !a.name && !b.name;
}

/** The same email seen twice (quoted in two replies, or quoted and printed in full) is one email. */
function isSameEmail(a: ParsedEmail, b: ParsedEmail): boolean {
  if (!samePerson(a.from, b.from)) return false;
  return bodyKey(a.body) === bodyKey(b.body) || (a.sentAt !== null && a.sentAt === b.sentAt);
}

/** Keep the first copy, filled in with what only the other copy knows. */
function mergeInto(a: ParsedEmail, b: ParsedEmail): void {
  a.from = { name: a.from.name ?? b.from.name, email: a.from.email ?? b.from.email };
  if (a.to.length === 0) a.to = b.to;
  if (a.cc.length === 0) a.cc = b.cc;
  a.sentAt ??= b.sentAt;
  a.subject ??= b.subject;
  if (b.body.length > a.body.length) a.body = b.body;
  a.forwarded = a.forwarded && b.forwarded;
}

function buildResult(raws: RawEmail[], attachments: string[]): EmailParseResult {
  const emails: ParsedEmail[] = [];
  for (const raw of raws) {
    const body = cleanEmailBody(raw.lines.join('\n'));
    if (!hasWords(body)) continue; // nothing of the sender's own left: not an email worth keeping
    const email: ParsedEmail = { from: raw.from, to: raw.to, cc: raw.cc, sentAt: raw.sentAt, subject: raw.subject, body, forwarded: raw.forwarded };
    const twin = emails.find((e) => isSameEmail(e, email));
    if (twin) mergeInto(twin, email);
    else emails.push(email);
  }
  if (emails.length === 0) return { ok: false, reason: REASON_NO_TEXT };

  // Oldest first. Only dated emails are sorted, among the places dated emails hold; an email with no date
  // keeps its place in thread order (a quoted email sits before the reply that quoted it).
  const dated = emails.filter((e) => e.sentAt !== null).sort((a, b) => (a.sentAt ?? '').localeCompare(b.sentAt ?? ''));
  let next = 0;
  const ordered = emails.map((e) => (e.sentAt === null ? e : (dated[next++] ?? e)));
  return { ok: true, thread: { emails: ordered, attachments } };
}

/** A pasted email or thread, or the text taken from a PDF of one. */
export function parseEmailText(text: string): EmailParseResult {
  const read = toLines(text);
  if (!read.some((l) => hasWords(l))) return { ok: false, reason: REASON_EMPTY };
  const lines = joinSplitLabels(stripPrintFurniture(read));
  const attachments: string[] = [];
  const printed = readPrintedMessages(lines, attachments);
  if (printed) return buildResult(printed, attachments);
  const start = afterMailboxLine(lines, firstNonBlank(lines, 0));
  // Header lines at the very top describe the newest email. One lone "To: ..." line is not trusted as a header.
  const top = readHeaderBlock(lines, start);
  const trusted = top !== null && (top.fields.size >= 2 || parseOnePerson(top.fields.get('from') ?? '')?.email != null);
  const r = trusted
    ? recover(lines.slice(top.end), metaFromFields(top.fields, attachments), false, attachments, 0)
    : recover(lines, emptyMeta(), false, attachments, 0);
  return buildResult([...r.older, r.own], attachments);
}

const LOOKS_HEADER_RE = /^(From|To|Cc|Subject|Date|Sent):\s*\S/i;

/**
 * Cheap check for "is this pasted text an email?": two or more different header lines near the top, or a
 * forwarded / original-message block, or a "On ... wrote:" quote intro. One header-like line is not enough
 * (a note can start with "Subject:"), and a chat export line does not start with a header.
 */
export function looksLikeEmail(text: string): boolean {
  const lines = joinSplitLabels(stripPrintFurniture(normalizeText(text).split('\n')));
  const keys = new Set<string>();
  let seen = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? '';
    if (readPrintRow(lines, i)) return true; // a message as Gmail or Outlook prints it
    if (FORWARD_MARK_RE.test(line) || ORIGINAL_MARK_RE.test(line) || readIntro(lines, i)) return true;
    if (line.trim() === '' || seen >= 12) continue;
    seen++;
    const m = LOOKS_HEADER_RE.exec(line);
    if (m) keys.add((m[1] ?? '').toLowerCase());
    if (keys.size >= 2) return true;
  }
  return false;
}

// ───────────────────────────────────────────────── .eml (MIME) ─────────────────────────────────────────────────
// The file is handled as a "binary string" (one char per byte, latin1) until a part's charset is known.

interface Entity {
  headers: Map<string, string[]>;
  body: string;
}

const toBytes = (binary: string): Uint8Array => Buffer.from(binary, 'latin1');

/** Bytes to text. An unknown or missing charset is read as utf-8 when it is valid utf-8, else windows-1252. */
function decodeBytes(bytes: Uint8Array, charset: string | undefined): string {
  const label = (charset ?? '').trim().toLowerCase();
  if (label && label !== 'utf-8' && label !== 'utf8' && label !== 'us-ascii') {
    try {
      return new TextDecoder(label).decode(bytes);
    } catch {
      // unknown label: fall through
    }
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

function parseEntity(raw: string): Entity {
  const split = /\r?\n\r?\n/.exec(raw);
  const startsWithBlank = /^\r?\n/.test(raw);
  const head = startsWithBlank ? '' : split ? raw.slice(0, split.index) : raw;
  const body = startsWithBlank ? raw.replace(/^\r?\n/, '') : split ? raw.slice(split.index + split[0].length) : '';
  const headers = new Map<string, string[]>();
  // A header folded over several lines is one header (RFC 5322 unfolding).
  for (const line of head.replace(/\r?\n(?=[ \t])/g, '').split(/\r?\n/)) {
    const m = /^([!-9;-~]+)[ \t]*:[ \t]*(.*)$/.exec(line);
    if (!m) continue;
    const key = (m[1] ?? '').toLowerCase();
    headers.set(key, [...(headers.get(key) ?? []), m[2] ?? '']);
  }
  return { headers, body };
}

const header = (e: Entity, name: string): string | undefined => e.headers.get(name)?.[0];

function qDecode(text: string): number[] {
  const bytes: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const ch = text[i] ?? '';
    const hex = text.slice(i + 1, i + 3);
    if (ch === '_') bytes.push(0x20);
    else if (ch === '=' && /^[0-9a-f]{2}$/i.test(hex)) {
      bytes.push(parseInt(hex, 16));
      i += 2;
    } else bytes.push(ch.charCodeAt(0) & 0xff);
  }
  return bytes;
}

/** RFC 2047 encoded-words ("=?utf-8?B?...?="), and raw 8-bit header text some senders write. */
function decodeHeaderText(raw: string): string {
  let s = raw;
  for (let i = 0; i < s.length; i++) {
    if (s.charCodeAt(i) > 0x7f) {
      s = decodeBytes(toBytes(s), undefined);
      break;
    }
  }
  let out = '';
  let last = 0;
  let pending: { charset: string; bytes: number[] } | null = null;
  const flush = (): void => {
    if (pending) out += decodeBytes(Uint8Array.from(pending.bytes), pending.charset);
    pending = null;
  };
  for (const m of s.matchAll(/=\?([^?\s*]+)(?:\*[^?\s]*)?\?([bq])\?([^?\s]*)\?=/gi)) {
    const gap = s.slice(last, m.index);
    // White space between two encoded-words is not part of the text.
    if (!(pending && /^\s*$/.test(gap))) {
      flush();
      out += gap;
    }
    const charset = (m[1] ?? '').toLowerCase();
    const bytes = (m[2] ?? '').toLowerCase() === 'b' ? [...Buffer.from(m[3] ?? '', 'base64')] : qDecode(m[3] ?? '');
    // One character can be split across two encoded-words: join the bytes before decoding.
    if (pending && pending.charset === charset) pending.bytes.push(...bytes);
    else {
      flush();
      pending = { charset, bytes };
    }
    last = m.index + m[0].length;
  }
  flush();
  return out + s.slice(last);
}

/** "type/subtype; name=value; ..." with RFC 2231 forms (name*=charset''%XX and name*0=, name*1=). */
function parseParams(raw: string | undefined): { value: string; params: Map<string, string> } {
  const params = new Map<string, string>();
  if (!raw) return { value: '', params };
  const semi = raw.indexOf(';');
  const value = (semi === -1 ? raw : raw.slice(0, semi)).trim().toLowerCase();
  if (semi === -1) return { value, params };
  const sections = new Map<string, { index: number; encoded: boolean; text: string }[]>();
  for (const m of raw.slice(semi).matchAll(/;\s*([^=\s;]+)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^;]*))/g)) {
    const name = /^([^*]+)(?:\*(\d+))?(\*)?$/.exec((m[1] ?? '').toLowerCase());
    if (!name) continue;
    const text = m[2] !== undefined ? m[2].replace(/\\(.)/g, '$1') : (m[3] ?? '').trim();
    const extended = name[2] !== undefined || name[3] !== undefined;
    if (!extended) {
      if (!params.has(name[1] ?? '')) params.set(name[1] ?? '', decodeHeaderText(text));
      continue;
    }
    const key = name[1] ?? '';
    sections.set(key, [...(sections.get(key) ?? []), { index: Number(name[2] ?? 0), encoded: name[3] !== undefined, text }]);
  }
  // The extended form wins over the plain one when a sender gives both.
  for (const [key, parts] of sections) {
    parts.sort((a, b) => a.index - b.index);
    let charset: string | undefined;
    let binary = '';
    parts.forEach((part, n) => {
      let text = part.text;
      if (part.encoded && n === 0) {
        const lead = /^([^']*)'[^']*'(.*)$/.exec(text);
        if (lead) {
          charset = lead[1] || undefined;
          text = lead[2] ?? '';
        }
      }
      binary += part.encoded ? text.replace(/%([0-9a-f]{2})/gi, (_all, hex: string) => String.fromCharCode(parseInt(hex, 16))) : text;
    });
    params.set(key, decodeBytes(toBytes(binary), charset));
  }
  return { value, params };
}

/** Undo the Content-Transfer-Encoding. Returns a binary string. */
function decodeTransfer(e: Entity): string {
  const encoding = (header(e, 'content-transfer-encoding') ?? '').trim().toLowerCase();
  if (encoding === 'base64') return Buffer.from(e.body.replace(/[^A-Za-z0-9+/=]/g, ''), 'base64').toString('latin1');
  if (encoding === 'quoted-printable') {
    return e.body.replace(/=[ \t]*\r?\n/g, '').replace(/=([0-9a-f]{2})/gi, (_all, hex: string) => String.fromCharCode(parseInt(hex, 16)));
  }
  return e.body;
}

function splitMultipart(body: string, boundary: string): string[] {
  const parts: string[] = [];
  let current: string[] | null = null;
  for (const line of body.split(/\r?\n/)) {
    const t = line.trimEnd();
    if (t === `--${boundary}` || t === `--${boundary}--`) {
      if (current) parts.push(current.join('\r\n'));
      current = t.endsWith(`${boundary}--`) ? null : [];
      if (current === null && t === `--${boundary}--`) break;
    } else if (current) current.push(line);
  }
  if (current) parts.push(current.join('\r\n')); // a file cut off before its closing boundary
  return parts;
}

const HTML_ENTITIES: Record<string, string> = {
  nbsp: ' ',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  ndash: '\u2013',
  mdash: '\u2014',
  lsquo: '\u2018',
  rsquo: '\u2019',
  ldquo: '\u201c',
  rdquo: '\u201d',
  hellip: '\u2026',
  copy: '\u00a9',
  reg: '\u00ae',
  euro: '\u20ac',
  pound: '\u00a3',
  amp: '&',
};

function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,8});/gi, (all, ref: string) => {
    if (ref.startsWith('#')) {
      const code = /^#x/i.test(ref) ? parseInt(ref.slice(2), 16) : parseInt(ref.slice(1), 10);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : all;
    }
    return HTML_ENTITIES[ref.toLowerCase()] ?? all;
  });
}

// Private-use characters that stand for "a blockquote opens / closes here" while the tags are being removed.
const QUOTE_OPEN = '\ue000';
const QUOTE_CLOSE = '\ue001';

/**
 * HTML to text, for an email with no plain-text part. A <blockquote> is how mail clients mark a quoted reply
 * in HTML, so its lines get the same ">" a plain-text email would have and the thread reader treats them alike.
 */
function htmlToText(html: string): string {
  const flat = html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(head|style|script|title)\b[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/\s+/g, ' ')
    .replace(/<blockquote\b[^>]*>/gi, `\n${QUOTE_OPEN}\n`)
    .replace(/<\/blockquote\s*>/gi, `\n${QUOTE_CLOSE}\n`)
    .replace(/<br\b[^>]*>/gi, '\n')
    .replace(/<\/p\s*>/gi, '\n\n')
    .replace(/<\/(?:div|tr|h[1-6]|ul|ol|table)\s*>/gi, '\n')
    .replace(/<(?:li|ul|ol)\b[^>]*>/gi, '\n')
    .replace(/<\/?[a-z!?][^>]*>/gi, '');
  const out: string[] = [];
  let depth = 0;
  for (const rawLine of decodeEntities(flat).split('\n')) {
    const line = rawLine.replace(/\s+/g, ' ').trim();
    if (line === QUOTE_OPEN) depth++;
    else if (line === QUOTE_CLOSE) depth = Math.max(0, depth - 1);
    else out.push(depth > 0 ? `${'> '.repeat(depth)}${line}`.trimEnd() : line);
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n');
}

interface EmlContext {
  attachments: string[];
  /** Emails attached as message/rfc822 parts, read as forwarded emails. */
  nested: RawEmail[];
}

/** The readable text of one MIME part. Attachments are named and skipped: their content is never decoded. */
function entityText(e: Entity, ctx: EmlContext, depth: number): { text: string; html: boolean } | null {
  const type = parseParams(header(e, 'content-type') ?? 'text/plain');
  const disposition = parseParams(header(e, 'content-disposition'));
  const kind = type.value || 'text/plain';

  if (kind.startsWith('multipart/')) {
    const boundary = type.params.get('boundary');
    if (!boundary || depth >= MAX_DEPTH) return null;
    const results: { text: string; html: boolean }[] = [];
    for (const part of splitMultipart(e.body, boundary)) {
      const r = entityText(parseEntity(part), ctx, depth + 1);
      if (r && hasWords(r.text)) results.push(r);
    }
    // multipart/alternative holds the same message twice: plain text is what the sender's client wrote for us.
    if (kind === 'multipart/alternative') return results.find((r) => !r.html) ?? results[0] ?? null;
    return results.length > 0 ? { text: results.map((r) => r.text).join('\n\n'), html: results.every((r) => r.html) } : null;
  }

  // A forwarded email sent as an attachment is part of the thread, so it is read, as a forwarded email.
  if (kind === 'message/rfc822') {
    if (depth < MAX_DEPTH) ctx.nested.push(...emailsFromEntity(parseEntity(decodeTransfer(e)), ctx.attachments, true, depth + 1));
    return null;
  }

  const filename = disposition.params.get('filename') ?? type.params.get('name');
  if (disposition.value === 'attachment' || filename) {
    const name = filename?.trim();
    if (name && !ctx.attachments.includes(name)) ctx.attachments.push(name);
    return null;
  }

  if (kind !== 'text/plain' && kind !== 'text/html') return null;
  const text = decodeBytes(toBytes(decodeTransfer(e)), type.params.get('charset'));
  return kind === 'text/html' ? { text: htmlToText(text), html: true } : { text, html: false };
}

/** One message (the file itself, or an attached message): its header gives the newest email's sender and date. */
function emailsFromEntity(e: Entity, attachments: string[], forwarded: boolean, depth: number): RawEmail[] {
  const ctx: EmlContext = { attachments, nested: [] };
  const body = entityText(e, ctx, depth);
  const subject = decodeHeaderText(header(e, 'subject') ?? '').trim();
  const meta: Meta = {
    from: parsePeople(header(e, 'from'), decodeHeaderText)[0] ?? { ...NOBODY },
    to: parsePeople(header(e, 'to'), decodeHeaderText),
    cc: parsePeople(header(e, 'cc'), decodeHeaderText),
    sentAt: parseDate(header(e, 'date')),
    subject: subject || null,
  };
  const r = recover(body ? toLines(body.text) : [], meta, forwarded, attachments, depth);
  return [...ctx.nested, ...r.older, r.own];
}

const EML_HEADERS = ['from', 'to', 'subject', 'date', 'content-type', 'mime-version', 'received', 'message-id'];

/** An RFC 822 .eml file. */
export function parseEml(bytes: Uint8Array): EmailParseResult {
  const raw = Buffer.from(bytes)
    .toString('latin1')
    .replace(/^\u00ef\u00bb\u00bf/, '') // a utf-8 byte-order mark
    .replace(/^(?:[ \t]*\r?\n)+/, '')
    .replace(/^From [^\r\n]*\r?\n/, ''); // an mbox "From " line
  const top = parseEntity(raw);
  if (!EML_HEADERS.some((h) => top.headers.has(h))) return { ok: false, reason: REASON_NOT_EML };
  const attachments: string[] = [];
  return buildResult(emailsFromEntity(top, attachments, false, 0), attachments);
}
