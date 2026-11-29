import { describe, it, expect } from 'vitest';
import { renderEmail, renderText, LEGAL_LINE, type EmailContent } from './templates.js';
import { leadInviteEmail } from '../leads/lead-invite-email.js';

/**
 * [P93 · owner, Prompt 90] "Emails: invite, password reset, verification, payment failed, trial ending and digest get the
 * new logo, colours and font. Keep every link, every word and the legal footer." Every email is drawn by this one
 * template, so the Marker look (plan/brand.md) is checked here: a white page, an ink heading, a black pill button, the
 * disc logo with its yellow bar, Geist first in the font list. The brand guard for emails: no old colour, no old font,
 * and the yellow only in the logo bar (never a button or a background).
 */
const FULL: EmailContent = {
  heading: 'Reset your password',
  intro: ['First paragraph.', 'Second paragraph with <b>angle brackets</b> & an ampersand.'],
  button: { label: 'Reset password', url: 'https://tovira.io/reset-password?token=abc&x=1' },
  secondary: { label: 'Manage billing', url: 'https://tovira.io/app?view=subscription' },
  outro: ['If you did not ask for this, ignore this email.'],
  signoff: ['Wabil Ahmed', 'Founder, Tovira'],
  postscript: ['Not interested? Reply "no".'],
};
const html = renderEmail(FULL);
const OLD_COLOURS = /#d14821|#c0411d|#f4f1ea|#faf7ef|#ede8dc|#d6cfbd|#1c1917|#3a352f|#6b645d|#8b847a|#171412|#1F1B18|#E8643A/i;
const OLD_FONTS = /Georgia|Times New Roman|\bserif\b(?<!sans-serif)|Fraunces|\bInter\b|JetBrains/;

