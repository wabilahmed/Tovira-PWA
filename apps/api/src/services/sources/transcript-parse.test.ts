import { describe, it, expect } from 'vitest';
import { parseTranscriptText, looksLikeTranscript, isGenericSpeaker } from './transcript-parse.js';
import type { ParsedTranscript } from './types.js';

/**
 * [P101] Call transcript parser. Every fixture below is written by hand from the documented export layout of the
 * tool it names; none is a file exported from the real tool. Every person is invented.
 */

function parsed(text: string, fileName?: string): ParsedTranscript {
  const res = parseTranscriptText(text, fileName);
  if (!res.ok) throw new Error(`expected a transcript, got: ${res.reason}`);
  return res.transcript;
}

const lines = (...l: string[]): string => l.join('\n');

// a. WebVTT, Microsoft Teams layout: GUID/number cue ids and voice tags.
const TEAMS_VTT = lines(
  'WEBVTT',
  '',
  'NOTE Microsoft Teams meeting transcript, recorded 3 November 2026',
  '',
  '0a1b2c3d-1111-2222-3333-444455556666/12-0',
  '00:00:03.120 --> 00:00:06.900',
  '<v Layla Haddad>Good morning, can you hear me?</v>',
  '',
  '0a1b2c3d-1111-2222-3333-444455556666/12-1',
  '00:00:07.000 --> 00:00:09.500',
  '<v Layla Haddad>I wanted to ask about the <i>delivery</i> schedule.</v>',
  '',
  '0a1b2c3d-1111-2222-3333-444455556666/15-0',
  '00:01:10.000 --> 00:01:14.000',
  '<v Sam Karimi>Yes, loud and clear.</v>',
  '',
);

// a. WebVTT with voice tags and no Teams signal.
const PLAIN_VTT = lines(
  'WEBVTT',
  '',
  '00:00:01.000 --> 00:00:04.000',
  '<v Layla Haddad><c.loud>Hello</c> Sam, <00:00:02.500>are you there?</v>',
  '',
  '00:00:05.000 --> 00:00:07.000',
  '<v Sam Karimi>I am here.</v>',
  '',
);

// a. WebVTT, Zoom layout: numbered cues and a "Name: text" prefix.
const ZOOM_VTT = lines(
  'WEBVTT',
  '',
  '1',
  '00:00:03.120 --> 00:00:06.900',
  'Layla Haddad: Hello Sam.',
  '',
  '2',
  '00:00:07.500 --> 00:00:10.000',
  'Sam Karimi: Hi Layla, thanks for joining.',
  '',
  '3',
  '00:00:11.000 --> 00:00:15.250',
  'Layla Haddad: We need the samples by the fiftieth.',
  '',
);

// b. SRT.
const SRT = lines(
  '1',
  '00:00:03,120 --> 00:00:06,900',
  'Layla Haddad: Can you send the price list?',
  '',
  '2',
  '00:00:07,000 --> 00:00:09,000',
  '[Sam Karimi] I will send it today.',
  '',
  '3',
  '00:00:10,000 --> 00:00:12,000',
  '<i>Thank you.</i>',
  '',
);

// c. Zoom saved transcript text, both layouts.
const ZOOM_TXT_INLINE = lines(
  '00:00:03 Layla Haddad: Hello Sam.',
  '00:00:09 Sam Karimi: Hi Layla.',
  '00:00:15 Layla Haddad: Shall we start?',
);
const ZOOM_TXT_HEADER = lines(
  'Layla Haddad  00:00:03',
  'Hello Sam.',
  '',
  'Sam Karimi  00:00:09',
  'Hi Layla.',
  'Good to see you.',
);

// d. Google Meet transcript (Docs export as text).
const MEET = lines(
  'Weekly sync (2026-11-03 10:00 GMT+4) - Transcript',
  'Attendees',
  'Layla Haddad, Sam Karimi',
  '',
  '00:00:00',
  'Layla Haddad: Thanks for making the time.',
  'Sam Karimi: Of course.',
  '',
  '00:05:12',
  'Layla Haddad: The board wants two options.',
  "Sam Karimi: I'll prepare both.",
);

