/**
 * [P98 · owner, Prompt 93, 7 Dec] "Use Tovira as an app": the steps for putting Tovira on a home screen, one list per
 * device, each step with its own picture. One source for both places that show them: the /install page (written by
 * scripts/gen-install-page.ts from install-page.ts) and the landing page's third question (drawn when it is opened).
 *
 * The pictures are line drawings in the brand style (plan/brand.md "Iconography"): a 2px ink stroke, round caps, a white
 * ground, generic shapes only (a phone or browser outline, three dots, an address bar reading "tovira.io"). In each
 * picture the ONE thing to tap is marked with the highlight (behind ink text, or a dot with an ink outline) and nothing
 * else is yellow; the last picture of each device shows the Tovira icon where it lands, and its bar is the only yellow.
 * No screenshots, no company logos, no emoji. Each picture's alt text is its step, word for word.
 *
 * The wording was checked on 7 Dec 2026 (see BLOCKERS [P98]): iPhone against Apple's iPhone User Guide and Safari on
 * iOS 26.3 in the simulator (Share sits behind the three dots at the bottom right); Android and computer against
 * Google's and Microsoft's help pages only (no Android device could be driven). No DOM and no app code in this file.
 */
import { DEVICES, type Device } from './install-device.js';

export { DEVICES, detectDevice, type Device } from './install-device.js';

const INK = '#0A0A0A';
const HL = '#FFE45C';
const GREY = '#CFCFCF';
const WHITE = '#FFFFFF';

/** Ink text inside a picture (never stroked). `fit` squeezes the words into a width, in picture units. */
const words = (x: number, y: number, s: string, size = 12, fit?: number): string =>
  `<text x="${x}" y="${y}" text-anchor="middle" font-size="${size}" font-weight="600" fill="${INK}" stroke="none"${fit ? ` textLength="${fit}" lengthAdjust="spacingAndGlyphs"` : ''}>${s}</text>`;
/** The highlight behind ink text: the thing to tap. */
const marked = (x: number, y: number, w: number, h: number): string => `<rect data-mark x="${x}" y="${y}" width="${w}" height="${h}" rx="4" fill="${HL}" stroke="none"/>`;
/** The highlight as a dot with an ink outline: the thing to tap. */
const dot = (cx: number, cy: number, r = 13): string => `<circle data-mark cx="${cx}" cy="${cy}" r="${r}" fill="${HL}"/>`;
/** Filler lines: the rest of a page or a menu, in grey. */
const lines = (x1: number, x2: number, ys: number[]): string => `<path stroke="${GREY}" d="${ys.map((y, i) => `M${x1} ${y}H${i % 2 ? x2 - 18 : x2}`).join('')}"/>`;
/** The Tovira icon: a black disc, a white T stem under a level yellow bar (plan/brand.md "Logo"). */
const icon = (cx: number, cy: number, r: number): string =>
  `<g data-icon transform="translate(${cx - r} ${cy - r}) scale(${r / 15})" stroke="none"><circle cx="15" cy="15" r="15" fill="${INK}"/><rect x="6" y="7" width="18" height="6" rx="1.5" fill="${HL}"/><rect x="12" y="15" width="6" height="9" rx="1.5" fill="${WHITE}"/></g>`;

