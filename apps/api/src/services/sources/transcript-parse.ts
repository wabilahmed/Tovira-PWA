/**
 * [P101] Call transcript parser. Tovira does not record calls: it reads the transcript a rep pastes or uploads.
 *
 * Pure functions: no DB, no clock, no logging (the content is never logged). The layouts read here are the export
 * layouts of the common meeting tools: WebVTT (Teams voice tags, Zoom "Name: text" cues), SRT, Zoom saved text,
 * Google Meet (Docs export), Otter, Fireflies-style dash headers, the Teams .docx transcript after text extraction,
 * and plain "Name: text" lines.
 *
 * Trust rules (a wrong fact is worse than a missing one):
 *  - Speaker labels are used exactly as written (trimmed, spaces collapsed). Who is the client is never decided here.
 *  - The call date is never guessed: only a date with a 4-digit year and an unambiguous month, stated in the file's
 *    header lines or in the file name. A date a speaker SAYS is never the call date.
 *  - Text is verbatim apart from trimming and collapsing whitespace. A mishearing stays as the file has it.
 *  - Turns without a speaker label are never merged: nothing says they are one person.
 */
import type { ParsedTranscript, TranscriptParseResult, TranscriptTurn } from './types.js';

// ---------------------------------------------------------------------------------------------------------------
// Text helpers
// ---------------------------------------------------------------------------------------------------------------

const INVISIBLE_CHARS = /[\u200b\u200e\u200f\u2060\ufeff]/g;
const ODD_SPACES = /[\u00a0\u2007\u202f]/g;

function normalise(text: string): string {
  return text.replace(/\r\n?/g, '\n').replace(INVISIBLE_CHARS, '').replace(ODD_SPACES, ' ');
}

const squash = (s: string): string => s.replace(/\s+/g, ' ').trim();

const pad2 = (n: number): string => String(n).padStart(2, '0');

// ---------------------------------------------------------------------------------------------------------------
// Speaker labels
// ---------------------------------------------------------------------------------------------------------------

