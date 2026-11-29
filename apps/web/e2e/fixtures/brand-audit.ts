import type { Page } from '@playwright/test';

/**
 * [P93 · owner, Prompt 90] The brand guard's measurements, taken from what the browser computed on the page in front of
 * it: anything painted in the old palettes, any font that is not Geist, the yellow anywhere but the Marker component
 * and the logo bar, dark (ink) blocks the size of a card, text under 4.5:1 against what is really behind it, and
 * controls shorter than 44px. Used by brand-app.spec.ts on every signed-in screen.
 *
 * [P94 · owner, 30 Nov] Also: more than two yellow marks on one screen, a marked bubble that is the rep's own, and any
 * colour that is not neutral ("status"): the only colours on a signed-in screen are the marker and alert, and alert
 * only on an overdue item or a failed payment (.tov-overdue, .ui-badge--alert, .ui-alert).
 */
export interface Audit { oldColours: string[]; fonts: string[]; yellow: string[]; status: string[]; inkCards: string[]; contrast: string[]; small: string[] }

/** Everything the guard checks, measured from what the browser computed. */
export async function audit(page: Page): Promise<Audit> {
  return page.evaluate(() => {
    type RGBA = [number, number, number, number];
    const parse = (c: string): RGBA | null => { const m = /rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?\)/.exec(c); return m ? [+m[1]!, +m[2]!, +m[3]!, m[4] === undefined ? 1 : +m[4]] : null; };
    const over = (top: RGBA, under: RGBA): RGBA => { const a = top[3]; return [top[0] * a + under[0] * (1 - a), top[1] * a + under[1] * (1 - a), top[2] * a + under[2] * (1 - a), 1]; };
    const lum = (c: RGBA): number => { const f = (v: number) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
    const name = (el: Element): string => `${el.tagName.toLowerCase()}${typeof el.className === 'string' && el.className ? '.' + el.className.trim().split(/\s+/).join('.') : ''}`;
    const shown = (el: Element): boolean => { const s = getComputedStyle(el); const r = el.getBoundingClientRect(); return s.display !== 'none' && s.visibility !== 'hidden' && r.width > 0 && r.height > 0; };
    /** The colour actually behind an element: its own and its ancestors' backgrounds, composited down to the page. */
    const backdrop = (el: Element): RGBA => {
      const layers: RGBA[] = [];
      for (let e: Element | null = el; e; e = e.parentElement) { const c = parse(getComputedStyle(e).backgroundColor); if (c && c[3] > 0) { layers.push(c); if (c[3] === 1) break; } }
      let out: RGBA = [250, 250, 250, 1];
      for (const l of layers.reverse()) out = over(l, out);
      return out;
    };
    const opacity = (el: Element): number => { let o = 1; for (let e: Element | null = el; e; e = e.parentElement) o *= +getComputedStyle(e).opacity; return o; };

    // The palettes that were removed: Light (paper, terracotta) and Dark, as a browser reports them.
    const OLD = new Set(['244, 241, 234', '250, 247, 239', '237, 232, 220', '214, 207, 189', '28, 25, 23', '107, 100, 93', '139, 132, 122', '209, 72, 33', '192, 65, 29', '23, 20, 18', '31, 27, 24', '18, 15, 13', '51, 45, 40', '242, 237, 228', '207, 198, 186', '167, 158, 146', '232, 100, 58', '242, 138, 99']);
    const isOld = (c: string): boolean => { const m = /rgba?\(([\d.]+, [\d.]+, [\d.]+)/.exec(c); return !!m && OLD.has(m[1]!); };
    const out: Audit = { oldColours: [], fonts: [], yellow: [], status: [], inkCards: [], contrast: [], small: [] };
    const ALERT_ON = '.tov-overdue, .ui-badge--alert, .ui-alert';
    const all = [document.documentElement, document.body, ...document.body.querySelectorAll('*')];

    for (const el of all) {
      if (!shown(el)) continue;
      const s = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      for (const p of ['backgroundColor', 'color', 'borderTopColor', 'borderLeftColor', 'outlineColor'] as const) if (isOld(s[p])) out.oldColours.push(`${name(el)} ${p} ${s[p]}`);
      if (!/^Geist\b|^"?IBM Plex Sans Arabic/.test(s.fontFamily)) out.fonts.push(`${name(el)} ${s.fontFamily.slice(0, 50)}`);
      // the yellow, as a fill, a text colour, a border or a gradient
      const yellow = [s.backgroundColor, s.backgroundImage, s.color, s.borderTopColor, s.fill, s.stroke].some((v) => /255, 228, 92/.test(v));
      if (yellow && !(el.matches('.tov-marker, .tov-marker--message, .auth__mk') || el.closest('svg.tov-logo__disc'))) out.yellow.push(name(el));
      // [P94] a colour that is not neutral: only the marker (checked above) and alert, and alert only as the text of an
      // overdue item or a failed payment
      for (const p of ['backgroundColor', 'color', 'borderTopColor', 'borderLeftColor'] as const) {
        const c = parse(s[p]);
        if (!c || c[3] === 0 || Math.max(c[0], c[1], c[2]) - Math.min(c[0], c[1], c[2]) <= 8) continue;
        if (c[0] === 255 && c[1] === 228 && c[2] === 92) continue;
        if (p === 'borderTopColor' || p === 'borderLeftColor') { if (parseFloat(p === 'borderTopColor' ? s.borderTopWidth : s.borderLeftWidth) === 0) continue; }
        const alert = c[0] === 179 && c[1] === 38 && c[2] === 30;
        if (alert && p === 'color' && el.closest(ALERT_ON)) continue;
        out.status.push(`${name(el)} ${p} ${s[p]}`);
      }
      // an ink card: a dark block the size of a panel (a button, a chip or a count is not a card)
      const bg = parse(s.backgroundColor);
      if (bg && bg[3] > 0.9 && lum(bg) < 0.02 && r.width >= 200 && r.height >= 90) out.inkCards.push(`${name(el)} ${Math.round(r.width)}x${Math.round(r.height)}`);
    }

    // [P94] the marks on this screen: never more than two, and never the rep's own message or note
    const marks = [...document.body.querySelectorAll('.tov-marker, .tov-marker--message')].filter(shown);
    if (marks.length > 2) out.yellow.push(`${marks.length} marks on one screen`);
    for (const m of marks) {
      const who = (m.querySelector('.tov-bubble__name')?.textContent ?? '').trim();
      if (m.matches('[data-mine="true"], .tov-bubble--rep') || who === 'Your note' || who === 'Voice note') out.yellow.push(`${name(m)} is the rep's own, and marked`);
    }

    // text contrast: every element that holds text of its own
    for (const el of document.body.querySelectorAll('*')) {
      if (!shown(el) || el.closest('svg') || el.closest('[disabled], [aria-disabled="true"]')) continue;
      const own = [...el.childNodes].some((n) => n.nodeType === 3 && (n.textContent ?? '').trim().length > 0);
      if (!own) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) continue; // visually hidden text for screen readers
      const fg = parse(getComputedStyle(el).color);
      if (!fg) continue;
      const bg = backdrop(el);
      const o = opacity(el);
      const text = over([fg[0], fg[1], fg[2], fg[3] * o], bg);
      const [hi, lo] = [lum(text), lum(bg)].sort((a, b) => b - a);
      const ratio = (hi! + 0.05) / (lo! + 0.05);
      if (ratio < 4.5) out.contrast.push(`${name(el)} "${(el.textContent ?? '').trim().slice(0, 24)}" ${ratio.toFixed(2)}`);
    }

    // touch targets: every control is at least 44px tall, itself or through its tap area (::after)
    for (const el of document.body.querySelectorAll('button, a[href], input, select, textarea, summary, [role="button"], [role="tab"], [role="menuitem"]')) {
      if (!shown(el) || (el as HTMLInputElement).type === 'hidden') continue;
      const r = el.getBoundingClientRect();
      let h = r.height;
      const after = getComputedStyle(el, '::after');
      if (after.content !== 'none' && after.position === 'absolute') h = Math.max(h, parseFloat(after.height) || 0);
      // a tick box or radio dot is tapped through its label, which must be tall enough; a file input fills its button
      if (el instanceof HTMLInputElement && ['checkbox', 'radio', 'file'].includes(el.type)) { const host = el.closest('label, .ui-file'); h = Math.max(h, host?.getBoundingClientRect().height ?? 0); }
      // a link inside a sentence is text, not a target (WCAG 2.5.8, the inline exception)
      if (el.tagName === 'A' && el.parentElement && [...el.parentElement.childNodes].some((n) => n.nodeType === 3 && (n.textContent ?? '').trim().length > 0)) continue;
      if (h < 43.5) out.small.push(`${name(el)} "${(el.textContent ?? '').trim().slice(0, 20)}" ${Math.round(h)}px`);
    }
    return out;
  });
}

