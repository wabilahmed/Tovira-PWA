// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { GAME_PAGES, fileOf } from './game-pages.js';
import { GAMES } from './landing-data.js';
import { LINES } from './scene.js';

/**
 * [P89 · owner, Prompt 86] The copy rules, which fail the build if broken (plan/brand.md "Words"):
 *  - no country, city or district names and no people's names in public copy;
 *  - usage in messages, never in currency: currency only in the pricing section;
 *  - the price is chosen in the pricing card's picker ([P96 · owner, Prompt 91, 30 Nov] "choose your messages"; it was
 *    $69 a month or $690 a year for 10,000 messages, and AED 299 a month before that): as served the card shows
 *    10,000 messages and its one price, "$49 a month"; the yearly price shows only once the visitor chooses Yearly;
 *    outside the card the only price a public page may state is "From $22 a month"; 14 days free (5,000 messages),
 *    no card; no dirham price anywhere in public copy;
 *  - WhatsApp wording is accurate: reps send chats to Tovira; Tovira never logs in, never sends as them, never messages
 *    their clients; never "no connection to WhatsApp"; and no copy tells visitors to send chats to a WhatsApp number
 *    while that number is limited to the owner's account (owner, 27 Nov: "Export a chat" and "upload" are fine);
 *  - the owner's claim corrections of 27 Nov, each pinned both ways (the true wording is there, the false one is not);
 *  - nothing shown as caught contains a word that isn't in the message shown with it;
 *  - no public example shows a bare budget or a decision-maker named only by role, until the next certification
 *    covers them (owner, 27 Nov);
 *  - no competitor named anywhere; no copy promises an alert or a push.
 * Public copy: the landing (its text, its meta and share tags, the scene's background lines) and the seven game pages
 * (their own words: H1, description, close, links, meta). The game's chats are the owner's frozen content
 * (landing-p70-3.test.ts pins them by hash) and were certified on the real model (P71/P73 claim checks); they are held
 * to the places, names and currency rules here, and to the budget and role rule only by report (see BLOCKERS [P89-game]).
 */
const read = (p: string) => readFileSync(resolve(process.cwd(), p), 'utf8');
const landing = new DOMParser().parseFromString(read('apps/web/index.html'), 'text/html');
const games = GAME_PAGES.map((p) => ({ route: p.route, doc: new DOMParser().parseFromString(read(`apps/web/${fileOf(p)}`), 'text/html') }));
const norm = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();
const metas = (d: Document) => [...d.querySelectorAll('meta[content]')].map((m) => m.getAttribute('content') ?? '').join(' \n ') + ' \n ' + d.title;
/** A game page's own words: everything but the game card. */
const pageWords = (d: Document) => { const b = d.body.cloneNode(true) as HTMLElement; b.querySelector('[data-game]')?.remove(); return norm(b.textContent); };
const LANDING_TEXT = `${norm(landing.body.textContent)} \n ${metas(landing)} \n ${LINES.join(' \n ')}`;
const GAME_PAGE_TEXT = games.map(({ doc }) => `${pageWords(doc)} \n ${metas(doc)}`).join(' \n ');
const GAME_CONTENT = GAMES.flatMap((g) => g.chats.flat().flatMap((m) => [m.t, m.sig ?? '', m.why ?? ''])).join(' \n ');
const PUBLIC = `${LANDING_TEXT} \n ${GAME_PAGE_TEXT}`;

