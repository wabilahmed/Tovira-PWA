import { describe, it, expect } from 'vitest';
import { parseEmailText, parseEml, cleanEmailBody, looksLikeEmail } from './email-parse.js';
import type { ParsedEmail, ParsedEmailThread } from './types.js';

// Every person and company here is invented.
const LAYLA = 'layla@haddad-interiors.example';
const SAM = 'sam@northwind.example';
const OMAR_A = 'omar.aziz@haddad-interiors.example';
const OMAR_N = 'omar.nasser@northwind.example';

function okThread(res: ReturnType<typeof parseEmailText>): ParsedEmailThread {
  expect(res.ok).toBe(true);
  if (!res.ok) throw new Error(`expected ok, got: ${res.reason}`);
  return res.thread;
}

function countOf(haystack: string, needle: string): number {
  return haystack.split(needle).length - 1;
}

const allBodies = (emails: ParsedEmail[]): string => emails.map((e) => e.body).join('\n@@\n');

const eml = (lines: string[]): Uint8Array => Buffer.from(lines.join('\r\n'), 'utf8');
const b64 = (s: string): string => Buffer.from(s, 'utf8').toString('base64');

const GMAIL_THREAD = [
  `From: Sam Karimi <${SAM}>`,
  'Date: Wed, 4 Nov 2026 at 11:02',
  'Subject: Re: Oak panels',
  `To: Layla Haddad <${LAYLA}>`,
  '',
  'Hi Layla,',
  '',
  'Confirmed. We will deliver the oak panels on Thursday.',
  '',
  'Best regards,',
  'Sam Karimi',
  'Northwind Fittings',
  '+971 50 000 0000',
  '',
  `On Tue, 3 Nov 2026 at 09:14, Layla Haddad <${LAYLA}> wrote:`,
  '',
  '> Hi Sam,',
  '>',
  '> Can you deliver the oak panels this week? We need forty of them.',
  '>',
  `> On Mon, 2 Nov 2026 at 16:40, Sam Karimi <${SAM}>`,
  '> wrote:',
  '>',
  '> > Hello Layla, the quote for the oak panels is attached. Let me know.',
  '> >',
  '> > Sent from my iPhone',
  '',
].join('\n');

describe('parseEmailText: Gmail-style thread pasted as the last reply', () => {
  it('recovers the three emails, oldest first, each with its own sender and date', () => {
    const t = okThread(parseEmailText(GMAIL_THREAD));
    expect(t.emails).toHaveLength(3);
    const [first, second, third] = t.emails;
    expect(first).toMatchObject({ from: { name: 'Sam Karimi', email: SAM }, sentAt: '2026-11-02T16:40', forwarded: false });
    expect(second).toMatchObject({ from: { name: 'Layla Haddad', email: LAYLA }, sentAt: '2026-11-03T09:14', forwarded: false });
    expect(third).toMatchObject({
      from: { name: 'Sam Karimi', email: SAM },
      to: [{ name: 'Layla Haddad', email: LAYLA }],
      sentAt: '2026-11-04T11:02',
      subject: 'Re: Oak panels',
      forwarded: false,
    });
    expect(first!.body).toBe('Hello Layla, the quote for the oak panels is attached. Let me know.');
    expect(second!.body).toBe('Hi Sam,\n\nCan you deliver the oak panels this week? We need forty of them.');
    expect(third!.body).toBe('Hi Layla,\n\nConfirmed. We will deliver the oak panels on Thursday.');
  });

  it('NEGATIVE: no text appears twice, no quote marks or quote intros are left in a body', () => {
    const t = okThread(parseEmailText(GMAIL_THREAD));
    const bodies = allBodies(t.emails);
    expect(countOf(bodies, 'We need forty of them')).toBe(1);
    expect(countOf(bodies, 'the quote for the oak panels is attached')).toBe(1);
    expect(countOf(bodies, 'We will deliver the oak panels on Thursday')).toBe(1);
    expect(bodies).not.toMatch(/^>/m);
    expect(bodies).not.toContain('wrote:');
    expect(bodies).not.toContain('Sent from my iPhone');
    // The quoted emails never take the replier's date or the replier's subject.
    expect(t.emails[0]!.sentAt).not.toBe('2026-11-04T11:02');
    expect(t.emails[0]!.subject).toBeNull();
  });

  it('reads an email that is quoted and also printed in full as one email', () => {
    const text = [
      `From: Layla Haddad <${LAYLA}>`,
      'Date: Tue, 3 Nov 2026 09:14:00 +0400',
      'Subject: Re: Oak panels',
      `To: Sam Karimi <${SAM}>`,
      '',
      'Forty panels please.',
      '',
      `On Mon, 2 Nov 2026 at 16:40, Sam Karimi <${SAM}> wrote:`,
      '> How many panels do you need?',
      '',
      `From: Sam Karimi <${SAM}>`,
      'Date: Mon, 2 Nov 2026 16:40:00 +0400',
      'Subject: Oak panels',
      `To: Layla Haddad <${LAYLA}>`,
      '',
      'How many panels do you need?',
    ].join('\n');
    const t = okThread(parseEmailText(text));
    expect(t.emails).toHaveLength(2);
    expect(t.emails[0]).toMatchObject({ from: { email: SAM }, sentAt: '2026-11-02T16:40', subject: 'Oak panels' });
    expect(t.emails[1]).toMatchObject({ from: { email: LAYLA }, sentAt: '2026-11-03T09:14' });
    expect(countOf(allBodies(t.emails), 'How many panels do you need?')).toBe(1);
  });

  it('reads a quote intro with no ">" marks (copied from the screen) and the Apple Mail and US Gmail forms', () => {
    const text = [
      'Thursday is fine.',
      '',
      `On Nov 3, 2026, at 9:14 PM, Layla Haddad <${LAYLA}> wrote:`,
      '',
      'Is Thursday fine for the fitting?',
      '',
      `On Mon, Nov 2, 2026 at 8:05 AM Sam Karimi <${SAM}> wrote:`,
      'The fitting can be any day this week.',
    ].join('\n');
    const t = okThread(parseEmailText(text));
    expect(t.emails.map((e) => e.sentAt)).toEqual(['2026-11-02T08:05', '2026-11-03T21:14', null]);
    expect(t.emails[0]!.from).toEqual({ name: 'Sam Karimi', email: SAM });
    expect(t.emails[1]!.from).toEqual({ name: 'Layla Haddad', email: LAYLA });
    // NEGATIVE: the pasted reply names no sender, so none is invented for it.
    expect(t.emails[2]!.from).toEqual({ name: null, email: null });
    expect(t.emails[2]!.body).toBe('Thursday is fine.');
  });

  it('NEGATIVE: a quoted block with no intro is stripped and is not given to anyone', () => {
    const text = [`From: Layla Haddad <${LAYLA}>`, 'Subject: Re: Colour', '', '> Which colour do you want?', 'Walnut please.'].join('\n');
    const t = okThread(parseEmailText(text));
    expect(t.emails).toHaveLength(1);
    expect(t.emails[0]!.body).toBe('Walnut please.');
  });
});