const PHONE = `<rect x="34" y="6" width="132" height="188" rx="20" fill="${WHITE}"/>`;
const threeAcross = (cx: number, cy: number): string => [-6, 0, 6].map((dx) => `<circle cx="${cx + dx}" cy="${cy}" r="1.6" fill="${INK}" stroke="none"/>`).join('');
const threeDown = (cx: number, cy: number): string => [-6, 0, 6].map((dy) => `<circle cx="${cx}" cy="${cy + dy}" r="1.6" fill="${INK}" stroke="none"/>`).join('');
/** A phone's home screen: a grid of plain app tiles with the Tovira icon among them. */
const homeScreen = (): string => {
  const tiles: string[] = [];
  [34, 78, 122].forEach((y, row) => [52, 88, 124].forEach((x, col) => {
    if (row === 1 && col === 1) return;
    tiles.push(`<rect x="${x}" y="${y}" width="24" height="24" rx="7" stroke="${GREY}"/>`);
  }));
  return PHONE + tiles.join('') + icon(100, 90, 13) + words(100, 116, 'Tovira', 10);
};
const BROWSER = `<rect x="8" y="34" width="184" height="132" rx="10" fill="${WHITE}"/><path d="M8 64H192"/><path stroke="${GREY}" d="M19 49h.01M27 49h.01M35 49h.01"/>`;

const PICTURES: Record<Device, string[]> = {
  iphone: [
    // 1. the address bar at the bottom reads tovira.io
    PHONE + lines(52, 148, [38, 54, 70, 86]) + `<rect x="48" y="156" width="104" height="24" rx="12"/>` + marked(68, 160, 64, 16) + words(100, 172.5, 'tovira.io'),
    // 2. the three dots at the bottom right, and Share in the menu they open
    PHONE + lines(52, 148, [38, 54])
      + `<rect x="46" y="158" width="82" height="22" rx="11"/>` + words(87, 173, 'tovira.io', 11)
      + dot(147, 169) + threeAcross(147, 169)
      + `<rect x="74" y="98" width="84" height="46" rx="10" fill="${WHITE}"/><path d="M88 114v-9M84.5 108.5l3.5-3.5 3.5 3.5M83 113v6h10v-6"/>` + words(124, 116, 'Share', 12) + `<path stroke="${GREY}" d="M84 132h62"/>`,
    // 3. the share list, scrolled down to Add to Home Screen
    PHONE + `<path d="M34 62q0-12 12-12h108q12 0 12 12"/>` + lines(52, 148, [72, 90, 108])
      + marked(44, 120, 112, 24) + words(100, 136, 'Add to Home Screen', 11, 100) + lines(52, 148, [160, 176]),
    // 4. the home screen with Tovira on it
    homeScreen(),
  ],
  android: [
    // 1. the address bar at the top reads tovira.io
    PHONE + `<rect x="46" y="18" width="92" height="24" rx="12"/>` + marked(60, 22, 64, 16) + words(92, 34.5, 'tovira.io') + threeDown(152, 30) + lines(52, 148, [62, 78, 94, 110]),
    // 2. the three dots at the top right
    PHONE + `<rect x="46" y="19" width="84" height="22" rx="11"/>` + words(88, 34, 'tovira.io', 11) + dot(149, 30) + threeDown(149, 30) + lines(52, 148, [62, 78, 94, 110]),
    // 3. the menu, with Add to Home screen
    PHONE + `<rect x="62" y="16" width="98" height="150" rx="10" fill="${WHITE}"/>` + lines(74, 148, [36, 54, 72])
      + marked(66, 86, 90, 24) + words(111, 102, 'Add to Home screen', 10.5, 82) + lines(74, 148, [128, 146]),
    // 4. the home screen with Tovira on it
    homeScreen(),
  ],
  computer: [
    // 1. the address bar reads tovira.io
    BROWSER + `<rect x="48" y="40" width="130" height="18" rx="9"/>` + marked(58, 41.5, 62, 15) + words(89, 53, 'tovira.io') + lines(24, 176, [84, 100, 116, 132]),
    // 2. the install icon at the right of the address bar
    BROWSER + `<rect x="48" y="40" width="130" height="18" rx="9"/>` + words(84, 53, 'tovira.io', 11)
      + dot(164, 49, 12) + `<path d="M158 45h12v7h-12zM161 55h6M164 44v5M162 47.5l2 2 2-2" stroke-width="1.5"/>` + lines(24, 176, [84, 100, 116, 132]),
    // 3. Tovira among the computer's apps
    `<rect x="10" y="26" width="180" height="120" rx="10" fill="${WHITE}"/><path d="M84 146l-6 22h44l-6-22M66 168h68"/>`
      + `<rect x="42" y="106" width="116" height="30" rx="10" stroke="${GREY}"/>`
      + [58, 86, 142].map((x) => `<rect x="${x - 9}" y="112" width="18" height="18" rx="5" stroke="${GREY}"/>`).join('') + icon(114, 121, 10),
  ],
};

