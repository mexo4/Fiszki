import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../../db/database';
import { listLibraries } from '../../db/libraries';
import { progressMap, recordAnswer, setDifficult, undoAnswer } from '../../db/progress';
import { buildSessionCards, shuffleArray, type StudyCard, type StudyMode, type StudyScope } from '../../session/buildSession';
import {
  clearActiveSession,
  loadActiveSession,
  resolveCardsFromKeys,
  saveActiveSession,
  type SavedStudySession,
} from '../../session/activeSession';
import { newId } from '../../model/id';
import { wordLibraryId, type CardKey, type Progress, type ReviewResult } from '../../model/types';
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
 * Widoki 5, 6, 7: konfiguracja sesji (z wyborem bibliotek!) → fiszka (z zapisem postępu sesji
 * po wyjściu z aplikacji oraz automatycznymi rundami powtórek) → podsumowanie.
 */
export function StudyPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const autoStartMode = params.get('start') as StudyMode | null;
  const resumeRequested = params.get('wznow') === '1';
  const initialBibParam = params.get('bib');
  const didAutoAction = useRef(false);

  const [phase, setPhase] = useState<Phase>('config');

  // Konfiguracja sesji
  const [mode, setMode] = useState<StudyMode>(autoStartMode ?? 'both');
  const [selectedLibraryIds, setSelectedLibraryIds] = useState<string[]>(
    initialBibParam ? [initialBibParam] : [],
  ); // pusta lista = wszystkie biblioteki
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
  const [savedSession, setSavedSession] = useState<SavedStudySession | null>(() => loadActiveSession());

  // Gest przesuwania (swipe w lewo = Nie umiem, w prawo = Umiem)
  const [dragX, setDragX] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const [flyOut, setFlyOut] = useState<'left' | 'right' | null>(null);
  const swipeTimer = useRef<number | null>(null);
  const pointerRef = useRef<{
    active: boolean;
    pointerId: number;
    startX: number;
    startY: number;
    startTime: number;
    isHorizontal: boolean;
    moved: boolean;
  }>({ active: false, pointerId: -1, startX: 0, startY: 0, startTime: 0, isHorizontal: false, moved: false });

  const library = useLiveQuery(async () => {
    const [libraries, words, sentences, decks, deckItems, pMap] = await Promise.all([
      listLibraries(db),
      db.words.orderBy('createdAt').toArray(),
      db.sentences.orderBy('createdAt').toArray(),
      db.decks.orderBy('name').toArray(),
      db.deckItems.toArray(),
      progressMap(db),
    ]);
    return { libraries, words, sentences, decks, deckItems, pMap };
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

  /** Zapisuje aktualny stan sesji, żeby po wyjściu i powrocie do aplikacji wrócić w to samo miejsce. */
  const persistSessionSnapshot = useCallback((state: {
    sessionId: string;
    round: number;
    index: number;
    initialQueue: StudyCard[];
    queue: StudyCard[];
    masteredKeys: Set<CardKey>;
    roundUnknownKeys: CardKey[];
    unknownOverallKeys: CardKey[];
    allAnswersCount: { known: number; unknown: number };
    roundBanner: string;
    shuffle: boolean;
    autoRelapse: boolean;
  }) => {
    if (state.queue.length === 0) return;
    const snap: SavedStudySession = {
      sessionId: state.sessionId,
      round: state.round,
      index: state.index,
      initialKeys: state.initialQueue.map((c) => c.cardKey),
      queueKeys: state.queue.map((c) => c.cardKey),
      masteredKeys: [...state.masteredKeys],
      roundUnknownKeys: state.roundUnknownKeys,
      unknownOverallKeys: state.unknownOverallKeys,
      allAnswersCount: state.allAnswersCount,
      roundBanner: state.roundBanner,
      shuffle: state.shuffle,
      autoRelapse: state.autoRelapse,
      updatedAt: Date.now(),
    };
    saveActiveSession(snap);
    setSavedSession(snap);
  }, []);

  const beginQueue = useCallback((cards: StudyCard[], freshSession: boolean) => {
    if (freshSession) {
      const sid = newId();
      const emptySet = new Set<CardKey>();
      setSessionId(sid);
      setInitialQueue(cards);
      setRound(1);
      setAllAnswersCount({ known: 0, unknown: 0 });
      setMasteredKeys(emptySet);
      setUnknownCardsOverall(new Map());
      setRoundBanner('');
      persistSessionSnapshot({
        sessionId: sid,
        round: 1,
        index: 0,
        initialQueue: cards,
        queue: cards,
        masteredKeys: emptySet,
        roundUnknownKeys: [],
        unknownOverallKeys: [],
        allAnswersCount: { known: 0, unknown: 0 },
        roundBanner: '',
        shuffle,
        autoRelapse,
      });
    }
    setQueue(cards);
    setIndex(0);
    setFlipped(false);
    setDragX(0);
    setIsDragging(false);
    setFlyOut(null);
    setRoundAnswers([]);
    setPhase('session');
  }, [persistSessionSnapshot, shuffle, autoRelapse]);

  const resumeSavedSession = useCallback((snap: SavedStudySession) => {
    if (!library) return;
    const restoredQueue = resolveCardsFromKeys(snap.queueKeys, library.words, library.sentences);
    if (restoredQueue.length === 0) {
      clearActiveSession();
      setSavedSession(null);
      return;
    }
    const restoredInitial = resolveCardsFromKeys(snap.initialKeys, library.words, library.sentences);
    const restoredUnknownOverall = new Map(
      resolveCardsFromKeys(snap.unknownOverallKeys, library.words, library.sentences).map((c) => [c.cardKey, c]),
    );
    const safeIdx = Math.max(0, Math.min(restoredQueue.length - 1, snap.index));
    // Odtwarzamy też odpowiedzi „nie umiem” z bieżącej rundy przed wznowieniem,
    // żeby runda powtórek nie zgubiła kart oznaczonych jako „nie umiem” przed zamknięciem aplikacji!
    const priorRoundUnknowns: RoundAnswer[] = resolveCardsFromKeys(
      snap.roundUnknownKeys,
      library.words,
      library.sentences,
    ).map((card) => ({
      card,
      result: 'unknown',
      previous: library.pMap.get(card.cardKey) ?? {
        cardKey: card.cardKey,
        kind: card.kind,
        knownCount: 0,
        unknownCount: 0,
        streak: 0,
        lastReviewedAt: null,
        difficult: false,
      },
      reviewId: -1,
    }));

    setSessionId(snap.sessionId);
    setRound(snap.round);
    setInitialQueue(restoredInitial.length > 0 ? restoredInitial : restoredQueue);
    setQueue(restoredQueue);
    setIndex(safeIdx);
    setFlipped(false);
    setRoundAnswers(priorRoundUnknowns);
    setAllAnswersCount(snap.allAnswersCount);
    setMasteredKeys(new Set(snap.masteredKeys));
    setUnknownCardsOverall(restoredUnknownOverall);
    setRoundBanner(snap.roundBanner);
    setShuffle(snap.shuffle);
    setAutoRelapse(snap.autoRelapse);
    setLocalProgress(new Map(library.pMap));
    setPhase('session');
  }, [library]);

  const startSession = useCallback((overrideMode?: StudyMode, overrideLimit?: number | null) => {
    if (!library) return;
    const scope = resolveScope();
    const effectiveLimit = overrideLimit !== undefined
      ? overrideLimit
      : (limit.trim() ? Math.max(1, Number(limit)) : null);
    const cards = buildSessionCards({
      words: library.words,
      sentences: library.sentences,
      progress: library.pMap,
      mode: overrideMode ?? mode,
      scope,
      shuffle: overrideLimit !== undefined ? true : shuffle,
      limit: effectiveLimit,
      onlyNotMastered,
      includeHidden,
      libraryIds: selectedLibraryIds.length > 0 ? selectedLibraryIds : undefined,
    });
    if (cards.length === 0) {
      setConfigError('Brak fiszek spełniających wybrane kryteria.');
      return;
    }
    setConfigError('');
    setLocalProgress(new Map(library.pMap));
    beginQueue(cards, true);
  }, [library, resolveScope, mode, shuffle, limit, onlyNotMastered, includeHidden, selectedLibraryIds, beginQueue]);

  useEffect(() => {
    if (!library || didAutoAction.current) return;
    if (resumeRequested) {
      didAutoAction.current = true;
      const snap = loadActiveSession();
      if (snap) resumeSavedSession(snap);
      return;
    }
    if (autoStartMode) {
      didAutoAction.current = true;
      if (library.words.length > 0) {
        startSession(autoStartMode);
      }
    }
  }, [library, resumeRequested, autoStartMode, resumeSavedSession, startSession]);

  useEffect(() => {
    document.body.classList.toggle('in-study-session', phase === 'session');
    return () => { document.body.classList.remove('in-study-session'); };
  }, [phase]);

  const currentCard = queue[index];
  const currentProgress = currentCard ? localProgress.get(currentCard.cardKey) : undefined;

  const knownPillCount = masteredKeys.size;
  const unknownPillCount = roundAnswers.filter((a) => a.result === 'unknown').length;

  const startRelapseRound = useCallback((
    cardsToRetry: StudyCard[],
    nextRoundNumber: number,
    snapshotCtx?: {
      mastered: Set<CardKey>;
      unknownOverallKeys: CardKey[];
      allAnswersCount: { known: number; unknown: number };
    },
  ) => {
    const nextQueue = shuffle ? shuffleArray(cardsToRetry) : cardsToRetry;
    const banner = `Runda ${nextRoundNumber} · powtarzasz ${nextQueue.length} nieumianych fiszek`;
    setRound(nextRoundNumber);
    setRoundBanner(banner);
    beginQueue(nextQueue, false);
    if (snapshotCtx) {
      persistSessionSnapshot({
        sessionId,
        round: nextRoundNumber,
        index: 0,
        initialQueue,
        queue: nextQueue,
        masteredKeys: snapshotCtx.mastered,
        roundUnknownKeys: [],
        unknownOverallKeys: snapshotCtx.unknownOverallKeys,
        allAnswersCount: snapshotCtx.allAnswersCount,
        roundBanner: banner,
        shuffle,
        autoRelapse,
      });
    }
  }, [shuffle, beginQueue, persistSessionSnapshot, sessionId, initialQueue, autoRelapse]);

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
    const nextAllCount = {
      known: allAnswersCount.known + (result === 'known' ? 1 : 0),
      unknown: allAnswersCount.unknown + (result === 'unknown' ? 1 : 0),
    };
    const nextMastered = new Set(masteredKeys);
    const nextUnknownMap = new Map(unknownCardsOverall);
    if (result === 'known') {
      nextMastered.add(currentCard.cardKey);
      nextUnknownMap.delete(currentCard.cardKey);
    } else {
      nextMastered.delete(currentCard.cardKey);
      nextUnknownMap.set(currentCard.cardKey, currentCard);
    }

    setRoundAnswers(nextRoundAnswers);
    setAllAnswersCount(nextAllCount);
    setMasteredKeys(nextMastered);
    setUnknownCardsOverall(nextUnknownMap);

    const roundUnknownKeys = nextRoundAnswers
      .filter((a) => a.result === 'unknown')
      .map((a) => a.card.cardKey);

    if (index + 1 >= queue.length) {
      const unknownFromThisRound = nextRoundAnswers
        .filter((a) => a.result === 'unknown')
        .map((a) => a.card);

      if (autoRelapse && unknownFromThisRound.length > 0) {
        startRelapseRound(unknownFromThisRound, round + 1, {
          mastered: nextMastered,
          unknownOverallKeys: [...nextUnknownMap.keys()],
          allAnswersCount: nextAllCount,
        });
      } else {
        clearActiveSession();
        setSavedSession(null);
        setPhase('summary');
      }
    } else {
      const nextIdx = index + 1;
      setIndex(nextIdx);
      setFlipped(false);
      persistSessionSnapshot({
        sessionId,
        round,
        index: nextIdx,
        initialQueue,
        queue,
        masteredKeys: nextMastered,
        roundUnknownKeys,
        unknownOverallKeys: [...nextUnknownMap.keys()],
        allAnswersCount: nextAllCount,
        roundBanner,
        shuffle,
        autoRelapse,
      });
    }
  }, [
    currentCard, index, queue, sessionId, roundAnswers, allAnswersCount,
    masteredKeys, unknownCardsOverall, autoRelapse, startRelapseRound, round,
    persistSessionSnapshot, initialQueue, roundBanner, shuffle,
  ]);

  const handleUndo = useCallback(async () => {
    const last = roundAnswers[roundAnswers.length - 1];
    if (!last) return;
    stopSpeech();
    if (last.reviewId >= 0) {
      await undoAnswer(db, last.previous, last.reviewId);
    }
    setLocalProgress((prev) => {
      const m = new Map(prev);
      m.set(last.card.cardKey, last.previous);
      return m;
    });
    const nextRoundAnswers = roundAnswers.slice(0, -1);
    const nextAllCount = {
      known: Math.max(0, allAnswersCount.known - (last.result === 'known' ? 1 : 0)),
      unknown: Math.max(0, allAnswersCount.unknown - (last.result === 'unknown' ? 1 : 0)),
    };
    const nextMastered = new Set(masteredKeys);
    if (last.result === 'known') nextMastered.delete(last.card.cardKey);
    const nextUnknownMap = new Map(unknownCardsOverall);
    if (last.result === 'unknown') nextUnknownMap.delete(last.card.cardKey);

    const prevIdx = Math.max(0, index - 1);
    setRoundAnswers(nextRoundAnswers);
    setAllAnswersCount(nextAllCount);
    setMasteredKeys(nextMastered);
    setUnknownCardsOverall(nextUnknownMap);
    setIndex(prevIdx);
    setFlipped(false);

    persistSessionSnapshot({
      sessionId,
      round,
      index: prevIdx,
      initialQueue,
      queue,
      masteredKeys: nextMastered,
      roundUnknownKeys: nextRoundAnswers.filter((a) => a.result === 'unknown').map((a) => a.card.cardKey),
      unknownOverallKeys: [...nextUnknownMap.keys()],
      allAnswersCount: nextAllCount,
      roundBanner,
      shuffle,
      autoRelapse,
    });
  }, [
    roundAnswers, allAnswersCount, masteredKeys, unknownCardsOverall, index,
    persistSessionSnapshot, sessionId, round, initialQueue, queue, roundBanner, shuffle, autoRelapse,
  ]);

  const handleShuffleRemaining = useCallback(() => {
    const remaining = queue.slice(index);
    if (remaining.length <= 1) return;
    stopSpeech();
    const currentKey = remaining[0].cardKey;
    const shuffled = shuffleArray(remaining);
    // Upewnij się, że po kliknięciu „Losuj” natychmiast pojawi się inna fiszka.
    if (shuffled[0].cardKey === currentKey) {
      const swapIdx = 1 + Math.floor(Math.random() * (shuffled.length - 1));
      [shuffled[0], shuffled[swapIdx]] = [shuffled[swapIdx], shuffled[0]];
    }
    const nextQueue = [...queue.slice(0, index), ...shuffled];
    setQueue(nextQueue);
    setFlipped(false);
    persistSessionSnapshot({
      sessionId,
      round,
      index,
      initialQueue,
      queue: nextQueue,
      masteredKeys,
      roundUnknownKeys: roundAnswers.filter((a) => a.result === 'unknown').map((a) => a.card.cardKey),
      unknownOverallKeys: [...unknownCardsOverall.keys()],
      allAnswersCount,
      roundBanner,
      shuffle: true,
      autoRelapse,
    });
  }, [
    queue, index, persistSessionSnapshot, sessionId, round, initialQueue,
    masteredKeys, roundAnswers, unknownCardsOverall, allAnswersCount, roundBanner, autoRelapse,
  ]);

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

  const triggerAnimatedGrade = useCallback((result: ReviewResult) => {
    if (flyOut) return;
    setIsDragging(false);
    setDragX(0);
    setFlyOut(result === 'known' ? 'right' : 'left');
    if (swipeTimer.current) window.clearTimeout(swipeTimer.current);
    swipeTimer.current = window.setTimeout(() => {
      setFlyOut(null);
      void handleGrade(result);
    }, 220);
  }, [flyOut, handleGrade]);

  useEffect(() => {
    return () => {
      if (swipeTimer.current) window.clearTimeout(swipeTimer.current);
    };
  }, []);

  function onCardPointerDown(e: React.PointerEvent<HTMLDivElement>) {
    if (flyOut) return;
    if ((e.target as HTMLElement).closest('button, a')) return;
    pointerRef.current = {
      active: true,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      startTime: Date.now(),
      isHorizontal: false,
      moved: false,
    };
  }

  function onCardPointerMove(e: React.PointerEvent<HTMLDivElement>) {
    const p = pointerRef.current;
    if (!p.active || p.pointerId !== e.pointerId) return;
    const dx = e.clientX - p.startX;
    const dy = e.clientY - p.startY;
    if (!p.isHorizontal) {
      if (Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy)) {
        p.isHorizontal = true;
        p.moved = true;
        setIsDragging(true);
        try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* ignore */ }
      } else if (Math.abs(dy) > 12) {
        p.active = false;
        return;
      }
    }
    if (p.isHorizontal) {
      setDragX(dx);
    }
  }

  function onCardPointerEnd(e: React.PointerEvent<HTMLDivElement>) {
    const p = pointerRef.current;
    if (!p.active || p.pointerId !== e.pointerId) return;
    p.active = false;
    const dx = e.clientX - p.startX;
    const dy = e.clientY - p.startY;

    if (p.isHorizontal) {
      const elapsed = Math.max(1, Date.now() - p.startTime);
      const velocity = Math.abs(dx) / elapsed;
      if (dx >= 85 || (dx >= 45 && velocity > 0.45)) {
        triggerAnimatedGrade('known');
      } else if (dx <= -85 || (dx <= -45 && velocity > 0.45)) {
        triggerAnimatedGrade('unknown');
      } else {
        setIsDragging(false);
        setDragX(0);
      }
    } else if (Math.hypot(dx, dy) < 10) {
      setFlipped((f) => !f);
    }
  }

  useEffect(() => {
    if (phase !== 'session') return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.code === 'Space') {
        e.preventDefault();
        setFlipped((f) => !f);
      } else if (flipped && (e.key === '1' || e.key === 'ArrowLeft')) {
        triggerAnimatedGrade('unknown');
      } else if (flipped && (e.key === '2' || e.key === 'ArrowRight')) {
        triggerAnimatedGrade('known');
      } else if (e.key === 'z' && (e.ctrlKey || e.metaKey)) {
        void handleUndo();
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [phase, flipped, triggerAnimatedGrade, handleUndo]);

  function toggleLibrarySelection(libId: string) {
    setSelectedLibraryIds((prev) =>
      prev.includes(libId) ? prev.filter((id) => id !== libId) : [...prev, libId],
    );
  }

  if (!library) return <p className="muted">Ładowanie…</p>;

  const activeWordsCount = library.words.filter((w) => !w.hidden).length;
  const hiddenWordsCount = library.words.length - activeWordsCount;

  // === WIDOK 5: KONFIGURACJA SESJI ===
  if (phase === 'config') {
    return (
      <section>
        <h1>Konfiguracja nauki</h1>

        {savedSession && (
          <div className="card resume-card">
            <div className="deck-row">
              <div className="grow">
                <strong>Masz zapisaną sesję w toku</strong>
                <div className="small muted">
                  Karta {savedSession.index + 1} / {savedSession.queueKeys.length} · Runda {savedSession.round} · Umiem: {savedSession.masteredKeys.length}
                </div>
              </div>
              <div className="actions tight">
                <button className="btn primary small" type="button" onClick={() => resumeSavedSession(savedSession)}>
                  Wznów sesję
                </button>
                <button
                  className="btn small"
                  type="button"
                  onClick={() => { clearActiveSession(); setSavedSession(null); }}
                >
                  Odrzuć
                </button>
              </div>
            </div>
          </div>
        )}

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
            <fieldset className="fieldset">
              <legend className="small muted">Biblioteki do nauki (brak zaznaczeń = wszystkie)</legend>
              <div className="chip-row">
                {library.libraries.map((lib) => {
                  const count = library.words.filter((w) => wordLibraryId(w) === lib.id && (includeHidden || !w.hidden)).length;
                  const checked = selectedLibraryIds.includes(lib.id);
                  return (
                    <label key={lib.id} className="chip-check">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleLibrarySelection(lib.id)}
                      />
                      <span>{lib.name} ({count})</span>
                    </label>
                  );
                })}
              </div>
            </fieldset>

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
                  Cały wybrany zbiór ({activeWordsCount} aktywnych{hiddenWordsCount > 0 ? `, ${hiddenWordsCount} ukrytych` : ''}, {library.sentences.length} zdań)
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
              <button className="btn" type="button" onClick={() => startSession(undefined, 10)}>Wylosuj 10</button>
              <button className="btn" type="button" onClick={() => startSession(undefined, 20)}>Wylosuj 20</button>
              <button className="btn" type="button" onClick={() => startSession(undefined, null)}>Wylosuj wszystkie</button>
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
            title="Zapisz postęp i wyjdź do podsumowania"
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
          <span
            key={`u-${unknownPillCount}`}
            className={`q-pill orange pill-pop ${dragX < -24 || flyOut === 'left' ? 'pill-glow' : ''}`}
            title="Nie umiem w tej rundzie"
          >
            {unknownPillCount}
          </span>
          <span
            key={`k-${knownPillCount}`}
            className={`q-pill green pill-pop ${dragX > 24 || flyOut === 'right' ? 'pill-glow' : ''}`}
            title="Umiem w tej sesji (nie wrócą już)"
          >
            {knownPillCount}
          </span>
        </div>

        <div
          key={`${round}-${index}-${currentCard.cardKey}`}
          className={`q-swipe-wrap ${flyOut ? `fly-${flyOut}` : ''}`}
          style={
            flyOut
              ? undefined
              : {
                  transform: `translate3d(${dragX}px, 0, 0) rotate(${dragX * 0.045}deg)`,
                  transition: isDragging ? 'none' : 'transform 0.34s cubic-bezier(0.22, 1, 0.36, 1)',
                }
          }
          onPointerDown={onCardPointerDown}
          onPointerMove={onCardPointerMove}
          onPointerUp={onCardPointerEnd}
          onPointerCancel={onCardPointerEnd}
        >
          {(dragX > 16 || flyOut === 'right') && (
            <div
              className="swipe-stamp green"
              style={{ opacity: flyOut === 'right' ? 1 : Math.min(1, dragX / 95) }}
            >
              UMIEM
            </div>
          )}
          {(dragX < -16 || flyOut === 'left') && (
            <div
              className="swipe-stamp orange"
              style={{ opacity: flyOut === 'left' ? 1 : Math.min(1, -dragX / 95) }}
            >
              NIE UMIEM
            </div>
          )}

          <div
            className={`q-scene card-enter ${flipped ? 'is-flipped' : ''} ${dragX > 20 || flyOut === 'right' ? 'swipe-right' : ''} ${dragX < -20 || flyOut === 'left' ? 'swipe-left' : ''}`}
            role="button"
            tabIndex={0}
            aria-label={flipped ? 'Karta odwrócona' : 'Odwróć fiszkę'}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setFlipped((f) => !f); } }}
          >
            <div className="flip-inner">
              {/* PRZÓD KARTY: wyłącznie chińskie znaki + audio + gwiazdka */}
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
                  ← Nie umiem · {isSentence ? 'ZDANIE' : 'SŁOWO'} · Umiem →
                </div>
              </div>

              {/* TYŁ KARTY: bez hanzi — czysty pinyin i znaczenie */}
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
                  <div className="q-back-only">
                    {isSentence ? (
                      <>
                        <div className="pinyin big">{currentCard.sentence!.pinyin || <em className="muted">brak pinyinu</em>}</div>
                        <div className="q-meaning">{currentCard.sentence!.translationPl || <em className="muted">brak tłumaczenia</em>}</div>
                        {currentCard.sentence!.notes && <div className="small muted">{currentCard.sentence!.notes}</div>}
                        <div className="q-linked" onClick={(e) => e.stopPropagation()}>
                          <span className="small muted">
                            Słowo: <strong className="pinyin">{currentCard.word.pinyin || '—'}</strong>
                            {currentCard.word.meaningPl ? ` · ${currentCard.word.meaningPl}` : ''}
                          </span>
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
                  ← Nie umiem · {isSentence ? 'ZDANIE' : 'SŁOWO'} · Umiem →
                </div>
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
              <button className="q-grade-btn orange" type="button" onClick={() => triggerAnimatedGrade('unknown')}>
                Nie umiem
              </button>
              <button className="q-grade-btn green" type="button" onClick={() => triggerAnimatedGrade('known')}>
                Umiem
              </button>
            </div>
          )}

          <button
            type="button"
            className="icon-btn shuffle-btn"
            aria-label="Wylosuj inną fiszkę teraz"
            title="Wylosuj inną fiszkę teraz (przemieszaj pozostałe)"
            disabled={queue.length - index <= 1}
            onClick={handleShuffleRemaining}
          >
            🔀
          </button>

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

      {savedSession && (
        <div className="card resume-card">
          <div className="deck-row">
            <span className="small grow">Postęp sesji jest zapisany — możesz ją kontynuować od karty {savedSession.index + 1} / {savedSession.queueKeys.length}.</span>
            <button className="btn primary small" type="button" onClick={() => resumeSavedSession(savedSession)}>
              Wznów dalej
            </button>
          </div>
        </div>
      )}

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
              onClick={() => startRelapseRound(remainingUnknown, round + 1, {
                mastered: masteredKeys,
                unknownOverallKeys: [...unknownCardsOverall.keys()],
                allAnswersCount,
              })}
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
        <button className="btn" type="button" onClick={() => { clearActiveSession(); setSavedSession(null); setPhase('config'); }}>
          Nowa sesja
        </button>
        <Link className="btn" to="/statystyki">Statystyki</Link>
        <Link className="btn" to="/">Start</Link>
      </div>
    </section>
  );
}