const OUTLOOK_THREAD = [
  `From: Sam Karimi <${SAM}>`,
  'Sent: Wednesday, November 4, 2026 11:02 AM',
  `To: Layla Haddad <${LAYLA}>`,
  `Cc: Omar Aziz <${OMAR_A}>; Omar Nasser <${OMAR_N}>`,
  'Subject: RE: Site visit',
  'Attachments: floorplan.pdf; price-list.xlsx',
  '',
  'Thursday at ten works for us.',
  '',
  'Kind regards,',
  'Sam',
  '',
  '-----Original Message-----',
  `From: Layla Haddad [mailto:${LAYLA}]`,
  'Sent: Tuesday, November 3, 2026 9:14 PM',
  'To: Sam Karimi',
  `Cc: "Aziz, Omar" <${OMAR_A}>`,
  'Subject: RE: Site visit',
  '',
  'Could we do the site visit on Thursday instead?',
  '',
  '________________________________',
  'From: Sam Karimi',
  'Sent: 02 November 2026 16:40',
  'To: Layla Haddad',
  'Subject: Site visit',
  '',
  'Are you free on Wednesday for the site visit?',
].join('\n');

describe('parseEmailText: Outlook-style thread', () => {
  it('splits on the From/Sent blocks and keeps each email its own sender, date and subject', () => {
    const t = okThread(parseEmailText(OUTLOOK_THREAD));
    expect(t.emails).toHaveLength(3);
    expect(t.emails[0]).toMatchObject({
      from: { name: 'Sam Karimi', email: null },
      to: [{ name: 'Layla Haddad', email: null }],
      sentAt: '2026-11-02T16:40',
      subject: 'Site visit',
      body: 'Are you free on Wednesday for the site visit?',
      forwarded: false,
    });
    expect(t.emails[1]).toMatchObject({
      from: { name: 'Layla Haddad', email: LAYLA },
      sentAt: '2026-11-03T21:14',
      subject: 'RE: Site visit',
      body: 'Could we do the site visit on Thursday instead?',
      forwarded: false,
    });
    expect(t.emails[2]).toMatchObject({ from: { email: SAM }, sentAt: '2026-11-04T11:02', body: 'Thursday at ten works for us.' });
  });

  it('reports people copied in under cc, never under to or from', () => {
    const t = okThread(parseEmailText(OUTLOOK_THREAD));
    const top = t.emails[2]!;
    expect(top.cc).toEqual([
      { name: 'Omar Aziz', email: OMAR_A },
      { name: 'Omar Nasser', email: OMAR_N },
    ]);
    expect(top.to).toEqual([{ name: 'Layla Haddad', email: LAYLA }]);
    expect(JSON.stringify([top.to, top.from])).not.toContain('omar');
    expect(t.emails[1]!.cc).toEqual([{ name: 'Aziz, Omar', email: OMAR_A }]);
    // NEGATIVE: an email with nobody copied in has an empty cc.
    expect(t.emails[0]!.cc).toEqual([]);
  });

  it('keeps two people with the same first name as two people', () => {
    const t = okThread(parseEmailText(OUTLOOK_THREAD));
    const cc = t.emails[2]!.cc;
    expect(cc).toHaveLength(2);
    expect(new Set(cc.map((p) => p.email)).size).toBe(2);
    expect(new Set(cc.map((p) => p.name)).size).toBe(2);
  });

  it('lists the attachment names from the header line and never puts them in a body', () => {
    const t = okThread(parseEmailText(OUTLOOK_THREAD));
    expect(t.attachments).toEqual(['floorplan.pdf', 'price-list.xlsx']);
    expect(allBodies(t.emails)).not.toContain('floorplan');
  });

  it('NEGATIVE: header lines, the separator and the sign-off are not in any body, and nothing is marked forwarded', () => {
    const t = okThread(parseEmailText(OUTLOOK_THREAD));
    const bodies = allBodies(t.emails);
    expect(bodies).not.toMatch(/Original Message|^From:|^Sent:|^Subject:|_{5,}|Kind regards/m);
    expect(t.emails.every((e) => !e.forwarded)).toBe(true);
  });

  it('reads a From/Sent/To/Subject block with no separator line above it', () => {
    const text = [
      'Yes, go ahead.',
      'From: Omar Aziz <' + OMAR_A + '>',
      'Sent: 03 November 2026 09:14',
      'To: Sam Karimi',
      'Subject: Order',
      '',
      'Shall we go ahead with the order?',
    ].join('\n');
    const t = okThread(parseEmailText(text));
    expect(t.emails).toHaveLength(2);
    expect(t.emails[0]).toMatchObject({ from: { name: 'Omar Aziz', email: OMAR_A }, sentAt: '2026-11-03T09:14' });
    expect(t.emails[1]!.body).toBe('Yes, go ahead.');
  });

  it('NEGATIVE: a line in the body that merely starts with "From:" does not split the email', () => {
    const text = [`From: Layla Haddad <${LAYLA}>`, 'Subject: Route', '', 'The route is:', 'From: the warehouse', 'then on to the site.'].join('\n');
    const t = okThread(parseEmailText(text));
    expect(t.emails).toHaveLength(1);
    expect(t.emails[0]!.body).toContain('From: the warehouse');
  });
});

