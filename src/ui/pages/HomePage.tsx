import { useState } from 'react';
import { Link } from 'react-router';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../../db/database';
import { loadSampleData } from '../../db/seed';

/** Strona główna: podstawowe liczby i szybki dostęp do biblioteki. */
export function HomePage() {
  // useLiveQuery wykonuje zapytanie i AUTOMATYCZNIE odświeża widok, gdy dane w bazie się zmienią.
  const counts = useLiveQuery(async () => ({
    words: await db.words.count(),
    sentences: await db.sentences.count(),
    decks: await db.decks.count(),
  }));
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
        <Link className="btn primary" to="/biblioteka">Przeglądaj bibliotekę</Link>
        <Link className="btn" to="/slowo/nowe">Dodaj słowo</Link>
      </div>

      {counts.words === 0 && (
        <div className="card muted-card">
          <p>Biblioteka jest pusta. Dodaj pierwsze słowo albo wczytaj kilka przykładowych fiszek, żeby wypróbować aplikację.</p>
          <button className="btn" onClick={handleLoadSample}>Wczytaj przykładowe dane</button>
        </div>
      )}
      {message && <p className="notice" role="status">{message}</p>}
    </section>
  );
}