const PLACES = /\b(UAE|U\.A\.E|Emirates|Dubai|Abu Dhabi|Sharjah|Ajman|Ras Al Khaimah|Fujairah|Umm Al Quwain|Al Ain|Riyadh|Jeddah|Dammam|Doha|Muscat|Manama|Kuwait|Cairo|Beirut|Amman|Istanbul|London|Paris|Berlin|Munich|Madrid|Rome|Milan|Geneva|Zurich|New York|Singapore|Hong Kong|Mumbai|Delhi|Bangalore|Karachi|Lahore|Dhaka|Saudi|KSA|Qatar|Oman|Bahrain|Egypt|Lebanon|Jordan|Turkey|India|Pakistan|Bangladesh|UK|USA|America|Canada|Germany|France|Spain|Italy|Switzerland|China|Japan|Russia|Australia|Marina|Downtown|JLT|JBR|JVC|Jumeirah|Palm|Deira|Bur Dubai|Business Bay|Mirdif|Arabian Ranches|Al Barsha|Saadiyat|Yas|Reem|Khalifa|Sheikh Zayed|SZR|Al Reem|Al Raha|Middle East|GCC)\b/;
const NAMES = /\b(Sara|Sarah|Aisha|Fatima|Mariam|Noor|Layla|Huda|Hana|Priya|Anita|Neha|Pooja|Sana|Zara|Emma|Olivia|Sophie|Anna|Maria|Laura|Ahmed|Ahmad|Mohammed|Muhammad|Mohamed|Omar|Ali|Hassan|Khalid|Khaled|Yousef|Youssef|Rashid|Faisal|Tariq|Imran|Iqbal|Khan|Rahul|Raj|Rajesh|Amit|Arjun|Vikram|Ravi|Sanjay|John|James|David|Michael|Peter|Paul|Mark|Tom|Chris|Daniel|Alex|Ben|Sam|Max|Jack|Wabil|Bhavesh)\b/;
/** [P96 · owner, Prompt 91, 30 Nov] "'From $22 a month' is the only fixed price that may appear outside the picker." */
const FROM = 'From $22 a month';
const withoutFrom = (s: string) => s.split(FROM).join(' ');
/** Anything that reads as a price: a currency sign or code with a number, or a number priced by the month or year. */
const PRICE = /[$€£₹]\s?\d|\b(AED|USD|EUR|GBP|INR)\s?\d|\d\s?(AED|USD|dollars?|dirhams?)\b|\b\d[\d,.]*\s?(a|per|\/)\s?(month|year|mo|yr)\b/i;
const CURRENCY = /\bAED\b|\bUSD\b|\bEUR\b|\bGBP\b|\bINR\b|\bdirhams?\b|\bdh\b|[$€£₹]|\bfils\b/i;

describe('[P89] copy rules: places and people', () => {
  it('NEGATIVE: no country, city or district name in the landing, the game pages or the game', () => {
    for (const [name, txt] of [['landing', LANDING_TEXT], ['game pages', GAME_PAGE_TEXT], ['game content', GAME_CONTENT]] as const) expect(txt.match(PLACES)?.[0] ?? null, name).toBeNull();
  });
  it('NEGATIVE: no person\'s name in the landing, the game pages or the game', () => {
    for (const [name, txt] of [['landing', LANDING_TEXT], ['game pages', GAME_PAGE_TEXT], ['game content', GAME_CONTENT]] as const) expect(txt.match(NAMES)?.[0] ?? null, name).toBeNull();
  });
  it('the guards catch a planted place and name (they are not vacuous)', () => {
    expect('Lovely view of the Marina'.match(PLACES)?.[0]).toBe('Marina');
    expect('Thanks Sara'.match(NAMES)?.[0]).toBe('Sara');
  });
});