describe('parseEmailText: forwarded threads', () => {
  const FORWARD = [
    `From: Omar Nasser <${OMAR_N}>`,
    'Date: Thu, 5 Nov 2026 at 10:00',
    'Subject: Fwd: Kitchen order',
    `To: Sam Karimi <${SAM}>`,
    '',
    'Sam, please pick this one up.',
    '',
    '---------- Forwarded message ---------',
    `From: Layla Haddad <${LAYLA}>`,
    'Date: Tue, 3 Nov 2026 at 09:14',
    'Subject: Kitchen order',
    `To: Omar Nasser <${OMAR_N}>`,
    `Cc: Omar Aziz <${OMAR_A}>`,
    '',
    'We would like to order the walnut kitchen.',
    '',
    `On Mon, 2 Nov 2026 at 08:30, Omar Nasser <${OMAR_N}> wrote:`,
    '> The walnut kitchen is back in stock.',
  ].join('\n');

  it('keeps the original senders and dates and marks them forwarded', () => {
    const t = okThread(parseEmailText(FORWARD));
    expect(t.emails).toHaveLength(3);
    expect(t.emails[0]).toMatchObject({ from: { email: OMAR_N }, sentAt: '2026-11-02T08:30', forwarded: true });
    expect(t.emails[1]).toMatchObject({
      from: { name: 'Layla Haddad', email: LAYLA },
      to: [{ name: 'Omar Nasser', email: OMAR_N }],
      cc: [{ name: 'Omar Aziz', email: OMAR_A }],
      sentAt: '2026-11-03T09:14',
      subject: 'Kitchen order',
      body: 'We would like to order the walnut kitchen.',
      forwarded: true,
    });
  });

  it('keeps the forwarder\'s note as its own email from the forwarder', () => {
    const t = okThread(parseEmailText(FORWARD));
    expect(t.emails[2]).toMatchObject({
      from: { name: 'Omar Nasser', email: OMAR_N },
      sentAt: '2026-11-05T10:00',
      subject: 'Fwd: Kitchen order',
      body: 'Sam, please pick this one up.',
      forwarded: false,
    });
  });

  it('NEGATIVE: the forwarded email never takes the forwarder as sender or the forward date', () => {
    const t = okThread(parseEmailText(FORWARD));
    const original = t.emails[1]!;
    expect(original.from.email).not.toBe(OMAR_N);
    expect(original.sentAt).not.toBe('2026-11-05T10:00');
    expect(original.body).not.toContain('pick this one up');
  });

  it('a forward with no covering note gives only the original email', () => {
    const text = [
      `From: Omar Nasser <${OMAR_N}>`,
      'Subject: Fwd: Samples',
      '',
      'Begin forwarded message:',
      '',
      `From: Layla Haddad <${LAYLA}>`,
      'Subject: Samples',
      'Date: November 3, 2026 at 9:14:05 AM GMT+4',
      `To: Omar Nasser <${OMAR_N}>`,
      '',
      'Please send three fabric samples.',
    ].join('\n');
    const t = okThread(parseEmailText(text));
    expect(t.emails).toHaveLength(1);
    expect(t.emails[0]).toMatchObject({ from: { email: LAYLA }, sentAt: '2026-11-03T09:14', forwarded: true });
  });

  it('an Outlook forward (FW: subject, Original Message block) is marked forwarded', () => {
    const text = [
      `From: Omar Nasser <${OMAR_N}>`,
      'Sent: Thursday, November 5, 2026 10:00 AM',
      'To: Sam Karimi',
      'Subject: FW: Samples',
      '',
      'One for you.',
      '',
      '-----Original Message-----',
      `From: Layla Haddad <${LAYLA}>`,
      'Sent: Tuesday, November 3, 2026 9:14 AM',
      'To: Omar Nasser',
      'Subject: Samples',
      '',
      'Please send three fabric samples.',
    ].join('\n');
    const t = okThread(parseEmailText(text));
    expect(t.emails).toHaveLength(2);
    expect(t.emails[0]).toMatchObject({ from: { email: LAYLA }, sentAt: '2026-11-03T09:14', forwarded: true });
    expect(t.emails[1]).toMatchObject({ from: { email: OMAR_N }, forwarded: false, body: 'One for you.' });
  });
});

