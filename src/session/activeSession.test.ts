import { describe, expect, it } from 'vitest';
import { resolveCardsFromKeys } from './activeSession';
import { sentenceKey, wordKey, type Sentence, type Word } from '../model/types';

describe('wznawianie zapisanej sesji (resolveCardsFromKeys)', () => {
  it('odtwarza karty słów i zdań z kluczy i pomija usunięte fiszki', () => {
    const words: Word[] = [
      { id: 'w1', hanzi: '学', pinyin: 'xué', meaningPl: 'uczyć się', extraMeanings: '', hskLevel: 1, topics: [], notes: '', createdAt: 1, updatedAt: 1 },
    ];
    const sentences: Sentence[] = [
      { id: 's1', wordId: 'w1', hanzi: '他是学生。', pinyin: '', translationPl: '', notes: '', createdAt: 1, updatedAt: 1 },
    ];
    const resolved = resolveCardsFromKeys([wordKey('w1'), wordKey('deleted'), sentenceKey('s1')], words, sentences);
    expect(resolved.map((c) => c.cardKey)).toEqual([wordKey('w1'), sentenceKey('s1')]);
  });
});