// e. Otter.ai text export.
const OTTER = lines(
  'Layla Haddad  0:05',
  'We are moving the warehouse in March.',
  'So the timing matters.',
  '',
  'Sam Karimi  0:21',
  'Understood.',
  '',
  'Layla Haddad  1:02:05',
  'That is all from me.',
);

// f. Fireflies / Fathom / tl;dv style.
const FIREFLIES_NAME_FIRST = lines(
  'Layla Haddad - 00:05',
  'Do you deliver on Fridays?',
  '',
  'Sam Karimi - 00:12',
  'We do.',
);
const FIREFLIES_TIME_FIRST = lines(
  '00:05 - Layla Haddad',
  'Do you deliver on Fridays?',
  '',
  '00:12 - Sam Karimi',
  'We do.',
);
const BRACKET_TIME = lines(
  '[00:05] Layla Haddad: Do you deliver on Fridays?',
  '[00:12] Sam Karimi: We do.',
  '[00:20] Layla Haddad: Good.',
);
const PAREN_TIME = lines(
  'Layla Haddad (00:05): Do you deliver on Fridays?',
  'Sam Karimi (00:12): We do.',
  'Layla Haddad (00:20): Good.',
);

// g. Microsoft Teams .docx transcript after text extraction, both layouts.
const TEAMS_DOCX_HEADER = lines(
  'Layla Haddad   0:05',
  'Can we move the visit to next week?',
  '',
  'Sam Karimi   0:14',
  'Yes, that works.',
);
const TEAMS_DOCX_CUES = lines(
  '0:0:5.120 --> 0:0:9.000',
  'Layla Haddad',
  'Can we move the visit to next week?',
  '',
  '0:0:14.300 --> 0:0:17.000',
  'Sam Karimi',
  'Yes, that works.',
);

// h. Plain "Name: text".
const PLAIN = lines(
  'Layla Haddad: Hello Sam.',
  'Sam Karimi: Hi Layla.',
  'Layla Haddad: I need forty units.',
  'Sam Karimi: Noted.',
);

