/**
 * How the page that runs Meta's sign-up is opened. In a browser tab: a real link in a new tab. In the installed app
 * the sign-up must leave the app: on an iPhone or iPad the link opens Safari (the x-safari-https scheme), on Android an
 * ordinary new-tab link opens the browser; in both the link can also be copied and opened anywhere.
 */
export interface LinkEnv { installed: boolean; ios: boolean }
interface Win {
  matchMedia?: (q: string) => { matches: boolean };
  navigator?: { standalone?: boolean; userAgent?: string; platform?: string; maxTouchPoints?: number };
}

export function linkEnv(win: Win = window as unknown as Win): LinkEnv {
  const nav = win.navigator ?? {};
  const installed = nav.standalone === true || (win.matchMedia?.('(display-mode: standalone)').matches ?? false);
  const ios = /iPad|iPhone|iPod/.test(nav.userAgent ?? '') || (nav.platform === 'MacIntel' && (nav.maxTouchPoints ?? 0) > 1);
  return { installed, ios };
}

/** The same address, opened by Safari from the installed app on an iPhone. */
export const safariUrl = (url: string): string => url.replace(/^http(s?):\/\//, 'x-safari-http$1://');