describe('[P89] copy rules: messages, never money (currency only in the pricing section)', () => {
  it('the landing outside its pricing card names no currency; the pricing card holds the one price', () => {
    const outside = landing.body.cloneNode(true) as HTMLElement;
    outside.querySelector('[data-pricing]')!.remove();
    // [P96 · owner, Prompt 91, 30 Nov] moved: outside the card "From $22 a month" is allowed, and nothing else that names money (this allowed nothing at all)
    expect(withoutFrom(norm(outside.textContent)).match(CURRENCY)?.[0] ?? null).toBeNull();
    expect(withoutFrom(metas(landing)).match(CURRENCY)?.[0] ?? null).toBeNull();
    // [P92 · owner, Prompt 89, 28 Nov] moved: the two dollar prices, and nothing else that names money (was the one price, AED 299)
    // [P96 · owner, Prompt 91, 30 Nov] moved: as served the card holds one price, "$49" (10,000 messages a month); this expected ['$69', '$690']
    expect(norm(landing.querySelector('[data-pricing]')!.textContent).match(/\$[\d,.]+/g)).toEqual(['$49']);
    expect(norm(landing.querySelector('[data-pricing]')!.textContent).replace(/\$[\d,.]+/g, '').match(CURRENCY)?.[0] ?? null).toBeNull();
  });
  // [P96 · owner, Prompt 91, 30 Nov] new rule: "'From $22 a month' is the only fixed price that may appear outside the picker."
  it('NEGATIVE: outside the pricing card the only price on a public page is "From $22 a month"', () => {
    const outside = landing.body.cloneNode(true) as HTMLElement;
    outside.querySelector('[data-pricing]')!.remove();
    const attrs = [...outside.querySelectorAll('[alt], [aria-label], [title]')].map((e) => `${e.getAttribute('alt') ?? ''} ${e.getAttribute('aria-label') ?? ''} ${e.getAttribute('title') ?? ''}`).join(' \n ');
    for (const [name, txt] of [['landing', `${norm(outside.textContent)} \n ${attrs}`], ['landing meta', metas(landing)], ['scene lines', LINES.join(' \n ')], ['game pages', GAME_PAGE_TEXT]] as const) {
      expect(withoutFrom(txt).match(PRICE)?.[0] ?? null, name).toBeNull();
      expect(withoutFrom(txt).match(CURRENCY)?.[0] ?? null, name).toBeNull();
    }
    // the old fixed prices are nowhere, the card included
    expect(PUBLIC).not.toMatch(/\$69\b|\$690\b/);
  });
  it('the price guard catches a planted price and lets only the exact "From" line through (it is not vacuous)', () => {
    expect(withoutFrom('Plans. From $22 a month. Start free').match(PRICE)).toBeNull();
    expect(withoutFrom('Plans. From $22 a month. Start free').match(CURRENCY)).toBeNull();
    for (const planted of ['$49 a month', 'From $19 a month', 'From $22 a year', 'from $22 a month', 'only $ 22', 'USD 22', '22 dollars', '49 a month', '490 per year', 'AED 81'])
      expect(withoutFrom(`Plans. ${planted}. Start free`).match(PRICE)?.[0] ?? null, planted).not.toBeNull();
  });
  it('NEGATIVE: the game pages and the game name no currency', () => {
    expect(GAME_PAGE_TEXT.match(CURRENCY)?.[0] ?? null).toBeNull();
    expect(GAME_CONTENT.match(CURRENCY)?.[0] ?? null).toBeNull();
  });
  // [P92 · owner, Prompt 89, 28 Nov] moved: "$69 a month" and "$690 a year", the annual line added back (was AED 299 a month)
  // [P96 · owner, Prompt 91, 30 Nov] moved: the card is the picker: as served, 10,000 messages a month for "$49 a month", with a Monthly / Yearly switch
  // (this expected '$69 a month · or $690 a year' and the fixed line '10,000 messages a month')
  it('the price: the picker starts at 10,000 messages a month for $49 a month, 14 days free with 5,000 messages, no card', () => {
    const card = landing.querySelector('[data-pricing]')!;
    const plan = norm(card.textContent);
    expect(card.hasAttribute('data-picker')).toBe(true);
    expect(card.querySelector<HTMLInputElement>('[data-messages]')!.getAttribute('value')).toBe('10,000');
    expect(norm(card.querySelector('[data-price]')!.textContent)).toBe('$49 a month');
    expect([...card.querySelectorAll('[role="radio"]')].map((b) => [norm(b.textContent), b.getAttribute('aria-checked')])).toEqual([['Monthly', 'true'], ['Yearly 2 months free', 'false']]);
    for (const s of ['messages a month', '$49 a month', 'Not sure? Start with 10,000. You can change it any time.', 'Start free', '14 days free with 5,000 messages. No card.', 'Cancel any time']) expect(plan).toContain(s);
    expect(LANDING_TEXT).toContain('14 days free · No card needed');
  });
  // [P92 · owner, Prompt 89, 28 Nov] moved: the yearly price is verified in production and back on the page, in the pricing card only
  // (this was "no annual price until annual checkout is proven").
  // [P96 · owner, Prompt 91, 30 Nov] moved: the served page states no yearly price at all: it shows only after the visitor chooses Yearly. "Yearly" and
  // "2 months free" are the words in the card's switch, once each (this expected "a year" once, in the card).
  it('NEGATIVE: no yearly price in the served page (Yearly is a choice in the card); no dirham price anywhere in public copy', () => {
    const outside = landing.body.cloneNode(true) as HTMLElement;
    outside.querySelector('[data-pricing]')!.remove();
    expect(`${norm(outside.textContent)} \n ${metas(landing)} \n ${GAME_PAGE_TEXT}`).not.toMatch(/2,990|690|490|a year|per year|annual|yearly|months free/i);
    const card = norm(landing.querySelector('[data-pricing]')!.textContent);
    expect(card.match(/a year|per year|annual/gi)).toBeNull();
    expect(card).not.toMatch(/690|490/);
    expect(card.match(/yearly/gi)).toEqual(['Yearly']);
    expect(card.match(/2 months free/g)).toEqual(['2 months free']);
    expect(`${PUBLIC} \n ${metas(landing)}`).not.toMatch(/\bAED\b|dirham|\b299\b|2,990/i);
  });
});

