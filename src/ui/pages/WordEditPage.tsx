import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useNavigate, useParams } from 'react-router';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../../db/database';
import { addWord, findPotentialDuplicates, updateWord, type WordInput } from '../../db/library';
import { addWordsToDeck, decksOfWord } from '../../db/decks';
import type { Word } from '../../model/types';
import { hasChinese, lookupWordOffline } from '../../autofill/dict';
import { translateChineseWordFallback, translateWordMeanings } from '../../autofill/translate';
import { loadSettings } from '../../model/settings';
import { SpeakButton } from '../components/SpeakButton';

/**
 * Formularz dodawania (/slowo/nowe) i edycji (/slowo/:id/edytuj) słowa.
 *
 * AUTOMATYCZNE UZUPEŁNIANIE:
 * Po wpisaniu hanzi (np. 是):
 *  - pinyin (z tonami) uzupełnia się natychmiast OFFLINE (słownik HSK + pinyin-pro),
 *  - poziom HSK uzupełnia się OFFLINE ze słownika HSK (11 470 haseł),
 *  - znaczenie po polsku i dodatkowe znaczenia uzupełniają się automatycznie ONLINE
 *    na podstawie definicji ze słownika HSK.
 * Pola zmienione ręcznie przez użytkownika NIE są nadpisywane.
 */