describe('parseTranscriptText: formats', () => {
  it('a. Teams WebVTT: voice tags, GUID cue ids, inline tags stripped, date from the NOTE line', () => {
    const t = parsed(TEAMS_VTT);
    expect(t.format).toBe('teams');
    expect(t.speakers).toEqual(['Layla Haddad', 'Sam Karimi']);
    expect(t.turns).toEqual([
      {
        speaker: 'Layla Haddad',
        offsetSeconds: 3,
        clockTime: null,
        text: 'Good morning, can you hear me? I wanted to ask about the delivery schedule.',
      },
      { speaker: 'Sam Karimi', offsetSeconds: 70, clockTime: null, text: 'Yes, loud and clear.' },
    ]);
    expect(t.callDate).toBe('2026-11-03');
    expect(t.callStartTime).toBeNull();
    expect(t.genericSpeakers).toBe(false);
  });

  it('a. WebVTT with voice tags and no Teams signal is "webvtt"; class and timestamp tags are stripped', () => {
    const t = parsed(PLAIN_VTT);
    expect(t.format).toBe('webvtt');
    expect(t.turns.map((x) => [x.speaker, x.offsetSeconds, x.text])).toEqual([
      ['Layla Haddad', 1, 'Hello Sam, are you there?'],
      ['Sam Karimi', 5, 'I am here.'],
    ]);
    expect(t.callDate).toBeNull();
  });

  it('a. Zoom WebVTT: "Name: text" prefix inside the cue', () => {
    const t = parsed(ZOOM_VTT);
    expect(t.format).toBe('zoom');
    expect(t.speakers).toEqual(['Layla Haddad', 'Sam Karimi']);
    expect(t.turns).toHaveLength(3);
    expect(t.turns[1]).toEqual({
      speaker: 'Sam Karimi',
      offsetSeconds: 7,
      clockTime: null,
      text: 'Hi Layla, thanks for joining.',
    });
  });

  it('a. WebVTT with no speaker at all: speakers [] and every turn has speaker ""', () => {
    const t = parsed(lines('WEBVTT', '', '00:00:01.000 --> 00:00:02.000', 'Hello there.', '', '00:00:03.000 --> 00:00:04.000', 'Hi.'));
    expect(t.speakers).toEqual([]);
    expect(t.genericSpeakers).toBe(false);
    expect(t.turns.map((x) => x.speaker)).toEqual(['', '']);
    expect(t.turns.map((x) => x.text)).toEqual(['Hello there.', 'Hi.']);
  });

  it('b. SRT: "Name: text", "[Name] text" and a cue with no speaker', () => {
    const t = parsed(SRT);
    expect(t.format).toBe('srt');
    expect(t.turns).toEqual([
      { speaker: 'Layla Haddad', offsetSeconds: 3, clockTime: null, text: 'Can you send the price list?' },
      { speaker: 'Sam Karimi', offsetSeconds: 7, clockTime: null, text: 'I will send it today.' },
      { speaker: '', offsetSeconds: 10, clockTime: null, text: 'Thank you.' },
    ]);
    expect(t.speakers).toEqual(['Layla Haddad', 'Sam Karimi']);
  });

  it('c. Zoom saved text, "HH:MM:SS Name: text"', () => {
    const t = parsed(ZOOM_TXT_INLINE);
    expect(t.format).toBe('zoom');
    expect(t.turns.map((x) => [x.speaker, x.offsetSeconds, x.text])).toEqual([
      ['Layla Haddad', 3, 'Hello Sam.'],
      ['Sam Karimi', 9, 'Hi Layla.'],
      ['Layla Haddad', 15, 'Shall we start?'],
    ]);
  });

  it('c. Zoom saved text, "Name  HH:MM:SS" header then text lines', () => {
    const t = parsed(ZOOM_TXT_HEADER);
    expect(t.format).toBe('zoom');
    expect(t.turns.map((x) => [x.speaker, x.offsetSeconds, x.text])).toEqual([
      ['Layla Haddad', 3, 'Hello Sam.'],
      ['Sam Karimi', 9, 'Hi Layla. Good to see you.'],
    ]);
  });

  it('d. Google Meet: title date and start time, attendees skipped, timestamp headers', () => {
    const t = parsed(MEET);
    expect(t.format).toBe('google_meet');
    expect(t.callDate).toBe('2026-11-03');
    expect(t.callStartTime).toBe('10:00');
    expect(t.speakers).toEqual(['Layla Haddad', 'Sam Karimi']);
    expect(t.turns.map((x) => [x.speaker, x.offsetSeconds, x.text])).toEqual([
      ['Layla Haddad', 0, 'Thanks for making the time.'],
      ['Sam Karimi', 0, 'Of course.'],
      ['Layla Haddad', 312, 'The board wants two options.'],
      ['Sam Karimi', 312, "I'll prepare both."],
    ]);
  });

  it('d. Google Meet with a month-name date near the top', () => {
    const t = parsed(lines('Weekly sync', 'Nov 3, 2026', 'Attendees', 'Layla Haddad, Sam Karimi', '', '00:00:00', 'Layla Haddad: Hello.', 'Sam Karimi: Hi.'));
    expect(t.format).toBe('google_meet');
    expect(t.callDate).toBe('2026-11-03');
    expect(t.callStartTime).toBeNull();
  });

  it('e. Otter: "Name  m:ss" header, several text lines, h:mm:ss', () => {
    const t = parsed(OTTER);
    expect(t.format).toBe('otter');
    expect(t.turns).toEqual([
      {
        speaker: 'Layla Haddad',
        offsetSeconds: 5,
        clockTime: null,
        text: 'We are moving the warehouse in March. So the timing matters.',
      },
      { speaker: 'Sam Karimi', offsetSeconds: 21, clockTime: null, text: 'Understood.' },
      { speaker: 'Layla Haddad', offsetSeconds: 3725, clockTime: null, text: 'That is all from me.' },
    ]);
  });

  it('e. Otter with a tab between name and time, and unnamed speakers', () => {
    const t = parsed(lines('Speaker 1\t0:05', 'Hello.', '', 'Unknown Speaker\t0:09', 'Hi.'));
    expect(t.format).toBe('otter');
    expect(t.speakers).toEqual(['Speaker 1', 'Unknown Speaker']);
    expect(t.genericSpeakers).toBe(true);
  });

  it('f. Fireflies style, "Name - 00:05"', () => {
    const t = parsed(FIREFLIES_NAME_FIRST);
    expect(t.format).toBe('fireflies');
    expect(t.turns.map((x) => [x.speaker, x.offsetSeconds, x.text])).toEqual([
      ['Layla Haddad', 5, 'Do you deliver on Fridays?'],
      ['Sam Karimi', 12, 'We do.'],
    ]);
  });

  it('f. Fireflies style, "00:05 - Name"', () => {
    const t = parsed(FIREFLIES_TIME_FIRST);
    expect(t.format).toBe('fireflies');
    expect(t.turns.map((x) => [x.speaker, x.offsetSeconds, x.text])).toEqual([
      ['Layla Haddad', 5, 'Do you deliver on Fridays?'],
      ['Sam Karimi', 12, 'We do.'],
    ]);
  });

  it('f. "[00:05] Name: text"', () => {
    const t = parsed(BRACKET_TIME);
    expect(t.format).toBe('text');
    expect(t.turns.map((x) => [x.speaker, x.offsetSeconds, x.text])).toEqual([
      ['Layla Haddad', 5, 'Do you deliver on Fridays?'],
      ['Sam Karimi', 12, 'We do.'],
      ['Layla Haddad', 20, 'Good.'],
    ]);
  });

  it('f. "Name (00:05): text"', () => {
    const t = parsed(PAREN_TIME);
    expect(t.format).toBe('text');
    expect(t.turns.map((x) => [x.speaker, x.offsetSeconds, x.text])).toEqual([
      ['Layla Haddad', 5, 'Do you deliver on Fridays?'],
      ['Sam Karimi', 12, 'We do.'],
      ['Layla Haddad', 20, 'Good.'],
    ]);
  });

  it('g. Teams .docx text, "Name   0:05" header', () => {
    const t = parsed(TEAMS_DOCX_HEADER);
    expect(t.format).toBe('teams');
    expect(t.turns.map((x) => [x.speaker, x.offsetSeconds, x.text])).toEqual([
      ['Layla Haddad', 5, 'Can we move the visit to next week?'],
      ['Sam Karimi', 14, 'Yes, that works.'],
    ]);
  });

  it('g. Teams .docx text, "0:0:5.120 --> 0:0:9.000" then the name on its own line', () => {
    const t = parsed(TEAMS_DOCX_CUES);
    expect(t.format).toBe('teams');
    expect(t.turns).toEqual([
      { speaker: 'Layla Haddad', offsetSeconds: 5, clockTime: null, text: 'Can we move the visit to next week?' },
      { speaker: 'Sam Karimi', offsetSeconds: 14, clockTime: null, text: 'Yes, that works.' },
    ]);
  });

  it('h. plain "Name: text" lines: format null and no times', () => {
    const t = parsed(PLAIN);
    expect(t.format).toBeNull();
    expect(t.speakers).toEqual(['Layla Haddad', 'Sam Karimi']);
    expect(t.turns).toHaveLength(4);
    expect(t.turns.every((x) => x.offsetSeconds === null && x.clockTime === null)).toBe(true);
    expect(t.turns[2]).toMatchObject({ speaker: 'Layla Haddad', text: 'I need forty units.' });
  });

  it('h. a plain line that carries on under a speaker stays with that speaker', () => {
    const t = parsed(lines('Layla Haddad: First point.', 'and a second point on the next line.', 'Sam Karimi: Noted.'));
    expect(t.turns.map((x) => x.text)).toEqual(['First point. and a second point on the next line.', 'Noted.']);
  });
});