describe('parseEmailText: dates are never guessed', () => {
  const withDate = (dateLine: string | null): string =>
    [`From: Layla Haddad <${LAYLA}>`, ...(dateLine === null ? [] : [dateLine]), 'Subject: Tiles', '', 'Please quote for the tiles.'].join('\n');
  const sentAtOf = (dateLine: string | null): string | null => okThread(parseEmailText(withDate(dateLine))).emails[0]!.sentAt;

  it('reads the named-month and ISO forms, using the time as written', () => {
    expect(sentAtOf('Date: Tue, 3 Nov 2026 09:14:05 +0400')).toBe('2026-11-03T09:14');
    expect(sentAtOf('Date: Tue, 3 Nov 2026 at 09:14')).toBe('2026-11-03T09:14');
    expect(sentAtOf('Date: Nov 3, 2026, 9:14 AM')).toBe('2026-11-03T09:14');
    expect(sentAtOf('Sent: Tuesday, November 3, 2026 9:14 PM')).toBe('2026-11-03T21:14');
    expect(sentAtOf('Sent: 03 November 2026 09:14')).toBe('2026-11-03T09:14');
    expect(sentAtOf('Date: 2026-11-03T09:14:05+04:00')).toBe('2026-11-03T09:14');
    expect(sentAtOf('Date: 2026-11-03 23:59')).toBe('2026-11-03T23:59');
    expect(sentAtOf('Date: Tue, 3 Nov 2026 12:05 AM')).toBe('2026-11-03T00:05');
  });

  it('a date with no time is reported at 00:00 of that day', () => {
    expect(sentAtOf('Date: 3 November 2026')).toBe('2026-11-03T00:00');
  });

  it('NEGATIVE: no date at all is null, never today', () => {
    const res = parseEmailText(withDate(null));
    const t = okThread(res);
    expect(t.emails[0]!.sentAt).toBeNull();
    expect(JSON.stringify(t)).not.toContain(new Date().toISOString().slice(0, 10));
    expect(JSON.stringify(t)).not.toContain(String(new Date().getFullYear()) + '-');
  });

  it('NEGATIVE: an all-numeric date is ambiguous and stays null', () => {
    expect(sentAtOf('Date: 03/04/2026 09:14')).toBeNull();
    expect(sentAtOf('Date: 03-04-2026 09:14')).toBeNull();
    expect(sentAtOf('Sent: 3.4.2026 09:14')).toBeNull();
  });

  it('NEGATIVE: a date with no year stays null, no year is guessed', () => {
    expect(sentAtOf('Date: Tue, 3 Nov at 09:14')).toBeNull();
    expect(sentAtOf('Date: November 3, 9:14 AM')).toBeNull();
    expect(sentAtOf('Date: 3 Nov 26 09:14')).toBeNull();
    const text = ['Fine by me.', '', 'On Tuesday at 09:14, Layla Haddad <' + LAYLA + '> wrote:', '> Is the price fine?'].join('\n');
    const t = okThread(parseEmailText(text));
    expect(t.emails[0]).toMatchObject({ from: { email: LAYLA }, sentAt: null });
  });

  it('NEGATIVE: an impossible date stays null', () => {
    expect(sentAtOf('Date: 31 February 2026 09:14')).toBeNull();
    expect(sentAtOf('Date: 3 Nov 2026 29:14')).toBeNull();
  });

  it('emails with no date keep their place in the thread', () => {
    const text = ['Third.', '', `On Tue, 3 Nov 2026 at 09:14, Layla Haddad <${LAYLA}> wrote:`, '> Second.', '>', `> On Monday, Sam Karimi <${SAM}> wrote:`, '> > First.'].join(
      '\n',
    );
    const t = okThread(parseEmailText(text));
    expect(t.emails.map((e) => e.body)).toEqual(['First.', 'Second.', 'Third.']);
    expect(t.emails.map((e) => e.sentAt)).toEqual([null, '2026-11-03T09:14', null]);
  });
});

