// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PRIVACY_VERSION, TERMS_VERSION } from '../../api/src/services/legal/versions.js';

/**
 * [P71-T · owner] The lawyer-approved line, word for word, straight after "We keep anonymous statistics about how the
 * product is used.": "We count anonymous game interactions to improve the page." Only that line changes in the
 * wording; the version moves to 2026-11-16 by the legal-archive process (the outgoing 2026-10-27 text was already
 * frozen; the new one is frozen too). Terms are untouched. Bumping the version asks no one to re-accept: it is only
 * recorded when someone accepts.
 * [P75 · owner] Privacy moved on to 2026-11-18 (the lawyer-approved WhatsApp line, legal-privacy-p75.test.ts). These
 * pins now read the 2026-11-16 wording from its archive, which is what they always meant: that version's text.
 */
const LINE = 'We count anonymous game interactions to improve the page.';
const read = (p: string) => readFileSync(resolve(process.cwd(), p), 'utf8');
const bodyText = (html: string) => new DOMParser().parseFromString(html, 'text/html').body.textContent!.replace(/\s+/g, ' ').trim();

describe('[P71-T] the Privacy page names the game counts', () => {
  const page = read('legal-archive/2026-11-16/privacy.html'); // [P75] the 2026-11-16 wording, frozen
  it('has the line, word for word, straight after the anonymous-statistics sentence', () => {
    expect(bodyText(page)).toContain(`We keep anonymous statistics about how the product is used. ${LINE} Your conversations are kept`);
    expect(page.split(LINE)).toHaveLength(2); // once
  });
  it('is version 2026-11-16, last updated 16 November 2026; the Terms version is unchanged', () => {
    expect(PRIVACY_VERSION).toBe('2026-11-18'); // [P75 · owner] moved on; 2026-11-16 is archived
    expect(page).toContain('data-doc-version="2026-11-16">Last updated: 16 November 2026 · Version 2026-11-16</p>');
    expect(TERMS_VERSION).toBe('2026-12-23') /* [P104 · owner, 23 Dec: Terms 6.9 now says never less than two messages, version 2026-12-23] [P99 · owner, Prompt 92] the Terms moved on (the corrected pricing clauses), and again on 22 Dec [P101 · owner, Prompt 96: the counting sentence in 6.9]; Privacy did not */; // [P71-L · owner] the Terms moved on separately (AI-generated information)
  });
  it('only that line (and the date and version) changed from the 2026-10-27 wording, which stays archived', () => {
    const before = read('legal-archive/2026-10-27/privacy.html');
    expect(before).not.toContain(LINE);
    const strip = (t: string) => t.replace(` ${LINE}`, '').replace(/Last updated: [^·]+· Version [\d-]+/, 'STAMP');
    expect(strip(bodyText(page))).toBe(strip(bodyText(before)));
  });
  it('the new wording is frozen in legal-archive/2026-11-16', () => {
    // [P75 · owner] the live page has moved on by exactly one line: the archive is the live text without it
    const live = bodyText(read('apps/web/privacy/index.html'));
    const withoutP75 = live.replace(/ When you request beta access, we ask for your WhatsApp number\.[^]*?before they reach us\./, '');
    const stamp = (t: string) => t.replace(/Last updated: [^·]+· Version [\d-]+/, 'STAMP');
    expect(stamp(bodyText(page))).toBe(stamp(withoutP75));
  });
});
