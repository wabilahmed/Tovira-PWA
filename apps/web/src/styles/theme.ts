/**
 * [P93 · owner, Prompt 90] One theme: Marker light (plan/brand.md). "Remove the theme switch and the old dark and light
 * palettes. Migrate any saved preference without error." There is nothing to choose and nothing to store: every page
 * is the Marker look, signed in or not, whatever the device prefers.
 *
 * What is left here is the migration. A browser that used the app before may hold a saved choice ('tovira.theme':
 * 'vault', 'ledger' or 'system') and the "signed in on this browser" hint that picked the palette before first paint
 * ('tovira.signedIn'). Both are deleted on boot. A missing key, a value nobody ever wrote, or storage that throws
 * (private mode, storage switched off) all end the same way: Marker, and no error.
 */
export const THEME_COLOR = '#FAFAFA';

/** The keys older builds wrote. Never read for a decision; only removed. */
export const LEGACY_THEME_KEYS = ['tovira.theme', 'tovira.signedIn'] as const;

/** Pin Marker and drop any saved choice. Called before first paint (main.tsx); the same steps as the app.html script. */
export function initTheme(): void {
  if (typeof document !== 'undefined') {
    document.documentElement.setAttribute('data-theme', 'marker');
    for (const m of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')) {
      m.setAttribute('content', THEME_COLOR);
      m.removeAttribute('media');
    }
  }
  for (const k of LEGACY_THEME_KEYS) {
    try {
      localStorage.removeItem(k);
    } catch {
      /* private mode, or storage switched off: there is nothing to migrate */
    }
  }
}
