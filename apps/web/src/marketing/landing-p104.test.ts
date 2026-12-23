// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * [P104 · owner, 23 Dec] "Landing page: apply your landing-copy-proposal.md so the page no longer says chat only or turns
 * away recorded calls." Since 22 Dec [P101] Tovira also reads an email thread and a call transcript that the rep gives it
 * (pasted or uploaded). It does not record calls and does not connect to a mailbox, and the page must never read as if it
 * did. These tests read the REAL landing page (apps/web/index.html) and its design file (plan/tovira-landing-marker.html):
 * the new lines word for word, the old chat-only lines gone, and the two things Tovira does not do never claimed.
 */
const html = readFileSync(resolve(process.cwd(), 'apps/web/index.html'), 'utf8');
const ref = readFileSync(resolve(process.cwd(), 'plan/tovira-landing-marker.html'), 'utf8');
const d = new DOMParser().parseFromString(html, 'text/html');
const r = new DOMParser().parseFromString(ref, 'text/html');
const text = (el: Element | null | undefined) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
/** Everything a visitor or a share preview can read: the visible words and the description tags. */
const words = (doc: Document) => { const b = doc.body.cloneNode(true) as HTMLElement; b.querySelectorAll('script, style').forEach((x) => x.remove()); return b; };
const seen = (doc: Document) => [text(words(doc)), ...[...doc.querySelectorAll('meta[content]')].map((m) => m.getAttribute('content') ?? '')].join(' \n ');
const PAGES: Array<[string, Document]> = [['the page', d], ['the design file', r]];

const DESC = 'Tovira reads your client chats, emails and calls and catches the details that close deals.';
const NEW_Q = 'Does it read my email or listen to my calls?';
const NEW_A = 'No. Tovira does not connect to your mailbox and does not record calls. You paste or upload an email or a transcript when you want it remembered.';
const NOT_FOR = 'Call-centre teams. Tovira is for people who sell through relationships: a few clients for years, or hundreds at once.';

describe('[P104] the page names every source: chats, emails and calls', () => {
  it('the hero line, the page description and the share text say chats, emails and calls', () => {
    expect(text(d.querySelector('#b1 .sub'))).toBe(DESC);
    expect(text(r.querySelector('#b1 .sub'))).toBe(DESC);
    for (const sel of ['meta[name="description"]', 'meta[property="og:description"]', 'meta[name="twitter:description"]']) expect(d.querySelector(sel)?.getAttribute('content'), sel).toBe(DESC);
  });
  it.each(PAGES)('%s: step 1 is "Send it in" with what can be sent, step 2 is "Tovira reads it"', (_n, doc) => {
    const steps = [...doc.querySelectorAll('#how .t2-in > div > div')].map((s) => [...s.children].map(text));
    expect(steps).toEqual([
      ['1', 'Send it in', 'A chat export, an email or a call transcript. Or record a voice note.'],
      ['2', 'Tovira reads it', 'Months of history, in minutes.'],
      ['3', 'Your brief is ready before the meeting', 'Open it and walk in prepared.'],
    ]);
  });
  it.each(PAGES)('%s: the third "Different on purpose" card covers the inbox too', (_n, doc) => {
    expect(seen(doc)).toContain('Some assistants want your whole WhatsApp or your whole inbox. Tovira only sees what you send it.');
  });
  it.each(PAGES)('%s: the privacy section says "things" and "what you give it"', (_n, doc) => {
    expect(seen(doc)).toContain('You send things in. Nothing goes out.');
    expect(seen(doc)).toContain('It only sees what you give it.');
  });
  it.each(PAGES)('%s: the demo card is still a chat (a chat is not relabelled as something else)', (_n, doc) => {
    expect(seen(doc)).toContain('Client chat · 12 Mar, 14:02');
  });
});

