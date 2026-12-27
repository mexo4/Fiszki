import { HashRouter, NavLink, Route, Routes } from 'react-router';
import { HomePage } from './ui/pages/HomePage';
import { LibraryPage } from './ui/pages/LibraryPage';
import { WordDetailPage } from './ui/pages/WordDetailPage';
import { WordEditPage } from './ui/pages/WordEditPage';

/**
 * Główny komponent: nawigacja + mapa adresów (routing).
 * HashRouter trzyma adres po znaku "#" (np. /#/biblioteka), więc aplikacja działa
 * jako zwykłe pliki statyczne – bez konfiguracji serwera i offline.
 *
 * W menu są tylko widoki, które już działają. Kolejne (nauka, zestawy, import,
 * statystyki, ustawienia) dojdą w następnych etapach.
 */
export function App() {
  return (
    <HashRouter>
      <header className="topbar">
        <NavLink to="/" className="brand">Fiszki 中文</NavLink>
        <nav>
          <NavLink to="/" end>Start</NavLink>
          <NavLink to="/biblioteka">Biblioteka</NavLink>
          <NavLink to="/slowo/nowe">+ Słowo</NavLink>
        </nav>
      </header>
      <main className="container">
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/biblioteka" element={<LibraryPage />} />
          <Route path="/slowo/nowe" element={<WordEditPage />} />
          <Route path="/slowo/:id" element={<WordDetailPage />} />
          <Route path="/slowo/:id/edytuj" element={<WordEditPage />} />
          <Route path="*" element={<p>Nie ma takiej strony.</p>} />
        </Routes>
      </main>
    </HashRouter>
  );
}