describe('parseTranscriptText: speakers', () => {
  it('"Speaker 1" / "Speaker 2" labels are generic', () => {
    const t = parsed(lines('Speaker 1: Hello.', 'Speaker 2: Hi.', 'Speaker 1: Shall we start?'));
    expect(t.speakers).toEqual(['Speaker 1', 'Speaker 2']);
    expect(t.genericSpeakers).toBe(true);
  });

  it('diarization labels (SPEAKER_00) and role labels are generic', () => {
    expect(parsed(lines('SPEAKER_00: Hello.', 'SPEAKER_01: Hi.', 'SPEAKER_00: Yes.')).genericSpeakers).toBe(true);
    const roles = parsed(lines('Agent: How can I help?', 'Customer: I have a question.', 'Agent: Go ahead.'));
    expect(roles.speakers).toEqual(['Agent', 'Customer']);
    expect(roles.genericSpeakers).toBe(true);
    expect(parsed(lines('Interviewer: Tell me more.', 'Interviewee: Sure.', 'Interviewer: Thanks.')).genericSpeakers).toBe(true);
  });

  it('NEGATIVE: named speakers mixed with "Unknown Speaker" are not all generic; each label is told apart', () => {
    const t = parsed(lines('Layla Haddad  0:05', 'Hello.', '', 'Unknown Speaker  0:09', 'Hi.', '', 'Sam Karimi  0:12', 'Welcome.'));
    expect(t.speakers).toEqual(['Layla Haddad', 'Unknown Speaker', 'Sam Karimi']);
    expect(t.genericSpeakers).toBe(false);
    expect(t.speakers.map(isGenericSpeaker)).toEqual([false, true, false]);
  });

  it('NEGATIVE: real names are never reported as generic', () => {
    expect(parsed(PLAIN).genericSpeakers).toBe(false);
  });

  it('a three-person call keeps three speakers in order of first appearance', () => {
    const t = parsed(
      lines(
        'Sam Karimi: Welcome both.',
        'Layla Haddad: Thank you.',
        'Sam Karimi: Omar, over to you.',
        'Omar Aziz: Thanks Sam.',
        'Layla Haddad: One question.',
      ),
    );
    expect(t.speakers).toEqual(['Sam Karimi', 'Layla Haddad', 'Omar Aziz']);
    expect(t.turns).toHaveLength(5);
  });

  it('labels are kept as written: trimmed, spaces collapsed, case kept', () => {
    const t = parsed(lines('  LAYLA   Haddad: Hello.', 'sam Karimi: no label here', 'Sam Karimi: Hi.', 'LAYLA Haddad: Bye.'));
    expect(t.speakers).toEqual(['LAYLA Haddad', 'Sam Karimi']);
  });

  it('isGenericSpeaker: placeholders', () => {
    for (const g of [
      'Speaker 1',
      'Speaker A',
      'speaker 12',
      'SPEAKER_00',
      'Unknown Speaker',
      'Unknown',
      'unknown speaker',
      'Participant 2',
      'Person 1',
      'Voice 1',
      'Agent',
      'Customer',
      'Caller',
      'Interviewer',
      'Interviewee',
      'Host',
      'Guest',
      '  Speaker   3 ',
    ]) {
      expect(isGenericSpeaker(g), g).toBe(true);
    }
  });

  it('NEGATIVE isGenericSpeaker: names, including names that start like a placeholder', () => {
    for (const n of ['Layla Haddad', 'Sam Karimi', 'Omar Aziz', 'Karim Haddad', 'Guest House Sales', 'Hostam Aziz', 'Agentina Karimi', '']) {
      expect(isGenericSpeaker(n), n).toBe(false);
    }
  });
});

