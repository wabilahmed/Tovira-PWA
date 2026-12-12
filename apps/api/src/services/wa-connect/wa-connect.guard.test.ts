import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { feedEvents, MEDIA_PLACEHOLDER } from './payload.js';
import { newestWithin, toImported, wallClock, withoutAlreadyHeld, withoutFeedCopies } from './feed-messages.js';
import { TokenBox } from './token-box.js';
import { waConnectAllowed, waConnectConfigFrom, waConnectKeysReady } from './config.js';
import type { WaFeedMessage } from '../../ports/wa-connect.js';

/**
 * [P100 · owner, Prompt 94] Rules that cannot be broken, held by reading the source:
 *   1. Tovira only receives. No code for a rep's connected number can send a message.
 *   2. Nothing deregisters, registers, migrates or takes over a rep's number.
 */
const here = new URL('.', import.meta.url).pathname;
const src = join(here, '..', '..');
const FILES = [
  ...readdirSync(here).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts')).map((f) => join(here, f)),
  join(src, 'adapters/whatsapp/connect-graph-client.ts'), join(src, 'adapters/whatsapp/pg-connect-store.ts'), join(src, 'adapters/whatsapp/in-memory-connect-store.ts'),
  join(src, 'ports/wa-connect.ts'), join(src, 'http/wa-connect-routes.ts'), join(src, 'wa-connect-wiring.ts'),
];
const code = (f: string): string => readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, ''); // comments may say what is forbidden

