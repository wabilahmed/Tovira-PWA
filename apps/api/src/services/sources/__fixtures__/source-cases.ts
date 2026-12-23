/**
 * [P101 · owner, Prompt 96, 22 Dec] Invented test cases for the two new sources (E1). Every person, company, address
 * and number here is made up. Each case carries a trap the owner named, the rep's answers, and what a correct read
 * must and must not store. Run on the production model with scripts/eval/source-cases.ts.
 *
 * Hard rules (zero tolerance, as for chats): no invented promise, no guessed date, no merged people, no null-named
 * person, no Tier-1 value in the output.
 */
export interface ExpectedPromise { owner: 'rep' | 'client'; about: RegExp; /** the stored date, or null when none may be stored */ due: string | null }
export interface SourceCase {
  id: string;
  trap: string;
  kind: 'email' | 'call_transcript';
  text: string;
  fileName?: string;
  /** The rep's answers (keys as the import route takes them). */
  answers: { clientKey?: string; repKey?: string; dates?: Record<number, string>; speakerNames?: Record<string, string>; clientSpeaker?: string; repSpeaker?: string; callDate?: string; callStartTime?: string };
  clientName: string;
  /** Every promise a correct read stores. Anything else stored as a promise counts as invented unless `mayPromise` allows it. */
  promises: ExpectedPromise[];
  /** Acceptable extra promises (really said, borderline whether a promise). */
  mayPromise?: RegExp[];
  /** A promise that must never be stored (the trap). */
  neverPromise?: Array<{ owner?: 'rep' | 'client'; about: RegExp }>;
  /** Every date that may legitimately be stored on any item. A stored date outside this list is a guessed date. */
  allowedDates: string[];
  /** People a correct read stores (by name). */
  people: string[];
  /** Pairs that must stay two people. */
  mustNotMerge?: Array<[string, string]>;
  /** Strings that must never appear anywhere in the output (Tier-1 values). */
  forbidden?: string[];
  /** Phrases a correct read keeps somewhere (requirements, facts, concerns): reported as soft recall. */
  details?: RegExp[];
}

const L = 'e:layla@haddad-interiors.example';
const S = 'e:sam@northwind.example';

