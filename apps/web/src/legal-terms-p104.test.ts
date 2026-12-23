// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { TERMS_VERSION } from '../../api/src/services/legal/versions.js';

/**
 * [P104 · owner, Prompt 96 follow-up, 23 Dec 2026] "MINIMUM PER ITEM (my decision): every email thread, call transcript,
 * typed note and voice note uses at least 2 messages. Chats unchanged. Update ... Terms 6.9."
 * Three words of 6.9 changed, and the version line. Nothing else. The outgoing 2026-12-22 text stays in the archive.
 */
const read = (p: string) => readFileSync(resolve(process.cwd(), p), 'utf8');
const clean = (s: string) => s.replace(/\s+/g, ' ').trim();
const blocks = (html: string): string[] =>
  [...new DOMParser().parseFromString(html, 'text/html').querySelectorAll('main h1, main h2, main p, main li')].map((e) => clean(e.textContent!));
const live = blocks(read('apps/web/terms/index.html'));
const before = blocks(read('legal-archive/2026-12-22/terms.html'));

describe('[P104] the Terms, version 2026-12-23', () => {
  it('6.9 says never less than two messages', () => {
    expect(live.find((b) => b.startsWith('6.9 Your messages.'))).toBe('6.9 Your messages. Your subscription gives you the number of messages you chose, every month. We count the messages in a chat you import, after Tovira has removed the chatter it does not read. For everything else Tovira reads for you (a note you type, a voice note you record, an email or a call transcript you add), we count one message for every 140 characters of the text Tovira reads, rounded up, and never less than two messages. For a voice note we count the characters of its transcript. One item can use at most 3,000 messages.');
  });
  it('NEGATIVE: the page no longer says never less than one message', () => {
    expect(live.join(' ')).not.toMatch(/never less than one message/);
  });
  it('NEGATIVE: nothing else changed: only that block and the version line differ from 2026-12-22', () => {
    expect(before).toHaveLength(live.length);
    const differ = live.map((b, i) => [b, before[i]!] as const).filter(([a, b]) => a !== b);
    expect(differ.map(([a]) => a.slice(0, 18))).toEqual(['Last updated: 23 D', '6.9 Your messages.']);
    expect(differ[1]![1]).toContain('never less than one message.');
  });
  it('the version is 2026-12-23 on the page and in the app, and the new text is frozen in the archive', () => {
    expect(TERMS_VERSION).toBe('2026-12-23');
    expect(read('apps/web/terms/index.html')).toContain('data-doc-version="2026-12-23">Last updated: 23 December 2026 · Version 2026-12-23</p>');
    expect(read('legal-archive/2026-12-23/terms.html')).toBe(read('apps/web/terms/index.html'));
    expect(read('legal-archive/2026-12-22/terms.html')).toContain('Version 2026-12-22'); // the outgoing text is untouched
  });
});
