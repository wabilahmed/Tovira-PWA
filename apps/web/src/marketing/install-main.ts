/**
 * [P98 · owner, Prompt 93, 7 Dec] The /install page's script. No app code (marketing-bundle.test.ts).
 *  1. Tabs: the three device names become tabs; the one that matches the visitor's device opens first; all three stay
 *     reachable by mouse, touch and keyboard (Left, Right, Home, End move and open; every tab is in the tab order).
 *  2. "Install Tovira": where the browser offers its own install prompt (beforeinstallprompt), a black pill button
 *     appears above the Android and Computer steps and opens that prompt. Where it does not, only the steps show.
 *  3. Opened from the installed app (standalone display mode): the steps are replaced by one line.
 */
import './ref.js';
import { DEVICES, INSTALLED_LINE, INSTALL_BUTTON, detectDevice, type Device } from './install-device.js';

interface PromptEvent extends Event { prompt(): Promise<void>; userChoice?: Promise<{ outcome: string }> }
export interface InstallEnv {
  userAgent: string; maxTouchPoints: number; standalone: boolean;
  /** Listens for the browser's install offer and for the install itself. */
  on(type: 'beforeinstallprompt' | 'appinstalled', fn: (e: Event) => void): void;
}

/** Is this page running as the installed app? */
export function isStandalone(w: { matchMedia?: (q: string) => { matches: boolean }; navigator?: { standalone?: boolean } }): boolean {
  try {
    if (w.navigator?.standalone === true) return true; // Safari on iPhone
    return !!w.matchMedia && ['standalone', 'fullscreen', 'minimal-ui'].some((m) => w.matchMedia!(`(display-mode: ${m})`).matches);
  } catch { return false; }
}

export function mountInstall(doc: Document, env: InstallEnv): void {
  const guide = doc.querySelector<HTMLElement>('[data-guide]');
  if (!guide) return;

  if (env.standalone) {
    const done = doc.createElement('p');
    done.className = 'in-done';
    done.setAttribute('data-installed', '');
    done.textContent = INSTALLED_LINE;
    guide.replaceWith(done);
    doc.querySelector('[data-help]')?.remove();
    return;
  }

  const tabs = [...guide.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
  const panel = (d: string) => guide.querySelector<HTMLElement>(`[data-panel="${d}"]`)!;
  const select = (device: Device, focus = false): void => {
    for (const t of tabs) {
      const on = t.dataset.tab === device;
      t.setAttribute('aria-selected', on ? 'true' : 'false');
      panel(t.dataset.tab!).hidden = !on;
      if (on && focus) t.focus();
    }
  };
  for (const d of DEVICES) panel(d).setAttribute('aria-labelledby', `tab-${d}`);
  tabs.forEach((t, i) => {
    t.addEventListener('click', () => select(t.dataset.tab as Device));
    t.addEventListener('keydown', (e) => {
      const to = e.key === 'ArrowRight' ? (i + 1) % tabs.length : e.key === 'ArrowLeft' ? (i + tabs.length - 1) % tabs.length : e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : -1;
      if (to < 0) return;
      e.preventDefault();
      select(tabs[to]!.dataset.tab as Device, true);
    });
  });
  doc.documentElement.classList.add('tabs-on');
  select(detectDevice(env.userAgent, env.maxTouchPoints));

  // The browser's own install prompt, where it offers one.
  const buttons: HTMLButtonElement[] = [];
  const clear = (): void => { while (buttons.length) buttons.pop()!.remove(); };
  env.on('beforeinstallprompt', (e) => {
    const offer = e as PromptEvent;
    if (typeof offer.prompt !== 'function') return;
    offer.preventDefault();
    clear();
    for (const d of ['android', 'computer'] as const) {
      const b = doc.createElement('button');
      b.type = 'button';
      b.className = 'pill in-go';
      b.setAttribute('data-install', '');
      b.textContent = INSTALL_BUTTON;
      b.addEventListener('click', () => { void offer.prompt().then(clear, clear); }); // a prompt can be used once
      panel(d).insertBefore(b, panel(d).querySelector('.in-steps'));
      buttons.push(b);
    }
  });
  env.on('appinstalled', clear);
}

if (typeof document !== 'undefined' && typeof window !== 'undefined' && document.querySelector('[data-guide]')) {
  const start = (): void => {
    mountInstall(document, {
      userAgent: navigator.userAgent, maxTouchPoints: navigator.maxTouchPoints || 0, standalone: isStandalone(window as never),
      on: (type, fn) => window.addEventListener(type, fn),
    });
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
}