describe('[P93] emails wear the Marker look', () => {
  it('the new logo: a black disc holding a T (a white stem under a yellow bar), then "Tovira" in ink', () => {
    const logo = /<table role="presentation" data-logo="tovira"[\s\S]*?<td[^>]*>Tovira<\/td>\s*<\/tr><\/table>/.exec(html);
    expect(logo, 'the logo block').not.toBeNull();
    expect(logo![0]).toMatch(/background:#0A0A0A/);  // the disc
    expect(logo![0]).toMatch(/background:#FFE45C/);  // the bar
    expect(logo![0]).toMatch(/background:#FFFFFF/);  // the stem
    expect(html).not.toMatch(/<span style="color:[^"]*">T<\/span>o/); // the old two-colour wordmark is gone
  });
  it('the colours: the white page, a white card with a line border, ink heading, soft body text, muted footer', () => {
    expect(html).toMatch(/<body style="margin:0;padding:0;background:#FAFAFA;">/);
    expect(html).toMatch(/background:#FFFFFF;border:1px solid #E6E6E6;border-radius:20px;/);
    expect(html).toMatch(/<h1 style="[^"]*color:#0A0A0A;[^"]*">Reset your password<\/h1>/);
    expect(html).toMatch(/<p style="[^"]*color:#5A5A5F;[^"]*">First paragraph\.<\/p>/);
    expect(html).toMatch(/color:#6B6B70;">\s*Tovira · tovira\.io<br>/);
  });
  it('the primary button is a black pill with white text; the second is a white pill with a noticed edge', () => {
    expect(html).toMatch(/<td style="border-radius:999px;background:#0A0A0A;">\s*<a href="https:\/\/tovira\.io\/reset-password\?token=abc&amp;x=1" style="[^"]*color:#FFFFFF;[^"]*border-radius:999px;[^"]*">Reset password<\/a>/);
    expect(html).toMatch(/<td style="border-radius:999px;border:1px solid #CFCFCF;background:#FFFFFF;">\s*<a href="https:\/\/tovira\.io\/app\?view=subscription" style="[^"]*color:#0A0A0A;[^"]*">Manage billing<\/a>/);
  });
  it('the font: Geist first, then the system sans faces a mail client has; one family everywhere', () => {
    const families = [...html.matchAll(/font-family:([^;"]+)/g)].map((m) => m[1]!.trim());
    expect(families.length).toBeGreaterThan(5);
    for (const f of families) expect(f).toBe("Geist,-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif");
  });
});

describe('[P93] brand guard for emails', () => {
  it('NEGATIVE: no old colour and no old font, in the template source or in a rendered email', () => {
    for (const src of [html, renderEmail({ intro: ['x'] }), leadInviteEmail({ fullName: 'Sara Khan', personalLine: null, url: 'https://tovira.io/request-access?invite=t' }).html]) {
      expect(src.match(OLD_COLOURS)?.[0] ?? null).toBeNull();
      expect(src.match(OLD_FONTS)?.[0] ?? null).toBeNull();
    }
  });
  it('NEGATIVE: the yellow is the logo bar and nothing else: once, never on a button, a link or a background band', () => {
    expect(html.match(/#FFE45C/gi)).toHaveLength(1);
    const withoutLogo = html.replace(/<table role="presentation" data-logo="tovira"[\s\S]*?<td[^>]*>Tovira<\/td>\s*<\/tr><\/table>/, '');
    expect(withoutLogo.length).toBeLessThan(html.length);
    expect(withoutLogo).not.toMatch(/#FFE45C/i);
  });
  it('every colour in an email is a brand token', () => {
    const allowed = new Set(['#FAFAFA', '#FFFFFF', '#E6E6E6', '#CFCFCF', '#0A0A0A', '#5A5A5F', '#6B6B70', '#FFE45C']);
    for (const m of html.matchAll(/#[0-9a-fA-F]{6}\b/g)) expect(allowed.has(m[0].toUpperCase()), m[0]).toBe(true);
  });
  it('text contrast is at least 4.5:1 for every text colour on the surface it sits on', () => {
    const lum = (hex: string) => { const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!; };
    const ratio = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x! + 0.05) / (y! + 0.05); };
    for (const [fg, bg] of [['#0A0A0A', '#FFFFFF'], ['#5A5A5F', '#FFFFFF'], ['#6B6B70', '#FFFFFF'], ['#6B6B70', '#FAFAFA'], ['#0A0A0A', '#FAFAFA'], ['#FFFFFF', '#0A0A0A']] as const) expect(ratio(fg, bg), `${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
  });
  it('a button is at least 44px tall (padding and line height add up)', () => {
    for (const m of html.matchAll(/<a href="[^"]*" style="display:inline-block;padding:(\d+)px \d+px;[^"]*font-size:(\d+)px;line-height:(\d+)px;/g)) expect(2 * Number(m[1]) + Number(m[3])).toBeGreaterThanOrEqual(44);
    expect([...html.matchAll(/<a href="[^"]*" style="display:inline-block;padding:(\d+)px \d+px;[^"]*line-height:(\d+)px;/g)]).toHaveLength(2);
  });
});

describe('[P93] every word, every link and the legal footer are kept', () => {
  it('the words: heading, each paragraph, each button label, the sign-off and the note, escaped as before', () => {
    for (const t of ['Reset your password', 'First paragraph.', 'Second paragraph with &lt;b&gt;angle brackets&lt;/b&gt; &amp; an ampersand.', '>Reset password</a>', '>Manage billing</a>', 'If you did not ask for this, ignore this email.', 'Wabil Ahmed<br>Founder, Tovira', 'Not interested? Reply "no".']) expect(html).toContain(t);
  });
  it('the links: exactly the two given, nothing added (no logo image, no tracking pixel, no other address)', () => {
    expect([...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1])).toEqual(['https://tovira.io/reset-password?token=abc&amp;x=1', 'https://tovira.io/app?view=subscription']);
    expect(html).not.toMatch(/<img|src=|url\(/i);
  });
  it('the legal footer, character for character', () => {
    expect(html).toContain(`Tovira · tovira.io<br>\n          ${LEGAL_LINE}`);
    expect(LEGAL_LINE).toBe('Prospera Technologies FZ-LLC, licensed by RAKEZ, United Arab Emirates');
  });
  it('the plain-text body is untouched by the restyle', () => {
    expect(renderText(FULL)).toBe(['First paragraph.', 'Second paragraph with <b>angle brackets</b> & an ampersand.', 'Reset password:\nhttps://tovira.io/reset-password?token=abc&x=1', 'Manage billing:\nhttps://tovira.io/app?view=subscription', 'If you did not ask for this, ignore this email.'].join('\n\n'));
  });
  it('default sign-off is "Tovira"; no heading means no h1', () => {
    const plain = renderEmail({ intro: ['x'] });
    expect(plain).toMatch(/color:#6B6B70;">Tovira<\/p>/);
    expect(plain).not.toMatch(/<h1/);
  });
});
