import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../../db/database';
import { progressMap, recordAnswer, setDifficult, undoAnswer } from '../../db/progress';
import { buildSessionCards, shuffleArray, type StudyCard, type StudyMode, type StudyScope } from '../../session/buildSession';
import { newId } from '../../model/id';
import type { CardKey, Progress, ReviewResult } from '../../model/types';
import { SpeakButton } from '../components/SpeakButton';
import { stopSpeech } from '../../tts/speech';

type Phase = 'config' | 'session' | 'summary';

interface RoundAnswer {
  card: StudyCard;
  result: ReviewResult;
  previous: Progress;
  reviewId: number;
}

/**
 * Widoki 5, 6, 7: konfiguracja sesji → fiszka (ciemny układ + automatyczne rundy powtórek) → podsumowanie.
 *
 * Mechanizm rund (relapse):
 *  - Po przejściu wszystkich kart w rundzie, jeśli zaznaczyłeś jakieś jako „Nie umiem”,
 *    aplikacja AUTOMATYCZNIE uruchamia kolejną rundę wyłącznie z tych nieumianych fiszek (losowo).
 *  - Fiszki ocenione jako „Umiem” NIE pojawiają się ponownie w tej sesji.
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
  const [includeHidden, setIncludeHidden] = useState(false);
  const [autoRelapse, setAutoRelapse] = useState(true);

  // Stan aktywnej sesji i rund
  const [sessionId, setSessionId] = useState('');
  const [round, setRound] = useState(1);
  const [initialQueue, setInitialQueue] = useState<StudyCard[]>([]);
  const [queue, setQueue] = useState<StudyCard[]>([]);
  const [index, setIndex] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [roundAnswers, setRoundAnswers] = useState<RoundAnswer[]>([]);
  const [allAnswersCount, setAllAnswersCount] = useState({ known: 0, unknown: 0 });
  const [masteredKeys, setMasteredKeys] = useState<Set<CardKey>>(new Set());
  const [unknownCardsOverall, setUnknownCardsOverall] = useState<Map<CardKey, StudyCard>>(new Map());
  const [roundBanner, setRoundBanner] = useState('');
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

  const beginQueue = useCallback((cards: StudyCard[], freshSession: boolean) => {
    if (freshSession) {
      setSessionId(newId());
      setInitialQueue(cards);
      setRound(1);
      setAllAnswersCount({ known: 0, unknown: 0 });
      setMasteredKeys(new Set());
      setUnknownCardsOverall(new Map());
      setRoundBanner('');
    }
    setQueue(cards);
    setIndex(0);
    setFlipped(false);
    setRoundAnswers([]);
    setPhase('session');
  }, []);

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
      includeHidden,
    });
    if (cards.length === 0) {
      setConfigError('Brak fiszek spełniających wybrane kryteria.');
      return;
    }
    setConfigError('');
    setLocalProgress(new Map(library.pMap));
    beginQueue(cards, true);
  }, [library, resolveScope, mode, shuffle, limit, onlyNotMastered, includeHidden, beginQueue]);

  useEffect(() => {
    if (!library || didAutoStart.current || !autoStartMode) return;
    didAutoStart.current = true;
    if (library.words.length > 0) {
      startSession(autoStartMode);
    }
  }, [library, autoStartMode, startSession]);

  const currentCard = queue[index];
  const currentProgress = currentCard ? localProgress.get(currentCard.cardKey) : undefined;

  const knownPillCount = masteredKeys.size;
  const unknownPillCount = roundAnswers.filter((a) => a.result === 'unknown').length;

  const startRelapseRound = useCallback((cardsToRetry: StudyCard[], nextRoundNumber: number) => {
    const nextQueue = shuffle ? shuffleArray(cardsToRetry) : cardsToRetry;
    setRound(nextRoundNumber);
    setRoundBanner(`Runda ${nextRoundNumber} · powtarzasz ${nextQueue.length} nieumianych fiszek`);
    beginQueue(nextQueue, false);
  }, [shuffle, beginQueue]);

  const handleGrade = useCallback(async (result: ReviewResult) => {
    if (!currentCard) return;
    stopSpeech();
    const { previous, next, reviewId } = await recordAnswer(db, currentCard.cardKey, result, sessionId);
    setLocalProgress((prev) => {
      const m = new Map(prev);
      m.set(currentCard.cardKey, next);
      return m;
    });

    const nextRoundAnswers = [...roundAnswers, { card: currentCard, result, previous, reviewId }];
    setRoundAnswers(nextRoundAnswers);
    setAllAnswersCount((prev) => ({
      known: prev.known + (result === 'known' ? 1 : 0),
      unknown: prev.unknown + (result === 'unknown' ? 1 : 0),
    }));

    const nextMastered = new Set(masteredKeys);
    const nextUnknownMap = new Map(unknownCardsOverall);
    if (result === 'known') {
      nextMastered.add(currentCard.cardKey);
      nextUnknownMap.delete(currentCard.cardKey);
    } else {
      nextMastered.delete(currentCard.cardKey);
      nextUnknownMap.set(currentCard.cardKey, currentCard);
    }
    setMasteredKeys(nextMastered);
    setUnknownCardsOverall(nextUnknownMap);

    // Czy to była ostatnia karta w tej rundzie?
    if (index + 1 >= queue.length) {
      const unknownFromThisRound = nextRoundAnswers
        .filter((a) => a.result === 'unknown')
        .map((a) => a.card);

      if (autoRelapse && unknownFromThisRound.length > 0) {
        startRelapseRound(unknownFromThisRound, round + 1);
      } else {
        setPhase('summary');
      }
    } else {
      setIndex((i) => i + 1);
      setFlipped(false);
    }
  }, [currentCard, index, queue.length, sessionId, roundAnswers, masteredKeys, unknownCardsOverall, autoRelapse, startRelapseRound, round]);

  const handleUndo = useCallback(async () => {
    const last = roundAnswers[roundAnswers.length - 1];
    if (!last) return;
    stopSpeech();
    await undoAnswer(db, last.previous, last.reviewId);
    setLocalProgress((prev) => {
      const m = new Map(prev);
      m.set(last.card.cardKey, last.previous);
      return m;
    });
    setRoundAnswers((prev) => prev.slice(0, -1));
    setAllAnswersCount((prev) => ({
      known: Math.max(0, prev.known - (last.result === 'known' ? 1 : 0)),
      unknown: Math.max(0, prev.unknown - (last.result === 'unknown' ? 1 : 0)),
    }));
    setMasteredKeys((prev) => {
      const next = new Set(prev);
      if (last.result === 'known') next.delete(last.card.cardKey);
      return next;
    });
    setUnknownCardsOverall((prev) => {
      const next = new Map(prev);
      if (last.result === 'unknown') next.delete(last.card.cardKey);
      return next;
    });
    setIndex((i) => Math.max(0, i - 1));
    setFlipped(false);
  }, [roundAnswers]);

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
    document.body.classList.toggle('in-study-session', phase === 'session');
    return () => { document.body.classList.remove('in-study-session'); };
  }, [phase]);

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

  const activeWordsCount = (library?.words ?? []).filter((w) => !w.hidden).length;
  const hiddenWordsCount = (library?.words.length ?? 0) - activeWordsCount;

  // === WIDOK 5: KONFIGURACJA SESJI ===
  if (phase === 'config') {
    return (
      <section>
        <h1>Konfiguracja nauki</h1>
        {library.words.length === 0 ? (
          <div className="card">
            <p>Biblioteka jest pusta. Najpierw dodaj słowa lub zaimportuj plik .apkg / CSV / TSV.</p>
            <div className="actions">
              <Link className="btn primary" to="/slowo/nowe">Dodaj słowo</Link>
              <Link className="btn" to="/import">Importuj</Link>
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
                <option value="all">
                  Cała biblioteka ({activeWordsCount} aktywnych{hiddenWordsCount > 0 ? `, ${hiddenWordsCount} ukrytych` : ''}, {library.sentences.length} zdań)
                </option>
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
              <input type="checkbox" checked={autoRelapse} onChange={(e) => setAutoRelapse(e.target.checked)} />
              <span>Automatycznie powtarzaj nieumiane fiszki w kolejnej rundzie</span>
            </label>
            <label className="chip-check">
              <input type="checkbox" checked={onlyNotMastered} onChange={(e) => setOnlyNotMastered(e.target.checked)} />
              <span>Pomiń fiszki już opanowane</span>
            </label>
            {hiddenWordsCount > 0 && (
              <label className="chip-check">
                <input type="checkbox" checked={includeHidden} onChange={(e) => setIncludeHidden(e.target.checked)} />
                <span>Uwzględnij ukryte słowa ({hiddenWordsCount})</span>
              </label>
            )}

            {configError && <p className="error" role="alert">{configError}</p>}
            <div className="actions">
              <button className="btn primary" type="button" onClick={() => startSession()}>Start sesji</button>
            </div>
          </div>
        )}
      </section>
    );
  }

  // === WIDOK 6: SESJA NAUKI ===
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
          <div className="q-counter">
            {index + 1} / {queue.length}
            {round > 1 ? <span className="q-round-tag"> · R{round}</span> : null}
          </div>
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

        {roundBanner && (
          <div className="q-round-banner" role="status">{roundBanner}</div>
        )}

        <div className="q-pills">
          <span key={`u-${unknownPillCount}`} className="q-pill orange pill-pop" title="Nie umiem w tej rundzie">{unknownPillCount}</span>
          <span key={`k-${knownPillCount}`} className="q-pill green pill-pop" title="Umiem w tej sesji (nie wrócą już)">{knownPillCount}</span>
        </div>

        <div
          key={`${round}-${index}-${currentCard.cardKey}`}
          className={`q-scene card-enter ${flipped ? 'is-flipped' : ''}`}
          role="button"
          tabIndex={0}
          aria-label={flipped ? 'Karta odwrócona' : 'Odwróć fiszkę'}
          onClick={() => setFlipped((f) => !f)}
          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setFlipped((f) => !f); } }}
        >
          <div className="flip-inner">
            {/* PRZÓD KARTY */}
            <div className="q-card flip-face flip-front">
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
              </div>
              <div className="q-card-foot small muted">
                {isSentence ? 'ZDANIE' : 'SŁOWO'}
              </div>
            </div>

            {/* TYŁ KARTY */}
            <div className="q-card flip-face flip-back">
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
                <div className={isSentence ? 'q-sent small-hanzi' : 'q-word small-hanzi'} lang="zh-CN">
                  {textToSpeak}
                </div>
                <div className="q-back">
                  {isSentence ? (
                    <>
                      <div className="pinyin big">{currentCard.sentence!.pinyin || <em className="muted">brak pinyinu</em>}</div>
                      <div className="q-meaning">{currentCard.sentence!.translationPl || <em className="muted">brak tłumaczenia</em>}</div>
                      {currentCard.sentence!.notes && <div className="small muted">{currentCard.sentence!.notes}</div>}
                      <div className="q-linked" onClick={(e) => e.stopPropagation()}>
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
              </div>
              <div className="q-card-foot small muted">
                {isSentence ? 'ZDANIE' : 'SŁOWO'}
              </div>
            </div>
          </div>
        </div>

        <div className="q-bottom">
          <button
            type="button"
            className="icon-btn undo-btn"
            aria-label="Cofnij ostatnią ocenę"
            title="Cofnij ostatnią ocenę"
            disabled={roundAnswers.length === 0}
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
  const totalReviews = allAnswersCount.known + allAnswersCount.unknown;
  const remainingUnknown = [...unknownCardsOverall.values()];
  const acc = totalReviews ? Math.round((allAnswersCount.known / totalReviews) * 100) : 0;

  return (
    <section>
      <h1>{remainingUnknown.length === 0 && initialQueue.length > 0 && totalReviews > 0 ? 'Wszystko opanowane!' : 'Podsumowanie sesji'}</h1>
      <div className="stat-row">
        <div className="stat"><strong>{round}</strong><span>rund</span></div>
        <div className="stat stat-green"><strong>{masteredKeys.size}</strong><span>umiem</span></div>
        <div className="stat stat-orange"><strong>{remainingUnknown.length}</strong><span>do powtórki</span></div>
      </div>
      <p className="muted">Łącznie ocen w tej sesji: <strong>{totalReviews}</strong> · skuteczność: <strong>{acc}%</strong>.</p>

      {remainingUnknown.length > 0 && (
        <div className="card">
          <h3>Do powtórki ({remainingUnknown.length})</h3>
          <ul className="list">
            {remainingUnknown.map((card) => (
              <li key={card.cardKey} className="list-item">
                <span className="hanzi-line grow" lang="zh-CN">
                  {card.kind === 'sentence' ? card.sentence?.hanzi : card.word.hanzi}
                </span>
                <span className="small muted">{card.kind === 'sentence' ? 'zdanie' : 'słowo'}</span>
              </li>
            ))}
          </ul>
          <div className="actions">
            <button
              className="btn primary"
              type="button"
              onClick={() => startRelapseRound(remainingUnknown, round + 1)}
            >
              Powtórz nieumiane ({remainingUnknown.length})
            </button>
          </div>
        </div>
      )}

      <div className="actions">
        {initialQueue.length > 0 && (
          <button
            className="btn"
            type="button"
            onClick={() => beginQueue(shuffle ? shuffleArray(initialQueue) : initialQueue, true)}
          >
            Powtórz całą sesję
          </button>
        )}
        <button className="btn" type="button" onClick={() => setPhase('config')}>Nowa sesja</button>
        <Link className="btn" to="/statystyki">Statystyki</Link>
        <Link className="btn" to="/">Start</Link>
      </div>
    </section>
  );
}
