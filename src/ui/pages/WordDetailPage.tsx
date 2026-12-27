import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../../db/database';
import {
  addSentence, deleteSentence, deleteWord, getWordWithSentences, missingSentenceFields,
  missingWordFields, updateSentence,
} from '../../db/library';
import { decksOfWord } from '../../db/decks';
import { MASTERY_LABELS, masteryOf } from '../../model/mastery';
import { sentenceKey, wordKey, type Progress } from '../../model/types';
import { MissingBadges } from '../components/MissingBadges';
import { SentenceForm } from '../components/SentenceForm';

function MasteryBadge({ progress }: { progress: Progress | undefined }) {
  const m = masteryOf(progress);
  return <span className={`badge mastery-${m}`}>{MASTERY_LABELS[m]}</span>;
}

/** Szczegóły słowa wraz z przypisanymi zdaniami. Każda fiszka pokazuje własny stan nauki. */
export function WordDetailPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const [editingId, setEditingId] = useState<string | null>(null);

  const data = useLiveQuery(async () => {
    const ws = await getWordWithSentences(db, id);
    if (!ws) return null;
    const keys = [wordKey(id), ...ws.sentences.map((s) => sentenceKey(s.id))];
    const progress = await db.progress.bulkGet(keys);
    return { ...ws, progress, decks: await decksOfWord(db, id) };
  }, [id]);

  if (data === undefined) return <p>Ładowanie…</p>;
  if (data === null) return <p>Nie znaleziono słowa. <Link to="/biblioteka">Wróć do biblioteki</Link></p>;

  const { word, sentences, progress, decks } = data;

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

  return (
    <section>
      <p><Link to="/biblioteka">← Biblioteka</Link></p>
      <div className="card word-card">
        <div className="word-head">
          <span className="hanzi-lg" lang="zh-CN">{word.hanzi}</span>
          <div>
            <div className="pinyin big">{word.pinyin || <em className="muted">brak pinyinu</em>}</div>
            <div>{word.meaningPl}</div>
            {word.extraMeanings && <div className="muted">{word.extraMeanings}</div>}
          </div>
        </div>
        <div className="meta">
          <span className="badge">{word.hskLevel ? `HSK ${word.hskLevel}` : 'HSK: nieznany'}</span>
          {word.topics.map((t) => <span key={t} className="badge">{t}</span>)}
          <MasteryBadge progress={progress[0]} />
          {progress[0]?.difficult && <span className="badge warn">trudna</span>}
          <MissingBadges fields={missingWordFields(word)} />
        </div>
        {word.notes && <p className="notes">{word.notes}</p>}
        <p className="small muted">
          Zestawy: {decks.length ? decks.map((d) => d.name).join(', ') : 'brak'}
        </p>
        <div className="actions">
          <Link className="btn" to={`/slowo/${word.id}/edytuj`}>Edytuj słowo</Link>
          <button className="btn danger" onClick={handleDeleteWord}>Usuń słowo</button>
        </div>
      </div>

      <h2>Zdania ({sentences.length})</h2>
      {sentences.length === 0 && <p className="muted">To słowo nie ma jeszcze zdań.</p>}
      <ul className="list">
        {sentences.map((s, i) => (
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
                <div className="hanzi-line" lang="zh-CN">{s.hanzi}</div>
                {s.pinyin && <div className="pinyin">{s.pinyin}</div>}
                {s.translationPl && <div>{s.translationPl}</div>}
                {s.notes && <div className="small muted">{s.notes}</div>}
                <div className="meta">
                  <MasteryBadge progress={progress[i + 1]} />
                  {progress[i + 1]?.difficult && <span className="badge warn">trudna</span>}
                  <MissingBadges fields={missingSentenceFields(s)} />
                </div>
                <div className="actions">
                  <button className="btn small" onClick={() => setEditingId(s.id)}>Edytuj</button>
                  <button className="btn small danger" onClick={() => handleDeleteSentence(s.id, s.hanzi)}>Usuń</button>
                </div>
              </>
            )}
          </li>
        ))}
      </ul>

      <h3>Dodaj zdanie do {word.hanzi}</h3>
      <SentenceForm submitLabel="Dodaj zdanie" onSubmit={async (d) => { await addSentence(db, word.id, d); }} />
    </section>
  );
}