export interface Step { text: string; alt: string; picture: string }
export interface DeviceGuide { device: Device; label: string; steps: Step[]; note?: string }

const STEP_TEXT: Record<Device, string[]> = {
  iphone: [
    'Open tovira.io in Safari.',
    'Tap the three dots at the bottom right, then tap Share.',
    'Scroll down and tap "Add to Home Screen".',
    'Tap "Add". Tovira is now on your home screen.',
  ],
  android: [
    'Open tovira.io in Chrome.',
    'Tap the three dots at the top right.',
    'Tap "Add to Home screen". On some phones it says "Install app" or "Install and create shortcut".',
    'Tap "Install". Tovira is now on your home screen.',
  ],
  computer: [
    'Open tovira.io in Chrome or Edge.',
    'Click the install icon at the right of the address bar.',
    'Click "Install".',
  ],
};
const LABELS: Record<Device, string> = { iphone: 'iPhone', android: 'Android', computer: 'Computer' };
/** One line under a device's steps, where the real menus differ by version. */
const NOTES: Partial<Record<Device, string>> = {
  iphone: 'On an older iPhone, the Share button is in the bar at the bottom of Safari.',
};

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** A step's picture: an image whose alt text is the step, word for word. */
export const pictureSvg = (device: Device, i: number): string =>
  `<svg class="in-pic" viewBox="0 0 200 200" role="img" aria-label="${esc(STEP_TEXT[device][i]!)}" fill="none" stroke="${INK}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${PICTURES[device][i]!}</svg>`;

export const guideFor = (device: Device): DeviceGuide => ({
  device, label: LABELS[device], note: NOTES[device],
  steps: STEP_TEXT[device].map((text, i) => ({ text, alt: text, picture: pictureSvg(device, i) })),
});
export const GUIDES: DeviceGuide[] = DEVICES.map(guideFor);

/** A device's steps as a numbered list: each step is its picture, then its caption. */
export function stepsHtml(device: Device): string {
  const g = guideFor(device);
  return `<ol class="in-steps" data-steps="${device}" style="--in-n:${g.steps.length}">`
    + g.steps.map((s, i) => `<li><figure>${s.picture}<figcaption><span class="in-num" aria-hidden="true">${i + 1}</span><span>${esc(s.text)}</span></figcaption></figure></li>`).join('')
    + `</ol>` + (g.note ? `<p class="in-note">${esc(g.note)}</p>` : '');
}

/** The styles the steps need, wherever they are shown. On phones one step per row; from 760px wide, side by side. */
export const STEPS_CSS = `
.in-steps{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:1fr;gap:16px}
.in-steps li{background:#FFFFFF;border:1px solid #E6E6E6;border-radius:20px;padding:16px;min-width:0}
.in-steps figure{margin:0;display:flex;flex-direction:column;gap:12px}
.in-pic{display:block;width:100%;height:auto;max-width:340px;margin:0 auto;font-family:inherit}
.in-pic *{vector-effect:non-scaling-stroke}
.in-steps figcaption{display:flex;gap:10px;align-items:baseline;font-size:16px;line-height:1.45;color:#0A0A0A}
.in-num{flex:0 0 auto;font-weight:600;font-variant-numeric:tabular-nums}
.in-note{margin:14px 0 0;font-size:15px;line-height:1.5;color:#5A5A5F}
@media (min-width:760px){.in-steps{grid-template-columns:repeat(var(--in-n,4),minmax(0,1fr))}}
`;
