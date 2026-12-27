import { sentenceKey, sentenceWordIds, wordKey, wordLibraryId, type CardKey, type CardKind, type Progress, type Sentence, type Word } from '../model/types';
import { masteryOf } from '../model/mastery';

/**
 * BUDOWANIE KOLEJKI SESJI NAUKI (czysta logika – bez Reacta i bez bazy).
 *
 * Tryby:
 *  - 'words'     → wyłącznie fiszki słów
 *  - 'sentences' → wyłącznie fiszki zdaniowe (każda nadal pamięta swoje wordId)
 *  - 'both'      → oba typy; słowa są losowane, a każde ich zdanie trafia na losowe
 *                  miejsce PO swoim słowie (niekoniecznie bezpośrednio po nim).
 */

export type StudyMode = 'words' | 'sentences' | 'both';

export type StudyScope =
  | { type: 'all' }
  | { type: 'deck'; deckId: string; wordIds: string[] }
  | { type: 'hsk'; level: number | null } // null = bez przypisanego HSK
  | { type: 'topic'; topic: string }
  | { type: 'difficult' }
  | { type: 'struggling' } // trudne ★ lub takie, na które były odpowiedzi „Nie umiem”
  | { type: 'mastered' } // szybka powtórka już opanowanych fiszek
  | { type: 'newest'; count: number } // N najnowszych dodanych słów (i ich zdań)
  | { type: 'range'; start: number; end: number }; // 1-indeksowane, wg kolejności dodania

export interface StudyCard {
  cardKey: CardKey;
  kind: CardKind;
  wordId: string; // dla słowa: jego własne id; dla zdania: id powiązanego słowa
  word: Word; // referencja do słowa (do podglądu relacji i przycisku wymowy słowa)
  sentence?: Sentence; // ustawione tylko dla kind === 'sentence'
}

export interface BuildSessionOptions {
  words: Word[];
  sentences: Sentence[];
  progress: Map<CardKey, Progress>;
  mode: StudyMode;
  scope: StudyScope;
  shuffle?: boolean;
  limit?: number | null; // null/undefined = bez limitu
  onlyNotMastered?: boolean;
  includeHidden?: boolean; // domyślnie false: ukryte słowa (i ich zdania) są pomijane
  libraryIds?: string[]; // opcjonalny filtr bibliotek; pusty/undefined = wszystkie biblioteki
  rng?: () => number; // wstrzykiwalny generator do deterministycznych testów
}

/** Losowanie Fishera–Yatesa (zwraca nową tablicę, nie modyfikuje wejścia). */
export function shuffleArray<T>(items: T[], rng: () => number = Math.random): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function filterWordsByScope(words: Word[], scope: StudyScope): Word[] {
  switch (scope.type) {
    case 'all':
    case 'difficult':
    case 'struggling':
    case 'mastered':
      return words;
    case 'deck': {
      const allowed = new Set(scope.wordIds);
      return words.filter((w) => allowed.has(w.id));
    }
    case 'hsk':
      return words.filter((w) => w.hskLevel === scope.level);
    case 'topic':
      return words.filter((w) => w.topics.includes(scope.topic));
    case 'newest': {
      const sorted = [...words].sort((a, b) => b.createdAt - a.createdAt);
      return sorted.slice(0, Math.max(1, scope.count));
    }
    case 'range': {
      const sorted = [...words].sort((a, b) => a.createdAt - b.createdAt);
      const from = Math.max(0, scope.start - 1);
      const to = Math.max(from, scope.end);
      return sorted.slice(from, to);
    }
  }
}

