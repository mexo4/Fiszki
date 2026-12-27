import { describe, expect, it } from 'vitest';
import { buildSessionCards } from './buildSession';
import type { CardKey, Progress, Sentence, Word } from '../model/types';
import { sentenceKey, wordKey } from '../model/types';

function makeWord(id: string, hanzi: string, hskLevel: number | null = 1, topics: string[] = []): Word {
  return { id, hanzi, pinyin: '', meaningPl: '', extraMeanings: '', hskLevel, topics, notes: '', createdAt: Number(id.replace(/\D/g, '')) || 0, updatedAt: 0 };
}

function makeSentence(id: string, wordId: string, hanzi: string): Sentence {
  return { id, wordId, hanzi, pinyin: '', translationPl: '', notes: '', createdAt: 0, updatedAt: 0 };
}

/** Prosty deterministyczny generator liczb losowych (LCG) dla powtarzalnych testów. */
function seededRng(seed = 42): () => number {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}

describe('buildSessionCards', () => {
  const words = [makeWord('w1', '学', 1, ['szkoła']), makeWord('w2', '吃', 1, ['jedzenie']), makeWord('w3', '谢谢', 1, [])];
  const sentences = [
    makeSentence('s1', 'w1', '他是学生。'),
    makeSentence('s2', 'w1', '我在学中文。'),
    makeSentence('s3', 'w2', '我想吃饺子。'),
  ];
  const emptyProgress = new Map<CardKey, Progress>();

  it('pusta biblioteka daje pustą sesję', () => {
    expect(buildSessionCards({ words: [], sentences: [], progress: emptyProgress, mode: 'both', scope: { type: 'all' } })).toEqual([]);
  });

  it('tryb samych słów nie pokazuje żadnych zdań', () => {
    const cards = buildSessionCards({ words, sentences, progress: emptyProgress, mode: 'words', scope: { type: 'all' } });
    expect(cards).toHaveLength(3);
    expect(cards.every((c) => c.kind === 'word')).toBe(true);
  });

  it('tryb samych zdań nie pokazuje słów jako kart, ale zachowuje powiązanie wordId', () => {
    const cards = buildSessionCards({ words, sentences, progress: emptyProgress, mode: 'sentences', scope: { type: 'all' } });
    expect(cards).toHaveLength(3);
    expect(cards.every((c) => c.kind === 'sentence')).toBe(true);
    expect(cards.find((c) => c.sentence?.id === 's1')?.wordId).toBe('w1');
    expect(cards.find((c) => c.sentence?.id === 's3')?.word.hanzi).toBe('吃');
  });

  it('tryb łączony uwzględnia oba typy i słowo bez zdań', () => {
    const cards = buildSessionCards({ words, sentences, progress: emptyProgress, mode: 'both', scope: { type: 'all' }, rng: seededRng(1) });
    expect(cards).toHaveLength(6);
    expect(cards.filter((c) => c.kind === 'word')).toHaveLength(3);
    expect(cards.filter((c) => c.kind === 'sentence')).toHaveLength(3);
    expect(cards.some((c) => c.kind === 'word' && c.wordId === 'w3')).toBe(true);
  });

  it('losowanie zachowuje powiązania i umieszcza zdania po swoim słowie', () => {
    const cardsA = buildSessionCards({ words, sentences, progress: emptyProgress, mode: 'both', scope: { type: 'all' }, shuffle: true, rng: seededRng(1) });
    const cardsB = buildSessionCards({ words, sentences, progress: emptyProgress, mode: 'both', scope: { type: 'all' }, shuffle: true, rng: seededRng(99) });

    // Dwa różne seedy dają różną kolejność
    expect(cardsA.map((c) => c.cardKey)).not.toEqual(cardsB.map((c) => c.cardKey));

    // W każdej kolejności relacja wordId jest zachowana i każde zdanie jest PO swoim słowie
    for (const cards of [cardsA, cardsB]) {
      for (const s of sentences) {
        const wIdx = cards.findIndex((c) => c.cardKey === wordKey(s.wordId));
        const sIdx = cards.findIndex((c) => c.cardKey === sentenceKey(s.id));
        expect(wIdx).toBeGreaterThanOrEqual(0);
        expect(sIdx).toBeGreaterThan(wIdx);
        expect(cards[sIdx].wordId).toBe(s.wordId);
      }
    }
  });

  it('filtruje po zakresie zestawu, trudnych fiszkach i limicie', () => {
    const progress = new Map<CardKey, Progress>([
      [sentenceKey('s2'), { cardKey: sentenceKey('s2'), kind: 'sentence', knownCount: 0, unknownCount: 1, streak: 0, lastReviewedAt: 1, difficult: true }],
    ]);
    const deckCards = buildSessionCards({ words, sentences, progress, mode: 'both', scope: { type: 'deck', deckId: 'd1', wordIds: ['w2'] } });
    expect(deckCards.map((c) => c.cardKey).sort()).toEqual([sentenceKey('s3'), wordKey('w2')].sort());

    const diffCards = buildSessionCards({ words, sentences, progress, mode: 'both', scope: { type: 'difficult' } });
    expect(diffCards.map((c) => c.cardKey)).toEqual([sentenceKey('s2')]);

    const limited = buildSessionCards({ words, sentences, progress, mode: 'words', scope: { type: 'all' }, limit: 2 });
    expect(limited).toHaveLength(2);
  });

  it('pomija ukryte słowa, ich duplikaty w drugiej bibliotece oraz zdania zawierające ukryte słowa', () => {
    const wordsWithHidden = [
      { ...makeWord('w1', '国', 1), libraryId: 'private' },
      { ...makeWord('w2', '上', 1), libraryId: 'private', hidden: true },
      { ...makeWord('w2_dup', '上', 1), libraryId: 'anki', hidden: false }, // duplikat ukrytego słowa w 2. bibliotece!
    ];
    // s2 należy głównie do ukrytego w2 („上”), ale ma też powiązanie z widocznym w1 („国”)!
    const sents: Sentence[] = [
      makeSentence('s1', 'w1', '中国。'),
      { ...makeSentence('s2', 'w2', '中国上面。'), wordIds: ['w2', 'w1'] },
    ];
    const activeOnly = buildSessionCards({ words: wordsWithHidden, sentences: sents, progress: emptyProgress, mode: 'both', scope: { type: 'newest', count: 100 } });
    // Ani w2, ani w2_dup, ani s2 (zawierające ukryte „上”) nie mogą pojawić się w Trybach!
    expect(activeOnly.map((c) => c.cardKey)).toEqual([wordKey('w1'), sentenceKey('s1')]);

    const withHidden = buildSessionCards({ words: wordsWithHidden, sentences: sents, progress: emptyProgress, mode: 'both', scope: { type: 'all' }, includeHidden: true });
    expect(withHidden).toHaveLength(5);
  });

  it('filtruje po wybranych bibliotekach (Prywatna, Anki lub obie)', () => {
    const libWords = [
      { ...makeWord('w1', '学', 1), libraryId: 'private' },
      { ...makeWord('w2', '国', 1), libraryId: 'anki' },
    ];
    const onlyPrivate = buildSessionCards({ words: libWords, sentences: [], progress: emptyProgress, mode: 'words', scope: { type: 'all' }, libraryIds: ['private'] });
    expect(onlyPrivate.map((c) => c.word.hanzi)).toEqual(['学']);

    const both = buildSessionCards({ words: libWords, sentences: [], progress: emptyProgress, mode: 'words', scope: { type: 'all' }, libraryIds: ['private', 'anki'] });
    expect(both).toHaveLength(2);
  });

  it('obsługuje nowe zakresy dla zakładki Tryby: newest (najnowsze), struggling (ratunkowy) i mastered (powtórka)', () => {
    const progress = new Map<CardKey, Progress>([
      [wordKey('w1'), { cardKey: wordKey('w1'), kind: 'word', knownCount: 3, unknownCount: 0, streak: 3, lastReviewedAt: 1, difficult: false }],
      [wordKey('w2'), { cardKey: wordKey('w2'), kind: 'word', knownCount: 0, unknownCount: 2, streak: 0, lastReviewedAt: 2, difficult: false }],
    ]);

    // Najnowsze 2 (w3 createdAt=3, w2 createdAt=2)
    const newest2 = buildSessionCards({ words, sentences: [], progress, mode: 'words', scope: { type: 'newest', count: 2 }, shuffle: false });
    expect(newest2.map((c) => c.wordId)).toEqual(['w3', 'w2']);

    // Ratunkowy: w2 (ma unknownCount > 0)
    const rescue = buildSessionCards({ words, sentences: [], progress, mode: 'words', scope: { type: 'struggling' } });
    expect(rescue.map((c) => c.wordId)).toEqual(['w2']);

    // Powtórka opanowanych: w1 (streak >= 3)
    const mastered = buildSessionCards({ words, sentences: [], progress, mode: 'words', scope: { type: 'mastered' } });
    expect(mastered.map((c) => c.wordId)).toEqual(['w1']);
  });
});
