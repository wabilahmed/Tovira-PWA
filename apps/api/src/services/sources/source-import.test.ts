import { describe, it, expect } from 'vitest';
import { emailParticipants, emailQuestions, emailMessages, transcriptQuestions, transcriptMessages, lastDateMs, personKey } from './source-import.js';
import type { ParsedEmailThread, ParsedTranscript } from './types.js';

/**
 * [P101 · owner, Prompt 96, 22 Dec] An email thread and a call transcript become the same stored thread a chat is:
 * one message per email, one per speaker turn. Nothing is guessed: who the client is, who the rep is, the name behind
 * "Speaker 1" and a missing date are all asked of the rep. Invented people only.
 */
const LAYLA = { name: 'Layla Haddad', email: 'layla@haddad-interiors.example' };
const SAM = { name: 'Sam Karimi', email: 'sam@northwind.example' };
const KARIM = { name: 'Karim Haddad', email: 'karim@haddad-interiors.example' };
const OMAR_A = { name: 'Omar Aziz', email: 'omar.aziz@haddad-interiors.example' };
const OMAR_B = { name: 'Omar Saleh', email: 'omar.saleh@northwind.example' };

const thread: ParsedEmailThread = {
  emails: [
    { from: LAYLA, to: [SAM], cc: [KARIM], sentAt: '2026-11-03T09:14', subject: 'Showroom fit-out', body: 'Can you send the revised quote by Friday?', forwarded: false },
    { from: SAM, to: [LAYLA], cc: [KARIM], sentAt: '2026-11-03T11:02', subject: 'Re: Showroom fit-out', body: 'I will send the revised quote by Thursday.', forwarded: false },
    { from: LAYLA, to: [SAM], cc: [KARIM], sentAt: null, subject: 'Re: Showroom fit-out', body: 'Thank you. Karim will join the site visit.', forwarded: false },
  ],
  attachments: ['floor-plan.pdf'],
};

describe('[P101] emails: the people in a thread', () => {
  it('lists everyone once, with how many emails each wrote; someone only copied in is marked so', () => {
    const p = emailParticipants(thread, 'sam@northwind.example');
    expect(p.map((x) => [x.name, x.email, x.wrote, x.copiedOnly, x.isYou])).toEqual([
      ['Layla Haddad', LAYLA.email, 2, false, false],
      ['Sam Karimi', SAM.email, 1, false, true],
      ['Karim Haddad', KARIM.email, 0, true, false],
    ]);
  });
  it('the rep is recognised only by their own sign-in address; NEGATIVE: never by name, never by guess', () => {
    expect(emailParticipants(thread, 'someone.else@northwind.example').some((x) => x.isYou)).toBe(false);
    expect(emailParticipants(thread, null).some((x) => x.isYou)).toBe(false);
    expect(emailParticipants(thread, 'SAM@Northwind.example').find((x) => x.isYou)?.name).toBe('Sam Karimi');
  });
  it('two people with the same first name and different addresses stay two people', () => {
    const t: ParsedEmailThread = { emails: [
      { from: OMAR_A, to: [SAM], cc: [], sentAt: '2026-11-04T10:00', subject: null, body: 'Please confirm the delivery slot.', forwarded: false },
      { from: OMAR_B, to: [OMAR_A], cc: [], sentAt: '2026-11-04T10:30', subject: null, body: 'Confirmed for Monday.', forwarded: false },
    ], attachments: [] };
    const p = emailParticipants(t, null);
    expect(p.filter((x) => x.name?.startsWith('Omar'))).toHaveLength(2);
    expect(new Set(p.map((x) => x.key)).size).toBe(p.length);
  });
  it('NEGATIVE: the same display name with two different addresses is two people, and each keeps its own emails', () => {
    const twin = { name: 'Omar Aziz', email: 'omar@aziz-trading.example' };
    const t: ParsedEmailThread = { emails: [
      { from: OMAR_A, to: [SAM], cc: [], sentAt: '2026-11-04T10:00', subject: null, body: 'First Omar writing.', forwarded: false },
      { from: twin, to: [SAM], cc: [], sentAt: '2026-11-04T11:00', subject: null, body: 'Second Omar writing.', forwarded: false },
    ], attachments: [] };
    expect(emailParticipants(t, null).filter((x) => x.name === 'Omar Aziz')).toHaveLength(2);
    const m = emailMessages(t, { clientKey: personKey(OMAR_A), repKey: personKey(SAM), dates: {} });
    expect(m.ok && m.messages.map((x) => x.sender)).toEqual(['Omar Aziz <omar.aziz@haddad-interiors.example>', 'Omar Aziz <omar@aziz-trading.example>']);
    expect(m.ok && m.messages.map((x) => x.role)).toEqual(['client', 'unknown']);
  });
});

