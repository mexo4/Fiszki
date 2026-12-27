import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import './styles.css';

// Prosimy przeglądarkę o trwałe miejsce na dane (ważne na telefonach i przy PWA).
void navigator.storage?.persist?.();

// Rejestrujemy Service Worker tylko w wersji produkcyjnej (GitHub Pages / HTTPS).
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
