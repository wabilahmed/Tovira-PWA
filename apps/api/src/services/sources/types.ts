/**
 * [P101 · owner, Prompt 96, 22 Dec] Two more sources a rep can give Tovira: an email thread and a call transcript.
 * Tovira does not record calls and does not connect to a mailbox: it reads what the rep pastes or uploads.
 *
 * These are the shapes the parsers return. A parser never guesses: a date it cannot read is null, a speaker the file
 * only numbers ("Speaker 1") is reported as generic, and who is the client or the rep is never decided here (the rep
 * is asked). Times are local wall-clock ISO, 'YYYY-MM-DDTHH:MM[:SS]', the same form an imported chat message uses.
 */
export type SourceKind = 'email' | 'call_transcript';

export interface ParsedPerson {
  /** The display name as written, or null when only an address is given. */
  name: string | null;
  /** The address, lower-cased, or null when only a name is given. */
  email: string | null;
}

export interface ParsedEmail {
  from: ParsedPerson;
  to: ParsedPerson[];
  cc: ParsedPerson[];
  /** The email's own date (the original one for a forwarded email), or null when the text carries none. */
  sentAt: string | null;
  subject: string | null;
  /** What Tovira reads and counts: the email's own words, with quoted replies, signatures, legal footers and
   *  tracking text removed. */
  body: string;
  /** True when this email reached the rep inside a forward (its sender and date are the original ones). */
  forwarded: boolean;
}

export interface ParsedEmailThread {
  /** Oldest first. The same email quoted in three replies appears once. */
  emails: ParsedEmail[];
  /** Attachment file names, for the rep to see. Attachments are never read. */
  attachments: string[];
}

export type EmailParseResult = { ok: true; thread: ParsedEmailThread } | { ok: false; reason: string };

export interface TranscriptTurn {
  /** The speaker label exactly as the file gives it ("Layla Haddad", "Speaker 1"); '' when the file has none. */
  speaker: string;
  /** Seconds from the start of the call, or null when the file gives no time for this turn. */
  offsetSeconds: number | null;
  /** A wall-clock time printed in the file for this turn ('HH:MM[:SS]'), or null. */
  clockTime: string | null;
  text: string;
}

export interface ParsedTranscript {
  /** In order. Consecutive lines by the same speaker are one turn. */
  turns: TranscriptTurn[];
  /** The distinct speaker labels, in order of first appearance. Empty when the file has no labels. */
  speakers: string[];
  /** True when every label is a placeholder ("Speaker 1", "SPEAKER_00", "Unknown speaker"): the rep must name them. */
  genericSpeakers: boolean;
  /** The call's date ('YYYY-MM-DD') when the file states it; null otherwise (the rep is asked). */
  callDate: string | null;
  /** The call's start time ('HH:MM') when the file states it; null otherwise. */
  callStartTime: string | null;
  /** The tool whose export format this matched ('zoom', 'teams', 'google_meet', 'otter', 'fireflies', 'webvtt',
   *  'srt', ...), or null for plain text. Informational. */
  format: string | null;
}

export type TranscriptParseResult = { ok: true; transcript: ParsedTranscript } | { ok: false; reason: string };
