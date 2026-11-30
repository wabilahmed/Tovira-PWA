import { describe, it, expect } from 'vitest';
import { restrictNote } from './restrict-note.js';
import { restrictionForNames, NO_RESTRICTION } from './restriction.js';
import type { NoteRecord } from '../../ports/note-repository.js';

/**
 * [P88-2 · owner, 26 Nov] "Stop this class of leak for good." The note's own stored model output was kept whole under a
 * restriction: its summary, concerns and next steps, and its copies of the promises, key dates, requirements, meeting
 * and pointers, each quoting the restricted person's message word for word. The rule is the one P87 set for pointers:
 * what was READ FROM their words is withheld, even when it does not name them; what someone else said stays.
 *  - a note holding their messages loses the free text read from the whole chat (summary, concerns, next steps):
 *    it cannot be told apart from their part;
 *  - each structured copy whose quote is one of their messages (or names them, or has no quote) is withheld; a copy
 *    quoting someone else stays;
 *  - a note with none of their messages keeps everything (the "mention" rule, pinned in restriction.test.ts);
 *  - a "Move it?" card naming them is withheld.
 * Store (restriction-registry.ts): notes (extracted, move_suggestion).
 */
const r = restrictionForNames(['Khalid']);
const K = 'here, looking for a 4BR villa in Mirdif';
const O = 'we can do the viewing on Friday';
const note = (over: Partial<NoteRecord>): NoteRecord => ({
  id: 'n1', userId: 'u', clientId: 'c', source: 'whatsapp_export', rawText: 'x', audioKey: null, status: 'extracted', createdAt: 0,
  ...over,
} as NoteRecord);
const chat = [
  { sentAt: '2026-01-01T10:00', sender: 'Khalid', body: K, media: false, role: 'client' as const },
  { sentAt: '2026-01-01T10:05', sender: 'Omar', body: O, media: false, role: 'client' as const },
];
const extracted = {
  summary: 'Wants a villa; viewing Friday.', concerns: ['price is too high'], next_steps: ['send the floor plan'],
  promises: [{ text: 'Send the villa list', owner: 'rep', source_span: K }, { text: 'Viewing Friday', owner: 'client', source_span: O }],
  key_dates: [{ description: 'Viewing', date: '2026-01-09', source_span: O }, { description: 'Lease ends', date: '2026-12-01', source_span: K }],
  requirements: [{ text: '4BR villa', requirement_raw: K }, { text: 'Friday viewing', requirement_raw: O }],
  personal_facts: [{ subject: 'Omar', fact: 'likes golf', source_span: K }],
  pointers: [{ section: 'relationship', text: 'Pushes on price', receipts: [{ source_span: K }] }, { section: 'close', text: 'Fridays work', receipts: [{ source_span: O }] }],
  meeting: { datetime: null, datetime_raw: 'Friday', title: 'Viewing', source_span: K },
  people: [{ name: 'Khalid' }, { name: 'Omar' }],
};
type Ex = typeof extracted;

describe('[P88-2] restrictNote withholds what was read from their words, named or not', () => {
  it('a chat holding their messages: free text read from it is withheld, copies quoting them are dropped, others stay', () => {
    const v = restrictNote(note({ messages: chat, extracted }), r).extracted as Ex;
    expect(v.summary).toBe('');
    expect(v.concerns).toEqual([]);
    expect(v.next_steps).toEqual([]);
    expect(v.promises.map((p) => p.text)).toEqual(['Viewing Friday']);
    expect(v.key_dates.map((d) => d.description)).toEqual(['Viewing']);
    expect(v.requirements.map((q) => q.text)).toEqual(['Friday viewing']);
    expect(v.personal_facts).toEqual([]); // about Omar, but read from Khalid's message
    expect(v.pointers.map((p) => p.text)).toEqual(['Fridays work']);
    expect(v.meeting).toBeNull();
    expect(v.people.map((p) => p.name)).toEqual(['Omar']);
    expect(JSON.stringify(v)).not.toContain(K);
  });

  it('NEGATIVE: a copy with no quote, or whose text names them, is withheld too (cannot be shown not to be theirs)', () => {
    const v = restrictNote(note({ messages: chat, extracted: { ...extracted, promises: [{ text: 'Call back', owner: 'rep', source_span: null }, { text: 'Ask Khalid', owner: 'rep', source_span: O }] } }), r).extracted as Ex;
    expect(v.promises).toEqual([]);
  });

  it('an unparsed paste: their "Name: text" lines are their messages, the same rule applies', () => {
    const v = restrictNote(note({ source: 'paste', messages: null, rawText: `Khalid: ${K}\nOmar: ${O}`, extracted: { ...extracted, people: [{ name: 'Omar' }] } }), r); // a paste whose people list names them is withheld whole (restriction.test.ts)
    expect(v.rawText).toBe(`Omar: ${O}`);
    const e = v.extracted as Ex;
    expect(e.summary).toBe('');
    expect(e.promises.map((p) => p.text)).toEqual(['Viewing Friday']);
  });

  it('a note with none of their messages keeps its model output whole (the mention rule)', () => {
    const omarOnly = { ...extracted, people: [{ name: 'Omar' }] };
    const v = restrictNote(note({ messages: [chat[1]!], extracted: omarOnly }), r).extracted as Ex;
    expect(v.summary).toBe(extracted.summary);
    expect(v.promises).toHaveLength(2);
    expect(v.meeting).not.toBeNull();
  });

  it('NEGATIVE: a "Move it?" card naming them is withheld; one naming others stays', () => {
    const mk = (mentioned: string[]) => ({ toClientId: null, toClientName: null, mentioned, reason: `This note mentions ${mentioned.join(' and ')}, who are on another record. Move it?`, createdAt: 0 });
    expect(restrictNote(note({ messages: [chat[1]!], moveSuggestion: mk(['Khalid']) }), r).moveSuggestion).toBeNull();
    expect(restrictNote(note({ messages: [chat[1]!], moveSuggestion: mk(['Omar']) }), r).moveSuggestion).toEqual(mk(['Omar']));
  });

  it('nothing changes with no restriction', () => {
    const n = note({ messages: chat, extracted });
    expect(restrictNote(n, NO_RESTRICTION)).toBe(n);
  });
});