describe('[P104] the new first question', () => {
  it('"Does it read my email or listen to my calls?" is the first question, answered word for word', () => {
    const first = d.querySelector('details')!;
    expect([text(first.querySelector('summary')), text(first.querySelector('p'))]).toEqual([NEW_Q, NEW_A]);
    const firstRef = r.querySelector('details')!;
    expect([text(firstRef.querySelector('summary')), text(firstRef.querySelector('p'))]).toEqual([NEW_Q, NEW_A]);
  });
  it('the question is drawn like the others (same disclosure, same plus icon, no yellow)', () => {
    const [first, second] = [...d.querySelectorAll('details')];
    expect(first!.getAttribute('style')).toBe(second!.getAttribute('style'));
    expect(first!.querySelector('summary')!.getAttribute('style')).toBe(second!.querySelector('summary')!.getAttribute('style'));
    expect(first!.querySelector('p')!.getAttribute('style')).toBe(second!.querySelector('p')!.getAttribute('style'));
    expect(first!.querySelector('svg.t2-plus')).not.toBeNull();
    expect(first!.outerHTML).not.toMatch(/#FFE45C|var\(--hl\)|class="mk"/i);
  });
});

describe('[P104] NEGATIVE: the page no longer says chat only', () => {
  it.each(PAGES)('%s: every chat-only line is gone', (_n, doc) => {
    const t = seen(doc);
    for (const gone of [
      'Tovira reads your client chats and catches',
      'sell through chat',
      'Tovira only sees the chats you send.',
      'Export a chat',
      'Tovira reads the chat',
      'You send chats in.',
      'It only sees the chats you give it.',
    ]) expect(t, gone).not.toContain(gone);
    expect(t).not.toMatch(/\b(only|just) (for|reads?|works with) (your )?(WhatsApp )?chats?\b/i);
  });
});

describe('[P104] NEGATIVE: the page no longer turns away recorded calls', () => {
  it('"Who is it not for?" names call-centre teams only, and people who sell through relationships', () => {
    const answer = (doc: Document) => text([...doc.querySelectorAll('details')].find((x) => text(x.querySelector('summary')) === 'Who is it not for?')?.querySelector('p'));
    expect(answer(d)).toBe(NOT_FOR);
    expect(answer(r)).toBe(NOT_FOR);
  });
  it.each(PAGES)('%s: "recorded calls" is nowhere', (_n, doc) => {
    expect(seen(doc)).not.toMatch(/recorded calls?/i);
  });
});

describe('[P104] NEGATIVE: no claim that Tovira records calls or connects to a mailbox', () => {
  // Every sentence that mentions recording, listening, a mailbox or an inbox must be one of the lines below, each of
  // which says what Tovira does NOT do (or, for the voice note, what the rep records in the app).
  const ALLOWED = [
    NEW_Q,
    'No. Tovira does not connect to your mailbox and does not record calls.',
    'Some assistants want your whole WhatsApp or your whole inbox.',
    'A chat export, an email or a call transcript. Or record a voice note.',
  ];
  it.each(PAGES)('%s: recording, listening, mailbox and inbox appear only in the lines that say what Tovira does not do', (_n, doc) => {
    let t = seen(doc);
    for (const ok of ALLOWED) { expect(t, ok).toContain(ok); t = t.split(ok).join(' '); }
    expect(t).not.toMatch(/\brecord(s|ed|ing|er)?\b|\blisten(s|ed|ing)?\b|mailbox|inbox|\bGmail\b|\bOutlook\b/i);
  });
  it.each(PAGES)('%s: no line says Tovira records, transcribes or joins a call, or connects to, syncs or reads a mailbox', (_n, doc) => {
    const t = seen(doc).split('Tovira does not connect to your mailbox and does not record calls.').join(' '); // the one line that names both, to say no
    expect(t).not.toMatch(/\b(we|tovira|it) (records?|transcribes?|listens? to|joins?) (your |the |every |all )?(client )?(calls?|meetings?)\b/i);
    expect(t).not.toMatch(/call record(er|ing)|records? (your|every|all) calls?/i);
    expect(t).not.toMatch(/\b(connects?|links?|syncs?|plugs?) (to|with|into) (your )?(mailbox|inbox|email|gmail|outlook)\b/i);
    expect(t).not.toMatch(/\breads? (all )?your (whole )?(mailbox|inbox)\b/i);
    expect(t).not.toMatch(/forward (your )?emails? to/i);
  });
  it('the emails and calls are ones the rep gives it: the answer says paste or upload', () => {
    expect(NEW_A).toMatch(/You paste or upload an email or a transcript/);
    expect(seen(d)).toContain('You paste or upload an email or a transcript when you want it remembered.');
  });
});

describe('[P104] NEGATIVE: the wording rules hold for the new lines', () => {
  it.each(PAGES)('%s: no em-dash, no domain we do not own, no money outside the pricing card', (_n, doc) => {
    const t = seen(doc);
    expect(t).not.toContain(String.fromCharCode(8212)); // the long dash
    expect(t).not.toMatch(new RegExp(['tovira', 'com'].join('\\.'), 'i'));
    const outside = words(doc);
    outside.querySelector('#pricing')?.remove();
    expect(text(outside)).not.toMatch(/\$|AED|USD|dirham|dollar/i);
  });
  it('the yellow marks are unchanged: the hero headline\'s mark is still the only .mk in the static page', () => {
    expect([...d.querySelectorAll('.mk')].map(text)).toEqual(['what matters']);
  });
});
