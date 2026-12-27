import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../../db/database';
import {
  addSentence, applyHiddenCutoffRule, deleteSentence, deleteWord, getWordWithSentences, missingSentenceFields,
  missingWordFields, setWordsHidden, updateSentence,
} from '../../db/library';
import { addWordsToDeck, decksOfWord, removeWordFromDeck } from '../../db/decks';
import { setDifficult } from '../../db/progress';
import { attempts, MASTERY_LABELS, masteryOf } from '../../model/mastery';
import { stripDuplicatedPinyin } from '../../model/search';
import { sentenceKey, wordKey, type CardKey, type Progress } from '../../model/types';
import { MissingBadges } from '../components/MissingBadges';
import { SentenceForm } from '../components/SentenceForm';
import { SpeakButton } from '../components/SpeakButton';

function formatLastDate(ts: number | null): string {
  if (!ts) return 'brak prób';
  return new Date(ts).toLocaleDateString('pl-PL');
}

function ProgressInfo({ progress }: { progress: Progress | undefined }) {
  const m = masteryOf(progress);
  const total = progress ? attempts(progress) : 0;
  return (
    <span className="meta-inline">
      <span className={`badge mastery-${m}`}>{MASTERY_LABELS[m]}</span>
      {progress?.difficult && <span className="badge warn">trudna</span>}
      {total > 0 && (
        <span className="small muted">
          {progress!.knownCount}✓ / {progress!.unknownCount}✗ ({formatLastDate(progress!.lastReviewedAt)})
        </span>
      )}
    </span>
  );
}