describe('parseTranscriptText: call date (never guessed)', () => {
  it('reads an ISO date and start time from a header line', () => {
    const t = parsed(lines('Meeting started: 2026-11-03 14:30', '', ...PLAIN.split('\n')));
    expect(t.callDate).toBe('2026-11-03');
    expect(t.callStartTime).toBe('14:30');
  });

  it('reads a month-name date ("3 November 2026") from a header line; no time means no start time', () => {
    const t = parsed(lines('Call with Layla Haddad, 3 November 2026', '', ...OTTER.split('\n')));
    expect(t.callDate).toBe('2026-11-03');
    expect(t.callStartTime).toBeNull();
  });

  it('reads the date and start time from a Zoom-style file name', () => {
    const t = parsed(ZOOM_VTT, 'GMT20261103-100000_Recording.transcript.vtt');
    expect(t.callDate).toBe('2026-11-03');
    expect(t.callStartTime).toBe('10:00');
  });

  it('reads other unambiguous file-name dates', () => {
    expect(parsed(ZOOM_VTT, 'meeting-2026-11-03.vtt')).toMatchObject({ callDate: '2026-11-03', callStartTime: null });
    expect(parsed(PLAIN, '2026-11-03 10.00 Weekly sync.txt')).toMatchObject({ callDate: '2026-11-03', callStartTime: '10:00' });
  });

  it('NEGATIVE: an all-numeric day/month date is ambiguous, so no call date', () => {
    const t = parsed(lines('Call on 03/04/2026 10:00', '', ...PLAIN.split('\n')), 'call 03-04-2026.txt');
    expect(t.callDate).toBeNull();
    expect(t.callStartTime).toBeNull();
  });

  it('NEGATIVE: a date without a year is not a call date', () => {
    const t = parsed(lines('Call with Layla Haddad, 3 November', '', ...PLAIN.split('\n')), 'call 3 November.txt');
    expect(t.callDate).toBeNull();
  });

  it('NEGATIVE: a date a speaker only SAYS is never the call date', () => {
    const t = parsed(lines("Layla Haddad: let's meet on 5 November 2026", 'Sam Karimi: 2026-11-05 works for me.', 'Layla Haddad: Good.'));
    expect(t.callDate).toBeNull();
    expect(t.callStartTime).toBeNull();
    const vtt = parsed(lines('WEBVTT', '', '00:00:01.000 --> 00:00:03.000', "<v Layla Haddad>let's meet on 5 November 2026</v>"));
    expect(vtt.callDate).toBeNull();
  });

  it('NEGATIVE: an impossible date is not a call date', () => {
    expect(parsed(lines('Recorded 2026-13-45', '', ...PLAIN.split('\n'))).callDate).toBeNull();
  });

  it('NEGATIVE: two different dates in the header leave the call date unknown', () => {
    const t = parsed(lines('Recorded 3 November 2026, exported 9 November 2026', '', ...PLAIN.split('\n')));
    expect(t.callDate).toBeNull();
  });
});

