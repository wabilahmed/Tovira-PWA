// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PRIVACY_VERSION, TERMS_VERSION } from '../../api/src/services/legal/versions.js';

/**
 * [P99 · owner, Prompt 92, 8 Dec 2026] "Publish the corrected Terms." The owner's decisions, clause by clause:
 * the price is per message in US dollars (6.1, 6.3), the trial states its 5,000 messages (6.2), "Payments are not
 * refunded, unless the law requires a refund." (6.5), the plan-change and message rules (6.6, 6.7, 6.9 to 6.13, 13.4),
 * and the liability floor is USD 19 (11.4). 13.3 and the consumer-rights clauses 11.1, 14.3 and 15.8 stay exactly as
 * they were. 7.1 was also changed (found, not asked: the new daily limits made "briefs ... always continue to work"
 * untrue; reported to the owner). The outgoing 2026-11-17 text stays in the archive.
 *
 * [P99 follow-up · owner, 8 Dec] 6.5 now ends "Payments are not refunded, except as set out in clause 13.3 or where the
 * law requires a refund." (the first sentence read against 13.3, which gives a refund). The version moved to 2026-12-09:
 * 2026-12-08 was published for a few hours on 8 December with the first sentence and stays frozen in the archive, so a
 * second wording could not carry the same identifier.
 */
const read = (p: string) => readFileSync(resolve(process.cwd(), p), 'utf8');
const clean = (s: string) => s.replace(/\s+/g, ' ').trim();
const blocks = (html: string): string[] =>
  [...new DOMParser().parseFromString(html, 'text/html').querySelectorAll('main h1, main h2, main p, main li')].map((e) => clean(e.textContent!));
const STAMP = /^Last updated: [^·]+· Version [\d-]+$/;

const page = read('apps/web/terms/index.html');
const live = blocks(page);
const before = blocks(read('legal-archive/2026-11-17/terms.html'));