describe('[P89] copy rules: WhatsApp wording is accurate', () => {
  it('says what Tovira never does, in the owner\'s words', () => {
    expect(LANDING_TEXT).toContain('Tovira never logs in to your WhatsApp, never messages your clients and never replies for you.');
    // [P98 · owner, Prompt 93, 7 Dec] moved: the owner removed the "It only receives" card and the explaining lines under "Different on
    // purpose"; the sentence under the privacy heading stays and carries the rule (this also expected 'You send a chat to
    // Tovira. It never logs in to your WhatsApp and never sends anything as you.' and 'It never logs in, never sends as
    // you and never messages your clients.')
    expect(LANDING_TEXT).not.toContain('You send a chat to Tovira.');
    expect(LANDING_TEXT).not.toContain('It never logs in, never sends as you');
  });
  it('NEGATIVE: never "no connection to WhatsApp" (or "not connected", "never connects")', () => {
    expect(PUBLIC).not.toMatch(/no connection to (your )?WhatsApp|not connected to (your )?WhatsApp|never connects to (your )?WhatsApp/i);
  });
  it('NEGATIVE: no copy tells visitors to send chats to a WhatsApp number (the number is limited to the owner\'s account)', () => {
    expect(PUBLIC).not.toMatch(/WhatsApp number|our number|Tovira's number|\+971|\+1\s?555|send (it|them|the chat|a chat|chats|the file) (to|on) (our|Tovira's|the) WhatsApp|message us on WhatsApp/i);
    expect(LANDING_TEXT).toContain('No. You export a chat and send Tovira the file.');
  });
});

