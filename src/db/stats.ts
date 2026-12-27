import type { CardKey, Deck, DeckItem, Progress, Sentence, Word } from '../model/types';
import { sentenceKey, wordKey } from '../model/types';
import { attempts, masteryOf } from '../model/mastery';

/**
 * STATYSTYKI – czyste wyliczenia na podstawie danych z bazy.
 * Rozróżniamy liczbę wykonanych prób (odpowiedzi) od liczby unikalnych opanowanych fiszek.
 */

export interface DeckProgressStat {
  deck: Deck;
  wordCount: number;
  sentenceCount: number;
  practicedCards: number;
  masteredCards: number;
  totalCards: number;
}

export interface LibraryStats {
  totalCards: number;
  wordCount: number;
  sentenceCount: number;
  practicedUniqueCards: number; // ile unikalnych fiszek miało ≥ 1 próbę
  masteredUniqueCards: number;
  difficultCount: number;
  totalKnown: number;
  totalUnknown: number;
  totalReviews: number;
  accuracy: number | null; // 0..1
  deckStats: DeckProgressStat[];
  difficultWords: Word[];
  difficultSentences: Array<{ sentence: Sentence; word: Word | undefined }>;
}

export function computeStats(
  words: Word[],
  sentences: Sentence[],
  progressList: Progress[],
  decks: Deck[],
  deckItems: DeckItem[],
): LibraryStats {
  const pMap = new Map<CardKey, Progress>(progressList.map((p) => [p.cardKey, p]));
  const wordsById = new Map(words.map((w) => [w.id, w]));

  const sentencesByWord = new Map<string, Sentence[]>();
  for (const s of sentences) {
    const list = sentencesByWord.get(s.wordId) ?? [];
    list.push(s);
    sentencesByWord.set(s.wordId, list);
  }

  let practicedUniqueCards = 0;
  let masteredUniqueCards = 0;
  let totalKnown = 0;
  let totalUnknown = 0;

  const difficultWords: Word[] = [];
  const difficultSentences: Array<{ sentence: Sentence; word: Word | undefined }> = [];

  for (const w of words) {
    const p = pMap.get(wordKey(w.id));
    if (p) {
      if (attempts(p) > 0) practicedUniqueCards++;
      if (masteryOf(p) === 'mastered') masteredUniqueCards++;
      totalKnown += p.knownCount;
      totalUnknown += p.unknownCount;
      if (p.difficult) difficultWords.push(w);
    }
  }

  for (const s of sentences) {
    const p = pMap.get(sentenceKey(s.id));
    if (p) {
      if (attempts(p) > 0) practicedUniqueCards++;
      if (masteryOf(p) === 'mastered') masteredUniqueCards++;
      totalKnown += p.knownCount;
      totalUnknown += p.unknownCount;
      if (p.difficult) difficultSentences.push({ sentence: s, word: wordsById.get(s.wordId) });
    }
  }

  const totalReviews = totalKnown + totalUnknown;
  const accuracy = totalReviews === 0 ? null : totalKnown / totalReviews;

  const wordsByDeck = new Map<string, string[]>();
  for (const di of deckItems) {
    const list = wordsByDeck.get(di.deckId) ?? [];
    list.push(di.wordId);
    wordsByDeck.set(di.deckId, list);
  }

  const deckStats: DeckProgressStat[] = decks.map((deck) => {
    const wIds = wordsByDeck.get(deck.id) ?? [];
    let sentenceCount = 0;
    let practicedCards = 0;
    let masteredCards = 0;
    for (const wid of wIds) {
      const wp = pMap.get(wordKey(wid));
      if (wp && attempts(wp) > 0) practicedCards++;
      if (masteryOf(wp) === 'mastered') masteredCards++;
      const sents = sentencesByWord.get(wid) ?? [];
      sentenceCount += sents.length;
      for (const s of sents) {
        const sp = pMap.get(sentenceKey(s.id));
        if (sp && attempts(sp) > 0) practicedCards++;
        if (masteryOf(sp) === 'mastered') masteredCards++;
      }
    }
    return {
      deck,
      wordCount: wIds.length,
      sentenceCount,
      practicedCards,
      masteredCards,
      totalCards: wIds.length + sentenceCount,
    };
  });

  return {
    totalCards: words.length + sentences.length,
    wordCount: words.length,
    sentenceCount: sentences.length,
    practicedUniqueCards,
    masteredUniqueCards,
    difficultCount: difficultWords.length + difficultSentences.length,
    totalKnown,
    totalUnknown,
    totalReviews,
    accuracy,
    deckStats,
    difficultWords,
    difficultSentences,
  };
}