describe('parseTranscriptText: turns, times and text', () => {
  it('merges consecutive turns by the same speaker; the offset is the first one', () => {
    const t = parsed(lines('[00:05] Layla Haddad: One.', '[00:09] Layla Haddad: Two.', '[00:12] Sam Karimi: Three.', '[00:15] Layla Haddad: Four.'));
    expect(t.turns).toEqual([
      { speaker: 'Layla Haddad', offsetSeconds: 5, clockTime: null, text: 'One. Two.' },
      { speaker: 'Sam Karimi', offsetSeconds: 12, clockTime: null, text: 'Three.' },
      { speaker: 'Layla Haddad', offsetSeconds: 15, clockTime: null, text: 'Four.' },
    ]);
  });

  it('NEGATIVE: turns with no speaker label are not merged (nothing says they are one person)', () => {
    const t = parsed(lines('1', '00:00:01,000 --> 00:00:02,000', 'Hello.', '', '2', '00:00:03,000 --> 00:00:04,000', 'Hi.'));
    expect(t.turns).toHaveLength(2);
  });

  it('keeps the text verbatim: a mishearing is never corrected', () => {
    const t = parsed(ZOOM_VTT);
    expect(t.turns[2]!.text).toBe('We need the samples by the fiftieth.');
    const odd = parsed(lines('Layla Haddad:   we wnat   teh delivery by the fiftieth,  not the fifteenth', 'Sam Karimi: ok'));
    expect(odd.turns[0]!.text).toBe('we wnat teh delivery by the fiftieth, not the fifteenth');
    expect(odd.turns[1]!.text).toBe('ok');
  });

  it('keeps angle brackets and colons that are part of what was said', () => {
    const t = parsed(lines('Layla Haddad: the ratio is 3:1 and x < y > z', 'Sam Karimi: He said: fine.'));
    expect(t.turns.map((x) => x.text)).toEqual(['the ratio is 3:1 and x < y > z', 'He said: fine.']);
  });

  it('wall-clock times go to clockTime and leave offsetSeconds null', () => {
    const t = parsed(lines('10:05:12 AM Layla Haddad: Hello.', '10:05:20 AM Sam Karimi: Hi.', '1:07:01 PM Layla Haddad: Still here.'));
    expect(t.turns).toEqual([
      { speaker: 'Layla Haddad', offsetSeconds: null, clockTime: '10:05:12', text: 'Hello.' },
      { speaker: 'Sam Karimi', offsetSeconds: null, clockTime: '10:05:20', text: 'Hi.' },
      { speaker: 'Layla Haddad', offsetSeconds: null, clockTime: '13:07:01', text: 'Still here.' },
    ]);
  });

  it('24-hour times that start well past ten minutes are wall-clock, not offsets', () => {
    const t = parsed(lines('14:05:12 Layla Haddad: Hello.', '14:05:20 Sam Karimi: Hi.'));
    expect(t.turns.map((x) => [x.offsetSeconds, x.clockTime])).toEqual([
      [null, '14:05:12'],
      [null, '14:05:20'],
    ]);
  });

  it('NEGATIVE: short times that cannot be told apart (10:05 could be a clock or 10 minutes in) are left out', () => {
    const t = parsed(lines('[10:05] Layla Haddad: Hello.', '[10:09] Sam Karimi: Hi.'));
    expect(t.turns.map((x) => [x.offsetSeconds, x.clockTime])).toEqual([
      [null, null],
      [null, null],
    ]);
  });

  it('a name that starts like "am"/"pm" is not eaten as part of the time', () => {
    const t = parsed(lines('00:00:03 Amal Haddad: Hello.', '00:00:09 Sam Karimi: Hi.'));
    expect(t.speakers).toEqual(['Amal Haddad', 'Sam Karimi']);
    expect(t.turns[0]!.offsetSeconds).toBe(3);
  });

  it('reads Windows line endings and a byte-order mark', () => {
    const t = parsed('\ufeff' + ZOOM_VTT.replace(/\n/g, '\r\n'));
    expect(t.turns).toHaveLength(3);
    expect(t.format).toBe('zoom');
  });
});