const GENERIC_NUMBERED_RE =
  /^(?:speaker|spk|participant|person|voice|user|attendee|agent|customer|caller|interviewer|interviewee|host|guest)(?:[\s_#-]*\d{1,3}|[\s_#-]+[a-z])?$/;
const GENERIC_UNKNOWN_RE = /^unknown(?:\s+(?:speaker|participant|person|voice|caller|user))?(?:[\s_#-]*\d{1,3})?$/;

/** True when the label is a placeholder the tool made up ("Speaker 1", "SPEAKER_00", "Unknown Speaker", "Agent"),
 *  not a person's name. The rep is asked who each of these is. */
export function isGenericSpeaker(label: string): boolean {
  const s = squash(label).toLowerCase();
  if (!s) return false;
  return GENERIC_NUMBERED_RE.test(s) || GENERIC_UNKNOWN_RE.test(s);
}

// Words that sit before a colon at the top of a file or in an email, and are never a speaker.
const NOT_A_SPEAKER = new Set([
  'from', 'to', 'cc', 'bcc', 'subject', 'date', 'sent', 'reply-to', 're', 'fw', 'fwd',
  'attendees', 'participants', 'invited', 'organizer', 'organiser', 'present',
  'meeting', 'topic', 'title', 'recording', 'duration', 'time', 'location', 'summary', 'agenda', 'transcript',
  'note', 'notes', 'http', 'https', 'mailto', 'tel',
]);

// Sound cues that appear in square brackets in subtitles and are not a speaker.
const SOUND_CUES = new Set([
  'music', 'laughter', 'laughs', 'laughing', 'applause', 'silence', 'inaudible', 'crosstalk', 'noise', 'pause',
  'background noise', 'no audio', 'unintelligible',
]);

// Lower-case words that are a normal part of a name.
const NAME_PARTICLES = new Set([
  'al', 'el', 'bin', 'bint', 'ibn', 'abu', 'de', 'del', 'della', 'da', 'di', 'dos', 'du', 'la', 'le', 'van', 'von',
  'der', 'den', 'ter',
]);

/** Can this piece of text be a speaker label? A placeholder ("Speaker 1") or something written like a name: a few
 *  words, each starting with a capital (or a letter with no case), no digits, no sentence punctuation. This keeps
 *  "He said: fine" and "Meeting started: 10:00" from being read as a person. */
function isSpeakerLabel(raw: string): boolean {
  const s = squash(raw);
  if (!s || s.length > 50) return false;
  if (isGenericSpeaker(s)) return true;
  if (/\d/.test(s)) return false;
  if (!/^\p{L}/u.test(s)) return false;
  if (/[?!,;]$/.test(s)) return false;
  if (/[^\p{L}\p{M}\s.'\u2019\-(),&/]/u.test(s)) return false;
  const lower = s.toLowerCase();
  if (NOT_A_SPEAKER.has(lower) || SOUND_CUES.has(lower)) return false;
  const words = s.split(' ');
  if (words.length > 5) return false;
  for (const w of words) {
    const core = w.replace(/^[('"]+/, '');
    if (!core || NAME_PARTICLES.has(core.toLowerCase())) continue;
    if (/^\p{Ll}/u.test(core)) return false;
  }
  return true;
}

// ---------------------------------------------------------------------------------------------------------------
// Times
// ---------------------------------------------------------------------------------------------------------------

/** One printed time on a turn. Two parts with no AM/PM ("10:05") can be 10 minutes in or five past ten. */
interface Stamp {
  parts: 2 | 3;
  a: number;
  b: number;
  c: number;
  meridiem: 'am' | 'pm' | null;
}

// A time as a text transcript prints it: "0:05", "00:05:12", "1:02:05", "10:05:12 AM".
const T = String.raw`(?:\d{1,2}:)?\d{1,2}:\d{2}(?:[.,]\d{1,3})?(?:\s?[AaPp]\.?[Mm]\b\.?)?`;
const STAMP_RE = /^(?:(\d{1,2}):)?(\d{1,2}):(\d{2})(?:[.,]\d{1,3})?\s*(?:([AaPp])\.?[Mm]\.?)?$/;

function parseStamp(raw: string): Stamp | null {
  const m = STAMP_RE.exec(raw.trim());
  if (!m) return null;
  const meridiem = m[4] ? (m[4].toLowerCase() === 'a' ? 'am' : 'pm') : null;
  if (m[1] !== undefined) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    const c = Number(m[3]);
    if (b > 59 || c > 59) return null;
    return { parts: 3, a, b, c, meridiem };
  }
  const a = Number(m[2]);
  const b = Number(m[3]);
  if (b > 59) return null;
  return { parts: 2, a, b, c: 0, meridiem };
}

/** Seconds, reading the stamp as time since the start of the call. */
function stampSeconds(s: Stamp): number {
  return s.parts === 3 ? s.a * 3600 + s.b * 60 + s.c : s.a * 60 + s.b;
}

/** 'HH:MM[:SS]', reading the stamp as a time of day; null when it cannot be one. */
function stampClock(s: Stamp): string | null {
  if (s.parts === 2 && !s.meridiem) return null;
  let h = s.a;
  if (s.meridiem) {
    if (h < 1 || h > 12) return null;
    if (s.meridiem === 'pm' && h < 12) h += 12;
    if (s.meridiem === 'am' && h === 12) h = 0;
  }
  if (h > 23) return null;
  return s.parts === 3 ? `${pad2(h)}:${pad2(s.b)}:${pad2(s.c)}` : `${pad2(h)}:${pad2(s.b)}`;
}

type TimeMeaning = 'offset' | 'clock' | 'unknown';

/** Decided once per file. AM/PM anywhere: times of day. First time under ten minutes and never going backwards:
 *  time since the start. Otherwise full HH:MM:SS times are times of day, and anything else is left out. */
function decideTimeMeaning(stamps: Stamp[]): TimeMeaning {
  const first = stamps[0];
  if (!first) return 'unknown';
  if (stamps.some((s) => s.meridiem)) return 'clock';
  let increasing = true;
  for (let i = 1; i < stamps.length; i++) {
    if (stampSeconds(stamps[i]!) < stampSeconds(stamps[i - 1]!)) increasing = false;
  }
  if (stampSeconds(first) < 600 && increasing) return 'offset';
  if (stamps.every((s) => s.parts === 3 && stampClock(s) !== null)) return 'clock';
  return 'unknown';
}

// ---------------------------------------------------------------------------------------------------------------
// Call date (never guessed)
// ---------------------------------------------------------------------------------------------------------------

interface FoundDate {
  date: string;
  time: string | null;
}

const MONTHS: Record<string, number> = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4, may: 5, jun: 6, june: 6,
  jul: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9, september: 9, oct: 10, october: 10, nov: 11, november: 11,
  dec: 12, december: 12,
};
const MONTH_SRC = Object.keys(MONTHS)
  .sort((x, y) => y.length - x.length)
  .join('|');

function validDate(y: number, mo: number, d: number): string | null {
  if (y < 1990 || y > 2100 || mo < 1 || mo > 12 || d < 1) return null;
  const daysInMonth = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  if (d > daysInMonth) return null;
  return `${y}-${pad2(mo)}-${pad2(d)}`;
}

function validTime(h: number, mi: number, meridiem: string | undefined): string | null {
  let hour = h;
  if (meridiem) {
    if (hour < 1 || hour > 12) return null;
    const pm = meridiem.toLowerCase() === 'p';
    if (pm && hour < 12) hour += 12;
    if (!pm && hour === 12) hour = 0;
  }
  if (hour > 23 || mi > 59) return null;
  return `${pad2(hour)}:${pad2(mi)}`;
}

// A start time printed right after the date: " 10:00", ", 10:00 AM", " at 14:30", "T10:00".
const TIME_AFTER_RE = /^(?:\s*,)?\s*(?:at\s+|@\s*|T)?(\d{1,2}):(\d{2})(?::\d{2})?(?!\d)(?:\s*([AaPp])\.?[Mm]\b)?/;
// In a file name a colon cannot be used, so "10.00" stands for it.
const FILE_TIME_AFTER_RE = /^[\s_]+(\d{2})\.(\d{2})(?!\d)/;

function timeAfter(rest: string, inFileName: boolean): string | null {
  const m = TIME_AFTER_RE.exec(rest);
  if (m) return validTime(Number(m[1]), Number(m[2]), m[3]);
  if (inFileName) {
    const f = FILE_TIME_AFTER_RE.exec(rest);
    if (f) return validTime(Number(f[1]), Number(f[2]), undefined);
  }
  return null;
}

/** Every unambiguous date in one piece of text: ISO, or a month NAME with a 4-digit year. "03/04/2026" is not read
 *  (day or month first?), and a date with no year is not read. */
function findDates(text: string, inFileName: boolean): FoundDate[] {
  const found: FoundDate[] = [];
  const add = (y: number, mo: number, d: number, end: number): void => {
    const date = validDate(y, mo, d);
    if (date) found.push({ date, time: timeAfter(text.slice(end), inFileName) });
  };

  for (const m of text.matchAll(/(?<!\d)(\d{4})-(\d{2})-(\d{2})(?!\d)/g)) {
    add(Number(m[1]), Number(m[2]), Number(m[3]), m.index + m[0].length);
  }
  const dayFirst = new RegExp(String.raw`(?<![\d/.-])(\d{1,2})(?:st|nd|rd|th)?\s+(${MONTH_SRC})\b\.?,?\s+(\d{4})(?!\d)`, 'gi');
  for (const m of text.matchAll(dayFirst)) {
    add(Number(m[3]), MONTHS[m[2]!.toLowerCase()] ?? 0, Number(m[1]), m.index + m[0].length);
  }
  const monthFirst = new RegExp(String.raw`\b(${MONTH_SRC})\b\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})(?!\d)`, 'gi');
  for (const m of text.matchAll(monthFirst)) {
    add(Number(m[3]), MONTHS[m[1]!.toLowerCase()] ?? 0, Number(m[2]), m.index + m[0].length);
  }
  if (inFileName) {
    // Zoom names its files "GMT20261103-100000_Recording...": date, then the start time.
    for (const m of text.matchAll(/GMT(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})(?!\d)/g)) {
      const date = validDate(Number(m[1]), Number(m[2]), Number(m[3]));
      if (date) found.push({ date, time: validTime(Number(m[4]), Number(m[5]), undefined) });
    }
  }
  return found;
}

/** One date, or nothing: two different dates in the same place mean we do not know which is the call. */
function singleDate(found: FoundDate[]): FoundDate | null {
  const first = found[0];
  if (!first) return null;
  if (found.some((f) => f.date !== first.date)) return null;
  const times = [...new Set(found.map((f) => f.time).filter((t): t is string => t !== null))];
  return { date: first.date, time: times.length === 1 ? (times[0] ?? null) : null };
}

const MAX_HEADER_LINES = 20;

function resolveCallDate(headerLines: string[], fileName: string | undefined): FoundDate {
  const inText = headerLines.slice(0, MAX_HEADER_LINES).flatMap((l) => findDates(l, false));
  if (inText.length > 0) {
    const one = singleDate(inText);
    if (one) return one;
  }
  if (fileName) {
    const base = fileName.replace(/^.*[\\/]/, '');
    const one = singleDate([...findDates(base, true), ...findDates(base.replace(/_/g, ' '), true)]);
    if (one) return one;
  }
  return { date: '', time: null };
}

// ---------------------------------------------------------------------------------------------------------------
// Turns
// ---------------------------------------------------------------------------------------------------------------

interface RawTurn {
  speaker: string;
  offsetSeconds: number | null;
  clockTime: string | null;
  parts: string[];
}

/** Drop empty turns, then join consecutive turns by the same NAMED speaker. */
function mergeTurns(raw: RawTurn[]): TranscriptTurn[] {
  const turns: TranscriptTurn[] = [];
  for (const r of raw) {
    const text = squash(r.parts.join(' '));
    if (!text) continue;
    const speaker = squash(r.speaker);
    const last = turns[turns.length - 1];
    if (last && speaker !== '' && last.speaker === speaker) {
      last.text = `${last.text} ${text}`;
      continue;
    }
    turns.push({ speaker, offsetSeconds: r.offsetSeconds, clockTime: r.clockTime, text });
  }
  return turns;
}

function build(raw: RawTurn[], format: string | null, headerLines: string[], fileName?: string): ParsedTranscript | null {
  const turns = mergeTurns(raw);
  if (turns.length === 0) return null;
  const speakers: string[] = [];
  for (const t of turns) {
    if (t.speaker !== '' && !speakers.includes(t.speaker)) speakers.push(t.speaker);
  }
  const when = resolveCallDate(headerLines, fileName);
  return {
    turns,
    speakers,
    genericSpeakers: speakers.length > 0 && speakers.every(isGenericSpeaker),
    callDate: when.date || null,
    callStartTime: when.date ? when.time : null,
    format,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Cue files: WebVTT, SRT, and the Teams .docx "0:0:5.120 --> 0:0:9.000" layout
// ---------------------------------------------------------------------------------------------------------------

const CUE_TIME = String.raw`(?:\d{1,3}:)?\d{1,2}:\d{1,2}(?:[.,]\d{1,3})?`;
const CUE_RE = new RegExp(String.raw`^\s*(${CUE_TIME})\s*-->\s*(${CUE_TIME})(?:\s.*)?$`);
const GUID_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?:\/\d+-\d+)?$/i;

type CueFlavour = 'vtt' | 'srt' | 'teams_docx';

interface Cue {
  start: number;
  lines: string[];
}

function cueSeconds(raw: string): number {
  const [clock = ''] = raw.split(/[.,]/);
  const nums = clock.split(':').map(Number);
  let total = 0;
  for (const n of nums) total = total * 60 + n;
  return Math.floor(total);
}

function readCues(lines: string[], flavour: CueFlavour): { cues: Cue[]; header: string[]; guidIds: boolean } {
  const cues: Cue[] = [];
  const header: string[] = [];
  let guidIds = false;
  let i = 0;
  while (i < lines.length) {
    const line = lines[i] ?? '';
    const m = CUE_RE.exec(line);
    if (!m) {
      const t = line.trim();
      if (t && (cues.length === 0 || /^NOTE\b/.test(t))) header.push(t);
      i++;
      continue;
    }
    if (GUID_ID_RE.test((lines[i - 1] ?? '').trim())) guidIds = true;
    const collected: string[] = [];
    let j = i + 1;
    let hitNextCue = false;
    while (j < lines.length) {
      const l = (lines[j] ?? '').trim();
      if (CUE_RE.test(l)) {
        hitNextCue = true;
        break;
      }
      if (l === '') {
        // A blank line ends a cue. The .docx layout is read up to the next timing line instead, because text
        // extraction puts blank lines anywhere.
        if (flavour !== 'teams_docx' && collected.length > 0) break;
        j++;
        continue;
      }
      if (flavour === 'vtt' && /^NOTE\b/.test(l)) break;
      collected.push(l);
      j++;
    }
    if (hitNextCue && collected.length > 0) {
      // No blank line before the next cue: its id line was collected as text. Take it back out.
      const lastLine = collected[collected.length - 1] ?? '';
      if (GUID_ID_RE.test(lastLine)) {
        guidIds = true;
        collected.pop();
      } else if (flavour !== 'teams_docx' && /^\d+$/.test(lastLine)) {
        collected.pop();
      }
    }
    cues.push({ start: cueSeconds(m[1] ?? ''), lines: collected });
    i = j;
  }
  return { cues, header, guidIds };
}

const VOICE_TAG_RE = /<v(?:\.[^\s>]+)*(?:\s+([^>]*))?>/gi;
const INLINE_TAG_RE = /<\/?(?:c|i|b|u|v|lang|ruby|rt|font)(?:[.\s][^>]*)?>/gi;
const CUE_TIMESTAMP_TAG_RE = /<\d{1,2}:\d{2}(?::\d{2})?[.,]\d{1,3}>/g;
const SRT_POSITION_RE = /\{\\an?\d+\}/g;
const ENTITIES: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&nbsp;': ' ', '&lrm;': '', '&rlm;': '' };

/** Remove subtitle markup only (named tags, karaoke timestamps). Any other "<" or ">" is what was said. */
function stripCueMarkup(s: string): string {
  return s
    .replace(INLINE_TAG_RE, '')
    .replace(CUE_TIMESTAMP_TAG_RE, '')
    .replace(SRT_POSITION_RE, '')
    .replace(/&(?:amp|lt|gt|nbsp|lrm|rlm);/g, (e) => ENTITIES[e] ?? e);
}

const PREFIX_RE = /^([^:]{1,60}):\s+(\S.*)$/;
const BRACKET_NAME_RE = /^\[([^\]]{1,50})\]\s*(\S.*)$/;

interface Said {
  speaker: string;
  text: string;
  prefixed: boolean;
}

/** "Name: text" or "[Name] text" at the start of a cue, when the name is written like a name. */
function splitPrefix(text: string): Said {
  const t = text.trim();
  const p = PREFIX_RE.exec(t);
  if (p && isSpeakerLabel(p[1] ?? '')) return { speaker: squash(p[1] ?? ''), text: p[2] ?? '', prefixed: true };
  const b = BRACKET_NAME_RE.exec(t);
  if (b && isSpeakerLabel(b[1] ?? '')) return { speaker: squash(b[1] ?? ''), text: b[2] ?? '', prefixed: true };
  return { speaker: '', text: t, prefixed: false };
}

/** A WebVTT cue: one or more "<v Name>text</v>" spans, or text with an optional "Name: " prefix. */
function vttCueSaid(text: string): { said: Said[]; voiced: boolean } {
  const tags = [...text.matchAll(VOICE_TAG_RE)];
  if (tags.length === 0) return { said: [splitPrefix(stripCueMarkup(text))], voiced: false };
  const said: Said[] = [];
  const before = stripCueMarkup(text.slice(0, tags[0]?.index ?? 0));
  if (before.trim()) said.push({ speaker: '', text: before, prefixed: false });
  tags.forEach((tag, k) => {
    const from = tag.index + tag[0].length;
    const to = tags[k + 1]?.index ?? text.length;
    said.push({ speaker: squash(tag[1] ?? ''), text: stripCueMarkup(text.slice(from, to)), prefixed: false });
  });
  return { said, voiced: true };
}

function parseCueFile(lines: string[], flavour: CueFlavour, fileName?: string): ParsedTranscript | null {
  const { cues, header, guidIds } = readCues(lines, flavour);
  const raw: RawTurn[] = [];
  let anyVoiced = false;
  let anyPrefixed = false;
  const push = (speaker: string, start: number, text: string): void => {
    raw.push({ speaker, offsetSeconds: start, clockTime: null, parts: [text] });
  };

  for (const cue of cues) {
    if (cue.lines.length === 0) continue;
    if (flavour === 'teams_docx') {
      const [first = '', ...rest] = cue.lines;
      if (rest.length > 0 && isSpeakerLabel(first)) {
        push(squash(first), cue.start, rest.join(' '));
      } else {
        const s = splitPrefix(cue.lines.join(' '));
        push(s.speaker, cue.start, s.text);
      }
      continue;
    }
    const joined = cue.lines.join(' ');
    if (flavour === 'vtt') {
      const { said, voiced } = vttCueSaid(joined);
      if (voiced) anyVoiced = true;
      for (const s of said) {
        if (s.prefixed) anyPrefixed = true;
        push(s.speaker, cue.start, s.text);
      }
      continue;
    }
    const s = splitPrefix(stripCueMarkup(joined));
    push(s.speaker, cue.start, s.text);
  }

  let format: string;
  if (flavour === 'srt') format = 'srt';
  else if (flavour === 'teams_docx') format = 'teams';
  else if (guidIds || header.some((h) => /\bteams\b/i.test(h))) format = 'teams';
  else if (!anyVoiced && anyPrefixed) format = 'zoom';
  else format = 'webvtt';

  return build(raw, format, header, fileName);
}

// ---------------------------------------------------------------------------------------------------------------
// Text transcripts
// ---------------------------------------------------------------------------------------------------------------

/** The line shapes that start a turn. One file uses one of them. */
type StartKind =
  | 'timeDashName' // 00:05 - Layla Haddad
  | 'nameDashTime' // Layla Haddad - 00:05
  | 'timeName' // 00:00:05 Layla Haddad: text
  | 'bracketTime' // [00:05] Layla Haddad: text
  | 'nameParenTime' // Layla Haddad (00:05): text
  | 'nameTime' // Layla Haddad  0:05
  | 'plain'; // Layla Haddad: text

const START_KINDS: StartKind[] = ['timeDashName', 'nameDashTime', 'timeName', 'bracketTime', 'nameParenTime', 'nameTime', 'plain'];

interface LineStart {
  kind: StartKind;
  speaker: string;
  stamp: Stamp | null;
  rawTime: string;
  text: string;
  /** For 'nameTime': three or more spaces between the name and the time (the Teams .docx layout). */
  wideGap: boolean;
}

type Classified = LineStart | { kind: 'time'; stamp: Stamp } | null;

const DASH = String.raw`[-\u2013\u2014]`;
const TIME_ONLY_RE = new RegExp(String.raw`^\[?(${T})\]?$`);
const TIME_DASH_NAME_RE = new RegExp(String.raw`^(${T})\s+${DASH}\s+([^:]{1,60}?)(?::(?:\s+(.*))?)?$`);
const NAME_DASH_TIME_RE = new RegExp(String.raw`^(.{1,60}?)\s+${DASH}\s+(${T})$`);
const TIME_NAME_RE = new RegExp(String.raw`^(${T})\s+([^:]{1,60}):(?:\s+(.*))?$`);
const BRACKET_TIME_RE = new RegExp(String.raw`^\[(${T})\]\s*([^:]{1,60}):(?:\s+(.*))?$`);
const NAME_PAREN_TIME_RE = new RegExp(String.raw`^([^:(]{1,60}?)\s*\((${T})\)\s*:(?:\s+(.*))?$`);
const NAME_TIME_RE = new RegExp(String.raw`^(.{1,60}?)(\t[ \t]*| {2,}\t*)(${T})$`);
const PLAIN_RE = /^([^:]{1,60}):(?:\s+(.*))?$/;

function startOf(kind: StartKind, name: string, time: string | null, text: string, wideGap = false): LineStart | null {
  if (!isSpeakerLabel(name)) return null;
  let stamp: Stamp | null = null;
  if (time !== null) {
    stamp = parseStamp(time);
    if (!stamp) return null;
  }
  return { kind, speaker: squash(name), stamp, rawTime: time ?? '', text, wideGap };
}

function classify(line: string): Classified {
  let m = TIME_ONLY_RE.exec(line);
  if (m) {
    const stamp = parseStamp(m[1] ?? '');
    if (stamp) return { kind: 'time', stamp };
  }
  m = TIME_DASH_NAME_RE.exec(line);
  if (m) {
    const s = startOf('timeDashName', m[2] ?? '', m[1] ?? '', m[3] ?? '');
    if (s) return s;
  }
  m = NAME_DASH_TIME_RE.exec(line);
  if (m) {
    const s = startOf('nameDashTime', m[1] ?? '', m[2] ?? '', '');
    if (s) return s;
  }
  m = TIME_NAME_RE.exec(line);
  if (m) {
    const s = startOf('timeName', m[2] ?? '', m[1] ?? '', m[3] ?? '');
    if (s) return s;
  }
  m = BRACKET_TIME_RE.exec(line);
  if (m) {
    const s = startOf('bracketTime', m[2] ?? '', m[1] ?? '', m[3] ?? '');
    if (s) return s;
  }
  m = NAME_PAREN_TIME_RE.exec(line);
  if (m) {
    const s = startOf('nameParenTime', m[1] ?? '', m[2] ?? '', m[3] ?? '');
    if (s) return s;
  }
  m = NAME_TIME_RE.exec(line);
  if (m) {
    const gap = m[2] ?? '';
    const s = startOf('nameTime', m[1] ?? '', m[3] ?? '', '', !gap.includes('\t') && gap.length >= 3);
    if (s) return s;
  }
  m = PLAIN_RE.exec(line);
  if (m) {
    const s = startOf('plain', m[1] ?? '', null, m[2] ?? '');
    if (s) return s;
  }
  return null;
}

interface TextAnalysis {
  /** The non-empty lines, trimmed, each with what it was read as. */
  rows: { line: string; as: Classified }[];
  /** The layout this file uses, or null when no line starts a turn. */
  mode: StartKind | null;
  starts: LineStart[];
  timeOnlyLines: number;
}

function analyseText(lines: string[]): TextAnalysis {
  const rows: TextAnalysis['rows'] = [];
  const counts = new Map<StartKind, number>();
  let timeOnlyLines = 0;
  for (const l of lines) {
    const line = l.trim();
    if (!line) continue;
    const as = classify(line);
    rows.push({ line, as });
    if (!as) continue;
    if (as.kind === 'time') timeOnlyLines++;
    else counts.set(as.kind, (counts.get(as.kind) ?? 0) + 1);
  }
  let mode: StartKind | null = null;
  let best = 0;
  for (const k of START_KINDS) {
    const n = counts.get(k) ?? 0;
    if (n > best) {
      best = n;
      mode = k;
    }
  }
  const starts: LineStart[] = [];
  for (const r of rows) {
    if (r.as && r.as.kind === mode) starts.push(r.as as LineStart);
  }
  return { rows, mode, starts, timeOnlyLines };
}

function textFormat(a: TextAnalysis, header: string[]): string | null {
  switch (a.mode) {
    case 'timeDashName':
    case 'nameDashTime':
      return 'fireflies';
    case 'timeName':
      return 'zoom';
    case 'bracketTime':
    case 'nameParenTime':
      return 'text';
    case 'nameTime': {
      const first = a.starts[0];
      if (first && /^\d{2}:\d{2}:\d{2}$/.test(first.rawTime)) return 'zoom';
      return first?.wideGap ? 'teams' : 'otter';
    }
    case 'plain': {
      const meetHeader = header.some((h) => /^attendees\b/i.test(h) || /\btranscript\s*$/i.test(h));
      return meetHeader && a.timeOnlyLines > 0 ? 'google_meet' : null;
    }
    default:
      return null;
  }
}

function parseTextTranscript(lines: string[], fileName?: string): ParsedTranscript | null {
  const a = analyseText(lines);
  if (!a.mode) return null;

  // First pass: turns with the stamp printed for each (a Google Meet time line covers the turns under it).
  const pending: { speaker: string; stamp: Stamp | null; parts: string[] }[] = [];
  const header: string[] = [];
  let current: (typeof pending)[number] | null = null;
  let lastTimeLine: Stamp | null = null;
  for (const { line, as } of a.rows) {
    if (as && as.kind === a.mode) {
      const s = as as LineStart;
      current = { speaker: s.speaker, stamp: s.stamp ?? lastTimeLine, parts: s.text ? [s.text] : [] };
      pending.push(current);
      continue;
    }
    if (a.mode === 'plain' && as && as.kind === 'time') {
      lastTimeLine = as.stamp;
      continue;
    }
    if (current) current.parts.push(line);
    else header.push(line);
  }

  const meaning = decideTimeMeaning(pending.map((p) => p.stamp).filter((s): s is Stamp => s !== null));
  const raw: RawTurn[] = pending.map((p) => ({
    speaker: p.speaker,
    offsetSeconds: p.stamp && meaning === 'offset' ? stampSeconds(p.stamp) : null,
    clockTime: p.stamp && meaning === 'clock' ? stampClock(p.stamp) : null,
    parts: p.parts,
  }));
  return build(raw, textFormat(a, header), header, fileName);
}

// ---------------------------------------------------------------------------------------------------------------
// Public
// ---------------------------------------------------------------------------------------------------------------

const EMPTY_REASON = 'There is nothing in this transcript yet. Please check the file and try again.';
const NO_TURNS_REASON =
  'We could not see who said what in this transcript. It works best when each line starts with the name of the person speaking.';

function cueFlavour(lines: string[]): CueFlavour | null {
  const firstLine = lines.find((l) => l.trim() !== '') ?? '';
  if (/^WEBVTT\b/.test(firstLine.trim())) return 'vtt';
  let cueLines = 0;
  let srtSigns = 0;
  lines.forEach((l, i) => {
    const m = CUE_RE.exec(l);
    if (!m) return;
    cueLines++;
    const numbered = /^\d+$/.test((lines[i - 1] ?? '').trim());
    if (numbered || (m[1] ?? '').includes(',')) srtSigns++;
  });
  if (cueLines === 0) return null;
  return srtSigns > 0 ? 'srt' : 'teams_docx';
}

/**
 * Read a call transcript: WebVTT, SRT, or a text transcript (also the text taken out of a .docx or .pdf).
 * `fileName` is only used to find a call date the file's name states (Zoom's "GMT20261103-100000_...").
 */
export function parseTranscriptText(text: string, fileName?: string): TranscriptParseResult {
  const clean = normalise(text);
  if (!clean.trim()) return { ok: false, reason: EMPTY_REASON };
  const lines = clean.split('\n');
  const flavour = cueFlavour(lines);
  const transcript = flavour ? parseCueFile(lines, flavour, fileName) : parseTextTranscript(lines, fileName);
  if (!transcript) return { ok: false, reason: NO_TURNS_REASON };
  return { ok: true, transcript };
}

// A WhatsApp export line: "[2026-01-10, 10:00] Layla: hi" or "10/01/2026, 10:00 - Layla: hi".
const WHATSAPP_LINE_RE =
  /^(?:\[\d{1,4}[/.-]\d{1,2}[/.-]\d{1,4},?\s+\d{1,2}:\d{2}[^\]]*\]\s*|\d{1,4}[/.-]\d{1,2}[/.-]\d{1,4},?\s+\d{1,2}:\d{2}(?::\d{2})?(?:\s*[AaPp][Mm])?\s+-\s+)\S/;
const EMAIL_FROM_RE = /^from:\s/i;
const EMAIL_OTHER_RE = /^(?:to|subject|sent|date|cc):\s/i;

/**
 * A cheap check on a pasted text: is this a call transcript? True for WebVTT/SRT, or when most non-empty lines are
 * speaker turns. False for a WhatsApp chat export, an email with headers, and a typed note.
 */
export function looksLikeTranscript(text: string): boolean {
  const clean = normalise(text);
  if (!clean.trim()) return false;
  const lines = clean.split('\n');
  if (cueFlavour(lines)) return true;

  const nonEmpty = lines.map((l) => l.trim()).filter((l) => l !== '');
  const whatsapp = nonEmpty.filter((l) => WHATSAPP_LINE_RE.test(l)).length;
  if (whatsapp >= 3 || whatsapp * 2 >= nonEmpty.length) return false;
  const top = nonEmpty.slice(0, 12);
  if (top.some((l) => EMAIL_FROM_RE.test(l)) && top.some((l) => EMAIL_OTHER_RE.test(l))) return false;

  const a = analyseText(lines);
  if (!a.mode) return false;
  const total = a.rows.length;
  const starts = a.starts.length;
  if (a.mode === 'plain') {
    // No times to go by, so be strict: a "Budget: ... / Timeline: ..." note is not a conversation. A person speaks
    // more than once, or every label is a placeholder such as "Speaker 1".
    const labels = a.starts.map((s) => s.speaker);
    const distinct = new Set(labels);
    const allGeneric = labels.every(isGenericSpeaker);
    const structured = (starts + a.timeOnlyLines) * 2 > total;
    if (!structured) return false;
    if (allGeneric) return starts >= 2;
    return starts >= 3 && distinct.size < labels.length;
  }
  if (a.mode === 'timeName' || a.mode === 'bracketTime' || a.mode === 'nameParenTime') {
    return starts >= 2 && starts * 5 >= total * 2;
  }
  // Header layouts: a name-and-time line, then one or more lines of what was said.
  return starts >= 2 && starts * 5 >= total;
}
