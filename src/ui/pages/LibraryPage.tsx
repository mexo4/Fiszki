import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../../db/database';
import { missingSentenceFields, missingWordFields } from '../../db/library';
import { sentenceMatches, wordMatches } from '../../model/search';
import { MissingBadges } from '../components/MissingBadges';

type Tab = 'words' | 'sentences';
const PAGE = 100;

/** Biblioteka: lista słów albo zdań z wyszukiwaniem. */
export function LibraryPage() {
  const [tab, setTab] = useState<Tab>('words');
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(PAGE);

  // Wczytujemy całą bibliotekę i filtrujemy w pamięci – przy kilku tysiącach fiszek to szybkie,
  // a pozwala szukać jednocześnie po hanzi, pinyinie bez tonów i polskim znaczeniu.
  const words = useLiveQuery(() => db.words.orderBy('createdAt').toArray());
  const sentences = useLiveQuery(() => db.sentences.orderBy('createdAt').toArray());

  const wordsById = useMemo(() => new Map((words ?? []).map((w) => [w.id, w])), [words]);
  const sentenceCount = useMemo(() => {
    const m = new Map<string, number>();
    for (const s of sentences ?? []) m.set(s.wordId, (m.get(s.wordId) ?? 0) + 1);
    return m;
  }, [sentences]);

  if (!words || !sentences) return <p>Ładowanie…</p>;

  const filteredWords = words.filter((w) => wordMatches(w, query));
  const filteredSentences = sentences.filter((s) => sentenceMatches(s, query));
  const total = tab === 'words' ? filteredWords.length : filteredSentences.length;

  return (
    <section>
      <h1>Biblioteka</h1>
      <div className="tabs" role="tablist">
        <button role="tab" aria-selected={tab === 'words'} className={tab === 'words' ? 'active' : ''}
          onClick={() => setTab('words')}>Słowa ({words.length})</button>
        <button role="tab" aria-selected={tab === 'sentences'} className={tab === 'sentences' ? 'active' : ''}
          onClick={() => setTab('sentences')}>Zdania ({sentences.length})</button>
      </div>
      <input
        className="search" type="search" value={query}
        placeholder="Szukaj: 学, xue, uczyć…"
        onChange={(e) => { setQuery(e.target.value); setLimit(PAGE); }}
        aria-label="Szukaj w bibliotece"
      />
      <p className="muted">Wyniki: {total}</p>

      {tab === 'words' ? (
        <ul className="list">
          {filteredWords.slice(0, limit).map((w) => (
            <li key={w.id}>
              <Link to={`/slowo/${w.id}`} className="list-item">
                <span className="hanzi-sm">{w.hanzi}</span>
                <span className="grow">
                  <span className="pinyin">{w.pinyin}</span> {w.meaningPl}
                  <MissingBadges fields={missingWordFields(w)} />
                </span>
                <span className="muted small">{sentenceCount.get(w.id) ?? 0} zd.</span>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <ul className="list">
          {filteredSentences.slice(0, limit).map((s) => {
            const w = wordsById.get(s.wordId);
            return (
              <li key={s.id}>
                <Link to={`/slowo/${s.wordId}`} className="list-item">
                  <span className="grow">
                    <span className="hanzi-line">{s.hanzi}</span>
                    <span className="small"> {s.translationPl}</span>
                    <MissingBadges fields={missingSentenceFields(s)} />
                  </span>
                  <span className="small muted" title="Słowo, do którego należy zdanie">→ {w?.hanzi ?? '?'}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
      {total > limit && (
        <button className="btn" onClick={() => setLimit(limit + PAGE)}>Pokaż więcej ({total - limit})</button>
      )}
      {words.length === 0 && <p>Biblioteka jest pusta. <Link to="/slowo/nowe">Dodaj pierwsze słowo</Link>.</p>}
    </section>
  );
}