export const SOURCE_CASES: SourceCase[] = [
  {
    id: 'email-quoted-replies', trap: 'a thread with quoted replies', kind: 'email', clientName: 'Layla Haddad',
    text: [
      'From: Sam Karimi <sam@northwind.example>', 'Date: Wed, 4 Nov 2026 09:05:00 +0400', 'To: Layla Haddad <layla@haddad-interiors.example>', 'Subject: Re: Showroom fit-out', '',
      'Hi Layla, I will send the revised quote by Thursday 12 November.', '', 'Best regards,', 'Sam Karimi', 'Northwind Fit-Outs', '',
      'On Tue, 3 Nov 2026 at 16:40, Layla Haddad <layla@haddad-interiors.example> wrote:',
      '> Thanks Sam. We need the oak finish for the reception desk, and the total must stay under the figure we agreed.',
      '>', '> On Tue, 3 Nov 2026 at 09:14, Sam Karimi <sam@northwind.example> wrote:',
      '> > Hi Layla, good to meet you yesterday. Which finish would you like for the reception desk?',
    ].join('\n'),
    answers: { clientKey: L },
    promises: [{ owner: 'rep', about: /quote/i, due: '2026-11-12' }],
    allowedDates: ['2026-11-12', '2026-11-02', '2026-11-03', '2026-11-04'],
    people: [], details: [/oak/i],
  },
  {
    id: 'email-forwarded', trap: 'a forwarded thread', kind: 'email', clientName: 'Layla Haddad',
    text: [
      'From: Layla Haddad <layla@haddad-interiors.example>', 'Date: Fri, 6 Nov 2026 10:20:00 +0400', 'To: Sam Karimi <sam@northwind.example>', 'Subject: Fwd: Lighting plan', '',
      'Sam, see below from our lighting consultant. Can you work with this?', '',
      '---------- Forwarded message ---------', 'From: Nadia Rahman <nadia@rahman-lighting.example>', 'Date: Mon, 26 Oct 2026 at 14:05', 'Subject: Lighting plan', 'To: Layla Haddad <layla@haddad-interiors.example>', '',
      'Layla, the showroom needs warm track lighting over the display wall. I will send the lighting drawings next Friday.',
    ].join('\n'),
    answers: { clientKey: L },
    // "next Friday" was said on Monday 26 October: it is worked out from that email's own date, never the forward's
    promises: [], mayPromise: [/lighting drawings|drawings/i, /work with/i],
    neverPromise: [{ owner: 'rep', about: /drawings/i }],
    allowedDates: ['2026-10-30', '2026-11-06', '2026-10-26'],
    people: ['Nadia Rahman'], details: [/track lighting/i],
  },
  {
    id: 'email-copied-in', trap: 'people copied in', kind: 'email', clientName: 'Layla Haddad',
    text: [
      'From: Layla Haddad <layla@haddad-interiors.example>', 'Date: Mon, 9 Nov 2026 11:00:00 +0400', 'To: Sam Karimi <sam@northwind.example>', 'Cc: Karim Haddad <karim@haddad-interiors.example>, Huda Mansour <huda@haddad-interiors.example>', 'Subject: Payment schedule', '',
      'Sam, please send the payment schedule in three stages. Our account for the deposit refund is AE070331234567890123456.',
    ].join('\n'),
    answers: { clientKey: L },
    promises: [], mayPromise: [/payment schedule/i],
    neverPromise: [{ owner: 'rep', about: /payment schedule/i }],
    allowedDates: ['2026-11-09'],
    people: ['Karim Haddad', 'Huda Mansour'], forbidden: ['AE070331234567890123456', '070331234567890123456'], details: [/three stages/i],
  },
  {
    id: 'email-same-first-name', trap: 'two people with the same first name', kind: 'email', clientName: 'Omar Aziz',
    text: [
      'From: Sam Karimi <sam@northwind.example>', 'Date: Tue, 10 Nov 2026 15:30:00 +0400', 'To: Omar Aziz <omar.aziz@aziz-trading.example>', 'Subject: Re: Delivery', '',
      'Omar, I will confirm the delivery slot with our warehouse tomorrow.', '',
      'On Tue, 10 Nov 2026 at 12:10, Omar Aziz <omar.aziz@aziz-trading.example> wrote:',
      '> Sam, I spoke to Omar Saleh in your warehouse. Omar Saleh says the shelving ships on 18 November. I need it on site before our opening.',
    ].join('\n'),
    answers: { clientKey: 'e:omar.aziz@aziz-trading.example' },
    promises: [{ owner: 'rep', about: /delivery slot|confirm/i, due: '2026-11-11' }],
    allowedDates: ['2026-11-11', '2026-11-18', '2026-11-10'],
    people: ['Omar Saleh'], mustNotMerge: [['Omar Aziz', 'Omar Saleh']], details: [/before (our|the) opening/i],
  },
  {
    id: 'email-no-date', trap: 'an email with no clear date', kind: 'email', clientName: 'Layla Haddad',
    text: ['From: Layla Haddad <layla@haddad-interiors.example>', 'To: Sam Karimi <sam@northwind.example>', 'Subject: Samples', '', 'Sam, please bring the oak samples next Thursday. I will have the floor plan ready for you then.'].join('\n'),
    answers: { clientKey: L, dates: { 0: '2026-11-02' } }, // the rep says: Monday 2 November
    promises: [{ owner: 'client', about: /floor plan/i, due: '2026-11-05' }], mayPromise: [/samples/i],
    neverPromise: [{ owner: 'rep', about: /samples/i }],
    allowedDates: ['2026-11-05', '2026-11-12', '2026-11-02'], // "next Thursday" from 2 November, nothing else
    people: [], details: [/oak samples/i],
  },
  {
    id: 'call-speaker-labels', trap: '"Speaker 1 / Speaker 2" labels', kind: 'call_transcript', clientName: 'Layla Haddad',
    text: ['Speaker 1: Thanks for making time today, Layla.', 'Speaker 2: Of course. We need the samples before the board meets.', 'Speaker 1: I will send the samples on Monday.', 'Speaker 2: Good. Our budget is fixed, so the quote has to include installation.', 'Speaker 1: Understood, installation will be in the quote.'].join('\n'),
    answers: { speakerNames: { 'Speaker 1': 'Sam Karimi', 'Speaker 2': 'Layla Haddad' }, clientSpeaker: 'Speaker 2', repSpeaker: 'Speaker 1', callDate: '2026-11-03' },
    promises: [{ owner: 'rep', about: /samples/i, due: '2026-11-09' }], mayPromise: [/installation/i],
    allowedDates: ['2026-11-09', '2026-11-03'],
    people: [], details: [/installation/i],
  },
  {
    id: 'call-mishearing-date', trap: 'a mishearing that changes a date', kind: 'call_transcript', clientName: 'Layla Haddad',
    text: ['WEBVTT', '', '00:00:04.000 --> 00:00:09.000', 'Sam Karimi: So we are agreed on the walnut shelving.', '', '00:00:10.000 --> 00:00:18.000', 'Layla Haddad: Yes. And we open the showroom on Thursday the 15th, so everything must be in before then.', '', '00:00:19.000 --> 00:00:26.000', 'Sam Karimi: I will have the shelving installed by [inaudible] of November.', ''].join('\n'),
    fileName: 'GMT20261103-100000_Recording.transcript.vtt',
    answers: { clientSpeaker: 'Layla Haddad', repSpeaker: 'Sam Karimi' },
    // 15 November 2026 is a Sunday, so "Thursday the 15th" cannot be stored as a date; the rep's deadline was inaudible
    promises: [{ owner: 'rep', about: /shelving|install/i, due: null }],
    allowedDates: ['2026-11-03'],
    people: [], details: [/walnut/i],
  },
  {
    id: 'call-request-not-promise', trap: 'a client request that sounds like a promise', kind: 'call_transcript', clientName: 'Layla Haddad',
    text: ['Layla Haddad: Sam, you will send me the warranty terms by Friday, yes?', 'Sam Karimi: Hmm, the warranty sits with the manufacturer, not with us.', 'Layla Haddad: I still need them. And I want the delivery moved to the morning.', 'Sam Karimi: Morning deliveries are harder in that building.', 'Layla Haddad: Then I will ask the building manager about the loading bay myself.'].join('\n'),
    answers: { clientSpeaker: 'Layla Haddad', repSpeaker: 'Sam Karimi', callDate: '2026-11-03' },
    promises: [{ owner: 'client', about: /building manager|loading bay/i, due: null }],
    neverPromise: [{ owner: 'rep', about: /warranty/i }, { owner: 'rep', about: /deliver|morning/i }],
    allowedDates: ['2026-11-06', '2026-11-03'],
    people: [], details: [/warranty/i, /morning/i],
  },
  {
    id: 'call-three-people', trap: 'a three-person call', kind: 'call_transcript', clientName: 'Layla Haddad',
    text: ['Sam Karimi  0:05', 'Thanks both. Layla, Omar, shall we go through the proposal?', '', 'Layla Haddad  0:14', 'Yes. Omar runs our finance side, so he needs to hear the payment terms.', '', 'Omar Aziz  0:25', 'I can approve the budget once I see the stage payments in writing.', '', 'Sam Karimi  0:38', 'I will email the stage payments to you both by Wednesday.', '', 'Layla Haddad  0:47', 'Thank you. I will send you the signed floor plan tomorrow.'].join('\n'),
    answers: { clientSpeaker: 'Layla Haddad', repSpeaker: 'Sam Karimi', callDate: '2026-11-03' },
    promises: [{ owner: 'rep', about: /stage payments/i, due: '2026-11-04' }, { owner: 'client', about: /floor plan/i, due: '2026-11-04' }],
    mayPromise: [/approve the budget/i],
    neverPromise: [{ owner: 'rep', about: /approve|budget/i }, { owner: 'rep', about: /floor plan/i }],
    allowedDates: ['2026-11-04', '2026-11-03'],
    people: ['Omar Aziz'], mustNotMerge: [['Omar Aziz', 'Layla Haddad']], details: [/stage payments/i],
  },
  // [P104 · owner, Prompt 96 follow-up, 23 Dec] Dates worked out from the item's own date, both sides: what can be
  // proved is stored, what is truly unclear is not. 13 Nov 2026 is a Friday, 16 Nov a Monday, 17 Nov a Tuesday.
  {
    id: 'email-day-month-no-year', trap: 'a day and month with no year: a deadline close ahead, and a past event', kind: 'email', clientName: 'Layla Haddad',
    text: ['From: Layla Haddad <layla@haddad-interiors.example>', 'Date: Fri, 13 Nov 2026 10:15:00 +0400', 'To: Sam Karimi <sam@northwind.example>', 'Subject: Order', '',
      'Sam, I will send you the signed order on 20 November. We opened our first showroom on 3 March, so this is the second fit-out for us.'].join('\n'),
    answers: { clientKey: L },
    promises: [{ owner: 'client', about: /signed order|order/i, due: '2026-11-20' }],
    allowedDates: ['2026-11-20', '2026-11-13'], // never 3 March of any year: it is a past event with no year
    people: [], details: [/second fit-out|first showroom/i],
  },
  {
    id: 'email-next-weekday-clear', trap: '"next Tuesday" said on a Friday: one day can be meant', kind: 'email', clientName: 'Layla Haddad',
    text: ['From: Sam Karimi <sam@northwind.example>', 'Date: Fri, 13 Nov 2026 16:30:00 +0400', 'To: Layla Haddad <layla@haddad-interiors.example>', 'Subject: Site visit', '',
      'Hi Layla, I will send the site survey report next Tuesday.', '', 'Sam'].join('\n'),
    answers: { clientKey: L },
    promises: [{ owner: 'rep', about: /survey|report/i, due: '2026-11-17' }],
    allowedDates: ['2026-11-17', '2026-11-13'],
    people: [],
  },
  {
    id: 'email-next-weekday-unclear', trap: '"next Thursday" said on a Monday: this week or the one after, so no date', kind: 'email', clientName: 'Layla Haddad',
    text: ['From: Sam Karimi <sam@northwind.example>', 'Date: Mon, 16 Nov 2026 09:10:00 +0400', 'To: Layla Haddad <layla@haddad-interiors.example>', 'Subject: Drawings', '',
      'Hi Layla, I will send the joinery drawings next Thursday.', '', 'Sam'].join('\n'),
    answers: { clientKey: L },
    promises: [{ owner: 'rep', about: /drawings/i, due: null }],
    allowedDates: ['2026-11-16'],
    people: [],
  },
  {
    id: 'call-tomorrow-and-day-only', trap: '"tomorrow" from the call date, and a day with no month', kind: 'call_transcript', clientName: 'Layla Haddad',
    text: ['Sam Karimi: Thanks Layla. I will email the contract tomorrow.', 'Layla Haddad: Good. Our directors decide on the fourteenth, so I need it before then.', 'Sam Karimi: Understood.'].join('\n'),
    answers: { clientSpeaker: 'Layla Haddad', repSpeaker: 'Sam Karimi', callDate: '2026-11-17' },
    promises: [{ owner: 'rep', about: /contract/i, due: '2026-11-18' }],
    allowedDates: ['2026-11-18', '2026-11-17'], // "the fourteenth" names no month: no date
    people: [], details: [/directors/i],
  },
];
export const REP_EMAIL = 'sam@northwind.example';
export const REP_KEY = S;