describe('[P89] the owner\'s claim corrections (27 Nov), each pinned both ways', () => {
  const both = (now: string[], never: RegExp) => { for (const s of now) expect(LANDING_TEXT, s).toContain(s); expect(PUBLIC.match(never)?.[0] ?? null).toBeNull(); };
  // [P104 · owner, 23 Dec] Pin moved: "apply your landing-copy-proposal.md so the page no longer says chat only or turns away recorded calls."
  // (this expected "Tovira reads the chat"; the banned wordings are unchanged)
  it('1. reading: "Tovira reads it. Months of history, in minutes." (a chatter filter runs first; the limit is 3,000 messages)', () => {
    both(['Tovira reads it', 'Months of history, in minutes.'], /reads every line|Years of history|every message you've ever/i);
  });
  it('2. going quiet: 30 days (the alert\'s threshold), and their last message (not what they asked)', () => {
    both(['No reply in 30 days', 'Their last message: "When is the handover?"'], /No reply in 1\d days|Last thing they asked/i);
  });
  // [P98 · owner, Prompt 93, 7 Dec] moved: one card, in "Nothing gets missed" (the privacy section's second receipt card is removed; this
  // expected both lines twice)
  it('3. receipts: "Proof for what it catches", on the one card (no "every detail has a receipt")', () => {
    expect(LANDING_TEXT.split('Proof for what it catches').length - 1).toBe(1);
    expect(LANDING_TEXT.split('Every promise and detail links to the message, or voice note, it came from.').length - 1).toBe(1);
    both([], /Every detail has (a receipt|proof)|Each one links to the exact message/i);
  });
  // [P98 · owner, Prompt 93, 7 Dec] moved: the "What Tovira does" section is deleted, so the corrected lines 4 and 5 are no longer on the
  // page (this expected 'Finds it in one tap', 'Missed promises, deals at risk, clients going quiet.' and 'Talk after a
  // meeting. Tovira writes it up under that client.'). The false wordings stay banned.
  it('4. Find: never "finds anything" or "ask anything" (the corrected card went with "What Tovira does")', () => {
    both([], /Finds anything|who wants what|ask (it )?anything/i);
    expect(LANDING_TEXT).not.toContain('Finds it in one tap');
  });
  it('5. voice notes: never "Tovira files it" (the corrected card went with "What Tovira does"); the step still says "Or record a voice note."', () => {
    both(['Or record a voice note.'], /Tovira files it\.|files it for you|sorts it (into|to) the right client/i);
    expect(LANDING_TEXT).not.toContain('Works with voice notes');
  });
  it('6. timing: the brief is ready; nothing promises an alert or a push', () => {
    both(['Your brief is ready before the meeting', 'Open it and walk in prepared.', 'Then has it ready before the meeting.'], /speaks up in time|Before the meeting, not after|hands it to you|brings it up|\bpush(es|ed)?\b|\bnotif|\balerts?\b|remind(s|er)|\bpings?\b/i);
  });
  // [P107 · owner, Prompt 100, 24 Dec] moved: the card says what the claim check returns, "At the beach every weekend." (this pinned 'Loves the beach. Every weekend.')
  it('7. the caught card: "At the beach every weekend." (nothing the message did not say)', () => {
    both(['At the beach every weekend.'], /with the kids|Loves the beach\. Every weekend/i);
  });
  it('8. the trial: 14 days free with 5,000 messages, no card (not the plan\'s 10,000)', () => {
    both(['14 days free with 5,000 messages. No card.'], /14 days free,? no card(?! needed)|10,000 messages free/i);
  });
  // [P104 · owner, 23 Dec] Pin moved: "apply your landing-copy-proposal.md so the page no longer says chat only or turns away recorded calls."
  // (this expected the step "Export a chat"; the banned wording is unchanged)
  it('9. no "send it to our WhatsApp number" while the number is limited (see the WhatsApp rules above)', () => {
    both(['Send it in'], /WhatsApp number/i);
  });
  // [P104 · owner, 23 Dec] Pin moved: "apply your landing-copy-proposal.md so the page no longer says chat only or turns away recorded calls."
  // (this expected "Tovira only sees the chats you send."; the banned wordings are unchanged)
  it('the "Different on purpose" claims, as checked on 27 Nov (the daily digest is real; Tovira only sees what it is sent)', () => {
    // [P98 · owner, Prompt 93, 7 Dec] moved: the explaining lines under each statement are removed (this also expected 'Every day it tells you
    // what needs your attention.')
    both(['AI chatbots wait to be asked. Tovira speaks first.', 'Tovira only sees what you send it.'], /reads all your chats|connects to your inbox/i);
    expect(LANDING_TEXT).not.toContain('Every day it tells you what needs your attention.');
  });
});

describe('[P89] nothing shown as caught contains a word that isn\'t in the message shown', () => {
  const words = (s: string) => s.toLowerCase().replace(/[^a-z0-9' ]/g, ' ').split(/\s+/).filter(Boolean);
  // [P107 · owner, Prompt 100, 24 Dec] moved: the card no longer says "loves", so no word is outside the message (this expected ['loves'], the wording of 27 Nov)
  it('the scene: every word of the caught card is a word of the marked message', () => {
    const said = new Set(words(norm(landing.getElementById('big')!.textContent)));
    const caught = words(norm(landing.querySelector('#b4 .card strong')!.textContent));
    const extra = caught.filter((w) => !said.has(w));
    expect(extra).toEqual([]);
  });
  it('the receipt card shows a quote and no caught line beside it; the briefs show no quote beside them', () => {
    const receipt = [...landing.querySelectorAll('.t2-card')].find((c) => norm(c.textContent).startsWith('RECEIPT'))!;
    expect(norm(receipt.textContent)).toContain('"We\'d need it before September."');
    for (const brief of [landing.querySelector('.brief')!, [...landing.querySelectorAll('.t2-card')].find((c) => norm(c.textContent).startsWith('BEFORE YOUR 3PM'))!]) expect(norm(brief.textContent)).not.toMatch(/"/);
  });
});

describe('[P89] no bare budget and no decision-maker named only by role (until the next certification covers them)', () => {
  const RULE = /\bbudgets?\b|family office|who (really )?decides|makes the call|\b(CFO|CEO|COO|MD|boss|board|director|husband|wife|partner|manager|owner)\b[^.]{0,40}\b(decides?|signs?( off)?|sets|approves|makes)\b/i;
  it('NEGATIVE: none on the landing (its examples, its cards, the scene, its background lines) or the game pages\' own words', () => {
    expect(LANDING_TEXT.match(RULE)?.[0] ?? null).toBeNull();
    expect(GAME_PAGE_TEXT.match(RULE)?.[0] ?? null).toBeNull();
  });
  it('the brief examples are the owner\'s three, everywhere', () => {
    // [P107 · owner, Prompt 100, 24 Dec] moved: a brief line must be something the page's own chat says and the claim check catches 3 runs of 3 (this
    // pinned 'Wants a sea view', which no message said, and 'Decides before September')
    const three = ['At the beach every weekend', 'Needs it before September', 'Worried about the service charge'];
    expect(LANDING_TEXT).not.toMatch(/sea view|Decides before September/i);
    expect([...landing.querySelectorAll('.brief li')].map((l) => norm(l.textContent))).toEqual(three);
    const card = [...landing.querySelectorAll('.t2-card')].find((c) => norm(c.textContent).startsWith('BEFORE YOUR 3PM'))!;
    expect([...card.querySelectorAll('span')].map((l) => norm(l.textContent))).toEqual(three);
    // [P98 · owner, Prompt 93, 7 Dec] moved: the "Catches the details" card went with "What Tovira does" (this expected 'What they love, their
    // deadline, what worries them.')
    expect(LANDING_TEXT).not.toContain('What they love, their deadline, what worries them.');
  });
  it('the guard catches the old examples (it is not vacuous)', () => {
    for (const old of ['The family office sets the budget', 'Budget set by the family office', 'What they love, their budget, their deadline, who decides.', 'The CFO really decides', 'Husband signs off over 3M']) expect(old.match(RULE), old).not.toBeNull();
  });
});

describe('[P89] no competitor named anywhere public', () => {
  it('NEGATIVE: no CRM, chatbot or notetaker brand on the landing or the game pages', () => {
    expect(PUBLIC.match(/ChatGPT|OpenAI|Claude|Gemini|Copilot|Perplexity|Salesforce|HubSpot|Zoho|Pipedrive|Monday\.com|Otter|Fireflies|Gong|Fathom|Notion|Superhuman/i)?.[0] ?? null).toBeNull();
  });
});

/**
 * [P98 · owner, Prompt 93, 7 Dec] The /install page (the home screen guide) passes the same rules: "No country, city or
 * person named", no currency, no competitor, no em-dash, no domain we do not own. Its one line about notifications
 * ("On iPhone, notifications only work once Tovira is on your home screen.") is the owner's and states a condition of
 * the phone, not a promise that Tovira will alert anyone; the landing's "nothing promises an alert or a push" rule
 * (correction 6) still covers the landing and the game pages. Browsers and phones are named because the steps need them.
 */
describe('[P98] copy rules: the /install page', () => {
  const doc = new DOMParser().parseFromString(read('apps/web/install/index.html'), 'text/html');
  const pics = [...doc.querySelectorAll('svg[aria-label]')].map((s) => s.getAttribute('aria-label') ?? '').join(' \n ');
  const INSTALL_TEXT = `${norm(doc.body.textContent)} \n ${metas(doc)} \n ${pics}`;
  it('NEGATIVE: no country, city or district, no person\'s name', () => {
    expect(INSTALL_TEXT.match(PLACES)?.[0] ?? null).toBeNull();
    expect(INSTALL_TEXT.match(NAMES)?.[0] ?? null).toBeNull();
  });
  it('NEGATIVE: no price or currency, no competitor, no em-dash, no domain we do not own', () => {
    expect(INSTALL_TEXT.match(CURRENCY)?.[0] ?? null).toBeNull();
    expect(INSTALL_TEXT.match(PRICE)?.[0] ?? null).toBeNull();
    expect(INSTALL_TEXT.match(/ChatGPT|OpenAI|Claude|Gemini|Copilot|Perplexity|Salesforce|HubSpot|Zoho|Pipedrive|Monday\.com|Otter|Fireflies|Gong|Fathom|Notion|Superhuman/i)?.[0] ?? null).toBeNull();
    expect(read('apps/web/install/index.html')).not.toMatch(/—|tovira\.com/);
  });
  it('NEGATIVE: it promises no alert: the only mention of notifications is the one condition for iPhone', () => {
    const said = INSTALL_TEXT.match(/[^.\n]*\b(notif\w*|alerts?|push\w*|remind\w*)\b[^.\n]*\./gi) ?? [];
    expect(said.map((s) => s.trim())).toEqual(['On iPhone, notifications only work once Tovira is on your home screen.']);
  });
  it('the wording rules of the brand: no "insight", "AI-powered", "leverage", no exclamation mark', () => {
    expect(INSTALL_TEXT).not.toMatch(/insight|AI-powered|leverage|data point|churn|!/i);
  });
});
