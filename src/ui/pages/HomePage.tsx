import { useState } from 'react';
import { Link } from 'react-router';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../../db/database';
import { loadSampleData } from '../../db/seed';
import { attempts } from '../../model/mastery';

/** Strona główna: liczby i szybki dostęp do nauki, biblioteki, zestawów i narzędzi. */
export function HomePage() {
  const counts = useLiveQuery(async () => {
    const [words, sentences, decks, progress] = await Promise.all([
      db.words.count(),
      db.sentences.count(),
      db.decks.count(),
      db.progress.toArray(),
    ]);
    const practiced = progress.filter((p) => attempts(p) > 0).length;
    const difficult = progress.filter((p) => p.difficult).length;
    return { words, sentences, decks, practiced, difficult };
  });
  const [message, setMessage] = useState('');

  async function handleLoadSample() {
    try {
      const r = await loadSampleData(db);
      setMessage(`Wczytano ${r.words} słów i ${r.sentences} zdań.`);
    } catch (e) {
      setMessage((e as Error).message);
    }
  }

  if (!counts) return <p>Ładowanie…</p>;

  return (
    <section>
      <h1>Nauka chińskiego z fiszek</h1>
      <div className="stat-row">
        <div className="stat"><strong>{counts.words}</strong><span>słów</span></div>
        <div className="stat"><strong>{counts.sentences}</strong><span>zdań</span></div>
        <div className="stat"><strong>{counts.decks}</strong><span>zestawów</span></div>
      </div>

      <div className="actions">
        <Link className="btn primary" to="/nauka">Rozpocznij naukę</Link>
        <Link className="btn" to="/slowo/nowe">+ Dodaj słowo</Link>
        <Link className="btn" to="/biblioteka">Biblioteka</Link>
        <Link className="btn" to="/zestawy">Zestawy</Link>
      </div>

      {counts.words > 0 && (
        <div className="card">
          <div className="quick-row">
            <span>Przećwiczonych fiszek: <strong>{counts.practiced}</strong> z {counts.words + counts.sentences}</span>
            <span>Trudnych: <strong>{counts.difficult}</strong></span>
          </div>
          <div className="actions">
            <Link className="btn small" to="/statystyki">Statystyki i trudne</Link>
            <Link className="btn small" to="/import">Import CSV/TSV</Link>
            <Link className="btn small" to="/ustawienia">Ustawienia i kopia</Link>
          </div>
        </div>
      )}

      {counts.words === 0 && (
        <div className="card muted-card">
          <p>Biblioteka jest pusta. Dodaj pierwsze słowo (wystarczy wpisać hanzi — reszta uzupełni się sama), zaimportuj plik z Anki albo wczytaj dane przykładowe.</p>
          <div className="actions">
            <button className="btn" onClick={handleLoadSample}>Wczytaj przykładowe dane</button>
            <Link className="btn" to="/import">Importuj CSV/TSV</Link>
          </div>
        </div>
      )}
      {message && <p className="notice" role="status">{message}</p>}
    </section>
  );
}
