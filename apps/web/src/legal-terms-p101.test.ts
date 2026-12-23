// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { TERMS_VERSION } from '../../api/src/services/legal/versions.js';

/**
 * [P101 · owner, Prompt 96, 22 Dec 2026] "PUBLISH: correct the Terms clause that says every voice note and typed note
 * counts as one message, to state the counting rule in plain words. Bump the version. Do not force re-acceptance."
 * One sentence of 6.9 changed, and the version line. Nothing else. The outgoing 2026-12-09 text stays in the archive.
 */
const read = (p: string) => readFileSync(resolve(process.cwd(), p), 'utf8');
const clean = (s: string) => s.replace(/\s+/g, ' ').trim();
const blocks = (html: string): string[] =>
  [...new DOMParser().parseFromString(html, 'text/html').querySelectorAll('main h1, main h2, main p, main li')].map((e) => clean(e.textContent!));
// [P104 · owner, 23 Dec: Terms 6.9 now says never less than two messages, version 2026-12-23] Pin moved: 2026-12-22 is no longer the live page, so this reads its frozen copy.
const PAGE_1222 = 'legal-archive/2026-12-22/terms.html';
const live = blocks(read(PAGE_1222));
const before = blocks(read('legal-archive/2026-12-09/terms.html'));

describe('[P101] the Terms, version 2026-12-22', () => {
  it('6.9 states the counting rule in plain words', () => {
    const six9 = live.find((b) => b.startsWith('6.9 Your messages.'))!;
    expect(six9).toBe('6.9 Your messages. Your subscription gives you the number of messages you chose, every month. We count the messages in a chat you import, after Tovira has removed the chatter it does not read. For everything else Tovira reads for you (a note you type, a voice note you record, an email or a call transcript you add), we count one message for every 140 characters of the text Tovira reads, rounded up, and never less than one message. For a voice note we count the characters of its transcript. One item can use at most 3,000 messages.');
  });
  it('NEGATIVE: the page no longer says a note counts as one message', () => {
    expect(live.join(' ')).not.toMatch(/counts as one message/);
  });
  it('NEGATIVE: nothing else changed: only that block and the version line differ from 2026-12-09', () => {
    expect(before).toHaveLength(live.length);
    const differ = live.map((b, i) => [b, before[i]!] as const).filter(([a, b]) => a !== b);
    expect(differ.map(([a]) => a.slice(0, 18))).toEqual(['Last updated: 22 D', '6.9 Your messages.']);
    expect(differ[1]![1]).toContain('Every voice note you record and every note you type counts as one message.');
  });
  it('version 2026-12-22 is frozen in the archive', () => {
    expect(TERMS_VERSION >= '2026-12-22').toBe(true);
    expect(read(PAGE_1222)).toContain('data-doc-version="2026-12-22">Last updated: 22 December 2026 · Version 2026-12-22</p>');
    expect(read('legal-archive/2026-12-09/terms.html')).toContain('Version 2026-12-09'); // the outgoing text is untouched
  });
  it('NEGATIVE: a bump asks no one to accept again: the version is only written when someone accepts', () => {
    const src = read('apps/api/src/http/auth-routes.ts');
    expect(src).toContain('TERMS_VERSION');
    // nothing compares a stored acceptance with the current version to block or prompt a signed-in rep
    for (const f of ['apps/api/src/server.ts', 'apps/api/src/http/auth-routes.ts']) expect(read(f)).not.toMatch(/terms(Version|_version)\s*!==?\s*TERMS_VERSION/);
  });
});
