import { describe, it, expect } from 'vitest';
import { parseEmailText, looksLikeEmail } from './email-parse.js';
import { emailParticipants, emailQuestions } from './source-import.js';
import type { ParsedEmail, ParsedEmailThread } from './types.js';

/**
 * [P104 · owner, 23 Dec] A conversation printed to PDF from Gmail or from Outlook.
 *
 * Every person, company and address here is invented. The texts below are written as the PDF text layer would come
 * out (sender and date on one line, or on two lines in either order; page headers and footers in the middle of a
 * body). They were built from knowledge of the two print layouts, NOT from a real printed file.
 */
const LAYLA = 'layla@haddad-interiors.example';
const SAM = 'sam@northwind.example';
const OMAR_A = 'omar.aziz@haddad-interiors.example';
const OMAR_N = 'omar.nasser@northwind.example';

const GMAIL_URL = 'https://mail.google.com/mail/u/0/?ik=4f0c2d9a1b&view=pt&search=all&permthid=thread-f:1785&simpl=msg-f:1785';
const OUTLOOK_URL = 'https://outlook.office.com/mail/inbox/id/AAQkADk3ZmE0LTQ5';

function okThread(res: ReturnType<typeof parseEmailText>): ParsedEmailThread {
  if (!res.ok) throw new Error(`expected ok, got: ${res.reason}`);
  return res.thread;
}
const allBodies = (emails: ParsedEmail[]): string => emails.map((e) => e.body).join('\n@@\n');
const flat = (s: string): string => s.replace(/\s+/g, ' ').trim();
const countOf = (haystack: string, needle: string): number => haystack.split(needle).length - 1;

// ───────────────────────────────────────────── Gmail print view ─────────────────────────────────────────────

/** How the sender and the date of one message come out of the PDF. */
type Row = 'joined' | 'date-first' | 'two-lines' | 'two-lines-date-first';
function headerRow(person: string, date: string, row: Row): string[] {
  if (row === 'joined') return [`${person} ${date}`];
  if (row === 'date-first') return [`${date} ${person}`];
  if (row === 'two-lines') return [person, date];
  return [date, person];
}

function gmailPrint(row: Row, dates: [string, string, string] = ['Mon, Dec 14, 2026 at 9:41 AM', 'Mon, Dec 14, 2026 at 11:05 AM', 'Tue, Dec 15, 2026 at 8:02 AM']): string {
  return [
    `Gmail Sam Karimi <${SAM}>`,
    'Oak panels for the lobby',
    '3 messages',
    ...headerRow(`Layla Haddad <${LAYLA}>`, dates[0], row),
    `To: Sam Karimi <${SAM}>`,
    `Cc: Omar Aziz <${OMAR_A}>`,
    'Hi Sam,',
    '',
    'Can you deliver forty oak panels before the end of the month?',
    '',
    'Regards,',
    'Layla',
    ...headerRow(`Sam Karimi <${SAM}>`, dates[1], row),
    `To: Layla Haddad <${LAYLA}>`,
    `Cc: Omar Aziz <${OMAR_A}>,`,
    `Omar Nasser <${OMAR_N}>`,
    'Yes. I will send the revised quote on Thursday. The first twenty panels can leave our',
    `${GMAIL_URL} 1/2`,
    '',
    '12/16/26, 8:15 AM Gmail - Oak panels for the lobby',
    'warehouse next week.',
    '[Quoted text hidden]',
    '2 attachments',
    'revised-quote.pdf',
    '120K',
    'panel-sizes.xlsx 18K',
    ...headerRow(`Layla Haddad <${LAYLA}>`, dates[2], row),
    `To: Sam Karimi <${SAM}>`,
    'Thursday works. Please copy Omar on the quote.',
    '',
    `On Mon, Dec 14, 2026 at 11:05 AM Sam Karimi <${SAM}> wrote:`,
    '> Yes. I will send the revised quote on Thursday. The first twenty panels can leave our warehouse next week.',
    `${GMAIL_URL} 2/2`,
  ].join('\n');
}

