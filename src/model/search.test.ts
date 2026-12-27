import { describe, expect, it } from 'vitest';
import { stripTones, wordMatches } from './search';
import type { Word } from './types';

const word: Word = {
  id: '1', hanzi: '老师', pinyin: 'lǎoshī', meaningPl: 'nauczyciel', extraMeanings: 'mistrz',
  hskLevel: 1, topics: ['szkoła'], notes: '', createdAt: 0, updatedAt: 0,
};

describe('wyszukiwanie', () => {
  it('usuwa tony z pinyinu', () => {
    expect(stripTones('lǎoshī')).toBe('laoshi');
    expect(stripTones('Nǐ hǎo')).toBe('nihao');
    expect(stripTones('nǚ')).toBe('nu');
  });

  it('znajduje słowo po hanzi, pinyinie (z tonami i bez) i polskim znaczeniu', () => {
    expect(wordMatches(word, '老')).toBe(true);
    expect(wordMatches(word, 'laoshi')).toBe(true);
    expect(wordMatches(word, 'lǎo')).toBe(true);
    expect(wordMatches(word, 'Nauczy')).toBe(true);
    expect(wordMatches(word, 'mistrz')).toBe(true);
    expect(wordMatches(word, 'jeść')).toBe(false);
    expect(wordMatches(word, '   ')).toBe(true); // puste zapytanie = wszystko
  });
});
