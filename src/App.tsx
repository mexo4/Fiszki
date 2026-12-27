import { HashRouter, NavLink, Route, Routes } from 'react-router';
import { HomePage } from './ui/pages/HomePage';
import { LibraryPage } from './ui/pages/LibraryPage';
import { WordDetailPage } from './ui/pages/WordDetailPage';
import { WordEditPage } from './ui/pages/WordEditPage';
import { StudyPage } from './ui/pages/StudyPage';
import { DecksPage } from './ui/pages/DecksPage';
import { StatsPage } from './ui/pages/StatsPage';
import { ImportPage } from './ui/pages/ImportPage';
import { SettingsPage } from './ui/pages/SettingsPage';

/**
 * Główny komponent aplikacji z kompletną nawigacją po wszystkich 10 widokach:
 * Start, Nauka (konfiguracja + fiszka + podsumowanie), Biblioteka, Szczegóły słowa,
 * Dodawanie/edycja słowa, Zestawy, Statystyki i trudne, Import CSV/TSV, Ustawienia.
 */
export function App() {
  return (
    <HashRouter>
      <header className="topbar">
        <NavLink to="/" className="brand">Fiszki 中文</NavLink>
        <nav aria-label="Nawigacja główna">
          <NavLink to="/" end>Start</NavLink>
          <NavLink to="/nauka">Nauka</NavLink>
          <NavLink to="/biblioteka">Biblioteka</NavLink>
          <NavLink to="/zestawy">Zestawy</NavLink>
          <NavLink to="/statystyki">Statystyki</NavLink>
          <NavLink to="/import">Import</NavLink>
          <NavLink to="/ustawienia">Ustawienia</NavLink>
        </nav>
      </header>
      <main className="container">
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/nauka" element={<StudyPage />} />
          <Route path="/biblioteka" element={<LibraryPage />} />
          <Route path="/slowo/nowe" element={<WordEditPage />} />
          <Route path="/slowo/:id" element={<WordDetailPage />} />
          <Route path="/slowo/:id/edytuj" element={<WordEditPage />} />
          <Route path="/zestawy" element={<DecksPage />} />
          <Route path="/statystyki" element={<StatsPage />} />
          <Route path="/import" element={<ImportPage />} />
          <Route path="/ustawienia" element={<SettingsPage />} />
          <Route path="*" element={<p>Nie ma takiej strony.</p>} />
        </Routes>
      </main>
    </HashRouter>
  );
}