describe('Gmail printed to PDF', () => {
  const ROWS: Row[] = ['joined', 'date-first', 'two-lines', 'two-lines-date-first'];

  it.each(ROWS)('splits the three messages with their own sender, date, To and Cc (%s)', (row) => {
    const t = okThread(parseEmailText(gmailPrint(row)));
    expect(t.emails).toHaveLength(3);
    expect(t.emails[0]).toMatchObject({
      from: { name: 'Layla Haddad', email: LAYLA },
      to: [{ name: 'Sam Karimi', email: SAM }],
      cc: [{ name: 'Omar Aziz', email: OMAR_A }],
      sentAt: '2026-12-14T09:41',
      subject: 'Oak panels for the lobby',
      body: 'Hi Sam,\n\nCan you deliver forty oak panels before the end of the month?',
      forwarded: false,
    });
    expect(t.emails[1]).toMatchObject({ from: { name: 'Sam Karimi', email: SAM }, to: [{ name: 'Layla Haddad', email: LAYLA }], sentAt: '2026-12-14T11:05' });
    expect(flat(t.emails[1]!.body)).toBe('Yes. I will send the revised quote on Thursday. The first twenty panels can leave our warehouse next week.');
    expect(t.emails[2]).toMatchObject({ from: { name: 'Layla Haddad', email: LAYLA }, sentAt: '2026-12-15T08:02', body: 'Thursday works. Please copy Omar on the quote.' });
  });

  it('reads a recipient list that wraps onto a second line, and keeps two people with the same first name apart', () => {
    const t = okThread(parseEmailText(gmailPrint('joined')));
    expect(t.emails[1]!.cc).toEqual([
      { name: 'Omar Aziz', email: OMAR_A },
      { name: 'Omar Nasser', email: OMAR_N },
    ]);
  });

  it('people only copied in stay copied in: never a sender, never written to', () => {
    const t = okThread(parseEmailText(gmailPrint('two-lines')));
    const people = emailParticipants(t, SAM);
    expect(people.filter((p) => p.copiedOnly).map((p) => p.email)).toEqual([OMAR_A, OMAR_N]);
    expect(people.filter((p) => p.wrote > 0).map((p) => p.email)).toEqual([LAYLA, SAM]);
    expect(people.find((p) => p.email === SAM)?.isYou).toBe(true);
  });

  it.each(ROWS)('NEGATIVE: the print furniture is neither read nor counted (%s)', (row) => {
    const t = okThread(parseEmailText(gmailPrint(row)));
    const bodies = allBodies(t.emails);
    expect(bodies).not.toMatch(/mail\.google\.com|view=pt|Gmail|Quoted text hidden|\b[12]\/2\b|12\/16\/26|8:15|3 messages|^To:|^Cc:/m);
    // the quoted reply is read once
    expect(countOf(flat(bodies), 'I will send the revised quote on Thursday')).toBe(1);
    expect(bodies).not.toMatch(/wrote:|^>/m);
    // the sign-off is cut, as in a pasted thread
    expect(bodies).not.toMatch(/Regards/);
  });

  it('lists attachments by name and never reads them into a body', () => {
    const t = okThread(parseEmailText(gmailPrint('joined')));
    expect(t.attachments).toEqual(['revised-quote.pdf', 'panel-sizes.xlsx']);
    expect(allBodies(t.emails)).not.toMatch(/revised-quote|panel-sizes|120K|18K|attachments/);
  });

  it('reads the date forms Gmail prints in other settings', () => {
    const d = (a: string): string | null => okThread(parseEmailText(gmailPrint('joined', [a, 'Mon, Dec 14, 2026 at 11:05 AM', 'Tue, Dec 15, 2026 at 8:02 AM']))).emails[0]!.sentAt;
    expect(d('14 Dec 2026 at 09:41')).toBe('2026-12-14T09:41');
    expect(d('Dec 14, 2026, 9:41 AM')).toBe('2026-12-14T09:41');
    expect(d('Mon, 14 Dec 2026, 08:41')).toBe('2026-12-14T08:41');
  });

  it.each(ROWS)('NEGATIVE: a date that does not read cleanly is left for the rep, and the messages are still split (%s)', (row) => {
    for (const bad of ['03/04/2026, 09:41', 'Dec 14 at 9:41 AM', '12/14/26, 9:41 AM', 'lun 14 dic 2026, 09:41', '31 Feb 2026 at 09:41']) {
      const t = okThread(parseEmailText(gmailPrint(row, [bad, 'Mon, Dec 14, 2026 at 11:05 AM', 'Tue, Dec 15, 2026 at 8:02 AM'])));
      expect(t.emails).toHaveLength(3);
      const undated = t.emails.filter((e) => e.sentAt === null);
      expect(undated).toHaveLength(1);
      expect(undated[0]).toMatchObject({ from: { name: 'Layla Haddad', email: LAYLA }, body: 'Hi Sam,\n\nCan you deliver forty oak panels before the end of the month?' });
      expect(emailQuestions(t, SAM).filter((q) => q.kind === 'date')).toHaveLength(1);
      // nothing of today is written in
      expect(JSON.stringify(t)).not.toContain(new Date().toISOString().slice(0, 10));
    }
  });

  it('a forwarded email inside a printed message keeps its original sender and date', () => {
    const text = [
      `Gmail Sam Karimi <${SAM}>`,
      'Fwd: Tile samples',
      '1 message',
      `Omar Nasser <${OMAR_N}> Wed, Dec 16, 2026 at 10:00 AM`,
      `To: Sam Karimi <${SAM}>`,
      'One for you.',
      '',
      '---------- Forwarded message ---------',
      `From: Layla Haddad <${LAYLA}>`,
      'Date: Mon, Dec 7, 2026 at 4:10 PM',
      'Subject: Tile samples',
      `To: Omar Nasser <${OMAR_N}>`,
      '',
      'Please send two tile samples to the site office.',
      `${GMAIL_URL} 1/1`,
    ].join('\n');
    const t = okThread(parseEmailText(text));
    expect(t.emails).toHaveLength(2);
    expect(t.emails[0]).toMatchObject({ from: { name: 'Layla Haddad', email: LAYLA }, sentAt: '2026-12-07T16:10', forwarded: true, body: 'Please send two tile samples to the site office.' });
    expect(t.emails[1]).toMatchObject({ from: { email: OMAR_N }, sentAt: '2026-12-16T10:00', forwarded: false, body: 'One for you.' });
  });

  it('NEGATIVE: a sender line with no address is not taken as a sender', () => {
    const text = ['Layla Haddad Mon, Dec 14, 2026 at 9:41 AM', `To: Sam Karimi <${SAM}>`, 'Can you deliver forty oak panels?'].join('\n');
    const t = okThread(parseEmailText(text));
    expect(t.emails).toHaveLength(1);
    expect(t.emails[0]!.from).toEqual({ name: null, email: null });
    expect(t.emails[0]!.sentAt).toBeNull();
  });

  it('NEGATIVE: a name, an address and a time in a body, with no To line under them, do not start a new email', () => {
    const text = [
      `From: Sam Karimi <${SAM}>`,
      'Date: Mon, Dec 14, 2026 at 11:05 AM',
      'Subject: Who to call',
      '',
      'The site contact is:',
      `Layla Haddad <${LAYLA}>`,
      'Mon, Dec 14, 2026 at 9:41 AM is when she called.',
      'Please ring her back.',
    ].join('\n');
    const t = okThread(parseEmailText(text));
    expect(t.emails).toHaveLength(1);
    expect(t.emails[0]!.from.email).toBe(SAM);
    expect(t.emails[0]!.body).toContain(`Layla Haddad <${LAYLA}>`);
  });

  it('NEGATIVE: with no print furniture in the text, a line like "1/3" or "Gmail - ..." a person wrote is kept', () => {
    const text = [`From: Layla Haddad <${LAYLA}>`, 'Date: Mon, Dec 14, 2026 at 9:41 AM', 'Subject: Split', '', 'Our share is', '1/3', 'Gmail - it was slow today, sorry for the delay.'].join('\n');
    const body = okThread(parseEmailText(text)).emails[0]!.body;
    expect(body).toContain('1/3');
    expect(body).toContain('Gmail - it was slow today');
  });

  it('NEGATIVE: a file name on the last line with no size beside it is the sender\'s own words', () => {
    const text = [`Layla Haddad <${LAYLA}> Mon, Dec 14, 2026 at 9:41 AM`, `To: Sam Karimi <${SAM}>`, 'The file you need is called', 'floorplan.pdf'].join('\n');
    const t = okThread(parseEmailText(text));
    expect(t.attachments).toEqual([]);
    expect(t.emails[0]!.body).toContain('floorplan.pdf');
  });

  it('NEGATIVE: more than a title above the first message is kept as text from nobody, not thrown away', () => {
    const text = [
      'Notes from the site walk with the fitter.',
      'The lobby ceiling is lower than drawn.',
      'The client wants a second quote.',
      `Layla Haddad <${LAYLA}> Mon, Dec 14, 2026 at 9:41 AM`,
      `To: Sam Karimi <${SAM}>`,
      'Can you deliver forty oak panels?',
    ].join('\n');
    const t = okThread(parseEmailText(text));
    expect(t.emails).toHaveLength(2);
    const nobody = t.emails.find((e) => e.from.email === null)!;
    expect(nobody.from).toEqual({ name: null, email: null });
    expect(nobody.sentAt).toBeNull();
    expect(nobody.body).toContain('The lobby ceiling is lower than drawn.');
  });
});