describe('cleanEmailBody: signatures, footers and tracking text', () => {
  it('strips a "-- " signature block', () => {
    expect(cleanEmailBody('The order is ready.\n\n-- \nLayla Haddad\nHaddad Interiors')).toBe('The order is ready.');
  });

  it('strips a sign-off block and keeps the sentence before the sign-off', () => {
    expect(cleanEmailBody('See you on Thursday.\n\nBest regards,\nLayla Haddad\nDesign Director\nHaddad Interiors LLC\n+971 4 000 0000\nwww.haddad-interiors.example')).toBe(
      'See you on Thursday.',
    );
    expect(cleanEmailBody('Call me tomorrow. Thanks,\nOmar')).toBe('Call me tomorrow.');
    expect(cleanEmailBody('We will take forty.\nCheers,\nOmar Aziz')).toBe('We will take forty.');
    expect(cleanEmailBody('We will take forty.\n\nRegards, Omar')).toBe('We will take forty.');
  });

  it('strips mobile signatures', () => {
    expect(cleanEmailBody('Yes please.\n\nSent from my iPhone')).toBe('Yes please.');
    expect(cleanEmailBody('Yes please.\nGet Outlook for iOS')).toBe('Yes please.');
    expect(cleanEmailBody('Yes please.\n\nSent from my Samsung Galaxy smartphone.')).toBe('Yes please.');
  });

  it('strips legal and confidentiality footers', () => {
    const footers = [
      'This email and any attachments are confidential and intended solely for the addressee.',
      'CONFIDENTIALITY NOTICE: the contents of this message are private.',
      'DISCLAIMER: views expressed are those of the sender.',
      'If you are not the intended recipient, please delete this message.',
      'Please consider the environment before printing this email.',
    ];
    for (const f of footers) expect(cleanEmailBody(`The budget is 40,000.\n\n${f}\nMore footer text.`)).toBe('The budget is 40,000.');
  });

  it('strips unsubscribe and tracking text and image placeholders', () => {
    const body = [
      'View in browser',
      '[image: Haddad Interiors logo]',
      'Our new showroom opens on Monday.',
      'https://haddad-interiors.example/news?utm_source=mail&utm_campaign=nov',
      '[cid:image001.png@01DC0000.00000000]',
      'Virus-free. www.avast.com',
      'You are receiving this email because you signed up at our showroom.',
      'Unsubscribe | Manage preferences',
    ].join('\n');
    expect(cleanEmailBody(body)).toBe('Our new showroom opens on Monday.');
  });

  it('NEGATIVE: a sentence in the middle that says "regards" or "confidential" is kept, and so is what follows', () => {
    const body = [
      'Hi Sam,',
      'Layla sends her regards and asks about the tiles.',
      'As regards the delivery, Friday is best.',
      'Please keep the price confidential until we sign.',
      'This is confidential: the budget is 40,000.',
      'Thanks for the samples, they arrived today.',
      'Please do not unsubscribe us from the price list.',
      'The contract is the last thing to agree.',
    ].join('\n');
    expect(cleanEmailBody(body)).toBe(body);
  });

  it('NEGATIVE: a sign-off word followed by real sentences is not treated as a signature', () => {
    const body = 'Thanks,\nWe will take forty units of the oak panel by Friday.\nPlease confirm the price.';
    expect(cleanEmailBody(body)).toBe(body);
    const ps = 'The order stands.\n\nRegards,\nOmar\nPS: please call me before five because the lorry leaves early.';
    expect(cleanEmailBody(ps)).toContain('please call me before five');
  });

  it('NEGATIVE: a link the sender wrote in a sentence is kept', () => {
    const body = 'The drawings are at https://haddad-interiors.example/drawings?utm_source=mail for you.';
    expect(cleanEmailBody(body)).toBe(body);
  });

  it('strips them inside a parsed thread too, each email on its own', () => {
    const text = [
      `From: Layla Haddad <${LAYLA}>`,
      'Date: Tue, 3 Nov 2026 09:14:05 +0400',
      'Subject: Budget',
      '',
      'The budget is 40,000 and that is confidential for now.',
      '',
      'Kind regards,',
      'Layla Haddad',
      '',
      'This email and any attachments are confidential.',
      '',
      `On Mon, 2 Nov 2026 at 16:40, Sam Karimi <${SAM}> wrote:`,
      '> What is the budget?',
      '> -- ',
      '> Sam Karimi',
      '> Northwind Fittings',
    ].join('\n');
    const t = okThread(parseEmailText(text));
    expect(t.emails.map((e) => e.body)).toEqual(['What is the budget?', 'The budget is 40,000 and that is confidential for now.']);
  });
});