describe('parseTranscriptText: nothing to read', () => {
  it.each([
    ['empty', ''],
    ['only spaces', '  \n\n \t '],
    ['garbage', '%%%%\n#### ----\n0101010101'],
    ['a header and no cues', 'WEBVTT\n\nNOTE nothing here\n'],
    ['prose with no speakers', 'This is a paragraph about nothing in particular.\n\nAnd another one that follows it.'],
  ])('%s => ok: false with a plain reason', (_name, text) => {
    const res = parseTranscriptText(text);
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.reason.length).toBeGreaterThan(10);
    expect(res.reason).not.toMatch(/[\u2014\u2013]/);
    expect(res.reason).not.toMatch(/parse|regex|format|null|undefined|VTT|SRT/i);
  });
});

describe('looksLikeTranscript', () => {
  it.each([
    ['Teams WebVTT', TEAMS_VTT],
    ['WebVTT', PLAIN_VTT],
    ['Zoom WebVTT', ZOOM_VTT],
    ['SRT', SRT],
    ['Zoom text inline', ZOOM_TXT_INLINE],
    ['Zoom text header', ZOOM_TXT_HEADER],
    ['Google Meet', MEET],
    ['Otter', OTTER],
    ['Fireflies name first', FIREFLIES_NAME_FIRST],
    ['Fireflies time first', FIREFLIES_TIME_FIRST],
    ['bracket time', BRACKET_TIME],
    ['paren time', PAREN_TIME],
    ['Teams docx header', TEAMS_DOCX_HEADER],
    ['Teams docx cues', TEAMS_DOCX_CUES],
    ['plain names', PLAIN],
    ['generic speakers', 'Speaker 1: Hello.\nSpeaker 2: Hi.'],
  ])('true for %s', (_name, text) => {
    expect(looksLikeTranscript(text)).toBe(true);
  });

  it('NEGATIVE: a WhatsApp export with bracketed timestamps', () => {
    const wa = lines(
      '[2026-01-10, 10:00] Layla: hi',
      '[2026-01-10, 10:01] Sam: hello Layla',
      '[2026-01-10, 10:02] Layla: can you send the quote?',
      '[2026-01-10, 10:05] Sam: sending now',
    );
    expect(looksLikeTranscript(wa)).toBe(false);
  });

  it('NEGATIVE: a WhatsApp export with bare timestamps', () => {
    const wa = lines(
      '10/01/2026, 10:00 - Layla: hi',
      '10/01/2026, 10:01 - Sam: hello Layla',
      '10/01/2026, 10:02 - Layla: can you send the quote?',
      '10/01/2026, 10:05 - Sam: sending now',
    );
    expect(looksLikeTranscript(wa)).toBe(false);
  });

  it('NEGATIVE: an email with headers', () => {
    const email = lines(
      'From: Layla Haddad <layla@example.com>',
      'To: Sam Karimi <sam@example.com>',
      'Subject: Price list',
      'Date: Tue, 3 Nov 2026 10:00:00 +0400',
      '',
      'Hi Sam,',
      '',
      'Could you send the new price list?',
      '',
      'Layla',
    );
    expect(looksLikeTranscript(email)).toBe(false);
  });

  it('NEGATIVE: a two-paragraph typed note', () => {
    const note =
      'Met Layla Haddad at her office today. She wants forty units before the end of the quarter and asked about delivery on Fridays.\n\n' +
      'Her brother Karim Haddad signs off on anything above the usual budget, so I should bring him in next time.';
    expect(looksLikeTranscript(note)).toBe(false);
  });

  it('NEGATIVE: a note that merely contains one colon', () => {
    expect(looksLikeTranscript('Reminder: call Layla Haddad about the forty units.\nShe prefers mornings.')).toBe(false);
    expect(looksLikeTranscript('Layla said one thing: the price must drop.')).toBe(false);
  });

  it('NEGATIVE: a short "label: value" note is not a conversation', () => {
    expect(looksLikeTranscript('Budget: fifty thousand\nTimeline: March\nContact: Karim Haddad')).toBe(false);
  });

  it('NEGATIVE: empty text', () => {
    expect(looksLikeTranscript('')).toBe(false);
    expect(looksLikeTranscript('   \n  ')).toBe(false);
  });
});