// ───────────────────────────────────────────── Outlook on the web ─────────────────────────────────────────────

function outlookWeb(row: 'two-lines' | 'joined', firstDate = 'Tue 12/15/2026 9:41 AM'): string {
  return [
    'Re: Site visit and tile samples',
    ...headerRow(`Layla Haddad <${LAYLA}>`, firstDate, row),
    `To: Sam Karimi <${SAM}>`,
    `Cc: Omar Aziz <${OMAR_A}>; Omar Nasser <${OMAR_N}>`,
    'Hi Sam,',
    '',
    'Thursday at ten works for the site visit. Please bring the',
    `${OUTLOOK_URL} 1/2`,
    '12/16/26, 8:15 AM Mail - Sam Karimi - Outlook',
    'tile samples with you.',
    '',
    'Kind regards,',
    'Layla Haddad',
    '________________________________',
    `From: Sam Karimi <${SAM}>`,
    'Sent: Monday, December 14, 2026 4:20 PM',
    `To: Layla Haddad <${LAYLA}>`,
    'Subject: Site visit and tile samples',
    '',
    'Are you free on Thursday for the site visit?',
    `${OUTLOOK_URL} 2/2`,
  ].join('\n');
}

describe('Outlook on the web printed to PDF', () => {
  it.each(['two-lines', 'joined'] as const)('reads the newest message from its sender and date lines, and the earlier one from its From/Sent block (%s)', (row) => {
    const t = okThread(parseEmailText(outlookWeb(row)));
    expect(t.emails).toHaveLength(2);
    expect(t.emails[0]).toMatchObject({
      from: { name: 'Sam Karimi', email: SAM },
      to: [{ name: 'Layla Haddad', email: LAYLA }],
      sentAt: '2026-12-14T16:20',
      subject: 'Site visit and tile samples',
      body: 'Are you free on Thursday for the site visit?',
    });
    expect(t.emails[1]).toMatchObject({
      from: { name: 'Layla Haddad', email: LAYLA },
      to: [{ name: 'Sam Karimi', email: SAM }],
      cc: [
        { name: 'Omar Aziz', email: OMAR_A },
        { name: 'Omar Nasser', email: OMAR_N },
      ],
      sentAt: '2026-12-15T09:41',
      subject: 'Re: Site visit and tile samples',
    });
    expect(flat(t.emails[1]!.body)).toBe('Hi Sam, Thursday at ten works for the site visit. Please bring the tile samples with you.');
    expect(allBodies(t.emails)).not.toMatch(/outlook\.office\.com|Mail - |- Outlook|\b[12]\/2\b|12\/16\/26|_{5,}|^From:|^Sent:|Kind regards/m);
  });

  it('reads an all-number date only when it can be read one way', () => {
    const d = (a: string): string | null => okThread(parseEmailText(outlookWeb('two-lines', a))).emails[1]!.sentAt;
    expect(d('Tue 12/15/2026 9:41 AM')).toBe('2026-12-15T09:41'); // there is no month 15
    expect(d('Tue 15/12/2026 21:41')).toBe('2026-12-15T21:41');
    expect(d('15.12.2026 09:41')).toBe('2026-12-15T09:41');
    expect(d('Tuesday, December 15, 2026 9:41 AM')).toBe('2026-12-15T09:41');
  });

  it('NEGATIVE: an all-number date that can be read two ways, or that its own weekday contradicts, is left for the rep', () => {
    for (const bad of ['03/04/2026 9:41 AM', 'Tue 03/04/2026 9:41 AM', 'Fri 12/15/2026 9:41 AM', '12/15/26 9:41 AM', '15/13/2026 9:41', '12/15/2026 29:41']) {
      const t = okThread(parseEmailText(outlookWeb('two-lines', bad)));
      expect(t.emails).toHaveLength(2);
      const layla = t.emails.find((e) => e.from.email === LAYLA)!;
      expect(layla.sentAt).toBeNull();
      expect(emailQuestions(t, SAM)).toContainEqual({ kind: 'date', emailIndex: t.emails.indexOf(layla) });
    }
  });

  it('NEGATIVE: an all-number date in a pasted "Sent:" line is still never read (unchanged)', () => {
    const text = [`From: Layla Haddad <${LAYLA}>`, 'Sent: 12/15/2026 9:41 AM', 'Subject: Tiles', '', 'Please quote for the tiles.'].join('\n');
    expect(okThread(parseEmailText(text)).emails[0]!.sentAt).toBeNull();
  });
});

