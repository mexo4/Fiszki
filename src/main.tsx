import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import './styles.css';

// Prosimy przeglądarkę o „trwałe” miejsce na dane, żeby nie usuwała ich przy braku miejsca.
// Przeglądarka może odmówić – aplikacja działa wtedy normalnie, a kopia zapasowa (Etap 7) chroni dane.
void navigator.storage?.persist?.();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