describe('people', () => {
  const peopleOf = (toLine: string): ParsedEmail =>
    okThread(parseEmailText([`From: ${toLine}`, `To: ${toLine}`, 'Subject: Hello', '', 'Hello there.'].join('\n'))).emails[0]!;

  it('reads the common address forms', () => {
    expect(peopleOf(`Layla Haddad <${LAYLA.toUpperCase()}>`).from).toEqual({ name: 'Layla Haddad', email: LAYLA });
    expect(peopleOf(`"Haddad, Layla" <${LAYLA}>`).from).toEqual({ name: 'Haddad, Layla', email: LAYLA });
    expect(peopleOf(`Layla Haddad (${LAYLA})`).from).toEqual({ name: 'Layla Haddad', email: LAYLA });
    expect(peopleOf(`Layla Haddad [mailto:${LAYLA}]`).from).toEqual({ name: 'Layla Haddad', email: LAYLA });
    expect(peopleOf(`'Layla Haddad' <${LAYLA}>`).from).toEqual({ name: 'Layla Haddad', email: LAYLA });
  });

  it('splits several recipients on commas or semicolons', () => {
    expect(peopleOf(`Layla Haddad <${LAYLA}>, ${SAM}, "Aziz, Omar" <${OMAR_A}>`).to).toEqual([
      { name: 'Layla Haddad', email: LAYLA },
      { name: null, email: SAM },
      { name: 'Aziz, Omar', email: OMAR_A },
    ]);
    expect(peopleOf(`Layla Haddad; Omar Aziz <${OMAR_A}>`).to).toEqual([
      { name: 'Layla Haddad', email: null },
      { name: 'Omar Aziz', email: OMAR_A },
    ]);
  });

  it('NEGATIVE: never invents a name from an address, or an address for a name', () => {
    expect(peopleOf(LAYLA).from).toEqual({ name: null, email: LAYLA });
    expect(peopleOf(`<${LAYLA}>`).from).toEqual({ name: null, email: LAYLA });
    expect(peopleOf(`${LAYLA} <${LAYLA}>`).from).toEqual({ name: null, email: LAYLA });
    expect(peopleOf('Layla Haddad').from).toEqual({ name: 'Layla Haddad', email: null });
  });
});

