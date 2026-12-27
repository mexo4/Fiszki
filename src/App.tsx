import { useEffect } from 'react';
import { HashRouter, Link, NavLink, Route, Routes } from 'react-router';
import { db } from './db/database';
import { silentCleanWordMeanings } from './db/library';
import { syncWithGist } from './db/sync';
import { loadSettings, saveSettings } from './model/settings';
import { HomePage } from './ui/pages/HomePage';
import { LibraryPage } from './ui/pages/LibraryPage';
import { WordDetailPage } from './ui/pages/WordDetailPage';
import { WordEditPage } from './ui/pages/WordEditPage';
import { StudyPage } from './ui/pages/StudyPage';
import { ModesPage } from './ui/pages/ModesPage';
import { DecksPage } from './ui/pages/DecksPage';
import { StatsPage } from './ui/pages/StatsPage';
import { ImportPage } from './ui/pages/ImportPage';
import { SettingsPage } from './ui/pages/SettingsPage';

function AppLayout() {
  // Ciche czyszczenie zdublowanego pinyinu (np. „ài - to love”) oraz auto-synchronizacja w tle.
  useEffect(() => {
    void silentCleanWordMeanings(db).catch(() => {});
    const s = loadSettings();
    if (!s.syncAuto || !s.syncToken.trim() || !navigator.onLine) return;
    void syncWithGist(db, s.syncToken, s.syncGistId)
      .then((res) => {
        const latest = loadSettings();
        saveSettings({ ...latest, syncGistId: res.gistId, lastSyncedAt: res.syncedAt });
        return silentCleanWordMeanings(db);
      })
      .catch(() => {
        // Offline / błąd sieci nie blokuje lokalnego działania aplikacji.
      });
  }, []);

  return (
    <>
      <header className="topbar">
        <NavLink to="/" className="brand">Fiszki 中文</NavLink>
        <nav aria-label="Nawigacja główna">
          <NavLink to="/" end>Start</NavLink>
          <NavLink to="/tryby">Tryby</NavLink>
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
          <Route path="/tryby" element={<ModesPage />} />
          <Route path="/nauka" element={<StudyPage />} />
          <Route path="/biblioteka" element={<LibraryPage />} />
          <Route path="/slowo/nowe" element={<WordEditPage />} />
          <Route path="/slowo/:id" element={<WordDetailPage />} />
          <Route path="/slowo/:id/edytuj" element={<WordEditPage />} />
          <Route path="/zestawy" element={<DecksPage />} />
          <Route path="/statystyki" element={<StatsPage />} />
          <Route path="/import" element={<ImportPage />} />
          <Route path="/ustawienia" element={<SettingsPage />} />
          <Route
            path="*"
            element={
              <div className="card">
                <p>Nie ma takiej strony.</p>
                <Link className="btn primary" to="/">Wróć na start</Link>
              </div>
            }
          />
        </Routes>
      </main>
    </>
  );
}

export function App() {
  return (
    <HashRouter>
      <AppLayout />
    </HashRouter>
  );
}
