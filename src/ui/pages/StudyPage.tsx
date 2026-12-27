import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../../db/database';
import { progressMap, recordAnswer, setDifficult, undoAnswer } from '../../db/progress';
import { buildSessionCards, type StudyCard, type StudyMode, type StudyScope } from '../../session/buildSession';
import { newId } from '../../model/id';
import type { CardKey, Progress, ReviewResult } from '../../model/types';
import { SpeakButton } from '../components/SpeakButton';
import { stopSpeech } from '../../tts/speech';

type Phase = 'config' | 'session' | 'summary';

interface SessionAnswer {
  card: StudyCard;
  result: ReviewResult;
  previous: Progress;
  reviewId: number;
}

/**
 * Widoki 5, 6, 7: konfiguracja sesji → fiszka (ciemny układ w stylu Quizleta) → podsumowanie.
 * Obsługuje też natychmiastowe uruchomienie przez `/nauka?start=both|words|sentences`.
 */
export function StudyPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const autoStartMode = params.get('start') as StudyMode | null;
  const didAutoStart = useRef(false);

  const [phase, setPhase] = useState<Phase>('config');

  // Konfiguracja sesji
  const [mode, setMode] = useState<StudyMode>(autoStartMode ?? 'both');
  const [scopeType, setScopeType] = useState<'all' | 'deck' | 'hsk' | 'topic' | 'difficult' | 'range'>(
    (params.get('zakres') as 'difficult' | 'deck' | null) ?? 'all',
  );
  const [deckId, setDeckId] = useState(params.get('zestaw') ?? '');
  const [hskLevel, setHskLevel] = useState('1');
  const [topic, setTopic] = useState('');
  const [rangeStart, setRangeStart] = useState('1');
  const [rangeEnd, setRangeEnd] = useState('30');
  const [limit, setLimit] = useState('');
  const [shuffle, setShuffle] = useState(true);
  const [onlyNotMastered, setOnlyNotMastered] = useState(false);

  // Stan aktywnej sesji
  const [sessionId, setSessionId] = useState('');
  const [queue, setQueue] = useState<StudyCard[]>([]);
  const [index, setIndex] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [answers, setAnswers] = useState<SessionAnswer[]>([]);
  const [localProgress, setLocalProgress] = useState<Map<CardKey, Progress>>(new Map());
  const [configError, setConfigError] = useState('');

  const library = useLiveQuery(async () => {
    const [words, sentences, decks, deckItems, pMap] = await Promise.all([
      db.words.orderBy('createdAt').toArray(),
      db.sentences.orderBy('createdAt').toArray(),
      db.decks.orderBy('name').toArray(),
      db.deckItems.toArray(),
      progressMap(db),
    ]);
    return { words, sentences, decks, deckItems, pMap };
  });

  const topics = useMemo(() => {
    const set = new Set<string>();
    for (const w of library?.words ?? []) for (const t of w.topics) set.add(t);
    return [...set].sort((a, b) => a.localeCompare(b, 'pl'));
  }, [library]);

  const resolveScope = useCallback((): StudyScope => {
    if (scopeType === 'deck') {
      const wordIds = (library?.deckItems ?? []).filter((di) => di.deckId === deckId).map((di) => di.wordId);
      return { type: 'deck', deckId, wordIds };
    }
    if (scopeType === 'hsk') return { type: 'hsk', level: hskLevel === 'none' ? null : Number(hskLevel) };
    if (scopeType === 'topic') return { type: 'topic', topic: topic || topics[0] || '' };
    if (scopeType === 'difficult') return { type: 'difficult' };
    if (scopeType === 'range') return { type: 'range', start: Number(rangeStart) || 1, end: Number(rangeEnd) || 30 };
    return { type: 'all' };
  }, [scopeType, library?.deckItems, deckId, hskLevel, topic, topics, rangeStart, rangeEnd]);

  const startSession = useCallback((overrideMode?: StudyMode) => {
    if (!library) return;
    const scope = resolveScope();
    const cards = buildSessionCards({
      words: library.words,
      sentences: library.sentences,
      progress: library.pMap,
      mode: overrideMode ?? mode,
      scope,
      shuffle,
      limit: limit.trim() ? Math.max(1, Number(limit)) : null,
      onlyNotMastered,
    });
    if (cards.length === 0) {
      setConfigError('Brak fiszek spełniających wybrane kryteria.');
      return;
    }
    setConfigError('');
    setSessionId(newId());
    setQueue(cards);
    setIndex(0);
    setFlipped(false);
    setAnswers([]);
    setLocalProgress(new Map(library.pMap));
    setPhase('session');
  }, [library, resolveScope, mode, shuffle, limit, onlyNotMastered]);

  // Natychmiastowy start sesji, jeśli użytkownik kliknął „Fiszki” na stronie głównej.
  useEffect(() => {
    if (!library || didAutoStart.current || !autoStartMode) return;
    didAutoStart.current = true;
    if (library.words.length > 0) {
      startSession(autoStartMode);
    }
  }, [library, autoStartMode, startSession]);

  const currentCard = queue[index];
  const currentProgress = currentCard ? localProgress.get(currentCard.cardKey) : undefined;

  const knownInSession = answers.filter((a) => a.result === 'known').length;
  const unknownInSession = answers.length - knownInSession;

  const handleGrade = useCallback(async (result: ReviewResult) => {
    if (!currentCard) return;
    stopSpeech();
    const { previous, next, reviewId } = await recordAnswer(db, currentCard.cardKey, result, sessionId);
    setLocalProgress((prev) => {
      const m = new Map(prev);
      m.set(currentCard.cardKey, next);
      return m;
    });
    setAnswers((prev) => [...prev, { card: currentCard, result, previous, reviewId }]);
    if (index + 1 >= queue.length) {
      setPhase('summary');
    } else {
      setIndex((i) => i + 1);
      setFlipped(false);
    }
  }, [currentCard, index, queue.length, sessionId]);

  const handleUndo = useCallback(async () => {
    const last = answers[answers.length - 1];
    if (!last) return;
    stopSpeech();
    await undoAnswer(db, last.previous, last.reviewId);
    setLocalProgress((prev) => {
      const m = new Map(prev);
      m.set(last.card.cardKey, last.previous);
      return m;
    });
    setAnswers((prev) => prev.slice(0, -1));
    setIndex((i) => Math.max(0, i - 1));
    setFlipped(false);
  }, [answers]);

  const handleToggleDifficult = useCallback(async () => {
    if (!currentCard) return;
    const nextVal = !Boolean(localProgress.get(currentCard.cardKey)?.difficult);
    await setDifficult(db, currentCard.cardKey, nextVal);
    setLocalProgress((prev) => {
      const next = new Map(prev);
      const existing = next.get(currentCard.cardKey);
      next.set(currentCard.cardKey, {
        cardKey: currentCard.cardKey,
        kind: currentCard.kind,
        knownCount: existing?.knownCount ?? 0,
        unknownCount: existing?.unknownCount ?? 0,
        streak: existing?.streak ?? 0,
        lastReviewedAt: existing?.lastReviewedAt ?? null,
        difficult: nextVal,
      });
      return next;
    });
  }, [currentCard, localProgress]);

  useEffect(() => {
    if (phase !== 'session') return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.code === 'Space' && !flipped) {
        e.preventDefault();
        setFlipped(true);
      } else if (flipped && e.key === '1') {
        void handleGrade('unknown');
      } else if (flipped && e.key === '2') {
        void handleGrade('known');
      } else if (e.key === 'z' && (e.ctrlKey || e.metaKey)) {
        void handleUndo();
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [phase, flipped, handleGrade, handleUndo]);

  if (!library) return <p className="muted">Ładowanie…</p>;

  // === WIDOK 5: KONFIGURACJA SESJI ===
  if (phase === 'config') {
    return (
      <section>
        <h1>Konfiguracja nauki</h1>
        {library.words.length === 0 ? (
          <div className="card">
            <p>Biblioteka jest pusta. Najpierw dodaj słowa lub zaimportuj plik CSV/TSV.</p>
            <div className="actions">
              <Link className="btn primary" to="/slowo/nowe">Dodaj słowo</Link>
              <Link className="btn" to="/import">Importuj CSV/TSV</Link>
            </div>
          </div>
        ) : (
          <div className="card form">
            <label>Tryb nauki
              <select value={mode} onChange={(e) => setMode(e.target.value as StudyMode)}>
                <option value="words">Same słowa</option>
                <option value="sentences">Same zdania</option>
                <option value="both">Słowa i zdania (powiązane, wymieszane)</option>
              </select>
            </label>

            <label>Zakres
              <select value={scopeType} onChange={(e) => setScopeType(e.target.value as typeof scopeType)}>
                <option value="all">Cała biblioteka ({library.words.length} słów, {library.sentences.length} zdań)</option>
                <option value="deck">Wybrany zestaw</option>
                <option value="hsk">Poziom HSK</option>
                <option value="topic">Temat</option>
                <option value="difficult">Tylko trudne fiszki</option>
                <option value="range">Zakres wg kolejności dodania</option>
              </select>
            </label>

            {scopeType === 'deck' && (
              <label>Zestaw
                <select value={deckId} onChange={(e) => setDeckId(e.target.value)}>
                  <option value="">— wybierz zestaw —</option>
                  {library.decks.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                </select>
              </label>
            )}

            {scopeType === 'hsk' && (
              <label>Poziom HSK
                <select value={hskLevel} onChange={(e) => setHskLevel(e.target.value)}>
                  {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => <option key={n} value={n}>HSK {n}</option>)}
                  <option value="none">Bez przypisanego HSK</option>
                </select>
              </label>
            )}

            {scopeType === 'topic' && (
              <label>Temat
                <select value={topic || topics[0] || ''} onChange={(e) => setTopic(e.target.value)}>
                  {topics.length === 0 && <option value="">brak zdefiniowanych tematów</option>}
                  {topics.map((t) => <option key={t} value={t}>{t}</option>)}
                </select>
              </label>
            )}

            {scopeType === 'range' && (
              <div className="form-row">
                <label>Od słowa nr
                  <input type="number" min={1} value={rangeStart} onChange={(e) => setRangeStart(e.target.value)} />
                </label>
                <label>Do słowa nr
                  <input type="number" min={1} value={rangeEnd} onChange={(e) => setRangeEnd(e.target.value)} />
                </label>
              </div>
            )}

            <label>Liczba fiszek (opcjonalnie — puste = wszystkie)
              <input type="number" min={1} placeholder="bez limitu" value={limit} onChange={(e) => setLimit(e.target.value)} />
            </label>

            <label className="chip-check">
              <input type="checkbox" checked={shuffle} onChange={(e) => setShuffle(e.target.checked)} />
              <span>Losuj kolejność (z zachowaniem relacji słowo–zdanie)</span>
            </label>
            <label className="chip-check">
              <input type="checkbox" checked={onlyNotMastered} onChange={(e) => setOnlyNotMastered(e.target.checked)} />
              <span>Pomiń fiszki już opanowane</span>
            </label>

            {configError && <p className="error" role="alert">{configError}</p>}
            <div className="actions">
              <button className="btn primary" type="button" onClick={() => startSession()}>Start sesji</button>
            </div>
          </div>
        )}
      </section>
    );
  }

  // === WIDOK 6: SESJA NAUKI (układ w stylu zrzutów ekranu) ===
  if (phase === 'session' && currentCard) {
    const isSentence = currentCard.kind === 'sentence' && currentCard.sentence;
    const textToSpeak = isSentence ? currentCard.sentence!.hanzi : currentCard.word.hanzi;
    const pct = queue.length ? Math.round(((index + 1) / queue.length) * 100) : 0;

    return (
      <section className="quizlet-study">
        <div className="q-topbar">
          <button
            type="button"
            className="circle-btn"
            aria-label="Zakończ sesję"
            title="Zakończ sesję"
            onClick={() => { stopSpeech(); setPhase('summary'); }}
          >
            ✕
          </button>
          <div className="q-counter">{index + 1} / {queue.length}</div>
          <button
            type="button"
            className="circle-btn"
            aria-label="Ustawienia"
            title="Ustawienia"
            onClick={() => { stopSpeech(); navigate('/ustawienia'); }}
          >
            ⚙
          </button>
        </div>

        <div className="q-progress-track" aria-hidden="true">
          <div className="q-progress-fill" style={{ width: `${pct}%` }} />
        </div>

        <div className="q-pills">
          <span className="q-pill orange" title="Nie umiem w tej sesji">{unknownInSession}</span>
          <span className="q-pill green" title="Umiem w tej sesji">{knownInSession}</span>
        </div>

        <div
          className={`q-card ${flipped ? 'flipped' : ''}`}
          role="button"
          tabIndex={0}
          aria-label={flipped ? 'Karta odwrócona' : 'Odwróć fiszkę'}
          onClick={() => { if (!flipped) setFlipped(true); }}
          onKeyDown={(e) => { if ((e.key === 'Enter' || e.key === ' ') && !flipped) { e.preventDefault(); setFlipped(true); } }}
        >
          <div className="q-card-tools">
            <SpeakButton
              text={textToSpeak}
              label=""
              className="icon-btn"
              title={isSentence ? 'Odtwórz wymowę zdania' : 'Odtwórz wymowę słowa'}
            />
            <button
              type="button"
              className={`icon-btn star-btn ${currentProgress?.difficult ? 'active' : ''}`}
              aria-label={currentProgress?.difficult ? 'Zdejmij oznaczenie trudna' : 'Oznacz jako trudną'}
              title={currentProgress?.difficult ? 'Zdejmij „trudna”' : 'Oznacz jako trudną'}
              onClick={(e) => { e.stopPropagation(); void handleToggleDifficult(); }}
            >
              {currentProgress?.difficult ? '★' : '☆'}
            </button>
          </div>

          <div className="q-card-center">
            <div className={isSentence ? 'q-sent' : 'q-word'} lang="zh-CN">
              {textToSpeak}
            </div>

            {flipped && (
              <div className="q-back">
                {isSentence ? (
                  <>
                    <div className="pinyin big">{currentCard.sentence!.pinyin || <em className="muted">brak pinyinu</em>}</div>
                    <div className="q-meaning">{currentCard.sentence!.translationPl || <em className="muted">brak tłumaczenia</em>}</div>
                    {currentCard.sentence!.notes && <div className="small muted">{currentCard.sentence!.notes}</div>}
                    <div className="q-linked">
                      <span className="small muted">Słowo: <strong lang="zh-CN">{currentCard.word.hanzi}</strong> ({currentCard.word.pinyin}) — {currentCard.word.meaningPl}</span>
                      <SpeakButton text={currentCard.word.hanzi} label="" className="icon-btn sm" title="Odtwórz wymowę powiązanego słowa" />
                    </div>
                  </>
                ) : (
                  <>
                    <div className="pinyin big">{currentCard.word.pinyin || <em className="muted">brak pinyinu</em>}</div>
                    <div className="q-meaning">{currentCard.word.meaningPl || <em className="muted">brak znaczenia</em>}</div>
                    {currentCard.word.extraMeanings && <div className="muted">{currentCard.word.extraMeanings}</div>}
                    {currentCard.word.topics.length > 0 && (
                      <div className="q-topics">
                        {currentCard.word.topics.map((t) => <span key={t} className="badge">{t}</span>)}
                      </div>
                    )}
                    {currentCard.word.notes && <div className="small muted">{currentCard.word.notes}</div>}
                  </>
                )}
              </div>
            )}
          </div>
          <div className="q-card-foot small muted">
            {isSentence ? 'ZDANIE' : 'SŁOWO'}
          </div>
        </div>

        <div className="q-bottom">
          <button
            type="button"
            className="icon-btn undo-btn"
            aria-label="Cofnij ostatnią ocenę"
            title="Cofnij ostatnią ocenę"
            disabled={answers.length === 0}
            onClick={() => void handleUndo()}
          >
            ↩
          </button>

          {!flipped ? (
            <button className="btn primary q-flip-btn" type="button" onClick={() => setFlipped(true)}>
              Pokaż odpowiedź
            </button>
          ) : (
            <div className="q-grade-row">
              <button className="q-grade-btn orange" type="button" onClick={() => void handleGrade('unknown')}>
                Nie umiem
              </button>
              <button className="q-grade-btn green" type="button" onClick={() => void handleGrade('known')}>
                Umiem
              </button>
            </div>
          )}

          <Link
            to={`/slowo/${currentCard.wordId}`}
            className="icon-btn"
            title="Zobacz szczegóły słowa"
            aria-label="Zobacz szczegóły słowa"
          >
            ›
          </Link>
        </div>
      </section>
    );
  }

  // === WIDOK 7: PODSUMOWANIE SESJI ===
  const known = knownInSession;
  const unknown = unknownInSession;
  const acc = answers.length ? Math.round((known / answers.length) * 100) : 0;

  return (
    <section>
      <h1>Podsumowanie sesji</h1>
      <div className="stat-row">
        <div className="stat"><strong>{answers.length}</strong><span>ocenionych</span></div>
        <div className="stat stat-green"><strong>{known}</strong><span>umiem</span></div>
        <div className="stat stat-orange"><strong>{unknown}</strong><span>nie umiem</span></div>
      </div>
      <p className="muted">Skuteczność w tej sesji: <strong>{acc}%</strong></p>

      {unknown > 0 && (
        <div className="card">
          <h3>Do powtórki</h3>
          <ul className="list">
            {answers.filter((a) => a.result === 'unknown').map((a, i) => (
              <li key={`${a.card.cardKey}-${i}`} className="list-item">
                <span className="hanzi-line grow" lang="zh-CN">
                  {a.card.kind === 'sentence' ? a.card.sentence?.hanzi : a.card.word.hanzi}
                </span>
                <span className="small muted">{a.card.kind === 'sentence' ? 'zdanie' : 'słowo'}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="actions">
        <button className="btn primary" type="button" onClick={() => setPhase('config')}>Nowa sesja</button>
        <Link className="btn" to="/statystyki">Statystyki</Link>
        <Link className="btn" to="/">Start</Link>
      </div>
    </section>
  );
}