export function buildSessionCards(options: BuildSessionOptions): StudyCard[] {
  const {
    words,
    sentences,
    progress,
    mode,
    scope,
    shuffle = true,
    limit = null,
    onlyNotMastered = false,
    includeHidden = false,
    libraryIds,
    rng = Math.random,
  } = options;

  const allowedLibs = libraryIds && libraryIds.length > 0 ? new Set(libraryIds) : null;
  const hiddenWordIds = new Set<string>();
  const hiddenHanzis = new Set<string>();
  if (!includeHidden) {
    for (const w of words) {
      if (w.hidden) {
        hiddenWordIds.add(w.id);
        if (w.hanzi.trim()) hiddenHanzis.add(w.hanzi.trim());
      }
    }
  }

  const baseWords = words.filter((w) => {
    if (!includeHidden && (w.hidden || hiddenHanzis.has(w.hanzi.trim()))) return false;
    if (allowedLibs && !allowedLibs.has(wordLibraryId(w))) return false;
    return true;
  });
  const scopedWords = filterWordsByScope(baseWords, scope);
  const wordsById = new Map(scopedWords.map((w) => [w.id, w]));

  const sentencesByWord = new Map<string, Sentence[]>();
  const matchedSentences: Array<{ sentence: Sentence; word: Word }> = [];
  const seenSentenceIds = new Set<string>();
  for (const s of sentences) {
    const linked = sentenceWordIds(s);
    // Jeśli jakiekolwiek powiązane słowo (lub główne słowo zdania) jest ukryte, nie pokazuj tego zdania!
    if (!includeHidden && (hiddenWordIds.has(s.wordId) || linked.some((wid) => hiddenWordIds.has(wid)))) {
      continue;
    }
    const matchingWordId = linked.find((wid) => wordsById.has(wid));
    if (!matchingWordId) continue;
    const primaryWord = wordsById.get(matchingWordId)!;
    if (!seenSentenceIds.has(s.id)) {
      seenSentenceIds.add(s.id);
      matchedSentences.push({ sentence: s, word: primaryWord });
      const list = sentencesByWord.get(primaryWord.id) ?? [];
      list.push(s);
      sentencesByWord.set(primaryWord.id, list);
    }
  }

  const keepCard = (cardKey: CardKey): boolean => {
    const p = progress.get(cardKey);
    if (scope.type === 'difficult' && !p?.difficult) return false;
    if (scope.type === 'struggling') {
      const isStruggling = Boolean(p?.difficult) || masteryOf(p) === 'struggling' || (p?.unknownCount ?? 0) > 0;
      if (!isStruggling) return false;
    }
    if (scope.type === 'mastered' && masteryOf(p) !== 'mastered') return false;
    if (onlyNotMastered && scope.type !== 'mastered' && masteryOf(p) === 'mastered') return false;
    return true;
  };

  let cards: StudyCard[] = [];

  if (mode === 'words') {
    const wordCards = scopedWords
      .map<StudyCard>((w) => ({ cardKey: wordKey(w.id), kind: 'word', wordId: w.id, word: w }))
      .filter((c) => keepCard(c.cardKey));
    cards = shuffle ? shuffleArray(wordCards, rng) : wordCards;
  } else if (mode === 'sentences') {
    const sentCards: StudyCard[] = [];
    for (const { sentence: s, word: w } of matchedSentences) {
      const card: StudyCard = {
        cardKey: sentenceKey(s.id),
        kind: 'sentence',
        wordId: w.id,
        word: w,
        sentence: s,
      };
      if (keepCard(card.cardKey)) sentCards.push(card);
    }
    cards = shuffle ? shuffleArray(sentCards, rng) : sentCards;
  } else {
    // Tryb łączony: słowa (losowane), a każde zdanie umieszczane losowo PO swoim słowie
    // (w oknie do 4 kart dalej – więc nie zawsze bezpośrednio za słowem, ale zawsze z nim powiązane).
    const orderedWords = shuffle ? shuffleArray(scopedWords, rng) : [...scopedWords];
    const queue: StudyCard[] = [];

    for (const w of orderedWords) {
      const wCard: StudyCard = { cardKey: wordKey(w.id), kind: 'word', wordId: w.id, word: w };
      if (keepCard(wCard.cardKey)) queue.push(wCard);
    }

    if (!shuffle) {
      // Bez losowania: słowo, a po nim jego zdania.
      const out: StudyCard[] = [];
      for (const w of orderedWords) {
        const wCard: StudyCard = { cardKey: wordKey(w.id), kind: 'word', wordId: w.id, word: w };
        if (keepCard(wCard.cardKey)) out.push(wCard);
        for (const s of sentencesByWord.get(w.id) ?? []) {
          const sCard: StudyCard = { cardKey: sentenceKey(s.id), kind: 'sentence', wordId: w.id, word: w, sentence: s };
          if (keepCard(sCard.cardKey)) out.push(sCard);
        }
      }
      cards = out;
    } else {
      // Z losowaniem: każde zdanie danego słowa wstawiamy w losowej kolejności
      // od pozycji tuż za słowem (albo od początku, gdy samo słowo było odfiltrowane).
      const sentenceQueue: StudyCard[] = [];
      for (const w of orderedWords) {
        const list = shuffleArray(sentencesByWord.get(w.id) ?? [], rng);
        for (const s of list) {
          const sCard: StudyCard = { cardKey: sentenceKey(s.id), kind: 'sentence', wordId: w.id, word: w, sentence: s };
          if (keepCard(sCard.cardKey)) sentenceQueue.push(sCard);
        }
      }
      const shuffledSentences = shuffleArray(sentenceQueue, rng);
      for (const sCard of shuffledSentences) {
        const wordIdx = queue.findIndex((c) => c.kind === 'word' && c.wordId === sCard.wordId);
        const minIdx = wordIdx >= 0 ? wordIdx + 1 : 0;
        const maxIdx = wordIdx >= 0 ? Math.min(queue.length, wordIdx + 5) : queue.length;
        const insertAt = minIdx + Math.floor(rng() * (maxIdx - minIdx + 1));
        queue.splice(insertAt, 0, sCard);
      }
      cards = queue;
    }
  }

  if (limit && limit > 0 && cards.length > limit) {
    if (mode === 'both' && shuffle) {
      // Przy limicie w trybie łączonym bierzemy pierwsze `limit` kart,
      // zachowując spójność kolejności (słowa i powiązane zdania, które zdążyły się pojawić).
      return cards.slice(0, limit);
    }
    return cards.slice(0, limit);
  }
  return cards;
}
