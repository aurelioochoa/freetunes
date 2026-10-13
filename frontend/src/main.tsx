import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);

// Offline shell: cache index + docs so Settings and the user guide open
// while the dev server restarts. Guarded — never breaks the UI if the
// service worker is missing (e.g. file:// preview).
try {
  if ('serviceWorker' in navigator && import.meta.env.PROD) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('/sw.js').catch(() => {});
    });
  }
} catch {
  /* private mode / unsupported browser */
}