/** Szczegóły słowa wraz z przypisanymi zdaniami. Każda fiszka ma własną wymowę i postęp. */
export function WordDetailPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [hideMessage, setHideMessage] = useState('');

  const data = useLiveQuery(async () => {
    const ws = await getWordWithSentences(db, id);
    if (!ws) return null;
    const keys = [wordKey(id), ...ws.sentences.map((s) => sentenceKey(s.id))];
    const progress = await db.progress.bulkGet(keys);
    const [decks, allDecks] = await Promise.all([decksOfWord(db, id), db.decks.orderBy('name').toArray()]);
    return { ...ws, progress, decks, allDecks };
  }, [id]);

  if (data === undefined) return <p>Ładowanie…</p>;
  if (data === null) return <p>Nie znaleziono słowa. <Link to="/biblioteka">Wróć do biblioteki</Link></p>;

  const { word, sentences, progress, decks, allDecks } = data;
  const wordDeckIds = new Set(decks.map((d) => d.id));

  async function handleDeleteWord() {
    const msg = sentences.length > 0
      ? `Usunąć słowo ${word.hanzi} RAZEM z ${sentences.length} przypisanymi zdaniami i ich postępami? Tego nie da się cofnąć.`
      : `Usunąć słowo ${word.hanzi}? Tego nie da się cofnąć.`;
    if (!window.confirm(msg)) return;
    await deleteWord(db, word.id);
    navigate('/biblioteka');
  }

  async function handleDeleteSentence(sid: string, hanzi: string) {
    if (!window.confirm(`Usunąć zdanie „${hanzi}”? Słowo zostanie w bibliotece.`)) return;
    await deleteSentence(db, sid);
  }

  async function handleToggleDifficult(key: CardKey, current: boolean) {
    await setDifficult(db, key, !current);
  }

  async function handleToggleDeck(deckId: string) {
    if (wordDeckIds.has(deckId)) {
      await removeWordFromDeck(db, deckId, word.id);
    } else {
      await addWordsToDeck(db, deckId, [word.id]);
    }
  }

  async function handleHideAfterThis() {
    const res = await applyHiddenCutoffRule(db, word.id, 'after', true);
    setHideMessage(`Ustawiono granicę na „${word.hanzi}”: widocznych ${res.visibleTotal}, ukrytych ${res.hiddenTotal}.`);
  }

  return (
    <section>
      <p><Link to="/biblioteka">← Biblioteka</Link></p>
      <div className="card word-card">
        <div className="word-head">
          <span className="hanzi-lg" lang="zh-CN">{word.hanzi}</span>
          <div className="grow">
            <div className="pinyin big">{word.pinyin || <em className="muted">brak pinyinu</em>}</div>
            <div>{stripDuplicatedPinyin(word.pinyin, word.meaningPl) || <em className="muted">brak znaczenia</em>}</div>
            {word.extraMeanings && <div className="muted">{word.extraMeanings}</div>}
          </div>
          <SpeakButton text={word.hanzi} label="Słowo" title="Odtwórz wymowę słowa" />
        </div>
        <div className="meta">
          <span className="badge">{word.hskLevel ? `HSK ${word.hskLevel}` : 'HSK: nieznany'}</span>
          {word.topics.map((t) => <span key={t} className="badge">{t}</span>)}
          {word.hidden && <span className="badge warn">ukryte</span>}
          <ProgressInfo progress={progress[0]} />
          <MissingBadges fields={missingWordFields(word)} />
        </div>
        {word.notes && <p className="notes">{word.notes}</p>}

        {allDecks.length > 0 && (
          <div className="deck-chips">
            <span className="small muted">Zestawy: </span>
            {allDecks.map((d) => {
              const active = wordDeckIds.has(d.id);
              return (
                <button
                  key={d.id}
                  type="button"
                  className={`chip-btn ${active ? 'active' : ''}`}
                  onClick={() => handleToggleDeck(d.id)}
                  title={active ? 'Usuń słowo z tego zestawu (nie usuwa z biblioteki)' : 'Dodaj słowo do tego zestawu'}
                >
                  {active ? '✓ ' : '+ '}{d.name}
                </button>
              );
            })}
          </div>
        )}

        <div className="actions">
          <button
            className="btn small"
            onClick={() => handleToggleDifficult(wordKey(word.id), Boolean(progress[0]?.difficult))}
          >
            {progress[0]?.difficult ? '★ Zdejmij „trudna”' : '☆ Oznacz jako trudną'}
          </button>
          <button
            className="btn small"
            type="button"
            onClick={() => void setWordsHidden(db, [word.id], !word.hidden)}
          >
            {word.hidden ? 'Odkryj słowo' : 'Ukryj słowo'}
          </button>
          <button
            className="btn small"
            type="button"
            onClick={() => void handleHideAfterThis()}
            title="Odkrywa słowa do tego miejsca i ukrywa wszystkie dalsze"
          >
            Ukryj wszystkie po tym
          </button>
          <Link className="btn small" to={`/slowo/${word.id}/edytuj`}>Edytuj słowo</Link>
          <button className="btn small danger" onClick={handleDeleteWord}>Usuń słowo</button>
        </div>
        {hideMessage && <p className="notice small" role="status">{hideMessage}</p>}
      </div>

      <h2>Zdania ({sentences.length})</h2>
      {sentences.length === 0 && <p className="muted">To słowo nie ma jeszcze zdań.</p>}
      <ul className="list">
        {sentences.map((s, i) => {
          const sp = progress[i + 1];
          return (
            <li key={s.id} className="card">
              {editingId === s.id ? (
                <SentenceForm
                  initial={s}
                  submitLabel="Zapisz zmiany"
                  onSubmit={async (d) => { await updateSentence(db, s.id, d); setEditingId(null); }}
                  onCancel={() => setEditingId(null)}
                />
              ) : (
                <>
                  <div className="sentence-head">
                    <div className="grow">
                      <div className="hanzi-line" lang="zh-CN">{s.hanzi}</div>
                      {s.pinyin && <div className="pinyin">{s.pinyin}</div>}
                      {s.translationPl && <div>{s.translationPl}</div>}
                    </div>
                    <SpeakButton text={s.hanzi} label="Zdanie" title="Odtwórz wymowę zdania" />
                  </div>
                  {s.notes && <div className="small muted">{s.notes}</div>}
                  <div className="meta">
                    <ProgressInfo progress={sp} />
                    <MissingBadges fields={missingSentenceFields(s)} />
                  </div>
                  <div className="actions">
                    <button
                      className="btn small"
                      onClick={() => handleToggleDifficult(sentenceKey(s.id), Boolean(sp?.difficult))}
                    >
                      {sp?.difficult ? '★ Trudne' : '☆ Trudne'}
                    </button>
                    <button className="btn small" onClick={() => setEditingId(s.id)}>Edytuj</button>
                    <button className="btn small danger" onClick={() => handleDeleteSentence(s.id, s.hanzi)}>Usuń</button>
                  </div>
                </>
              )}
            </li>
          );
        })}
      </ul>

      <h3>Dodaj zdanie do {word.hanzi}</h3>
      <SentenceForm
        submitLabel="Dodaj zdanie"
        onSubmit={async (d) => { await addSentence(db, word.id, d); }}
        onCancel={() => navigate('/biblioteka')}
        cancelLabel="Pomiń"
      />
    </section>
  );
}
