import { describe, it, expect } from 'vitest';
import { addCopiedIn, checkTranscriptClarity } from './post-extract.js';
import type { Extraction } from '../extraction/types.js';
import type { ImportedMessage } from '../../ports/note-repository.js';

/**
 * [P101 · owner, Prompt 96, 22 Dec] Two write-time checks that never ask the model to police itself.
 *  - Emails: a person who was only copied in is recorded as a person (never as the client).
 *  - Calls: transcripts contain mishearings. A date that does not read clearly (a weekday that contradicts the day,
 *    a day that does not exist, a passage the transcriber marked as unclear) is not stored as a date: the words are
 *    kept and the rep is asked ("check this"). Words are never added or changed.
 */
const base = (): Extraction => ({ summary: '', promises: [], people: [], personal_facts: [], key_dates: [], concerns: [], next_steps: [], requirements: [], meeting: null } as unknown as Extraction);
const msg = (over: Partial<ImportedMessage> = {}): ImportedMessage => ({ sentAt: '2026-11-03T09:14', sender: 'Layla Haddad', body: 'Can you send the quote?', media: false, role: 'client', ...over });

describe('[P101] people who are only copied in', () => {
  it('are added as people, once, with no role invented', () => {
    const ex = base();
    const added = addCopiedIn(ex, [msg({ copiedIn: ['Karim Haddad'] }), msg({ copiedIn: ['Karim Haddad', 'Omar Aziz'] })]);
    expect(added).toBe(2);
    expect(ex.people).toEqual([
      { name: 'Karim Haddad', role: null, reports_to: null, decision_role: 'unknown', notes: 'Copied in on the emails.', source_span: null, source_message_at: '2026-11-03T09:14' },
      { name: 'Omar Aziz', role: null, reports_to: null, decision_role: 'unknown', notes: 'Copied in on the emails.', source_span: null, source_message_at: '2026-11-03T09:14' },
    ]);
  });
  it('NEGATIVE: a person the reading already found is not added twice, and is not changed', () => {
    const ex = base();
    ex.people.push({ name: 'karim haddad', role: 'Finance lead', reports_to: null, decision_role: 'influencer', notes: null });
    expect(addCopiedIn(ex, [msg({ copiedIn: ['Karim Haddad'] })])).toBe(0);
    expect(ex.people).toHaveLength(1);
    expect(ex.people[0]!.role).toBe('Finance lead');
  });
  it('NEGATIVE: someone copied in with only an address and no name is not turned into a person', () => {
    const ex = base();
    expect(addCopiedIn(ex, [msg({ copiedIn: ['', '   '] })])).toBe(0);
    expect(ex.people).toEqual([]);
  });
  it('NEGATIVE: a sender is never added as "copied in"', () => {
    const ex = base();
    expect(addCopiedIn(ex, [msg({ copiedIn: ['Layla Haddad'] })])).toBe(0);
  });
});

const promise = (over: Record<string, unknown> = {}) => ({ text: 'Send the samples', owner: 'rep' as const, due_date: '2026-11-12', due_raw: 'Thursday the 12th', confidence: 'high' as const, source_span: 'I will send the samples on Thursday the 12th', source_message_at: '2026-11-03T10:00:05', resolved_due_date: '2026-11-12', resolution: 'explicit' as never, ...over });

describe('[P101] a call transcript: a date that does not read clearly is not stored as a date', () => {
  it('a weekday that agrees with the day is kept (12 November 2026 is a Thursday)', () => {
    const ex = base(); ex.promises.push(promise());
    expect(checkTranscriptClarity(ex)).toBe(0);
    expect(ex.promises[0]).toMatchObject({ resolved_due_date: '2026-11-12', confidence: 'high' });
  });
  it('a mishearing that changes the date: "Thursday the 15th" when the 15th is a Sunday: the date is cleared, the words kept, marked to check', () => {
    const ex = base(); ex.promises.push(promise({ due_raw: 'Thursday the 15th', due_date: '2026-11-15', resolved_due_date: '2026-11-15', source_span: 'I will send the samples on Thursday the 15th' }));
    expect(checkTranscriptClarity(ex)).toBe(1);
    expect(ex.promises[0]).toMatchObject({ due_raw: 'Thursday the 15th', due_date: null, resolved_due_date: null, confidence: 'low', text: 'Send the samples' });
  });
  it('a day that does not exist ("the fiftieth", "the 50th", "November 31st")', () => {
    for (const raw of ['the fiftieth', 'the 50th of November', 'November 31st']) {
      const ex = base(); ex.promises.push(promise({ due_raw: raw, resolved_due_date: '2026-11-15', due_date: '2026-11-15' }));
      expect(checkTranscriptClarity(ex), raw).toBe(1);
      expect(ex.promises[0]).toMatchObject({ due_raw: raw, resolved_due_date: null, due_date: null, confidence: 'low' });
    }
  });
  it('a passage the transcriber marked as unclear: the promise is kept as said, marked to check, with no date', () => {
    for (const span of ['I will send it on [inaudible] the 12th', 'send it by (unclear) Thursday', 'we agreed on Thursday [crosstalk]']) {
      const ex = base(); ex.promises.push(promise({ source_span: span }));
      expect(checkTranscriptClarity(ex), span).toBe(1);
      expect(ex.promises[0]).toMatchObject({ resolved_due_date: null, confidence: 'low', source_span: span });
    }
  });
  it('key dates are checked the same way', () => {
    const ex = base();
    ex.key_dates.push({ description: 'Site visit', date: '2026-11-15', date_raw: 'Thursday the 15th', type: 'meeting', source_span: 'the site visit is Thursday the 15th', source_message_at: '2026-11-03T10:00:05', resolved_date: '2026-11-15' } as never);
    expect(checkTranscriptClarity(ex)).toBe(1);
    expect(ex.key_dates[0]).toMatchObject({ date: null, resolved_date: null, date_raw: 'Thursday the 15th' });
  });
  it('NEGATIVE: a promise with no date and a clear quote is left exactly as it is', () => {
    const ex = base(); ex.promises.push(promise({ due_raw: null, due_date: null, resolved_due_date: null, source_span: 'I will send the samples' }));
    const before = JSON.stringify(ex);
    expect(checkTranscriptClarity(ex)).toBe(0);
    expect(JSON.stringify(ex)).toBe(before);
  });
  it('NEGATIVE: nothing is ever added or reworded', () => {
    const ex = base(); ex.promises.push(promise({ due_raw: 'Thursday the 15th', resolved_due_date: '2026-11-15' }));
    checkTranscriptClarity(ex);
    expect(ex.promises).toHaveLength(1);
    expect(ex.promises[0]!.text).toBe('Send the samples');
    expect(ex.promises[0]!.source_span).toBe('I will send the samples on Thursday the 12th');
  });
});