const SIX_NINE_TO_THIRTEEN = [
  // [P104 · owner, 23 Dec] Pin moved: "every email thread, call transcript, typed note and voice note uses at least 2 messages."
  '6.9 Your messages. Your subscription gives you the number of messages you chose, every month. We count the messages in a chat you import, after Tovira has removed the chatter it does not read. For everything else Tovira reads for you (a note you type, a voice note you record, an email or a call transcript you add), we count one message for every 140 characters of the text Tovira reads, rounded up, and never less than two messages. For a voice note we count the characters of its transcript. One item can use at most 3,000 messages.',
  'Plan messages are for the current month only. Any you have not used are lost when the month ends and do not carry over to the next month. On a monthly plan your messages refill at each renewal. On a yearly plan they refill every month on the same day of the month as your original payment.',
  'When your plan messages for the month are used up, Tovira uses any pack messages you have (6.10). When those are used up too, Tovira reads nothing new until your messages refill, until you raise your number (6.11, 6.12) or until you buy a pack. Until then a chat cannot be imported, and voice notes and notes you add are saved and are read once you have messages again. Everything else keeps working, including viewing and exporting your data.',
  "6.10 Packs. Messages you buy as a one-time pack don't expire while your account exists and carry over from month to month. They are used only after your plan messages for the month, work only while you have an active subscription, can't be refunded or exchanged for cash, and are lost if you delete your account. The price of each pack is shown before you buy it.",
  '6.11 Changing your number of messages on a monthly plan. You can raise or lower your number at any time from your account. If you raise it, you choose when it starts:',
  '(a) Start now. We charge you straight away the full difference between the new monthly price and your current monthly price. The amount is not reduced for the days of the month that have already passed. The extra messages are added when the payment succeeds and, like all plan messages, are for the current month only. Your renewal date does not move. From your next renewal you pay the new monthly price.',
  '(b) Start next month. We charge nothing now. Your new number and your new price start at your next renewal.',
  'If you lower it, the current month stays as it is. Your lower number and lower price start at your next renewal. If a payment under (a) fails, nothing changes.',
  '6.12 Changing your number of messages on a yearly plan. If you raise your number, we charge you straight away the difference between the new yearly price and your current yearly price, for the months left in your year only. If you choose Start now, the current month counts as a month left and the extra messages are added when the payment succeeds. If you choose Start next month, you are still charged straight away, the months left are counted from your next monthly refill, and the extra messages start then. Your renewal date does not move. If the payment fails, nothing changes. If you lower your number, the rest of your year stays as it is. Your lower number and lower price start at your yearly renewal.',
  '6.13 Switching between monthly and yearly. On a monthly plan you can change only to another monthly number, and on a yearly plan only to another yearly number, except as follows. You can switch from monthly to yearly at any time. The switch happens at the end of your current month, at the same number of messages, and you are charged the yearly price then; that day becomes your yearly renewal date. You can switch from yearly to monthly only when your year ends.',
];
/** Every block that changed, by the start of the 2026-11-17 block it replaces. */
const CHANGED: Array<[RegExp, string[]]> = [
  [/^6\.1 Tovira costs/, ['6.1 Price. You choose how many messages you want each month: any multiple of 100, from 1,000 to 50,000. On a monthly plan the price is USD 19.00 a month plus USD 0.30 for every 100 messages. On a yearly plan the price is USD 190.00 a year plus USD 3.00 for every 100 messages in your monthly number, and you get the same number of messages every month for twelve months. For example, 10,000 messages cost USD 49.00 a month on a monthly plan, or USD 490.00 a year on a yearly plan. Prices are charged in US dollars. If you need more than 50,000 messages a month, write to hello@tovira.io.']],
  [/^6\.2 Trial\./, ["6.2 Trial. New accounts receive a 14-day free trial. No card is needed to start it. You must verify your email address before Tovira will process your conversations; until then, anything you capture is saved and waits. A free trial does not reduce anyone's privacy rights: everything in the Privacy Policy applies from your first upload. Trials include 5,000 messages; if you use them all, capture, export and deletion keep working and processing resumes when you subscribe. When the trial ends, you will need to add a card and subscribe to keep processing."]],
  [/^6\.3 Payment/, ['6.3 Payment is by card through Stripe, charged in US dollars. Subscriptions renew automatically until you cancel, on the same date and at the same time as your original payment: monthly plans each month, yearly plans each year. Changing your number of messages does not move your renewal date. You authorise us to charge your card for each renewal, for any change to your plan that you choose to start straight away, and for any pack of messages you buy.']],
  [/^6\.5 Cancellation\./, ['6.5 Cancellation and refunds. You may cancel at any time from your account. Access continues until the end of the period you have paid for, and on a yearly plan your messages keep refilling each month until the year ends. If you cancel, any change you had set for your next renewal does not happen. Payments are not refunded, except as set out in clause 13.3 or where the law requires a refund.']],
  [/^6\.6 Price changes\./, ["6.6 Price changes. We may change the prices in 6.1 on at least 30 days' notice. A new price applies only from your next renewal, and you may cancel before the new amount is charged. A change you make to your own number of messages is not a price change under this clause; 6.11 and 6.12 say when you are charged for it."]],
  [/^If your subscription ends this way/, ['If your subscription ends this way, we keep your data for 90 days so your account can be restored, then delete it. We will email you 30 days and 7 days before we do.', 'This clause is about a renewal payment. If a payment for a change to your plan or for a pack of messages fails, nothing changes: your plan, your messages and your renewal date stay as they were, and nothing is paused.']],
  [/^6\.9 Usage allowance\./, SIX_NINE_TO_THIRTEEN],
  [/^6\.10 Extra usage/, []],
  [/^7\.1 Limits\./, ['7.1 Limits. We apply processing limits to protect reliability and to prevent misuse. These include a daily limit on drafting follow-ups and on opening briefs, which resets the next day. When a limit is reached, deferrable work is queued rather than refused where that is possible. Capture, export and deletion always continue to work.']],
  [/^11\.4 Cap\./, ['11.4 Cap. Subject to 11.1, our total aggregate liability to you arising out of or in connection with these Terms and the service, in any twelve-month period, whatever the cause, is limited to the total amount you paid us in that period, or USD 19, whichever is greater.']],
  [/^13\.4 /, ['13.4 If you close your account, everything is deleted immediately and cannot be recovered. Export your data first — export works right up to the moment you delete. If you close your account, you lose the rest of the period you paid for and any pack messages, and nothing is refunded unless the law requires a refund (6.5). If we close your account under 13.2 or 13.3, we will give you the chance to export before closure wherever practical.']],
];

