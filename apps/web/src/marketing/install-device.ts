/**
 * [P98 · owner, Prompt 93, 7 Dec] The small facts the /install page's script needs, kept apart from the pictures
 * (install-steps.ts) so the script a visitor downloads does not carry the drawings a second time.
 */
export type Device = 'iphone' | 'android' | 'computer';
export const DEVICES: Device[] = ['iphone', 'android', 'computer'];

export const INSTALLED_LINE = 'Tovira is already on your home screen.';
export const INSTALL_BUTTON = 'Install Tovira';

/** Which device's steps to show first, from the browser's own description of itself. */
export function detectDevice(userAgent: string, maxTouchPoints = 0): Device {
  if (/iPhone|iPad|iPod/i.test(userAgent)) return 'iphone';
  if (/Macintosh/i.test(userAgent) && maxTouchPoints > 1) return 'iphone'; // an iPad that says it is a Mac
  if (/Android/i.test(userAgent)) return 'android';
  return 'computer';
}
