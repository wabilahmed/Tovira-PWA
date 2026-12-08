// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * [P38 · owner, 21 Oct] The unnumbered paragraph under 6.9 ("You can buy additional usage at any time. …
 * non-refundable once any of it has been used.") is gone — it contradicted 6.10 ("can't be refunded"). 6.9 and
 * 6.10 are untouched, and exactly one clause speaks about refunding extra usage: 6.10.
 *
 * [P99 · owner, Prompt 92, 8 Dec] Pins moved: the owner published the corrected Terms, so 6.9 is "Your messages" and
 * 6.10 is "Packs" (messages, not "extra usage"). The rule this test guards still holds on the live page: exactly one
 * clause speaks about refunding a pack, 6.10, and the removed paragraph stays gone. The 21 October wording of 6.9 and
 * 6.10 is checked in the archive, where it is frozen.
 */
const archived = readFileSync(resolve(process.cwd(), 'legal-archive/2026-10-21/terms.html'), 'utf8');
const html = readFileSync(resolve(process.cwd(), 'apps/web/terms/index.html'), 'utf8');
const paragraphs = [...html.matchAll(/<p>([\s\S]*?)<\/p>/g)].map((m) => m[1]!.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim());

describe('[P38] Terms: one rule for refunding extra usage', () => {
  it('the paragraph under 6.9 is absent', () => {
    expect(html).not.toContain('You can buy additional usage at any time.');
    expect(html).not.toContain('non-refundable once any of it has been used');
  });

  it('exactly one clause mentions refunds of a pack: 6.10', () => {
    const packRefund = paragraphs.filter((p) => /refund/i.test(p) && /\bpack\b/i.test(p) && !/^13\.4 /.test(p)); // 13.4 is about closing an account
    expect(packRefund).toHaveLength(1);
    expect(packRefund[0]).toMatch(/^6\.10 Packs\. Messages you buy as a one-time pack don't expire/);
    expect(paragraphs.some((p) => /(extra|additional) usage/i.test(p))).toBe(false);
  });

  it('6.9 and 6.10 of the 21 October version are unchanged in the archive', () => {
    expect(archived).toContain('<p><strong>6.9 Usage allowance.</strong> Your subscription includes a monthly allowance of AI processing, shown in the app as a percentage.');
    expect(archived).toContain("<p><strong>6.10</strong> Extra usage you buy doesn't expire while your account exists. It is used only after your monthly allowance, works only while you have an active subscription, can't be refunded or exchanged for cash, and is lost if you delete your account.</p>");
  });

  it('the 2026-10-21 version says it was last updated on 21 October 2026', () => {
    // [P71-L · owner] the live page moved to 2026-11-17; the 21 October text stays frozen in the archive
    expect(readFileSync(resolve(process.cwd(), 'legal-archive/2026-10-21/terms.html'), 'utf8')).toContain('Last updated: 21 October 2026 · Version 2026-10-21');
  });
});