describe('[P101] emails: what the rep is asked', () => {
  it('who the client is, always; who the rep is only when the sign-in address is not in the thread; the date of an email that carries none', () => {
    expect(emailQuestions(thread, 'sam@northwind.example').map((q) => q.kind)).toEqual(['client', 'date']);
    expect(emailQuestions(thread, 'other@northwind.example').map((q) => q.kind)).toEqual(['client', 'rep', 'date']);
    const date = emailQuestions(thread, 'sam@northwind.example').find((q) => q.kind === 'date')!;
    expect(date).toMatchObject({ kind: 'date', emailIndex: 2 });
  });
  it('NEGATIVE: a thread whose emails all carry dates asks for no date', () => {
    const dated = { ...thread, emails: thread.emails.slice(0, 2) };
    expect(emailQuestions(dated, 'sam@northwind.example').map((q) => q.kind)).toEqual(['client']);
  });
});

describe('[P101] emails: one stored message per email, each with its own sender and date', () => {
  it('roles come from the rep\'s answers; a person only copied in writes nothing and is nobody\'s role', () => {
    const r = emailMessages(thread, { clientKey: personKey(LAYLA), repKey: personKey(SAM), dates: { 2: '2026-11-04T08:30' } });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.messages).toEqual([
      { sentAt: '2026-11-03T09:14', sender: 'Layla Haddad', body: 'Can you send the revised quote by Friday?', media: false, role: 'client', senderEmail: LAYLA.email, copiedIn: ['Karim Haddad'] },
      { sentAt: '2026-11-03T11:02', sender: 'Sam Karimi', body: 'I will send the revised quote by Thursday.', media: false, role: 'rep', senderEmail: SAM.email },
      { sentAt: '2026-11-04T08:30', sender: 'Layla Haddad', body: 'Thank you. Karim will join the site visit.', media: false, role: 'client', senderEmail: LAYLA.email },
    ]);
    expect(r.copiedIn).toEqual([{ name: 'Karim Haddad', email: KARIM.email }]);
  });
  it('NEGATIVE: an email with no date and no answer is refused: a date is never guessed', () => {
    const r = emailMessages(thread, { clientKey: personKey(LAYLA), repKey: personKey(SAM), dates: {} });
    expect(r).toEqual({ ok: false, reason: 'date_needed', emailIndex: 2 });
  });
  it('NEGATIVE: an answer that is not a real date is refused', () => {
    for (const bad of ['yesterday', '2026-13-40', '04/11/2026', '']) {
      expect(emailMessages(thread, { clientKey: personKey(LAYLA), repKey: personKey(SAM), dates: { 2: bad } })).toMatchObject({ ok: false, reason: 'date_needed' });
    }
  });
  it('NEGATIVE: the client and the rep must be people in the thread, and not the same person', () => {
    expect(emailMessages(thread, { clientKey: 'nobody', repKey: personKey(SAM), dates: { 2: '2026-11-04' } })).toMatchObject({ ok: false, reason: 'client_needed' });
    expect(emailMessages(thread, { clientKey: personKey(LAYLA), repKey: personKey(LAYLA), dates: { 2: '2026-11-04' } })).toMatchObject({ ok: false, reason: 'rep_needed' });
  });
  it('a date-only answer is stored as that day', () => {
    const r = emailMessages(thread, { clientKey: personKey(LAYLA), repKey: personKey(SAM), dates: { 2: '2026-11-04' } });
    expect(r.ok && r.messages[2]!.sentAt).toBe('2026-11-04T00:00');
  });
});

const call = (over: Partial<ParsedTranscript> = {}): ParsedTranscript => ({
  turns: [
    { speaker: 'Speaker 1', offsetSeconds: 5, clockTime: null, text: 'Thanks for making time today.' },
    { speaker: 'Speaker 2', offsetSeconds: 12, clockTime: null, text: 'Of course. We need the samples by next Thursday.' },
    { speaker: 'Speaker 1', offsetSeconds: 3_725, clockTime: null, text: 'I will send the samples on Monday.' },
  ],
  speakers: ['Speaker 1', 'Speaker 2'], genericSpeakers: true, callDate: null, callStartTime: null, format: null, ...over,
});

describe('[P101] calls: what the rep is asked', () => {
  it('"Speaker 1 / Speaker 2": name each speaker, say who the client is and who you are, and when the call was', () => {
    expect(transcriptQuestions(call()).map((q) => q.kind)).toEqual(['speakers', 'client', 'rep', 'date']);
    expect(transcriptQuestions(call()).find((q) => q.kind === 'speakers')).toMatchObject({ labels: ['Speaker 1', 'Speaker 2'] });
  });
  it('named speakers and a date in the file: only who the client is and who you are', () => {
    const named = call({ turns: call().turns.map((t) => ({ ...t, speaker: t.speaker === 'Speaker 1' ? 'Sam Karimi' : 'Layla Haddad' })), speakers: ['Sam Karimi', 'Layla Haddad'], genericSpeakers: false, callDate: '2026-11-03' });
    expect(transcriptQuestions(named).map((q) => q.kind)).toEqual(['client', 'rep']);
  });
  it('a mix of names and "Unknown Speaker": only the unnamed ones are asked about', () => {
    const mixed = call({ turns: call().turns.map((t) => ({ ...t, speaker: t.speaker === 'Speaker 1' ? 'Sam Karimi' : 'Unknown Speaker' })), speakers: ['Sam Karimi', 'Unknown Speaker'], genericSpeakers: false, callDate: '2026-11-03' });
    expect(transcriptQuestions(mixed).find((q) => q.kind === 'speakers')).toMatchObject({ labels: ['Unknown Speaker'] });
  });
});

