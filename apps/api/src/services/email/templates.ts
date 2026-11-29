/**
 * Branded HTML wrapper for transactional email, in the Marker look (plan/brand.md, plan/brand-tokens.json).
 * [P93 · owner, Prompt 90] "Emails ... get the new logo, colours and font. Keep every link, every word and the legal
 * footer." A white page, a white card with a line border, an ink heading, a black pill button, and the disc logo with
 * its yellow bar (the only yellow in an email). Built email-client-safe: a table layout with inline styles only. The
 * logo is drawn with table cells, so there is no image to block and no address added to the email. Mail clients cannot
 * be given a web font reliably, so the font list starts with Geist (used where it is installed) and falls back to the
 * reader's own system sans. Plain text stays the source of truth; this is the pretty layer.
 */

export interface EmailButton {
  label: string;
  url: string;
}

export interface EmailContent {
  /** The card's heading. [P58-2] Optional: a personal letter (the founder's beta invite) opens with its greeting. */
  heading?: string;
  /** Body paragraphs shown before the button. */
  intro: string[];
  /** Optional call-to-action button (e.g. a reset/confirm link). */
  button?: EmailButton;
  /** [P22-4] Optional second, quieter button (e.g. "Manage billing" next to "Open Tovira"). */
  secondary?: EmailButton;
  /** Body paragraphs shown after the button. */
  outro?: string[];
  /** [P58-2] The sign-off lines; default "Tovira". */
  signoff?: string[];
  /** [P58-2] A small note under the sign-off (e.g. how to opt out). */
  postscript?: string[];
}

/** [P61-5 · owner] The company's legal line, as in the Terms. The footer of every email on this template. */
export const LEGAL_LINE = 'Prospera Technologies FZ-LLC, licensed by RAKEZ, United Arab Emirates';

const escapeHtml = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escapeAttr = (s: string): string => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;');

/** One family everywhere (the brand has one typeface). */
const FONT = "font-family:Geist,-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;";
const C = { ground: '#FAFAFA', surface: '#FFFFFF', line: '#E6E6E6', lineStrong: '#CFCFCF', ink: '#0A0A0A', inkSoft: '#5A5A5F', muted: '#6B6B70', highlight: '#FFE45C' } as const;
const blank = 'font-size:0;line-height:0;';

/** The Marker logo: a black disc holding a T (a white stem under a level yellow bar), then the name. Decoration only. */
const LOGO = `<table role="presentation" data-logo="tovira" cellpadding="0" cellspacing="0"><tr>
          <td width="30" height="30" align="center" valign="middle" style="width:30px;height:30px;border-radius:15px;background:${C.ink};">
            <table role="presentation" cellpadding="0" cellspacing="0" align="center">
              <tr><td width="18" height="6" style="width:18px;height:6px;border-radius:2px;background:${C.highlight};${blank}">&nbsp;</td></tr>
              <tr><td height="2" style="height:2px;${blank}">&nbsp;</td></tr>
              <tr><td align="center"><table role="presentation" cellpadding="0" cellspacing="0" align="center"><tr><td width="6" height="9" style="width:6px;height:9px;border-radius:2px;background:${C.surface};${blank}">&nbsp;</td></tr></table></td></tr>
            </table>
          </td>
          <td style="padding:0 0 0 8px;${FONT}font-size:22px;font-weight:600;letter-spacing:-0.03em;color:${C.ink};">Tovira</td>
        </tr></table>`;

const paras = (arr: string[] | undefined): string =>
  (arr ?? [])
    .map((p) => `<p style="margin:0 0 16px;${FONT}font-size:16px;line-height:26px;color:${C.inkSoft};">${escapeHtml(p)}</p>`)
    .join('');

/** The plain-text body for a piece of content (source of truth), sign-off added by the caller. */
export function renderText(c: EmailContent): string {
  const parts = [...c.intro];
  if (c.button) parts.push(`${c.button.label}:\n${c.button.url}`);
  if (c.secondary) parts.push(`${c.secondary.label}:\n${c.secondary.url}`);
  if (c.outro && c.outro.length) parts.push(...c.outro);
  return parts.join('\n\n');
}

/** The branded HTML body. */
export function renderEmail(c: EmailContent): string {
  // The primary action: the black pill (at least 44px tall: 13 + 22 + 13).
  const button = c.button
    ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:6px 0 22px;"><tr><td style="border-radius:999px;background:${C.ink};">
             <a href="${escapeAttr(c.button.url)}" style="display:inline-block;padding:13px 28px;${FONT}font-size:16px;line-height:22px;font-weight:600;color:${C.surface};text-decoration:none;border-radius:999px;">${escapeHtml(c.button.label)}</a>
           </td></tr></table>`
    : '';
  // [P22-4] the secondary action: the white pill with a noticed edge, so the primary stays the obvious one.
  const secondary = c.secondary
    ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:-10px 0 22px;"><tr><td style="border-radius:999px;border:1px solid ${C.lineStrong};background:${C.surface};">
             <a href="${escapeAttr(c.secondary.url)}" style="display:inline-block;padding:12px 27px;${FONT}font-size:16px;line-height:22px;font-weight:600;color:${C.ink};text-decoration:none;border-radius:999px;">${escapeHtml(c.secondary.label)}</a>
           </td></tr></table>`
    : '';

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light"></head>
<body style="margin:0;padding:0;background:${C.ground};">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${C.ground};">
    <tr><td align="center" style="padding:32px 16px;">
      <table role="presentation" width="480" cellpadding="0" cellspacing="0" style="max-width:480px;width:100%;">
        <tr><td style="padding:0 4px 18px;">
        ${LOGO}
        </td></tr>
        <tr><td style="background:${C.surface};border:1px solid ${C.line};border-radius:20px;padding:28px 28px 22px;">
          ${c.heading !== undefined ? `<h1 style="margin:0 0 16px;${FONT}font-size:26px;font-weight:600;line-height:31px;letter-spacing:-0.03em;color:${C.ink};">${escapeHtml(c.heading)}</h1>` : ''}
          ${paras(c.intro)}
          ${button}
          ${secondary}
          ${paras(c.outro)}
          <p style="margin:22px 0 0;${FONT}font-size:16px;line-height:26px;color:${C.muted};">${(c.signoff ?? ['Tovira']).map(escapeHtml).join('<br>')}</p>
          ${(c.postscript ?? []).map((p) => `<p style="margin:18px 0 0;${FONT}font-size:14px;line-height:21px;color:${C.muted};">${escapeHtml(p)}</p>`).join('')}
        </td></tr>
        <tr><td style="padding:16px 8px 0;${FONT}font-size:12px;line-height:18px;color:${C.muted};">
          Tovira · tovira.io<br>
          ${LEGAL_LINE}
        </td></tr>
      </table>
    </td></tr>
  </table>
</body></html>`;
}
