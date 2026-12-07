/**
 * [P98 · owner, Prompt 93, 7 Dec] The landing page's third question, "Can I use Tovira as an app?": the first time it is
 * opened, the steps for the visitor's device are drawn under the answer, with their pictures (install-steps.ts, fetched
 * only then, so a visitor who never opens the question downloads none of it). Without JavaScript the answer and the
 * link to the full guide are still there.
 */
import { detectDevice } from './install-device.js';

export interface StripEnv { userAgent: string; maxTouchPoints: number; load?: () => Promise<typeof import('./install-steps.js')> }

export function mountInstallQuestion(doc: Document, env: StripEnv): void {
  const q = doc.querySelector<HTMLDetailsElement>('details[data-install-q]');
  const strip = q?.querySelector<HTMLElement>('[data-install-strip]');
  if (!q || !strip) return;
  let drawn = false;
  const draw = (): void => {
    if (drawn || !q.open) return;
    drawn = true;
    void (env.load ?? (() => import('./install-steps.js')))().then((m) => {
      const style = doc.createElement('style');
      style.textContent = m.STEPS_CSS + '[data-install-strip] .in-steps{gap:12px}@media (min-width:760px){[data-install-strip] .in-steps figcaption{font-size:14px}}';
      doc.head.appendChild(style);
      strip.innerHTML = m.stepsHtml(detectDevice(env.userAgent, env.maxTouchPoints));
    }).catch(() => { drawn = false; });
  };
  q.addEventListener('toggle', draw);
  draw();
}
