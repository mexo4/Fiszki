import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../../db/database';
import { missingSentenceFields, missingWordFields } from '../../db/library';
import { sentenceMatches, wordMatches } from '../../model/search';
import { MASTERY_LABELS, masteryOf } from '../../model/mastery';
import { sentenceKey, wordKey, type CardKey, type Mastery, type Progress } from '../../model/types';
import { MissingBadges } from '../components/MissingBadges';
import { SpeakButton } from '../components/SpeakButton';

type Tab = 'words' | 'sentences';
const PAGE = 100;

/** Biblioteka: przegląd słów i zdań z wyszukiwaniem (hanzi, pinyin bez tonów, polski, temat) oraz filtrami. */
export function LibraryPage() {
  const [tab, setTab] = useState<Tab>('words');
  const [query, setQuery] = useState('');
  const [hskFilter, setHskFilter] = useState('all'); // all | missing | 1..9
  const [topicFilter, setTopicFilter] = useState('all'); // all | missing | <topic>
  const [deckFilter, setDeckFilter] = useState('all'); // all | <deckId>
  const [masteryFilter, setMasteryFilter] = useState<'all' | Mastery>('all');
  const [onlyMissing, setOnlyMissing] = useState(false);
  const [onlyDifficult, setOnlyDifficult] = useState(false);
  const [limit, setLimit] = useState(PAGE);

  const data = useLiveQuery(async () => {
    const [words, sentences, progressList, decks, deckItems] = await Promise.all([
      db.words.orderBy('createdAt').toArray(),
      db.sentences.orderBy('createdAt').toArray(),
      db.progress.toArray(),
      db.decks.orderBy('name').toArray(),
      db.deckItems.toArray(),
    ]);
    return { words, sentences, progressList, decks, deckItems };
  });

  const derived = useMemo(() => {
    if (!data) return null;
    const wordsById = new Map(data.words.map((w) => [w.id, w]));
    const pMap = new Map<CardKey, Progress>(data.progressList.map((p) => [p.cardKey, p]));
    const sentenceCount = new Map<string, number>();
    for (const s of data.sentences) sentenceCount.set(s.wordId, (sentenceCount.get(s.wordId) ?? 0) + 1);
    const topicSet = new Set<string>();
    for (const w of data.words) for (const t of w.topics) topicSet.add(t);
    const deckWordIds = new Map<string, Set<string>>();
    for (const di of data.deckItems) {
      const set = deckWordIds.get(di.deckId) ?? new Set<string>();
      set.add(di.wordId);
      deckWordIds.set(di.deckId, set);
    }
    return { wordsById, pMap, sentenceCount, topics: [...topicSet].sort((a, b) => a.localeCompare(b, 'pl')), deckWordIds };
  }, [data]);

  if (!data || !derived) return <p>Ładowanie…</p>;

  const { words, sentences, decks } = data;
  const { wordsById, pMap, sentenceCount, topics, deckWordIds } = derived;
  const allowedDeckWords = deckFilter !== 'all' ? deckWordIds.get(deckFilter) ?? new Set<string>() : null;

  const filteredWords = words.filter((w) => {
    if (!wordMatches(w, query)) return false;
    if (allowedDeckWords && !allowedDeckWords.has(w.id)) return false;
    if (hskFilter === 'missing' && w.hskLevel !== null) return false;
    if (hskFilter !== 'all' && hskFilter !== 'missing' && w.hskLevel !== Number(hskFilter)) return false;
    if (topicFilter === 'missing' && w.topics.length > 0) return false;
    if (topicFilter !== 'all' && topicFilter !== 'missing' && !w.topics.includes(topicFilter)) return false;
    const p = pMap.get(wordKey(w.id));
    if (masteryFilter !== 'all' && masteryOf(p) !== masteryFilter) return false;
    if (onlyDifficult && !p?.difficult) return false;
    if (onlyMissing && missingWordFields(w).length === 0) return false;
    return true;
  });

  const filteredSentences = sentences.filter((s) => {
    const w = wordsById.get(s.wordId);
    if (!sentenceMatches(s, query) && !(w && wordMatches(w, query))) return false;
    if (allowedDeckWords && !allowedDeckWords.has(s.wordId)) return false;
    if (hskFilter === 'missing' && w?.hskLevel !== null) return false;
    if (hskFilter !== 'all' && hskFilter !== 'missing' && w?.hskLevel !== Number(hskFilter)) return false;
    if (topicFilter === 'missing' && (w?.topics.length ?? 0) > 0) return false;
    if (topicFilter !== 'all' && topicFilter !== 'missing' && !w?.topics.includes(topicFilter)) return false;
    const p = pMap.get(sentenceKey(s.id));
    if (masteryFilter !== 'all' && masteryOf(p) !== masteryFilter) return false;
    if (onlyDifficult && !p?.difficult) return false;
    if (onlyMissing && missingSentenceFields(s).length === 0) return false;
    return true;
  });

  const total = tab === 'words' ? filteredWords.length : filteredSentences.length;
  const hasFilters = hskFilter !== 'all' || topicFilter !== 'all' || deckFilter !== 'all' || masteryFilter !== 'all' || onlyMissing || onlyDifficult;

  function resetFilters() {
    setQuery(''); setHskFilter('all'); setTopicFilter('all'); setDeckFilter('all');
    setMasteryFilter('all'); setOnlyMissing(false); setOnlyDifficult(false); setLimit(PAGE);
  }

  return (
    <section>
      <div className="section-head">
        <h1>Biblioteka</h1>
        <Link className="btn primary small" to="/slowo/nowe">+ Słowo</Link>
      </div>

      <div className="tabs" role="tablist">
        <button role="tab" aria-selected={tab === 'words'} className={tab === 'words' ? 'active' : ''}
          onClick={() => setTab('words')}>Słowa ({words.length})</button>
        <button role="tab" aria-selected={tab === 'sentences'} className={tab === 'sentences' ? 'active' : ''}
          onClick={() => setTab('sentences')}>Zdania ({sentences.length})</button>
      </div>

      <input
        className="search" type="search" value={query}
        placeholder="Szukaj: 学, xue, uczyć, szkoła…"
        onChange={(e) => { setQuery(e.target.value); setLimit(PAGE); }}
        aria-label="Szukaj w bibliotece"
      />

      <div className="filters-row">
        <select aria-label="Filtr HSK" value={hskFilter} onChange={(e) => setHskFilter(e.target.value)}>
          <option value="all">HSK: wszystkie</option>
          <option value="missing">HSK: brak</option>
          {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => <option key={n} value={n}>HSK {n}</option>)}
        </select>
        <select aria-label="Filtr tematu" value={topicFilter} onChange={(e) => setTopicFilter(e.target.value)}>
          <option value="all">Temat: wszystkie</option>
          <option value="missing">Temat: brak</option>
          {topics.map((t) => <option key={t} value={t}>{t}</option>)}
        </select>
        <select aria-label="Filtr zestawu" value={deckFilter} onChange={(e) => setDeckFilter(e.target.value)}>
          <option value="all">Zestaw: wszystkie</option>
          {decks.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
        </select>
        <select aria-label="Filtr opanowania" value={masteryFilter} onChange={(e) => setMasteryFilter(e.target.value as 'all' | Mastery)}>
          <option value="all">Stan: wszystkie</option>
          {(Object.keys(MASTERY_LABELS) as Mastery[]).map((m) => (
            <option key={m} value={m}>{MASTERY_LABELS[m]}</option>
          ))}
        </select>
      </div>

      <div className="filters-checks small">
        <label className="chip-check">
          <input type="checkbox" checked={onlyDifficult} onChange={(e) => setOnlyDifficult(e.target.checked)} />
          <span>Tylko trudne</span>
        </label>
        <label className="chip-check">
          <input type="checkbox" checked={onlyMissing} onChange={(e) => setOnlyMissing(e.target.checked)} />
          <span>Tylko z brakami</span>
        </label>
        {hasFilters && <button type="button" className="link-btn small" onClick={resetFilters}>Wyczyść filtry</button>}
        <span className="muted grow right-text">Wyniki: {total}</span>
      </div>

      {tab === 'words' ? (
        <ul className="list">
          {filteredWords.slice(0, limit).map((w) => {
            const p = pMap.get(wordKey(w.id));
            return (
              <li key={w.id} className="list-row">
                <Link to={`/slowo/${w.id}`} className="list-item grow">
                  <span className="hanzi-sm" lang="zh-CN">{w.hanzi}</span>
                  <span className="grow">
                    <span className="pinyin">{w.pinyin}</span> {w.meaningPl}
                    {p?.difficult && <span className="badge warn ml">trudna</span>}
                    <MissingBadges fields={missingWordFields(w)} />
                  </span>
                  <span className="muted small">{sentenceCount.get(w.id) ?? 0} zd.</span>
                </Link>
                <SpeakButton text={w.hanzi} label="" title={`Odtwórz wymowę: ${w.hanzi}`} />
              </li>
            );
          })}
        </ul>
      ) : (
        <ul className="list">
          {filteredSentences.slice(0, limit).map((s) => {
            const w = wordsById.get(s.wordId);
            const p = pMap.get(sentenceKey(s.id));
            return (
              <li key={s.id} className="list-row">
                <Link to={`/slowo/${s.wordId}`} className="list-item grow">
                  <span className="grow">
                    <span className="hanzi-line" lang="zh-CN">{s.hanzi}</span>
                    <span className="small"> {s.translationPl}</span>
                    {p?.difficult && <span className="badge warn ml">trudne</span>}
                    <MissingBadges fields={missingSentenceFields(s)} />
                  </span>
                  <span className="small muted" title="Słowo, do którego należy zdanie">→ {w?.hanzi ?? '?'}</span>
                </Link>
                <SpeakButton text={s.hanzi} label="" title={`Odtwórz wymowę zdania: ${s.hanzi}`} />
              </li>
            );
          })}
        </ul>
      )}
      {total > limit && (
        <button className="btn" onClick={() => setLimit(limit + PAGE)}>Pokaż więcej ({total - limit})</button>
      )}
      {words.length === 0 && <p>Biblioteka jest pusta. <Link to="/slowo/nowe">Dodaj pierwsze słowo</Link>.</p>}
      {words.length > 0 && total === 0 && <p className="muted">Brak wyników dla wybranych filtrów.</p>}
    </section>
  );
}
