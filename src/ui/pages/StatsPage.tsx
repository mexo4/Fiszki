import { Link } from 'react-router';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../../db/database';
import { computeStats } from '../../db/stats';
import { setDifficult } from '../../db/progress';
import { sentenceKey, wordKey } from '../../model/types';
import { SpeakButton } from '../components/SpeakButton';

/** Widok 8: statystyki oraz lista trudnych fiszek. */
export function StatsPage() {
  const stats = useLiveQuery(async () => {
    const [words, sentences, progress, decks, deckItems] = await Promise.all([
      db.words.toArray(),
      db.sentences.toArray(),
      db.progress.toArray(),
      db.decks.orderBy('name').toArray(),
      db.deckItems.toArray(),
    ]);
    return computeStats(words, sentences, progress, decks, deckItems);
  });

  if (!stats) return <p>Ładowanie…</p>;

  return (
    <section>
      <h1>Statystyki</h1>
      <div className="stat-grid">
        <div className="stat"><strong>{stats.totalCards}</strong><span>wszystkich fiszek</span></div>
        <div className="stat"><strong>{stats.wordCount}</strong><span>słów</span></div>
        <div className="stat"><strong>{stats.sentenceCount}</strong><span>zdań</span></div>
        <div className="stat"><strong>{stats.practicedUniqueCards}</strong><span>przećwiczonych (unikalnych)</span></div>
        <div className="stat"><strong>{stats.masteredUniqueCards}</strong><span>opanowanych (≥3× pod rząd)</span></div>
        <div className="stat"><strong>{stats.difficultCount}</strong><span>trudnych</span></div>
      </div>

      <div className="card">
        <h3>Odpowiedzi</h3>
        <p>
          Łączna liczba ocen (prób): <strong>{stats.totalReviews}</strong> ({stats.totalKnown} umiem / {stats.totalUnknown} nie umiem).
          {' '}Skuteczność: <strong>{stats.accuracy === null ? '—' : `${Math.round(stats.accuracy * 100)}%`}</strong>.
        </p>
        <p className="muted small">
          Liczba prób jest liczona osobno od liczby unikalnych opanowanych fiszek.
        </p>
      </div>

      <h2>Postęp w zestawach</h2>
      {stats.deckStats.length === 0 ? (
        <p className="muted">Brak zestawów. <Link to="/zestawy">Utwórz zestaw</Link>.</p>
      ) : (
        <ul className="list">
          {stats.deckStats.map((ds) => {
            const pct = ds.totalCards ? Math.round((ds.masteredCards / ds.totalCards) * 100) : 0;
            return (
              <li key={ds.deck.id} className="card">
                <div className="deck-row">
                  <div className="grow">
                    <strong>{ds.deck.name}</strong>
                    <div className="small muted">
                      {ds.wordCount} słów, {ds.sentenceCount} zdań · przećwiczone: {ds.practicedCards}/{ds.totalCards} · opanowane: {ds.masteredCards}/{ds.totalCards} ({pct}%)
                    </div>
                  </div>
                  <Link className="btn small" to={`/nauka?zakres=deck&zestaw=${ds.deck.id}`}>Ucz się</Link>
                </div>
                <div className="progress-bar"><div style={{ width: `${pct}%` }} /></div>
              </li>
            );
          })}
        </ul>
      )}

      <div className="section-head">
        <h2>Trudne fiszki ({stats.difficultCount})</h2>
        {stats.difficultCount > 0 && (
          <Link className="btn small primary" to="/nauka?zakres=difficult">Ćwicz trudne</Link>
        )}
      </div>
      {stats.difficultCount === 0 && <p className="muted">Nie masz żadnych fiszek oznaczonych jako trudne.</p>}

      {stats.difficultWords.length > 0 && (
        <div className="card">
          <h3>Trudne słowa</h3>
          <ul className="list">
            {stats.difficultWords.map((w) => (
              <li key={w.id} className="list-row">
                <Link to={`/slowo/${w.id}`} className="list-item grow">
                  <span className="hanzi-sm" lang="zh-CN">{w.hanzi}</span>
                  <span className="grow"><span className="pinyin">{w.pinyin}</span> {w.meaningPl}</span>
                </Link>
                <SpeakButton text={w.hanzi} label="" />
                <button className="btn small" type="button" onClick={() => void setDifficult(db, wordKey(w.id), false)}>
                  Zdejmij
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {stats.difficultSentences.length > 0 && (
        <div className="card">
          <h3>Trudne zdania</h3>
          <ul className="list">
            {stats.difficultSentences.map(({ sentence, word }) => (
              <li key={sentence.id} className="list-row">
                <Link to={`/slowo/${sentence.wordId}`} className="list-item grow">
                  <span className="grow">
                    <span className="hanzi-line" lang="zh-CN">{sentence.hanzi}</span>
                    <div className="small muted">{sentence.translationPl} (słowo: {word?.hanzi ?? '?'})</div>
                  </span>
                </Link>
                <SpeakButton text={sentence.hanzi} label="" />
                <button className="btn small" type="button" onClick={() => void setDifficult(db, sentenceKey(sentence.id), false)}>
                  Zdejmij
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
