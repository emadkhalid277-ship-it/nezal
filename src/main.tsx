import {createRoot} from 'react-dom/client';
import {registerSW} from 'virtual:pwa-register';
import App from './App.tsx';
import './index.css';
import {attemptControlledChunkReload} from './utils/lazyWithRetry.ts';

window.addEventListener('vite:preloadError', (event) => {
  event.preventDefault();
  attemptControlledChunkReload();
});

if ('serviceWorker' in navigator) {
  registerSW({
    immediate: true,
    onRegisteredSW(_swUrl, registration) {
      if (registration) {
        // Periodically check for updates when online without interrupting an active match
        setInterval(() => {
          if (navigator.onLine) {
            registration.update().catch(() => {});
          }
        }, 60 * 60 * 1000);
      }
    },
    onRegisterError(error) {
      console.warn('PWA service worker registration warning:', error);
    },
  });
}

createRoot(document.getElementById('root')!).render(<App />);