describe('[P101] calls: one stored message per turn, with the speaker and the time in the call', () => {
  const answers = { speakerNames: { 'Speaker 1': 'Sam Karimi', 'Speaker 2': 'Layla Haddad' }, clientSpeaker: 'Speaker 2', repSpeaker: 'Speaker 1', callDate: '2026-11-03', callStartTime: null };
  it('the time is the call\'s date plus the time in the transcript', () => {
    const r = transcriptMessages(call(), answers);
    expect(r.ok && r.messages).toEqual([
      { sentAt: '2026-11-03T00:00:05', sender: 'Sam Karimi', body: 'Thanks for making time today.', media: false, role: 'rep' },
      { sentAt: '2026-11-03T00:00:12', sender: 'Layla Haddad', body: 'Of course. We need the samples by next Thursday.', media: false, role: 'client' },
      { sentAt: '2026-11-03T01:02:05', sender: 'Sam Karimi', body: 'I will send the samples on Monday.', media: false, role: 'rep' },
    ]);
  });
  it('with a start time, the time is the clock time of the turn', () => {
    const r = transcriptMessages(call(), { ...answers, callStartTime: '10:00' });
    expect(r.ok && r.messages.map((m) => m.sentAt)).toEqual(['2026-11-03T10:00:05', '2026-11-03T10:00:12', '2026-11-03T11:02:05']);
  });
  it('a three-person call: the third speaker is neither the client nor the rep', () => {
    const three = call({ turns: [...call().turns, { speaker: 'Speaker 3', offsetSeconds: 3_800, clockTime: null, text: 'I can approve the budget next week.' }], speakers: ['Speaker 1', 'Speaker 2', 'Speaker 3'] });
    const r = transcriptMessages(three, { ...answers, speakerNames: { ...answers.speakerNames, 'Speaker 3': 'Omar Aziz' } });
    expect(r.ok && r.messages.map((m) => [m.sender, m.role])).toEqual([['Sam Karimi', 'rep'], ['Layla Haddad', 'client'], ['Sam Karimi', 'rep'], ['Omar Aziz', 'unknown']]);
  });
  it('NEGATIVE: no call date in the file and none given: refused, the date is never guessed', () => {
    expect(transcriptMessages(call(), { ...answers, callDate: null })).toEqual({ ok: false, reason: 'date_needed' });
    expect(transcriptMessages(call(), { ...answers, callDate: 'last week' })).toEqual({ ok: false, reason: 'date_needed' });
  });
  it('NEGATIVE: a "Speaker 1" left unnamed is refused; so is a client or a rep who is not a speaker, or the same speaker as both', () => {
    expect(transcriptMessages(call(), { ...answers, speakerNames: { 'Speaker 1': 'Sam Karimi' } })).toMatchObject({ ok: false, reason: 'speakers_needed' });
    expect(transcriptMessages(call(), { ...answers, speakerNames: { 'Speaker 1': 'Sam Karimi', 'Speaker 2': '  ' } })).toMatchObject({ ok: false, reason: 'speakers_needed' });
    expect(transcriptMessages(call(), { ...answers, clientSpeaker: 'Speaker 9' })).toMatchObject({ ok: false, reason: 'client_needed' });
    expect(transcriptMessages(call(), { ...answers, repSpeaker: 'Speaker 2' })).toMatchObject({ ok: false, reason: 'rep_needed' });
  });
  it('NEGATIVE: the rep may name a speaker "Speaker 1" only by typing a real name: a placeholder is not a name', () => {
    expect(transcriptMessages(call(), { ...answers, speakerNames: { 'Speaker 1': 'Speaker 1', 'Speaker 2': 'Layla Haddad' } })).toMatchObject({ ok: false, reason: 'speakers_needed' });
  });
  it('the date in the file is used when the rep gives none', () => {
    const r = transcriptMessages(call({ callDate: '2026-11-05', callStartTime: '14:30' }), { ...answers, callDate: null });
    expect(r.ok && r.messages[0]!.sentAt).toBe('2026-11-05T14:30:05');
  });
});

describe('[P101] "going quiet" uses the real dates', () => {
  it('the last dated message of a thread, as a time', () => {
    const r = emailMessages(thread, { clientKey: personKey(LAYLA), repKey: personKey(SAM), dates: { 2: '2026-11-04T08:30' } });
    expect(r.ok && lastDateMs(r.messages)).toBe(Date.parse('2026-11-04T08:30:00Z'));
  });
  it('NEGATIVE: no dated message gives null (the caller then leaves the client\'s date alone)', () => {
    expect(lastDateMs([{ sentAt: null, sender: 'x', body: 'y', media: false, role: 'unknown' }])).toBeNull();
  });
});
