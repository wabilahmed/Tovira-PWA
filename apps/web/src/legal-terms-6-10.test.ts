// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * [P37 · owner, 20 Oct] The lawyer-verified extra-usage sentence was clause 6.10 of the Terms, word for word.
 *
 * [P99 · owner, Prompt 92, 8 Dec] Pin moved. The owner published the corrected Terms: 6.10 is now "Packs", his chosen
 * draft, which keeps the verified sentence's four limits (used only after the plan's messages, only while subscribed,
 * no refund or cash, lost when the account is deleted) and adds that pack messages carry over and that the price is
 * shown before buying. The old sentence stays frozen in the archive (2026-10-20 to 2026-11-17). Not one character of
 * the new sentence may change without the owner.
 */
const OLD_SENTENCE = "Extra usage you buy doesn't expire while your account exists. It is used only after your monthly allowance, works only while you have an active subscription, can't be refunded or exchanged for cash, and is lost if you delete your account.";
const SENTENCE = "Messages you buy as a one-time pack don't expire while your account exists and carry over from month to month. They are used only after your plan messages for the month, work only while you have an active subscription, can't be refunded or exchanged for cash, and are lost if you delete your account. The price of each pack is shown before you buy it.";
const html = readFileSync(resolve(process.cwd(), 'apps/web/terms/index.html'), 'utf8');
const text = (h: string) => h.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();

describe('[P37, P99] Terms 6.10: the packs sentence, verbatim', () => {
  it('is in the rendered Terms exactly, as clause 6.10', () => {
    expect(text(html)).toContain(`6.10 Packs. ${SENTENCE}`);
    expect(html).toContain(`<p><strong>6.10 Packs.</strong> ${SENTENCE}</p>`);
    expect(text(html)).not.toContain('Extra usage you buy');
    // the verified sentence it replaces is still on file, word for word
    expect(text(readFileSync(resolve(process.cwd(), 'legal-archive/2026-11-17/terms.html'), 'utf8'))).toContain(`6.10 ${OLD_SENTENCE}`);
  });

  it('sits in "6. Price and payment", after 6.9 and before section 7', () => {
    const six = html.indexOf('<h2>6. Price and payment</h2>');
    const nine = html.indexOf('<strong>6.9 Your messages.</strong>'); // [P99] was "6.9 Usage allowance."
    const ten = html.indexOf('<strong>6.10 Packs.</strong>');
    const seven = html.indexOf('<h2>7. Limits and availability</h2>');
    expect(six).toBeGreaterThan(-1);
    expect(six < nine && nine < ten && ten < seven).toBe(true);
  });

  // [P38] The Terms changed again on 21 Oct (the contradicting paragraph under 6.9 removed), so the page's date
  // moved on; 6.10 itself is still pinned above, and the current date by legal-terms-p38.test.ts.
  it('the page carries a dated version marker no earlier than 6.10 (20 October 2026)', () => {
    const v = /data-doc-version="(\d{4}-\d{2}-\d{2})"/.exec(html)?.[1] ?? '';
    expect(v >= '2026-10-20').toBe(true);
  });
});