describe('[P100 rules 1 and 2] receive only, and the number is never touched', () => {
  it('the guard reads every Connect WhatsApp file', () => {
    expect(FILES.length).toBeGreaterThanOrEqual(11);
    for (const f of FILES) expect(readFileSync(f, 'utf8').length).toBeGreaterThan(100);
  });

  it('NEGATIVE: no file calls Meta\'s send endpoint, or has a send function', () => {
    for (const f of FILES) {
      const c = code(f);
      expect(c, f).not.toMatch(/\/messages\b(?!')/); // POST /<number>/messages is how a message is sent
      expect(c, f).not.toMatch(/\bsend(Text|Message|Template|Reply)\b/);
      expect(c, f).not.toMatch(/messaging_product[^\n]*\bto\b\s*:/);
      expect(c, f).not.toMatch(/from '.*\/adapters\/whatsapp\/graph-client\.js'/); // Tovira's own-number client (it can send) is never imported
    }
  });

  it('NEGATIVE: no file registers, deregisters or migrates a number', () => {
    for (const f of FILES) {
      const c = code(f);
      expect(c, f).not.toMatch(/\/(de)?register\b/i);
      expect(c, f).not.toMatch(/\bderegister|request_code|verify_code|migrate_phone|\/phone_numbers['`"]/i);
    }
  });

  it('the Graph client calls only these Meta endpoints', () => {
    const c = readFileSync(join(src, 'adapters/whatsapp/connect-graph-client.ts'), 'utf8');
    const paths = [...c.matchAll(/\$\{this\.base\}\/([^`?]*)/g)].map((m) => m[1]!.replace(/\$\{[^}]+\}/g, ':id')).sort();
    expect(paths).toEqual([':id', ':id', ':id/smb_app_data', ':id/subscribed_apps', ':id/subscribed_apps', 'oauth/access_token']);
    expect([...c.matchAll(/method: '([A-Z]+)'/g)].map((m) => m[1]).sort()).toEqual(['DELETE', 'POST', 'POST']);
  });

  it('NEGATIVE: nothing logs a message, a name, a number or a token', () => {
    for (const f of FILES) for (const m of code(f).matchAll(/console\.(log|warn|info|error)\(([^;]*)\);/g)) {
      expect(m[2], f).not.toMatch(/body|\.name\b|phone|token|access|raw|text|contact/i);
    }
  });
});

describe('[P100] the switch', () => {
  const full = { WA_CONNECT_APP_ID: '1', WA_CONNECT_CONFIG_ID: '2', WA_CONNECT_APP_SECRET: 's', WA_CONNECT_VERIFY_TOKEN: 'v', WA_CONNECT_TOKEN_KEY: 'k'.repeat(32) };
  it('is off unless WA_CONNECT_ENABLED is exactly "true", and an empty list is nobody', () => {
    expect(waConnectAllowed(waConnectConfigFrom({ ...full }), 'a@example.com')).toBe(false);
    expect(waConnectAllowed(waConnectConfigFrom({ ...full, WA_CONNECT_ENABLED: 'true' }), 'a@example.com')).toBe(false);
    expect(waConnectAllowed(waConnectConfigFrom({ ...full, WA_CONNECT_ENABLED: 'yes', WA_CONNECT_ALLOWED_EMAILS: '*' }), 'a@example.com')).toBe(false);
    expect(waConnectAllowed(waConnectConfigFrom({ ...full, WA_CONNECT_ENABLED: 'true', WA_CONNECT_ALLOWED_EMAILS: ' A@Example.com , b@example.com' }), 'a@example.com')).toBe(true);
    expect(waConnectAllowed(waConnectConfigFrom({ ...full, WA_CONNECT_ENABLED: 'true', WA_CONNECT_ALLOWED_EMAILS: 'b@example.com' }), null)).toBe(false);
  });
  it('needs every key; the quiet interval defaults to 30 minutes', () => {
    expect(waConnectKeysReady(waConnectConfigFrom(full))).toBe(true);
    for (const k of Object.keys(full)) expect(waConnectKeysReady(waConnectConfigFrom({ ...full, [k]: '' })), k).toBe(false);
    expect(waConnectConfigFrom(full)).toMatchObject({ quietMinutes: 30, maxWaitMinutes: 360 });
    expect(waConnectConfigFrom({ ...full, WA_CONNECT_QUIET_MINUTES: '120' }).quietMinutes).toBe(120);
    expect(waConnectConfigFrom({ ...full, WA_CONNECT_QUIET_MINUTES: '0' }).quietMinutes).toBe(30);
  });
});

describe('[P100] the token box', () => {
  it('seals per rep: another rep\'s id, a changed byte or another key does not open it', () => {
    const box = new TokenBox('k'.repeat(40));
    const sealed = box.seal('user-a', 'EAAG-secret');
    expect(sealed).not.toContain('EAAG');
    expect(box.open('user-a', sealed)).toBe('EAAG-secret');
    expect(() => box.open('user-b', sealed)).toThrow();
    expect(() => new TokenBox('z'.repeat(40)).open('user-a', sealed)).toThrow();
    expect(() => box.open('user-a', `${sealed.slice(0, -2)}AA`)).toThrow();
    expect(box.seal('user-a', 'EAAG-secret')).not.toBe(sealed);
  });
});

describe('[P100] what a delivery is reduced to', () => {
  const wrap = (field: string, value: unknown) => ({ entry: [{ id: 'WABA', changes: [{ field, value }] }] });
  it('reactions, statuses, unsupported placeholders and group messages are not messages', () => {
    const ev = feedEvents(wrap('messages', { metadata: { phone_number_id: 'P' }, statuses: [{ id: 'x', status: 'read' }], messages: [
      { from: '1555', id: 'a', timestamp: '1700000000', type: 'reaction', reaction: { emoji: 'x', message_id: 'm' } },
      { from: '1555', id: 'b', timestamp: '1700000000', type: 'unsupported', errors: [{ code: 131060 }] },
      { from: '1555', id: 'c', timestamp: '1700000000', type: 'text', text: { body: 'hello' }, group_id: 'g' },
      { from: '1555', id: 'd', timestamp: '1700000000', type: 'image', image: { id: 'M', caption: 'the floor plan' } },
      { from: '1555', id: 'e', timestamp: '1700000000', type: 'document', document: { id: 'M', filename: 'x.pdf' } },
    ] }));
    expect(ev.map((e) => (e.kind === 'message' ? [e.message.id, e.message.kind, e.message.body] : e.kind))).toEqual([['d', 'media', 'the floor plan'], ['e', 'media', MEDIA_PLACEHOLDER]]);
  });
  it('a customer with a username and no number is keyed by their user id', () => {
    const [e] = feedEvents(wrap('messages', { metadata: { phone_number_id: 'P' }, messages: [{ from_user_id: 'US.123', id: 'a', timestamp: '1700000000', type: 'text', text: { body: 'hi there' } }] }));
    expect(e).toMatchObject({ kind: 'message', contact: { phone: null, waUserId: 'US.123' } });
  });
  it('anything that is not one of the five fields is nothing', () => {
    expect(feedEvents(wrap('message_template_status_update', { event: 'APPROVED' }))).toEqual([]);
    expect(feedEvents(null)).toEqual([]);
    expect(feedEvents({ entry: 'x' })).toEqual([]);
  });
});

describe('[P100] a connected chat is the same thing an import is', () => {
  const row = (id: string, at: number, fromRep: boolean, body: string, kind: WaFeedMessage['kind'] = 'text'): WaFeedMessage => ({ userId: 'u', messageId: id, contactKey: 'k', sentAtMs: at, fromRep, kind, body, mediaId: null, origin: 'live', state: 'pending', noteId: null, receivedAtMs: at });
  const who = { clientName: 'Nadia Ferro', repName: 'Alex Rep', timeZone: 'Asia/Dubai' };
  it('times are the rep\'s clock, in the export parser\'s form; speakers are named and their roles known', () => {
    expect(wallClock(Date.UTC(2026, 11, 1, 20, 30, 5), 'Asia/Dubai')).toBe('2026-12-02T00:30:05');
    const out = toImported([row('b', 2000, true, 'Sure thing, on its way'), row('a', 1000, false, 'Please send it today')], who);
    expect(out.map((m) => [m.sender, m.role, m.feed])).toEqual([['Nadia Ferro', 'client', true], ['Alex Rep', 'rep', true]]);
  });
  it('an export on a phone that was in another time zone still matches; a different minute does not', () => {
    const feed = toImported([row('a', Date.UTC(2026, 11, 1, 6, 5, 20), false, 'Please send the quote today')], who);
    const exp = (sentAt: string) => [{ sentAt, sender: 'N', body: 'Please send the quote  today', media: false, role: 'unknown' as const }];
    expect(withoutFeedCopies(feed, exp('2026-12-01T10:05:00'))).toEqual([]);
    expect(withoutFeedCopies(feed, exp('2026-12-01T11:35:00'))).toEqual([]); // the phone was 90 minutes east
    expect(withoutFeedCopies(feed, exp('2026-12-01T10:09:00'))).toHaveLength(1);
    expect(withoutFeedCopies(feed, exp('2026-12-03T10:05:00'))).toHaveLength(1);
  });
  it('NEGATIVE: the same words said twice are two messages; one earlier copy accounts for one', () => {
    const feed = toImported([row('a', Date.UTC(2026, 11, 1, 6, 5), false, 'Yes please go ahead')], who);
    const twice = [0, 0].map(() => ({ sentAt: '2026-12-01T10:05:00', sender: 'N', body: 'Yes please go ahead', media: false, role: 'unknown' as const }));
    expect(withoutAlreadyHeld(feed, twice)).toHaveLength(1);
  });
  it('NEGATIVE: the rep saying it does not match the client saying it', () => {
    const feed = toImported([row('a', Date.UTC(2026, 11, 1, 6, 5), true, 'Confirmed for Monday then')], who);
    expect(withoutAlreadyHeld(feed, [{ sentAt: '2026-12-01T10:05:00', sender: 'Nadia Ferro', body: 'Confirmed for Monday then', media: false, role: 'client' as const }])).toHaveLength(1);
  });
  it('the newest messages are kept when a chat is over the limit', () => {
    const msgs = toImported(Array.from({ length: 30 }, (_, i) => row(`m${String(i).padStart(2, '0')}`, 1_000_000 + i * 60_000, false, `Please confirm the price for unit ${i} today`)), who);
    const { kept, cut } = newestWithin(msgs, 10);
    expect(kept).toHaveLength(10);
    expect(cut).toBe(20);
    expect(kept.at(-1)!.body).toContain('unit 29');
    expect(newestWithin(msgs, null).kept).toHaveLength(30);
  });
});