// ───────────────────────────────────────────── classic Outlook ─────────────────────────────────────────────

const CLASSIC_HEAD = [
  `From: Layla Haddad <${LAYLA}>`,
  'Sent: Tuesday, December 15, 2026 9:41 AM',
  `To: Sam Karimi <${SAM}>`,
  `Cc: Omar Aziz <${OMAR_A}>; Omar Nasser <${OMAR_N}>`,
  'Subject: RE: Tile samples',
  'Attachments: tile-sizes.pdf',
  'Importance: High',
];
const CLASSIC_REST = [
  '',
  'Hi Sam,',
  '',
  'Two samples of the grey tile will do. Please send them to the',
  'Page 1 of 2',
  '',
  'site office.',
  '',
  `From: Sam Karimi <${SAM}>`,
  'Sent: 14 December 2026 16:20',
  `To: Layla Haddad <${LAYLA}>`,
  'Subject: Tile samples',
  '',
  'How many tile samples do you need?',
  'Page 2 of 2',
];
const classic = (first: string[]): string => [...first, ...CLASSIC_HEAD, ...CLASSIC_REST].join('\n');

describe('classic Outlook printed to PDF', () => {
  it.each([
    ['the name on its own line', ['Sam Karimi', '']],
    ['the name above a rule', ['Sam Karimi', '________________________________________', '']],
    ['the address instead of the name', [SAM, '']],
  ])('the mailbox owner printed on the first line is not an email: %s', (_label, first) => {
    const t = okThread(parseEmailText(classic(first)));
    expect(t.emails).toHaveLength(2);
    expect(t.emails[0]).toMatchObject({ from: { name: 'Sam Karimi', email: SAM }, sentAt: '2026-12-14T16:20', subject: 'Tile samples', body: 'How many tile samples do you need?' });
    expect(t.emails[1]).toMatchObject({
      from: { name: 'Layla Haddad', email: LAYLA },
      to: [{ name: 'Sam Karimi', email: SAM }],
      cc: [
        { name: 'Omar Aziz', email: OMAR_A },
        { name: 'Omar Nasser', email: OMAR_N },
      ],
      sentAt: '2026-12-15T09:41',
      subject: 'RE: Tile samples',
    });
    expect(flat(t.emails[1]!.body)).toBe('Hi Sam, Two samples of the grey tile will do. Please send them to the site office.');
    expect(t.attachments).toEqual(['tile-sizes.pdf']);
    expect(allBodies(t.emails)).not.toMatch(/Page \d of \d|Importance|tile-sizes|^Sam Karimi$/m);
    expect(emailQuestions(t, SAM).filter((q) => q.kind === 'date')).toEqual([]);
  });

  it('reads a header whose labels and values came out on separate lines', () => {
    const split = CLASSIC_HEAD.flatMap((line) => {
      const at = line.indexOf(': ');
      return [line.slice(0, at + 1), line.slice(at + 2)];
    });
    const t = okThread(parseEmailText(['Sam Karimi', '', ...split, ...CLASSIC_REST].join('\n')));
    expect(t.emails).toHaveLength(2);
    expect(t.emails[1]).toMatchObject({ from: { name: 'Layla Haddad', email: LAYLA }, to: [{ name: 'Sam Karimi', email: SAM }], sentAt: '2026-12-15T09:41', subject: 'RE: Tile samples' });
    expect(allBodies(t.emails)).not.toMatch(/Layla Haddad <|December/);
  });

  it('NEGATIVE: a first line that is nobody in the thread is not thrown away and is given to nobody', () => {
    for (const note of ['FYI', 'Samir Karim']) {
      const t = okThread(parseEmailText(classic([note, ''])));
      expect(t.emails).toHaveLength(3);
      const own = t.emails.find((e) => e.body === note)!;
      expect(own.from).toEqual({ name: null, email: null });
      expect(own.sentAt).toBeNull();
    }
  });

  it('NEGATIVE: a lone label with body text under it is not joined into a header', () => {
    const text = [`From: Layla Haddad <${LAYLA}>`, 'Sent: Tuesday, December 15, 2026 9:41 AM', 'Subject:', '', 'Two samples will do.'].join('\n');
    const t = okThread(parseEmailText(text));
    expect(t.emails[0]).toMatchObject({ subject: null, body: 'Two samples will do.' });
  });
});

describe('looksLikeEmail: printed layouts', () => {
  it('is true for the Gmail and Outlook print layouts', () => {
    for (const row of ['joined', 'date-first', 'two-lines', 'two-lines-date-first'] as const) expect(looksLikeEmail(gmailPrint(row))).toBe(true);
    expect(looksLikeEmail([`Gmail Sam Karimi <${SAM}>`, 'Tiles', '1 message', `Layla Haddad <${LAYLA}> 14 Dec 2026 at 09:41`, `To: Sam Karimi <${SAM}>`, 'Please quote for the tiles.'].join('\n'))).toBe(true);
    expect(looksLikeEmail(outlookWeb('two-lines'))).toBe(true);
    expect(looksLikeEmail(classic(['Sam Karimi', '']))).toBe(true);
  });

  it('NEGATIVE: is false for a note that names a person, an address and a time', () => {
    expect(looksLikeEmail(`Layla Haddad <${LAYLA}> called on Mon, Dec 14, 2026 at 9:41 AM\nShe wants forty oak panels.`)).toBe(false);
    expect(looksLikeEmail(`Layla Haddad <${LAYLA}>\nMon, Dec 14, 2026 at 9:41 AM\nShe wants forty oak panels.`)).toBe(false);
  });
});