describe('parseEml', () => {
  it('reads multipart/alternative with quoted-printable utf-8 text, and RFC 2047 subject and sender', () => {
    const res = parseEml(
      eml([
        `From: =?UTF-8?Q?L=C3=A9a_Haddad?= <${LAYLA}>`,
        `To: Sam Karimi <${SAM}>,`,
        ` =?ISO-8859-1?Q?Andr=E9_Nasser?= <${OMAR_N}>`,
        `Cc: "Aziz, Omar" <${OMAR_A}>`,
        `Subject: =?UTF-8?B?${b64('Re: Café fit-out')}?=`,
        'Date: Tue, 3 Nov 2026 09:14:05 +0400',
        'MIME-Version: 1.0',
        'Content-Type: multipart/alternative; boundary="b1"',
        '',
        'This is a multi-part message in MIME format.',
        '--b1',
        'Content-Type: text/plain; charset="UTF-8"',
        'Content-Transfer-Encoding: quoted-printable',
        '',
        'The caf=C3=A9 fit-out starts on Monday and the budget is 40,000 dirhams, =',
        'as agreed.',
        '',
        `On Mon, 2 Nov 2026 at 16:40, Sam Karimi <${SAM}> wrote:`,
        '> When does the caf=C3=A9 fit-out start?',
        '--b1',
        'Content-Type: text/html; charset="UTF-8"',
        '',
        '<html><body><p>HTML-ONLY-MARKER</p></body></html>',
        '--b1--',
        '',
      ]),
    );
    const t = okThread(res);
    expect(t.emails).toHaveLength(2);
    expect(t.emails[0]).toMatchObject({ from: { email: SAM }, sentAt: '2026-11-02T16:40', body: 'When does the café fit-out start?' });
    expect(t.emails[1]).toMatchObject({
      from: { name: 'Léa Haddad', email: LAYLA },
      to: [
        { name: 'Sam Karimi', email: SAM },
        { name: 'André Nasser', email: OMAR_N },
      ],
      cc: [{ name: 'Aziz, Omar', email: OMAR_A }],
      subject: 'Re: Café fit-out',
      sentAt: '2026-11-03T09:14',
      body: 'The café fit-out starts on Monday and the budget is 40,000 dirhams, as agreed.',
      forwarded: false,
    });
    // NEGATIVE: the html alternative is not read when plain text exists.
    expect(JSON.stringify(t)).not.toContain('HTML-ONLY-MARKER');
    expect(t.attachments).toEqual([]);
  });

  it('reads a base64 body and a latin1 quoted-printable body', () => {
    const base = parseEml(
      eml([
        `From: Layla Haddad <${LAYLA}>`,
        'Subject: Tiles',
        'Date: Tue, 3 Nov 2026 09:14:05 +0400',
        'Content-Type: text/plain; charset=utf-8',
        'Content-Transfer-Encoding: base64',
        '',
        b64('Please quote for 200 m² of tiles.\r\n\r\nSent from my iPhone\r\n').replace(/(.{40})/g, '$1\r\n'),
        '',
      ]),
    );
    expect(okThread(base).emails[0]).toMatchObject({ body: 'Please quote for 200 m² of tiles.', sentAt: '2026-11-03T09:14' });

    const latin = parseEml(
      eml([
        `From: Layla Haddad <${LAYLA}>`,
        'Subject: Tiles',
        'Content-Type: text/plain; charset=iso-8859-1',
        'Content-Transfer-Encoding: quoted-printable',
        '',
        'The caf=E9 needs 200 m=B2 of tiles.',
        '',
      ]),
    );
    const e = okThread(latin).emails[0]!;
    expect(e.body).toBe('The café needs 200 m² of tiles.');
    // NEGATIVE: no Date header, no date.
    expect(e.sentAt).toBeNull();
  });

  it('reads an html-only body and treats a blockquote as a quoted earlier email', () => {
    const res = parseEml(
      eml([
        `From: Layla Haddad <${LAYLA}>`,
        `To: Sam Karimi <${SAM}>`,
        'Subject: Re: Worktops',
        'Date: Tue, 3 Nov 2026 09:14:05 +0400',
        'Content-Type: text/html; charset=utf-8',
        '',
        '<html><head><style>p { color: red; } .STYLE-MARKER {}</style><title>TITLE-MARKER</title></head><body>',
        '<script>var x = "SCRIPT-MARKER";</script>',
        '<div>Granite &amp; quartz are both fine.<br>Price under 9,000&nbsp;please &lt;firm&gt;.</div>',
        '<ul><li>Two worktops</li><li>One sink</li></ul>',
        `<div class="q">On Mon, 2 Nov 2026 at 16:40, Sam Karimi &lt;${SAM}&gt; wrote:<br></div>`,
        '<blockquote><p>Granite or quartz for the worktops?</p></blockquote>',
        '</body></html>',
        '',
      ]),
    );
    const t = okThread(res);
    expect(t.emails).toHaveLength(2);
    expect(t.emails[0]).toMatchObject({ from: { name: 'Sam Karimi', email: SAM }, sentAt: '2026-11-02T16:40', body: 'Granite or quartz for the worktops?' });
    expect(t.emails[1]!.body).toBe('Granite & quartz are both fine.\nPrice under 9,000 please <firm>.\n\nTwo worktops\nOne sink');
    // NEGATIVE: style, script, title and tags never reach a body.
    expect(JSON.stringify(t)).not.toMatch(/STYLE-MARKER|SCRIPT-MARKER|TITLE-MARKER|<div|<p>|&amp;/);
  });

  it('lists attachments by name and never reads them', () => {
    const secret = 'SECRET-ATTACHMENT-CONTENT-1234567890';
    const res = parseEml(
      eml([
        `From: Layla Haddad <${LAYLA}>`,
        'Subject: Drawings',
        'Date: Tue, 3 Nov 2026 09:14:05 +0400',
        'Content-Type: multipart/mixed; boundary="mix"',
        '',
        '--mix',
        'Content-Type: text/plain; charset=utf-8',
        '',
        'The drawings are attached.',
        '--mix',
        'Content-Type: application/pdf; name="floor plan.pdf"',
        'Content-Disposition: attachment; filename="floor plan.pdf"',
        'Content-Transfer-Encoding: base64',
        '',
        b64(secret),
        '--mix',
        'Content-Type: application/vnd.ms-excel',
        "Content-Disposition: attachment; filename*=UTF-8''prix%20caf%C3%A9.xlsx",
        'Content-Transfer-Encoding: base64',
        '',
        b64(secret),
        '--mix',
        `Content-Type: text/plain; name="=?UTF-8?B?${b64('notes café.txt')}?="`,
        'Content-Disposition: attachment',
        '',
        secret,
        '--mix',
        'Content-Type: application/pdf; name="floor plan.pdf"',
        'Content-Disposition: attachment; filename="floor plan.pdf"',
        'Content-Transfer-Encoding: base64',
        '',
        b64(secret),
        '--mix--',
        '',
      ]),
    );
    const t = okThread(res);
    expect(t.attachments).toEqual(['floor plan.pdf', 'prix café.xlsx', 'notes café.txt']);
    expect(t.emails).toHaveLength(1);
    expect(t.emails[0]!.body).toBe('The drawings are attached.');
    // NEGATIVE: no attachment content, decoded or encoded, anywhere in the result.
    const out = JSON.stringify(res);
    expect(out).not.toContain(secret);
    expect(out).not.toContain(b64(secret));
  });

  it('reads a message/rfc822 part as a forwarded email with its own sender and date', () => {
    const res = parseEml(
      eml([
        `From: Omar Nasser <${OMAR_N}>`,
        `To: Sam Karimi <${SAM}>`,
        'Subject: Fwd: Showroom lighting',
        'Date: Thu, 5 Nov 2026 10:00:00 +0400',
        'Content-Type: multipart/mixed; boundary="outer"',
        '',
        '--outer',
        'Content-Type: text/plain; charset=utf-8',
        '',
        'Sam, one for you.',
        '--outer',
        'Content-Type: message/rfc822',
        'Content-Disposition: attachment; filename="Showroom lighting.eml"',
        '',
        `From: Layla Haddad <${LAYLA}>`,
        `To: Omar Nasser <${OMAR_N}>`,
        'Subject: Showroom lighting',
        'Date: Tue, 3 Nov 2026 09:14:05 +0400',
        'Content-Type: text/plain; charset=utf-8',
        '',
        'We need warm lighting for the showroom.',
        '',
        '--outer--',
        '',
      ]),
    );
    const t = okThread(res);
    expect(t.emails).toHaveLength(2);
    expect(t.emails[0]).toMatchObject({
      from: { name: 'Layla Haddad', email: LAYLA },
      to: [{ name: 'Omar Nasser', email: OMAR_N }],
      sentAt: '2026-11-03T09:14',
      subject: 'Showroom lighting',
      body: 'We need warm lighting for the showroom.',
      forwarded: true,
    });
    expect(t.emails[1]).toMatchObject({ from: { email: OMAR_N }, sentAt: '2026-11-05T10:00', body: 'Sam, one for you.', forwarded: false });
    // NEGATIVE: the forwarded email does not take the forwarder's sender or date.
    expect(t.emails[0]!.from.email).not.toBe(OMAR_N);
  });

  it('NEGATIVE: bytes that are not an email, or an email with no text, give a reason', () => {
    for (const bytes of [new Uint8Array(0), Buffer.from('\u0000\u0001\u0002 not an email at all'), Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70])]) {
      const res = parseEml(bytes);
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.reason.length).toBeGreaterThan(10);
    }
    const empty = parseEml(eml([`From: Layla Haddad <${LAYLA}>`, 'Subject: Empty', 'Content-Type: text/plain', '', '', '']));
    expect(empty.ok).toBe(false);
  });
});

