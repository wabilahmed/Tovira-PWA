import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.js';
import { ErrorBoundary } from './components/ErrorBoundary.js';
import { registerServiceWorker } from './pwa/registerServiceWorker.js';
import { hasUnsavedWork } from './pwa/unsavedWork.js';
import { UpdatePrompt } from './pwa/UpdatePrompt.js';
// [P93 · owner, Prompt 90] One typeface, Geist (self-hosted, no CDN), on every screen. IBM Plex Sans Arabic stays for
// Arabic text only: Geist has no Arabic letters.
import '@fontsource/ibm-plex-sans-arabic/arabic-400.css';
import '@fontsource/ibm-plex-sans-arabic/arabic-500.css';
import '@fontsource/ibm-plex-sans-arabic/arabic-600.css';
import './styles/geist.css';
import './styles/theme.css';
import { initTheme } from './styles/theme.js';

initTheme();

const root = document.getElementById('root');
if (!root) throw new Error('#root element not found');

createRoot(root).render(
  <StrictMode>
    {/* Outside the ErrorBoundary so the "New version — Reload" prompt still shows even if a bad build
        crashed the app — reloading to the fixed build is the way out. */}
    <UpdatePrompt />
    <ErrorBoundary label="root">
      <App />
    </ErrorBoundary>
  </StrictMode>,
);

// Fire-and-forget: never blocks or breaks rendering if it fails. [P14-4b] A new build applies SILENTLY
// when nothing is unsaved (empty outbox, no live recording); otherwise the rep gets the "Reload" prompt.
void registerServiceWorker('/sw.js', { hasUnsavedWork });