export function WordEditPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const isNew = !id;

  const decks = useLiveQuery(() => db.decks.orderBy('name').toArray(), []);

  const [loaded, setLoaded] = useState(isNew);
  const [hanzi, setHanzi] = useState('');
  const [pinyin, setPinyin] = useState('');
  const [meaningPl, setMeaningPl] = useState('');
  const [extraMeanings, setExtraMeanings] = useState('');
  const [hsk, setHsk] = useState('');
  const [topics, setTopics] = useState('');
  const [notes, setNotes] = useState('');
  const [selectedDeckIds, setSelectedDeckIds] = useState<string[]>([]);
  const [error, setError] = useState('');
  const [duplicates, setDuplicates] = useState<Word[]>([]);
  const [autoStatus, setAutoStatus] = useState('');
  const [autoBusy, setAutoBusy] = useState(false);

  const touched = useRef({ pinyin: false, meaningPl: false, extraMeanings: false, hsk: false });
  const initialHanzi = useRef('');

  useEffect(() => {
    if (!id) return;
    Promise.all([db.words.get(id), decksOfWord(db, id)]).then(([w, wordDecks]) => {
      if (!w) { setError('Nie znaleziono słowa.'); return; }
      setHanzi(w.hanzi); setPinyin(w.pinyin); setMeaningPl(w.meaningPl);
      setExtraMeanings(w.extraMeanings); setHsk(w.hskLevel ? String(w.hskLevel) : '');
      setTopics(w.topics.join(', ')); setNotes(w.notes);
      setSelectedDeckIds(wordDecks.map((d) => d.id));
      initialHanzi.current = w.hanzi;
      touched.current = {
        pinyin: Boolean(w.pinyin),
        meaningPl: Boolean(w.meaningPl),
        extraMeanings: Boolean(w.extraMeanings),
        hsk: w.hskLevel !== null,
      };
      setLoaded(true);
    });
  }, [id]);

  useEffect(() => {
    if (!loaded) return;
    const clean = hanzi.trim();
    if (!isNew && clean === initialHanzi.current) return;

    const settings = loadSettings();
    if (!settings.autoFillOffline && !settings.autoFillOnline) return;

    if (!clean) {
      if (!touched.current.pinyin) setPinyin('');
      if (!touched.current.hsk) setHsk('');
      if (!touched.current.meaningPl) setMeaningPl('');
      if (!touched.current.extraMeanings) setExtraMeanings('');
      setAutoStatus('');
      return;
    }
    if (!hasChinese(clean)) return;

    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setAutoBusy(true);
      const filled: string[] = [];
      let meaningsEn: string[] = [];

      if (settings.autoFillOffline) {
        const hit = await lookupWordOffline(clean);
        if (controller.signal.aborted) return;

        if (!touched.current.pinyin && hit.pinyin) {
          setPinyin(hit.pinyin);
          filled.push('pinyin');
        }
        if (!touched.current.hsk) {
          setHsk(hit.hskLevel ? String(hit.hskLevel) : '');
          if (hit.hskLevel) filled.push(`HSK ${hit.hskLevel}`);
        }
        meaningsEn = hit.meaningsEn;
      }

      if (settings.autoFillOnline && (!touched.current.meaningPl || !touched.current.extraMeanings)) {
        const tr = meaningsEn.length > 0
          ? await translateWordMeanings(meaningsEn, controller.signal)
          : await translateChineseWordFallback(clean, controller.signal).then((m) =>
              m ? { meaningPl: m, extraMeanings: '' } : null,
            );
        if (controller.signal.aborted) return;
        if (tr) {
          if (!touched.current.meaningPl && tr.meaningPl) {
            setMeaningPl(tr.meaningPl);
            filled.push('znaczenie (online)');
          }
          if (!touched.current.extraMeanings && tr.extraMeanings) {
            setExtraMeanings(tr.extraMeanings);
            filled.push('dodatkowe');
          }
        }
      }

      setAutoBusy(false);
      if (filled.length > 0) {
        setAutoStatus(`Uzupełniono automatycznie: ${filled.join(', ')}. Możesz dowolnie poprawić.`);
      } else {
        setAutoStatus('Nie znaleziono dodatkowych danych dla tego zapisu.');
      }
    }, 280);

    return () => {
      controller.abort();
      window.clearTimeout(timer);
      setAutoBusy(false);
    };
  }, [hanzi, loaded, isNew]);

  async function handleForceAutoFill() {
    const clean = hanzi.trim();
    if (!clean) return;
    setAutoBusy(true);
    setAutoStatus('Uzupełnianie…');
    try {
      const hit = await lookupWordOffline(clean);
      const filled: string[] = [];
      if (hit.pinyin) { setPinyin(hit.pinyin); touched.current.pinyin = false; filled.push('pinyin'); }
      setHsk(hit.hskLevel ? String(hit.hskLevel) : '');
      touched.current.hsk = false;
      if (hit.hskLevel) filled.push(`HSK ${hit.hskLevel}`);

      const settings = loadSettings();
      if (settings.autoFillOnline) {
        const tr = hit.meaningsEn.length > 0
          ? await translateWordMeanings(hit.meaningsEn)
          : await translateChineseWordFallback(clean).then((m) => (m ? { meaningPl: m, extraMeanings: '' } : null));
        if (tr) {
          setMeaningPl(tr.meaningPl);
          setExtraMeanings(tr.extraMeanings);
          touched.current.meaningPl = false;
          touched.current.extraMeanings = false;
          filled.push('znaczenie (online)');
        }
      }
      setAutoStatus(filled.length ? `Uzupełniono: ${filled.join(', ')}.` : 'Brak danych do uzupełnienia.');
    } finally {
      setAutoBusy(false);
    }
  }

  function toggleDeck(deckId: string) {
    setSelectedDeckIds((prev) =>
      prev.includes(deckId) ? prev.filter((x) => x !== deckId) : [...prev, deckId],
    );
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const data: WordInput = {
      hanzi, pinyin, meaningPl, extraMeanings, notes,
      hskLevel: hsk ? Number(hsk) : null,
      topics: topics.split(/[,;]/),
    };
    try {
      if (isNew) {
        if (duplicates.length === 0) {
          const dups = await findPotentialDuplicates(db, hanzi, pinyin);
          if (dups.length > 0) { setDuplicates(dups); return; }
        }
        const word = await addWord(db, data);
        for (const deckId of selectedDeckIds) {
          await addWordsToDeck(db, deckId, [word.id]);
        }
        navigate(`/slowo/${word.id}`);
      } else {
        await updateWord(db, id, data);
        const currentDecks = (await decksOfWord(db, id)).map((d) => d.id);
        for (const deckId of selectedDeckIds) {
          if (!currentDecks.includes(deckId)) await addWordsToDeck(db, deckId, [id]);
        }
        for (const deckId of currentDecks) {
          if (!selectedDeckIds.includes(deckId)) await db.deckItems.delete([deckId, id]);
        }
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
      <p className="muted small">
        Wpisz tylko chińskie znaki — pinyin, poziom HSK i tłumaczenie uzupełnią się same.
      </p>
      <form className="form" onSubmit={handleSubmit}>
        <label>Hanzi *
          <div className="input-with-action">
            <input
              className="hanzi-input grow"
              value={hanzi}
              lang="zh-CN"
              required
              autoFocus={isNew}
              placeholder="np. 是, 学, 苹果"
              onChange={(e) => { setHanzi(e.target.value); setDuplicates([]); }}
            />
            <SpeakButton text={hanzi} label="" title="Odtwórz wymowę słowa" />
          </div>
        </label>

        {(autoBusy || autoStatus) && (
          <div className="autofill-bar" role="status">
            <span className="small">{autoBusy ? 'Uzupełnianie danych…' : autoStatus}</span>
            {hasChinese(hanzi) && !autoBusy && (
              <button type="button" className="link-btn small" onClick={handleForceAutoFill}>
                Odśwież podpowiedzi
              </button>
            )}
          </div>
        )}

        <label>Pinyin (z tonami)
          <input
            value={pinyin}
            onChange={(e) => { setPinyin(e.target.value); touched.current.pinyin = e.target.value.trim() !== ''; }}
            placeholder="uzupełni się automatycznie"
          />
        </label>
        <label>Znaczenie po polsku
          <input
            value={meaningPl}
            onChange={(e) => { setMeaningPl(e.target.value); touched.current.meaningPl = e.target.value.trim() !== ''; }}
            placeholder="uzupełni się automatycznie (online)"
          />
        </label>
        <label>Dodatkowe znaczenia
          <input
            value={extraMeanings}
            onChange={(e) => { setExtraMeanings(e.target.value); touched.current.extraMeanings = e.target.value.trim() !== ''; }}
            placeholder="opcjonalne"
          />
        </label>
        <div className="form-row">
          <label>Poziom HSK
            <select value={hsk} onChange={(e) => { setHsk(e.target.value); touched.current.hsk = true; }}>
              <option value="">nieznany</option>
              {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => <option key={n} value={n}>HSK {n}</option>)}
            </select>
          </label>
          <label className="grow">Tematy (po przecinku)
            <input value={topics} onChange={(e) => setTopics(e.target.value)} placeholder="np. szkoła, rodzina" />
          </label>
        </div>

        {decks && decks.length > 0 && (
          <fieldset className="fieldset">
            <legend className="small muted">Przypisz do zestawów (bez duplikowania)</legend>
            <div className="chip-row">
              {decks.map((d) => (
                <label key={d.id} className="chip-check">
                  <input
                    type="checkbox"
                    checked={selectedDeckIds.includes(d.id)}
                    onChange={() => toggleDeck(d.id)}
                  />
                  <span>{d.name}</span>
                </label>
              ))}
            </div>
          </fieldset>
        )}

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
          {hasChinese(hanzi) && (
            <button className="btn" type="button" onClick={handleForceAutoFill} disabled={autoBusy}>
              Uzupełnij automatycznie
            </button>
          )}
          <button className="btn" type="button" onClick={() => navigate(-1)}>Anuluj</button>
        </div>
      </form>
    </section>
  );
}
