import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate, useParams } from 'react-router';
import { db } from '../../db/database';
import { addWord, findPotentialDuplicates, updateWord, type WordInput } from '../../db/library';
import type { Word } from '../../model/types';

/** Formularz dodawania (adres /slowo/nowe) i edycji (/slowo/:id/edytuj) słowa. */
export function WordEditPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const isNew = !id;

  const [loaded, setLoaded] = useState(isNew);
  const [hanzi, setHanzi] = useState('');
  const [pinyin, setPinyin] = useState('');
  const [meaningPl, setMeaningPl] = useState('');
  const [extraMeanings, setExtraMeanings] = useState('');
  const [hsk, setHsk] = useState(''); // '' = nieznany
  const [topics, setTopics] = useState(''); // tematy po przecinku
  const [notes, setNotes] = useState('');
  const [error, setError] = useState('');
  const [duplicates, setDuplicates] = useState<Word[]>([]);

  // Przy edycji: wczytaj istniejące słowo do pól formularza.
  useEffect(() => {
    if (!id) return;
    db.words.get(id).then((w) => {
      if (!w) { setError('Nie znaleziono słowa.'); return; }
      setHanzi(w.hanzi); setPinyin(w.pinyin); setMeaningPl(w.meaningPl);
      setExtraMeanings(w.extraMeanings); setHsk(w.hskLevel ? String(w.hskLevel) : '');
      setTopics(w.topics.join(', ')); setNotes(w.notes);
      setLoaded(true);
    });
  }, [id]);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const data: WordInput = {
      hanzi, pinyin, meaningPl, extraMeanings, notes,
      hskLevel: hsk ? Number(hsk) : null,
      topics: topics.split(/[,;]/),
    };
    try {
      if (isNew) {
        // Ostrzeżenie o duplikacie: przy pierwszym kliknięciu pokazujemy listę,
        // przy drugim („Zapisz mimo to”) zapisujemy.
        if (duplicates.length === 0) {
          const dups = await findPotentialDuplicates(db, hanzi, pinyin);
          if (dups.length > 0) { setDuplicates(dups); return; }
        }
        const word = await addWord(db, data);
        navigate(`/slowo/${word.id}`);
      } else {
        await updateWord(db, id, data);
        navigate(`/slowo/${id}`);
      }
    } catch (err) {
      setError((err as Error).message);
    }
  }

  if (!loaded) return <p>{error || 'Ładowanie…'}</p>;

  return (
    <section>
      <h1>{isNew ? 'Nowe słowo' : 'Edycja słowa'}</h1>
      <form className="form" onSubmit={handleSubmit}>
        <label>Hanzi *
          <input className="hanzi-input" value={hanzi} lang="zh-CN" required
            onChange={(e) => { setHanzi(e.target.value); setDuplicates([]); }} />
        </label>
        <label>Pinyin (z tonami)
          <input value={pinyin} onChange={(e) => { setPinyin(e.target.value); setDuplicates([]); }} placeholder="np. xué" />
        </label>
        <label>Znaczenie po polsku
          <input value={meaningPl} onChange={(e) => setMeaningPl(e.target.value)} />
        </label>
        <label>Dodatkowe znaczenia
          <input value={extraMeanings} onChange={(e) => setExtraMeanings(e.target.value)} />
        </label>
        <div className="form-row">
          <label>Poziom HSK
            <select value={hsk} onChange={(e) => setHsk(e.target.value)}>
              <option value="">nieznany</option>
              {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => <option key={n} value={n}>HSK {n}</option>)}
            </select>
          </label>
          <label className="grow">Tematy (po przecinku)
            <input value={topics} onChange={(e) => setTopics(e.target.value)} placeholder="np. szkoła, rodzina" />
          </label>
        </div>
        <label>Notatki
          <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={3} />
        </label>

        {duplicates.length > 0 && (
          <div className="notice warn" role="alert">
            W bibliotece jest już podobne słowo:{' '}
            {duplicates.map((d) => `${d.hanzi} ${d.pinyin} (${d.meaningPl || 'bez znaczenia'})`).join('; ')}.
            {' '}Kliknij ponownie, aby zapisać mimo to.
          </div>
        )}
        {error && <p className="error" role="alert">{error}</p>}
        <div className="actions">
          <button className="btn primary" type="submit">
            {duplicates.length > 0 ? 'Zapisz mimo to' : 'Zapisz'}
          </button>
          <button className="btn" type="button" onClick={() => navigate(-1)}>Anuluj</button>
        </div>
      </form>
    </section>
  );
}
