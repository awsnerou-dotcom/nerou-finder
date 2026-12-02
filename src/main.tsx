import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import * as Sentry from '@sentry/react';
import App from './App.tsx';
import './index.css';
import { CurrencyProvider } from './currencyContext.tsx';
import { applyStoredThemeOnBoot } from './lib/theme.js';
import { captureInstallPrompt } from './lib/installPrompt.js';
import { installStaleBundleRecovery } from './lib/chunkRecovery.js';
import { captureTouch } from './lib/attribution.js';
import { AppErrorBoundary } from './components/AppErrorBoundary.tsx';

// Must run before the first paint, outside React - applying the stored theme preference only
// after React mounts would flash the wrong theme (light) for a frame on every load for users
// who've chosen dark.
applyStoredThemeOnBoot();

// Chrome offers "install this site as an app" only once, early: listen from the start so the install page can use it.
captureInstallPrompt();

// Remember the first page of this visit (and where it came from) before anything changes the address: an inquiry carries it, if the admin switched that on.
captureTouch();

// Browser-side error monitoring: dormant unless VITE_SENTRY_DSN is set at build time (same
// activate-on-env-var pattern as the server's SENTRY_DSN in server.ts) - catches React render
// crashes and unhandled promise rejections that never reach the backend at all.
if (import.meta.env.VITE_SENTRY_DSN) {
  Sentry.init({
    dsn: import.meta.env.VITE_SENTRY_DSN,
    environment: import.meta.env.MODE,
    tracesSampleRate: 0.1
  });
}

// After an update, a page opened earlier asks for script files that no longer exist: reload once instead of crashing.
installStaleBundleRecovery();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AppErrorBoundary>
      <CurrencyProvider>
        <App />
      </CurrencyProvider>
    </AppErrorBoundary>
  </StrictMode>,
);

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch((err) => {
      console.error('Service worker registration failed:', err);
    });
  });
}