describe('looksLikeEmail', () => {
  it('is true for a pasted email, a forward and a quoted reply', () => {
    expect(looksLikeEmail(GMAIL_THREAD)).toBe(true);
    expect(looksLikeEmail(OUTLOOK_THREAD)).toBe(true);
    expect(looksLikeEmail('FYI\n\n---------- Forwarded message ---------\nFrom: Layla Haddad\n\nHello')).toBe(true);
    expect(looksLikeEmail('See below.\n\n-----Original Message-----\nFrom: Layla Haddad\nSent: Tuesday\n\nHello')).toBe(true);
    expect(looksLikeEmail(`Fine.\n\nOn Tue, 3 Nov 2026 at 09:14, Layla Haddad <${LAYLA}> wrote:\n> Is it fine?`)).toBe(true);
  });

  it('NEGATIVE: is false for a WhatsApp export, a plain note and a transcript', () => {
    expect(looksLikeEmail('[2026-01-15, 09:12:03] Layla Haddad: Morning! Did the quote come through?\n[2026-01-15, 09:40:11] Sam Karimi: Sending it today.')).toBe(false);
    expect(looksLikeEmail('15/01/2026, 09:12 - Layla Haddad: From: the warehouse to the site')).toBe(false);
    expect(looksLikeEmail('Met Layla today. She wants forty oak panels by Thursday. Budget 40,000.')).toBe(false);
    expect(looksLikeEmail('Subject: to discuss next week is the price.')).toBe(false);
    expect(looksLikeEmail('Layla Haddad: Hello\nSam Karimi: Hello, thanks for joining.')).toBe(false);
    expect(looksLikeEmail('')).toBe(false);
  });
});

describe('no readable email text', () => {
  it('NEGATIVE: empty or garbage input is refused with a plain reason', () => {
    for (const text of ['', '   \n\n\t ', '>>>>\n----\n____', '\u0000\u0001\u0002\u0003', '-- \nLayla Haddad']) {
      const res = parseEmailText(text);
      expect(res.ok).toBe(false);
      if (res.ok) continue;
      expect(res.reason.length).toBeGreaterThan(10);
      expect(res.reason).not.toMatch(/[\u2014\u2013]/);
      expect(res.reason).not.toMatch(/MIME|RFC|parse|null|undefined/i);
    }
  });

  it('NEGATIVE: headers with nothing under them are refused, not turned into an empty email', () => {
    const res = parseEmailText(`From: Layla Haddad <${LAYLA}>\nSubject: Hello\n\n\n`);
    expect(res.ok).toBe(false);
  });

  it('an email whose body is only a signature is dropped from a thread', () => {
    const text = ['Noted.', '', `On Tue, 3 Nov 2026 at 09:14, Layla Haddad <${LAYLA}> wrote:`, '> Sent from my iPhone'].join('\n');
    const t = okThread(parseEmailText(text));
    expect(t.emails).toHaveLength(1);
    expect(t.emails[0]!.body).toBe('Noted.');
  });
});