// [P101 · owner, Prompt 96, 22 Dec] pins moved: the owner replaced the sentence "Every voice note you record and every
// note you type counts as one message." in 6.9 with the new counting rule, and the version moved to 2026-12-22. Every
// other word pinned here is unchanged (see legal-terms-p101.test.ts for the one-sentence difference).
// [P104 · owner, 23 Dec: Terms 6.9 now says never less than two messages, version 2026-12-23] Pins moved: the version line, and the archive that freezes the live page.
describe('[P99-D] the corrected Terms, version 2026-12-09, as amended on 2026-12-22 and 2026-12-23', () => {
  it('is version 2026-12-23, last updated 23 December 2026; the Privacy Policy is unchanged', () => {
    expect(TERMS_VERSION).toBe('2026-12-23');
    expect(page).toContain('data-doc-version="2026-12-23">Last updated: 23 December 2026 · Version 2026-12-23</p>');
    expect(PRIVACY_VERSION).toBe('2026-11-18');
    expect(read('apps/web/privacy/index.html')).toContain('Version 2026-11-18');
  });

  it('every changed clause reads as decided, and EVERYTHING else is the 2026-11-17 wording, word for word', () => {
    const used = new Set<number>();
    const expected = before.flatMap((b) => {
      const i = CHANGED.findIndex(([re]) => re.test(b));
      if (i < 0) return [STAMP.test(b) ? 'STAMP' : b];
      used.add(i);
      return CHANGED[i]![1];
    });
    expect(used.size).toBe(CHANGED.length); // every listed change found its old clause
    expect(live.map((b) => (STAMP.test(b) ? 'STAMP' : b))).toEqual(expected);
  });

  it('the price: per message, in US dollars, 1,000 to 50,000 in steps of 100, above that contact us (6.1, 6.3)', () => {
    const t = live.join(' ');
    for (const s of ['USD 19.00 a month plus USD 0.30 for every 100 messages', 'USD 190.00 a year plus USD 3.00 for every 100 messages', 'any multiple of 100, from 1,000 to 50,000', 'Prices are charged in US dollars.', 'If you need more than 50,000 messages a month, write to hello@tovira.io.', 'charged in US dollars']) expect(t).toContain(s);
  });
  it('the trial: 14 days, 5,000 messages, no card (6.2)', () => {
    const c = live.find((b) => b.startsWith('6.2 Trial.'))!;
    for (const s of ['14-day free trial', 'No card is needed to start it.', 'Trials include 5,000 messages']) expect(c).toContain(s);
  });
  it('refunds: the owner\'s sentence, word for word, and the 7-day refund is gone (6.5)', () => {
    const c = live.find((b) => b.startsWith('6.5 '))!;
    expect(c.endsWith('Payments are not refunded, except as set out in clause 13.3 or where the law requires a refund.')).toBe(true);
    expect(c).not.toContain('unless the law requires a refund'); // the first sentence, which read against 13.3
    expect(live.join(' ')).not.toMatch(/within 7 days of being charged|no questions asked|do not generally refund/);
  });
  it('the message rules are all stated', () => {
    const t = live.join(' ');
    for (const s of [
      'do not carry over to the next month', // plan messages
      'carry over from month to month', 'They are used only after your plan messages for the month', // packs
      '(a) Start now. We charge you straight away the full difference', 'The extra messages are added when the payment succeeds', 'Your renewal date does not move.', '(b) Start next month.', // raising
      'If you lower it, the current month stays as it is. Your lower number and lower price start at your next renewal.', // lowering
      'for the months left in your year only', 'Your lower number and lower price start at your yearly renewal.', // yearly
      'The switch happens at the end of your current month', // monthly to yearly
      'You can switch from yearly to monthly only when your year ends.',
      // [P104 · owner, 23 Dec] Pin moved: "every email thread, call transcript, typed note and voice note uses at least 2 messages."
      'For everything else Tovira reads for you (a note you type, a voice note you record, an email or a call transcript you add), we count one message for every 140 characters of the text Tovira reads, rounded up, and never less than two messages. For a voice note we count the characters of its transcript. One item can use at most 3,000 messages.',
    ]) expect(t, s).toContain(s);
  });
  it('the liability floor is USD 19 (11.4)', () => {
    expect(live.find((b) => b.startsWith('11.4 Cap.'))!).toContain('or USD 19, whichever is greater.');
  });
  it('kept exactly: 13.3 (a refund if we close an account without cause) and the consumer-rights clauses 11.1, 14.3 and 15.8', () => {
    for (const start of ['11.1 ', '13.3 ', '14.3 ', '15.8 ']) {
      const was = before.find((b) => b.startsWith(start))!;
      expect(was, start).toBeTruthy();
      expect(live).toContain(was);
    }
    expect(live.find((b) => b.startsWith('13.3 '))).toBe("13.3 We may terminate these Terms for any reason on 30 days' notice, in which case we will refund any prepaid fees for the period after termination.");
  });
  it('NEGATIVE: no AED 299, USD 69, USD 690, AI allowance, percentage or cost cap anywhere', () => {
    const t = live.join(' ');
    for (const re of [/\bAED\b/, /\b299\b/, /2,990/, /USD 69\b/, /\b690\b/, /\$/, /allowance/i, /percentage/i, /extra usage/i, /spending limit|cost cap|cost limit|protect reliability and cost/i]) expect(t).not.toMatch(re);
  });
  it('NEGATIVE: the new wording has no long dash, and names no country, city or person beyond what was already there', () => {
    const fresh = CHANGED.flatMap(([, now]) => now).filter((b) => !before.includes(b) && !b.startsWith('13.4 ')); // 13.4 keeps the dash of its approved sentence
    expect(fresh.length).toBeGreaterThan(15);
    for (const b of fresh) expect(b).not.toMatch(/[—–]/);
    const places = /UAE|Emirates|Dubai|Ras Al Khaimah|RAKEZ|Prospera|India|Stripe/g;
    const count = (bs: string[]) => (bs.join(' ').match(places) ?? []).length;
    expect(count(live)).toBeLessThanOrEqual(count(before));
  });
  it('the sections still run 1 to 16, and clause 6 runs 6.1 to 6.13 with no 6.14', () => {
    const numbered = live.filter((b) => /^6\.\d+ /.test(b)).map((b) => b.split(' ')[0]);
    expect(numbered).toEqual(['6.1', '6.2', '6.3', '6.4', '6.5', '6.6', '6.7', '6.8', '6.9', '6.10', '6.11', '6.12', '6.13']);
    expect(live.filter((b) => /^\d+\. /.test(b))).toHaveLength(16);
  });
  it('the new wording is frozen in legal-archive/2026-12-23; 2026-12-08 differs from 2026-12-09 only in 6.5 and the version line', () => {
    expect(blocks(read('legal-archive/2026-12-23/terms.html'))).toEqual(live);
    const v1208 = blocks(read('legal-archive/2026-12-08/terms.html'));
    expect(read('legal-archive/2026-12-08/terms.html')).toContain('Version 2026-12-08');
    const v1209 = blocks(read('legal-archive/2026-12-09/terms.html')); // [P101] the 9 December text now lives in the archive
    const differ = v1209.map((b, i) => [b, v1208[i]] as const).filter(([a, b]) => a !== b);
    expect(v1208).toHaveLength(v1209.length);
    expect(differ.map(([a]) => a.slice(0, 12))).toEqual(['Last updated', '6.5 Cancella']);
    expect(differ[1]![1]!.endsWith('Payments are not refunded, unless the law requires a refund.')).toBe(true);
    expect(read('legal-archive/2026-11-17/terms.html')).toContain('Version 2026-11-17');
  });
});
