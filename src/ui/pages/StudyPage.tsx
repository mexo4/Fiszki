import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../../db/database';
import { listLibraries } from '../../db/libraries';
import { setWordsHidden } from '../../db/library';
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
import { stripDuplicatedPinyin } from '../../model/search';
import { loadSettings, saveSettings, type AppSettings } from '../../model/settings';
import { wordLibraryId, type CardKey, type Progress, type ReviewResult } from '../../model/types';
import { SpeakButton } from '../components/SpeakButton';
import { speakChinese, stopSpeech, unlockSpeech } from '../../tts/speech';

type Phase = 'config' | 'session' | 'summary';

interface RoundAnswer {
  card: StudyCard;
  result: ReviewResult;
  previous: Progress;
  reviewId: number;
}

/**
 * Widoki 5, 6, 7: konfiguracja sesji → ekran fiszek (wierne UI Quizleta z przesuwaniem,
 * automatycznym dźwiękiem, szybkim ukrywaniem słowa i odtwarzaniem ▶) → podsumowanie.
 */
export function StudyPage() {
  const [params] = useSearchParams();
  const autoStartMode = params.get('start') as StudyMode | null;
  const preset = params.get('preset'); // np. newest, sprint, unmastered, struggling, chunk, mastered
  const resumeRequested = params.get('wznow') === '1';
  const initialBibParam = params.get('bib');
  const queryKey = params.toString();
  const handledQueryKey = useRef<string | null>(null);

  const [phase, setPhase] = useState<Phase>('config');
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
  const [optionsOpen, setOptionsOpen] = useState(false);

  // Konfiguracja sesji
  const [mode, setMode] = useState<StudyMode>(
    (params.get('mode') as StudyMode | null) ?? autoStartMode ?? 'both',
  );
  const [selectedLibraryIds, setSelectedLibraryIds] = useState<string[]>(
    initialBibParam && initialBibParam !== 'all' ? [initialBibParam] : [],
  );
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

  // Toast po szybkim ukryciu słowa w trakcie sesji (z możliwością cofnięcia)
  const [hideToast, setHideToast] = useState<{ wordIds: string[]; hanzi: string } | null>(null);
  const hideToastTimer = useRef<number | null>(null);

  // Automatyczne odtwarzanie sesji (przycisk ▶ / ⏸ w prawym dolnym rogu jak w Quizlet)
  const [autoAdvance, setAutoAdvance] = useState(false);
  const autoAdvanceTimer = useRef<number | null>(null);

  // Gest przesuwania 2D jak na nagraniu z Quizleta (lewo = Nadal się uczę, prawo = Umiem)
  const [drag, setDrag] = useState({ x: 0, y: 0 });
  const dragX = drag.x;
  const [isDragging, setIsDragging] = useState(false);
  const [flyOut, setFlyOut] = useState<'left' | 'right' | null>(null);
  const swipeTimer = useRef<number | null>(null);
  const lastAutoSpokenId = useRef('');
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

  function updateSetting<K extends keyof AppSettings>(key: K, value: AppSettings[K]) {
    setSettings((prev) => {
      const next = { ...prev, [key]: value };
      saveSettings(next);
      return next;
    });
  }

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
    lastAutoSpokenId.current = '';
    setAutoAdvance(false);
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
    setDrag({ x: 0, y: 0 });
    setIsDragging(false);
    setFlyOut(null);
    setRoundAnswers([]);
    setPhase('session');
  }, [persistSessionSnapshot, shuffle, autoRelapse]);

  const resumeSavedSession = useCallback((snap: SavedStudySession) => {
    if (!library) return;
    unlockSpeech();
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

    lastAutoSpokenId.current = '';
    setAutoAdvance(false);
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
    unlockSpeech();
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

  // Obsługa bezpośredniego startu z zakładki Tryby (?preset=...) oraz ?start=... / ?wznow=1
  useEffect(() => {
    if (!library) return;
    if (!resumeRequested && !preset && !autoStartMode) return;
    if (handledQueryKey.current === queryKey) return;
    if (resumeRequested) {
      handledQueryKey.current = queryKey;
      const snap = loadActiveSession();
      if (snap) resumeSavedSession(snap);
      return;
    }
    if (preset) {
      handledQueryKey.current = queryKey;
      const presetMode = (params.get('mode') as StudyMode | null) ?? 'both';
      const bib = params.get('bib');
      const libIds = bib && bib !== 'all' ? [bib] : undefined;
      const count = Math.max(1, Number(params.get('count')) || 25);
      const onlyNew = params.get('onlyNew') === '1';

      let scope: StudyScope = { type: 'all' };
      let effectiveLimit: number | null = null;
      let effectiveOnlyNotMastered = onlyNew;
      let effectiveShuffle = true;

      if (preset === 'newest') {
        scope = { type: 'newest', count };
      } else if (preset === 'sprint') {
        scope = { type: 'all' };
        effectiveLimit = count;
        effectiveOnlyNotMastered = true;
      } else if (preset === 'unmastered') {
        scope = { type: 'all' };
        effectiveLimit = count;
        effectiveOnlyNotMastered = true;
        effectiveShuffle = false;
      } else if (preset === 'struggling') {
        scope = { type: 'struggling' };
      } else if (preset === 'mastered') {
        scope = { type: 'mastered' };
        effectiveOnlyNotMastered = false;
      } else if (preset === 'chunk') {
        const start = Math.max(1, Number(params.get('start')) || 1);
        const end = Math.max(start, Number(params.get('end')) || start + 24);
        scope = { type: 'range', start, end };
      }

      const cards = buildSessionCards({
        words: library.words,
        sentences: library.sentences,
        progress: library.pMap,
        mode: presetMode,
        scope,
        shuffle: effectiveShuffle,
        limit: effectiveLimit,
        onlyNotMastered: effectiveOnlyNotMastered,
        includeHidden: false,
        libraryIds: libIds,
      });

      if (cards.length > 0) {
        setConfigError('');
        setLocalProgress(new Map(library.pMap));
        beginQueue(cards, true);
      } else {
        setConfigError('Ten tryb nie ma obecnie żadnych pasujących fiszek (np. wszystko już opanowane lub brak ukrytych/trudnych).');
      }
      return;
    }
    if (autoStartMode) {
      handledQueryKey.current = queryKey;
      if (library.words.length > 0) {
        startSession(autoStartMode);
      }
    }
  }, [library, queryKey, resumeRequested, preset, autoStartMode, params, resumeSavedSession, startSession, beginQueue]);

  useEffect(() => {
    document.body.classList.toggle('in-study-session', phase === 'session');
    return () => { document.body.classList.remove('in-study-session'); };
  }, [phase]);

  const currentCard = queue[index];
  const currentProgress = currentCard ? localProgress.get(currentCard.cardKey) : undefined;
  const currentTextToSpeak = currentCard
    ? (currentCard.kind === 'sentence' && currentCard.sentence ? currentCard.sentence.hanzi : currentCard.word.hanzi)
    : '';

  // === AUTOMATYCZNY DŹWIĘK PRZY WYŚWIETLENIU NOWEJ FISZKI ===
  useEffect(() => {
    if (phase !== 'session' || !currentCard || !settings.ttsAutoPlay) return;
    const token = `${sessionId}-${round}-${index}-${currentCard.cardKey}`;
    if (lastAutoSpokenId.current === token) return;
    lastAutoSpokenId.current = token;
    const timer = window.setTimeout(() => {
      speakChinese(currentTextToSpeak, { voiceURI: settings.ttsVoiceURI, rate: settings.ttsRate });
    }, 120);
    return () => window.clearTimeout(timer);
  }, [phase, currentCard, currentTextToSpeak, sessionId, round, index, settings.ttsAutoPlay, settings.ttsVoiceURI, settings.ttsRate]);

  // === TRYB AUTOMATYCZNEGO ODTWARZANIA (przycisk ▶ / ⏸ w prawym dolnym rogu jak w Quizlet) ===
  useEffect(() => {
    if (autoAdvanceTimer.current) {
      window.clearTimeout(autoAdvanceTimer.current);
      autoAdvanceTimer.current = null;
    }
    if (phase !== 'session' || !autoAdvance || !currentCard || optionsOpen) return;

    if (!flipped) {
      autoAdvanceTimer.current = window.setTimeout(() => {
        setFlipped(true);
      }, 2400);
    } else {
      autoAdvanceTimer.current = window.setTimeout(() => {
        if (index + 1 < queue.length) {
          setIndex((i) => i + 1);
          setFlipped(false);
        } else {
          setAutoAdvance(false);
        }
      }, 2600);
    }
    return () => {
      if (autoAdvanceTimer.current) {
        window.clearTimeout(autoAdvanceTimer.current);
        autoAdvanceTimer.current = null;
      }
    };
  }, [phase, autoAdvance, flipped, index, queue.length, currentCard, optionsOpen]);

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
    unlockSpeech();
    setAutoAdvance(false);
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

  /** Natychmiast ukrywa bieżące słowo (oraz jego ewentualne duplikaty w innej bibliotece) i usuwa je z kolejki. */
  const handleHideCurrentWord = useCallback(async () => {
    if (!currentCard) return;
    unlockSpeech();
    setAutoAdvance(false);
    stopSpeech();
    const targetHanzi = currentCard.word.hanzi.trim();
    const matchingWordIds = (library?.words ?? [])
      .filter((w) => w.id === currentCard.wordId || (targetHanzi && w.hanzi.trim() === targetHanzi))
      .map((w) => w.id);
    const idsToHide = matchingWordIds.length > 0 ? [...new Set(matchingWordIds)] : [currentCard.wordId];
    const hiddenIdSet = new Set(idsToHide);

    await setWordsHidden(db, idsToHide, true);

    const before = queue.slice(0, index);
    const after = queue.slice(index + 1).filter((c) => !hiddenIdSet.has(c.wordId) && c.word.hanzi.trim() !== targetHanzi);
    const nextQueue = [...before, ...after];
    const nextInitial = initialQueue.filter((c) => !hiddenIdSet.has(c.wordId) && c.word.hanzi.trim() !== targetHanzi);

    setHideToast({ wordIds: idsToHide, hanzi: currentCard.word.hanzi });
    if (hideToastTimer.current) window.clearTimeout(hideToastTimer.current);
    hideToastTimer.current = window.setTimeout(() => setHideToast(null), 4000);

    if (nextQueue.length === 0 || index >= nextQueue.length) {
      const unknownFromThisRound = roundAnswers
        .filter((a) => a.result === 'unknown' && !hiddenIdSet.has(a.card.wordId))
        .map((a) => a.card);
      if (autoRelapse && unknownFromThisRound.length > 0) {
        startRelapseRound(unknownFromThisRound, round + 1, {
          mastered: masteredKeys,
          unknownOverallKeys: [...unknownCardsOverall.keys()],
          allAnswersCount,
        });
      } else {
        clearActiveSession();
        setSavedSession(null);
        setQueue(nextQueue);
        setInitialQueue(nextInitial);
        setPhase('summary');
      }
      return;
    }

    setQueue(nextQueue);
    setInitialQueue(nextInitial);
    setFlipped(false);
    persistSessionSnapshot({
      sessionId,
      round,
      index,
      initialQueue: nextInitial,
      queue: nextQueue,
      masteredKeys,
      roundUnknownKeys: roundAnswers.filter((a) => a.result === 'unknown' && !hiddenIdSet.has(a.card.wordId)).map((a) => a.card.cardKey),
      unknownOverallKeys: [...unknownCardsOverall.keys()],
      allAnswersCount,
      roundBanner,
      shuffle,
      autoRelapse,
    });
  }, [
    currentCard, library?.words, queue, index, initialQueue, roundAnswers, autoRelapse,
    startRelapseRound, round, masteredKeys, unknownCardsOverall, allAnswersCount,
    persistSessionSnapshot, sessionId, roundBanner, shuffle,
  ]);

  const handleUndoHide = useCallback(async () => {
    if (!hideToast) return;
    await setWordsHidden(db, hideToast.wordIds, false);
    setHideToast(null);
  }, [hideToast]);

  const handleShuffleRemaining = useCallback(() => {
    const remaining = queue.slice(index);
    if (remaining.length <= 1) return;
    unlockSpeech();
    stopSpeech();
    const currentKey = remaining[0].cardKey;
    const shuffled = shuffleArray(remaining);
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
    unlockSpeech();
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
    unlockSpeech();
    setAutoAdvance(false);
    setIsDragging(false);
    setDrag({ x: 0, y: 0 });
    setFlyOut(result === 'known' ? 'right' : 'left');
    if (swipeTimer.current) window.clearTimeout(swipeTimer.current);
    swipeTimer.current = window.setTimeout(() => {
      setFlyOut(null);
      void handleGrade(result);
    }, 230);
  }, [flyOut, handleGrade]);

  useEffect(() => {
    return () => {
      if (swipeTimer.current) window.clearTimeout(swipeTimer.current);
      if (hideToastTimer.current) window.clearTimeout(hideToastTimer.current);
      if (autoAdvanceTimer.current) window.clearTimeout(autoAdvanceTimer.current);
    };
  }, []);

  function onCardPointerDown(e: React.PointerEvent<HTMLDivElement>) {
    unlockSpeech();
    if (flyOut) return;
    if ((e.target as HTMLElement).closest('button, a')) return;
    setAutoAdvance(false);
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
      setDrag({ x: dx, y: dy });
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
      if (dx >= 78 || (dx >= 40 && velocity > 0.42)) {
        triggerAnimatedGrade('known');
      } else if (dx <= -78 || (dx <= -40 && velocity > 0.42)) {
        triggerAnimatedGrade('unknown');
      } else {
        setIsDragging(false);
        setDrag({ x: 0, y: 0 });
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
        unlockSpeech();
        setFlipped((f) => !f);
      } else if (e.key === '1' || e.key === 'ArrowLeft') {
        triggerAnimatedGrade('unknown');
      } else if (e.key === '2' || e.key === 'ArrowRight') {
        triggerAnimatedGrade('known');
      } else if (e.key === 'r' || e.key === 'R') {
        if (currentTextToSpeak) {
          speakChinese(currentTextToSpeak, { voiceURI: settings.ttsVoiceURI, rate: settings.ttsRate });
        }
      } else if (e.key === 'z' && (e.ctrlKey || e.metaKey)) {
        void handleUndo();
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [phase, triggerAnimatedGrade, handleUndo, currentTextToSpeak, settings.ttsVoiceURI, settings.ttsRate]);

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

        <div className="card muted-card">
          <div className="deck-row">
            <div className="grow">
              <strong>Chcesz uczyć się mniejszymi porcjami?</strong>
              <div className="small muted">Otwórz zakładkę Tryby — gotowe paczki po 15/25/50 słów, 100 najnowszych i szybki sprint.</div>
            </div>
            <Link className="btn primary small" to="/tryby">Otwórz Tryby →</Link>
          </div>
        </div>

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

  // === WIDOK 6: SESJA NAUKI (DOKŁADNE UI QUIZLETA) ===
  if (phase === 'session' && currentCard) {
    const isSentence = currentCard.kind === 'sentence' && currentCard.sentence;
    const textToSpeak = currentTextToSpeak;
    const pct = queue.length ? Math.round(((index + 1) / queue.length) * 100) : 0;
    const isStarred = Boolean(currentProgress?.difficult);

    const cardTopTools = (
      <div className="q-card-tools">
        <SpeakButton
          text={textToSpeak}
          label=""
          className="q-tool-btn"
          title={isSentence ? 'Odtwórz wymowę zdania' : 'Odtwórz wymowę słowa'}
        />
        <div className="q-card-tools-right">
          <button
            type="button"
            className="q-tool-btn hide-card-btn"
            aria-label="Ukryj to słowo (przenieś do ukrytych)"
            title="Ukryj to słowo (przenieś od razu do ukrytych)"
            onClick={(e) => { e.stopPropagation(); void handleHideCurrentWord(); }}
          >
            <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94" />
              <path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19" />
              <line x1="1" y1="1" x2="23" y2="23" />
            </svg>
          </button>
          <button
            type="button"
            className={`q-tool-btn star-btn ${isStarred ? 'active' : ''}`}
            aria-label={isStarred ? 'Zdejmij oznaczenie trudna' : 'Oznacz jako trudną'}
            title={isStarred ? 'Zdejmij „trudna”' : 'Oznacz jako trudną'}
            onClick={(e) => { e.stopPropagation(); void handleToggleDifficult(); }}
          >
            <svg viewBox="0 0 24 24" width="22" height="22" fill={isStarred ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
            </svg>
          </button>
        </div>
      </div>
    );

    return (
      <section className="quizlet-study">
        <div className="q-topbar">
          <button
            type="button"
            className="q-circle-btn"
            aria-label="Zakończ sesję"
            title="Zapisz postęp i wyjdź do podsumowania"
            onClick={() => { setAutoAdvance(false); stopSpeech(); setPhase('summary'); }}
          >
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" aria-hidden="true">
              <line x1="6" y1="6" x2="18" y2="18" />
              <line x1="18" y1="6" x2="6" y2="18" />
            </svg>
          </button>
          <div className="q-counter">
            {index + 1} / {queue.length}
            {round > 1 ? <span className="q-round-tag"> · R{round}</span> : null}
          </div>
          <button
            type="button"
            className="q-circle-btn"
            aria-label="Opcje fiszek"
            title="Opcje (dźwięk, losowanie, przyciski)"
            onClick={() => { unlockSpeech(); setOptionsOpen(true); }}
          >
            <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <circle cx="12" cy="12" r="3" />
              <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
            </svg>
          </button>
        </div>

        <div className="q-progress-track" aria-hidden="true">
          <div className="q-progress-fill" style={{ width: `${pct}%` }} />
        </div>

        <div className="q-pills">
          <span
            className={`q-pill orange ${dragX < -22 || flyOut === 'left' ? 'plus-one' : ''}`}
            title="Nadal się uczę w tej rundzie"
          >
            {dragX < -22 || flyOut === 'left' ? (
              <span className="pill-plus">+1</span>
            ) : (
              <span key={`u-${unknownPillCount}`} className="pill-num">{unknownPillCount}</span>
            )}
          </span>
          {roundBanner && (
            <span className="q-round-pill" role="status">{roundBanner}</span>
          )}
          <span
            className={`q-pill green ${dragX > 22 || flyOut === 'right' ? 'plus-one' : ''}`}
            title="Umiem w tej sesji"
          >
            {dragX > 22 || flyOut === 'right' ? (
              <span className="pill-plus">+1</span>
            ) : (
              <span key={`k-${knownPillCount}`} className="pill-num">{knownPillCount}</span>
            )}
          </span>
        </div>

        {hideToast && (
          <div className="q-hide-toast" role="status">
            <span>Ukryto „<strong lang="zh-CN">{hideToast.hanzi}</strong>”</span>
            <button type="button" className="link-btn" onClick={() => void handleUndoHide()}>
              Cofnij
            </button>
          </div>
        )}

        {(() => {
          const leftProgress = flyOut === 'left' ? 1 : dragX < -4 ? Math.min(1, Math.abs(dragX) / 88) : 0;
          const rightProgress = flyOut === 'right' ? 1 : dragX > 4 ? Math.min(1, dragX / 88) : 0;
          const underScale = 0.978 + 0.022 * Math.max(leftProgress, rightProgress);
          const cleanedWordMeaning = stripDuplicatedPinyin(currentCard.word.pinyin, currentCard.word.meaningPl);
          const cleanedSentTranslation = isSentence
            ? stripDuplicatedPinyin(currentCard.sentence!.pinyin, currentCard.sentence!.translationPl)
            : '';
          const sentCharLen = isSentence ? textToSpeak.replace(/[\s，。！？；：、,.!?;:]/g, '').length : 0;
          const frontTextClass = !isSentence
            ? 'q-word'
            : sentCharLen <= 6
              ? 'q-sent q-sent-short'
              : sentCharLen <= 12
                ? 'q-sent q-sent-med'
                : 'q-sent q-sent-long';

          return (
            <div className="q-deck-stack">
              {index + 1 < queue.length && (
                <div
                  className="q-under-card"
                  aria-hidden="true"
                  style={{
                    transform: `scale(${underScale.toFixed(4)})`,
                    transition: isDragging ? 'none' : 'transform 0.3s cubic-bezier(0.2, 0.9, 0.3, 1)',
                  }}
                />
              )}

              <div
                key={`${round}-${index}-${currentCard.cardKey}`}
                className={`q-swipe-wrap ${flyOut ? `fly-${flyOut}` : ''}`}
                style={
                  flyOut
                    ? undefined
                    : {
                        transform: `translate3d(${drag.x}px, ${drag.y * 0.42}px, 0) rotate(${drag.x * 0.036}deg)`,
                        transition: isDragging ? 'none' : 'transform 0.38s cubic-bezier(0.2, 0.9, 0.28, 1)',
                      }
                }
                onPointerDown={onCardPointerDown}
                onPointerMove={onCardPointerMove}
                onPointerUp={onCardPointerEnd}
                onPointerCancel={onCardPointerEnd}
              >
                <div
                  className="q-swipe-overlay left"
                  aria-hidden={leftProgress === 0}
                  style={{
                    opacity: leftProgress,
                    transition: isDragging ? 'none' : 'opacity 0.26s ease',
                  }}
                >
                  <span>Nadal się uczę</span>
                </div>
                <div
                  className="q-swipe-overlay right"
                  aria-hidden={rightProgress === 0}
                  style={{
                    opacity: rightProgress,
                    transition: isDragging ? 'none' : 'opacity 0.26s ease',
                  }}
                >
                  <span>Umiem</span>
                </div>

                <div
                  className={`q-scene card-enter ${flipped ? 'is-flipped' : ''}`}
                  role="button"
                  tabIndex={0}
                  aria-label={flipped ? 'Karta odwrócona' : 'Odwróć fiszkę'}
                  onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setFlipped((f) => !f); } }}
                >
                  <div className="flip-inner">
                    {/* PRZÓD KARTY: czysty styl Quizleta — wyłącznie chińskie znaki + górne ikony */}
                    <div className="q-card flip-face flip-front">
                      {cardTopTools}
                      <div className="q-card-center">
                        <div className={frontTextClass} lang="zh-CN">
                          {textToSpeak}
                        </div>
                      </div>
                    </div>

                    {/* TYŁ KARTY: bez hanzi i bez zdublowanego pinyinu */}
                    <div className="q-card flip-face flip-back">
                      {cardTopTools}
                      <div className="q-card-center">
                        <div className="q-back-only">
                          {isSentence ? (
                            <>
                              <div className="q-back-text">
                                {currentCard.sentence!.pinyin && (
                                  <span className="q-back-pinyin">{currentCard.sentence!.pinyin}</span>
                                )}
                                {currentCard.sentence!.pinyin && cleanedSentTranslation ? ' ' : ''}
                                {cleanedSentTranslation && (
                                  <span className="q-back-meaning">{cleanedSentTranslation}</span>
                                )}
                                {!currentCard.sentence!.pinyin && !cleanedSentTranslation && (
                                  <span className="muted">brak tłumaczenia</span>
                                )}
                              </div>
                              {currentCard.sentence!.notes && <div className="small muted">{currentCard.sentence!.notes}</div>}
                            </>
                          ) : (
                            <>
                              <div className="q-back-text">
                                {currentCard.word.pinyin && (
                                  <span className="q-back-pinyin">{currentCard.word.pinyin}</span>
                                )}
                                {currentCard.word.pinyin && cleanedWordMeaning ? ' ' : ''}
                                {cleanedWordMeaning && (
                                  <span className="q-back-meaning">{cleanedWordMeaning}</span>
                                )}
                                {!currentCard.word.pinyin && !cleanedWordMeaning && (
                                  <span className="muted">brak znaczenia</span>
                                )}
                                {currentCard.word.extraMeanings && (
                                  <>
                                    <span className="q-diamond" aria-hidden="true"> ♦ </span>
                                    <span className="q-back-meaning">{currentCard.word.extraMeanings.replace(/;\s*/g, ' ♦ ')}</span>
                                  </>
                                )}
                              </div>
                              {currentCard.word.notes && <div className="small muted">{currentCard.word.notes}</div>}
                            </>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          );
        })()}

        {/* DOLNY PASEK: dokładny układ Quizleta (Cofnij po lewej, Play ▶ po prawej; opcjonalnie przyciski pośrodku) */}
        <div className="q-bottom">
          <button
            type="button"
            className="q-bottom-icon"
            aria-label="Cofnij ostatnią ocenę"
            title="Cofnij ostatnią ocenę"
            disabled={roundAnswers.length === 0}
            onClick={() => void handleUndo()}
          >
            <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M9 14L4 9l5-5" />
              <path d="M20 20v-7a4 4 0 0 0-4-4H4" />
            </svg>
          </button>

          {settings.showStudyButtons && (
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
            className={`q-bottom-icon q-play-icon ${autoAdvance ? 'active' : ''}`}
            aria-label={autoAdvance ? 'Zatrzymaj automatyczne odtwarzanie' : 'Włącz automatyczne odtwarzanie fiszek'}
            title={autoAdvance ? 'Pauza (auto-odtwarzanie)' : 'Auto-odtwarzanie fiszek (czytanie + obrót)'}
            onClick={() => {
              unlockSpeech();
              setAutoAdvance((prev) => {
                const next = !prev;
                if (next && currentTextToSpeak) {
                  speakChinese(currentTextToSpeak, { voiceURI: settings.ttsVoiceURI, rate: settings.ttsRate });
                } else {
                  stopSpeech();
                }
                return next;
              });
            }}
          >
            {autoAdvance ? (
              <svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor" aria-hidden="true">
                <rect x="6" y="4" width="4" height="16" rx="1" />
                <rect x="14" y="4" width="4" height="16" rx="1" />
              </svg>
            ) : (
              <svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor" aria-hidden="true">
                <polygon points="7 4 20 12 7 20 7 4" />
              </svg>
            )}
          </button>
        </div>

        {/* Szybki panel opcji (ikona ⚙ w prawym górnym rogu) — bez przerywania sesji! */}
        {optionsOpen && (
          <div className="q-sheet-backdrop" onClick={() => setOptionsOpen(false)}>
            <div className="q-sheet" role="dialog" aria-label="Opcje fiszek" onClick={(e) => e.stopPropagation()}>
              <div className="q-sheet-head">
                <strong>Opcje</strong>
                <button type="button" className="q-tool-btn" aria-label="Zamknij" onClick={() => setOptionsOpen(false)}>✕</button>
              </div>
              <label className="q-sheet-toggle">
                <span>Automatyczny dźwięk fiszki</span>
                <input
                  type="checkbox"
                  checked={settings.ttsAutoPlay}
                  onChange={(e) => {
                    const next = e.target.checked;
                    updateSetting('ttsAutoPlay', next);
                    if (next && currentTextToSpeak) {
                      unlockSpeech();
                      speakChinese(currentTextToSpeak, { voiceURI: settings.ttsVoiceURI, rate: settings.ttsRate });
                    }
                  }}
                />
              </label>
              <label className="q-sheet-toggle">
                <span>Pokaż przyciski „Nie umiem / Umiem”</span>
                <input
                  type="checkbox"
                  checked={settings.showStudyButtons}
                  onChange={(e) => updateSetting('showStudyButtons', e.target.checked)}
                />
              </label>
              <label className="q-sheet-range">
                <span className="small muted">Tempo wymowy: {settings.ttsRate.toFixed(2)}×</span>
                <input
                  type="range"
                  min={0.5}
                  max={1.4}
                  step={0.05}
                  value={settings.ttsRate}
                  onChange={(e) => updateSetting('ttsRate', Number(e.target.value))}
                />
              </label>
              <div className="q-sheet-actions">
                <button
                  type="button"
                  className="btn"
                  disabled={queue.length - index <= 1}
                  onClick={() => { handleShuffleRemaining(); setOptionsOpen(false); }}
                >
                  🔀 Wylosuj inną fiszkę teraz
                </button>
                <button
                  type="button"
                  className="btn"
                  onClick={() => { void handleHideCurrentWord(); setOptionsOpen(false); }}
                >
                  🙈 Ukryj to słowo
                </button>
                <Link className="btn" to={`/slowo/${currentCard.wordId}`} onClick={() => stopSpeech()}>
                  Szczegóły słowa
                </Link>
                <Link className="btn" to="/ustawienia" onClick={() => stopSpeech()}>
                  Wszystkie ustawienia
                </Link>
              </div>
            </div>
          </div>
        )}
      </section>
    );
  }

  // === WIDOK 7: PODSUMOWANIE SESJI ===
  const totalReviews = allAnswersCount.known + allAnswersCount.unknown;
  const remainingUnknown = [...unknownCardsOverall.values()];
  const acc = totalReviews ? Math.round((allAnswersCount.known / totalReviews) * 100) : 0;

  return (
    <section className="summary-page">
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

      <div className="summary-actions">
        <Link className="btn primary full" to="/tryby">Wybierz kolejny tryb / paczkę</Link>
        {initialQueue.length > 0 && (
          <button
            className="btn full"
            type="button"
            onClick={() => beginQueue(shuffle ? shuffleArray(initialQueue) : initialQueue, true)}
          >
            Powtórz całą sesję
          </button>
        )}
        <button className="btn" type="button" onClick={() => { clearActiveSession(); setSavedSession(null); setPhase('config'); }}>
          Nowa sesja
        </button>
        <Link className="btn" to="/">Start</Link>
      </div>
    </section>
  );
}
